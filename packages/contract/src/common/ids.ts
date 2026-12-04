declare const brand: unique symbol;
type Brand<T, B> = T & { readonly [brand]: B };

/** A commissioned device: its Matter node id as 16 lowercase hex digits. */
export type NodeId = Brand<string, "NodeId">;

/**
 * A functional unit of a node, what the user sees as a device (a light, a switch, a sensor): the id of its node, `-`
 * and its Matter endpoint number in decimal.
 */
export type EndpointId = Brand<string, "EndpointId">;

/** A user-defined group of endpoints, with no Matter counterpart: its number in decimal. */
export type RoomId = Brand<string, "RoomId">;

const NODE_ID_LENGTH = 16;

// Nineteen digits hold 2^63 − 1, and the cap spares `BigInt` a long text.
const ROOM_ID = /^(0|[1-9][0-9]{0,18})$/;

// The largest rowid SQLite gives: Node 26.13 fails to bind a larger number (`ERR_INVALID_ARG_VALUE`).
const MAX_ROW_ID = 2n ** 63n - 1n;

export const toNodeId = (matterId: bigint): NodeId => matterId.toString(16).padStart(NODE_ID_LENGTH, "0") as NodeId;

export const toEndpointId = (nodeId: NodeId, number: number): EndpointId => `${nodeId}-${number}` as EndpointId;

export const toRoomId = (rowId: bigint): RoomId => String(rowId) as RoomId;

/** The Matter node id, an unsigned 64-bit integer. */
export const parseNodeId = (nodeId: NodeId): bigint => BigInt(`0x${nodeId}`);

/** The Matter node id and endpoint number. */
export const parseEndpointId = (endpointId: EndpointId): { readonly matterId: bigint; readonly number: number } => ({
    matterId: parseNodeId(endpointId.slice(0, NODE_ID_LENGTH) as NodeId),
    number: Number(endpointId.slice(NODE_ID_LENGTH + 1)),
});

/** Whether `value` is a `RoomId` in its canonical form, as `toRoomId` writes it. */
export const isRoomId = (value: unknown): value is RoomId =>
    typeof value === "string" && ROOM_ID.test(value) && BigInt(value) <= MAX_ROW_ID;
