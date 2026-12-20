import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { connect as connectTcp } from "node:net";
import { describe, test } from "node:test";

import { WebSocket as WsWebSocket } from "ws";

import { type RoomId, toRoomId } from "@nedalto/contract/common/ids.ts";
import { HandshakeCloseCode, JsonRpcErrorCode, SUBPROTOCOL } from "@nedalto/contract/server/types.ts";

import { createFakes, createTransport, startTransport, TOKEN } from "./helpers/transport.ts";

describe("WebSocketTransport", () => {
    test("serves a connection that offers nedalto and the token, in either order, and declares the schema version", async (context) => {
        const { connect } = await startTransport(context);

        await Promise.all(
            [
                [SUBPROTOCOL, TOKEN],
                [TOKEN, SUBPROTOCOL],
            ].map(async (protocols) => {
                const response = await (await connect({ protocols })).call("room.list");

                assert.deepEqual(response, { jsonrpc: "2.0", id: 1, result: [] }, String(protocols));
            }),
        );
    });

    test("selects nedalto, not the token, whether the token is right or wrong", async (context) => {
        const { connect } = await startTransport(context);

        await Promise.all(
            [TOKEN, "wrong"].map(async (token) => {
                const client = await connect({ protocols: [token, SUBPROTOCOL] });

                assert.equal(client.ws.protocol, SUBPROTOCOL, token);
            }),
        );
    });

    test("closes with Unauthorized, giving the reason, when the token is wrong", async (context) => {
        const { connect } = await startTransport(context);

        await Promise.all(
            ["wrong", `${TOKEN}-`, TOKEN.toUpperCase()].map(async (wrong) => {
                const { code, reason } = await (await connect({ protocols: [SUBPROTOCOL, wrong] })).closed;

                assert.equal(code, HandshakeCloseCode.Unauthorized, wrong);
                assert.notEqual(reason, "", wrong);
            }),
        );
    });

    test("logs the address of a connection it refuses, with the reason", async (context) => {
        const { connect, logger } = await startTransport(context);
        const client = await connect({ protocols: [SUBPROTOCOL, "wrong"] });
        await client.closed;

        assert.deepEqual(logger.at("notice").at(-1), [
            "refused connection from",
            "127.0.0.1",
            "The subprotocols offered are not exactly nedalto and the token",
        ]);
    });

    test("closes with Unauthorized when the subprotocols offered are not exactly nedalto and the token", async (context) => {
        const { connect } = await startTransport(context);

        await Promise.all(
            [[], [SUBPROTOCOL], [TOKEN], [TOKEN, "other"], [SUBPROTOCOL, TOKEN, "other"]].map(async (protocols) => {
                const { code } = await (await connect({ protocols })).closed;

                assert.equal(code, HandshakeCloseCode.Unauthorized, String(protocols));
            }),
        );
    });

    test("closes with SchemaVersionMismatch, giving the reason, when the version is not the hub's", async (context) => {
        const { connect } = await startTransport(context);

        await Promise.all(
            ["999", "0", "abc", "1.5", "1.0", "1abc", ""].map(async (version) => {
                const { code, reason } = await (await connect({ version })).closed;

                assert.equal(code, HandshakeCloseCode.SchemaVersionMismatch, version);
                assert.notEqual(reason, "", version);
            }),
        );
    });

    test("closes with SchemaVersionMismatch when the client declares no version", async (context) => {
        const { connect } = await startTransport(context);
        const client = await connect({ version: null });

        assert.equal((await client.closed).code, HandshakeCloseCode.SchemaVersionMismatch);
    });

    test("closes with Unauthorized when both the token and the version are wrong", async (context) => {
        const { connect } = await startTransport(context);
        const client = await connect({ protocols: [SUBPROTOCOL, "wrong"], version: "999" });

        assert.equal((await client.closed).code, HandshakeCloseCode.Unauthorized);
    });

    test("processes no message of a connection it refuses", async (context) => {
        const { connect, roomRepository, bus } = await startTransport(context);
        const client = await connect({ protocols: [SUBPROTOCOL, "wrong"] });

        // The message is on its way before the client reads the close frame, so the server
        // reads it before it reads the client's answer to that frame.
        client.ws.send(JSON.stringify({ jsonrpc: "2.0", method: "room.add", params: { name: "Hall" }, id: 1 }));
        await client.closed;

        assert.equal(roomRepository.records.size, 0);
        assert.deepEqual(bus.emitted, []);
    });

    test("answers 426, with Upgrade and Connection and no body, to an HTTP request that does not ask for an upgrade", async (context) => {
        const { transport } = await startTransport(context);

        const response = await fetch(`http://127.0.0.1:${transport.port}/`);

        assert.equal(response.status, 426);
        assert.equal(response.headers.get("upgrade"), "websocket");
        assert.equal(response.headers.get("connection"), "Upgrade");
        assert.equal(await response.text(), "");
    });

    test("goes on serving a connection after it answers an error of each kind", async (context) => {
        const { connect } = await startTransport(context);
        const client = await connect();

        const messages = [
            "{ not json",
            "[]",
            '{"jsonrpc":"2.0","method":"room.get","params":["room_7"],"id":1}',
            '{"jsonrpc":"2.0","method":"room.explode","id":2}',
            '{"jsonrpc":"2.0","method":"room.get","params":{"id":"room_7"},"id":3}',
        ];
        for (const message of messages) {
            client.ws.send(message);
        }
        const responses = await Promise.all(messages.map(() => client.inbox.next()));

        assert.deepEqual(
            responses.map((response) => "error" in response),
            messages.map(() => true),
        );
        assert.deepEqual((await client.call("room.list")).result, []);
    });

    test("closes with 1003, and logs a warning with its address, a connection that sends a binary message, and processes nothing after it", async (context) => {
        const { connect, roomRepository, logger } = await startTransport(context);
        const client = await connect();

        client.ws.send(new TextEncoder().encode('{"jsonrpc":"2.0","method":"room.list","id":"binary"}'));
        client.ws.send('{"jsonrpc":"2.0","method":"room.add","params":{"name":"Hall"},"id":1}');

        assert.equal((await client.closed).code, 1003);
        assert.equal(roomRepository.records.size, 0);
        assert.deepEqual(logger.at("warn"), [["closed the connection from", "127.0.0.1", "after a binary message"]]);
    });

    test("answers nothing to a notification of the client", async (context) => {
        const { connect } = await startTransport(context);
        const client = await connect();

        client.ws.send('{"jsonrpc":"2.0","method":"room.add","params":{"name":"Hall"}}');
        const response = await client.call("room.list");

        assert.equal(response.id, 1);
        assert.deepEqual(response.result, []);
    });

    test("keeps a connection that answers the pings", async (context) => {
        context.mock.timers.enable({ apis: ["setInterval"] });
        const { connect } = await startTransport(context);
        const client = await connect();

        // The answers prove that the client has seen the ping, and so that its pong has gone.
        async function beat(): Promise<void> {
            context.mock.timers.tick(30_000);
            await client.call("room.list");
            await client.call("room.list");
        }
        await beat();
        await beat();
        await beat();

        const outcome = await Promise.race([
            client.call("room.list").then(() => "open"),
            client.closed.then(() => "closed"),
        ]);
        assert.equal(outcome, "open");
    });

    test("terminates a connection that does not answer a ping before the next one", async (context) => {
        context.mock.timers.enable({ apis: ["setInterval"] });
        const { transport } = await startTransport(context);
        // The client of ws 8.23.2 can leave the pings unanswered, which the WebSocket of Node 26.15 cannot.
        const mute = new WsWebSocket(`ws://127.0.0.1:${transport.port}/?v=1`, [SUBPROTOCOL, TOKEN], {
            autoPong: false,
        });
        await once(mute, "open");
        const closed = once(mute, "close");

        context.mock.timers.tick(30_000);
        await once(mute, "ping");
        context.mock.timers.tick(30_000);

        // RFC 6455: 1006 is a connection that ended without a closing frame.
        assert.deepEqual((await closed)[0], 1006);
    });

    test("closes with 1009, and logs a warning with its address, a connection that sends a message larger than 1 MiB", async (context) => {
        const { connect, logger } = await startTransport(context);
        const client = await connect();

        client.ws.send("x".repeat(1024 * 1024 + 1));

        assert.equal((await client.closed).code, 1009);
        assert.deepEqual(
            logger.at("warn").map((values) => values.slice(0, 2)),
            [["client socket error from", "127.0.0.1"]],
        );
    });

    test("answers INTERNAL_ERROR and goes on serving when a response cannot be encoded", async (context) => {
        const { connect, roomRepository, logger } = await startTransport(context);
        const client = await connect();
        const cyclic: { id: RoomId; name: string; self?: unknown } = { id: toRoomId(7n), name: "Kitchen" };
        cyclic.self = cyclic;
        roomRepository.records.set(cyclic.id, cyclic);

        const response = await client.call("room.list", undefined, "cyclic");
        const next = await client.call("room.add", { name: "Hall" });

        assert.deepEqual(response, {
            jsonrpc: "2.0",
            id: "cyclic",
            error: {
                code: JsonRpcErrorCode.InternalError,
                message: "Internal error",
                data: { code: "INTERNAL_ERROR" },
            },
        });
        assert.equal(next.id, 1);
        assert.equal(logger.at("error").length, 1);
    });

    test("logs the address it listens on once it is ready", async (context) => {
        const { transport, logger } = await startTransport(context);

        assert.deepEqual(logger.at("notice"), [
            ["ready", { address: "127.0.0.1", family: "IPv4", port: transport.port }],
        ]);
    });

    test("rejects when the port is in use, instead of never settling", async (context) => {
        const occupied: Server = createServer();
        await new Promise<void>((resolve) => occupied.listen(0, "127.0.0.1", resolve));
        context.after(() => new Promise<void>((resolve) => occupied.close(() => resolve())));
        const address = occupied.address();
        assert.ok(typeof address === "object" && address !== null);
        const transport = createTransport(createFakes(), address.port);

        await assert.rejects(transport.start(), { code: "EADDRINUSE" });
    });

    test("stop() closes the open connections with 1001 and resolves", async (context) => {
        const { transport, connect } = await startTransport(context);
        const client = await connect();

        await transport.stop();

        assert.equal((await client.closed).code, 1001);
    });

    test("stop() destroys, within 2 s of closing it, a connection whose client does not answer the close", async (context) => {
        const { transport } = await startTransport(context);
        const mute = new WsWebSocket(`ws://127.0.0.1:${transport.port}/?v=1`, [SUBPROTOCOL, TOKEN]);
        context.after(() => mute.terminate());
        await once(mute, "open");
        // A paused client reads nothing, so it never sees the close, as a phone that went to sleep.
        mute.pause();
        context.mock.timers.enable({ apis: ["setTimeout"] });

        const stopped = transport.stop();
        context.mock.timers.tick(2_000);

        await stopped;
    });

    test("stop() closes a connection whose request never ends its headers", async (context) => {
        const { transport, connect } = await startTransport(context);
        const socket = connectTcp(transport.port, "127.0.0.1");
        context.after(() => socket.destroy());
        await once(socket, "connect");
        socket.write("GET / HTTP/1.1\r\nHost: hub\r\n");
        // A connection opened after it, and served, shows that the hub has read those headers.
        await (await connect()).call("room.list");
        const closed = once(socket, "close");

        await transport.stop();

        await closed;
    });

    test("stop() unsubscribes from the bus", async (context) => {
        const { transport, bus } = await startTransport(context);
        assert.notEqual(bus.handlerCount, 0);

        await transport.stop();

        assert.equal(bus.handlerCount, 0);
    });

    test("stop() does nothing before start()", async () => {
        const transport = createTransport(createFakes());

        await assert.doesNotReject(transport.stop());
    });
});
