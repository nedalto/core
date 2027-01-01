import type { ClientEventMap } from "@nedalto/contract/client-events.ts";
import type { EventBus, Unsubscribe } from "@nedalto/contract/common/bus.ts";
import type { EndpointId, NodeId } from "@nedalto/contract/common/ids.ts";
import type { Lifecycle } from "@nedalto/contract/common/lifecycle.ts";
import type { Transactor } from "@nedalto/contract/database/ports.ts";
import type { DeviceEventMap } from "@nedalto/contract/device-events.ts";
import type { EndpointGateway, EndpointRepository } from "@nedalto/contract/endpoint/ports.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import type { NodeGateway, NodeRepository } from "@nedalto/contract/node/ports.ts";

import { NodeUseCase } from "./use-cases/node.ts";
import { EndpointView } from "./views/endpoint.ts";
import { NodeView } from "./views/node.ts";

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
    readonly #nodeView: NodeView;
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
        this.#nodeView = new NodeView({ logger, nodeRepository, nodeGateway });
        this.#endpointView = new EndpointView({ logger, endpointRepository, endpointGateway });
        this.#nodeUseCase = new NodeUseCase({
            logger,
            transactor,
            nodeRepository,
            endpointRepository,
            nodeGateway,
            bus,
            nodeView: this.#nodeView,
            endpointView: this.#endpointView,
        });
    }

    async start(): Promise<void> {
        const stored = new Set(this.#nodeRepository.findAll().map(({ id }) => id));
        const controlled = new Set(this.#nodeGateway.list());
        for (const id of stored) {
            if (controlled.has(id)) {
                this.#reconcile(id);
            } else {
                this.#logger.warn("node is stored but the controller does not have it", id);
            }
        }
        for (const id of controlled) {
            if (!stored.has(id)) {
                this.#logger.warn("node is in the controller but not stored, storing it", id);
                this.#nodeUseCase.adopt(id);
            }
        }
        // After the pass, which does not wait: nothing is reported in between, and a pass that fails leaves none.
        this.#unsubscribes = [
            this.#on("$node:connection-changed", (notice) => this.#onNodeConnectionChanged(notice)),
            this.#on("$node:attribute-changed", (notice) => this.#onNodeAttributeChanged(notice)),
            this.#on("$node:shape-changed", ({ nodeId }) => this.#onNodeShapeChanged(nodeId)),
            this.#on("$node:endpoints-changed", ({ nodeId }) => this.#onNodeEndpointsChanged(nodeId)),
            this.#on("$node:deleted", ({ nodeId }) => this.#nodeUseCase.forget(nodeId)),
            this.#on("$endpoint:attribute-changed", (notice) => this.#onEndpointAttributeChanged(notice)),
            this.#on("$endpoint:shape-changed", ({ endpointId }) => this.#onEndpointShapeChanged(endpointId)),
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

    #onNodeConnectionChanged({ nodeId, connection }: DeviceEventMap["$node:connection-changed"]): void {
        if (this.#nodeRepository.findById(nodeId) !== null) {
            this.#bus.emit("node:connection-changed", { nodeId, connection, timestamp: Date.now() });
        }
    }

    #onNodeAttributeChanged({
        nodeId,
        clusterId,
        attributeId,
        value,
    }: DeviceEventMap["$node:attribute-changed"]): void {
        if (this.#nodeRepository.findById(nodeId) !== null) {
            this.#bus.emit("node:attribute-changed", {
                nodeId,
                clusterId,
                attributeId,
                value,
                timestamp: Date.now(),
            });
        }
    }

    #onNodeShapeChanged(nodeId: NodeId): void {
        const record = this.#nodeRepository.findById(nodeId);
        if (record !== null) {
            this.#bus.emit("node:shape-changed", { node: this.#nodeView.stateOf(record), timestamp: Date.now() });
        }
    }

    #onNodeEndpointsChanged(nodeId: NodeId): void {
        // A node that is being commissioned is stored when its commissioning returns, with the endpoints it has then.
        if (this.#nodeRepository.findById(nodeId) !== null) {
            this.#reconcile(nodeId);
        }
    }

    #onEndpointAttributeChanged({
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

    #onEndpointShapeChanged(endpointId: EndpointId): void {
        const record = this.#endpointRepository.findById(endpointId);
        const endpoint = record === null ? null : this.#endpointView.stateOf(record);
        if (endpoint !== null) {
            this.#bus.emit("endpoint:shape-changed", { endpoint, timestamp: Date.now() });
        }
    }

    // Stores the endpoints that the controller has and the database does not, deletes those the other way round, and
    // announces both, with no `await` from the write to the emit: no change of an attribute of an endpoint it stores
    // comes before its `endpoint:added`.
    #reconcile(nodeId: NodeId): void {
        const found = new Set(this.#nodeGateway.endpointsOf(nodeId));
        const stored = new Set(this.#endpointRepository.findByNode(nodeId).map(({ id }) => id));
        const removed = stored.difference(found);
        const added = found.difference(stored);
        if (removed.size === 0 && added.size === 0) {
            return;
        }
        const records = this.#transactor.run(() => {
            for (const id of removed) {
                this.#endpointRepository.delete(id);
            }
            return [...added].map((id) => this.#endpointRepository.create(id));
        });
        for (const id of removed) {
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
 * Nothing happens until `start()`, which rejects with what the database throws when what it finds cannot be stored.
 * Start it before anything that commissions, such as the transport: a commissioning under way would be adopted, and
 * would then fail to store its node and take the device out of the fabric.
 * See `docs/decisions/0008-hub-database-in-step-with-the-controller.md`.
 */
export const createDeviceSync = ({ logger, ...deps }: DeviceSyncDeps): Lifecycle =>
    new DeviceSync({ logger: logger.get("DeviceSync"), ...deps });
