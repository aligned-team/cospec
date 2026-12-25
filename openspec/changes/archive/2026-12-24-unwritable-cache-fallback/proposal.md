# Proposal

## Why

The standalone binary extracts its embedded OpenSpec into
`${XDG_CACHE_HOME:-~/.cache}/cospec/`. When that directory cannot be created or
written, every command that calls the wrapped binary fails with a bare errno
such as `cospec: EACCES: permission denied, mkdir '<dir>/cospec'`, with no
advice (#143). Read-only homes are normal in CI and build sandboxes.

## What Changes

- When the file system refuses the cache for any reason, the bundle, the
  preloads and the empty bunfig go to a private directory that the process
  creates under the temporary directory and removes when it exits. Commands then
  answer as with a good cache.
- A read-only cache that already holds a good copy is used as it is, with no
  write and no fallback.
- The private directory has mode 0700 and a fresh name for every process, and is
  removed at exit. A file's bytes are checked before it is used.
- When the temporary directory fails too, the command prints one message naming
  both paths, both reasons and the remedy (set `XDG_CACHE_HOME`), with the same
  exit code and `--json` keys as before. `validate --all` reports it as its own
  failure instead of blaming a change.

## Capabilities

### New Capabilities

### Modified Capabilities

- `embedded-openspec`: where the wrapped runtime's files are written, what a run
  does when the cache is unusable, and how an extracted bundle is checked.

## Impact

- `apps/cli/src/core/extraction-root.ts` (new), `core/openspec-embedded.ts`,
  `core/preload-file.ts`, `core/openspec.ts`, `core/scratch-root.ts`,
  `core/passthrough-command.ts`, `commands/config.ts` (the import of
  `cacheRoot`), `commands/validate.ts`.
- Tests: `test/integration/unwritable-cache.test.ts` (new, compiled binary),
  `test/unit/core/extraction-root.test.ts` (new), and rows in the existing
  embedded, validate and inventory tests.
- Docs: `apps/docs/reference/configuration.md`,
  `apps/docs/concepts/how-it-relates-to-openspec.md`, `docs/architecture.md`,
  `.agents/shared.md`.
- No command, flag or `--json` key changes.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
