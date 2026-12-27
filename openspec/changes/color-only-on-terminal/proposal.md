# Proposal

## Why

`validate`, `apply`, `archive` and `sync-specs` write ANSI colour codes into a
redirected or piped findings report when `NO_COLOR` is unset. They share one
printer, which reads `--no-color` and `NO_COLOR` and never asks whether the
output is a terminal. `view` already asks, so the CLI has two copies of one rule
and one is incomplete.

## What Changes

- cospec colours its own output only when the stream it writes to is a terminal,
  `--no-color` is absent and `NO_COLOR` is unset or empty.
- One function under `core/` holds the rule. The findings report and `view` both
  use it.
- Colour on a terminal, plain text, `--json` documents and exit codes are
  unchanged.

## Capabilities

### New Capabilities

### Modified Capabilities

- `cli-option-contract`: the global flags gain the rule that says when cospec
  colours its output. No requirement stated one.

## Impact

- `apps/cli/src/core/color.ts` (new), `core/report.ts`, and
  `commands/validate.ts`, `apply.ts`, `archive.ts`, `sync-specs.ts` and
  `view.ts`.
- Tests: a new integration file and a new unit file, `report.test.ts`, and the
  `NO_COLOR` row of `openspec-1-15-commands.test.ts`.
- Docs: the `--no-color` row of `apps/docs/reference/commands.md`,
  `docs/architecture.md` and `.agents/shared.md`.
- A CI log or hook runner that pipes stdout now gets plain text.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
