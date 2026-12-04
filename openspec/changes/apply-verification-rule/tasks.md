# Tasks

## 1. Reword apply and guard it

- [x] 1.1 Add `apps/cli/test/unit/canon/verification-task-rule.test.ts`
      comparing the apply body with the composed tasks instruction for every
      type, with scanner self-tests, and verify it fails against the current
      apply.md
- [x] 1.2 Reword the pairing sentence in `apps/cli/src/canon/workflows/apply.md`
      to the own-verification rule and verify the new test passes

## 2. Regenerate

- [x] 2.1 Run `mise run generate`, regenerate the harness-render goldens and
      render.test.ts snapshot, run `mise run format:fix`, and verify
      `generate:check`, lint, format:check, typecheck, harness-render and the
      harness-matrix, ported-provenance and profiles-init contract tests pass;
      record the grep showing no docs page states the rule. The archive commit
      follows this one
