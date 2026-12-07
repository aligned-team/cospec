# Spec Delta

## ADDED Requirements

### Requirement: A legacy copy init deleted is not reported as left

When `cospec init --remove-opsx` deletes, as an unedited leftover, a legacy-root
copy its move kept because the destination differs, the receipt's
`Left N file(s) in <root>/ that differ…` line SHALL count only copies still on
disk, and the emptied legacy root SHALL go as the move removes one. Deleting any
other leftover under a legacy root SHALL remove only its own emptied folder. The
`migration` entries SHALL stay as the move recorded them.

#### Scenario: The deleted copy is not counted

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` as an older OpenSpec release
  wrote it differs from `.kimi-code/skills/openspec-propose/SKILL.md` and
  `cospec init --harness kimi --remove-opsx --json` runs
- **THEN** the copy is gone, `opsx.deleted` names it, `migration` still records
  it as `preserved-modified`, the receipt has no `Left 1 file in .kimi/` line,
  and `.kimi/skills/` and `.kimi/` are removed once empty

#### Scenario: Without consent the line stays

- **WHEN** the same tree is set up and `cospec init --harness kimi` runs
- **THEN** the copy stays and the receipt says
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/`

#### Scenario: A pre-opsx command deleted under .windsurf leaves .windsurf

- **WHEN** `.windsurf/workflows/` holds only OpenSpec 0.23.0's unedited pre-opsx
  commands and `cospec init --harness claude --remove-opsx` runs
- **THEN** the commands and the emptied `.windsurf/workflows/` are removed, and
  `.windsurf/` stays, as the pinned binary leaves it

#### Scenario: An edited copy is kept and counted

- **WHEN** the `.kimi/` copy was edited after OpenSpec wrote it and
  `cospec init --harness kimi --remove-opsx` runs
- **THEN** the copy stays, it is listed as kept with reason `edited`, and the
  receipt still says
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/`

### Requirement: A legacy copy beside a link is kept and said to be

When the file at a legacy copy's new path holds the same bytes but is a symbolic
link, or a hard link of the copy, a legacy-root move SHALL keep the copy, in a
plan as in a run. It SHALL record the outcome `preserved-linked` in `migration`
and print a line saying the copy in the new folder is a link, never that the two
differ, and `cospec update --check` SHALL not count it as drift. Before this
change cospec dropped the copy (`removed`), as the pinned binary does.

#### Scenario: A symbolic link to the same bytes keeps the copy

- **WHEN** `.kimi-code/skills/openspec-propose/SKILL.md` is a symbolic link to a
  file with the same bytes as `.kimi/skills/openspec-propose/SKILL.md` and
  `cospec update --check`, `cospec update` and `cospec update --json` run
- **THEN** each exits 0, the copy stays, the text output says
  `Left 1 file in .kimi/ whose copy in .kimi-code/ is a link, so it was not deleted.`,
  and `migration` records `preserved-linked`

#### Scenario: A hard link keeps the copy

- **WHEN** `.kimi-code/skills/openspec-propose/SKILL.md` is a hard link of the
  `.kimi/` copy and `cospec update` runs
- **THEN** the copy stays and the output says the copy in `.kimi-code/` is a
  link

#### Scenario: A link back to the legacy copy moves nothing

- **WHEN** `.kimi-code/skills/openspec-propose/SKILL.md` is a link to the
  `.kimi/` copy and `cospec update` runs
- **THEN** nothing moves, no `migration` entry names the copy, and the link
  still resolves

### Requirement: A kept legacy copy is reported once

`cospec init` SHALL handle each legacy tool root once: the roots needing no
consent before it selects tools, then the selected tools' roots needing consent.
A copy a move kept in place SHALL appear in one receipt line and one `migration`
entry, as in `cospec update`. Before this change `init` reported a copy under a
root needing no consent twice.

#### Scenario: A differing copy under .kimi is reported once

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` differs from
  `.kimi-code/skills/openspec-propose/SKILL.md` and
  `cospec init --harness kimi,claude` and
  `cospec init --harness kimi,claude --json` run
- **THEN** the receipt has one
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/.` line and
  `migration` one `preserved-modified` entry for the copy
