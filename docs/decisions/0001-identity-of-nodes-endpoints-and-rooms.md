# 0001. Identity of nodes, endpoints and rooms

Status: Accepted

## Context

The hub stores nodes, endpoints and rooms and names them in its API, its log and its errors.
Nodes and endpoints already have natural keys in Matter: a node has its node id, an unsigned 64-bit integer that whoever commissions it chooses, and an endpoint has its endpoint number, unique within its node.
@matter/main 0.18.1 numbers the nodes from 1, with a count that it keeps in the Matter storage.
Once that storage is lost, or older than the database, a new device gets the id of a stored node: its commissioning fails and can delete the stored node, and an id that a client kept can name another device.
The Matter Core specification (dynamic endpoint allocation) forbids a bridge to change or reuse endpoint numbers, also across restarts.
Rooms have no Matter counterpart.

## Decision

- A node is identified by its Matter node id, and an endpoint by its node id and its endpoint number, never by its parent or the composition of the node.
  A room is identified by a number SQLite assigns, with `AUTOINCREMENT`, so that a new room never takes the id of a deleted one.
- The hub gives each node a random id out of all those that Matter allows (`NodeId.randomOperationalNodeId` of the SDK), so that no device gets the id of another, even after the Matter storage is lost or a backup restored: the chance that two of 1,000 match is below 1 in 10^13.
- In the code and on the wire, all three are strings, built only in `packages/contract/src/common/ids.ts`:

  | Type         | Format                                                                   | Example                       |
  | ------------ | ------------------------------------------------------------------------ | ----------------------------- |
  | `NodeId`     | `node_` and the node id, in 16 hexadecimal digits                        | `node_9a065d0844bfcea6`       |
  | `EndpointId` | `endpoint_`, the same 16 digits, `_` and the endpoint number, in decimal | `endpoint_9a065d0844bfcea6_2` |
  | `RoomId`     | `room_` and the number, in decimal                                       | `room_7`                      |

  A string compares with `===` and keys a `Map`, which an endpoint's pair of values does not, and carries a node id beyond 2^53, which a JSON number does not ([0004](0004-integers-and-bytes-of-device-values.md)).
  The prefix makes an id of one type invalid params where another is expected.

- Each id has one canonical form, the one `ids.ts` writes, and the API accepts no other, so an entity is always named by the same string.
- Clients treat ids as opaque ([the protocol](../protocol.md#ids)), prefix included: promising it later would break no client, and withdrawing it would.
- SQLite stores the native values, and `packages/database` converts them.
  Its repositories create a record from what is not derived and return the record they stored, so an endpoint id cannot disagree with its node id and number.

## Alternatives

- **UUIDs for every entity**: a surrogate key next to natural keys that are already unique, which needs a two-way map between them in the Matter layer.
- **Numbering the nodes**, as the SDK does by default, or with a counter in the database, like the one for rooms: restoring a backup takes the count back, and a new device then gets the id of one commissioned after the backup, which still answers to it.
- **Following bridged devices by the `UniqueID` of Bridged Device Basic Information**: optional before revision 4 of the cluster, and it changes with a factory reset of the bridge.
- **Ids told apart by their shape alone** (16 hex digits for a node, a bare number for a room): a second type numbered by SQLite would take the shape of a room id and its values too, so a client that mixed them up would act on the wrong entity.
- **Node ids in decimal**, as `matterId` carries them: up to 20 digits, which neither the SDK log nor half of the rows of the database would show.

## Consequences

Each id names its type.
Node ids are long, and `matterId` nearly always takes its tagged form ([0004](0004-integers-and-bytes-of-device-values.md)).
Their order says nothing of when each node was commissioned.
A node that the Matter storage no longer has stays without a device, and never names another one ([0008](0008-hub-database-in-step-with-the-controller.md)).
The SDK log has the digits of a node id without leading zeros (@matter/protocol 0.18.1 writes `node_9a065d0844bfcea6` as `@1:9a065d0844bfcea6`), and in the database `printf('%016x', id)` gives them.
