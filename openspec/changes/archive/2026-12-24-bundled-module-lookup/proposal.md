# Proposal

## Why

A few module lookups are left for run time, so which module loads depends on the
working directory and on where the cache directory is. `fdir`, under the glob
stack, asks for `picomatch` while it runs, in cospec's own bundle and in the
embedded OpenSpec bundle. The embedded bundle also asks for `cross-spawn`, which
it does not carry, so `cospec config edit` and `cospec workset open` stop with
`Cannot find module 'cross-spawn'` on the standalone binary. A relative
`XDG_CACHE_HOME` gives Bun a path it reads as a package name, and wrapped calls
fail.

## What Changes

- Every module the compiled binary and the embedded OpenSpec bundle load is
  resolved when they are built. `fdir` is patched through `patchedDependencies`,
  and the bundle build turns OpenSpec's own `require` calls into ones the
  bundler follows.
- cospec names every file it hands its Bun runtime by an absolute path, so a
  relative cache or temporary directory works.
- `cospec config edit` and `cospec workset open` start on the standalone binary.
- The embedded bundle takes `cross-spawn` 7.1.2, the current 7.x release,
  through an exact root `overrides` entry.
- A test fails when either bundle holds a lookup left for run time, and
  `mise run vendor:openspec` fails on one in the OpenSpec bundle.
- The resolution order does not change: a project's own `@fission-ai/openspec`
  still wins over the embedded copy.

## Capabilities

### New Capabilities

### Modified Capabilities

- `embedded-openspec`: adds that every bundled module is resolved at build time,
  and that the files handed to Bun are named by absolute path.

## Impact

- `patches/fdir@6.5.0.patch`, `package.json`, `bun.lock`. `.gitattributes` keeps
  the patch's line endings.
- `apps/cli/THIRD-PARTY-LICENSES.md` names `cross-spawn` 7.1.2.
- `scripts/mise-tasks/vendor/openspec-bundle.ts`, its new `openspec-build.ts`
  and `module-lookups.ts`, and the regenerated
  `apps/cli/src/vendor/openspec.bundle.js.tpl`.
- `acorn` as a root devDependency, for the scan. Nothing ships it.
- `.github/workflows/ci.yml`: two path filters also list `patches/`.
- `apps/cli/src/core/openspec-embedded.ts`, `apps/cli/src/core/preload-file.ts`.
- Tests: a shared compiled-binary helper, a compiled-binary integration test, a
  unit test over both bundles.
- `docs/architecture.md` and `.agents/shared.md` (with its synced `CLAUDE.md`
  and `AGENTS.md`). No docs-site page describes module lookup.
- No command, flag or JSON key is added, removed or changed.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [x] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
