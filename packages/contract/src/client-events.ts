import type { EventBus } from "./common/bus.ts";
import type { EndpointId, NodeId, RoomId } from "./common/ids.ts";
import type { AttributeValue, EndpointState } from "./endpoint/types.ts";
import type { NodeConnection, NodeState } from "./node/types.ts";
import type { RoomState } from "./room/types.ts";

/**
 * What clients receive: the transport sends each event to the connections that subscribed.
 * Only the server emits them, and only about what the database of the hub holds; see
 * `docs/decisions/0007-device-notices-and-client-events-on-one-bus.md`.
 * Names follow `<subject>:<verb-past-tense>`.
 * `timestamp` is when the hub emitted the event, by its own clock, in milliseconds since the Unix epoch.
 */
export interface ClientEventMap {
    /** A node joined the hub with its endpoints: commissioned, or found in the Matter storage as the hub started. */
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

    /** The connection of the node took a new value, on each change and as it is. */
    "node:connection-changed": {
        readonly nodeId: NodeId;
        readonly connection: NodeConnection;
        readonly timestamp: number;
    };

    /** An attribute of one of the `clusters` of the node took a new value. */
    "node:attribute-changed": {
        readonly nodeId: NodeId;
        readonly clusterId: number;
        readonly attributeId: number;
        readonly value: AttributeValue;
        readonly timestamp: number;
    };

    /**
     * The device may have given the node other `clusters`, or other attributes in one, as an update of its firmware may
     * do: `node` is all of it, which takes the place of what the client has.
     */
    "node:shape-changed": {
        readonly node: NodeState;
        readonly timestamp: number;
    };

    /** A node that was already in the hub gained an endpoint, or got back one that it had lost. */
    "endpoint:added": {
        readonly endpoint: EndpointState;
        readonly timestamp: number;
    };

    /** A node that stays in the hub lost an endpoint. */
    "endpoint:removed": {
        readonly endpointId: EndpointId;
        readonly timestamp: number;
    };

    /** An attribute of the endpoint took a new value. */
    "endpoint:attribute-changed": {
        readonly endpointId: EndpointId;
        readonly clusterId: number;
        readonly attributeId: number;
        readonly value: AttributeValue;
        readonly timestamp: number;
    };

    /**
     * The device of the endpoint gave it other clusters, attributes or accepted commands, or another device type, as an
     * update of its firmware may do, or took another name: `endpoint` is all of it, which takes the place of what the
     * client has.
     */
    "endpoint:shape-changed": {
        readonly endpoint: EndpointState;
        readonly timestamp: number;
    };

    /** A client gave the endpoint a name, or cleared the one it had with `null`. */
    "endpoint:renamed": {
        readonly endpointId: EndpointId;
        readonly name: string | null;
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
    "node:connection-changed": true,
    "node:attribute-changed": true,
    "node:shape-changed": true,
    "endpoint:added": true,
    "endpoint:removed": true,
    "endpoint:attribute-changed": true,
    "endpoint:shape-changed": true,
    "endpoint:renamed": true,
    "endpoint:room-changed": true,
    "room:added": true,
    "room:renamed": true,
    "room:removed": true,
} satisfies Record<keyof ClientEventMap, true>;

const isClientEventName = (name: string): name is keyof ClientEventMap => Object.hasOwn(eventFlags, name);

/** The name of every client event, for the transport, which forwards them all. */
export const CLIENT_EVENT_NAMES: readonly (keyof ClientEventMap)[] = Object.keys(eventFlags).filter(isClientEventName);
