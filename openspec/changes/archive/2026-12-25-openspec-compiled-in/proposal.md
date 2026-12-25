# Proposal

## Why

The compiled cospec carries OpenSpec as a file: it writes that file to its cache
and turns itself into a plain Bun (`BUN_BE_BUN=1`) to run it. Every program
OpenSpec starts inherits that variable, so `cospec version` run by the editor of
`config edit`, by a git hook of `store setup --init-git` or by a `workset open`
tool answers `error: Script not found "version"`. A wrapped command also writes
to the cache when it needs no file from it, and fails when nothing can be
written.

## What Changes

- OpenSpec's code is compiled into the cospec executable. cospec starts itself
  with a hidden first argument, and that process runs OpenSpec's CLI. Nothing of
  OpenSpec's code is written to disk and no plain Bun is started.
- The hidden entry answers only the cospec process that started it. Typed by a
  person it is an unknown command, and a `cospec` that OpenSpec's programs start
  is a normal cospec.
- Only the built-in `schemas/` files are written to the cache, and only when
  OpenSpec asks for them. `config`, `workset`, `store`, `context` and the other
  commands that need no schema path write nothing there, and work when neither
  the cache nor the temporary directory can be written.
- The preload files, the empty bunfig and tsconfig files of the cache and the
  run-time flags of a compiled wrapped call are removed. The four
  `--no-compile-autoload-*` flags cover both entries. Source runs keep their
  flags.
- Every compile site adds `--splitting`.
- Windows gets a smoke of a compiled binary that starts OpenSpec.
- What OpenSpec sees and prints is unchanged. Folders of earlier versions in the
  cache are left alone.

## Capabilities

### New Capabilities

### Modified Capabilities

- `embedded-openspec`: OpenSpec is code of the executable, run by a second
  entry; only the built-in schema files are written.
- `openspec-config-passthrough`: a config handover starts that entry, and a
  cospec started by the editor is a normal cospec.

## Impact

- `apps/cli/src`: `index.ts`, `main.ts`, `openspec-entry.ts`,
  `core/openspec-child.ts`, `core/openspec.ts`, `core/openspec-embedded.ts`,
  `core/extraction-root.ts`, `core/readdir-preload.ts`,
  `core/handover-preload.ts`, `commands/config.ts`, `commands/workset.ts`, the
  vendored bundle. `core/preload-file.ts` and `core/bun-isolation.ts` go.
- `scripts/mise-tasks/vendor/`, `scripts/smoke-windows.ps1`,
  `.github/workflows/ci.yml` and `release.yml`, `apps/cli/mise.toml`.
- Tests of the extraction, the preloads, the compile flags and the wrapped argv.
- Docs: `apps/docs` (configuration, installation, how it relates to OpenSpec),
  both READMEs, `docs/architecture.md`, `docs/release.md`, `.agents/shared.md`.
- No command or flag change. One message changes: it names the built-in schema
  files.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [x] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [x] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
