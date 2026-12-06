---
paths:
  - "packages/matter/{src,test}/**/*.ts"
---

# Matter

- Every module that imports `@matter/*` imports `sdk-config.ts` first: the SDK reads its configuration when its modules are first evaluated.
- What `matter.ts` exports uses contract types and our ids, and nothing the gateways throw is an SDK error: they translate each into a contract error with the SDK's as `cause`.
  A failed `start()` reaches only the operator, so its error propagates as it is.
- Values are normalized in both directions in one place and at every level, by value rather than by their declared Matter type: an integer in the safe range is a `number` and any other `{ $integer }`, and bytes are `{ $bytes }`.
- Whether a value fits its field and reaches the device as given is checked when the request is built (`request.ts`), by type and against the SDK's own encoding; only what no field takes, such as NaN, a lone surrogate or a value nested more than 32 levels deep, is rejected in the normalization.
- A claim about SDK behavior is checked in its code under `node_modules/@matter/` and cited with that version: documentation, examples and other projects may describe another version or the legacy API.
- Tests run the controller and devices on the SDK's `NetworkSimulator` in an `Environment` of their own, with the SDK's `MockCrypto` and `MockStorageService`; nothing of the SDK is replaced by hand, and only production uses `Environment.default`.
