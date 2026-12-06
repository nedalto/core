import type { NodeId } from "@nedalto/contract/common/ids.ts";
import { NodeNotFoundError } from "@nedalto/contract/node/errors.ts";
import type { NodeGateway, NodeRepository } from "@nedalto/contract/node/ports.ts";
import type { NodeInfo, NodeRecord, NodeState } from "@nedalto/contract/node/types.ts";

export interface NodeViewDeps {
    readonly nodeRepository: NodeRepository;
    readonly nodeGateway: NodeGateway;
}

/** What a client sees of the nodes: the stored ones, each with its connection now. */
export class NodeView {
    readonly #repository: NodeRepository;
    readonly #gateway: NodeGateway;

    constructor({ nodeRepository, nodeGateway }: NodeViewDeps) {
        this.#repository = nodeRepository;
        this.#gateway = nodeGateway;
    }

    list(): NodeState[] {
        return this.#repository.findAll().map((record) => this.#compose(record));
    }

    /** Throws `NodeNotFoundError` if the node does not exist. */
    get(id: NodeId): NodeState {
        return this.#compose(this.#find(id));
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

    #find(id: NodeId): NodeRecord {
        const record = this.#repository.findById(id);
        if (record === null) {
            throw new NodeNotFoundError(id);
        }
        return record;
    }

    #compose({ id }: NodeRecord): NodeState {
        return { id, connection: this.#gateway.connectionOf(id) };
    }
}
