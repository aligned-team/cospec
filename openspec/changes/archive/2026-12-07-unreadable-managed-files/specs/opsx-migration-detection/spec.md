# Spec Delta

## ADDED Requirements

### Requirement: No read before the leftover scan ends the run

The reads that come before the leftover scan (harness detection's read of the
skills in a home skills directory, a legacy-root move's compare of a legacy
copy, and `doctor`'s walk of the harness folders) SHALL never end a run on a
bare errno. A file that is there and cannot be read SHALL be a listed failure
that blocks nothing, a directory a walk cannot list SHALL be that walk's
failure, and the leftover scan SHALL then decide each leftover by its own rules.

#### Scenario: An unreadable OpenSpec home skill is reported, not fatal

- **WHEN** `$HOME/.minimax/skills` holds only OpenSpec's skills, one of them
  mode 000, beside a project set up for claude, and `cospec update`,
  `update --check`, `update --dry-run` or `cospec doctor` runs
- **THEN** none ends on a bare errno, `update` and its plans say nothing of the
  skill and exit 0, and `doctor` reports it as one `unreadable-file` ERROR and
  exits 1

#### Scenario: Init selects the row and lists the skill once

- **WHEN** the same home skills exist and `cospec init --harness minimax-code`
  runs
- **THEN** the skill is listed once under `Failed:`, the readable OpenSpec
  skills are listed as leftovers and none is removed, and the exit code is 1

#### Scenario: An unreadable legacy copy is listed and the move goes on

- **WHEN** `.kimi/skills/openspec-explore/SKILL.md` is mode 000 beside its
  `.kimi-code/` copy and `cospec init`, `cospec update`, `update --check` or
  `update --dry-run` runs
- **THEN** each lists the copy under `Failed:` (`Failures:` for the dry run)
  with its errno, leaves it as it is, and exits 1, and `cospec doctor` keeps it
  as an `opsx-leftover-kept` WARNING and exits 0

#### Scenario: A folder doctor's walk cannot list is one finding

- **WHEN** `.claude/commands/opsx` is mode 000 in a cursor project and
  `cospec doctor` runs
- **THEN** it reports one `unreadable-file` ERROR for the folder, prints the
  rest of the report, and exits 1, on macOS and Linux alike

### Requirement: What the leftover scan cannot read is never judged, removed or fatal

A path the leftover scan cannot read for a permission or a path type, or a link
loop, SHALL never be judged or removed, and the scan SHALL never end a run on a
bare errno. A read the scan before edit-aware cleanup made and listed, or ended
the run on, SHALL be listed: under `Failed:` by `cospec init` (exit 1), and as
an `unreadable-file` ERROR, or the loop refusal, by `cospec doctor`.

#### Scenario: A scan folder or root config file it read before is listed

- **WHEN** a root config file is a link through a regular file and
  `cospec init --harness claude` and `cospec doctor` run
- **THEN** `cospec init` lists it under `Failed:` and exits 1, and
  `cospec doctor` reports an `unreadable-file` ERROR and exits 1

## MODIFIED Requirements

### Requirement: An unreadable candidate the earlier scan never read is kept

A leftover candidate that cannot be read, which the scan before edit-aware
cleanup never read or listed by name only, SHALL be kept with the reason
`unreadable` and its error, in `opsx.found` and `opsx.kept`, never removed, with
exit 0; `cospec doctor` SHALL report it as an `opsx-leftover-kept` WARNING.
Anything else that scan never read SHALL produce no leftover listing and no
leftover finding.

#### Scenario: An unreadable candidate at a newly scanned path is kept

- **WHEN** `.windsurf/workflows/opsx-apply.md` is mode 000 and
  `cospec init --harness claude` runs, with or without `--remove-opsx`, `--yes`
  or `--json`
- **THEN** the receipt or document is printed, the file is kept and listed as
  `unreadable`, it is not removed, the other leftovers are removed as asked, the
  exit code is 0, and `cospec doctor` reports an `opsx-leftover-kept` WARNING
  and exits 0

#### Scenario: An unreadable Codex prompt is still found

- **WHEN** `$CODEX_HOME/prompts/opsx-new.md` is mode 000 and
  `cospec init --harness codex --remove-opsx --json` runs
- **THEN** `opsx.found` lists it as `{path, scope: "home", removed: false}`,
  `opsx.kept` lists it with the reason `unreadable`, `failed` does not name it,
  it is not removed, and the exit code is 0

#### Scenario: cospec's own home skill folder is not a leftover

- **WHEN** `$HOME/.minimax/skills/cospec-explore` is a link loop or mode 000 and
  `cospec doctor` runs
- **THEN** no leftover finding names it; for the link loop the exit code is 0,
  and for mode 000 doctor's comparison with canon reports the folder as one
  `unreadable-file` ERROR and exits 1

## REMOVED Requirements

### Requirement: What the leftover scan cannot read is never worse than before

**Reason**: It said a read before the leftover scan ends the run on a bare errno
as before (its scenarios "An unreadable OpenSpec home skill still ends
detection" and "An unreadable legacy copy still ends the move"). Change
unreadable-managed-files reports those reads per file, so the requirement is
replaced, under a new name, by "What the leftover scan cannot read is never
judged, removed or fatal", which keeps its first scenario word for word, and by
"No read before the leftover scan ends the run".

**Migration**: Nothing to do. A run that ended on
`cospec: EACCES: permission denied, …` for an unreadable OpenSpec home skill or
legacy copy now prints its report and lists the file.
