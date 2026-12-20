import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";

import { type RawData, type WebSocket, WebSocketServer } from "ws";

import { CLIENT_EVENT_NAMES, type ClientEventBus } from "@nedalto/contract/client-events.ts";
import type { Unsubscribe } from "@nedalto/contract/common/bus.ts";
import type { Lifecycle } from "@nedalto/contract/common/lifecycle.ts";
import type { ServerConfig } from "@nedalto/contract/config/schemas.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";
import type { JsonRpcResponse } from "@nedalto/contract/server/schemas.ts";
import { HandshakeCloseCode, SCHEMA_VERSION, SUBPROTOCOL } from "@nedalto/contract/server/types.ts";

import { Dispatcher } from "./dispatcher.ts";
import { errorResponse, parseClientMessage, toJsonRpcError } from "./json-rpc.ts";
import { type HandlerTable, SUBSCRIBE_METHOD } from "./methods.ts";
import { Subscriptions, type SubscriptionsDeps } from "./subscriptions.ts";

/** Where clients reach the hub. */
export interface Transport extends Lifecycle {
    /** The port it listens on, which tells where it is when it was asked for port 0. */
    readonly port: number;
}

export interface WebSocketTransportDeps extends SubscriptionsDeps {
    readonly bus: ClientEventBus;

    /** The handler of every method but `hub.subscribe`. */
    readonly handlers: HandlerTable;
}

/** The `server` section of the configuration, and the token that clients present. */
export type WebSocketTransportOptions = ServerConfig & { readonly authToken: string };

interface Open {
    readonly server: Server;
    readonly wss: WebSocketServer;
    readonly heartbeat: NodeJS.Timeout;
    readonly unsubscribes: readonly Unsubscribe[];
}

const HEARTBEAT_MS = 30_000;

// The time a client has to answer the close of its connection. One that answers later still gets the close code,
// which reaches it before the end of the connection (Node 26.15 as the client); the default of ws 8.23.2, 30 s, would
// hold up the stop of the hub for a client gone to sleep with its connection open.
const CLOSE_TIMEOUT_MS = 2_000;

// No message a client sends comes near it; the default of ws 8.23.2, 100 MiB, is memory a small hub may not have.
const MAX_PAYLOAD_BYTES = 1024 * 1024;

// RFC 6455: the endpoint is going away, which tells the client to connect again later.
const GOING_AWAY = 1001;

// RFC 6455: a type of data the endpoint cannot accept, as a binary message is to one that understands only text.
const UNSUPPORTED_DATA = 1003;

const utf8 = new TextDecoder();

const toText = (data: RawData): string => utf8.decode(Array.isArray(data) ? Buffer.concat(data) : data);

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();

// The token, if the client offered exactly `nedalto` and one more subprotocol, so that a handshake tries one token at
// most. ws 8.23.2 has already answered 400 to a header that is not a list of distinct tokens.
function offeredToken(request: IncomingMessage): string | undefined {
    const offered = request.headers["sec-websocket-protocol"]?.split(",").map((value) => value.trim()) ?? [];
    if (offered.length !== 2 || !offered.includes(SUBPROTOCOL)) {
        return undefined;
    }
    return offered.find((value) => value !== SUBPROTOCOL);
}

// The schema version the client declares in the query of the upgrade request, or `null` if it declares none.
function declaredVersion(url: string | undefined): number | null {
    const version = URL.parse(url ?? "/", "http://localhost")?.searchParams.get("v");
    return /^\d+$/.test(version ?? "") ? Number(version) : null;
}

/**
 * The HTTP and WebSocket endpoint of the hub: one JSON-RPC connection per client.
 * Only connections that offer the subprotocols `nedalto` and the token, and declare a schema version the hub speaks
 * in `?v=`, are served; see `docs/protocol.md`.
 */
export class WebSocketTransport implements Transport {
    readonly #logger: Logger;
    readonly #bus: ClientEventBus;
    readonly #host: string | undefined;
    readonly #port: number;
    readonly #tokenDigest: Buffer;
    readonly #subscriptions: Subscriptions;
    readonly #dispatcher: Dispatcher;
    readonly #awaitingPong = new WeakSet<WebSocket>();
    #open: Open | undefined;

    constructor(
        { logger, bus, nodeView, endpointView, roomView, handlers }: WebSocketTransportDeps,
        options: WebSocketTransportOptions,
    ) {
        this.#logger = logger;
        this.#bus = bus;
        this.#host = options.host;
        this.#port = options.port;
        this.#tokenDigest = digest(options.authToken);
        this.#subscriptions = new Subscriptions({ logger, nodeView, endpointView, roomView });
        this.#dispatcher = new Dispatcher(logger, handlers);
    }

    get port(): number {
        const address = this.#open?.server.address();
        return typeof address === "object" && address !== null ? address.port : this.#port;
    }

    async start(): Promise<void> {
        const server = createServer((_request, response) => {
            // RFC 9110 §7.8: a 426 names the protocol it requires in `Upgrade`, and whoever sends `Upgrade` lists it
            // in `Connection`.
            response.writeHead(426, { Connection: "Upgrade", Upgrade: "websocket" }).end();
        });
        const wss = new WebSocketServer({
            noServer: true,
            maxPayload: MAX_PAYLOAD_BYTES,
            // @ts-expect-error -- ws 8.23.2 takes `closeTimeout`, which @types/ws 8.18.2 does not declare.
            closeTimeout: CLOSE_TIMEOUT_MS,
            // Node 26.13: a WebSocket client fails the handshake, with 1006, if the response selects none of the
            // subprotocols it offered. So a client that does not offer `nedalto` gets the first one it offered, to see
            // the close code that refuses it after the upgrade.
            // See `docs/decisions/0005-authentication-in-the-websocket-handshake.md`.
            handleProtocols: (protocols) =>
                protocols.has(SUBPROTOCOL) ? SUBPROTOCOL : (protocols.values().next().value ?? false),
        });

        // Without a host, Node 26.13 listens on `::` (IPv6, and IPv4 on most systems) where IPv6 is available, and on
        // `0.0.0.0` otherwise.
        await new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(this.#port, this.#host, resolve);
        });

        server.on("error", (error) => this.#logger.error("server error", error));
        server.on("upgrade", (request, socket, head) => {
            wss.handleUpgrade(request, socket, head, (ws) => this.#onConnection(ws, request));
        });

        const heartbeat = setInterval(() => this.#pulse(wss), HEARTBEAT_MS);
        const unsubscribes = CLIENT_EVENT_NAMES.map((eventName) =>
            this.#bus.on(eventName, (payload) => this.#subscriptions.forward(eventName, payload)),
        );
        this.#open = { server, wss, heartbeat, unsubscribes };
        this.#logger.notice("ready", server.address());
    }

    async stop(): Promise<void> {
        const open = this.#open;
        if (open === undefined) {
            return;
        }
        this.#open = undefined;

        clearInterval(open.heartbeat);
        for (const unsubscribe of open.unsubscribes) {
            unsubscribe();
        }
        for (const ws of open.wss.clients) {
            ws.close(GOING_AWAY, "The hub is stopping");
        }
        await new Promise<void>((resolve, reject) => {
            open.wss.close((error) => (error === undefined ? resolve() : reject(error)));
        });
        await new Promise<void>((resolve, reject) => {
            open.server.close((error) => (error === undefined ? resolve() : reject(error)));
            // Node 26.13: `close()` stops enforcing the time limits of the requests in progress, so one whose headers
            // never end would keep it from finishing.
            open.server.closeAllConnections();
        });
        this.#logger.notice("closed");
    }

    #isToken(offered: string): boolean {
        return timingSafeEqual(digest(offered), this.#tokenDigest);
    }

    #onConnection(ws: WebSocket, request: IncomingMessage): void {
        const address = request.socket.remoteAddress;
        ws.on("error", (error) => this.#logger.warn("client socket error from", address, error));
        const refusal = this.#refusal(request);
        if (refusal !== null) {
            this.#logger.notice("refused connection from", address, refusal.reason);
            ws.close(refusal.code, refusal.reason);
            return;
        }
        ws.on("pong", () => this.#awaitingPong.delete(ws));
        ws.on("close", () => this.#subscriptions.remove(ws));
        ws.on("message", (data, isBinary) => {
            // ws 8.23.2 goes on delivering what arrives after `close()`, until the client answers it.
            if (ws.readyState !== ws.OPEN) {
                return;
            }
            if (isBinary) {
                this.#logger.warn("closed the connection from", address, "after a binary message");
                ws.close(UNSUPPORTED_DATA, "Binary messages are not supported");
                return;
            }
            this.#onMessage(ws, toText(data)).catch((error: unknown) => this.#logger.error("message failed", error));
        });
    }

    #refusal(request: IncomingMessage): { code: HandshakeCloseCode; reason: string } | null {
        const token = offeredToken(request);
        if (token === undefined || !this.#isToken(token)) {
            return {
                code: HandshakeCloseCode.Unauthorized,
                reason: `The subprotocols offered are not exactly ${SUBPROTOCOL} and the token`,
            };
        }
        if (declaredVersion(request.url) !== SCHEMA_VERSION) {
            return {
                code: HandshakeCloseCode.SchemaVersionMismatch,
                reason: `Unsupported schema version, the hub speaks ${SCHEMA_VERSION}`,
            };
        }
        return null;
    }

    async #onMessage(ws: WebSocket, text: string): Promise<void> {
        const outcome = parseClientMessage(text);
        if ("request" in outcome && outcome.request.method === SUBSCRIBE_METHOD) {
            this.#subscriptions.subscribe(ws, outcome.request);
            return;
        }
        const response = await this.#dispatcher.route(outcome);
        if (response !== null) {
            ws.send(this.#encodeResponse(response));
        }
    }

    // The response as text, or, if it cannot be encoded, the `INTERNAL_ERROR` that answers its request instead.
    #encodeResponse(response: JsonRpcResponse): string {
        try {
            return JSON.stringify(response);
        } catch (error) {
            this.#logger.error("response could not be encoded", response.id, error);
            return JSON.stringify(errorResponse(response.id, toJsonRpcError(error)));
        }
    }

    #pulse(wss: WebSocketServer): void {
        for (const ws of wss.clients) {
            if (this.#awaitingPong.has(ws)) {
                ws.terminate();
            } else {
                this.#awaitingPong.add(ws);
                ws.ping();
            }
        }
    }
}
