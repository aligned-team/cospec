# Verification

## 1. Apply and tasks state one verification rule [critical]

- [ ] 1.1 @regression (agent) run the new verification-task-rule unit test against the pre-fix apply.md, then post-fix -> fails pre-fix on the pairing sentence, passes post-fix
- [ ] 1.2 @unit (agent) run the test's scanner self-tests -> the old pairing sentence is flagged and the new wording and the tasks instruction pass

## 2. Regenerated output stays consistent

- [ ] 2.1 @unit (agent) run harness-render and render.test.ts after regenerating goldens and snapshot -> both pass
- [ ] 2.2 @integration (agent) run the contract harness-matrix, ported-provenance and profiles-init tests -> all pass
- [ ] 2.3 @integration (agent) run generate:check, lint, format:check and typecheck -> all clean

## 3. No docs drift

- [ ] 3.1 @manual (agent) grep apps/docs and docs for the pairing rule wording -> no hits, no docs change
