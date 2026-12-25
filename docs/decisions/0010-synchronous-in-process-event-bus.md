# 0010. Synchronous in-process event bus

Status: Accepted

## Context

The server announces what changes as client events, and the Matter controller reports what it notices of the devices, on the same bus ([0007](0007-device-notices-and-client-events-on-one-bus.md)).
The protocol promises an order to clients: no event is lost between the snapshot and the first notification, and the event of a request that changes the hub comes before its response ([the protocol](../protocol.md#subscription-and-order)).

## Decision

`apps/hub` owns one bus, whose `emit` calls every handler of the event before it returns.
A handler that throws is logged, and neither stops the others nor reaches the emitter.

The order the protocol promises follows from that: a use case writes, emits and only then returns its result, and `hub.subscribe` composes the snapshot, sends it and adds the subscriber with no `await` in between.

## Alternatives

- **Node's `EventEmitter`**: it is synchronous too, but the error of a handler reaches the emitter after the change it announces, so a request whose change is already stored would fail.
- **Asynchronous delivery**, on a microtask or a queue: a slow handler would no longer delay the emitter, but events could land after the response they belong before, and clients would have to reorder them.

## Consequences

Handlers must be quick and must not `await`, because they run inside the emitter's call.
Revisit if a consumer has slow work to do or another process needs the events.
