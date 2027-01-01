import type { EndpointId, NodeId } from "@nedalto/contract/common/ids.ts";
import { EndpointNotFoundError } from "@nedalto/contract/endpoint/errors.ts";
import type { EndpointGateway } from "@nedalto/contract/endpoint/ports.ts";
import type { AttributeValue, ClusterState, EndpointShape } from "@nedalto/contract/endpoint/types.ts";
import { NodeNotFoundError } from "@nedalto/contract/node/errors.ts";
import type { NodeGateway } from "@nedalto/contract/node/ports.ts";
import type { NodeConnection, NodeInfo } from "@nedalto/contract/node/types.ts";

/** A `NodeGateway` that answers from what a test sets and keeps what it was asked. */
export class FakeNodeGateway implements NodeGateway {
    /** What `commission` resolves with. */
    commissioned: NodeId | undefined;

    /** What `commission` throws, once, in place of commissioning. */
    commissionFailure: Error | undefined;

    /** What `decommission` throws, once, in place of removing the node. */
    decommissionFailure: Error | undefined;

    /** Called while a node is decommissioned, before it resolves. */
    onDecommission: (() => void) | undefined;

    readonly commissionCalls: string[] = [];
    readonly decommissionCalls: { nodeId: NodeId; force: boolean | undefined }[] = [];
    readonly connections = new Map<NodeId, NodeConnection>();
    readonly clusters = new Map<NodeId, readonly ClusterState[]>();

    /** What `getInfo` answers for each node it knows; any other node is unknown. */
    readonly infos = new Map<NodeId, NodeInfo | null>();

    /** What `endpointsOf` answers for each node that the controller has, which `list` gives. */
    readonly endpoints = new Map<NodeId, readonly EndpointId[]>();

    async commission(setupCode: string): Promise<NodeId> {
        this.commissionCalls.push(setupCode);
        const failure = this.commissionFailure;
        this.commissionFailure = undefined;
        if (failure !== undefined) {
            throw failure;
        }
        if (this.commissioned === undefined) {
            throw new Error("Nothing to commission");
        }
        return this.commissioned;
    }

    async decommission(nodeId: NodeId, force?: boolean): Promise<void> {
        this.decommissionCalls.push({ nodeId, force });
        const failure = this.decommissionFailure;
        this.decommissionFailure = undefined;
        if (failure !== undefined) {
            throw failure;
        }
        this.onDecommission?.();
    }

    list(): readonly NodeId[] {
        return [...this.endpoints.keys()];
    }

    connectionOf(nodeId: NodeId): NodeConnection {
        return this.connections.get(nodeId) ?? "disconnected";
    }

    clustersOf(nodeId: NodeId): readonly ClusterState[] {
        return this.clusters.get(nodeId) ?? [];
    }

    getInfo(nodeId: NodeId): NodeInfo | null {
        const info = this.infos.get(nodeId);
        if (info === undefined) {
            throw new NodeNotFoundError(nodeId);
        }
        return info;
    }

    endpointsOf(nodeId: NodeId): readonly EndpointId[] {
        const endpoints = this.endpoints.get(nodeId);
        if (endpoints === undefined) {
            throw new NodeNotFoundError(nodeId);
        }
        return endpoints;
    }
}

/** An `EndpointGateway` that answers from what a test sets and keeps what it was asked. */
export class FakeEndpointGateway implements EndpointGateway {
    /** The shape `describe` answers for each endpoint; one with none is not exposed, as one without a peer. */
    readonly shapes = new Map<EndpointId, EndpointShape>();

    /** What `read` resolves with. */
    readValue: AttributeValue = null;

    /** What `invoke` resolves with: the fields of the response, or `null` for a response without data. */
    invokeResult: AttributeValue | null = null;

    /** What `read`, `write` and `invoke` throw, once, in place of answering. */
    interactionFailure: Error | undefined;

    readonly reads: { endpointId: EndpointId; clusterId: number; attributeId: number }[] = [];
    readonly writes: { endpointId: EndpointId; clusterId: number; attributeId: number; value: AttributeValue }[] = [];
    readonly invocations: {
        endpointId: EndpointId;
        clusterId: number;
        commandId: number;
        args: AttributeValue | undefined;
    }[] = [];

    read(endpointId: EndpointId, clusterId: number, attributeId: number): Promise<AttributeValue> {
        this.reads.push({ endpointId, clusterId, attributeId });
        return this.#answer(this.readValue);
    }

    async write(endpointId: EndpointId, clusterId: number, attributeId: number, value: AttributeValue): Promise<void> {
        this.writes.push({ endpointId, clusterId, attributeId, value });
        await this.#answer(undefined);
    }

    invoke(
        endpointId: EndpointId,
        clusterId: number,
        commandId: number,
        args?: AttributeValue,
    ): Promise<AttributeValue | null> {
        this.invocations.push({ endpointId, clusterId, commandId, args });
        return this.#answer(this.invokeResult);
    }

    describe(endpointId: EndpointId): EndpointShape {
        const shape = this.shapes.get(endpointId);
        if (shape === undefined) {
            throw new EndpointNotFoundError(endpointId);
        }
        return shape;
    }

    #answer<T>(value: T): Promise<T> {
        const failure = this.interactionFailure;
        this.interactionFailure = undefined;
        return failure === undefined ? Promise.resolve(value) : Promise.reject(failure);
    }
}
