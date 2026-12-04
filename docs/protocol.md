# Protocol

The hub speaks JSON-RPC 2.0 over WebSocket.
This document holds what a client needs beyond the types of the contract: how messages are encoded, the rules of the envelope, ids and names, errors, the connection, ordering and versioning.
The methods, their parameters and results, and the events are the types of `packages/contract`, and are not repeated here.

## Encoding

Every message is one JSON text in one WebSocket text message of at most 1 MiB.

## Envelope

- A message is a request (it has an `id`) or a notification (it has none), as in JSON-RPC 2.0, with the restrictions below.
- The `id` of a request is a string or an integer from −(2^53 − 1) to 2^53 − 1.
  The hub reads JSON numbers as doubles, a limit that RFC 8259 lets an implementation set, so it would round a larger integer, and the response would not carry the `id` the client sent.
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
- A JSON-RPC error never closes the connection.
  Whatever the error is (invalid JSON, an invalid request, an unknown method (`-32601`), invalid params or a handler that fails), the hub answers it and goes on serving the connection.

## Ids

An id is a string that a client takes from the hub and gives back as it is: it compares ids as strings, and does not parse or build them.
Each id has one canonical form, the one the hub writes, and the hub rejects any other as invalid params, even one that would name the same entity: `"07"` is rejected rather than taken for the room `"7"`.

## Names

A name, as `room.add` and `room.setName` take it, holds what a Matter label holds:

- It is not blank: it has a character that is not white space.
- It is valid Unicode, so it has no lone surrogate.
- It has at most 32 bytes in UTF-8: 32 ASCII characters, but fewer of others, as `é` takes 2 bytes and `💡` takes 4.
- It does not contain U+001F (Information Separator 1), which Matter reserves.

A name that breaks one of these rules is invalid params.
The hub keeps a valid name as it is given, without trimming or normalizing it.

## Errors

A failed request is answered with `error: { code, message, data }`.

| JSON-RPC `code` | When                                                                  |
| --------------- | --------------------------------------------------------------------- |
| `-32700`        | The message is not JSON.                                              |
| `-32600`        | The message is not a valid request or notification, or it is a batch. |
| `-32601`        | The method does not exist.                                            |
| `-32602`        | `VALIDATION_ERROR`, which includes params passed by position.         |
| `-32603`        | `INTERNAL_ERROR`.                                                     |
| `-32000`        | Any other error of the hub.                                           |

`-32700`, `-32600` and `-32601` are errors of the protocol itself.
Their `data` holds only what helps to correct the message (`issues` for `-32600`, `method` for `-32601`) and never a `code`.

`-32602`, `-32603` and `-32000` are errors of the hub, and their `data` has:

- `code`: the code of the error, which is what a client branches on.
- The data of the error, named after the entity it is about (`roomId`).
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

The event of a write goes to every subscribed connection, the one that made the write included, and is sent before the response to its request.

A connection that subscribes again gets a new snapshot, and goes on receiving each event once.

## Versioning

`SCHEMA_VERSION`, in the contract, is the version of this protocol.
A client declares it in `?v=` when it connects, and the hub serves only the version it speaks: any other, and no version at all, closes the connection with `4426`.

The version stays at 1 until the first release of the hub.
From then on, a release changes it if a client would have to change to keep working; an addition that a client can ignore, such as a new method, event or field, does not change it.

A client ignores an event whose name it does not know, and a field it does not know in a result, in the payload of an event or in the `data` of an error.
