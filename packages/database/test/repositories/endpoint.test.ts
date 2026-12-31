import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { type EndpointId, toEndpointId, toNodeId } from "@nedalto/contract/common/ids.ts";
import { EndpointNotFoundError } from "@nedalto/contract/endpoint/errors.ts";

import { openDatabase } from "../helpers/database.ts";

const isEndpointNotFound =
    (id: EndpointId) =>
    (error: unknown): boolean =>
        error instanceof EndpointNotFoundError && error.code === "NOT_FOUND_ERROR" && error.data.endpointId === id;

describe("SqliteEndpointRepository", () => {
    test("creates the endpoint without a name or a room and returns it as stored", async (context) => {
        const { node, endpoint } = await openDatabase(context);
        const { id: nodeId } = node.create(toNodeId(1n));

        const created = endpoint.create(toEndpointId(nodeId, 2));

        assert.deepEqual(created, { id: toEndpointId(nodeId, 2), nodeId, number: 2, name: null, roomId: null });
        assert.deepEqual(endpoint.findById(created.id), created);
    });

    test("returns null for an unknown id", async (context) => {
        const { endpoint } = await openDatabase(context);

        assert.equal(endpoint.findById(toEndpointId(toNodeId(1n), 1)), null);
    });

    test("findByNode returns the endpoints of that node ordered by number", async (context) => {
        const { node, endpoint } = await openDatabase(context);
        const { id: nodeId } = node.create(toNodeId(1n));
        const { id: otherId } = node.create(toNodeId(2n));
        const second = endpoint.create(toEndpointId(nodeId, 2));
        const first = endpoint.create(toEndpointId(nodeId, 1));
        endpoint.create(toEndpointId(otherId, 1));

        assert.deepEqual(endpoint.findByNode(nodeId), [first, second]);
    });

    test("findAll returns the endpoints ordered by node and then by number", async (context) => {
        const { node, endpoint } = await openDatabase(context);
        const { id: secondNode } = node.create(toNodeId(2n));
        const { id: firstNode } = node.create(toNodeId(1n));
        // Created against the expected order, so it cannot pass for the query's.
        const expected = [toEndpointId(firstNode, 1), toEndpointId(firstNode, 2), toEndpointId(secondNode, 1)]
            .toReversed()
            .map((created) => endpoint.create(created))
            .toReversed();

        assert.deepEqual(endpoint.findAll(), expected);
    });

    test("refuses an endpoint whose node does not exist", async (context) => {
        const { endpoint } = await openDatabase(context);

        // 787 is SQLITE_CONSTRAINT_FOREIGNKEY.
        assert.throws(() => endpoint.create(toEndpointId(toNodeId(1n), 1)), {
            code: "ERR_SQLITE_ERROR",
            errcode: 787,
        });
    });

    test("refuses a second endpoint with the same number on a node", async (context) => {
        const { node, endpoint } = await openDatabase(context);
        const { id: nodeId } = node.create(toNodeId(1n));
        endpoint.create(toEndpointId(nodeId, 1));

        // 1555 is SQLITE_CONSTRAINT_PRIMARYKEY.
        assert.throws(() => endpoint.create(toEndpointId(nodeId, 1)), { code: "ERR_SQLITE_ERROR", errcode: 1555 });
    });

    test("accepts the same number on different nodes", async (context) => {
        const { node, endpoint } = await openDatabase(context);
        const { id: firstId } = node.create(toNodeId(1n));
        const { id: secondId } = node.create(toNodeId(2n));

        endpoint.create(toEndpointId(firstId, 1));
        endpoint.create(toEndpointId(secondId, 1));

        assert.equal(endpoint.findAll().length, 2);
    });

    test("setName gives the endpoint a name and clears it with null, leaving the rest alone", async (context) => {
        const { node, room, endpoint } = await openDatabase(context);
        const { id: nodeId } = node.create(toNodeId(1n));
        const kitchen = room.create("Kitchen");
        const created = endpoint.create(toEndpointId(nodeId, 1));
        endpoint.setRoom(created.id, kitchen.id);

        endpoint.setName(created.id, "New");
        assert.deepEqual(endpoint.findById(created.id), { ...created, name: "New", roomId: kitchen.id });

        endpoint.setName(created.id, null);
        assert.deepEqual(endpoint.findById(created.id), { ...created, name: null, roomId: kitchen.id });
    });

    test("setRoom assigns the room and clears it with null", async (context) => {
        const { node, room, endpoint } = await openDatabase(context);
        const { id: nodeId } = node.create(toNodeId(1n));
        const kitchen = room.create("Kitchen");
        const created = endpoint.create(toEndpointId(nodeId, 1));

        endpoint.setRoom(created.id, kitchen.id);
        assert.equal(endpoint.findById(created.id)?.roomId, kitchen.id);

        endpoint.setRoom(created.id, null);
        assert.equal(endpoint.findById(created.id)?.roomId, null);
    });

    test("delete removes the endpoint and leaves its node and the other endpoints alone", async (context) => {
        const { node, endpoint } = await openDatabase(context);
        const created = node.create(toNodeId(1n));
        const removed = endpoint.create(toEndpointId(created.id, 1));
        const kept = endpoint.create(toEndpointId(created.id, 2));

        endpoint.delete(removed.id);

        assert.deepEqual(endpoint.findByNode(created.id), [kept]);
        assert.deepEqual(node.findById(created.id), created);
    });

    test("setName throws EndpointNotFoundError for an unknown id", async (context) => {
        const { endpoint } = await openDatabase(context);
        const id = toEndpointId(toNodeId(1n), 1);

        assert.throws(() => endpoint.setName(id, "x"), isEndpointNotFound(id));
    });

    test("setRoom throws EndpointNotFoundError for an unknown id", async (context) => {
        const { endpoint } = await openDatabase(context);
        const id = toEndpointId(toNodeId(1n), 1);

        assert.throws(() => endpoint.setRoom(id, null), isEndpointNotFound(id));
    });

    test("delete throws EndpointNotFoundError for an unknown id", async (context) => {
        const { endpoint } = await openDatabase(context);
        const id = toEndpointId(toNodeId(1n), 1);

        assert.throws(() => endpoint.delete(id), isEndpointNotFound(id));
    });
});
