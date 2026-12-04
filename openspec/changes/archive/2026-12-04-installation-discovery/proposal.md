# Proposal

## Why

`cospec update` and `cospec update --check` act on the exact working directory
and refuse with `no openspec/ directory at <cwd>` from a subdirectory or from a
git worktree that has no `openspec/` of its own, while `cospec doctor` walks up
to the nearest qualifying root and never says which root it picked (GitHub #84).
The two commands therefore disagree about what "this project" is, and neither
can list the other installations a nested checkout could mean.

The walk lives in `findQualifyingRoot`, which returns only the first match, so
no command can collect the other qualifying roots, name them, or let the user
choose. Settings are read from the machine-global config through
`readGlobalProfile`, but neither command states where the settings came from
when nothing is set, names the config file, or carries the source in `--json`.

## What Changes

- `core/root.ts` gains `findInstallations(cwd)`, which walks the same canonical
  chain with the same qualifying predicate as `findQualifyingRoot` and collects
  every match, nearest first. The first entry always equals
  `findQualifyingRoot`'s result.
- A nested worktree's parent repo counts as a parent installation and is marked
  `otherCheckout`, labelled "another git checkout" in every listing.
- A new `core/installation.ts` chooses among candidates for `update`,
  `update --check`, `update --dry-run` and `doctor`: one candidate is acted on;
  two or more on an interactive TTY get a numbered prompt, nearest first;
  otherwise the nearest is acted on and the others are listed on stderr with a
  `cospec update <path>` or `cospec doctor --cwd <path>` hint.
- An explicit `update [path]` and `doctor --store` are pinned exactly as today,
  with no walk up.
- Human output gains `Installation:` and `Settings:` lines; `--json` gains one
  appended key, `installation`. No existing key or value changes.
- The machine-global config is a settings source, never a selectable
  installation. Settings go through a new `readGlobalSettings` in
  `core/global-profile.ts`.
- `mise.toml` `generate` and `generate:check` pin `.` so runs from worktrees
  never prompt.
- No new flags.

## Capabilities

### Modified Capabilities

- `store-awareness`: update and doctor discover, choose and name the
  installation they act on.
- `workflow-profiles`: update and doctor name their settings source.
- `upstream-command-spellings`: an explicit update path is used as given and
  never walked up from.

## Impact

- `apps/cli/src/core/root.ts`, `core/global-profile.ts`, new
  `core/installation.ts`, `harness/scan-walk.ts` (one export),
  `commands/update.ts`, `commands/doctor.ts`, `core/command-table.ts` (help
  text), `mise.toml`.
- New unit and integration tests, including pty rows.
- Docs: `apps/docs/reference/commands.md`, `reference/configuration.md`,
  `docs/stores.md`, `.agents/shared.md` (then `agents:sync`).

Non-goals: `--path`/`--scope` flags, a project-level `delivery`/`workflows`
declaration, the global scope as an actionable target, and any change to other
commands' root selection.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
