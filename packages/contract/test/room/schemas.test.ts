import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toRoomId } from "../../src/common/ids.ts";
import {
    validateAddParams,
    validateGetParams,
    validateListParams,
    validateRemoveParams,
    validateSetNameParams,
} from "../../src/room/schemas.ts";
import { rejectedPaths } from "../helpers/validation.ts";

const ID = toRoomId(7n);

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

    test("rejects a missing id and an id that is not a room id in its canonical form", () => {
        for (const params of [{}, { id: "kitchen" }, { id: "room_07" }, { id: 7 }]) {
            assert.deepEqual(rejectedPaths(validateGetParams, params), ["id"], JSON.stringify(params));
        }
    });

    test("rejects a member the method does not take", () => {
        assert.deepEqual(rejectedPaths(validateGetParams, { id: ID, extra: 1 }), ["extra"]);
    });
});

describe("validateAddParams", () => {
    test("returns the name", () => {
        assert.deepEqual(validateAddParams({ name: "Kitchen" }), { name: "Kitchen" });
    });

    test("rejects a name that is missing, not a string or not valid, listing every issue", () => {
        assert.deepEqual(rejectedPaths(validateAddParams, {}), ["name"]);
        assert.deepEqual(rejectedPaths(validateAddParams, { name: 5 }), ["name"]);
        assert.deepEqual(rejectedPaths(validateAddParams, { name: "", extra: 1 }), ["name", "extra"]);
    });
});

describe("validateSetNameParams", () => {
    test("returns the id and the name", () => {
        assert.deepEqual(validateSetNameParams({ id: ID, name: "Hall" }), { id: ID, name: "Hall" });
    });

    test("rejects what is missing or not valid, listing every issue", () => {
        assert.deepEqual(rejectedPaths(validateSetNameParams, { id: "x" }), ["id", "name"]);
    });
});

describe("validateRemoveParams", () => {
    test("returns the id", () => {
        assert.deepEqual(validateRemoveParams({ id: ID }), { id: ID });
    });

    test("rejects a missing id and a member the method does not take", () => {
        assert.deepEqual(rejectedPaths(validateRemoveParams, { name: "Hall" }), ["id", "name"]);
    });
});
