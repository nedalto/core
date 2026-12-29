declare const brand: unique symbol;
type Brand<T, B> = T & { readonly [brand]: B };

/** A commissioned device: `node_` and its Matter node id, in 16 hexadecimal digits. */
export type NodeId = Brand<string, "NodeId">;

/**
 * A functional unit of a node, what the user sees as a device (a light, a switch, a sensor): `endpoint_`, the Matter
 * node id of its node as in a `NodeId`, `_` and its Matter endpoint number in decimal.
 */
export type EndpointId = Brand<string, "EndpointId">;

/** A user-defined group of endpoints, with no Matter counterpart: `room_` and its number in decimal. */
export type RoomId = Brand<string, "RoomId">;

const NODE_PREFIX = "node_";
const ENDPOINT_PREFIX = "endpoint_";
const ROOM_PREFIX = "room_";

const NODE_ID = /^node_[0-9a-f]{16}$/;
const ENDPOINT_ID = /^endpoint_[0-9a-f]{16}_[1-9][0-9]{0,4}$/;
// Fifteen digits, which a `number` holds exactly: SQLite numbers the rooms from 1, one by one.
const ROOM_ID = /^room_[1-9][0-9]{0,14}$/;

// The numbers of the endpoints that the hub exposes: Matter numbers them up to 65534 (@matter/types 0.18.2,
// `EndpointNumber.js`), and 0 is the administration of the node.
const MAX_ENDPOINT_NUMBER = 65534;

/** The Matter node id in 16 hexadecimal digits: the `NodeId` without its prefix. */
export const nodeIdToHex = (nodeId: NodeId): string => nodeId.slice(NODE_PREFIX.length);

/** The `NodeId` with these 16 hexadecimal digits: the inverse of `nodeIdToHex`. */
export const nodeIdFromHex = (hex: string): NodeId => `${NODE_PREFIX}${hex}` as NodeId;

export const toNodeId = (matterId: bigint): NodeId => nodeIdFromHex(matterId.toString(16).padStart(16, "0"));

export const toEndpointId = (nodeId: NodeId, number: number): EndpointId =>
    `${ENDPOINT_PREFIX}${nodeIdToHex(nodeId)}_${number}` as EndpointId;

export const toRoomId = (rowId: number): RoomId => `${ROOM_PREFIX}${rowId}` as RoomId;

/** The Matter node id, an unsigned 64-bit integer. */
export const parseNodeId = (nodeId: NodeId): bigint => BigInt(`0x${nodeIdToHex(nodeId)}`);

/** The node of the endpoint and its Matter endpoint number. */
export function parseEndpointId(endpointId: EndpointId): { readonly nodeId: NodeId; readonly number: number } {
    const separator = endpointId.lastIndexOf("_");
    return {
        nodeId: nodeIdFromHex(endpointId.slice(ENDPOINT_PREFIX.length, separator)),
        number: Number(endpointId.slice(separator + 1)),
    };
}

/** The rowid SQLite gave the room. */
export const parseRoomId = (roomId: RoomId): number => Number(roomId.slice(ROOM_PREFIX.length));

/** Whether `value` is a `NodeId` in its canonical form, as `toNodeId` writes it. */
export const isNodeId = (value: unknown): value is NodeId => typeof value === "string" && NODE_ID.test(value);

/**
 * Whether `value` is an `EndpointId` in its canonical form, as `toEndpointId` writes it, and of an endpoint that the
 * hub can expose.
 */
export const isEndpointId = (value: unknown): value is EndpointId =>
    typeof value === "string" &&
    ENDPOINT_ID.test(value) &&
    parseEndpointId(value as EndpointId).number <= MAX_ENDPOINT_NUMBER;

/** Whether `value` is a `RoomId` in its canonical form, as `toRoomId` writes it. */
export const isRoomId = (value: unknown): value is RoomId => typeof value === "string" && ROOM_ID.test(value);
