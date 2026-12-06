import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
    isEndpointId,
    isNodeId,
    isRoomId,
    parseEndpointId,
    parseNodeId,
    toEndpointId,
    toNodeId,
    toRoomId,
} from "../../src/common/ids.ts";

// Both ends of the uint64 range.
const MATTER_IDS = [0n, 2n ** 64n - 1n];

describe("toNodeId", () => {
    test("writes the Matter node id as 16 lowercase hex digits", () => {
        assert.equal(toNodeId(10n), "000000000000000a");
        assert.equal(toNodeId(2n ** 64n - 1n), "ffffffffffffffff");
    });
});

describe("toEndpointId", () => {
    test("joins the node id and the endpoint number in decimal with a hyphen", () => {
        assert.equal(toEndpointId(toNodeId(10n), 2), "000000000000000a-2");
    });
});

describe("toRoomId", () => {
    test("writes the number in decimal", () => {
        assert.equal(toRoomId(7n), "7");
    });
});

describe("parseNodeId", () => {
    test("returns the Matter node id the node id was made from across the uint64 range", () => {
        for (const matterId of MATTER_IDS) {
            assert.equal(parseNodeId(toNodeId(matterId)), matterId);
        }
    });
});

describe("parseEndpointId", () => {
    test("returns the Matter node id and the number the endpoint id was made from", () => {
        for (const matterId of MATTER_IDS) {
            assert.deepEqual(parseEndpointId(toEndpointId(toNodeId(matterId), 65534)), { matterId, number: 65534 });
        }
    });
});

describe("isNodeId", () => {
    test("accepts 16 lowercase hex digits across the uint64 range, as toNodeId writes them", () => {
        for (const matterId of MATTER_IDS) {
            assert.equal(isNodeId(toNodeId(matterId)), true, String(matterId));
        }
    });

    test("rejects another width, uppercase, a prefix and what is not a string", () => {
        for (const value of [
            "",
            "a",
            "00000000000000a",
            "0000000000000000a",
            "000000000000000A",
            "0x000000000000000a",
            " 000000000000000a",
            "000000000000000g",
            10,
            10n,
            null,
        ]) {
            assert.equal(isNodeId(value), false, String(value));
        }
    });
});

describe("isEndpointId", () => {
    test("accepts the numbers from 1 to 0xfffe across the uint64 range, as toEndpointId writes them", () => {
        for (const matterId of MATTER_IDS) {
            for (const number of [1, 65534]) {
                const endpointId = toEndpointId(toNodeId(matterId), number);
                assert.equal(isEndpointId(endpointId), true, endpointId);
            }
        }
    });

    test("rejects endpoint 0, a number above 0xfffe, another form of the number or the node, and what is not a string", () => {
        for (const value of [
            "000000000000000a-0",
            "000000000000000a-65535",
            "000000000000000a-99999",
            "000000000000000a-100000",
            "000000000000000a-02",
            "000000000000000a-+2",
            "000000000000000a-2.0",
            "000000000000000a-2 ",
            "000000000000000a-",
            "000000000000000a2",
            "000000000000000a:2",
            "000000000000000A-2",
            "00000000000000a-2",
            "000000000000000a",
            2,
            null,
        ]) {
            assert.equal(isEndpointId(value), false, String(value));
        }
    });
});

describe("isRoomId", () => {
    test("accepts a decimal without leading zeros up to 2^63 - 1, as toRoomId writes it", () => {
        for (const roomId of ["0", "7", toRoomId(2n ** 63n - 1n)]) {
            assert.equal(isRoomId(roomId), true, roomId);
        }
    });

    test("rejects another form of the number, a number above 2^63 - 1 and what is not a string", () => {
        for (const value of [
            "",
            "07",
            "+7",
            "-7",
            "7.0",
            " 7",
            "7 ",
            "0x7",
            "7e0",
            "\uff17",
            String(2n ** 63n),
            "9".repeat(20),
            7,
            7n,
            null,
        ]) {
            assert.equal(isRoomId(value), false, String(value));
        }
    });
});
