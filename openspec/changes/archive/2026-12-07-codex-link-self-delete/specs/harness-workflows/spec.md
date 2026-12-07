# Spec Delta

## ADDED Requirements

### Requirement: A legacy .codex/skills copy that is its replacement is not migrated

The `.codex/skills` migration SHALL skip a `SKILL.md` that is the same file as
its `.agents/skills` replacement, by real path once links resolve or through a
hard link. Such a copy SHALL NOT be removed, reported as migrated or kept,
counted as drift, or warned about by `doctor`. A separate legacy copy SHALL
still migrate, beside a linked one and under a `.codex/skills` that resolves
inside `.agents/skills`.

#### Scenario: .agents/skills links into .codex keeps the skills

- **WHEN** a project set up for codex has `.agents/skills` as a link to
  `../.codex/skills`, or `.agents` as a link to `.codex`, and `cospec update`
  runs
- **THEN** every `.agents/skills/cospec-*/SKILL.md` exists and is current, the
  receipt has no `Migrated` line, a second `cospec update` changes nothing, and
  `cospec update --check` exits 0 with `no drift`

#### Scenario: .codex/skills links to the .agents side

- **WHEN** `.codex/skills` is a link to `../.agents/skills`, or `.codex` a link
  to `.agents`, and `cospec update`, `cospec update --json`,
  `cospec update --dry-run` and `cospec doctor` run
- **THEN** no skill is removed, `migration` is empty, the plan lists no
  `legacy-layout` delete, and doctor reports no `legacy-layout` warning

#### Scenario: one linked skill beside real legacy copies

- **WHEN** `.codex/skills` holds an unmodified cospec copy of every skill and
  `.agents/skills/cospec-propose` (the folder or its `SKILL.md`) is a link to
  the `.codex/skills` copy, and `cospec update` runs
- **THEN** the other eleven copies are removed and reported as migrated,
  `cospec-propose` stays readable under both paths, and a second run changes
  nothing

#### Scenario: separate copies in a legacy root inside the shared root migrate

- **WHEN** a project set up for codex has its skills under `.codex/<skill>`,
  `.agents/skills` a link to `../.codex`, and a separate unmodified copy of
  every skill under `.codex/skills`, and `cospec update` runs
- **THEN** it prints
  `Migrated 12 skill file(s): .codex/skills -> .agents/skills`, no copy is left
  under `.codex/skills`, every `.agents/skills/cospec-*/SKILL.md` exists and is
  current, and a second `cospec update` changes nothing

#### Scenario: a hard-linked legacy copy stays

- **WHEN** `.codex/skills/cospec-propose/SKILL.md` is a hard link of
  `.agents/skills/cospec-propose/SKILL.md` and `cospec update` runs
- **THEN** both names stay, nothing is reported as migrated, and
  `cospec update --check` exits 0

### Requirement: A removal never takes a file this run generated

A removal of a file cospec no longer generates (an orphaned skill or command, a
home-scoped skill, a file a manifest record names) SHALL skip a file that is the
same file, by real path or hard link, as one the same run generated or found
current. It SHALL NOT be removed, reported, or counted as drift.

#### Scenario: delivery commands through a linked skills root

- **WHEN** `cospec init --harness claude,codex` has run, `.claude/skills` is
  then a link to `../.agents/skills`, the global config sets `delivery` to
  `commands`, and `cospec update` runs
- **THEN** every `.agents/skills/cospec-*/SKILL.md` exists and is current,
  nothing is reported as removed, and `cospec update --check` exits 0

### Requirement: A legacy-root move names a link loop

When a legacy-root move skips a file or a legacy root because its path is, or
runs through, a link loop, the stderr note SHALL say
`because <path> is, or runs through, a link loop`, naming the looping path. A
path that resolves outside the project SHALL keep the note
`because it resolves outside this project`.

#### Scenario: a looping destination folder

- **WHEN** `.agent/skills/openspec-explore/SKILL.md` holds an OpenSpec skill,
  `.agents/skills/openspec-explore` is a link to itself, and
  `cospec init --harness antigravity` runs
- **THEN** stderr says
  `cospec: skipping legacy .agent/skills/openspec-explore/SKILL.md migration because .agents/skills/openspec-explore/SKILL.md is, or runs through, a link loop`,
  and never that it resolves outside this project

### Requirement: A kept unedited release copy points at --remove-opsx

The `Left N file(s) in <legacy root>/ that differ from the copy in <new root>/`
line of `init` and `update` SHALL, when the leftover classification lists every
copy it counts as removable, say they are unedited files from an older OpenSpec
release and that `cospec init --remove-opsx` deletes them. Any other group (an
edited copy, a copy reached through a link, a store pointer repo) SHALL keep the
compare-and-delete line. `--json` SHALL be unchanged.

#### Scenario: an unedited release copy

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` holds an OpenSpec release's
  bytes, `.kimi-code/skills/openspec-propose/SKILL.md` differs, and
  `cospec update --check` runs
- **THEN** it prints
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/. It is an unedited file from an older OpenSpec release: cospec init --remove-opsx deletes it.`,
  and `cospec init --remove-opsx` then deletes the copy

#### Scenario: an edited copy keeps the old line

- **WHEN** the `.kimi/` copy was edited after OpenSpec wrote it and
  `cospec update --check` runs
- **THEN** it prints
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/. Nothing was overwritten — compare the two and delete the .kimi/ copy once you have kept anything you customized.`

#### Scenario: a copy reached through a link keeps the old line

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` is a link to a file holding
  an OpenSpec release's bytes, or its `openspec-propose` folder is a link, the
  `.kimi-code/` copy differs, and `cospec update` and `cospec init` run
- **THEN** each prints the compare-and-delete line, `init --json` does not list
  the copy as removable, and `cospec init --remove-opsx` keeps it

### Requirement: A link where an emptied folder is pruned stays

When a legacy move or the `.codex/skills` migration prunes a folder it emptied,
or one it expects to be empty, and that path is a link to a folder, the link
SHALL stay, whether the folder is empty, not empty, missing or outside the
project, and SHALL NOT be reported as a failure. A link to a regular file or to
a folder that cannot be listed keeps its existing failure.

#### Scenario: .codex/skills a link to an empty folder

- **WHEN** a project set up for codex has `.codex/skills` as a link to an empty
  folder, inside the project or out of it, and `cospec update` or
  `cospec init --harness codex` runs
- **THEN** it exits 0 with no `Failed:` line, the link and the folder stay, and
  every `.agents/skills/cospec-*/SKILL.md` stays
