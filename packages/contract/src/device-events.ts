import type { EventBus } from "./common/bus.ts";
import type { EndpointId, NodeId } from "./common/ids.ts";
import type { AttributeValue } from "./endpoint/types.ts";
import type { NodeConnection } from "./node/types.ts";

// Every name starts with `$`, so that a reader tells these from the events clients receive.
type Prefixed<TEventMap extends { [K in keyof TEventMap]: K extends `$${string}:${string}` ? object : never }> =
    TEventMap;

/**
 * What the Matter controller notices of the devices, for the hub to act on before it tells clients.
 * Clients never receive these: they say nothing about whether the hub has stored the node or endpoint they name.
 * See `docs/decisions/0007-device-notices-and-client-events-on-one-bus.md`.
 */
export type DeviceEventMap = Prefixed<{
    /** The connection of the node took a new value. */
    "$node:connection-changed": {
        readonly nodeId: NodeId;
        readonly connection: NodeConnection;
    };

    /** An attribute of a cluster that `NodeGateway.clustersOf` gives took a new value. */
    "$node:attribute-changed": {
        readonly nodeId: NodeId;
        readonly clusterId: number;
        readonly attributeId: number;
        readonly value: AttributeValue;
    };

    /** The clusters of the node, or the attributes of one, may have changed: `NodeGateway.clustersOf` gives them. */
    "$node:shape-changed": {
        readonly nodeId: NodeId;
    };

    /** The endpoints of the node may have changed: `NodeGateway.endpointsOf` says which it has. */
    "$node:endpoints-changed": {
        readonly nodeId: NodeId;
    };

    /** The controller no longer has the node, whoever removed it. */
    "$node:deleted": {
        readonly nodeId: NodeId;
    };

    /** An attribute of the endpoint took a new value. */
    "$endpoint:attribute-changed": {
        readonly endpointId: EndpointId;
        readonly clusterId: number;
        readonly attributeId: number;
        readonly value: AttributeValue;
    };

    /**
     * The endpoint gained or lost a cluster, or an attribute or an accepted command of one, or changed its device type,
     * or its device took another name: `EndpointGateway.describe` gives its new shape.
     */
    "$endpoint:shape-changed": {
        readonly endpointId: EndpointId;
    };
}>;

export type DeviceEventBus = EventBus<DeviceEventMap>;
