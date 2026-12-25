# Tasks

## 1. Read the version

- [x] 1.1 Read the version from the resolved package's manifest and assert it
      through `assertOpenspecVersion()`, and verify the unit rows in
      `test/unit/core/openspec.test.ts` pass
- [x] 1.2 Call the assertion from `config` and `workset` before a handover, and
      verify `test/contract/config-profile-handover.test.ts` and
      `test/contract/handover-prevalidation.test.ts` pass
- [x] 1.3 Drop the version answer from the four unit stubs of `Bun.spawn`, so a
      stray version spawn is recorded as a call, and verify those files pass
- [x] 1.4 Say how the version is read in `docs/architecture.md`, verified by
      reading the bullet
- [x] 1.5 Measure before and after and record both in the proposal's Benchmarks
