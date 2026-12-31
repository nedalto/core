# 0008. Hub database in step with the controller

Status: Accepted

## Context

The database of the hub holds its nodes and endpoints, with the names and rooms that clients give them.
The Matter controller holds the same nodes in the Matter storage, with the structure that each device reports.
The two part ways:

- A device changes its endpoints by itself: a bridge gains and loses the devices behind it, also while the hub is down, and an update of its firmware can give an endpoint another shape.
- The controller deletes a node by itself when the device leaves the fabric of the hub.
- After a failure, one can have a node or an endpoint that the other lacks: the hub died after writing only one of the two, or one was restored from an older backup than the other.

## Decision

The database is the record of the nodes and endpoints of the hub, and `DeviceSync` (`packages/server/src/device-sync.ts`) keeps it in step with the controller:

- When the endpoints of a node may have changed, it compares those that the controller has with those stored, stores the difference in one transaction, and then emits `endpoint:removed` and `endpoint:added`.
  Comparing is idempotent: each notice finds the difference that is left, also the one that an earlier notice failed to store.
- When the shape of an endpoint changes (its clusters, their attributes or accepted commands, its device type, or the name of its device), it emits `endpoint:shape-changed` with the whole endpoint, which the client puts in place of its own.
- When the controller no longer has a node, it deletes the node and emits `node:removed`.

At `start()`, it compares the endpoints of every stored node, and settles the nodes that only one of the two has:

- It warns of a stored node that the controller does not have, which stays until a client removes it: no other device takes its id ([0001](0001-identity-of-nodes-endpoints-and-rooms.md)).
- It stores a node that only the controller has, and warns of it.

An endpoint has two names: the one that a client gives it, which the database holds, and the one of its device, which comes with its shape.

The Matter storage takes a change of the endpoints at once, as the database does: a hub that died with a new endpoint only in the database would delete it at its next `start()`, with its name and room.
The rest of what the devices report waits up to a minute, to be stored together.

## Alternatives

- **The Matter storage as the record**, with the database holding only names and rooms: there would be nothing to keep in step, but every endpoint that comes and goes would depend on a report of the SDK that nothing repeats, where a comparison repairs the one that was lost.
- **Not starting when the controller has none of the stored nodes**: it would point out a storage restored in part, but if the Matter storage was lost without a backup, only deleting the database would start the hub again.
- **Deleting the stored nodes that the controller does not have**: restoring the right Matter storage would bring the devices back without their names and rooms.
- **Keeping the stored endpoints that the controller does not have**: a client that subscribed would not get them, as only the controller knows their shape, and no event would bring them later, as the database would already have them.
- **One name, the one of its device until a client gives it another**: a client would only have to show it, but could not tell whose it is, nor what clearing it would bring back.
  Kept in the database, it would also miss the name that the user gives the device later in the app of its bridge.

## Consequences

An endpoint is its node and its number: a bridge that reuses a number, which the Matter specification forbids, gives the new device the id of the old one, and its name and room too unless the hub saw the old one go.

What a device changed while the hub was down reaches the controller when the node connects again, usually after `start()`: it then comes as notices like any other.

A device that leaves the fabric while the hub is not connected to it stays in the hub until a client removes it with `force`: @matter/node 0.18.2 learns it from the Leave event that the device sends.

Revisit if a device needs to be told apart from another that reuses its number, which would take a stable id, such as the `UniqueID` of a bridged device.
