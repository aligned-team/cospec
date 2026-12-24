# Tasks

## 1. Regression tests first

- [x] 1.1 Add the unresolved, unparseable and unreadable schema fixtures to
      `test/contract/fixtures.ts`, and their rows to
      `test/contract/sync-specs.test.ts` and
      `test/contract/archive-no-validate.test.ts`; verify the unresolved rows
      fail on the current source and the broken `schema.yaml` rows pass

## 2. Fix

- [x] 2.1 Add `mayDeclareSpecs` to `core/rules/type-facts.ts` with its unit
      test, use it in `commands/sync-specs.ts` and `commands/archive.ts`, and
      give `sync-specs` its own `syncValidationFailed` diagnostic in
      `core/archive-output.ts`; verify the unit test and both contract files
      pass

## 3. Docs

- [x] 3.1 Update the `sync-specs` row and JSON tip in
      `apps/docs/reference/commands.md`, the `--no-validate` section of
      `apps/docs/concepts/apply-and-archive.md` and the sync-specs section of
      `docs/apply-archive.md`; verify with `mise run docs:build`. The archive
      commit follows this one
