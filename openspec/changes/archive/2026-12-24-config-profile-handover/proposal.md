# Proposal

## Why

`cospec config profile` hands the terminal to OpenSpec's profile picker. After a
change in a directory that holds `openspec/`, the picker asks "Apply changes to
this project now?" (default yes) and runs OpenSpec's own `update`. Where
OpenSpec's files sit beside cospec's, accepting it rewrites
`.claude/skills/openspec-*` and deletes `.claude/commands/opsx/` files (issue
#146). cospec's own `update` is the only command that should apply a profile.

## What Changes

- The interactive picker starts in an empty private temporary directory, so the
  wrapped binary finds no project: no question, no `update`, no drift warning.
  Where the temp dir is missing or unwritable, the directory is made in cospec's
  cache, so the picker still runs.
- The directory is removed afterwards, also on cancel, failure, SIGINT, SIGQUIT,
  SIGTERM and SIGHUP. The child's exit code still propagates.
- A relative `XDG_CONFIG_HOME`, `APPDATA`, `HOME` or `USERPROFILE` is made
  absolute against the invocation directory, so the same config file is written.
- Inside a project, cospec's one note says the profile is machine-global and
  `cospec update` applies it to this project. Elsewhere the note is unchanged.
- `config edit`, `config profile <preset>` and every other `config` form are
  unchanged.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-config-passthrough`: the handover requirement does not say the
  picker leaves the project alone, and the note requirement has no wording for a
  picker run inside a project.

## Impact

- `apps/cli/src/commands/config.ts`.
- `apps/cli/src/core/openspec-embedded.ts` and `core/preload-file.ts`: the cache
  paths are absolute. A relative `XDG_CACHE_HOME` with no leading `../`, refused
  before as `wrapped openspec is <unknown>`, now works.
- `apps/cli/test/contract/config-profile-handover.test.ts` (new),
  `test/contract/support/pty.ts`, `test/contract/support/remedy-sources.ts`,
  `test/unit/commands/config-args.test.ts`.
- `apps/docs/reference/configuration.md`,
  `apps/docs/concepts/how-it-relates-to-openspec.md`, `docs/architecture.md`,
  `.agents/shared.md` (then `mise run agents:sync`).
- No JSON key or exit code changes, except that a failing OpenSpec `update` can
  no longer turn a successful picker into exit 1.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
