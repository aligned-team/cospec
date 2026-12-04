# Tasks

## 1. Hook detection

- [ ] 1.1 Add `apps/cli/src/core/git-hooks.ts` with `detectPreCommitHook` and
      its unit test `apps/cli/test/unit/core/git-hooks.test.ts`, and verify the
      unit file passes under `mise run test:changed`
- [ ] 1.2 Rewire `checkGateHooks` in `apps/cli/src/commands/doctor.ts` to use
      the helper, add the error-result WARNING and update the header comment,
      and verify with `mise run typecheck`

## 2. Regression coverage

- [ ] 2.1 Add `apps/cli/test/integration/doctor-gate-hooks.test.ts` (config main
      and worktree, legacy, hooksPath, none still warns) and verify its config
      rows fail against the old `checkGateHooks` and pass against the new one

## 3. Docs

- [ ] 3.1 Grep `apps/docs` for `gate-hooks` and `hk install`, confirm no page
      describes the check so no docs change is needed, and record the result in
      the verification ledger. The archive commit follows this one
