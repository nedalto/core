import type { ClientEventMap } from "@nedalto/contract/client-events.ts";
import type { EventBus, Unsubscribe } from "@nedalto/contract/common/bus.ts";
import { InternalError } from "@nedalto/contract/common/errors.ts";
import type { EndpointId, NodeId } from "@nedalto/contract/common/ids.ts";
import type { Lifecycle } from "@nedalto/contract/common/lifecycle.ts";
import type { Transactor } from "@nedalto/contract/database/ports.ts";
import type { DeviceEventMap } from "@nedalto/contract/device-events.ts";
import type { EndpointGateway, EndpointRepository } from "@nedalto/contract/endpoint/ports.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import type { NodeGateway, NodeRepository } from "@nedalto/contract/node/ports.ts";

import { NodeUseCase } from "./use-cases/node.ts";
import { EndpointView } from "./views/endpoint.ts";

/** The ports DeviceSync reads, writes and reports through. */
export interface DeviceSyncDeps {
    readonly logger: Logger;
    readonly transactor: Transactor;
    readonly nodeRepository: NodeRepository;
    readonly endpointRepository: EndpointRepository;
    readonly nodeGateway: NodeGateway;
    readonly endpointGateway: EndpointGateway;

    /** Where the controller reports what it notices of the devices, and the server tells clients. */
    readonly bus: EventBus<ClientEventMap & DeviceEventMap>;
}

class DeviceSync implements Lifecycle {
    readonly #logger: Logger;
    readonly #transactor: Transactor;
    readonly #nodeRepository: NodeRepository;
    readonly #endpointRepository: EndpointRepository;
    readonly #nodeGateway: NodeGateway;
    readonly #bus: EventBus<ClientEventMap & DeviceEventMap>;
    readonly #endpointView: EndpointView;
    readonly #nodeUseCase: NodeUseCase;
    #unsubscribes: readonly Unsubscribe[] | undefined;

    constructor({
        logger,
        transactor,
        nodeRepository,
        endpointRepository,
        nodeGateway,
        endpointGateway,
        bus,
    }: DeviceSyncDeps) {
        this.#logger = logger;
        this.#transactor = transactor;
        this.#nodeRepository = nodeRepository;
        this.#endpointRepository = endpointRepository;
        this.#nodeGateway = nodeGateway;
        this.#bus = bus;
        this.#endpointView = new EndpointView({ logger, endpointRepository, endpointGateway });
        this.#nodeUseCase = new NodeUseCase({
            logger,
            transactor,
            nodeRepository,
            endpointRepository,
            nodeGateway,
            bus,
            endpointView: this.#endpointView,
        });
    }

    async start(): Promise<void> {
        const stored = this.#nodeRepository.findAll().map(({ id }) => id);
        const controlled = this.#nodeGateway.list();
        // @matter/node 0.18.0: a fabric made anew numbers its nodes from 1 (`ControllerBehavior`), and they would take
        // the names and rooms of the stored ones.
        if (stored.length > 0 && controlled.length === 0) {
            throw new InternalError(
                "The database has nodes and the Matter storage none: restore the whole storage directory from one backup",
            );
        }
        const listed = new Set(controlled);
        for (const id of stored) {
            if (listed.has(id)) {
                this.#reconcile(id);
            } else {
                this.#logger.warn("node is stored but the controller does not have it", id);
            }
        }
        const kept = new Set(stored);
        for (const id of controlled) {
            if (!kept.has(id)) {
                this.#logger.warn("node is in the controller but not stored, storing it", id);
                this.#nodeUseCase.adopt(id);
            }
        }
        // After the pass, which does not wait: nothing is reported in between, and a pass that fails leaves none.
        this.#unsubscribes = [
            this.#on("$node:connection-changed", (notice) => this.#onConnectionChanged(notice)),
            this.#on("$node:endpoints-changed", ({ nodeId }) => this.#onEndpointsChanged(nodeId)),
            this.#on("$node:deleted", ({ nodeId }) => this.#nodeUseCase.forget(nodeId)),
            this.#on("$endpoint:shape-changed", ({ endpointId }) => this.#onShapeChanged(endpointId)),
            this.#on("$endpoint:attribute-changed", (notice) => this.#onAttributeChanged(notice)),
        ];
    }

    async stop(): Promise<void> {
        const unsubscribes = this.#unsubscribes ?? [];
        this.#unsubscribes = undefined;
        for (const unsubscribe of unsubscribes) {
            unsubscribe();
        }
    }

    // A notice comes from no request, so a failure to act on it is written here: no client will see it.
    #on<K extends keyof DeviceEventMap>(name: K, act: (notice: DeviceEventMap[K]) => void): Unsubscribe {
        return this.#bus.on(name, (notice) => {
            try {
                act(notice);
            } catch (error) {
                this.#logger.error("could not act on a notice of the controller", name, notice, error);
            }
        });
    }

    #onConnectionChanged({ nodeId, connection }: DeviceEventMap["$node:connection-changed"]): void {
        if (this.#nodeRepository.findById(nodeId) !== null) {
            this.#bus.emit("node:connection-changed", { nodeId, connection, timestamp: Date.now() });
        }
    }

    #onEndpointsChanged(nodeId: NodeId): void {
        // A node that is being commissioned is stored when its commissioning returns, with the endpoints it has then.
        if (this.#nodeRepository.findById(nodeId) !== null) {
            this.#reconcile(nodeId);
        }
    }

    #onShapeChanged(endpointId: EndpointId): void {
        const record = this.#endpointRepository.findById(endpointId);
        const endpoint = record === null ? null : this.#endpointView.stateOf(record);
        if (endpoint !== null) {
            this.#bus.emit("endpoint:shape-changed", { endpoint, timestamp: Date.now() });
        }
    }

    #onAttributeChanged({
        endpointId,
        clusterId,
        attributeId,
        value,
    }: DeviceEventMap["$endpoint:attribute-changed"]): void {
        if (this.#endpointRepository.findById(endpointId) !== null) {
            this.#bus.emit("endpoint:attribute-changed", {
                endpointId,
                clusterId,
                attributeId,
                value,
                timestamp: Date.now(),
            });
        }
    }

    // Stores the endpoints that the controller has and the database does not, deletes those the other way round, and
    // announces both, with no `await` from the write to the emit: no change of an attribute of an endpoint it stores
    // comes before its `endpoint:added`.
    #reconcile(nodeId: NodeId): void {
        const found = this.#nodeGateway.endpointsOf(nodeId);
        // The controller has not read the structure of the node yet, and reports it when it has.
        if (found === null) {
            return;
        }
        const stored = this.#endpointRepository.findByNode(nodeId);
        const foundNumbers = new Set(found.map(({ number }) => number));
        const storedNumbers = new Set(stored.map(({ number }) => number));
        const removed = stored.filter(({ number }) => !foundNumbers.has(number));
        const added = found.filter(({ number }) => !storedNumbers.has(number));
        if (removed.length === 0 && added.length === 0) {
            return;
        }
        const records = this.#transactor.run(() => {
            for (const { id } of removed) {
                this.#endpointRepository.delete(id);
            }
            return added.map((endpoint) => this.#endpointRepository.create(endpoint));
        });
        for (const { id } of removed) {
            this.#bus.emit("endpoint:removed", { endpointId: id, timestamp: Date.now() });
        }
        for (const record of records) {
            const endpoint = this.#endpointView.stateOf(record);
            if (endpoint !== null) {
                this.#bus.emit("endpoint:added", { endpoint, timestamp: Date.now() });
            }
        }
    }
}

/**
 * What keeps the database and the clients in step with the controller, over `deps`: it acts on each notice of the
 * controller about a node or an endpoint that the database holds, and on no other, and at `start()` settles what
 * changed while it was not listening.
 * Nothing happens until `start()`, which rejects with `InternalError` when the database holds nodes and the controller
 * none, and with what the database throws when what it finds cannot be stored.
 * Start it before anything that commissions, such as the transport: a commissioning under way would be adopted, and
 * would then fail to store its node and take the device out of the fabric.
 * See `docs/decisions/0008-hub-database-in-step-with-the-controller.md`.
 */
export const createDeviceSync = ({ logger, ...deps }: DeviceSyncDeps): Lifecycle =>
    new DeviceSync({ logger: logger.get("DeviceSync"), ...deps });
