---
paths:
  - "packages/server/{src,test}/**/*.ts"
---

# Server

- `hub.subscribe` composes the snapshot, sends it and adds the subscriber with no `await` in between, so no event lands between the snapshot and the first notification.
- That is why it bypasses the dispatcher, which sends after awaiting; it therefore maps its own errors with `toJsonRpcError`, since no request may crash the process or close the connection.
- `NodeUseCase` composes and emits `node:added` with no `await` after the write, so that no event about the node reaches a client before it.
- `node:added`, `endpoint:added`, `endpoint:shape-changed`, `endpoint.list` and `endpoint.get` compose the state of an endpoint in one place, `EndpointView`, so a client sees one shape.
- Every use case that emits has a test in which the write fails and no event is emitted.
- `DeviceSync` turns a notice of the controller into a client event only about a node or an endpoint that `hub.db` holds, and stores what changes before it emits, with no `await` in between; like a use case, it has a test in which the write fails and nothing is emitted.
- A failed request is logged at most once, where it is translated into the response (by `logRequestFailure`, or by the transport when the response cannot be encoded), at the level ADR 0006 gives it, and never with its `params`; where an error is produced, log only what the client will never see (an error that is swallowed, a second failure that would be lost, or work that does not come from a request).
