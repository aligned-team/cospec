# Tasks

## 1. Regression tests

- [x] 1.1 test(cli): cover the built-in schemas with the compiled binary
      (`test/integration/compiled-builtin-schemas.test.ts`, on the shared
      compile helper, with the `workset open` guard) and verify the rows that
      need the fix fail without it

## 2. Fix

- [x] 2.1 fix(cli): embed OpenSpec's built-in schemas (vendor generation,
      `vendor/openspec-schemas.json`, the extraction layout and staging, unit
      rows, moved bundle paths) and verify the unit, unwritable-cache and pack
      standalone files and `mise run vendor:openspec:check` pass
- [x] 2.2 fix(cli): find the built-in schemas in cospec's own readers
      (`core/change-metadata.ts`, `core/change.ts`, `openspecBin`) and verify
      the new integration file passes

## 3. Docs

- [x] 3.1 docs: describe the embedded built-in schemas
      (`apps/docs/guide/installation.md`,
      `apps/docs/reference/configuration.md`, `docs/architecture.md`,
      `docs/release.md`, `.agents/shared.md` then `mise run agents:sync`) and
      verify `mise run agents:check` and `mise run docs:build` pass. The archive
      commit follows this one

## 4. Review fixes

- [x] 4.1 fix(cli): read a built-in schema name as the file system does, keep
      the installed tier's existence test, and never refuse `status --schema`
      silently; verify the new compiled, unit and contract rows fail without it
      and pass with it
- [x] 4.2 fix(cli): write a read-only extracted schema file again; verify the
      unwritable-cache and unit rows fail without it and pass with it
- [x] 4.3 fix(cli): read a built-in schema name as a path under `schemas/`, so
      one that leaves that folder and comes back finds it; verify the new unit
      and compiled rows fail without it and pass with it
