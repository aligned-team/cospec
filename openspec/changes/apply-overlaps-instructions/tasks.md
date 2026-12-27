# Tasks

## 1. Overlap the two runs

- [x] 1.1 Add the `whileDelegated` hook to `validateChange` and start
      `instructions apply` in it from `apply`; verify the existing apply,
      validate and wrapped-call test files pass with no expected output edited
- [x] 1.2 Add `test/integration/apply-overlap.test.ts` over the logged wrapped
      runs, with no timing assertion; verify the overlap rows fail on the code
      of `main`
- [x] 1.3 Measure compiled binaries of `main` and of this change and record the
      numbers in the proposal's Benchmarks

## 2. Say how it works

- [x] 2.1 Describe the overlap in `docs/architecture.md`; verify
      `mise run format:check` passes
