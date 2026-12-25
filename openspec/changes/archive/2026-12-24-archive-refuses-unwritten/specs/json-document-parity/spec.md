# Spec Delta

## MODIFIED Requirements

### Requirement: Every archive refusal under --json is one document

Under `--json` every refusal of `cospec archive` SHALL be exactly one document
on stdout, exit 1: `archive: null`, `root` (absent when none resolved, as in the
binary), `status: [{severity: "error", code, message, fix?}]`, and cospec's
`change`, `type`, `archived: false` and `reason`. `code` and `message` SHALL be
the binary's where it refuses on the same ground. A root-selection failure SHALL
answer through the shared resolver document with archive's payload
`{archive: null}`.

#### Scenario: A gate refusal prints a document

- **WHEN** `cospec archive c1 --json` runs on a change with an incomplete task
- **THEN** stdout is one document with `archive: null`, `root`, and
  `status[0].code` `archive_tasks_incomplete` with the binary's message, and the
  exit code is 1

#### Scenario: An unreadable archive directory is one document

- **WHEN** `openspec/changes/archive/` is mode 000 and
  `cospec archive c1 --json` runs
- **THEN** stdout is one document whose `status[0].code` equals the binary's on
  the same runtime (`archive_path_outside_root` under Bun on macOS,
  `archive_error` naming the archive path under Bun on Linux), compared by code
  and path, and the exit code is 1

#### Scenario: Refusal codes are the binary's

- **WHEN** archive refuses under `--json`
- **THEN** `code` is `archive_change_not_found` for an unknown change,
  `archive_change_name_invalid` for an invalid name,
  `archive_change_is_namespace_folder` for a namespace folder,
  `archive_validation_failed` for failed revalidation,
  `archive_tasks_incomplete` for incomplete tasks, `archive_target_exists` for a
  taken archive slot, `archive_spec_update_failed` for scenario preservation,
  the binary's code on that runtime for an unreadable archive directory, and
  `archive_error` for a delegated failure cospec relays

#### Scenario: Refusal messages and fixes

- **WHEN** archive refuses under `--json` for scenario preservation, a delegated
  failure, or the tasks gate
- **THEN** the scenario-preservation `message` is the binary's sentence for the
  first dropped requirement its merge would abort on, a delegated failure's is
  the wrapped archive's last reason line respelled, and `fix` is cospec's
  spelling of the remedy cospec accepts (`--force-incomplete` for the tasks
  gate, where the binary names `--yes`, unless `verification.md` would still
  refuse)

#### Scenario: cospec-only refusals keep their own shape

- **WHEN** archive refuses on `archive/verification-incomplete`, on missing
  required artifacts or on revalidation
- **THEN** the verification refusal carries code
  `archive_verification_incomplete` and the missing-artifacts refusal carries
  reason `missing-artifacts` and code `archive_artifacts_missing`, with the keys
  of every other refusal, neither code having an upstream counterpart, and the
  revalidation refusal keeps the keys of the report it carried before
