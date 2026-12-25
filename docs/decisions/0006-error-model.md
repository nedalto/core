# 0006. Error model

Status: Accepted

## Context

Errors cross package boundaries inside the hub and reach clients as JSON-RPC errors.
A client needs to branch on what failed and act on it; a person needs to read it; the operator needs the cause.
JSON-RPC 2.0 defines its own codes for errors of the protocol and leaves `-32000` to `-32099` to the server.

## Decision

The contract defines six base classes, each with a stable `code`: `VALIDATION_ERROR`, `NOT_FOUND_ERROR`, `CONFLICT_ERROR`, `INTEGRATION_ERROR`, `UNREACHABLE_ERROR` and `INTERNAL_ERROR`.
A subclass exists when code catches it by class, or when it fixes the shape of `data` of a case, or a family of cases of one operation, that the client can act on.
Cases that share a class are told apart with `data.reason`, which names what the hub knows rather than what it guesses (`passcode-rejected`, not `wrong-passcode`).

`INTEGRATION_ERROR` is for the systems the hub talks to, the Matter SDK and the devices.
A failure of SQLite is an `INTERNAL_ERROR`, as a bug is: a client could do nothing different with it.

On the wire, `VALIDATION_ERROR` is `-32602` and `INTERNAL_ERROR` is `-32603`, the codes JSON-RPC defines for them, and any other error of the hub is `-32000`.
A client branches on `data.code`, which every error of the hub carries; `message` is for people.
The cause never leaves the hub, and an `INTERNAL_ERROR` says nothing but its code.
What each code means for a client is in [the protocol](../protocol.md#errors).

The operator reads the cause in the log, where the failure of a request is written at most once, as it is translated into the response:

| Level   | Failure                                                                                                     |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| `error` | An unexpected one: an `InternalError`, or an error that is not an `AppError`.                               |
| `warn`  | The base `IntegrationError`, which still has to be classified.                                              |
| `info`  | Any other `INTEGRATION_ERROR`, or an error with a `cause` that is not a `VALIDATION_ERROR`, with its cause. |
| none    | Any other: the response says all there is.                                                                  |

Where an error is produced, only what the client will never see is logged: an error that is swallowed, a second failure that would be lost, or work that does not come from a request.

## Alternatives

- **A JSON-RPC code per error, from the server range**: a number means nothing to a client without a table, and every new case would need a code allocated and kept stable.
- **`data.code` only on `-32000`, the one code that several errors share**: a client would branch on two fields, and the hub could not change how it maps its errors to codes without breaking it.
- **A class per failure**: each costs a type, its tests and its documentation, and gives the client nothing that `data.reason` does not.

## Consequences

A new case is usually a new `reason` of an existing class, which is additive: a client branches on `data.code` first, and on `data.reason` only where it needs more.
