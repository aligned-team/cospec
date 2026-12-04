# Tasks

## 1. Implementation

- [x] 1.1 Add `apps/cli/src/core/broken-pipe.ts` (`isBrokenPipe`,
      `ignoreBrokenPipe`) with `test/unit/core/broken-pipe.test.ts` and verify
      the unit test passes via `mise run test`
- [x] 1.2 Call `ignoreBrokenPipe()` first in `apps/cli/src/index.ts` and import
      `isBrokenPipe` in `core/openspec.ts` in place of its private copy, and
      verify with `mise run typecheck` and the existing openspec wrapper unit
      tests

## 2. Regression tests

- [x] 2.1 Add `test/fixtures/early-close.ts` and
      `test/integration/stdout-epipe.test.ts` (`update`, `update --check`,
      `doctor`, `status` with a closed stderr reader, both streams closed) and
      verify the rows fail without the `index.ts` call and pass with it
- [x] 2.2 Add an early-close row to `test/integration/pack-standalone.test.ts`
      and verify it passes with empty stderr and the normal exit code

## 3. Docs

- [x] 3.1 Add the closed-reader paragraph to the exit codes section of
      `apps/docs/concepts/apply-and-archive.md` and verify with
      `mise run docs:build`
- [x] 3.2 Add the architecture paragraph and module-map line to
      `docs/architecture.md`, add the `.agents/shared.md` bullet, run
      `mise run agents:sync`, and verify with `mise run agents:check`

## 4. Verification evidence

- [x] 4.1 Run the verification ledger commands sequentially, record each result
      in `verification.md`, and confirm
      `mise run cospec -- validate stdout-epipe --strict` passes. The archive
      commit follows this one
