# Tasks

## 1. Plan and pin

- [x] 1.1 perf(validate): plan the overlapped spec sweep and pin it with a test
      (`test/integration/validate-sweep-overlap.test.ts`), and verify the rows
      for the overlap and for nothing left running fail on the unchanged code
      while the guard rows pass

## 2. Implement

- [x] 2.1 perf(validate): run the spec sweep in the changes' pool, with the
      `mapPool` failure row in `test/unit/commands/validate.test.ts`, and verify
      both test files pass, the output matches main's with `durationMs` masked,
      and compiled binaries from main and the branch are measured into the
      proposal's Benchmarks

## 3. Docs

- [x] 3.1 docs(validate): say `--concurrency` bounds the specs' run too, in
      `apps/docs/reference/validation-rules.md` and `commands.md`, verified by
      reading both rows. The archive commit follows this one
