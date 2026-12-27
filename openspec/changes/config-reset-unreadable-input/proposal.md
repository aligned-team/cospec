# Proposal

## Why

`cospec config reset --all < /` prints
`EISDIR: illegal operation on a directory, fstat` and then never ends, leaving
cospec and its OpenSpec child running. A write-only file, the write end of a
pipe and a reset socket hang it the same way, and three other prompts on
cospec's stdin hang or dump a Bun trace on some such inputs. The pinned OpenSpec
1.17.0 under Node ends on every one of them.

## What Changes

- A prompt whose stdin cannot be read ends at once. Nothing is reset or removed,
  no process is left, and stderr names the failure in one line.
- `config reset --all` and `config profile` then exit as the binary does under
  Node: `130` for a directory, `1` otherwise. Where the binary dumps a crash,
  cospec prints only its line, with nothing on stdout.
- An answer the confirm took before the input failed stands.
- `completion uninstall` exits `1` and removes nothing. A `workset open` that
  would ask for a tool runs piped, as it does with no terminal. With a tool
  given or saved it hands over as before.
- A readable, ended or closed stdin behaves as today.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-config-passthrough`: what a config prompt does when its stdin cannot
  be read.
- `cospec-shell-completion`: uninstall removes nothing when the terminal cannot
  be read.
- `openspec-read-passthroughs`: `workset open` starts no tool picker on an
  unreadable stdin.

## Impact

- `apps/cli/src/core/stdin.ts` (new), `core/openspec.ts`, `commands/config.ts`,
  `commands/completion.ts`, `commands/workset.ts`.
- Tests: `test/contract/unreadable-stdin.test.ts` and
  `test/unit/core/stdin.test.ts` (new), rows in
  `test/unit/json-envelope.test.ts`.
- Docs: `apps/docs/reference/configuration.md`, `docs/architecture.md`,
  `.agents/shared.md`.
- No command, flag or `--json` key changes.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
