import type { DatabaseSync, StatementSync } from "node:sqlite";

import type { EndpointId, NodeId, RoomId } from "@nedalto/contract/common/ids.ts";
import { EndpointNotFoundError } from "@nedalto/contract/endpoint/errors.ts";
import type { EndpointRepository } from "@nedalto/contract/endpoint/ports.ts";
import type { EndpointRecord } from "@nedalto/contract/endpoint/types.ts";

import { insertedRow, toEndpointRecord, toStoredEndpointKey, toStoredNodeId, toStoredRoomId } from "../rows.ts";

const COLUMNS = "node_id, number, name, room_id";
const KEY = "node_id = ? AND number = ?";
const PRESENT = "deleted_at IS NULL";

export class SqliteEndpointRepository implements EndpointRepository {
    readonly #findById: StatementSync;
    readonly #findAll: StatementSync;
    readonly #findByNode: StatementSync;
    readonly #insert: StatementSync;
    readonly #restore: StatementSync;
    readonly #updateName: StatementSync;
    readonly #updateRoom: StatementSync;
    readonly #delete: StatementSync;

    constructor(connection: DatabaseSync) {
        this.#findById = connection.prepare(`SELECT ${COLUMNS} FROM endpoints WHERE ${KEY} AND ${PRESENT}`);
        this.#findAll = connection.prepare(
            `SELECT ${COLUMNS} FROM endpoints WHERE ${PRESENT} ORDER BY node_id, number`,
        );
        this.#findByNode = connection.prepare(
            `SELECT ${COLUMNS} FROM endpoints WHERE node_id = ? AND ${PRESENT} ORDER BY number`,
        );
        this.#insert = connection.prepare(`INSERT INTO endpoints (node_id, number) VALUES (?, ?) RETURNING ${COLUMNS}`);
        this.#restore = connection.prepare(
            `UPDATE endpoints SET deleted_at = NULL WHERE ${KEY} AND NOT ${PRESENT} RETURNING ${COLUMNS}`,
        );
        this.#updateName = connection.prepare(`UPDATE endpoints SET name = ? WHERE ${KEY} AND ${PRESENT}`);
        this.#updateRoom = connection.prepare(`UPDATE endpoints SET room_id = ? WHERE ${KEY} AND ${PRESENT}`);
        this.#delete = connection.prepare(`UPDATE endpoints SET deleted_at = unixepoch() WHERE ${KEY} AND ${PRESENT}`);
    }

    findById(id: EndpointId): EndpointRecord | null {
        const row = this.#findById.get(...toStoredEndpointKey(id));
        return row === undefined ? null : toEndpointRecord(row);
    }

    findAll(): EndpointRecord[] {
        return this.#findAll.all().map(toEndpointRecord);
    }

    findByNode(nodeId: NodeId): EndpointRecord[] {
        return this.#findByNode.all(toStoredNodeId(nodeId)).map(toEndpointRecord);
    }

    create(id: EndpointId): EndpointRecord {
        const key = toStoredEndpointKey(id);
        return toEndpointRecord(this.#restore.get(...key) ?? insertedRow(this.#insert, ...key));
    }

    setName(id: EndpointId, name: string | null): void {
        if (this.#updateName.run(name, ...toStoredEndpointKey(id)).changes === 0) {
            throw new EndpointNotFoundError(id);
        }
    }

    setRoom(id: EndpointId, roomId: RoomId | null): void {
        const storedRoomId = roomId === null ? null : toStoredRoomId(roomId);
        if (this.#updateRoom.run(storedRoomId, ...toStoredEndpointKey(id)).changes === 0) {
            throw new EndpointNotFoundError(id);
        }
    }

    delete(id: EndpointId): void {
        if (this.#delete.run(...toStoredEndpointKey(id)).changes === 0) {
            throw new EndpointNotFoundError(id);
        }
    }
}
