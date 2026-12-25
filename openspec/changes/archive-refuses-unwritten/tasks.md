# Tasks

## 1. test(archive): cover a typed change that was never written

- [x] 1.1 Add `apps/cli/test/fixtures/complete-change.ts`, which writes a
      complete change of any of the eleven types, and verify each one passes
      `validate --strict` and archives on the unfixed source
- [x] 1.2 Move the fixtures that archive a half-written typed change onto
      complete ones without weakening their assertions
      (`archive-no-validate.test.ts` 7.1 uses `skip_specs`), and verify they
      pass on the unfixed source

## 2. fix(archive): refuse a typed change with unwritten artifacts

- [x] 2.1 Add `missingRequiredArtifacts` in `commands/apply.ts`, call it from
      `apply`, `status` and `list`, and verify with its rows in
      `test/unit/commands/gate.test.ts`
- [x] 2.2 Add the gate to `commands/archive.ts` with its refusal reason,
      diagnostic, `--no-validate` banner and `--force-incomplete` description,
      and verify with `test/integration/archive-required-artifacts.test.ts` and
      `test/unit/commands/archive-refusals.test.ts`
- [x] 2.3 State the gate in the `archive` and `bulk-archive` canon bodies, run
      `mise run generate`, refresh the harness goldens, and verify with
      `mise run generate:check`

## 3. docs(archive): state the required-artifact gate

- [x] 3.1 Update the `apps/docs` pages (apply-and-archive, types-and-artifacts,
      commands, configuration, workflow) and verify with `mise run docs:build`
- [x] 3.2 Update `docs/apply-archive.md`, `docs/architecture.md`,
      `docs/schemas.md`, `README.md`, `CONTRIBUTING.md` and `.agents/shared.md`,
      run `mise run agents:sync`, and verify with `mise run agents:check`. The
      archive commit follows this one

## 4. fix(archive): offer the force flag only when it gets through

- [x] 4.1 Withdraw the `--force-incomplete` offer from the new refusal and the
      tasks refusal while the ledger gate would refuse, and verify with the
      planned-ledger rows of `archive-required-artifacts.test.ts`
- [x] 4.2 Mark skipped specs `[~]` in the text of `status`, and verify with its
      row in the same file
- [x] 4.3 Leave the `bulk-archive` plan table as it was, since an unstamped
      change with an unwritten artifact still archives, and verify with
      `mise run generate:check`

## 5. docs(archive): keep the no-spec-sync scenario true under the gate

- [x] 5.1 Modify the `Archive names why no spec sync happened` requirement so
      its no-delta-files scenario declares `skip_specs: true`, and verify with
      `cospec validate --strict`

## 6. docs(archive): name the gate sync-specs does not run

- [x] 6.1 Name the required-artifacts gate beside the tasks gate in the
      `spec-sync` requirement and the `sync-specs.ts` header, and verify with
      its row in `archive-required-artifacts.test.ts`
- [x] 6.2 Say in the `sync-specs` canon body that artifacts are finished before
      archive, run `mise run generate`, refresh the harness goldens, and verify
      with `mise run generate:check`
