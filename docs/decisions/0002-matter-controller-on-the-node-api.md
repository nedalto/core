# 0002. Matter controller on the node API

Status: Accepted

## Context

The hub is a Matter controller: it commissions devices, finds them again on the network and follows their state.
matter.js, the JavaScript Matter SDK, offers two ways to build one: the node API of `@matter/main`, where a node is a `ServerNode` composed of behaviors, and the legacy `CommissioningController` API.
The SDK is not yet at 1.0, and minor versions change its API.

## Decision

The controller is a `ServerNode` with `ControllerBehavior`, with commissioning disabled so that the hub never advertises itself as a commissionable device (`packages/matter/src/controller.ts`).
It controls a single fabric, so the node id alone tells a peer.

The SDK stays inside `packages/matter`:

- What the package exports uses contract types, and its gateways translate SDK errors into contract errors.
- `sdk-config.ts` keeps the SDK from reading `MATTER_*` variables, command-line flags or a config file, and from handling signals.
- oxlint rejects `@matter/*` imports anywhere else but in the end-to-end suite of `apps/hub`, which simulates devices with the SDK.

`@matter/main` is pinned to an exact version, and every comment about SDK behavior cites the version it was checked against, so an update of the SDK rechecks them all (the `dependency-update` skill).

## Alternatives

- **The legacy `CommissioningController`**: matter.js labels it legacy, so building on it would mean migrating later.
- **A Matter controller in a separate process**, such as a Matter server spoken to over WebSocket: a second process to supervise and a second protocol to translate, where in process the hub reads node state and errors directly.

## Consequences

The hub commissions devices without a valid certificate: @matter/main 0.18.1 accepts what device attestation finds against a device, with a warning in the Matter log, unless the controller says otherwise, a default that the SDK means to drop in its next breaking version.
Deciding what to do with such a device is left for later.
