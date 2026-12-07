# Spec Delta

## ADDED Requirements

### Requirement: An unreadable config.yaml reads as undecided with the binary's warning

When `openspec/config.yaml` cannot be read (a permission, a directory where it
belongs), the persisted-opt-in read SHALL treat the cloud decision as undecided
and print `Warning: could not parse <path> (<error>); ignoring it.` on stderr,
as the binary's `readProjectConfig` does, in `update`, `init` and `doctor`,
without failing the run or changing any `--json` document.

#### Scenario: update ignores an unreadable config

- **WHEN** `openspec/config.yaml` is mode 000 and `cospec update` runs
- **THEN** the warning names the file, the run goes on, and the exit code is
  unchanged by the config

#### Scenario: init does not end on a config that is a directory

- **WHEN** `openspec/config.yaml` is a directory and
  `cospec init --harness github-copilot --copilot-cloud --yes` runs
- **THEN** the opt-in is not saved, the warning names the file, and the run
  completes with the receipt

### Requirement: A cloud file a removal cannot read is kept, tracked and told

When a run takes the Copilot cloud files away (the config opts out, or
github-copilot is not configured), a cloud file that cannot be read SHALL stay,
keep its manifest record and be told: `update` warns once and exits 0, `init`
fails the setup file and exits 1, a plan fails and exits 1, and `doctor` reports
one `unreadable-file` ERROR. A cloud file that can be read is still removed by
`update`, unless the directory above the workflow cannot be searched.

#### Scenario: update warns and the next update settles it

- **WHEN** the config opts out of cloud files, the workflow is mode 000, and
  `cospec update` runs, then the permission is restored and it runs again
- **THEN** the first run warns once, exits 0, leaves the file and its manifest
  record, and the second run removes the file and its record

#### Scenario: update --check does not say no drift

- **WHEN** the same workflow is mode 000 and `cospec update --check` runs
- **THEN** the file is listed under `Failed:`, the exit code is 1, and the
  output does not say `no drift`

#### Scenario: init fails the setup

- **WHEN** the same workflow is mode 000 and
  `cospec init --harness github-copilot --no-copilot-cloud --yes --no-gate` runs
- **THEN** the file is listed under `Failed:`, it is neither removed nor
  untracked, and the exit code is 1

#### Scenario: An unsearchable workflows directory removes nothing

- **WHEN** the config opts out of cloud files, `.github/workflows` is mode 000,
  and `cospec update` runs
- **THEN** it warns once, exits 0, and removes neither the workflow nor the
  readable agent file
