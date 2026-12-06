import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toNodeId } from "../../src/common/ids.ts";
import {
    validateCommissionParams,
    validateDecommissionParams,
    validateGetInfoParams,
    validateGetParams,
    validateListParams,
} from "../../src/node/schemas.ts";
import { rejectedPaths } from "../helpers/validation.ts";

const ID = toNodeId(10n);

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

    test("rejects a missing id and an id that is not a node id in its canonical form", () => {
        for (const params of [{}, { id: "a" }, { id: ID.toUpperCase() }, { id: 10 }]) {
            assert.deepEqual(rejectedPaths(validateGetParams, params), ["id"], JSON.stringify(params));
        }
    });

    test("rejects a member the method does not take", () => {
        assert.deepEqual(rejectedPaths(validateGetParams, { id: ID, extra: 1 }), ["extra"]);
    });
});

describe("validateGetInfoParams", () => {
    test("returns the id", () => {
        assert.deepEqual(validateGetInfoParams({ id: ID }), { id: ID });
    });

    test("rejects a missing id and a member the method does not take", () => {
        assert.deepEqual(rejectedPaths(validateGetInfoParams, { name: "Lamp" }), ["id", "name"]);
    });
});

describe("validateCommissionParams", () => {
    test("returns the setup code as it is, whatever its form", () => {
        for (const setupCode of ["34970112332", "MT:Y.K90AFN00KA0648G00"]) {
            assert.deepEqual(validateCommissionParams({ setupCode }), { setupCode });
        }
    });

    test("rejects a setup code that is missing, empty or not a string", () => {
        for (const params of [{}, { setupCode: "" }, { setupCode: 34970112332 }]) {
            assert.deepEqual(rejectedPaths(validateCommissionParams, params), ["setupCode"], JSON.stringify(params));
        }
    });
});

describe("validateDecommissionParams", () => {
    test("returns the id, with force when it is given", () => {
        assert.deepEqual(validateDecommissionParams({ id: ID }), { id: ID });
        assert.deepEqual(validateDecommissionParams({ id: ID, force: true }), { id: ID, force: true });
    });

    test("rejects a force that is not a boolean and a member the method does not take", () => {
        assert.deepEqual(rejectedPaths(validateDecommissionParams, { id: ID, force: "yes", extra: 1 }), [
            "force",
            "extra",
        ]);
    });
});
