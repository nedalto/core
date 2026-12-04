import { EventEmitter } from "node:events";

import type { ClientEventBus, ClientEventMap } from "@nedalto/contract/client-events.ts";
import type { Unsubscribe } from "@nedalto/contract/common/bus.ts";

/** A `ClientEventBus` that keeps what was emitted and counts its handlers. */
export class RecordingBus implements ClientEventBus {
    readonly emitted: { name: keyof ClientEventMap; payload: unknown }[] = [];
    readonly #emitter = new EventEmitter();

    emit<K extends keyof ClientEventMap>(name: K, payload: ClientEventMap[K]): void {
        this.emitted.push({ name, payload });
        this.#emitter.emit(name, payload);
    }

    on<K extends keyof ClientEventMap>(name: K, handler: (payload: ClientEventMap[K]) => void): Unsubscribe {
        this.#emitter.on(name, handler);
        return () => {
            this.#emitter.off(name, handler);
        };
    }

    /** How many handlers are subscribed, to every event. */
    get handlerCount(): number {
        return this.#emitter.eventNames().reduce((count, name) => count + this.#emitter.listenerCount(name), 0);
    }
}
