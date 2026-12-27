# Tasks

## 1. perf(cli): read the global config path without starting OpenSpec

- [x] 1.1 Add `test/integration/global-config-spawns.test.ts` and verify its
      no-`config path` rows fail and its refusal and relative-path rows pass on
      the unfixed code
- [x] 1.2 Add `core/global-config.ts`, use it from `completion-tip.ts` and
      `root.ts`, correct the comments that name the spawn, and verify the file
      of 1.1 passes
- [x] 1.3 Add `test/contract/global-config-path.test.ts` against the pinned
      binary and verify it passes
- [x] 1.4 Move the `globalConfigDir` rows to
      `test/unit/core/global-config.test.ts`, add the `globalConfigPath` rows,
      extend `support-machine-isolation.test.ts`, and verify those files and the
      existing reader test files pass

## 2. docs: say how cospec finds the global config file

- [x] 2.1 Correct "Workflow profiles and delivery" and the module map in
      `docs/architecture.md`, and verify no text there still says the path comes
      from a process
- [x] 2.2 Re-run the benchmark on the final code, record the numbers in the
      proposal's Benchmarks, fill the verification ledger, and verify
      `cospec validate native-global-config-path --strict` passes. The archive
      commit follows this one
