import type { TestContext } from "node:test";

import { validateServerMessage } from "@nedalto/contract/server/schemas.ts";
import { SCHEMA_VERSION, SUBPROTOCOL } from "@nedalto/contract/server/types.ts";

import { defer } from "./cleanup.ts";
import { AUTH_TOKEN } from "./hub.ts";

export interface Notification {
    readonly method: string;
    readonly params: unknown;
}

/** An open connection to a hub, closed when the test ends. */
export interface Client {
    /** Resolves with the result of the request, or throws with the error the hub answered. */
    readonly call: (method: string, params?: unknown) => Promise<unknown>;

    /**
     * Resolves with the first notification of that method whose params satisfy `matches`, received since the client
     * opened.
     */
    readonly notification: (method: string, matches?: (params: unknown) => boolean) => Promise<Notification>;
}

// Long enough for a commissioning on a loaded runner, and shorter than the `--test-timeout` of the e2e script, so that
// what never comes fails naming the request or the notification.
const WAIT_LIMIT_MS = 30_000;

/** Whether `value` is a plain object, for narrowing what `call` returns. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

// Rejects with what `failure` says at the limit if `promise` has not settled by then, which bounds a hang and is not a
// wait.
async function limited<T>(promise: Promise<T>, failure: () => string): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
        timer = globalThis.setTimeout(() => reject(new Error(failure())), WAIT_LIMIT_MS);
    });
    try {
        return await Promise.race([promise, limit]);
    } finally {
        globalThis.clearTimeout(timer);
    }
}

/** Connects the way a client does: the schema version in the query, and `nedalto` and the token as subprotocols. */
export async function connect(context: TestContext, url: string): Promise<Client> {
    const ws = new WebSocket(`${url}/?v=${SCHEMA_VERSION}`, [SUBPROTOCOL, AUTH_TOKEN]);
    defer(context, () => ws.close());

    const responses = new Map<number, PromiseWithResolvers<unknown>>();
    const received: Notification[] = [];
    const waiting: {
        matches: (notification: Notification) => boolean;
        resolve: (notification: Notification) => void;
    }[] = [];
    let nextId = 0;

    ws.addEventListener("message", (event) => {
        const message = validateServerMessage(JSON.parse(String(event.data)));
        if ("method" in message) {
            const notification = { method: message.method, params: message.params };
            received.push(notification);
            for (const waiter of waiting.filter(({ matches }) => matches(notification))) {
                waiter.resolve(notification);
            }
        } else if (typeof message.id === "number") {
            const response = responses.get(message.id);
            if ("error" in message) {
                response?.reject(new Error(`the hub answered with an error: ${JSON.stringify(message.error)}`));
            } else {
                response?.resolve(message.result);
            }
        }
    });

    const { promise: opened, resolve, reject } = Promise.withResolvers<void>();
    ws.addEventListener("open", () => resolve(), { once: true });
    // Node 26.15: the client reports a connection that fails before it opens as an error event with no detail.
    ws.addEventListener("error", () => reject(new Error(`could not connect to ${url}`)), { once: true });
    await opened;

    return {
        call: (method, params) => {
            const id = ++nextId;
            const response = Promise.withResolvers<unknown>();
            responses.set(id, response);
            ws.send(JSON.stringify({ jsonrpc: "2.0", method, params, id }));
            return limited(response.promise, () => `${method} went unanswered for ${WAIT_LIMIT_MS}ms`);
        },
        notification: (method, matches = () => true) => {
            const wanted = (notification: Notification): boolean =>
                notification.method === method && matches(notification.params);
            const arrived = received.find(wanted);
            if (arrived !== undefined) {
                return Promise.resolve(arrived);
            }
            const next = Promise.withResolvers<Notification>();
            waiting.push({ matches: wanted, resolve: next.resolve });
            return limited(next.promise, () => {
                const methods = received.map((notification) => notification.method).join(", ");
                return `${method} did not arrive in ${WAIT_LIMIT_MS}ms, received: ${methods}`;
            });
        },
    };
}

/**
 * Resolves once the hub reports the node as connected, in `node.list` or in a later `node:connection-changed`, which a
 * client receives only after `hub.subscribe`.
 * A test that ends while the hub connects to a device waits for this too: @matter/main 0.18.1 takes about 4.5 s longer
 * to close a device whose hub stopped while connecting to it.
 */
export async function nodeConnected(client: Client, nodeId: unknown): Promise<void> {
    const nodes = await client.call("node.list");
    if (
        Array.isArray(nodes) &&
        nodes.some((node) => isRecord(node) && node.id === nodeId && node.connection === "connected")
    ) {
        return;
    }
    await client.notification(
        "node:connection-changed",
        (params) => isRecord(params) && params.nodeId === nodeId && params.connection === "connected",
    );
}
