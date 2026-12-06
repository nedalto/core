# 0006. Error model

Status: Accepted

## Context

Errors cross package boundaries inside the hub and reach clients as JSON-RPC errors.
A client needs to branch on what failed and act on it; a person needs to read it; the operator needs the cause.
JSON-RPC 2.0 defines its own codes for errors of the protocol and leaves `-32000` to `-32099` to the server.

## Decision

The contract defines six base classes, each with a stable `code`: `VALIDATION_ERROR`, `NOT_FOUND_ERROR`, `CONFLICT_ERROR`, `INTEGRATION_ERROR`, `UNREACHABLE_ERROR` and `INTERNAL_ERROR`.
A subclass exists when code catches it by class, or when it fixes the shape of `data`: of one case the client can act on (`EndpointNotFoundError` with `endpointId`), or of a family of such cases of one operation (`CommissioningFailedError` with `reason`).
A failure with no such case is the base class with its `cause`.
Cases that share a class are told apart with `data.reason` in kebab-case, which names what the hub knows rather than what it guesses (`passcode-rejected`, not `wrong-passcode`).
`data` keys are named after the entity, as in events (`nodeId`).

`INTEGRATION_ERROR` is for the systems the hub talks to, the Matter SDK and the devices.
The storage of the hub is not one of them: a failure of SQLite is reported as `INTERNAL_ERROR`, as a bug is.

On the wire, `VALIDATION_ERROR` is `-32602` and `INTERNAL_ERROR` is `-32603`, the codes JSON-RPC defines for them, and any other error of the hub is `-32000`.
Every error of the hub carries its code in `data.code`, which is what a client branches on.
`message` is for people, and the cause never leaves the hub.
An `INTERNAL_ERROR` always says `"Internal error"` and carries nothing but its code: a client could not act on the details, which stay in the log.
Failures of the handshake are close codes ([0005](0005-authentication-in-the-websocket-handshake.md)).

The operator reads the cause in the log of the hub.
The failure of a request is logged once, where it is translated into the response.
An unexpected one, an error that is not an `AppError` or an `InternalError`, goes at error; the base `IntegrationError`, which still has to be classified, at warn; and any other `INTEGRATION_ERROR`, or any error with a `cause` that is not a `VALIDATION_ERROR`, at info, with its direct cause.
Any other failure says all there is in its response and is not logged, such as a `VALIDATION_ERROR`, which the client fixes even when the SDK found it, a check of the hub itself, or a `NOT_FOUND_ERROR` that a device answered.
Where an error is produced, only what the client will never see is logged: an error that is swallowed, a second failure that would be lost, or work that does not come from a request.

What each code means for a client is in [the protocol](../protocol.md#errors).

## Alternatives

- **A JSON-RPC code per error, from the server range**: a number means nothing to a client without a table, and every new case would need a code allocated and kept stable.
- **`data.code` only on `-32000`, the one code that several errors share**: a client would branch on two fields, and on how the hub maps its errors to codes, which could then not change without breaking it.
- **A class per failure**: each costs a type, its tests and its documentation, and gives the client nothing that `data.reason` does not.
- **A failure of SQLite as `INTEGRATION_ERROR`**: a client could do nothing different with it, and the log would no longer write it at error, with the unexpected failures.

## Consequences

A new case is usually a new `reason` of an existing class, which is additive: a client branches on `data.code` first, and on `data.reason` only where it needs more.
