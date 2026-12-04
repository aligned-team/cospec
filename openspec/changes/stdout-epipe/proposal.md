# Proposal

## Why

When the reader of cospec's stdout or stderr closes early
(`cospec update --check | head -2`, a pager that quits, a closed pipe), the next
write fails with EPIPE. Nothing in `apps/cli/src/index.ts` listens for the
`error` event on `process.stdout`/`process.stderr`, so the failure is an
uncaught error: Bun prints a stack trace and the process exits 1 whatever the
command's outcome was. Every command writes through `process.stdout.write`, so
`update`, `update --check`, `doctor` and the rest are all exposed (issue #95).

The exit status therefore stops reflecting whether the command succeeded: a
successful `cospec update | head` fails, and a trace lands on the terminal. The
existing EPIPE handling covers other streams only (`core/handover-preload.ts` is
the wrapped child's side and `core/openspec.ts` guards the stdin pump), not
cospec's own output.

## What Changes

- New `apps/cli/src/core/broken-pipe.ts` exports `isBrokenPipe` and
  `ignoreBrokenPipe()`, which puts an `error` listener on stdout and stderr that
  swallows only `code === 'EPIPE'` and rethrows every other error.
- `apps/cli/src/index.ts` calls `ignoreBrokenPipe()` first, at boot.
- `apps/cli/src/core/openspec.ts` imports `isBrokenPipe` instead of keeping a
  private copy.
- The command runs to completion with its later output discarded, so the exit
  code is the one it would have returned with an open reader: no trace, no 141,
  and no `process.exit` in the listener (the pending code is unknown when EPIPE
  fires, and `update` must finish its writes).
- Docs: the exit-codes section of `apps/docs/concepts/apply-and-archive.md`
  states that a closed reader never changes the exit code;
  `docs/architecture.md` and `.agents/shared.md` record the convention.

## Capabilities

### New Capabilities

### Modified Capabilities

No spec was wrong; only the implementation was. There is no spec delta.

## Impact

- `apps/cli/src/core/broken-pipe.ts` (new), `apps/cli/src/index.ts`,
  `apps/cli/src/core/openspec.ts`.
- Tests: `test/unit/core/broken-pipe.test.ts`, `test/fixtures/early-close.ts`,
  `test/integration/stdout-epipe.test.ts`, one row in
  `test/integration/pack-standalone.test.ts`.
- Docs: `apps/docs/concepts/apply-and-archive.md`, `docs/architecture.md`,
  `.agents/shared.md` (then `mise run agents:sync`).
- `index.ts` is the boot path, so every test suite runs whole. No command table,
  parity, alias, remedy or JSON key changes. The npm launcher needs no change
  because it forwards the child's status.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
