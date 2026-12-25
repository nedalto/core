# 0007. Device notices and client events on one bus

Status: Accepted

## Context

The Matter controller notices what changes on the devices: their connection, their endpoints, their attributes, and the nodes that it deletes.
Clients may hear only of the nodes and endpoints that the hub holds, and the controller cannot tell those apart.
During a commissioning, @matter/node 0.18.1 reports changes of the node, of its connection and of its endpoints before the commissioning returns and the node is stored, when the node already counts as commissioned (`isCommissioned`).

## Decision

`packages/matter` and `packages/server` talk through one in-process bus ([0010](0010-synchronous-in-process-event-bus.md)), with two maps of events in the contract:

- `ClientEventMap` (`client-events.ts`): the events that clients receive.
- `DeviceEventMap` (`device-events.ts`): the notices of the controller, whose names start with `$`, for the reader: no code tells one from the other by its name.

The controller receives the bus typed with the notices alone, so emitting a client event does not compile.
The server is the only package that emits client events: its use cases, of what they do, and `DeviceSync`, which turns a notice into a client event only about a node or an endpoint that the database of the hub holds, after storing what changes ([0008](0008-hub-database-in-step-with-the-controller.md)).

## Alternatives

- **Client events from the controller, with a rule of its own such as `isCommissioned`**: the rule lets through nearly every notice of a commissioning.
- **A record in memory of the nodes announced**: a second source of truth, which parts from the database when a write fails.
- **Callbacks from the gateways to the server**: each gateway would keep its listeners and isolate their failures, which the bus already does.
- **Two buses**: a second instance for one emitter and one consumer.

## Consequences

A client never receives an event about a node or an endpoint that it has not been given, because the database decides, whatever the order in which the SDK reports.
Each notice costs a read of the database by primary key.
Who listens to what is less explicit than with callbacks.
