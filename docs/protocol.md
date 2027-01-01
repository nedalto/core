# Protocol

The hub speaks JSON-RPC 2.0 over WebSocket.
This document holds what a client needs beyond the types of the contract.
The methods, their parameters and results, and the events are the types of `packages/contract`, and are not repeated here.

## Encoding

Every message is one JSON text in one WebSocket text message of at most 1 MiB.

### Values

The value of an attribute, and the fields of a command and of its response, are plain JSON in both directions, with two tags for what JSON does not carry exactly:

- An integer from −(2^53 − 1) to 2^53 − 1 is a number, and any other is `{ "$integer": "<decimal>" }`, in canonical decimal: a sign only for a negative integer, no leading zero, and at most 20 digits.
- Bytes are `{ "$bytes": "<hex>" }`, two lowercase hexadecimal digits per byte.

An object with a key that starts with `$` is one of these tags, and has that key alone.
The hub writes `$integer` only outside the safe range, and takes it inside the range too, so a client can tag every integer of a 64-bit field.
An untagged number beyond the safe range is a double, from a field with decimals or from a device that sent an integer out of the range of its field.
A number that a device reports as NaN or an infinity arrives as `null`.
`matterId` of `node.getInfo` has the same form as an integer of a value, nearly always the tagged one, so a client compares it by its content.

A value is invalid params when:

- It has an object with another key that starts with `$`, or a tag that is not in its canonical form.
- It holds a string that is not valid Unicode, or a number too large for a double, such as `1e400`.
- It is nested more than 32 levels deep, counting each array and object, tags included; no field of the clusters of Matter nests more than 6.
- It does not fit the type of its field, or would not reach the device as given: an integer field takes no decimals and no untagged number beyond the safe range, which JSON has already rounded, the length of a text field counts its bytes in UTF-8, as that of a name does, and a struct takes no field that it does not have.

The `path` of the issue is the parameter, `value` or `args`, and its `message` says what is wrong.

## Envelope

- A message is a request (it has an `id`) or a notification (it has none), as in JSON-RPC 2.0, with the restrictions below.
- The `id` of a request is a string or an integer from −(2^53 − 1) to 2^53 − 1.
  The hub reads JSON numbers as doubles, as RFC 8259 allows, so a larger integer would come back rounded in the response.
  The hub judges the number, not its text: `1.0`, `1e0` and `1.0000000000000001` are all the integer 1, and the response carries `1`.
  Any other `id`, such as `1.5` or `null`, makes an invalid request (`-32600`) that the hub does not run, and `data.issues` says why.
  JSON-RPC 2.0 allows `null` but discourages it, because the response to a message that could not be read has `id: null` too.
  A client that needs 64-bit ids sends them as strings.
- A batch, which is an array, is an invalid request (`-32600`).
- Params go by name, in an object, and hold only the parameters of the method: any other key is invalid params (`-32602`).
  An array in `params` is invalid params too, answered under the `id` of the request.
- A notification from the client is discarded, and nothing is answered.
- A response carries the `id` of its request, and responses can come in another order than their requests.
  The response to a message that is not valid JSON (`-32700`) or not a valid request (`-32600`) has `id: null`, which no request has.
- A JSON-RPC error never closes the connection: the hub answers it and goes on serving the connection.

## Ids

An id is a string that a client takes from the hub and gives back as it is: it compares ids as strings, and does not parse or build them.
Each id has one canonical form, the one the hub writes, and the hub rejects any other as invalid params, even one that would name the same entity: `"room_07"` is rejected rather than taken for `"room_7"`.
An id of another type is rejected the same way, so a room id is never taken for a node.

Inside a value, Matter names a node by its node id and an endpoint by its number, as an entry of a `Binding` does: a client takes them from `matterId` of `node.getInfo` and from `number` of the endpoint, never from an id.

## Names

A name, as `room.add`, `room.setName` and `endpoint.setName` take it, holds what a Matter label holds:

- It is not blank: it has a character that is not white space.
- It is valid Unicode, so it has no lone surrogate.
- It has at most 32 bytes in UTF-8: 32 ASCII characters, but fewer of others, as `é` takes 2 bytes and `💡` takes 4.
- It does not contain U+001F (Information Separator 1), which Matter reserves.

A name that breaks one of these rules is invalid params.
The hub removes the white space at the ends of a name before it checks it, and keeps the rest as it is given, without normalizing it.

An endpoint has two names, each `null` while there is none:

- `name` is the one that a client gives it with `endpoint.setName`, which clears it with `null`.
- `deviceName` is the one of the device that it belongs to: its label, such as the name that the user gives it in the app of its bridge, or else the label or the name of its product.
  The outlets of a power strip share it.
  The hub gives it as the device reports it, without NULs or the white space at its ends, so it can break the rules above.

A client shows `name`, or else `deviceName`, or else one of its own, such as the name of the device type.

## Errors

A failed request is answered with `error: { code, message, data }`.

| JSON-RPC `code` | When                                                                             |
| --------------- | -------------------------------------------------------------------------------- |
| `-32700`        | The message is not JSON.                                                         |
| `-32600`        | The message is not a valid request or notification, or it is a batch.            |
| `-32601`        | The method does not exist.                                                       |
| `-32602`        | `VALIDATION_ERROR`, which includes params passed by position.                    |
| `-32603`        | `INTERNAL_ERROR`.                                                                |
| `-32000`        | `NOT_FOUND_ERROR`, `CONFLICT_ERROR`, `INTEGRATION_ERROR` or `UNREACHABLE_ERROR`. |

`-32700`, `-32600` and `-32601` are errors of the protocol itself.
Their `data` holds only what helps to correct the message (`issues` for `-32600`, `method` for `-32601`) and never a `code`.

`-32602`, `-32603` and `-32000` are errors of the hub, and their `data` has:

- `code`: the code of the error, which is what a client branches on.
- The data of the error, named after what it is about: the id of the entity (`nodeId`, `endpointId`, `roomId`), the `clusterId` and the `attributeId` or `commandId` of a request to a device, and a `reason` where the error has several.
- For `VALIDATION_ERROR`, `issues`: a list of `{ path, message }`, with a dotted `path` to the offending field, or `null` if it is the input itself.

`message` is for people, and a client must not branch on it.
An `INTERNAL_ERROR` always has the message `"Internal error"` and nothing but `code` in its `data`: the details stay in the log of the hub.

What each `data.code` means for the client:

- `VALIDATION_ERROR` (`-32602`): the input is invalid, so sending the same request again cannot work.
- `NOT_FOUND_ERROR` (`-32000`): the entity that the request names does not exist.
- `CONFLICT_ERROR` (`-32000`): the request contradicts the current state.
- `INTEGRATION_ERROR` (`-32000`): a system outside the hub, the Matter SDK or a device, failed or refused the request.
- `UNREACHABLE_ERROR` (`-32000`): the target did not answer.
- `INTERNAL_ERROR` (`-32603`): an unexpected failure of the hub: a bug, or a failure of its own storage, such as a full disk.
  An error of the hub that is not one of the others is reported as this.

## Requests to devices

`endpoint.read`, `endpoint.write` and `endpoint.invoke` reach the device, while `endpoint.list` and `endpoint.get` answer from what the hub last learned of it, also when it does not answer.

When the device does not have the attribute or the command, the hub answers `NOT_FOUND_ERROR`.
When the device refuses the request in any other way, the hub answers `INTEGRATION_ERROR`, with the Matter status in `data.status`, and the status of the cluster in `data.clusterStatus` when the device gives one, as a lock does for a duplicate code.
A `status` among the fields of the response to a command is a field of that command, for the client to interpret, not a refusal.

`UNREACHABLE_ERROR`, on these three methods and on `node.decommission`, means that the device did not answer, with `data.reason`:

- `asleep`: the device sleeps and did not wake within the wait; the hub held the request and never sent it, so repeating it is safe.
- `no-response`: no answer arrived.
  A write or a command may have been applied, and `endpoint:attribute-changed` tells how the device was left once it reports again.

A node that does not answer `node.decommission` stays in the hub, and `force` removes it without the device.

A client prefers idempotent commands and absolute writes where they exist (On and Off over Toggle), so that repeating one after `no-response` is safe, and shows the state that the changes of attributes report rather than the one it assumes from a response.
A read, a write or a command may take 15 s to fail, so a client shows at once that it is in progress and, after a few seconds, that the device is slow.

A list goes whole, so that the device applies or refuses it as one; only a list too large for one message goes entry by entry, and a refusal then leaves part of it written.
An entry of a list that belongs to a fabric, such as an entry of `Binding`, leaves out its `fabricIndex`, which the device sets, or gives the one that a read returns; any other is invalid params.

An attribute that a device takes only in an atomic write, such as the presets and the schedules of a thermostat, is written like any other: the hub begins and ends the atomic write, and a client does not begin one itself.
A refusal then leaves the attribute as it was, however large the value.
The device takes one of these writes at a time on each endpoint, so a client waits for the response of one before it sends the next.
It refuses a second one with `data.status` 203 (`INVALID_IN_STATE`), as it refuses the removal of a preset or a schedule in use, so a client does not repeat the write by itself.

A cluster that the hub does not know, such as one of a vendor, can only be read: a write or a command to it is invalid params.

## Connection

### Handshake

A client connects to the address and the port of the hub with `?v=<schema version>` in the URL, and offers two WebSocket subprotocols: `nedalto` and the token.

The hub selects `nedalto` and accepts the upgrade whatever the token and the version.
If the handshake is wrong, it closes the connection at once and processes no message of it.
The code of the closing frame says what is wrong, and its reason says it in words:

| Close code | When                                                              |
| ---------- | ----------------------------------------------------------------- |
| `4401`     | The subprotocols offered are not exactly `nedalto` and the token. |
| `4426`     | The client declares no version, or one the hub does not speak.    |

`v` is made of digits only: anything else counts as no version.
If the subprotocols and the version are both wrong, the code is `4401`.

An HTTP request that does not ask for an upgrade is answered with `426` and no body.

### Heartbeat

The hub sends a WebSocket ping to every connection every 30 seconds.
A connection that has not answered the previous ping when the next one is due is terminated.
WebSocket clients answer pings by themselves.

### Closing

Apart from the handshake and the heartbeat, the hub closes a connection in these cases:

- With `1003` (Unsupported Data) when the client sends a binary message, whatever it holds; the hub processes no message that comes after it.
- With `1009` (Message Too Big) when the client sends a message larger than 1 MiB.
- With the code that RFC 6455 gives the failure when the client breaks the WebSocket protocol.
- With `1001` (Going Away) when the hub stops; a client connects again later.

## Subscription and order

A connection receives no event until it calls `hub.subscribe`.

The response to `hub.subscribe` is the snapshot: every event that follows it happened after the snapshot was taken, and no event is lost between the two.

An event is a notification whose `method` is the name of the event and whose `params` are its payload.
The hub sends every event to every subscribed connection, in the order they happened.

When a subscribed connection makes a request that changes the hub, such as `room.add`, `endpoint.setName` or `node.commission`, it gets the event before the response.
`endpoint.write` and `endpoint.invoke` change the device instead: what they change arrives as `endpoint:attribute-changed` when the device reports it, which can be after the response.

A connection that subscribes again gets a new snapshot, and goes on receiving each event once.

### Nodes, endpoints and rooms

A client gets no event about a node or an endpoint before the snapshot or the event that gives it, nor after the event that removes it.

`endpoint:added` and `endpoint:removed` tell of a change in the structure of a device, such as a bridge that gains or loses a device, whether the hub sees it live or learns it when the device connects again.
They are not sent when a node is commissioned or removed: `node:added` carries the endpoints of the node, and with `node:removed` the client discards them.
`endpoint:added` carries the endpoint as `node:added` does.
A new one has `name` and `roomId` at `null`, and one that comes back, such as a device that its bridge had not loaded yet as it started, has those that it had.
A node whose structure the hub has not read yet comes without endpoints and with no `clusters`, in its `node:added` or in a snapshot, and they come later with `endpoint:added` and `node:shape-changed`.
That happens when a device stops answering as it joins, and can happen after the hub dies, until the device connects.
An endpoint does not get `endpoint:room-changed` when it is removed.

`endpoint:shape-changed` carries the whole endpoint when its device gives it other clusters, attributes or accepted commands, or another device type, as an update of its firmware may do, or when the device takes another name, as when the user renames it in the app of its bridge.
One update can bring several, each with the whole endpoint as the hub knows it then.
The client puts each in place of what it has of the endpoint, whose `name` and room stay as they were.
An endpoint can come with no clusters and `deviceType: null` when its device lists it before reporting anything of it, and `endpoint:shape-changed` brings them if the device reports them later.
A device that lists an endpoint it does not have never reports them.

`node:removed` also comes with no request of a client, when the device leaves the fabric of the hub, as it does when another ecosystem removes the hub from it.
The hub learns it only while it is connected to the device: a node whose device left at another time stays in the hub, and `node.decommission` with `force` removes it.

An endpoint does not get `endpoint:room-changed` when its room is removed.
With `room:removed`, the client sets to `null` the `roomId` of the endpoints that were in that room.

### Clusters of a node

`clusters` of a node holds what its device reports for all of it, in the form of the clusters of an endpoint: its battery or supply (Power Source, `0x2F`) and its meters (Electrical Power Measurement, `0x90`, and Electrical Energy Measurement, `0x91`).
A device can report them on an endpoint too, or only there, so a client looks for them in both places.
Those of a bridge are its own, not of the devices behind it.

`node:attribute-changed` and `node:shape-changed` are for them what `endpoint:attribute-changed` and `endpoint:shape-changed` are for an endpoint.
`node:shape-changed` carries the whole node, whose `connection` stays as it was.
It can also come with the same `clusters`, when the device changes something else of its root, which clients do not get.
There is no request to read these clusters from the device, as `endpoint.read` does for those of an endpoint: a client has what the hub last learned of them.

### Connection of a node

`connection` of a node says how the hub stands with it now, and `node:connection-changed` carries each new value:

- `connected`: the hub has a session and a live subscription with the node, and its data is up to date.
  Matter lets a device report no change of some attributes, such as the voltage of a battery (`0x0B` of Power Source), so the value of one of these can be old, on a node or on an endpoint.
  A device that disappears without notice, such as one that is unplugged, stays so until its subscription expires, which may take minutes, and meanwhile a request to it fails as `no-response`.
- `reconnecting`: the hub is trying to recover the connection; it also appears when the hub starts, before the first connection, and in the `node:added` of a node that has just been commissioned.
- `waiting-for-discovery`: the node seems to be offline, with no address left to try, and the hub waits for the device to announce itself on the network; a device that sleeps (an ICD of type LIT) also gets here when it does not check in on time.
- `disconnected`: the hub is not trying, which does not mean that the device is off: it is starting or stopping, or its Matter storage no longer has the node, which then stays so, with no `clusters` and none of its endpoints in the snapshot, until `node.decommission` removes it.

The hub gives the value as it is, and how to present it is up to the client: for example, whether `reconnecting` counts as available or whether it waits before warning.
A node that is not `connected` is not gone: it stays in `node.list` and in the snapshot until `node:removed`.

### Reachability of an endpoint

`parentId` is the endpoint that an endpoint hangs from on its device, or `null` when it hangs from the root of the node: a plug of a bridged power strip hangs from the strip, and the strip from the aggregator of the bridge.

A client works out whether an endpoint is reachable from what it already has:

1. If `connection` of its node is not `connected`, no endpoint of the node is reachable.
2. Otherwise, it looks for the first endpoint that has the cluster `0x39` (Bridged Device Basic Information), starting from the endpoint itself and going up through `parentId`, and the attribute `0x11` (Reachable) of that cluster decides.
3. If none has that cluster, or the one found does not have that attribute, the endpoint is reachable.

## Versioning

`SCHEMA_VERSION`, in the contract, is the version of this protocol: the hub speaks only that one, and a client declares it in `?v=` when it connects.

The version stays at 1 until the first release of the hub.
From then on, a release changes it if a client would have to change to keep working; an addition that a client can ignore, such as a new method, event or field, does not change it.
A key that starts with `$` in a value is always a tag, and a new tag changes the version: a client that does not know it would take it for an object of the device.

A client ignores an event whose name it does not know, and a field it does not know in a result, in the payload of an event or in the `data` of an error.
