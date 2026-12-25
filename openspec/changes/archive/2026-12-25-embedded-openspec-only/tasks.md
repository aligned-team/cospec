# Tasks

## 1. Regression tests

- [x] 1.1 test(cli): show that a project's own OpenSpec is run
      (`test/integration/embedded-openspec-only.test.ts` with its `FS_READERS`
      row, the `pack` and `compiled-module-lookup` rows) and verify they fail on
      the unfixed tree while the control passes
- [x] 1.2 test(cli): give the tests their own OpenSpec resolver and one cache
      (`test/fixtures/openspec-package.ts`, `samePackage`, the preload's
      `XDG_CACHE_HOME`, the spawn guard) and verify the files that use them pass
      before the fix

## 2. Fix

- [x] 2.1 fix(cli): run only the OpenSpec cospec ships (`openspecArgv`, the
      removals, the manifest and lockfile, the tests that follow them) and
      verify the rows of 1.1 pass

## 3. Docs

- [x] 3.1 docs(cli): say that cospec always runs the OpenSpec it ships
      (`apps/docs`, READMEs, `docs/`, the spec Purpose paragraphs of
      `embedded-openspec`, `version-report` and `cospec-feedback`,
      `.agents/shared.md` then `mise run agents:sync`) and verify
      `mise run agents:check` and `mise run docs:build` pass. The archive commit
      follows this one

## 4. Review fixes

- [x] 4.1 fix(cli): give the wrapped runtime an empty tsconfig
      (`--tsconfig-override`) and not `BUN_OPTIONS` or `BUN_INSPECT_PRELOAD`
      (`withoutWithheldBunEnv`), and verify the new rows of
      `embedded-openspec-only.test.ts` fail without this change
- [x] 4.2 fix(cli): extract on every wrapped call, so test files that share a
      process keep their own cache, and verify them in one process
- [x] 4.3 test(cli): drop the comments and the filter that still describe the
      version range and assertion
- [x] 4.4 test(cli): say four flags where comments still counted or listed
      three, and check the fourth on the oracle's spawn
