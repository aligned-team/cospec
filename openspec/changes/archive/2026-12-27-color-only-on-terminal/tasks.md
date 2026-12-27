# Tasks

## 1. Regression test

- [x] 1.1
      `test(cli): show that findings reports print colour codes into a file`:
      add `test/integration/findings-color.test.ts`, and verify its piped rows
      and its `>file` row fail on the unfixed code while the pty rows pass

## 2. Fix

- [x] 2.1 `fix(cli): colour findings reports only on a terminal`: add
      `core/color.ts`, pass the decision into `renderHuman`, use it in `view`,
      add `test/unit/core/color.test.ts`, update `report.test.ts` and the
      `NO_COLOR` row of `openspec-1-15-commands.test.ts`, and verify those files
      and `findings-color.test.ts` pass
- [x] 2.2 `test(cli): hold each command's colour decision on a terminal`: run
      every `findings-color.test.ts` row for `validate`, `apply`, `archive`,
      `sync-specs` and `view`, and verify that replacing any one command's
      `colorEnabled` call with `process.stderr`, `false` or a rule without
      `NO_COLOR` fails a row

## 3. Docs

- [x] 3.1 `docs(cli): state when cospec colours its output`: the `--no-color`
      row of `apps/docs/reference/commands.md`, the source tree in
      `docs/architecture.md` and a rule in `.agents/shared.md` with
      `mise run agents:sync`, and verify `mise run agents:check` passes and the
      row matches `core/color.ts`. The archive commit follows this one
