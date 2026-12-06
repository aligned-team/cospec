# Spec Delta

## MODIFIED Requirements

### Requirement: A structurally invalid living spec is refused at pre-flight

`archive/target-invalid` SHALL refuse, naming each defect's line, a living spec
with a delta header, a `### Requirement:` outside `## Requirements`, or a
duplicate normalised requirement name there, reading it as the binary's
structure reader does: fences excluded, comments as written, a BOM kept. A spec
missing `## Requirements` or `## Purpose` SHALL NOT be refused by this rule, as
the archive refuses neither before merging.

#### Scenario: A delta header in a living spec is refused, commented or not

- **WHEN** the living spec carries `## ADDED Requirements`, visibly or on its
  own line inside an HTML comment
- **THEN** `cospec validate --strict` reports `archive/target-invalid` naming
  the delta header, and the binary's archive refuses the change

#### Scenario: A BOM before a first-line ## Requirements is refused

- **WHEN** the living spec opens with a UTF-8 BOM directly before
  `## Requirements`
- **THEN** `archive/target-invalid` names every requirement as outside the
  section, and the binary's archive refuses the change

#### Scenario: A duplicate living requirement is refused

- **WHEN** the living spec declares `### Requirement: Widget rendering` twice
  under `## Requirements`
- **THEN** `cospec validate --strict` reports `archive/target-invalid` naming
  the duplicate, and the binary's archive refuses the change

#### Scenario: A requirement outside ## Requirements is refused

- **WHEN** the living spec carries `### Requirement: Stray` under `## Purpose`,
  written plainly or inside an HTML comment
- **THEN** `archive/target-invalid` names it as outside the section, and the
  binary's archive refuses the change

#### Scenario: A fenced requirement header is not a defect

- **WHEN** the `### Requirement: Stray` line under `## Purpose` sits inside a
  fenced code block
- **THEN** no `archive/target-invalid` is raised, and the binary's archive
  applies the change

#### Scenario: A living spec with no ## Requirements takes an ADDED

- **WHEN** the living spec has a `## Purpose` and no `## Requirements`, and the
  delta ADDs a requirement
- **THEN** no `archive/target-invalid` is raised, cospec reports no ERROR, and
  both the binary's archive and `cospec archive` apply the change

#### Scenario: An unspaced duplicate requirement header is refused

- **WHEN** the living spec declares `### Requirement: Widget rendering` and
  `###Requirement: Widget rendering` under `## Requirements`
- **THEN** `cospec validate --strict` reports `archive/target-invalid` naming
  the unspaced header's line as a duplicate, and the binary's validate and
  archive refuse the change

#### Scenario: An unspaced header outside ## Requirements is refused

- **WHEN** the living spec carries `###Requirement: Stray` under `## Purpose`
- **THEN** `archive/target-invalid` names it as outside the section, and the
  binary's archive refuses the change

#### Scenario: A closed Requirements heading is the section

- **WHEN** the living spec writes its section heading as `## Requirements ##`
- **THEN** no requirement under it is reported outside the section, no
  `archive/target-invalid` is raised, and the binary's archive applies the
  change

#### Scenario: A closed delta header in a living spec is refused

- **WHEN** the living spec carries `## ADDED Requirements ##`
- **THEN** `archive/target-invalid` names the delta header, and the binary's
  archive refuses the change

### Requirement: Hard gates are explicit command steps

Both archive gates SHALL be explicit `cospec archive` command steps returning
`EXIT.failure` (1), not rules buried in the specs-conditional
archive-precondition family. A mirror scenario-preservation rule in that family
SHALL surface the same drop in `cospec validate`, graded as the requirement on
validate-time grades says; the hard block SHALL remain the command step. The
tasks gate, delegation, move verification, and blocker fan-out SHALL be
unchanged.

#### Scenario: Refusal uses the existing failure code

- **WHEN** either archive gate refuses
- **THEN** the command exits 1, matching the existing tasks-gate refusal
  convention

#### Scenario: Validate surfaces scenario-preservation advisorily

- **WHEN** `cospec validate` runs, with or without `--strict`, on a
  specs-bearing change that would thin scenarios by dropping a scenario name
- **THEN** the archive-precondition mirror rule surfaces the issue as an ERROR,
  as the binary's own validate does, while the hard block remains the archive
  command step

## ADDED Requirements

### Requirement: A requirement under an unrecognized Requirements section is refused

`cospec validate`, `apply`, `sync-specs` and `archive` SHALL refuse a change
whose delta holds a requirement under an unrecognized `## … Requirements`
section, through the `deltas/orphaned-requirement` ERROR, as the pinned binary's
validate and archive refuse it. The rebuilt-spec rule SHALL treat the delta as
one the merge refuses. Under `--no-validate`, `cospec archive` SHALL report the
wrapped archive's refusal and leave the change and the main specs as they were.

#### Scenario: Validate and archive refuse together

- **WHEN** a `feat` change's delta ADDs one requirement and holds
  `### Requirement: Old` under `## DEPRECATED Requirements`
- **THEN** `cospec validate <slug>` exits 1 naming the ERROR, `cospec archive`
  refuses and leaves the change in place, and the pinned `openspec validate` and
  `openspec archive -y` refuse the same change

#### Scenario: The archive refuses under --no-validate

- **WHEN** `cospec archive <slug> --no-validate` runs on that change
- **THEN** it exits 1, the change stays in `openspec/changes/`, and the main
  specs are byte-identical to before, as
  `openspec archive <slug> -y --no-validate` refuses and changes nothing

#### Scenario: The --no-validate refusal keeps the binary's failure code

- **WHEN** `cospec archive <slug> --no-validate --json` runs on that change
- **THEN** the one failure document carries the binary's own
  `archive_spec_update_failed` with its message and its fix, not the generic
  `archive_error`, as the pinned binary's archive prints for the same change
  under `-y --no-validate --json`

#### Scenario: Apply and sync-specs refuse

- **WHEN** `cospec apply <slug>` and `cospec sync-specs <slug>` run on that
  change
- **THEN** apply's validation step blocks it naming the ERROR, and sync-specs
  refuses without touching the main specs

#### Scenario: One finding for the refusal

- **WHEN** `cospec validate <slug> --strict --json` runs on that change
- **THEN** the report carries the one `deltas/orphaned-requirement` ERROR for
  `Old`, and no `archive/rebuilt-spec-invalid` or relayed finding for it

#### Scenario: A change never delegated is refused too

- **WHEN** the same delta sits in a cospec-typed change with no `proposal.md`,
  which cospec does not delegate
- **THEN** `cospec validate` still exits 1 on the native ERROR alone

### Requirement: Validate grades a scenario drop as the binary does and the merge gates keep their order

`archive/scenario-preservation` SHALL be an ERROR in `cospec validate`, with or
without `--strict`, for a dropped scenario name, as the pinned binary's
scenario-loss check grades it, and a WARNING (an ERROR under `--strict`) for a
drop that keeps every name but leaves a header with no body. The pre-merge
revalidation of `cospec archive` and `cospec sync-specs` SHALL NOT refuse on
that rule; the hard gate right after SHALL refuse every drop, with its existing
failure codes.

#### Scenario: A drop is one error in validate

- **WHEN** `cospec validate <slug>` runs, without `--strict`, on a change whose
  MODIFIED block drops a living scenario name
- **THEN** the report carries the one `archive/scenario-preservation` ERROR and
  no relayed duplicate of it, and the exit code is 1, as the pinned
  `openspec validate <slug>` exits 1 for the same change

#### Scenario: A header left with no body is a warning in validate

- **WHEN** `cospec validate <slug>` runs on a change whose MODIFIED block keeps
  every living scenario name but leaves one header with no body
- **THEN** the report carries the one `archive/scenario-preservation` WARNING
  and the exit code is 0, as the pinned `openspec validate <slug>` exits 0, and
  `--strict` makes it an ERROR

#### Scenario: The hard gate still owns the archive refusal

- **WHEN** `cospec archive <slug>` and `cospec sync-specs <slug>` run on either
  change
- **THEN** each is refused by the `archive/scenario-preservation` gate, not by
  its revalidation, with `archive_spec_update_failed` in the `--json` document
  of `archive`, and the change and the main specs stay as they were

#### Scenario: A count-only refusal is worded by cospec

- **WHEN** `cospec archive <slug> --json` refuses the header-left-bodyless
  change, which the pinned binary's archive performs
- **THEN** the `archive_spec_update_failed` message names the requirement and
  says the header carries no body, and never reads "not present in the modified
  block" over an empty list
