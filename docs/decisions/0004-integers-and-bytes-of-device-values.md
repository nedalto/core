# 0004. Integers and bytes of device values

Status: Accepted

## Context

Matter attributes, command fields and command responses carry integers of up to 64 bits and octet strings.
JSON, which carries them to clients, is interoperable only for integers within ±(2^53 − 1) (RFC 8259 §6, RFC 7493 §2.2): a client that reads values without a schema rounds a larger one without notice.
In Matter, what goes beyond 2^53 are identifiers, and a rounded identifier names something else: the ACL subject `0xFFFFFFFD00010001` arrives as `0xFFFFFFFD00010000`.

The SDK (@matter/types and @matter/protocol 0.18.1) leaves work to do in both directions:

- It delivers a 64-bit field as a `number` or a `bigint` by the width the device encoded it with, not by its value: a uint64 of 5 arrives as `5` or as `5n`.
- It does not check the reports it receives, so a device can report NaN or an infinity.
- Its checks of what it sends let through values that do not reach the device as given: a number with decimals in an integer field is truncated ([matter-js/matter.js#5036](https://github.com/matter-js/matter.js/issues/5036)), a field that a struct does not have is left out, and a bitmap drops what is not one of its flags and lets a number too large for a field spill into the next ones.

## Decision

A value is plain JSON, inside the hub as on the wire:

- An integer within ±(2^53 − 1) is a `number`, and any other is `{ "$integer": "<canonical decimal>" }`.
- Bytes are `{ "$bytes": "<lowercase hex>" }`.
- Keys that start with `$` are reserved for these tags.

The same form holds for everything that crosses the wire: `NodeInfo.matterId` and the `data` of errors are `WireValue` too.

`packages/matter/src/normalize.ts` converts in both directions, at every level, by the value and never by the type of its field.
NaN and the infinities from a device become `null`, the closest meaning.
Towards the device, it rejects with a `ValidationError` only what no field takes: a tag that is not canonical, another key that starts with `$`, NaN and the infinities, text that is not well-formed Unicode, and a value nested more than 32 levels deep, as none of Matter 1.6.1 nests more than 6 and a deep enough one would overflow the stack of the hub.

Whether a value fits its field is checked when the request is built, in `packages/matter/src/request.ts`: the SDK checks the type and the range, and what it lets through is a `ValidationError` too.

- An integer field takes no decimals and no untagged number outside the safe range, which JSON has already rounded.
- Any other value must reach the device as given: `request.ts` encodes it with the schema of the SDK, decodes it back and compares the two.

What a client sends and receives is in [the protocol](../protocol.md#values).

## Alternatives

- **Pass on the type the SDK returns**: `5` and `5n` would both reach the hub for the same attribute, and `JSON.stringify` throws on a `bigint`.
- **Normalize by the Matter type of the field**: it requires walking the data model, which changes between SDK versions, and a client would need the model too to know which form to expect.
- **`bigint` inside the hub, converted when writing JSON**: nothing compares these integers but by equality, which two canonical decimals keep, and every place that serializes values would need a converter.
- **The encodings others use**: a bare string, as Protobuf writes 64-bit integers, cannot be told from a text field without the model; MongoDB's `$numberLong` is signed, so a node id of 2^63 or more would need another type; and Base64 is less readable than hex for what Matter puts in octet strings, such as MAC and IP addresses, which are short.
- **Exact JSON numbers with `JSON.rawJSON` and a reviver that reads `context.source`**: a client that does nothing special still rounds without notice, and a reviver that decides by the text reads a large number with decimals as an integer.
- **Another form for NaN and the infinities**: an `InternalError` would hide the whole endpoint from `describe`, and a tag would carry values that cannot go back to a device.
- **Checking the shape of a value against the model or the TLV schemas**: it repeats the rules by which the SDK encodes, so a difference with the encoder would reject a valid value or let one change, and it finds only the causes it foresees.

## Consequences

Values have a single form on the bus, in the log, on the wire and in whatever is stored, and two values compare by their structure.
Clients handle the two tags, and arithmetic with a tagged integer needs `BigInt(value.$integer)`.
A client can still receive an untagged number outside the safe range, and it is a double.

The checks in `request.ts` go as the SDK closes its gaps: that of decimals when the SDK checks that an integer is one, and the comparison when it rejects what it would not send as given.
The check of the safe range stays.
