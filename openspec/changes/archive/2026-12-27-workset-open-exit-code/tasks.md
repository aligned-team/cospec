# Tasks

## 1. Regression tests

- [x] 1.1 test(cli): pin how a workset open with no terminal ends
      (`test/contract/workset-open-endings.test.ts`, rows in
      `test/integration/feedback.test.ts`) and verify the rows that need the fix
      fail without it

## 2. Fix

- [x] 2.1 fix(cli): keep a workset tool's output and exit code with no terminal
      (`commands/workset.ts`, `feedback.ts`, `core/openspec.ts`,
      `openspec-child.ts`, `handover-preload.ts`, `openspec-entry.ts` and unit
      rows) and verify the new contract, integration and unit rows and the
      existing workset and handover rows pass

- [x] 2.2 fix(cli): listen for signals before the workset handover spawns
      (`commands/workset.ts` and a unit row) and verify
      `test/unit/json-envelope.test.ts` passes

- [x] 2.3 fix(cli): do not pass SIGINT on to the workset run
      (`commands/workset.ts`, a unit row, the signal rows of
      `workset-open-endings.test.ts`, `support/pty.ts`, and the stale
      `workset open x` row of `passthrough-text-failure-callers.test.ts`) and
      verify the unit row fails before the fix, every test file that mentions
      workset passes and the two Ctrl-C rows pass 30 times, 10 at a time

## 3. Docs

- [x] 3.1 docs(cli): say how workset open ends with no terminal
      (`apps/docs/reference/commands.md`, `concepts/stores.md`,
      `docs/architecture.md`, `docs/stores.md`, the `remedy-sources.ts` reason,
      `.agents/shared.md` then `mise run agents:sync`) and verify
      `mise run agents:check` and `mise run docs:build` pass. The archive commit
      follows this one
