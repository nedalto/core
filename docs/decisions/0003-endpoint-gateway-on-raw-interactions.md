# 0003. Endpoint gateway on raw interactions

Status: Accepted

## Context

The hub reads and writes attributes of the endpoints of its devices, invokes their commands, describes them and follows the changes of their attributes.
@matter/main 0.18.2 offers two ways to talk to a peer: the behaviors of its endpoints (`setStateOf`, `commandsOf`), and raw interactions on `node.interaction` (`Read`, `Write`, `Invoke`), which the behaviors are built on.

A device may not answer.
On its own, the SDK waits up to 90 s to reach a device it has no session with, and about 40 s on Wi-Fi and 60 s on Thread for one that stops answering in a session (computed for @matter/protocol 0.18.2 with the default session intervals of connectedhomeip).
A device that sleeps to save battery answers only when it wakes, which may be minutes later.
And no protocol tells a request that never arrived from one that was applied and whose answer was lost: only the device, through its subscription, says how it was left.

## Decision

`packages/matter/src/gateways/endpoint.ts` uses raw interactions for `read`, `write` and `invoke`, and the state the SDK keeps for `describe`, which does not contact the device.
What follows from this for a client is in [the protocol](../protocol.md#requests-to-devices).

**What it exposes.**
An endpoint is exposed when it is not the root of its node (endpoint 0, which holds the fabrics and can remove them), the SDK has its structure, and it is not being deleted (`isExposed` in `packages/matter/src/addressing.ts`); any other is an `EndpointNotFoundError`.
What clients get of the root is in [0012](0012-administration-and-state-of-a-node.md).
A cluster that the endpoint lacks is rejected without contacting the device.

**How it writes.**
A list goes whole (`chunkLists: false`), so that the device applies or refuses it as one.
An entry of a fabric-scoped list, such as `Binding.binding`, carries the index of its fabric, which the device sets by itself and numbers in its own table: a client leaves it out, or gives the one that a read returns, and any other is a `ValidationError`.

An attribute that the specification marks as atomic, such as the presets and the schedules of a thermostat, goes inside an atomic write, which the gateway begins, and commits or rolls back (`packages/matter/src/atomic-write.ts`).
A device takes these attributes only there, and no others there (Matter Core 1.4.1 § 7.15).
The model of the SDK has the mark, so the hub keeps no list of them.

**How long it waits.**
A request to a sleeping device waits at most 10 s for it to wake, and fails as `asleep`: the hub held it and never sent it.
An operation still unanswered at 15 s, counting the three requests of an atomic write as one, fails as `no-response`, and a write or a command may have been applied.
The 5 s between the two leave a device that wakes at the end of its wait time to answer.

**What it reports.**
The changes of the attributes of exposed endpoints, and of the device type of an endpoint and the name of its device, which @matter/node 0.18.2 does not report as changes of its structure, as notices ([0007](0007-device-notices-and-client-events-on-one-bus.md)).
An attribute that the device does not list is left out, as it is of `describe`: @matter/node 0.18.2 gives a mandatory one a value even so.

## Alternatives

- **The behaviors of the endpoints**: they accept neither an abort signal nor a limit on the wait for a sleeping device, so a request waits as long as the SDK does, and they report each failure with a different SDK class instead of a status.
  Shortening the connection timeout of the SDK would affect every operation of the node, and bound only the wait for a device it has no session with.
- **Leaving it to clients to begin and commit an atomic write**: each would have to know which attributes need one, and a device does not tell the clients of the hub apart, so what one writes could go into the atomic write of another.
- **Another wait**: a shorter one gives more false `no-response`, which is worse than waiting, as a client may repeat a command that is not idempotent; a longer one lets the SDK give up on the device and close the session without telling it, so after a cut of 20 to 45 s the hub would take one to three minutes to see a change that it now sees at once (@matter/main 0.18.2, on its simulated network).
- **Another rule for the fabric index**: the index that the hub gives its own fabric is not the device's when another ecosystem commissioned the device first; ignoring the one given would store another without notice; and rejecting any would fail a list read and written back.
- **Writing a list entry by entry, as @matter/protocol 0.18.2 does by default**: a device that refuses one entry keeps the others and has lost those it had, while the client receives a refusal.

## Consequences

Known limits:

- Matter events, such as the press of a button, are not reported until a client needs them.
  @matter/node 0.18.2 already asks a device only for the events it has not delivered; what is left to decide is what a client does with one that comes late, after the hub was away.
- A request to a device that sleeps for minutes almost always fails as `asleep`.
  What is missing is a policy for those devices: no limit on the wait, an accepted answer to the client, and the result as an event.
- A list too large for one message goes entry by entry (@matter/protocol 0.18.2), so a refusal leaves part of it written, except in an atomic write.
- A device takes one atomic write at a time from the hub on each endpoint, and each is for one attribute.
  It refuses a second one with `INVALID_IN_STATE`, which is also its answer to the removal of a preset in use, so a client cannot tell the two apart.
  Queueing them in the gateway would avoid it, and is left until two clients do write to the same thermostat at once.
- A device that disappears without closing its session stays `connected` until its subscription expires, which may take minutes, and meanwhile each request to it takes 15 s to fail.
  Asking for a lower ceiling on the subscription would tell clients sooner, at the cost of more traffic with the devices.
- To a Thread device, 15 s leave room, with the intervals of @matter/protocol 0.18.2, for three or four of the five transmissions of a request, and room for all five would take about 30 s for every request that goes unanswered.
- Vendor clusters can only be read: @matter/node 0.18.2 does not know the types of their attributes and commands.

Revisit the waits when they are measured with real Wi-Fi, Thread and sleeping devices: they are computed, or tried on the simulated network of the SDK.
