# Proposal

## Why

`cospec archive` never computes the set of artifacts a change's type requires. A
`chore` with nothing written makes `cospec apply` exit 2 and `cospec archive`
exit 0, and the empty change is moved into the archive (#144). The four ledger
types are refused only while `verification.md` is absent, so a `feat` without
`specs/` or a `refactor` without `design.md` archives too. `status` and `list`
also ignore `skip_specs: true`, and say a complete change will be refused when
archive accepts it.

## What Changes

- `cospec archive` refuses a stamped, cospec-typed change that is missing an
  artifact its type requires at its stamped schema version. It names every
  missing file and moves nothing. `--json` reason `missing-artifacts`, code
  `archive_artifacts_missing`, with the keys every archive refusal has.
- `--force-incomplete` lifts the new gate. It still does not lift
  `verification.md` or scenario preservation. `--yes` and `--no-validate` do not
  lift the new gate.
- The new refusal and the tasks refusal offer `--force-incomplete` only when the
  verification ledger gate would pass.
- `apply`, `archive`, `status` and `list` read the required set from one
  function, so `skip_specs: true` counts in `archiveReady`, and the text of
  `status` marks those specs skipped.
- A change with no cospec version stamp, and a change on a schema cospec does
  not type, archive as before.

## Capabilities

### New Capabilities

### Modified Capabilities

- `archive-integrity`: no requirement says archive refuses a change whose
  required artifacts are missing, and one scenario says a `feat` with no delta
  files archives whether or not it declares `skip_specs: true`.
- `spec-sync`: the list of archive gates `sync-specs` does not run omits the
  required-artifacts gate. Its behavior does not change.
- `json-document-parity`: the refusal list gains a cospec-only code that can
  answer where the binary would refuse on tasks.

## Impact

- `apps/cli/src/commands/{apply,archive,status,list}.ts`,
  `core/archive-output.ts`, `core/command-table.ts`.
- The `archive`, `bulk-archive` and `sync-specs` workflow bodies in canon, and
  the files generated from them.
- Docs: `apps/docs` (apply-and-archive, types-and-artifacts, commands,
  configuration, workflow), `docs/`, `README.md`, `CONTRIBUTING.md`,
  `.agents/shared.md`.
- A script that archived a half-written typed change now gets exit 1.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [x] agent-behavior — prompts, tools, model routing, or agent output shape
