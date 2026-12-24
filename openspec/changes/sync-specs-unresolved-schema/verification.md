# Verification

## 1. An unresolved schema is refused by sync-specs [critical]

- [ ] 1.1 @regression (agent) run the unresolved-schema rows of `test/contract/sync-specs.test.ts` (a schema that exists nowhere, with and without `skip_specs: true`, a missing and an unparseable `.openspec.yaml`) before and after the fix -> they fail before (exit 0) and pass after: exit 1, archive's report, one JSON failure document, `openspec/` unchanged
- [ ] 1.2 @manual (agent) in a sandboxed scratch project, run a source `sync-specs` on a change whose schema exists nowhere, in text and with `--json`, and on a `chore` change -> the first exits 1 with `meta/schema-unknown` and no `--no-validate` in `fix`; the `chore` change still prints `Nothing to sync` and exits 0

## 2. archive --no-validate keeps the specs [critical]

- [ ] 2.1 @regression (agent) run the unresolved-schema row of `test/contract/archive-no-validate.test.ts` before and after the fix -> it fails before (specs skipped) and passes after
- [ ] 2.2 @equivalence (agent) the same row compares the main specs with the pinned binary's `archive -y --no-validate` on a copy -> identical specs, counts in `specs`, no `specsSkipReason`

## 3. A broken schema.yaml is still merged

- [x] 3.1 @equivalence (agent) run the unparseable and unreadable `schema.yaml` rows of `test/contract/sync-specs.test.ts` -> both 10.4 rows pass: `sync-specs` exits 0 and the main specs equal the pinned binary's archive's

## 4. Docs

- [ ] 4.1 @manual (agent) read the `sync-specs` row and the `--no-validate` section of the docs site, and the sync-specs section of `docs/apply-archive.md`, against the observed output -> each states the new behaviour
