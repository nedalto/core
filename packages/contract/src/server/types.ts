import type { RoomId } from "../common/ids.ts";
import type { NoParams } from "../internal/valibot.ts";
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
    readonly rooms: readonly RoomState[];
}

/**
 * Every method of the API: the type of its params and of its `result`.
 * A method with nothing to return answers `null`.
 */
export interface MethodMap {
    "hub.subscribe": { params: NoParams; result: Snapshot };

    "room.list": { params: NoParams; result: readonly RoomState[] };
    "room.get": { params: RoomGetParams; result: RoomState };
    "room.add": { params: RoomAddParams; result: RoomId };
    "room.setName": { params: RoomSetNameParams; result: null };
    "room.remove": { params: RoomRemoveParams; result: null };
}
