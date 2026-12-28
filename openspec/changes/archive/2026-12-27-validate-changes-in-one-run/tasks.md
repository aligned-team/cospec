# Tasks

## 1. Plan and pin

- [x] 1.1 perf(validate): plan one OpenSpec run for all changes and pin it with
      tests (`test/integration/validate-sweep-overlap.test.ts`,
      `test/contract/validate-changes-one-run.test.ts` and its `FS_READERS`
      row), and verify the rows for the one run fail on the unchanged code while
      the guard rows pass

## 2. Implement

- [x] 2.1 perf(validate): validate all changes in one OpenSpec run, removing
      `mapPool` and its unit rows, and verify the three test files pass, the
      output matches main's with `durationMs` masked, and compiled binaries from
      main and the branch are measured into the proposal's Benchmarks

## 3. Docs

- [x] 3.1 docs(validate): say how a bulk run asks OpenSpec and what
      `--concurrency` bounds, in `apps/docs/reference/validation-rules.md`,
      `commands.md` and `docs/validation.md`, verified by reading each and by
      `test/unit/docs`. The archive commit follows this one
