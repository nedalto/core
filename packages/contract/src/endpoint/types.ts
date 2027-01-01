import type { EndpointId, NodeId, RoomId } from "../common/ids.ts";
import type { WireValue } from "../common/wire.ts";

/** What is stored for an endpoint. */
export interface EndpointRecord {
    readonly id: EndpointId;
    readonly nodeId: NodeId;

    /** The Matter endpoint number, unique within its node. */
    readonly number: number;

    /** The name that a client gave it, or `null` while it has none. */
    readonly name: string | null;
    readonly roomId: RoomId | null;
}

/** The value of an attribute, the fields of a command or its response. */
export type AttributeValue = WireValue;

/** An attribute of a cluster and its last known value. */
export interface AttributeState {
    /** The Matter attribute id. */
    readonly id: number;
    readonly value: AttributeValue;
}

/** A cluster of an endpoint or of a node, with its attributes and the commands the device accepts. */
export interface ClusterState {
    /** The Matter cluster id. */
    readonly id: number;

    /**
     * The attributes the cluster defines that have a known value, without the global ones or those that the device
     * leaves out of a non-empty AttributeList.
     */
    readonly attributes: readonly AttributeState[];

    /** The ids of the commands the device accepts. */
    readonly acceptedCommands: readonly number[];
}

/** What the Matter network knows about an endpoint. */
export interface EndpointShape {
    /**
     * The name of the device it belongs to: its label or, without one, the label or the name of its product.
     * `null` when the device gives none.
     */
    readonly deviceName: string | null;

    /** The endpoint this one hangs from, or `null` when it hangs from the root of the node. */
    readonly parentId: EndpointId | null;

    /** The Matter device type id, or `null` when the device has reported none. */
    readonly deviceType: number | null;
    readonly clusters: readonly ClusterState[];
}

/**
 * What a client sees of an endpoint: what is stored joined with what the Matter network knows.
 * `number` is how Matter names the endpoint inside a value, such as an entry of a Binding.
 */
export type EndpointState = EndpointRecord & EndpointShape;
