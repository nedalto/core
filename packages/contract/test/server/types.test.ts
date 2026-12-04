import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { HandshakeCloseCode, JsonRpcErrorCode, SUBPROTOCOL } from "../../src/server/types.ts";

// The values are the wire format: docs/protocol.md lists them for clients.
describe("JsonRpcErrorCode", () => {
    test("has the codes that JSON-RPC 2.0 defines and the one for application errors", () => {
        assert.deepEqual(JsonRpcErrorCode, {
            ParseError: -32700,
            InvalidRequest: -32600,
            MethodNotFound: -32601,
            InvalidParams: -32602,
            InternalError: -32603,
            ApplicationError: -32000,
        });
    });
});

describe("HandshakeCloseCode", () => {
    test("has the close codes that docs/protocol.md lists", () => {
        assert.deepEqual(HandshakeCloseCode, { Unauthorized: 4401, SchemaVersionMismatch: 4426 });
    });
});

describe("SUBPROTOCOL", () => {
    test("is the subprotocol that docs/protocol.md names", () => {
        assert.equal(SUBPROTOCOL, "nedalto");
    });
});
