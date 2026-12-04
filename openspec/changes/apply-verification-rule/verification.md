# Verification

## 1. Apply and tasks state one verification rule [critical]

- [x] 1.1 @regression (agent) run the new verification-task-rule unit test against the pre-fix apply.md, then post-fix -> fails pre-fix on the pairing sentence (apply body: pairs a code task with a verification task, no own-verification or reserved-separate wording), passes post-fix (7 pass, 0 fail)
- [x] 1.2 @unit (agent) run the test's scanner self-tests -> the old pairing sentence is flagged and the new wording and the tasks instruction pass (3 self-tests pass)

## 2. Regenerated output stays consistent

- [x] 2.1 @unit (agent) run harness-render and render.test.ts after regenerating goldens and snapshot -> both pass (harness-render 5 pass, render.test.ts 68 pass, 4 snapshots updated; contract harness-matrix goldens regenerated with COSPEC_GOLDEN_WRITE=1)
- [x] 2.2 @integration (agent) run the contract harness-matrix, ported-provenance and profiles-init tests -> all pass (123 pass, 0 fail across the three files; contract suite whole 3285 pass, 0 fail)
- [x] 2.3 @integration (agent) run generate:check, lint, format:check and typecheck -> all clean (generate:check no drift, lint 0 errors, format:check clean, typecheck no errors)

## 3. No docs drift

- [x] 3.1 @manual (agent) grep apps/docs and docs for the pairing rule wording -> no hits in apps/docs or docs, no docs change
