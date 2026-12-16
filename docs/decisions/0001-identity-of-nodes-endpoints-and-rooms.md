# 0001. Identity of nodes, endpoints and rooms

Status: Accepted

## Context

The hub stores nodes, endpoints and rooms and names them in its API, its log and its errors.
Nodes and endpoints already have natural keys in Matter: a node has its node id, an unsigned 64-bit integer, and an endpoint has its endpoint number, unique within its node.
@matter/main 0.18.1 assigns node ids in sequence (`nextNodeId`, kept in the SDK storage) and does not reuse them.
The Matter Core specification (chapter 9, dynamic endpoint allocation) forbids a bridge to change or reuse endpoint numbers, also across restarts, while the Bridged Device Basic Information `UniqueID` was optional before revision 4 of the cluster and does not survive a factory reset of the bridge.
Rooms have no Matter counterpart.

## Decision

- A node is identified by its Matter node id, and an endpoint by its node id and its endpoint number, never by its parent or the composition of the node.
  A room is identified by a number SQLite assigns.
- In the code, all three are branded strings, built only from the native values in `packages/contract/src/common/ids.ts`:

  | Type         | Format                                                            | Example         |
  | ------------ | ----------------------------------------------------------------- | --------------- |
  | `NodeId`     | `node_` and the node id, in decimal                               | `node_10`       |
  | `EndpointId` | `endpoint_`, the node id, `_` and the endpoint number, in decimal | `endpoint_10_2` |
  | `RoomId`     | `room_` and the number, in decimal                                | `room_7`        |

  A string compares with `===` and keys a `Map`, which an endpoint's pair of values does not.
  Each id starts with its type, so an id of one type is invalid params where another is expected.
  Numbers are in decimal, as clients get `matterId` and the endpoint `number`.
  `_`, like `-`, needs no escaping in a URL and, unlike `:`, does not turn the id into a URL scheme; unlike `-`, it keeps the id one word when it is double-clicked in a browser or an editor.

- Each id has one canonical form, the one `ids.ts` writes, and the API accepts no other, so an entity is always named by the same string.
  The prefix is lowercase, and the numbers have no sign and no leading zero.
  A node id is at most 2^64 − 1, the largest unsigned 64-bit integer, also in an `EndpointId`: stored as a signed 64-bit integer, a larger number would keep its low 64 bits and name another node (`isNodeId` and `isEndpointId`).
  An endpoint number goes from 1 to 65534: Matter numbers endpoints up to 0xFFFE, and 0 is the root of the node, which the hub does not expose (`isEndpointId`).
  A room number is at most 2^63 − 1, the largest rowid SQLite gives (`isRoomId`).
- Clients get the same strings.
  A node id can go beyond 2^53, which a JSON number does not carry exactly ([0004](0004-integers-and-bytes-of-device-values.md)), and as strings the three ids take one form on the wire as in the code.
  The prefix is for the hub's validators and for people reading ids: the protocol keeps ids opaque, so a client tells the type of an id by the field, method or event it comes in, never by the prefix.

- SQLite stores the native values, and `packages/database` converts them:
  - `nodes.id` holds the node id, and `endpoints` has the primary key `(node_id, number)`, stored `WITHOUT ROWID`.
  - Node 26.13 cannot bind a bigint of 2^63 or more, so a node id is stored as the signed 64-bit integer with the same bits.
  - The connection reads every integer as a bigint (`readBigInts`): otherwise Node 26.13 throws past 2^53, also on the last inserted rowid that every write reports, which a node id becomes.
  - `rooms.id` is `INTEGER PRIMARY KEY AUTOINCREMENT`, so a new room never takes the id of a deleted one, which plain rowids would reuse.
- The repositories create records from what is not derived (`NodeRepository.create(id)`, `EndpointRepository.create(endpoint)`, `RoomRepository.create(name)`) and return the record they stored, so an endpoint id cannot disagree with its node id and number.
- `findAll` orders nodes by node id, endpoints by node id and number, and rooms by `id`.
  The queries put the stored negative values last (`ORDER BY id < 0, id`), so the order is that of the node id and, with sequential node ids, that of commissioning.
  Rooms keep the order they were created in: alphabetical order depends on the language and is for the client.

## Alternatives

- **UUIDs for every entity**: a surrogate key next to natural keys that are already unique, which needs a two-way map between them in the Matter layer.
- **Following bridged devices by `UniqueID`**: optional on older bridges and not stable across a factory reset; endpoint numbers are stable by specification.
- **A fabric discriminator in the ids**: much longer ids to protect against restoring the Matter storage and the database separately.
- **Ids told apart by their shape alone** (16 hex digits for a node, a `-` and a number for an endpoint, a bare number for a room): only one type numbered by SQLite fits, because a second one would take the shape of a room id and its values too, so a client that mixed them up would act on the wrong entity.
- **Numbers in hex after the prefix**: without a fixed width (`node_a`), an id with no letters reads as decimal (`room_10` would be room 16), and with one (`node_000000000000000a`), the ids are long.
  Either way, only part of the SDK log would match: @matter/node 0.18.1 also names a node by its `ClientNode` id (`peer3`) and writes endpoint numbers in decimal.
- **Promising the prefix to clients**: a client could tell the type of an id without its field, but no response mixes types, and the promise can be added later without breaking a client, while withdrawing it would.
- **Ordering by the stored signed value (`ORDER BY id`)**: it walks the key without sorting, but a node id of 2^63 or more would come first.
- **Storing node ids with the sign bit flipped**: the stored order would match the node id, but every node id would look unrelated to its value in `hub.db`.

## Consequences

Ids are short and name their type.
Finding a node in the SDK log takes its number in hex: @matter/protocol 0.18.1 names the peer of `node_10` as `@1:a`.
If the Matter storage is regenerated or restored without the database, or the other way round, an id can end up naming another device.
The hub refuses to start in the plainest case, a database with nodes and a Matter storage with none ([0008](0008-hub-database-in-step-with-the-controller.md)).
Clients treat the ids as opaque ([the protocol](../protocol.md#ids)), so none depends on what an id is made of.
