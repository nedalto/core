# 0008. Hub database in step with the controller

Status: Accepted

## Context

The database of the hub holds its nodes and endpoints, with the names and rooms that clients give them.
The Matter controller holds the same nodes in the Matter storage, with the structure that each device reports.
The two part ways:

- A device changes its endpoints by itself: a bridge gains and loses the devices behind it, also while the hub is down.
- An update of its firmware can give an endpoint other clusters, attributes or accepted commands, or another device type.
- The controller deletes a node by itself when the device leaves the fabric of the hub.
- After a failure, the controller can have a node that the database lacks: a commissioning whose node could not be stored nor its device taken out of the fabric again, a process that died between the commissioning and the write, or a database restored from an older backup than the Matter storage.

## Decision

The database is the record of the nodes and endpoints of the hub, and `DeviceSync` (`packages/server/src/device-sync.ts`) keeps it in step with the controller, acting on the notices of the controller only about what the database holds ([0007](0007-device-notices-and-client-events-on-one-bus.md)):

- When the endpoints of a node may have changed, it compares those that the controller has (`NodeGateway.endpointsOf`) with those stored, by endpoint number, stores the difference in one transaction, and then emits `endpoint:removed` and `endpoint:added`.
  Comparing is idempotent, so there is no timer and no grouping of bursts: each notice finds the difference that is left, also the one that an earlier notice failed to store.
- When the shape of an endpoint changes, it emits `endpoint:shape-changed` with the whole endpoint, which the client puts in place of its own.
  @matter/node 0.18.1 reports a change of the clusters of an endpoint, and of the revision, the feature map, the attribute list or the accepted commands of one of them (`ClientStructure.js`), but not a change of its device type alone, which the endpoint gateway reports from the list of device types of the endpoint.
- When the controller no longer has a node, it deletes the node and emits `node:removed`, or does nothing if the node is not stored, the same as `node.decommission` does once the device is out of the fabric.

At `start()`:

- If the database holds nodes and the controller none, it fails: the Matter storage is not the one of the database.
- It compares the endpoints of every stored node that the controller has; a difference that it cannot store fails the start.
- It warns of a stored node that the controller does not have, which stays until a client removes it.
- It stores a node that the controller has and the database does not, with the endpoints that the controller has, and warns of it.
- Then it subscribes to the notices: the pass does not wait, so the controller reports nothing between the two, and a start that fails leaves no subscription.

## Alternatives

- **The Matter storage as the record**, with the database holding only names and rooms: it would rely on the SDK to report every endpoint that comes and goes, untried, and every hub checked keeps a record of its own (Home Assistant, SmartThings and Gladys, in their code).
- **Starting anyway when the controller has none of the stored nodes**: @matter/node 0.18.1 numbers the nodes of a fabric made anew from 1 (`ControllerBehavior.js`), and they would take the names and rooms of others.
- **Deleting the stored nodes that the controller does not have**: a passing cause would lose their names and rooms.
- **Counting every peer of the controller**: it also holds the devices that it discovered and did not commission, so one such device next to the hub would pass the check.

## Consequences

An endpoint is its node and its number: a bridge that reuses a number at once, which the Matter specification forbids, keeps the id, name and room of the old device, as @matter/node 0.18.1 erases only an endpoint that leaves the node, one that neither the PartsList of the root nor that of another endpoint on the node names (`ClientStructure.js`).
@matter/node 0.18.1 never reparents an endpoint, so `parentId` does not change: a device that moves an endpoint without removing it keeps the old parent.

The pass at `start()` compares with what the Matter storage holds.
What a device changed while the hub was down reaches the controller when the node connects again, which is usually after `start()`: it then comes as notices like any other, and a failure to store it is logged and does not fail the start.
What the controller reports while it starts, before `DeviceSync` subscribes, reaches no one: the pass covers it.
A change of the endpoints that the controller reports after a commissioning returns and before its node is stored is not stored then, and the next notice of the node, or the next start, stores it.
`DeviceSync` starts before anything that commissions: @matter/node 0.18.1 gives a node its address before the commissioning returns (`CommissioningClient.js`), so the pass would store a node whose commissioning is under way, and the commissioning would then fail to store it and take the device out of the fabric.

`node:removed` for a device that leaves by itself needs the subscription of the hub to the device: @matter/node 0.18.1 deletes the node on the Leave event that the device sends (`Peers.js`).
A device that leaves the fabric while the hub is not connected to it stays in the hub, and a client removes it with `force`.

Revisit if a device needs to be told apart from another that reuses its number, which would take a stable id, such as the `UniqueID` of a bridged device.
