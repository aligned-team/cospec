# Proposal

## Why

With no terminal on stdin, `cospec workset open <name>` hides what the tool
printed and loses its exit code. A tool that exits 3 leaves only
`cospec: the wrapped OpenSpec call ... exited 3 (expected 0, 1)` and exit 1,
where the pinned OpenSpec 1.17.0 under Node prints the tool's output and
exits 3. The same call also gives the tool an ended stdin, respells the tool's
own text, and waits for the tool's background children.

## What Changes

- With no terminal, `workset open` runs the binary on cospec's own stdio. The
  tool's bytes, streams, stdin and exit code (128+n for a signal) are the
  binary's. OpenSpec's own lines are still spelled through cospec, and its
  refusals keep their words and exit 1.
- A run that says nothing exits non-zero and says so on stderr.
- While the tool runs, SIGINT and SIGTERM leave cospec waiting for it, on a
  terminal and without one. cospec passes SIGTERM on to the run, not SIGINT: a
  terminal's Ctrl-C already reaches it.
- Before a tool starts, Ctrl-C or a SIGTERM ends cospec by that signal, as it
  ends the binary. A SIGINT sent to cospec's process alone is not passed on. An
  npm install's launcher still ends at once on a signal.
- `cospec feedback` exits 1 when `gh issue create` is killed by a signal, where
  it exits 0 today.
- The tool keeps the user's colour variables, as on a terminal.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-read-passthroughs`: how `workset open` runs and ends with no
  terminal, and what a signal does while the tool runs.

## Impact

- `apps/cli/src/commands/workset.ts`, `commands/feedback.ts`,
  `core/openspec.ts`, `core/openspec-child.ts`, `core/handover-preload.ts`,
  `src/openspec-entry.ts`.
- Tests: `test/contract/workset-open-endings.test.ts` (new), rows in
  `test/integration/feedback.test.ts` and `test/unit/`.
- Docs: `apps/docs/reference/commands.md`, `apps/docs/concepts/stores.md`,
  `docs/architecture.md`, `docs/stores.md`, `.agents/shared.md`.
- No command, flag or `--json` key changes. `cospec-feedback` already says "or 1
  when gh reports none".

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
