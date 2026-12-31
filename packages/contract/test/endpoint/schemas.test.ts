import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toEndpointId, toNodeId, toRoomId } from "../../src/common/ids.ts";
import {
    validateGetParams,
    validateInvokeParams,
    validateListParams,
    validateReadParams,
    validateSetNameParams,
    validateSetRoomParams,
    validateWriteParams,
} from "../../src/endpoint/schemas.ts";
import { rejectedPaths } from "../helpers/validation.ts";

const ID = toEndpointId(toNodeId(10n), 2);

const write = (value: unknown): unknown => validateWriteParams({ id: ID, clusterId: 6, attributeId: 0x4001, value });

describe("validateListParams", () => {
    test("accepts params that are omitted or empty", () => {
        assert.doesNotThrow(() => validateListParams(undefined));
        assert.doesNotThrow(() => validateListParams({}));
    });

    test("rejects a member", () => {
        assert.deepEqual(rejectedPaths(validateListParams, { id: ID }), ["id"]);
    });
});

describe("validateGetParams", () => {
    test("returns the id", () => {
        assert.deepEqual(validateGetParams({ id: ID }), { id: ID });
    });

    test("rejects a missing id and an id that is not an endpoint id in its canonical form", () => {
        for (const params of [{}, { id: `${ID}_` }, { id: "endpoint_000000000000000a_0" }, { id: 2 }]) {
            assert.deepEqual(rejectedPaths(validateGetParams, params), ["id"], JSON.stringify(params));
        }
    });

    test("rejects a member the method does not take", () => {
        assert.deepEqual(rejectedPaths(validateGetParams, { id: ID, extra: 1 }), ["extra"]);
    });
});

describe("validateReadParams", () => {
    test("returns the endpoint, the cluster and the attribute", () => {
        const params = { id: ID, clusterId: 6, attributeId: 0 };
        assert.deepEqual(validateReadParams(params), params);
    });

    test("rejects a cluster or an attribute that is missing or not a number, listing every issue", () => {
        assert.deepEqual(rejectedPaths(validateReadParams, { id: ID, clusterId: "6" }), ["clusterId", "attributeId"]);
    });
});

describe("validateWriteParams", () => {
    test("returns the value as it is, null, tags and other keys that start with $ included", () => {
        for (const value of [
            null,
            30,
            "on",
            [{ node: 11, endpoint: 1 }],
            { $integer: "18446744073709551615" },
            { $x: 1 },
        ]) {
            assert.deepEqual(write(value), { id: ID, clusterId: 6, attributeId: 0x4001, value }, JSON.stringify(value));
        }
    });

    test("rejects a missing value", () => {
        assert.deepEqual(rejectedPaths(validateWriteParams, { id: ID, clusterId: 6, attributeId: 0x4001 }), ["value"]);
    });
});

describe("validateInvokeParams", () => {
    test("returns the command, with its arguments as they are or without them", () => {
        const params = { id: ID, clusterId: 4, commandId: 2 };
        assert.deepEqual(validateInvokeParams(params), params);
        const withArgs = { ...params, args: { groupList: [{ $integer: "1" }] } };
        assert.deepEqual(validateInvokeParams(withArgs), withArgs);
    });

    test("rejects a command that is not a number and a member the method does not take", () => {
        assert.deepEqual(rejectedPaths(validateInvokeParams, { id: ID, clusterId: 6, commandId: "2", extra: 1 }), [
            "commandId",
            "extra",
        ]);
    });
});

describe("validateSetNameParams", () => {
    test("returns the name, or null to clear the one that the endpoint has", () => {
        assert.deepEqual(validateSetNameParams({ id: ID, name: "Lamp" }), { id: ID, name: "Lamp" });
        assert.deepEqual(validateSetNameParams({ id: ID, name: null }), { id: ID, name: null });
    });

    test("rejects a name that is missing or not valid", () => {
        for (const params of [{ id: ID }, { id: ID, name: " " }]) {
            assert.deepEqual(rejectedPaths(validateSetNameParams, params), ["name"], JSON.stringify(params));
        }
    });
});

describe("validateSetRoomParams", () => {
    test("returns the room, or null to take the endpoint out of its room", () => {
        const roomId = toRoomId(7);
        assert.deepEqual(validateSetRoomParams({ id: ID, roomId }), { id: ID, roomId });
        assert.deepEqual(validateSetRoomParams({ id: ID, roomId: null }), { id: ID, roomId: null });
    });

    test("rejects a room that is missing or is not a room id in its canonical form", () => {
        for (const params of [{ id: ID }, { id: ID, roomId: "room_07" }, { id: ID, roomId: 7 }]) {
            assert.deepEqual(rejectedPaths(validateSetRoomParams, params), ["roomId"], JSON.stringify(params));
        }
    });
});
