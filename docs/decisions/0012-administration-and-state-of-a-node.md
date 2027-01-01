# 0012. Administration and state of a node

Status: Accepted

## Context

Endpoint 0, the root of a node, holds what administers the device: its fabrics, the list of who may control it, its network and its diagnostics.
A client that writes that list without the entry of the hub leaves the hub without access: unless another ecosystem also administers the device, only a factory reset brings it back (tried with @matter/main 0.18.2, on its simulated network).

Some devices also report there what holds for the whole device, such as its battery.
Of the 86 real devices in [the fixtures of Home Assistant](https://github.com/home-assistant/core/tree/7137228fc2ef035e69420b43caebebf3d2220d34/tests/components/matter/fixtures/nodes), 8 of the 24 with a battery report it only at endpoint 0, and so do 6 of the 21 with a meter of power or energy.

## Decision

- **No client names endpoint 0**: it is not exposed ([0003](0003-endpoint-gateway-on-raw-interactions.md)), and an id that names it is invalid params.
- **What administers the device is read and written with operations of its own**, such as `node.getInfo` and `node.decommission`: the client says what it wants, and the hub builds the request.
- **The state of the device comes with its node** ([the protocol](../protocol.md#clusters-of-a-node)), as that of an endpoint does with the endpoint: its battery or supply (Power Source) and its meters (Electrical Power Measurement and Electrical Energy Measurement), and an event for each change that the device reports.

Any other cluster of endpoint 0 counts as administration, also one that a later version of Matter adds, and stays closed until an operation opens it.

## Alternatives

- **Exposing endpoint 0, to read only**: clients would receive 3.6 times the data, with the fabrics and the network of each device.
- **Another way to tell its clusters apart**: a list of those to hide would leave open any that a later version of Matter adds, and the privilege that the specification asks for does not help, as the lowest one reads the fabrics and the network.
- **An operation for the battery**, such as `node.getBattery`: the other 16 devices report it on another endpoint, where clients already get its cluster, so they would read the same thing in two ways.

## Consequences

Each part of the administration that a client needs takes code in the hub.

Clients take a meter of the node to measure the whole device.
The 7 in those fixtures do, and say so in Power Topology, a cluster that clients do not get: revisit if a device has a meter at endpoint 0 that measures only some of its endpoints.

Clients do not get the clusters that a vendor adds to endpoint 0, although they get those of the other endpoints.
