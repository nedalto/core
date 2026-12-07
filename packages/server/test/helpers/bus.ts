import { EventEmitter } from "node:events";

import type { ClientEventMap } from "@nedalto/contract/client-events.ts";
import type { EventBus, Unsubscribe } from "@nedalto/contract/common/bus.ts";
import type { DeviceEventMap } from "@nedalto/contract/device-events.ts";

type HubEventMap = ClientEventMap & DeviceEventMap;

/** The bus of the hub, which keeps what was emitted and counts its handlers. */
export class RecordingBus implements EventBus<HubEventMap> {
    readonly emitted: { name: keyof HubEventMap; payload: unknown }[] = [];
    readonly #emitter = new EventEmitter();

    emit<K extends keyof HubEventMap>(name: K, payload: HubEventMap[K]): void {
        this.emitted.push({ name, payload });
        this.#emitter.emit(name, payload);
    }

    on<K extends keyof HubEventMap>(name: K, handler: (payload: HubEventMap[K]) => void): Unsubscribe {
        this.#emitter.on(name, handler);
        return () => {
            this.#emitter.off(name, handler);
        };
    }

    /** Delivers a notice to the handlers, as the controller would, without keeping it among what was emitted. */
    notify<K extends keyof DeviceEventMap>(name: K, payload: DeviceEventMap[K]): void {
        this.#emitter.emit(name, payload);
    }

    /** How many handlers are subscribed, to every event. */
    get handlerCount(): number {
        return this.#emitter.eventNames().reduce((count, name) => count + this.#emitter.listenerCount(name), 0);
    }
}
