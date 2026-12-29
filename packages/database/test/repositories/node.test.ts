import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";

import { toNodeId } from "@nedalto/contract/common/ids.ts";
import { NodeNotFoundError } from "@nedalto/contract/node/errors.ts";

import { createSqliteDatabase } from "../../src/database.ts";
import { defer } from "../helpers/cleanup.ts";
import { openDatabase, temporaryDatabasePath } from "../helpers/database.ts";
import { RecordingLogger } from "../helpers/logger.ts";

describe("SqliteNodeRepository", () => {
    test("returns the created node by id", async (context) => {
        const { node } = await openDatabase(context);
        const id = toNodeId(1n);

        const created = node.create(id);

        assert.deepEqual(created, { id });
        assert.deepEqual(node.findById(id), created);
    });

    // A later version of the hub reads the files that this one writes.
    test("stores a node under the 16 hexadecimal digits of its id", async (context) => {
        const path = temporaryDatabasePath(context);
        const database = createSqliteDatabase(path, new RecordingLogger());
        defer(context, () => database.stop());
        await database.start();
        const raw = new DatabaseSync(path);
        defer(context, () => raw.close());

        database.node.create(toNodeId(0x9a065d0844bfcea6n));

        assert.equal(raw.prepare("SELECT id FROM nodes").get()?.id, "9a065d0844bfcea6");
    });

    test("returns null for an unknown id", async (context) => {
        const { node } = await openDatabase(context);

        assert.equal(node.findById(toNodeId(1n)), null);
    });

    test("lists the nodes ordered by id", async (context) => {
        const { node } = await openDatabase(context);
        const second = node.create(toNodeId(2n));
        const first = node.create(toNodeId(1n));

        assert.deepEqual(node.findAll(), [first, second]);
    });

    test("refuses a second node with the same id", async (context) => {
        const { node } = await openDatabase(context);
        node.create(toNodeId(1n));

        // 1555 is SQLITE_CONSTRAINT_PRIMARYKEY.
        assert.throws(() => node.create(toNodeId(1n)), { code: "ERR_SQLITE_ERROR", errcode: 1555 });
    });

    test("delete removes the node", async (context) => {
        const { node } = await openDatabase(context);
        const { id } = node.create(toNodeId(1n));

        node.delete(id);

        assert.equal(node.findById(id), null);
    });

    test("delete throws NodeNotFoundError for an unknown id", async (context) => {
        const { node } = await openDatabase(context);
        const id = toNodeId(1n);

        assert.throws(
            () => node.delete(id),
            (error) =>
                error instanceof NodeNotFoundError && error.code === "NOT_FOUND_ERROR" && error.data.nodeId === id,
        );
    });

    test("delete removes the endpoints of the node and keeps those of other nodes", async (context) => {
        const { node, endpoint } = await openDatabase(context);
        const removed = node.create(toNodeId(1n));
        const kept = node.create(toNodeId(2n));
        endpoint.create({ nodeId: removed.id, number: 1, name: "Light" });
        const keptEndpoint = endpoint.create({ nodeId: kept.id, number: 1, name: "Lamp" });

        node.delete(removed.id);

        assert.deepEqual(endpoint.findAll(), [keptEndpoint]);
    });
});
