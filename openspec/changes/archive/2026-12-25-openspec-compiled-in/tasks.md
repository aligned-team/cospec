# Tasks

## 1. Regression tests

- [x] 1.1 test(cli): rows for OpenSpec running inside the executable
      (`test/integration/openspec-in-executable.test.ts`, compiled binary) and
      verify they fail on the unfixed tree while the guard rows pass

## 2. Fix

- [x] 2.1 fix(cli): run OpenSpec from inside the executable (the two entries,
      the marker, `openspecSpawn`, the preload modules, the vendored bundle as a
      module, schema-only extraction, the removals, `--splitting` at every
      compile site, the fixtures and unit tests) and verify the rows of 1.1 and
      the unit files it reaches pass

## 3. Comparisons

- [x] 3.1 test(cli): compare the compiled entry with the pinned binary (the
      contract and integration files, `scripts/smoke-windows.ps1` and its jobs
      in `ci.yml` and `release.yml`) and verify those files pass and the command
      list differs from the base only where this change says

## 4. Docs

- [x] 4.1 docs: describe OpenSpec as code of the executable (`apps/docs`,
      READMEs, `docs/`, the Purpose of `embedded-openspec`, `.agents/shared.md`
      then `mise run agents:sync`) and verify `mise run agents:check` and
      `mise run docs:build` pass. The archive commit follows this one
