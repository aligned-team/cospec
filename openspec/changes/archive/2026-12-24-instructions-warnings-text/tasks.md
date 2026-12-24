# Tasks

## 1. fix(cli): print the instructions document's warnings in text

- [x] 1.1 Add the contract rows to
      `apps/cli/test/contract/upstream-spellings.test.ts` (warnings reach the
      text; the legacy stamp is not unknown) and verify the rows marked as
      regressions in `verification.md` fail before the fix
- [x] 1.2 Add `withCospecMetadataWarning` to `core/change-metadata.ts`, use it
      from `commands/apply.ts`, add its unit rows, and verify the unit and apply
      test files pass with the apply files unedited
- [x] 1.3 Apply the function in `commands/instructions.ts` for a change with the
      legacy stamp, print `warnings` in `core/instructions-render.ts` (header
      says 1.17.0), and verify the rows from 1.1 pass
- [x] 1.4 Port the 1.17.0 `sanitizeInline` into `core/inline-text.ts`, use it
      for the key names too, read `.openspec.yaml` quietly on the `instructions`
      path only, and verify the rows 1.3, 1.4, 1.5 and 2.5 of `verification.md`
      fail without their change and pass with it

## 2. docs: say that cospec instructions opens with OpenSpec's warnings

- [x] 2.1 Add the sentence to `apps/docs/concepts/types-and-artifacts.md`, the
      short clause linking to it in `apps/docs/reference/commands.md`, and the
      metadata-warning sentence in `docs/architecture.md`, add `instructions` to
      the `change/unknown-metadata-key` row in
      `apps/docs/reference/validation-rules.md`, and verify the docs site
      builds. The archive commit follows this one
