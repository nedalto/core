import assert from "node:assert/strict";
import { describe, test } from "node:test";

import * as v from "valibot";

import { nameSchema, parseOrThrow } from "../../src/internal/valibot.ts";
import { issuesOf } from "../helpers/validation.ts";

const accepts = (name: unknown): boolean => v.safeParse(nameSchema, name).success;

describe("nameSchema", () => {
    test("accepts a name of at most 32 bytes in UTF-8, counting bytes and not characters", () => {
        assert.equal(accepts("a".repeat(32)), true);
        assert.equal(accepts("é".repeat(16)), true);
        assert.equal(accepts("💡".repeat(8)), true);
    });

    test("rejects a name of more than 32 bytes in UTF-8, though it has fewer than 32 characters", () => {
        assert.equal(accepts("a".repeat(33)), false);
        assert.equal(accepts("é".repeat(17)), false);
        assert.equal(accepts("💡".repeat(9)), false);
    });

    test("rejects a blank name and what is not a string", () => {
        for (const name of ["", " ", "\t\n", 5]) {
            assert.equal(accepts(name), false, JSON.stringify(name));
        }
    });

    test("rejects a lone surrogate, which SQLite would store as U+FFFD", () => {
        assert.equal(accepts("Kit\ud800chen"), false);
        assert.equal(accepts("Kitchen\udc00"), false);
    });

    test("rejects U+001F, instead of cutting the name there", () => {
        assert.equal(accepts("Kitchen\u001f"), false);
        assert.equal(accepts("Kit\u001fchen"), false);
    });

    test("returns the name without the white space at its ends, which takes no bytes of it", () => {
        const name = "a".repeat(32);

        assert.equal(parseOrThrow(nameSchema, ` ${name}\n`), name);
    });

    test("returns the name without normalizing it", () => {
        assert.equal(parseOrThrow(nameSchema, "e\u0301"), "e\u0301");
    });
});

describe("parseOrThrow", () => {
    const schema = v.strictObject({
        jsonrpc: v.literal("2.0"),
        name: v.pipe(v.string(), v.minLength(1, "name must not be empty")),
    });
    const parse = (input: unknown): unknown => parseOrThrow(schema, input);

    test("says what is wrong with a member that has no message of its own, leaving the member to the path", () => {
        assert.deepEqual(issuesOf(parse, { jsonrpc: "2.0", name: "x", extra: 1 }), [
            { path: "extra", message: "is not allowed" },
        ]);
        assert.deepEqual(issuesOf(parse, { name: "x" }), [{ path: "jsonrpc", message: "is required" }]);
        assert.deepEqual(issuesOf(parse, { jsonrpc: "1.0", name: "x" }), [
            { path: "jsonrpc", message: 'must be "2.0", not "1.0"' },
        ]);
    });

    test("keeps the message that a schema gives", () => {
        assert.deepEqual(issuesOf(parse, { jsonrpc: "2.0", name: "" }), [
            { path: "name", message: "name must not be empty" },
        ]);
    });

    test("keeps the message of valibot for a check without one of its own, which has no expected value to name", () => {
        const integer = v.pipe(v.number(), v.integer());
        const result = v.safeParse(integer, 1.5);
        assert.ok(!result.success);

        assert.deepEqual(
            issuesOf((input) => parseOrThrow(integer, input), 1.5),
            [{ path: null, message: result.issues[0].message }],
        );
    });
});
