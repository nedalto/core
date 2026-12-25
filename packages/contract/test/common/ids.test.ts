import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
    isEndpointId,
    isNodeId,
    isRoomId,
    parseEndpointId,
    parseNodeId,
    parseRoomId,
    toEndpointId,
    toNodeId,
    toRoomId,
} from "../../src/common/ids.ts";

// Both ends of the uint64 range.
const MATTER_IDS = [0n, 2n ** 64n - 1n];

// Both ends of what isRoomId accepts.
const ROW_IDS = [0n, 2n ** 63n - 1n];

describe("toNodeId", () => {
    test("writes node_ and the Matter node id in 16 hexadecimal digits", () => {
        assert.equal(toNodeId(10n), "node_000000000000000a");
        assert.equal(toNodeId(2n ** 64n - 1n), "node_ffffffffffffffff");
    });
});

describe("toEndpointId", () => {
    test("writes endpoint_, the digits of the node id and the endpoint number in decimal, joined with underscores", () => {
        assert.equal(toEndpointId(toNodeId(10n), 12), "endpoint_000000000000000a_12");
    });
});

describe("toRoomId", () => {
    test("writes room_ and the number in decimal", () => {
        assert.equal(toRoomId(7n), "room_7");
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

describe("parseRoomId", () => {
    test("returns the number the room id was made from up to 2^63 - 1", () => {
        for (const rowId of ROW_IDS) {
            assert.equal(parseRoomId(toRoomId(rowId)), rowId);
        }
    });
});

describe("isNodeId", () => {
    test("accepts node_ and 16 hexadecimal digits across the uint64 range, as toNodeId writes them", () => {
        for (const matterId of MATTER_IDS) {
            assert.equal(isNodeId(toNodeId(matterId)), true, String(matterId));
        }
    });

    test("rejects another form of the number or the prefix, more or fewer digits and what is not a string", () => {
        for (const value of [
            "",
            "node_",
            "node_a",
            "node_10",
            "node_00000000000000a",
            "node_0000000000000000a",
            "node_000000000000000A",
            "node_000000000000000g",
            "node_0x0000000000000a",
            " node_000000000000000a",
            "node_000000000000000a ",
            "Node_000000000000000a",
            "node-000000000000000a",
            "000000000000000a",
            10,
            10n,
            null,
        ]) {
            assert.equal(isNodeId(value), false, String(value));
        }
    });

    test("rejects an endpoint id and a room id", () => {
        for (const value of [toEndpointId(toNodeId(10n), 2), toRoomId(10n)]) {
            assert.equal(isNodeId(value), false, value);
        }
    });
});

describe("isEndpointId", () => {
    test("accepts the numbers from 1 to 65534 across the uint64 range, as toEndpointId writes them", () => {
        for (const matterId of MATTER_IDS) {
            for (const number of [1, 65534]) {
                const endpointId = toEndpointId(toNodeId(matterId), number);
                assert.equal(isEndpointId(endpointId), true, endpointId);
            }
        }
    });

    test("rejects endpoint 0 or above 65534, another form and what is not a string", () => {
        for (const value of [
            "endpoint_000000000000000a_0",
            "endpoint_000000000000000a_65535",
            "endpoint_000000000000000a_99999",
            "endpoint_000000000000000a_100000",
            "endpoint_000000000000000a_02",
            "endpoint_000000000000000a_+2",
            "endpoint_000000000000000a_2.0",
            " endpoint_000000000000000a_2",
            "endpoint_000000000000000a_2 ",
            "endpoint_000000000000000a_",
            "endpoint_000000000000000a",
            "endpoint_10_2",
            "endpoint_0000000000000000a_2",
            "endpoint_000000000000000A_2",
            "endpoint_000000000000000a-2",
            "Endpoint_000000000000000a_2",
            "node_000000000000000a_2",
            "000000000000000a-2",
            2,
            null,
        ]) {
            assert.equal(isEndpointId(value), false, String(value));
        }
    });
});

describe("isRoomId", () => {
    test("accepts room_ and a decimal without leading zeros up to 2^63 - 1, as toRoomId writes it", () => {
        for (const rowId of [...ROW_IDS, 7n]) {
            const roomId = toRoomId(rowId);
            assert.equal(isRoomId(roomId), true, roomId);
        }
    });

    test("rejects another form of the number or the prefix, a number above 2^63 - 1 and what is not a string", () => {
        for (const value of [
            "",
            "room_",
            "room_07",
            "room_+7",
            "room_-7",
            "room_7.0",
            " room_7",
            "room_7 ",
            "room_0x7",
            "room_7e0",
            "room_\uff17",
            "Room_7",
            "room-7",
            "7",
            `room_${2n ** 63n}`,
            7,
            7n,
            null,
        ]) {
            assert.equal(isRoomId(value), false, String(value));
        }
    });

    test("rejects a node id and an endpoint id", () => {
        for (const value of [toNodeId(7n), toEndpointId(toNodeId(7n), 2)]) {
            assert.equal(isRoomId(value), false, value);
        }
    });
});
