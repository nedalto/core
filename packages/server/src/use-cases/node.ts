import type { ClientEventBus } from "@nedalto/contract/client-events.ts";
import type { NodeId } from "@nedalto/contract/common/ids.ts";
import type { Transactor } from "@nedalto/contract/database/ports.ts";
import type { EndpointRepository } from "@nedalto/contract/endpoint/ports.ts";
import type { EndpointRecord } from "@nedalto/contract/endpoint/types.ts";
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
    readonly endpointView: EndpointView;
    readonly bus: ClientEventBus;
}

/** Joins devices to the fabric and takes them out of it, stores their nodes and announces each change. */
export class NodeUseCase {
    readonly #logger: Logger;
    readonly #transactor: Transactor;
    readonly #nodeRepository: NodeRepository;
    readonly #endpointRepository: EndpointRepository;
    readonly #nodeGateway: NodeGateway;
    readonly #endpointView: EndpointView;
    readonly #bus: ClientEventBus;

    constructor({
        logger,
        transactor,
        nodeRepository,
        endpointRepository,
        nodeGateway,
        endpointView,
        bus,
    }: NodeUseCaseDeps) {
        this.#logger = logger;
        this.#transactor = transactor;
        this.#nodeRepository = nodeRepository;
        this.#endpointRepository = endpointRepository;
        this.#nodeGateway = nodeGateway;
        this.#endpointView = endpointView;
        this.#bus = bus;
    }

    /**
     * Joins the device to the fabric, stores its node and its endpoints in one transaction and emits `node:added`.
     * If the transaction fails, the device is taken out of the fabric again and the error is thrown.
     */
    async commission(setupCode: string): Promise<NodeId> {
        const { nodeId, endpoints } = await this.#nodeGateway.commission(setupCode);
        let records: EndpointRecord[];
        try {
            records = this.#transactor.run(() => {
                this.#nodeRepository.create(nodeId);
                return endpoints.map((endpoint) => this.#endpointRepository.create(endpoint));
            });
        } catch (error) {
            await this.#leaveFabric(nodeId);
            throw error;
        }
        // No `await` from the write to the emit, so that no event about the node reaches a client before this one.
        this.#bus.emit("node:added", {
            node: { id: nodeId, connection: this.#nodeGateway.connectionOf(nodeId) },
            endpoints: records.flatMap((record) => this.#endpointView.stateOf(record) ?? []),
            timestamp: Date.now(),
        });
        return nodeId;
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
            this.#forget(id);
        } catch (error) {
            // Without the error: whoever answers the request logs it.
            this.#logger.warn(
                "node is gone from the controller but could not be deleted, a retry deletes it from the database only",
                id,
            );
            throw error;
        }
    }

    // Deletes the node with its endpoints and announces it, or does nothing if it is gone: once the device has left the
    // fabric, whoever comes second to delete the node finds it deleted, which is no failure.
    #forget(id: NodeId): void {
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

    async #leaveFabric(nodeId: NodeId): Promise<void> {
        try {
            await this.#nodeGateway.decommission(nodeId);
        } catch (error) {
            this.#logger.error("device stays in the fabric with no record of it", nodeId, error);
        }
    }
}
