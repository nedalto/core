declare const brand: unique symbol;
type Brand<T, B> = T & { readonly [brand]: B };

/** A commissioned device: `node_` and its Matter node id in decimal. */
export type NodeId = Brand<string, "NodeId">;

/**
 * A functional unit of a node, what the user sees as a device (a light, a switch, a sensor): `endpoint_`, the Matter
 * node id of its node, `_` and its Matter endpoint number, in decimal.
 */
export type EndpointId = Brand<string, "EndpointId">;

/** A user-defined group of endpoints, with no Matter counterpart: `room_` and its number in decimal. */
export type RoomId = Brand<string, "RoomId">;

const NODE_PREFIX = "node_";
const ENDPOINT_PREFIX = "endpoint_";
const ROOM_PREFIX = "room_";

// Twenty digits hold 2^64 − 1 and nineteen 2^63 − 1, and the caps spare `BigInt` a long text.
const NODE_ID = /^node_(0|[1-9][0-9]{0,19})$/;
const ENDPOINT_ID = /^endpoint_(0|[1-9][0-9]{0,19})_[1-9][0-9]{0,4}$/;
const ROOM_ID = /^room_(0|[1-9][0-9]{0,18})$/;

// A Matter node id is an unsigned 64-bit integer. Storing a larger number would not fail, since packages/database
// keeps its low 64 bits (`BigInt.asIntN`), but it would name another node.
const MAX_MATTER_ID = 2n ** 64n - 1n;

// The numbers of the endpoints that the hub exposes: Matter numbers them up to 65534 (@matter/types 0.18.1,
// `EndpointNumber.js`), and 0 is the administration of the node.
const MAX_ENDPOINT_NUMBER = 65534;

// The largest rowid SQLite gives: Node 26.13 fails to bind a larger number (`ERR_INVALID_ARG_VALUE`).
const MAX_ROW_ID = 2n ** 63n - 1n;

export const toNodeId = (matterId: bigint): NodeId => `${NODE_PREFIX}${matterId}` as NodeId;

export const toEndpointId = (nodeId: NodeId, number: number): EndpointId =>
    `${ENDPOINT_PREFIX}${nodeId.slice(NODE_PREFIX.length)}_${number}` as EndpointId;

export const toRoomId = (rowId: bigint): RoomId => `${ROOM_PREFIX}${rowId}` as RoomId;

/** The Matter node id, an unsigned 64-bit integer. */
export const parseNodeId = (nodeId: NodeId): bigint => BigInt(nodeId.slice(NODE_PREFIX.length));

/** The Matter node id and endpoint number. */
export function parseEndpointId(endpointId: EndpointId): { readonly matterId: bigint; readonly number: number } {
    const separator = endpointId.lastIndexOf("_");
    return {
        matterId: BigInt(endpointId.slice(ENDPOINT_PREFIX.length, separator)),
        number: Number(endpointId.slice(separator + 1)),
    };
}

/** The rowid SQLite gave the room. */
export const parseRoomId = (roomId: RoomId): bigint => BigInt(roomId.slice(ROOM_PREFIX.length));

/** Whether `value` is a `NodeId` in its canonical form, as `toNodeId` writes it. */
export const isNodeId = (value: unknown): value is NodeId =>
    typeof value === "string" && NODE_ID.test(value) && parseNodeId(value as NodeId) <= MAX_MATTER_ID;

/**
 * Whether `value` is an `EndpointId` in its canonical form, as `toEndpointId` writes it, and of an endpoint that the
 * hub can expose.
 */
export function isEndpointId(value: unknown): value is EndpointId {
    if (typeof value !== "string" || !ENDPOINT_ID.test(value)) {
        return false;
    }
    const { matterId, number } = parseEndpointId(value as EndpointId);
    return matterId <= MAX_MATTER_ID && number <= MAX_ENDPOINT_NUMBER;
}

/** Whether `value` is a `RoomId` in its canonical form, as `toRoomId` writes it. */
export const isRoomId = (value: unknown): value is RoomId =>
    typeof value === "string" && ROOM_ID.test(value) && parseRoomId(value as RoomId) <= MAX_ROW_ID;
