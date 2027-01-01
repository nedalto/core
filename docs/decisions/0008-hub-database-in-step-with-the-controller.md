# 0008. Hub database in step with the controller

Status: Accepted

## Context

The database of the hub holds its nodes and endpoints, with the names and rooms that clients give them.
The Matter controller holds the same nodes in the Matter storage, with the structure that each device reports.
The two part ways:

- A device changes its endpoints by itself: a bridge gains and loses the devices behind it, also while the hub is down, and an update of its firmware can give an endpoint another shape.
  A bridge does not say whether a device that it leaves out is gone for good or will be back, such as one that it has not loaded yet as it starts.
- The controller deletes a node by itself when the device leaves the fabric of the hub.
- After a failure, one can have a node or an endpoint that the other lacks: one was restored from an older backup than the other, or the hub died before it had written both, as what the devices report can wait 20 minutes in memory to be stored (@matter/general 0.18.2).

## Decision

The database is the record of the nodes and endpoints of the hub, and `DeviceSync` (`packages/server/src/device-sync.ts`) keeps it in step with the controller:

- When the endpoints of a node may have changed, it compares those that the controller has with those stored, stores the difference in one transaction, and then emits `endpoint:removed` and `endpoint:added`.
  Comparing is idempotent: each notice finds the difference that is left, also the one that an earlier notice failed to store.
- When the shape of an endpoint changes (its clusters, their attributes or accepted commands, its device type, or the name of its device), it emits `endpoint:shape-changed` with the whole endpoint, which the client puts in place of its own.
  When the clusters of a node may have changed ([0012](0012-administration-and-state-of-a-node.md)), `node:shape-changed` does the same with the node.
- When the controller no longer has a node, it deletes the node and emits `node:removed`.

At `start()`, it compares the endpoints of every stored node, and settles the nodes that only one of the two has:

- It warns of a stored node that the controller does not have, which stays until a client removes it: no other device takes its id ([0001](0001-identity-of-nodes-endpoints-and-rooms.md)).
- It stores a node that only the controller has, and warns of it.

The row of an endpoint that its node no longer has is marked as deleted, and stays until the node is removed: for the clients the endpoint is gone, and if it comes back, so do its name and its room.
So a node whose structure the controller has not read yet can count as having no endpoints.

An endpoint has two names: the one that a client gives it, which the database holds, and the one of its device, which comes with its shape.

## Alternatives

- **The Matter storage as the record**, with the database holding only names and rooms: it would spare the database the list of nodes and endpoints, but the hub would need that list in memory to tell the clients what changed, and nearly every endpoint would have its row all the same, as users give them rooms.
- **Not starting when the controller has none of the stored nodes**: it would point out a storage restored in part, but if the Matter storage was lost without a backup, only deleting the database would start the hub again.
- **Marking as deleted the stored nodes that the controller does not have**, like the endpoints: they come back only if someone restores the right Matter storage, and no client would show that they are missing.
- **Showing a deleted endpoint as unavailable until the user removes it**: the database would have to hold its shape too, which only the controller knows, and a device that the user took out of its bridge would look broken until removed from the hub as well.
- **Forgetting the name and the room after some days**: a device that its bridge brings back later than that would lose them, to save under 100 bytes for each endpoint.
- **One name, the one of its device until a client gives it another**: a client would only have to show it, but could not tell whose it is, nor what clearing it would bring back.
  Kept in the database, it would also miss the name that the user gives the device later in the app of its bridge.

## Consequences

An endpoint is its node and its number: a bridge that reuses a number, which the Matter specification forbids, gives the new device the id, the name and the room of the old one.

What a device changed while the hub was down, or in the 20 minutes before the hub died, reaches the controller when the node connects again, usually after `start()`: it then comes as notices like any other.
If it lost an endpoint in those minutes, or had just joined, @matter/node 0.18.2 can start without the structure of the node, and clients do not see its endpoints until it connects.
Having the SDK store each change at once would avoid it, but it is seen only after a failure, and nothing is lost.

What is kept of a deleted endpoint cannot be seen or deleted through the API: that waits for a client that shows what is missing.

A device that leaves the fabric while the hub is not connected to it stays in the hub until a client removes it with `force`: @matter/node 0.18.2 learns it from the Leave event that the device sends.

Revisit if a device needs to be told apart from another that reuses its number, which would take a stable id, such as the `UniqueID` of a bridged device.
