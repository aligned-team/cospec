# Verification

## 1. A typed change that was never written is refused [critical]

- [x] 1.1 @regression (agent) run the unwritten-change and single-missing-artifact rows of `apps/cli/test/integration/archive-required-artifacts.test.ts` before and after the gate -> before the gate 57 of the 87 tests in that file failed, the unwritten and single-missing rows among them, with `archive` exiting 0 on an unwritten `chore`; with the gate 87 pass, 0 fail
- [x] 1.2 @e2e (agent) in a sandboxed scratch project, run `new`, `apply`, `archive` for each of the eleven types with nothing written -> source run: all eleven types gave `apply` 2 and `archive` 1, each naming its missing files, all eleven changes stayed and the archive folder stayed empty
- [x] 1.3 @integration (agent) `--force-incomplete`, `--yes`, `--no-validate` and `--skip-specs` against missing artifacts, through the real CLI -> the rows pass: `--force-incomplete` archives an unwritten `chore` and a `refactor` without `design.md` and ledger is still refused with `archive/verification-incomplete`; `--yes`, `--no-validate` and both are refused, and the banner names the gate; `--skip-specs` and `skip_specs: true` satisfy specs, and a `feat` without `proposal.md` is still refused under `--skip-specs`
- [x] 1.4 @integration (agent) the refusal under `--json` and in a store -> the rows pass: one document with the key set of the tasks-gate refusal, `reason` `missing-artifacts`, code `archive_artifacts_missing`; under `--store pilot-store` both `next:` and `fix` carry `--store pilot-store` and the change stays
- [x] 1.5 @regression (agent) refuse a missing artifact or an open task while the ledger is absent or planned, before and after the offer is withdrawn -> before, the text said `re-run with --force-incomplete to archive anyway.` and the flag was then refused by `archive/verification-incomplete`; after, text and `fix` say the flag does not lift `verification.md`, a resolved ledger and an unstamped `feat` keep the offer, and in `archive-required-artifacts.test.ts` 97 pass, 0 fail (8 fail with `src` reverted, the row below among them)

## 2. Complete, unstamped and custom-schema changes archive as before [critical]

- [x] 2.1 @integration (agent) a complete change of each of the eleven types passes `validate --strict` and archives, on the unfixed source and with the gate -> all eleven passed `validate --strict` and archived before the gate and with it
- [x] 2.2 @integration (agent) an unstamped change with nothing written and a custom-schema change, through the real CLI -> an unstamped `chore` with nothing written, an unstamped `fix` without a ledger, a stamped custom-schema change and a stamped `spec-driven` change archived before the gate and with it
- [x] 2.3 @integration (agent) after the rebase over the unresolved-schema fix, run unresolved-schema, unstamped, custom and `spec-driven` changes through `archive` with and without `--no-validate`, and `sync-specs` on the unresolved ones, in text and `--json`, on the source of origin/main and of the branch -> 36 runs each side: exit codes, files and output matched, except that 14 `--no-validate` banners also name the required-artifacts gate
- [x] 2.4 @integration (agent) `sync-specs`, then `archive`, on a stamped `feat` with a valid delta and no `proposal.md` or `tasks.md` -> `sync-specs` wrote the main spec, exit 0, and the change stayed; `archive` then exited 1 naming both files

## 3. archiveReady reads the same set

- [x] 3.1 @regression (agent) `status` and `list` on a complete `feat` with `skip_specs: true`, before and after -> `status`, `status --all` and `list` gave `archiveReady` false before and true after, and the same change archives
- [x] 3.2 @regression (agent) text `status` on a `feat` with `skip_specs: true` and no `specs/`, before and after -> before, `[ ] specs  required  ready`, and `tasks` read `waiting` while unwritten; after, `status --change` and `status --all` print `[~] specs  required  skipped (skip_specs)` and `tasks` reads `ready`, with `artifacts[]` under `--json` unchanged

## 4. Docs and generated files state the gate

- [x] 4.1 @manual (agent) `mise run docs:build`, `mise run agents:check` and `mise run generate:check` on the branch -> the docs build completed, `agents:check` reported all shared blocks in sync, and `generate:check` reported no drift
