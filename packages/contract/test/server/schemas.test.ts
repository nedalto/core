import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
    validateClientMessage,
    validateParamsByName,
    validateServerMessage,
    validateSubscribeParams,
} from "../../src/server/schemas.ts";
import { issuesOf, rejectedPaths } from "../helpers/validation.ts";

describe("validateClientMessage", () => {
    test("returns a request, whose params can be by name or by position", () => {
        const byName = { jsonrpc: "2.0", method: "room.get", params: { id: "x" }, id: 1 };
        const byPosition = { jsonrpc: "2.0", method: "room.get", params: ["x"], id: "a" };

        assert.deepEqual(validateClientMessage(byName), byName);
        assert.deepEqual(validateClientMessage(byPosition), byPosition);
    });

    test("returns a request whose id is a string or a safe integer", () => {
        for (const id of ["", "a", 0, -1, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]) {
            const request = { jsonrpc: "2.0", method: "room.list", id };

            assert.deepEqual(validateClientMessage(request), request, String(id));
        }
    });

    test("returns a notification when there is no id", () => {
        const notification = { jsonrpc: "2.0", method: "room.list" };

        assert.deepEqual(validateClientMessage(notification), notification);
    });

    test("rejects a batch, saying that batches are not supported", () => {
        for (const batch of [[{ jsonrpc: "2.0", method: "room.list", id: 1 }], []]) {
            assert.deepEqual(issuesOf(validateClientMessage, batch), [
                { path: null, message: "batches are not supported" },
            ]);
        }
    });

    test("rejects what is not an envelope", () => {
        const cases = [
            { message: {}, paths: ["jsonrpc", "method"] },
            { message: { jsonrpc: "1.0", method: "room.list", id: 1 }, paths: ["jsonrpc"] },
            { message: { jsonrpc: "2.0", id: 1 }, paths: ["method"] },
            { message: { jsonrpc: "2.0", method: "", id: 1 }, paths: ["method"] },
            { message: { jsonrpc: "2.0", method: "room.list", params: null, id: 1 }, paths: ["params"] },
            { message: { jsonrpc: "2.0", method: "room.list", params: "x", id: 1 }, paths: ["params"] },
        ];
        for (const { message, paths } of cases) {
            assert.deepEqual(rejectedPaths(validateClientMessage, message), paths, JSON.stringify(message));
        }
    });

    test("judges a message with an invalid id as a request, and says why the id is invalid", () => {
        for (const id of [null, {}, [], true, 1.5, 2 ** 53, -(2 ** 53)]) {
            assert.deepEqual(issuesOf(validateClientMessage, { jsonrpc: "2.0", method: "room.list", id }), [
                {
                    path: "id",
                    message:
                        "id must be a string or an integer from -(2^53 - 1) to 2^53 - 1, which the hub reads exactly",
                },
            ]);
        }
    });

    test("says which member is wrong, in a request if there is an id and in a notification if not", () => {
        const cases = [
            {
                message: { jsonrpc: "2.0", method: "room.list", param: {}, id: 1 },
                issues: [{ path: "param", message: "is not allowed" }],
            },
            { message: { method: "room.list", id: 1 }, issues: [{ path: "jsonrpc", message: "is required" }] },
            { message: { jsonrpc: "2.0", method: 5 }, issues: [{ path: "method", message: "must be string, not 5" }] },
            {
                message: { jsonrpc: "2.0", method: "room.list", params: null },
                issues: [{ path: "params", message: "must be (Array | Object), not null" }],
            },
        ];
        for (const { message, issues } of cases) {
            assert.deepEqual(issuesOf(validateClientMessage, message), issues, JSON.stringify(message));
        }
    });

    test("says what a message must be when it is not an object", () => {
        for (const message of [null, "room.list", 1, true]) {
            assert.deepEqual(
                issuesOf(validateClientMessage, message),
                [{ path: null, message: "message must be a JSON-RPC request or notification" }],
                JSON.stringify(message),
            );
        }
    });
});

describe("validateParamsByName", () => {
    test("accepts params that are omitted or an object", () => {
        assert.doesNotThrow(() => validateParamsByName(undefined));
        assert.doesNotThrow(() => validateParamsByName({ id: "x" }));
    });

    test("rejects params by position, empty or not", () => {
        assert.deepEqual(rejectedPaths(validateParamsByName, []), [null]);
        assert.deepEqual(rejectedPaths(validateParamsByName, ["x"]), [null]);
    });
});

describe("validateSubscribeParams", () => {
    test("accepts params that are omitted or empty", () => {
        assert.doesNotThrow(() => validateSubscribeParams(undefined));
        assert.doesNotThrow(() => validateSubscribeParams({}));
    });

    test("rejects a member", () => {
        assert.deepEqual(rejectedPaths(validateSubscribeParams, { extra: 1 }), ["extra"]);
    });
});

describe("validateServerMessage", () => {
    const valid = [
        { title: "a response with a result", message: { jsonrpc: "2.0", id: 1, result: { rooms: [] } } },
        { title: "a response whose result is null", message: { jsonrpc: "2.0", id: "a", result: null } },
        {
            title: "an error response to a request that could not be read",
            message: { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
        },
        {
            title: "an error response with data",
            message: {
                jsonrpc: "2.0",
                id: 1,
                error: { code: -32000, message: "x", data: { code: "NOT_FOUND_ERROR" } },
            },
        },
        { title: "a notification", message: { jsonrpc: "2.0", method: "room:removed", params: { roomId: "room_7" } } },
    ];
    for (const { title, message } of valid) {
        test(`accepts ${title}`, () => {
            assert.deepEqual(validateServerMessage(message), message);
        });
    }

    const invalid = [
        {
            title: "an error whose code is not an integer",
            message: { jsonrpc: "2.0", id: 1, error: { code: 1.5, message: "x" } },
            paths: ["error.code"],
        },
        {
            title: "a message of another JSON-RPC version",
            message: { jsonrpc: "1.0", id: 1, result: 1 },
            paths: ["jsonrpc"],
        },
        {
            title: "a success response whose id is null",
            message: { jsonrpc: "2.0", id: null, result: 1 },
            paths: ["id"],
        },
    ];
    for (const { title, message, paths } of invalid) {
        test(`throws ValidationError for ${title}`, () => {
            assert.deepEqual(rejectedPaths(validateServerMessage, message), paths);
        });
    }

    test("says which member is wrong, judging a message by its id and its error", () => {
        const cases = [
            { message: { jsonrpc: "2.0", id: 1 }, issues: [{ path: "result", message: "is required" }] },
            {
                message: { jsonrpc: "2.0", id: 1, result: 1, error: { code: 1, message: "x" } },
                issues: [{ path: "result", message: "is not allowed" }],
            },
            {
                message: { jsonrpc: "2.0", id: 1, error: { code: 1 } },
                issues: [{ path: "error.message", message: "is required" }],
            },
            { message: { jsonrpc: "2.0", params: {} }, issues: [{ path: "method", message: "is required" }] },
        ];
        for (const { message, issues } of cases) {
            assert.deepEqual(issuesOf(validateServerMessage, message), issues, JSON.stringify(message));
        }
    });

    test("says what a message must be when it is not an object", () => {
        for (const message of [null, "x", 1, []]) {
            assert.deepEqual(
                issuesOf(validateServerMessage, message),
                [{ path: null, message: "message must be a JSON-RPC response or notification" }],
                JSON.stringify(message),
            );
        }
    });
});
