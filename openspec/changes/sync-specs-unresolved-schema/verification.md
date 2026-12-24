# Verification

## 1. An unresolved schema is refused by sync-specs [critical]

- [x] 1.1 @regression (agent) run the unresolved-schema rows of `test/contract/sync-specs.test.ts` (a schema that exists nowhere, with and without `skip_specs: true`, a missing and an unparseable `.openspec.yaml`) before and after the fix -> they fail before (exit 0) and pass after: exit 1, archive's report, one JSON failure document, `openspec/` unchanged; observed: before: the four 10.3 rows failed (red run of unit 1); after: `sync-specs.test.ts` 52 pass, 0 fail
- [x] 1.2 @manual (agent) in a sandboxed scratch project, run a source `sync-specs` on a change whose schema exists nowhere, in text and with `--json`, and on a `chore` change -> the first exits 1 with `meta/schema-unknown` and no `--no-validate` in `fix`; the `chore` change still prints `Nothing to sync` and exits 0; observed: source run: `gone` (schema `nowhere`) exits 1 in text and `--json` with `meta/schema-unknown`, `fix` is `Run cospec validate gone for details, then fix the errors.`; the `chore` change printed `Nothing to sync: the chore schema has no specs artifact.`, exit 0

## 2. archive --no-validate keeps the specs [critical]

- [x] 2.1 @regression (agent) run the unresolved-schema row of `test/contract/archive-no-validate.test.ts` before and after the fix -> it fails before (specs skipped) and passes after; observed: before: row 1.8 failed (red run of unit 1); after: `archive-no-validate.test.ts` 129 pass, 0 fail
- [x] 2.2 @equivalence (agent) the same row compares the main specs with the pinned binary's `archive -y --no-validate` on a copy -> identical specs, counts in `specs`, no `specsSkipReason`; observed: row 1.8 passed: main specs equal the binary's, `specs` is `{added: 0, modified: 1, removed: 0, renamed: 0}`, no `specsSkipReason`

## 3. A broken schema.yaml is still merged

- [x] 3.1 @equivalence (agent) run the unparseable and unreadable `schema.yaml` rows of `test/contract/sync-specs.test.ts` -> both 10.4 rows pass: `sync-specs` exits 0 and the main specs equal the pinned binary's archive's

## 4. Docs

- [x] 4.1 @manual (agent) read the `sync-specs` row and the `--no-validate` section of the docs site, and the sync-specs section of `docs/apply-archive.md`, against the observed output -> each states the new behaviour; observed: read against sandboxed source runs: missing, unreadable, unparseable and `schema:`-less `.openspec.yaml` each exit 1 with the report, `--json` `fix` names no `--no-validate`, and `archive --no-validate` on schema `nowhere` printed `Specs:    +1 ~0 -0 →0 applied and verified`; all three pages state this; `mise run docs:build` completed
- [x] 4.2 @manual (agent) in a sandboxed scratch project, run `sync-specs` on a valid custom schema with no `specs` artifact, with and without delta specs, then compare the `Nothing to sync` wording of the docs and the spec deltas -> it never prints `Nothing to sync`, and they claim it only for a cospec type; observed: source run and 1.0.0 binary agree: with deltas `Synced:   openspec/specs/widgets/spec.md (written)`, exit 0; without, `openspec/validate` ERROR `Change must have at least one delta`, exit 1; `commands.md`, step 6 of `apply-and-archive.md`, `proposal.md` and both spec deltas now say a cospec type
