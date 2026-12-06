import type { EventBus } from "./common/bus.ts";
import type { EndpointId, NodeId, RoomId } from "./common/ids.ts";
import type { EndpointState } from "./endpoint/types.ts";
import type { NodeState } from "./node/types.ts";
import type { RoomState } from "./room/types.ts";

/**
 * What clients receive: the transport sends each event to the connections that subscribed.
 * Names follow `<subject>:<verb-past-tense>`.
 * `timestamp` is when the hub emitted the event, by its own clock, in milliseconds since the Unix epoch.
 */
export interface ClientEventMap {
    /** A node was commissioned, with its endpoints. */
    "node:added": {
        readonly node: NodeState;
        readonly endpoints: readonly EndpointState[];
        readonly timestamp: number;
    };

    /** A node was removed, and with it its endpoints. */
    "node:removed": {
        readonly nodeId: NodeId;
        readonly timestamp: number;
    };

    /** An endpoint was renamed. */
    "endpoint:renamed": {
        readonly endpointId: EndpointId;
        readonly name: string;
        readonly timestamp: number;
    };

    /** An endpoint was assigned to a room, or taken out of its room with `null`. */
    "endpoint:room-changed": {
        readonly endpointId: EndpointId;
        readonly roomId: RoomId | null;
        readonly timestamp: number;
    };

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

    /** A room was removed, and with it the assignment of the endpoints that were in it. */
    "room:removed": {
        readonly roomId: RoomId;
        readonly timestamp: number;
    };
}

export type ClientEventBus = EventBus<ClientEventMap>;

// The keys are checked against the map, so an event left out or misspelled does not compile.
const eventFlags = {
    "node:added": true,
    "node:removed": true,
    "endpoint:renamed": true,
    "endpoint:room-changed": true,
    "room:added": true,
    "room:renamed": true,
    "room:removed": true,
} satisfies Record<keyof ClientEventMap, true>;

const isClientEventName = (name: string): name is keyof ClientEventMap => Object.hasOwn(eventFlags, name);

/** The name of every client event, for the transport, which forwards them all. */
export const CLIENT_EVENT_NAMES: readonly (keyof ClientEventMap)[] = Object.keys(eventFlags).filter(isClientEventName);
