# 0011. Running and distributing the hub

Status: Accepted

## Context

The hub is a TypeScript monorepo whose packages are private and exist only to be composed by `apps/hub`.
Node 26 runs TypeScript sources directly.
Node 26.15 [refuses to run a TypeScript file under `node_modules`](https://nodejs.org/docs/latest-v26.x/api/typescript.html#type-stripping-in-dependencies), where npm installs a package, so what is installed has to be JavaScript.
An installation needs a command that a service unit can name, and the packages that the command imports.

## Decision

In development and in the tests, Node runs the sources, and `tsc` only type-checks.

To distribute it, `apps/hub` is an npm package:

- rolldown builds it into `apps/hub/dist` (`apps/hub/rolldown.config.ts`), with the workspace packages compiled in and the imports of Node and of the dependencies left as they are.
- `apps/hub/package.json` is the manifest of the package: it declares the `nedalto-hub` command, ships `dist`, has the workspace packages among its `devDependencies`, and as its `dependencies` repeats those that the workspace packages declare outside the workspace, with the same ranges, which `apps/hub/test/package.test.ts` checks.
  It stays `private`, which stops only `npm publish`.
- `packages/matter/src/sdk-config.ts` is a chunk of its own, which `main.js` imports before any module of the SDK, and the build fails unless the chunk holds that module alone.
- `npm pack` makes the package and `npm install --global` installs it; CI installs it outside the repository and runs the end-to-end suite against the installed command.

## Alternatives

- **A manifest generated at build time from those of the workspace packages**: each dependency is written once, but the manifest that is distributed exists only in `dist`, out of review and of the tools of npm, and the build copies its fields one by one.
- **Declaring each dependency once, with `*` in the workspace packages**, as a dependency or as a peer dependency: npm 11.21.3 gives a package that it resolves before the hub the latest version, and the hub a copy of its own, so the version that the tests of a package run against would depend on the paths of the workspaces.
- **Publishing each package to npm**: six packages to version and release besides the hub, for APIs that are internal.
- **Compiling with `tsc` and shipping the output**: the workspace packages would still have to be resolvable at run time, which means publishing them or shipping a `node_modules` tree.
- **Bundling the dependencies too**: one file, but updates and audits of the dependencies would no longer go through npm, and the package would have to carry the license notices of what it bundles.
- **Shipping source maps**: Node applies them only when told to, as with `--enable-source-maps`, and the map of a release can be built again from its tag.

## Consequences

`sdk-config` is a chunk of its own because the imports of a module are evaluated before its body: inside `main.js`, its assignments would run after the SDK has loaded, when @matter/nodejs 0.18.1 rejects them, and the hub would fail as it loads.
The manifest does not declare `@matter/nodejs`, which `sdk-config` imports: `@matter/main` 0.18.1 installs it as an exact optional dependency and imports it on Node.
`apps/hub/LICENSE` is a copy of the one at the root, because npm 11.21.3 does not pack a symbolic link, and `apps/hub/test/package.test.ts` checks that it is a file with the same text.
An installation resolves the dependencies within their ranges when it runs, not from the lockfile: CI tests what an installation gets that day, and a release of a dependency can fail it without a change in the repository.
A dependency that the manifest lacks shows in CI, where the installed command runs outside the `node_modules` of the workspace.
From one commit and lockfile the build gives the same files (rolldown 1.5.0, on Linux), so to read a stack trace from the log of a release, its tag is built again with `npm run --workspace=@nedalto/hub build -- --sourcemap`: the positions in that `main.js` are those of the release, and the map translates them.

Revisit if an installation needs exactly the versions of the dependencies that CI tested.
