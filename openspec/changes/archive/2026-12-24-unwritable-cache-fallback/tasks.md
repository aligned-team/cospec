# Tasks

## 1. Regression tests

- [x] 1.1 test(cli): cover an unusable cache directory with the compiled binary
      (`test/integration/unwritable-cache.test.ts`, on the shared compile
      helper) and verify the rows that need the fix fail without it

## 2. Fix

- [x] 2.1 fix(cli): fall back to a private temp directory when the cache is
      unusable (`core/extraction-root.ts`, its callers, `commands/validate.ts`,
      unit rows and the read-site inventory) and verify the new integration and
      unit files and the preload tests pass
- [x] 2.2 fix(cli): name both places from the commands that make a temp
      directory of their own, and keep the unit rows independent of the files
      that share their process; verify the new rows fail first, then pass

## 3. Docs

- [x] 3.1 docs: describe the cache directory and its fallback
      (`apps/docs/reference/configuration.md`, the link in
      `concepts/how-it-relates-to-openspec.md`, `docs/architecture.md`,
      `.agents/shared.md` then `mise run agents:sync`) and verify
      `mise run agents:check` and `mise run docs:build` pass. The archive commit
      follows this one
