import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Logger } from "@nedalto/contract/logger/ports.ts";

import { createSyncEventBus } from "../src/bus.ts";

interface TestEventMap {
    "a:happened": { readonly id: number };
    "b:happened": { readonly id: number };
}

class RecordingLogger implements Logger {
    readonly errors: unknown[][] = [];

    error(...values: unknown[]): void {
        this.errors.push(values);
    }

    get(): Logger {
        return this;
    }

    debug(): never {
        throw new Error("Unexpected call");
    }

    info(): never {
        throw new Error("Unexpected call");
    }

    notice(): never {
        throw new Error("Unexpected call");
    }

    warn(): never {
        throw new Error("Unexpected call");
    }
}

describe("createSyncEventBus", () => {
    test("delivers an event to the handlers of that event and to no other", () => {
        const bus = createSyncEventBus<TestEventMap>(new RecordingLogger());
        const received: unknown[] = [];
        const others: unknown[] = [];
        bus.on("a:happened", (payload) => received.push(payload));
        bus.on("a:happened", (payload) => received.push(payload));
        bus.on("b:happened", (payload) => others.push(payload));

        const a = { id: 1 };
        bus.emit("a:happened", a);
        assert.deepEqual(received, [a, a]);
        assert.deepEqual(others, []);

        const b = { id: 2 };
        bus.emit("b:happened", b);
        assert.deepEqual(received, [a, a]);
        assert.deepEqual(others, [b]);
    });

    test("does nothing when the event has no handler", () => {
        const bus = createSyncEventBus<TestEventMap>(new RecordingLogger());

        assert.doesNotThrow(() => bus.emit("a:happened", { id: 1 }));
    });

    test("logs a handler that throws, still delivers to the rest and does not throw to the emitter", () => {
        const logger = new RecordingLogger();
        const bus = createSyncEventBus<TestEventMap>(logger);
        const failure = new Error("handler failed");
        const received: unknown[] = [];
        bus.on("a:happened", () => {
            throw failure;
        });
        bus.on("a:happened", (payload) => received.push(payload));

        const payload = { id: 1 };
        bus.emit("a:happened", payload);

        assert.deepEqual(received, [payload]);
        assert.deepEqual(logger.errors, [["event handler failed", "a:happened", failure]]);
    });

    test("does not deliver the event in flight to a handler added while emitting", () => {
        const bus = createSyncEventBus<TestEventMap>(new RecordingLogger());
        const late: unknown[] = [];
        bus.on("a:happened", () => {
            bus.on("a:happened", (payload) => late.push(payload));
        });

        bus.emit("a:happened", { id: 1 });
        assert.deepEqual(late, []);

        const second = { id: 2 };
        bus.emit("a:happened", second);
        assert.deepEqual(late, [second]);
    });

    test("stops delivering after the unsubscribe", () => {
        const bus = createSyncEventBus<TestEventMap>(new RecordingLogger());
        const received: unknown[] = [];
        const unsubscribe = bus.on("a:happened", (payload) => received.push(payload));

        unsubscribe();
        bus.emit("a:happened", { id: 1 });

        assert.deepEqual(received, []);
    });

    test("keeps a later subscription of the same handler when an unsubscribe is called twice", () => {
        const bus = createSyncEventBus<TestEventMap>(new RecordingLogger());
        const received: unknown[] = [];
        const handler = (payload: unknown): void => {
            received.push(payload);
        };
        const unsubscribe = bus.on("a:happened", handler);
        unsubscribe();
        bus.on("a:happened", handler);

        unsubscribe();
        const payload = { id: 1 };
        bus.emit("a:happened", payload);

        assert.deepEqual(received, [payload]);
    });
});
