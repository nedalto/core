import type { ClientEventBus } from "@nedalto/contract/client-events.ts";
import type { NodeId } from "@nedalto/contract/common/ids.ts";
import type { Transactor } from "@nedalto/contract/database/ports.ts";
import type { EndpointRepository } from "@nedalto/contract/endpoint/ports.ts";
import type { DeviceEndpoint, EndpointRecord } from "@nedalto/contract/endpoint/types.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import { NodeNotFoundError } from "@nedalto/contract/node/errors.ts";
import type { NodeGateway, NodeRepository } from "@nedalto/contract/node/ports.ts";

import type { EndpointView } from "../views/endpoint.ts";

export interface NodeUseCaseDeps {
    readonly logger: Logger;
    readonly transactor: Transactor;
    readonly nodeRepository: NodeRepository;
    readonly endpointRepository: EndpointRepository;
    readonly nodeGateway: NodeGateway;
    readonly bus: ClientEventBus;
    readonly endpointView: EndpointView;
}

/** Joins devices to the fabric and takes them out of it, stores their nodes and announces each change. */
export class NodeUseCase {
    readonly #logger: Logger;
    readonly #transactor: Transactor;
    readonly #nodeRepository: NodeRepository;
    readonly #endpointRepository: EndpointRepository;
    readonly #nodeGateway: NodeGateway;
    readonly #bus: ClientEventBus;
    readonly #endpointView: EndpointView;

    constructor({
        logger,
        transactor,
        nodeRepository,
        endpointRepository,
        nodeGateway,
        bus,
        endpointView,
    }: NodeUseCaseDeps) {
        this.#logger = logger;
        this.#transactor = transactor;
        this.#nodeRepository = nodeRepository;
        this.#endpointRepository = endpointRepository;
        this.#nodeGateway = nodeGateway;
        this.#bus = bus;
        this.#endpointView = endpointView;
    }

    /**
     * Joins the device to the fabric, stores its node and its endpoints in one transaction and emits `node:added`.
     * If the transaction fails, the device is taken out of the fabric again and the error is thrown.
     */
    async commission(setupCode: string): Promise<NodeId> {
        const { nodeId, endpoints } = await this.#nodeGateway.commission(setupCode);
        let records: EndpointRecord[];
        try {
            records = this.#store(nodeId, endpoints);
        } catch (error) {
            // Left in the fabric, no client would see the device until the next start adopts it, and one in no other
            // fabric would usually need a factory reset to be commissioned again: @matter/node 0.18.1 makes a device
            // commissionable again once it has lost its last fabric.
            await this.#leaveFabric(nodeId);
            throw error;
        }
        this.#announce(nodeId, records);
        return nodeId;
    }

    /**
     * Stores a node that the controller has and the database does not, with the endpoints the controller has, in one
     * transaction, and emits `node:added`. A node whose structure the controller has not read yet is stored without
     * endpoints, which come with the next change of its endpoints.
     */
    adopt(nodeId: NodeId): void {
        this.#announce(nodeId, this.#store(nodeId, this.#nodeGateway.endpointsOf(nodeId) ?? []));
    }

    /**
     * Takes the node out of the fabric, or with `force` drops it without contacting the device, deletes it and emits
     * `node:removed`; one that the controller no longer has is only deleted.
     * Throws `NodeNotFoundError` if the node is not stored. Whatever else the gateway throws is thrown, and the node is
     * kept.
     */
    async decommission(id: NodeId, force?: boolean): Promise<void> {
        if (this.#nodeRepository.findById(id) === null) {
            throw new NodeNotFoundError(id);
        }
        try {
            await this.#nodeGateway.decommission(id, force);
        } catch (error) {
            if (!(error instanceof NodeNotFoundError)) {
                throw error;
            }
            this.#logger.notice("node has no peer, deleting it from the database only", id);
        }
        try {
            this.forget(id);
        } catch (error) {
            // Without the error: whoever answers the request logs it.
            this.#logger.warn(
                "node is gone from the controller but could not be deleted, a retry deletes it from the database only",
                id,
            );
            throw error;
        }
    }

    /**
     * Deletes the node with its endpoints and emits `node:removed`, or does nothing if the node is not stored: once the
     * device has left the fabric, whoever comes second to delete the node finds it deleted, which is no failure.
     */
    forget(id: NodeId): void {
        try {
            this.#nodeRepository.delete(id);
        } catch (error) {
            if (error instanceof NodeNotFoundError) {
                return;
            }
            throw error;
        }
        this.#bus.emit("node:removed", { nodeId: id, timestamp: Date.now() });
    }

    #store(nodeId: NodeId, endpoints: readonly DeviceEndpoint[]): EndpointRecord[] {
        return this.#transactor.run(() => {
            this.#nodeRepository.create(nodeId);
            return endpoints.map((endpoint) => this.#endpointRepository.create(endpoint));
        });
    }

    // Called right after `#store`, with no `await` in between, so that no event about the node reaches a client before
    // this one.
    #announce(nodeId: NodeId, records: readonly EndpointRecord[]): void {
        this.#bus.emit("node:added", {
            node: { id: nodeId, connection: this.#nodeGateway.connectionOf(nodeId) },
            endpoints: records.flatMap((record) => this.#endpointView.stateOf(record) ?? []),
            timestamp: Date.now(),
        });
    }

    async #leaveFabric(nodeId: NodeId): Promise<void> {
        try {
            await this.#nodeGateway.decommission(nodeId);
        } catch (error) {
            this.#logger.error("device stays in the fabric with no record of it", nodeId, error);
        }
    }
}
