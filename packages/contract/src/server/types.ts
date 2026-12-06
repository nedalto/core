import type { NodeId, RoomId } from "../common/ids.ts";
import type {
    EndpointGetParams,
    EndpointInvokeParams,
    EndpointReadParams,
    EndpointSetNameParams,
    EndpointSetRoomParams,
    EndpointWriteParams,
} from "../endpoint/schemas.ts";
import type { AttributeValue, EndpointState } from "../endpoint/types.ts";
import type { NoParams } from "../internal/valibot.ts";
import type {
    NodeCommissionParams,
    NodeDecommissionParams,
    NodeGetInfoParams,
    NodeGetParams,
} from "../node/schemas.ts";
import type { NodeInfo, NodeState } from "../node/types.ts";
import type { RoomAddParams, RoomGetParams, RoomRemoveParams, RoomSetNameParams } from "../room/schemas.ts";
import type { RoomState } from "../room/types.ts";

/** The version of the protocol, which a client declares in the handshake. */
export const SCHEMA_VERSION = 1;

/** The WebSocket subprotocol that a client offers with its token, and that the hub selects. */
export const SUBPROTOCOL = "nedalto";

/** The `code` of a JSON-RPC error. The code of an `AppError` travels in `data.code`. */
export const JsonRpcErrorCode = {
    ParseError: -32700,
    InvalidRequest: -32600,
    MethodNotFound: -32601,

    /** Also where a `ValidationError` lands. */
    InvalidParams: -32602,

    /** Where an `InternalError` lands, and any failure that is not an `AppError`. */
    InternalError: -32603,

    /** Every other `AppError`. */
    ApplicationError: -32000,
} as const satisfies Record<string, number>;

/**
 * The code with which the hub closes a connection whose handshake it refuses, in the range RFC 6455 leaves to
 * applications.
 */
export const HandshakeCloseCode = {
    /** The subprotocols offered are not exactly `nedalto` and the token. */
    Unauthorized: 4401,

    /** The client declared no schema version, or one the hub does not speak. */
    SchemaVersionMismatch: 4426,
} as const satisfies Record<string, number>;

export type HandshakeCloseCode = (typeof HandshakeCloseCode)[keyof typeof HandshakeCloseCode];

/** The state of the hub at the moment a client subscribes, which `hub.subscribe` returns. */
export interface Snapshot {
    readonly nodes: readonly NodeState[];
    readonly endpoints: readonly EndpointState[];
    readonly rooms: readonly RoomState[];
}

/**
 * Every method of the API: the type of its params and of its `result`.
 * A method with nothing to return answers `null`.
 */
export interface MethodMap {
    "hub.subscribe": { params: NoParams; result: Snapshot };

    "node.list": { params: NoParams; result: readonly NodeState[] };
    "node.get": { params: NodeGetParams; result: NodeState };

    /** `null` while the hub does not know what the node reports: it has not read it yet, or has lost it. */
    "node.getInfo": { params: NodeGetInfoParams; result: NodeInfo | null };

    /** Joins the device that the setup code names, from its manual pairing code or its QR payload, to the fabric. */
    "node.commission": { params: NodeCommissionParams; result: NodeId };

    /**
     * Removes the node from the fabric and from the hub, and waits for the device as long as the Matter SDK does: up to
     * about 90 s for one that is off (`defaultConnectionTimeout` in @matter/protocol 0.18.0).
     * With `force` the node is removed without contacting the device, which keeps the fabric until it is factory reset:
     * until then, commissioning it again fails with `already-commissioned`.
     */
    "node.decommission": { params: NodeDecommissionParams; result: null };

    "endpoint.list": { params: NoParams; result: readonly EndpointState[] };
    "endpoint.get": { params: EndpointGetParams; result: EndpointState };
    "endpoint.read": { params: EndpointReadParams; result: AttributeValue };
    "endpoint.write": { params: EndpointWriteParams; result: null };

    /**
     * `args` holds the fields of the command as an object, and a command without fields takes none.
     * Returns the fields of the response, or `null` when the command has none.
     */
    "endpoint.invoke": { params: EndpointInvokeParams; result: AttributeValue | null };
    "endpoint.setName": { params: EndpointSetNameParams; result: null };
    "endpoint.setRoom": { params: EndpointSetRoomParams; result: null };

    "room.list": { params: NoParams; result: readonly RoomState[] };
    "room.get": { params: RoomGetParams; result: RoomState };
    "room.add": { params: RoomAddParams; result: RoomId };
    "room.setName": { params: RoomSetNameParams; result: null };
    "room.remove": { params: RoomRemoveParams; result: null };
}
