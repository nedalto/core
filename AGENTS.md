# Nedalto

Local-first smart home hub that speaks only Matter and exposes a JSON-RPC 2.0 API over WebSocket.

## Packages

TypeScript monorepo with npm workspaces.
Packages import only `@nedalto/contract` subpaths (enforced by oxlint); `apps/hub` composes them.

- `packages/contract`: types, schemas and ports shared by all packages.
- `packages/config`: loads and validates the JSON configuration file and resolves environment variables.
- `packages/logger`: opens the log streams (application and Matter) and writes the application log.
- `packages/database`: SQLite persistence with `node:sqlite`.
- `packages/matter`: Matter controller on `@matter/main`: commissioning and talking to devices.
- `packages/server`: the client API: JSON-RPC over WebSocket, handlers, use cases and views; it also keeps `hub.db` up to date with the devices.
- `apps/hub`: the executable; composes the packages and owns the event bus and the lock of the storage.

## Verification

Node 26 LTS (26.13 or later) and npm 11 (11.20 or later).
Node runs the TypeScript sources directly in development and in the tests, and `tsc` only type-checks.
The rolldown bundle of `apps/hub` exists only to distribute it (`npm run --workspace=@nedalto/hub build`).

A change is done when these pass (CI runs the same):

```sh
npm run format:check
npm run lint
npm run --workspaces type
npm run --workspaces test
```

Before calling a change done, review its diff as a reviewer would: every changed line against this file and the rules loaded for it.

`npm run format` and `npm run lint:fix` fix what they can.

The end-to-end suite runs separately and needs IPv6, which Matter requires.
It runs against `dist/main.js`, so build first:

```sh
npm run --workspace=@nedalto/hub build
npm run --workspace=@nedalto/hub e2e
```

CI runs it in the `hub` job, against the command installed from the packed tarball.

## Documentation

- Why code is the way it is: a short comment next to it.
- An invariant: a test or a type.
  If it cannot be checked, do not state it.
- A cross-cutting decision with alternatives: an ADR in `docs/decisions/`, copied from `0000-template.md`, written in the pull request that makes the decision and saying exactly what its code does.
- What clients need beyond the contract types (encoding, errors, handshake, ordering, versioning): `docs/protocol.md`, updated in the pull request that changes it, together with the test that guarantees it.
- What operators configure (the configuration file, environment variables): `docs/configuration.md`.

## Design

- Simplest thing first.
  A mechanism, abstraction, layer, port or package must solve a problem that exists today, and of two solutions that cover the same cases, take the one with fewer moving parts.
- Do not generalize from a single case.
- Validate at the boundaries (client messages, configuration, devices); inside, trust the types.
- Prefer documenting a decision over defensive code for cases that cannot happen.
- Do not add a dependency without asking first.
  `apps/hub/package.json`, the manifest of the distributed hub, repeats with the same range each dependency that a package declares outside the workspace, and a test checks it.

## Conventions

- Everything in the repository is in English: code, comments, docs, commits and PRs.
- Markdown: one sentence per line, no hard wrapping.
- Name an interface after its role and its implementation after the technology behind it (`Database`, `SqliteDatabase`, `createSqliteDatabase`); no `Provider` or `Manager` suffixes.
- Do not name a declaration after an export of a module it is used alongside (`Server` from `node:http`); where two such names meet, alias the module's import (`Logger as SdkLogger`).
- A package's `exports` lists only the modules `apps/hub` imports; `packages/contract` alone exports every module except those under `internal/`.
- Collaborators passed as one object are destructured in the signature and have a `…Deps` type that lists the contract's ports first, in the order of `ServerDeps`.
- A named function is an arrow when all it does is return an expression and a `function` declaration otherwise, at any depth; inline functions and those written as object properties are arrows.
- In a module, each top-level declaration comes after the ones it uses (enforced by oxlint).
  Within that order, types and constants go first, and a function or class that the module does not export goes just above the first declaration that uses it, next to the others that declaration uses.
  A test file ends with its `describe` and `test` calls.
- A package's factory scopes the logger with `get`; its classes receive the logger they write to.
