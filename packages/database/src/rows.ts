import type { DatabaseSync, SQLInputValue, SQLOutputValue, StatementSync } from "node:sqlite";

import {
    type EndpointId,
    type NodeId,
    nodeIdFromHex,
    nodeIdToHex,
    parseEndpointId,
    parseRoomId,
    type RoomId,
    toEndpointId,
    toRoomId,
} from "@nedalto/contract/common/ids.ts";
import type { EndpointRecord } from "@nedalto/contract/endpoint/types.ts";
import type { NodeRecord } from "@nedalto/contract/node/types.ts";
import type { RoomRecord } from "@nedalto/contract/room/types.ts";

// A row as node:sqlite returns it, every column untyped. The assertions on rows are safe because
// every table is STRICT: SQLite checks the type of each column when it is written, so what a
// column holds on reading is what its declaration says.
type Row = Record<string, SQLOutputValue>;

export const readUserVersion = (connection: DatabaseSync): number =>
    // SQLite always answers `PRAGMA user_version` with one row holding an integer.
    (connection.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;

export const insertedRow = (statement: StatementSync, ...values: SQLInputValue[]): Row =>
    // An `INSERT … RETURNING` yields one row whenever the insert does not throw.
    statement.get(...values) as Row;

export const toStoredNodeId = (nodeId: NodeId): string => nodeIdToHex(nodeId);

export function toStoredEndpointKey(endpointId: EndpointId): [nodeId: string, number: number] {
    const { nodeId, number } = parseEndpointId(endpointId);
    return [toStoredNodeId(nodeId), number];
}

export const toStoredRoomId = (roomId: RoomId): number => parseRoomId(roomId);

export const toNodeRecord = (row: Row): NodeRecord => ({ id: nodeIdFromHex(row.id as string) });

export function toEndpointRecord(row: Row): EndpointRecord {
    const nodeId = nodeIdFromHex(row.node_id as string);
    const number = row.number as number;
    return {
        id: toEndpointId(nodeId, number),
        nodeId,
        number,
        name: row.name as string | null,
        roomId: row.room_id === null ? null : toRoomId(row.room_id as number),
    };
}

export const toRoomRecord = (row: Row): RoomRecord => ({
    id: toRoomId(row.id as number),
    name: row.name as string,
});
