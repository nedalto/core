import type { NodeId } from "../common/ids.ts";
import type { TaggedInteger } from "../common/wire.ts";
import type { ClusterState } from "../endpoint/types.ts";

/** What is stored for a node. */
export interface NodeRecord {
    readonly id: NodeId;
}

/**
 * How the hub stands with a node now.
 * See `docs/protocol.md` for what each value means to a client.
 */
export type NodeConnection = "connected" | "disconnected" | "reconnecting" | "waiting-for-discovery";

/** What a client sees of a node: what is stored joined with how the hub stands with it and what its device reports. */
export interface NodeState {
    readonly id: NodeId;
    readonly connection: NodeConnection;

    /**
     * What the device reports for all of it: its battery or supply (Power Source) and its meters (Electrical Power
     * Measurement and Electrical Energy Measurement). It can report them on an endpoint too, or only there, or not
     * at all.
     */
    readonly clusters: readonly ClusterState[];
}

/** What a node reports about itself, from its Basic Information cluster. */
export interface NodeInfo {
    readonly id: NodeId;

    /**
     * The Matter node id, an unsigned 64-bit integer, in the form of any integer on the wire, so that it compares with
     * a node id inside a value, such as the node of an entry of a Binding.
     * See `docs/decisions/0004-integers-and-bytes-of-device-values.md`.
     */
    readonly matterId: number | TaggedInteger;

    /** Epoch milliseconds of the commissioning, or `null` when the node does not report it. */
    readonly commissionedAt: number | null;

    /** The name of the device, by the rule of `EndpointShape.deviceName`. */
    readonly deviceName: string | null;

    readonly vendorName: string;
    readonly productName: string;
    readonly vendorId: number;
    readonly productId: number;
    readonly hardwareVersion: number;
    readonly softwareVersion: number;
    readonly softwareVersionString: string;
}
