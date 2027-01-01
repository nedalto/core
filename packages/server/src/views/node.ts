import type { NodeId } from "@nedalto/contract/common/ids.ts";
import type { ClusterState } from "@nedalto/contract/endpoint/types.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import { NodeNotFoundError } from "@nedalto/contract/node/errors.ts";
import type { NodeGateway, NodeRepository } from "@nedalto/contract/node/ports.ts";
import type { NodeInfo, NodeRecord, NodeState } from "@nedalto/contract/node/types.ts";

export interface NodeViewDeps {
    readonly logger: Logger;
    readonly nodeRepository: NodeRepository;
    readonly nodeGateway: NodeGateway;
}

/** What a client sees of the nodes: the stored ones, each with its connection and its clusters now. */
export class NodeView {
    readonly #logger: Logger;
    readonly #repository: NodeRepository;
    readonly #gateway: NodeGateway;

    constructor({ logger, nodeRepository, nodeGateway }: NodeViewDeps) {
        this.#logger = logger;
        this.#repository = nodeRepository;
        this.#gateway = nodeGateway;
    }

    list(): NodeState[] {
        return this.#repository.findAll().map((record) => this.stateOf(record));
    }

    /** Throws `NodeNotFoundError` if the node does not exist. */
    get(id: NodeId): NodeState {
        return this.stateOf(this.#find(id));
    }

    /**
     * What the node reports about itself, or `null` while the hub does not know it: the controller has not read the
     * node yet, or no longer has it.
     * Throws `NodeNotFoundError` if the node does not exist.
     */
    getInfo(id: NodeId): NodeInfo | null {
        this.#find(id);
        try {
            return this.#gateway.getInfo(id);
        } catch (error) {
            // The node is stored, and `node.list` shows it: one that the controller does not have still exists.
            if (error instanceof NodeNotFoundError) {
                return null;
            }
            throw error;
        }
    }

    /**
     * What a client sees of the stored `record`. When the gateway fails to give its clusters, which is a bug, it has
     * none and the error is written.
     */
    stateOf({ id }: NodeRecord): NodeState {
        return { id, connection: this.#gateway.connectionOf(id), clusters: this.#clustersOf(id) };
    }

    // Thrown, the error would cost a client the whole snapshot, and take a device that has just been stored out of the
    // fabric.
    #clustersOf(id: NodeId): readonly ClusterState[] {
        try {
            return this.#gateway.clustersOf(id);
        } catch (error) {
            this.#logger.error("node left without clusters, they could not be read", id, error);
            return [];
        }
    }

    #find(id: NodeId): NodeRecord {
        const record = this.#repository.findById(id);
        if (record === null) {
            throw new NodeNotFoundError(id);
        }
        return record;
    }
}
