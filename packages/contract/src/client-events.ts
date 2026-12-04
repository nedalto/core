import type { EventBus } from "./common/bus.ts";
import type { RoomId } from "./common/ids.ts";
import type { RoomState } from "./room/types.ts";

/**
 * What clients receive: the transport sends each event to the connections that subscribed.
 * Names follow `<subject>:<verb-past-tense>`.
 * `timestamp` is when the hub emitted the event, by its own clock, in milliseconds since the Unix epoch.
 */
export interface ClientEventMap {
    /** A room was created. */
    "room:added": {
        readonly room: RoomState;
        readonly timestamp: number;
    };

    /** A room was renamed. */
    "room:renamed": {
        readonly roomId: RoomId;
        readonly name: string;
        readonly timestamp: number;
    };

    /** A room was removed. */
    "room:removed": {
        readonly roomId: RoomId;
        readonly timestamp: number;
    };
}

export type ClientEventBus = EventBus<ClientEventMap>;

// The keys are checked against the map, so an event left out or misspelled does not compile.
const eventFlags = {
    "room:added": true,
    "room:renamed": true,
    "room:removed": true,
} satisfies Record<keyof ClientEventMap, true>;

const isClientEventName = (name: string): name is keyof ClientEventMap => Object.hasOwn(eventFlags, name);

/** The name of every client event, for the transport, which forwards them all. */
export const CLIENT_EVENT_NAMES: readonly (keyof ClientEventMap)[] = Object.keys(eventFlags).filter(isClientEventName);
