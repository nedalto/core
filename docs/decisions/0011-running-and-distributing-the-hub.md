# 0011. Running and distributing the hub

Status: Accepted

## Context

The hub is a TypeScript monorepo whose packages are private and exist only to be composed by `apps/hub`.
Node 26 runs TypeScript sources directly, but [not under `node_modules`](https://nodejs.org/docs/latest-v26.x/api/typescript.html#type-stripping-in-dependencies), where npm installs a package, so what is installed has to be JavaScript.
An installation needs a command that a service unit can name, and the packages that the command imports.

## Decision

In development and in the tests, Node runs the sources, and `tsc` only type-checks.

To distribute it, `apps/hub` is an npm package:

- rolldown builds it into `apps/hub/dist` (`apps/hub/rolldown.config.ts`), with the workspace packages compiled in and the dependencies left as imports.
- `apps/hub/package.json` is its manifest: it declares the `nedalto-hub` command, ships `dist`, and repeats the dependencies that the workspace packages declare outside the workspace, with the same ranges, which a test checks.
  It stays `private`, which stops only `npm publish`.
- `packages/matter/src/sdk-config.ts` is a chunk of its own, because it has to run before the SDK loads, and the build fails otherwise.
- `npm pack` makes the package and `npm install --global` installs it; CI installs it outside the repository and runs the end-to-end suite against the installed command.

## Alternatives

- **Writing each range once**: a manifest generated at build time would be out of review and of the tools of npm, and with `*` in the workspace packages npm 11.21.3 can give them another version than the hub's.
- **Publishing the workspace packages, or compiling them with `tsc`**: either way they have to be resolvable at run time, which means six more packages to version and release, for APIs that are internal, or shipping a `node_modules` tree.
- **Bundling the dependencies too**: one file, but updates and audits of the dependencies would no longer go through npm, and the package would have to carry the license notices of what it bundles.

## Consequences

An installation resolves the dependencies within their ranges when it runs, not from the lockfile: CI tests what an installation gets that day, and a release of a dependency can fail it without a change in the repository.
The package ships no source map: from one commit and lockfile the build gives the same files, so a stack trace is read by building the tag of its release again with `npm run --workspace=@nedalto/hub build -- --sourcemap`.

Revisit if an installation needs exactly the versions of the dependencies that CI tested.
