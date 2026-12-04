---
paths:
  - "packages/server/{src,test}/**/*.ts"
---

# Server

- `hub.subscribe` composes the snapshot, sends it and adds the subscriber with no `await` in between, so no event lands between the snapshot and the first notification.
- That is why it bypasses the dispatcher, which sends after awaiting; it therefore maps its own errors with `toJsonRpcError`, since no request may crash the process or close the connection.
- Every use case that emits has a test in which the write fails and no event is emitted.
- A failed request is logged once, where it is translated into the response (by `logRequestFailure`, or by the transport when the response cannot be encoded), and never with its `params`; where an error is produced, log only what the client will never see (an error that is swallowed, a second failure that would be lost, or work that does not come from a request).
