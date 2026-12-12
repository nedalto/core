import type { EventBus, Unsubscribe } from "@nedalto/contract/common/bus.ts";
import type { Logger } from "@nedalto/contract/logger/ports.ts";

type Handler<TEventMap, K extends keyof TEventMap> = (payload: TEventMap[K]) => void;

class SyncEventBus<TEventMap> implements EventBus<TEventMap> {
    readonly #logger: Logger;
    // A set per event, created when its first handler subscribes, so that no list of names has to follow the maps.
    readonly #handlers: { [K in keyof TEventMap]?: Set<Handler<TEventMap, K>> } = {};

    constructor(logger: Logger) {
        this.#logger = logger;
    }

    emit<K extends keyof TEventMap>(eventName: K, payload: TEventMap[K]): void {
        // A copy, so that a handler added by another handler waits for the next event.
        for (const handler of Array.from(this.#handlers[eventName] ?? [])) {
            try {
                handler(payload);
            } catch (error) {
                this.#logger.error("event handler failed", eventName, error);
            }
        }
    }

    on<K extends keyof TEventMap>(eventName: K, handler: Handler<TEventMap, K>): Unsubscribe {
        // A function of its own per subscription, so that removing it never touches another subscription of the same
        // handler.
        const subscription: Handler<TEventMap, K> = (payload) => handler(payload);
        const handlers = (this.#handlers[eventName] ??= new Set());
        handlers.add(subscription);
        return () => {
            handlers.delete(subscription);
        };
    }
}

/**
 * An `EventBus` that delivers an event to every handler before `emit` returns, and logs the handlers that throw, with
 * `logger`.
 * See `docs/decisions/0010-synchronous-in-process-event-bus.md`.
 */
export const createSyncEventBus = <TEventMap>(logger: Logger): EventBus<TEventMap> =>
    new SyncEventBus<TEventMap>(logger.get("EventBus"));
