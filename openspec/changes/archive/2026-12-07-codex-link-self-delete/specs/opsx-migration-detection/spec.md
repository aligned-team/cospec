# Spec Delta

## ADDED Requirements

### Requirement: A leftover kept for a link loop says what to do

`cospec init` SHALL list a project file it kept because a path its removal
checks is a link loop in a group of its own, headed
`that run through a link loop`, with the trailer
`Replace the looping link, then run cospec init again to check them.`, and
`doctor` SHALL give such a file the remedy to replace the looping link. `--json`
SHALL be unchanged, and every other kept group SHALL keep its text.

#### Scenario: a legacy copy behind a looping new path

- **WHEN** `.agent/skills/openspec-explore/SKILL.md` holds an OpenSpec skill,
  `.agents/skills/openspec-explore` is a link to itself, and
  `cospec init --harness antigravity --remove-opsx` runs
- **THEN** the receipt has
  `Kept 1 openspec (opsx) file(s) that run through a link loop:`, the copy with
  its refusal, and
  `Replace the looping link, then run cospec init again to check them.`, and no
  `Fix their permissions` line names it

#### Scenario: the JSON document is unchanged

- **WHEN** the same tree is set up and
  `cospec init --harness antigravity --remove-opsx --json` runs
- **THEN** `opsx.kept` holds the copy with reason `unreadable` and the error
  `refused: .agents/skills/openspec-explore/SKILL.md is, or runs through, a link loop`

#### Scenario: doctor says to replace the link

- **WHEN** the same tree is set up in a project cospec set up for antigravity
  and `cospec doctor --json` runs
- **THEN** the copy's `opsx-leftover-kept` finding has the remedy
  `replace the looping link, then re-run cospec doctor (cospec init --remove-opsx keeps it)`,
  with `cospec doctor` in backticks

### Requirement: init --yes help says what it removes

`cospec init --help` SHALL describe `--yes` as deleting the unedited OpenSpec
leftovers in the project, as `--remove-opsx` does, and keeping edited ones.

#### Scenario: the help line

- **WHEN** `cospec init --help` runs
- **THEN** the `--yes` line reads
  `Delete unedited OpenSpec leftovers in the project, as --remove-opsx does; keep edited ones`
