# 0008. Hub database in step with the controller

Status: Accepted

## Context

The database of the hub holds its nodes and endpoints, with the names and rooms that clients give them.
The Matter controller holds the same nodes in the Matter storage, with the structure that each device reports.
The two part ways:

- A device changes its endpoints by itself: a bridge gains and loses the devices behind it, also while the hub is down, and an update of its firmware can give an endpoint another shape.
- The controller deletes a node by itself when the device leaves the fabric of the hub.
- After a failure, one can have a node that the other lacks: the process died between the commissioning and the write, a power cut took the last writes of the Matter storage (@matter/nodejs 0.18.1 opens it with `synchronous = NORMAL`), or one was restored from an older backup than the other.

## Decision

The database is the record of the nodes and endpoints of the hub, and `DeviceSync` (`packages/server/src/device-sync.ts`) keeps it in step with the controller:

- When the endpoints of a node may have changed, it compares those that the controller has with those stored, by endpoint number, stores the difference in one transaction, and then emits `endpoint:removed` and `endpoint:added`.
  Comparing is idempotent: each notice finds the difference that is left, also the one that an earlier notice failed to store.
- When the shape of an endpoint changes (its clusters, their attributes or accepted commands, or its device type), it emits `endpoint:shape-changed` with the whole endpoint, which the client puts in place of its own.
- When the controller no longer has a node, it deletes the node and emits `node:removed`, or does nothing if the node is not stored.

At `start()`, before it subscribes to the notices, it compares the endpoints of every stored node, and settles the nodes that only one of the two has:

- It warns of a stored node that the controller does not have, which stays until a client removes it: no other device takes its id ([0001](0001-identity-of-nodes-endpoints-and-rooms.md)).
- It stores a node that only the controller has, and warns of it.

## Alternatives

- **The Matter storage as the record**, with the database holding only names and rooms: there would be nothing to keep in step, but every endpoint that comes and goes would depend on a report of the SDK that nothing repeats, where a comparison repairs the one that was lost.
- **Not starting when the controller has none of the stored nodes**: it would point out a storage restored in part, but a power cut right after the first commissioning can leave the same, and only deleting the database would start the hub again.
- **Deleting the stored nodes that the controller does not have**: restoring the right Matter storage would bring the devices back without their names and rooms.

## Consequences

An endpoint is its node and its number: a bridge that reuses a number at once, which the Matter specification forbids, gives the new device the id, name and room of the old one.
@matter/node 0.18.1 never reparents an endpoint, so one that a device moves without removing it keeps its old `parentId`.

What a device changed while the hub was down reaches the controller when the node connects again, usually after `start()`: it then comes as notices like any other, and a failure to store it is logged and does not fail the start.
`DeviceSync` starts before anything that commissions: otherwise the pass at `start()` would store a node whose commissioning is under way, which would then fail.

A device that leaves the fabric while the hub is not connected to it stays in the hub until a client removes it with `force`: @matter/node 0.18.1 learns it from the Leave event that the device sends.

Revisit if a device needs to be told apart from another that reuses its number, which would take a stable id, such as the `UniqueID` of a bridged device.
