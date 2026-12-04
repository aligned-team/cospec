# Tasks

## 1. Reword apply and guard it

- [x] 1.1 Add `apps/cli/test/unit/canon/verification-task-rule.test.ts`
      comparing the apply body with the composed tasks instruction for every
      type, with scanner self-tests, and verify it fails against the current
      apply.md
- [x] 1.2 Reword the pairing sentence in `apps/cli/src/canon/workflows/apply.md`
      to the own-verification rule and verify the new test passes

## 2. Align the per-type tasks guidance

- [x] 2.1 Reword the replacement `tasksInstruction` in
      `types/{build,ci,fix,perf,refactor,revert,style,test}.yaml` to state the
      rule (`ci`, `revert`, `style` and `refactor` drop "plus one verification
      task" / "then verify"; `refactor` asks for its no-behavior-change task
      only when several implementation tasks exist and otherwise keeps the check
      inside the task), delete the test's exemption list so every composed tasks
      instruction must satisfy the rule, and verify the test passes for all 11
      types and fails against the old ci/revert wording

## 3. Regenerate

- [x] 3.1 Run `mise run generate`, regenerate the harness-render goldens, the
      schema goldens and render.test.ts snapshot, run `mise run format:fix`, and
      verify `generate:check`, lint, format:check, typecheck, harness-render and
      the harness-matrix, ported-provenance and profiles-init contract tests
      pass; record the grep showing no docs page states the rule. The archive
      commit follows this one
