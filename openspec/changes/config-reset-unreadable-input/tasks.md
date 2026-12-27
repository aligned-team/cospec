# Tasks

## 1. Regression tests

- [x] 1.1 test(cli): cover prompts whose stdin cannot be read
      (`test/contract/unreadable-stdin.test.ts`) and verify the rows that need
      the fix fail without it

## 2. Fix

- [x] 2.1 fix(cli): end a prompt whose stdin cannot be read (`core/stdin.ts`,
      `core/openspec.ts`, `commands/config.ts`, `completion.ts`, `workset.ts`
      and unit rows) and verify the new contract and unit rows and the handover
      rows pass
- [x] 2.2 fix(cli): hand `workset open` over when it asks nothing, and throw a
      cancel failure that is not the input's own, and verify their contract rows
      fail without the change and pass with it
- [x] 2.3 fix(cli): keep the answer when the input fails after a write to the
      exited child broke, and verify its contract row fails without the change
      and passes with it

## 3. Docs

- [x] 3.1 docs(cli): say what a prompt does with an unreadable stdin
      (`apps/docs/reference/configuration.md`, `docs/architecture.md`,
      `.agents/shared.md` then `mise run agents:sync`) and verify
      `mise run agents:check` and `mise run docs:build` pass. The archive commit
      follows this one
