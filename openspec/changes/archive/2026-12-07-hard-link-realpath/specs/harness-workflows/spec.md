# Spec Delta

## ADDED Requirements

### Requirement: A file with several hard links is judged by the name that reaches it

Every check of whether a path stays inside the project, is the same file as
another, or is where a link leads SHALL judge a file with more than one hard
link by the name the path reaches it under, never by another of its names,
however busy the machine is. A file with one link, a directory, and every path
the runtime names right at rest SHALL be judged as before, and a path SHALL be
refused only where the runtime refuses it.

#### Scenario: A hard link in the project is inside

- **GIVEN** `CLAUDE.md` carries a block a release wrote and is a hard link of a
  file outside the project
- **WHEN** `cospec init` or `cospec doctor` runs while other processes load the
  file system
- **THEN** `CLAUDE.md` is listed as kept because it has another hard link, every
  run, and the file outside the project is never written

#### Scenario: A link to an outside file is outside although it has a name inside

- **GIVEN** `mise.toml` is a symbolic link to a file outside the project, and
  that file also has a hard link inside the project
- **WHEN** `cospec init --gate` runs
- **THEN** `mise.toml` is refused as resolving outside the project, and the file
  outside is not written

#### Scenario: A legacy copy its destination links to stays

- **GIVEN** `.kimi-code` is a link to `.kimi`, and
  `.kimi/skills/openspec-propose/SKILL.md` is also a hard link of another file
- **WHEN** `cospec init --remove-opsx` runs
- **THEN** the copy is kept as the target of the link, as for a copy with one
  link

#### Scenario: A hard-linked file in a folder that may be searched but not read

- **GIVEN** a generated skill is a link into a folder of mode 311, and the file
  there has a second hard link
- **WHEN** `cospec update`, `cospec update --dry-run`, `cospec doctor` or
  `cospec init --json` runs
- **THEN** the skill is inside the project and is updated, as for a file with
  one link, and no command fails for it

#### Scenario: A link whose text is longer than a path may be once joined to its folder

- **GIVEN** a generated skill is a link whose relative text, joined whole to the
  folder that holds it, is longer than macOS lets a path be (1023 bytes), and
  the file it leads to has a second hard link
- **WHEN** `cospec update`, `cospec update --dry-run`, `cospec doctor` or
  `cospec init --json` runs
- **THEN** the skill is inside the project and is updated, as for a file with
  one link, and no command fails for it

#### Scenario: A link spelled in another case than the file on disk

- **GIVEN** `openspec/config.yaml` has a second hard link, and a link under
  `openspec/specs/` leads to it spelled `CONFIG.YAML`, on a case-insensitive
  volume
- **WHEN** `cospec sync-specs` runs
- **THEN** the link stays inside the tree it copies, and the specs are synced

#### Scenario: A link spelled under a folding JavaScript does not model

- **GIVEN** `openspec/config.yaml` has a second hard link, and a link under
  `openspec/specs/` leads to it spelled `conﬁg.yaml` (the ligature ﬁ), which a
  case-insensitive APFS volume opens as `config.yaml`
- **WHEN** `cospec sync-specs` runs
- **THEN** the link stays inside the tree it copies, and the specs are synced,
  as on a machine at rest before this change
