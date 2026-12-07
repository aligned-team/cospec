# Spec Delta

## MODIFIED Requirements

### Requirement: A cleanup step or a read that fails is one file's failure

A removal, block strip, legacy move, or read of a managed file that fails for a
refused link, a permission or a path type SHALL be listed as a failure of that
file, with the receipt and `--json` document still printed; the file stays and
the rest of the run goes on. Only a failed write SHALL decide that cleanup is
skipped, and a failed read that decides what a run writes or keeps counts as
one. Any other error SHALL propagate.

#### Scenario: A refused removal does not hold the migration back

- **WHEN** `.claude/commands/cospec` links outside the project, delivery
  `skills` makes its files orphans, `.codex/skills/cospec-propose/` holds an
  unmodified cospec-authored `SKILL.md`, and `cospec update` runs
- **THEN** each refused orphan is listed under `Failed:`, the legacy skill is
  migrated, the receipt does not say `Cleanup skipped`, and the exit code is 1

#### Scenario: A cleanup step that cannot be made is a failure of its own file

- **WHEN** a `CLAUDE.md` block cannot be stripped under `--remove-opsx`, or a
  `.codex/skills` copy cannot be removed, or a legacy OpenSpec skill cannot be
  moved
- **THEN** the file stays, it is listed under `Failed:` and in the `--json`
  document, which is still printed, the other leftovers are still removed, and
  `cospec update --dry-run` foresees the failure

#### Scenario: A setup file that cannot be read is a failed file

- **WHEN** `.claude/settings.json` is a directory or cannot be read, or
  `mise.toml` is a directory under `--gate`, and `cospec init` runs
- **THEN** the file is listed under `Failed:` and in the `--json` document,
  which is still printed, and no merge is reported for it

#### Scenario: A read that decides a removal blocks nothing

- **WHEN** a `.codex/skills/cospec-explore/SKILL.md` copy is mode 000, an orphan
  cospec skill elsewhere is unmodified, and `cospec update` runs
- **THEN** the copy stays and is listed under `Failed:`, and the orphan that can
  be proven cospec's is still removed

## ADDED Requirements

### Requirement: An unreadable managed file is one file's failure in every command

Every read of a file cospec manages or measures SHALL answer an unreadable file
(`EACCES`, `EPERM`, a directory where the file belongs) as one failure of that
file, with its path and the errno's reason, in `update`, `update --check`,
`update --dry-run`, `init` and `doctor`, human and `--json`. The rest of the
report SHALL still print and no bare errno SHALL end the run.

#### Scenario: update --check lists an unreadable skill

- **WHEN** `cospec init --harness claude,cursor --yes --no-gate` ran,
  `cospec config set delivery skills` was set,
  `.claude/skills/cospec-explore/SKILL.md` is mode 000, and
  `cospec update --check` runs
- **THEN** the file is listed under `Failed:` with its path and reason, the
  receipt prints, the exit code is 1, and no line `cospec: EACCES` appears

#### Scenario: update --dry-run lists it in failures

- **WHEN** the same file is unreadable and `cospec update --dry-run --json` runs
- **THEN** one document is printed whose `failures` names the file, and the exit
  code is 1

#### Scenario: init lists it and goes on

- **WHEN** the same file is unreadable and
  `cospec init --harness claude,cursor --yes --no-gate` runs
- **THEN** the receipt and `--json` document print, `failed` names the file,
  every other file of both harnesses is written, and the exit code is 1

#### Scenario: A profile or a delivery changes nothing

- **WHEN** a global `profile` is set and a skill is mode 000
- **THEN** `update`, `update --check` and `update --dry-run` list it as in the
  plain case instead of ending on the installed-workflow read

### Requirement: update --check never reports no drift for a file it could not read

`cospec update --check` SHALL treat a managed file it could not read as not
verifiably current: it SHALL exit 1 and SHALL NOT print the `no drift` line
while any such file is listed under `Failed:`.

#### Scenario: A check with one unreadable file is not clean

- **WHEN** every other managed file is current, one command file is mode 000,
  and `cospec update --check` runs
- **THEN** the exit code is 1, the file is listed under `Failed:`, and the
  output does not say `no drift`

### Requirement: Doctor reports an unreadable managed file once

`cospec doctor` SHALL report a managed file it cannot read as one
`unreadable-file` ERROR per path, however many of its checks read the path, and
SHALL still print every other finding, listing the `unreadable-file` ERRORs
after the findings of its other checks. A file it could not read SHALL be left
out of the stale, mixed-version and dangling-reference checks.

#### Scenario: One finding for a file several checks read

- **WHEN** `.claude/commands/cospec/explore.md` is mode 000 and `cospec doctor`
  runs
- **THEN** exactly one `unreadable-file` ERROR names it, no `stale-harness` or
  `dangling-ref` finding names it, the other checks print, and the exit code is
  1

#### Scenario: The manifest is named by its permission

- **WHEN** `openspec/.cospec-manifest.json` is mode 000 and `cospec doctor` runs
- **THEN** an `unreadable-file` ERROR names it and no `manifest` finding says it
  is missing or unparseable

### Requirement: A read that decides what a run writes keeps cleanup from running

A failed read of a managed file that decides what a run writes or keeps
(detection, the installed set, the shared-root marker, the manifest, the file
being measured, the gate-adoption read) SHALL skip cleanup, as a failed write
does, and SHALL belong to no tool, so every tool's legacy copies stay in place.
A failed read that decides only whether one file is removed or moved, and a
detection read of an OpenSpec skill, whose name alone is the evidence, SHALL
block nothing.

#### Scenario: An unreadable skill blocks the removals

- **WHEN** a skill is mode 000, OpenSpec opsx files exist, and
  `cospec init --remove-opsx` runs
- **THEN** every opsx leftover still exists, the receipt says `Cleanup skipped`,
  and the exit code is 1

#### Scenario: An unreadable leftover candidate blocks nothing

- **WHEN** a folder under a scan root that the leftover scan walks is mode 000
  and `cospec init --remove-opsx` runs
- **THEN** it is listed under `Failed:`, the OpenSpec files that can be proven
  are removed, and the receipt does not say `Cleanup skipped`

#### Scenario: An unreadable OpenSpec home skill blocks nothing

- **WHEN** `~/.minimax/skills` holds only OpenSpec's skills, one of them mode
  000, a project leftover sits under `.claude/skills`, and
  `cospec init --remove-opsx` runs with no `--harness`
- **THEN** minimax-code is selected, the skill is listed once under `Failed:`,
  the project leftover is removed, and the receipt does not say
  `Cleanup skipped`

### Requirement: Detection counts an unreadable file as present

An unreadable cospec skill or command, a home-scoped skill, or a legacy-root
skill SHALL count as evidence that its harness is installed, so that harness
stays selected and the failure is reported. A path that a directory nothing may
search hides SHALL be no evidence, for a project row and a home-scoped row
alike, and one a manifest entry names SHALL be told as not measured.

#### Scenario: A harness whose only evidence is unreadable is still reported

- **WHEN** a harness holds one cospec skill that is mode 000 and
  `cospec update --check` runs
- **THEN** the harness is selected, the file is listed under `Failed:`, and the
  exit code is 1

#### Scenario: An unsearchable directory nothing names is not invented

- **WHEN** `.claude/` is mode 000 and no manifest entry lies under it
- **THEN** `cospec update --check` does not report a failure for it

#### Scenario: A home skills directory nothing may search selects nothing

- **WHEN** a minimax-code project's `~/.minimax/skills` is mode 000 and
  `cospec update` runs
- **THEN** minimax-code is not selected, nothing is written, and the exit code
  is 0, as it was before

#### Scenario: A tracked file behind an unsearchable directory is told, not guessed

- **WHEN** a gemini project's `.gemini` is mode 000 and
  `cospec update --check --json` runs
- **THEN** the exit code is 0, nothing is listed as failed, and `notMeasured`
  names `.gemini` once

### Requirement: An unreadable manifest is one failed file

When `openspec/.cospec-manifest.json` cannot be read, cospec SHALL list it as
one failed file, SHALL measure no frontmatter-less file against it (no sidecar
and no `preserved-foreign` outcome), SHALL NOT rewrite it, and SHALL skip
cleanup.

#### Scenario: No sidecars are written for an unreadable manifest

- **WHEN** the manifest is mode 000 and `cospec update` runs
- **THEN** the manifest is listed under `Failed:`, no `.cospec-new` file is
  written, the manifest is unchanged, and the exit code is 1

### Requirement: An unreadable shared-root marker leaves its root without a writer

When `.agents/skills/.cospec-target` cannot be read, cospec SHALL list it as a
failed file and SHALL render no project skills into that root for the run, write
no marker, and remove nothing from it. A marker that is a directory or a loop
SHALL stay no signal, as now.

#### Scenario: The writer is not guessed

- **WHEN** the marker names `agents`, is mode 000, and `cospec update` runs
- **THEN** it is listed under `Failed:`, no skill under `.agents/skills` is
  rewritten for another row, and the exit code is 1

### Requirement: A legacy copy that cannot be read stays and is listed

A `.codex/skills` copy, or an OpenSpec file under a legacy tool root, that
cannot be read for the migration SHALL stay in place, be listed against the path
that failed, and never be reported as moved, removed or preserved, even when the
migration is held back.

#### Scenario: An unreadable legacy skill is not migrated

- **WHEN** `.codex/skills/cospec-explore/SKILL.md` is mode 000 and
  `cospec update` runs
- **THEN** the file stays, is listed under `Failed:`, and `.agents/skills` is
  written as usual

### Requirement: Containment reads an unresolvable path as unreadable

The containment check SHALL NOT read a path it cannot resolve for a permission
as outside the project. A walk SHALL list such a directory as unreadable, with
the same outcome on every platform. A root config file or `openspec/AGENTS.md`
that the leftover scan cannot resolve or read SHALL never be skipped in silence:
the scan keeps it as `unreadable` or lists it, as the leftover scan's own rules
decide.

#### Scenario: An unreadable CLAUDE.md is never skipped in silence

- **WHEN** `CLAUDE.md` carries an OpenSpec block, is mode 000, and
  `cospec init --remove-opsx --json` runs
- **THEN** it is not changed, and it is listed in `failed` (Linux, exit 1) or
  kept in `opsx.kept` with the reason `unreadable` (macOS, where its real path
  cannot be taken, exit 0)

### Requirement: A scan root that is not a directory holds nothing

A scan root that is a regular file SHALL be treated as absent by every walk, and
a directory a walk cannot list SHALL be reported as unreadable, by `doctor`'s
walks and `init`'s leftover scan alike.

#### Scenario: A file where .claude belongs does not end doctor

- **WHEN** `.claude` is a regular file and `cospec doctor` runs
- **THEN** the report prints with no error from the walks and no finding for the
  file as a scan root

### Requirement: An unreadable mise.toml is a failed gate-adoption read

When `cospec init` runs without `--gate` or `--no-gate` and `mise.toml` cannot
be read, it SHALL list `mise.toml` as a failed setup file and exit 1, instead of
treating the gate as not adopted. A `mise.toml` that does not parse SHALL stay
not adopted.

#### Scenario: An unreadable mise.toml is listed

- **WHEN** `mise.toml` is mode 000 and `cospec init --harness claude --yes` runs
  without a gate flag
- **THEN** `mise.toml` is listed under `Failed:` and the exit code is 1

### Requirement: Only the expected read errnos are isolated

A read of a managed file that fails for an errno other than `EACCES`, `EPERM`,
`EISDIR` or an absence (`ENOENT`, `ENOTDIR`, a loop) SHALL answer as the code it
replaced answered. Where an `existsSync` gated the read, the file SHALL be not
there, as `existsSync` answered every failure. Where nothing gated it (the
shared-root marker, a root config file), the error SHALL propagate.

#### Scenario: A gated read of an over-long link target is an absence, as before

- **WHEN** a path that detection, the installed set, the manifest, the
  `.codex/skills` migration, a walk's root or the gate-adoption read tests for
  is a link whose target name is over-long, so a read of it fails with
  `ENAMETOOLONG`
- **THEN** the file is not there, as it was before this change, and the run
  neither lists a failure nor ends with that error

#### Scenario: An ungated read of an over-long link target still propagates

- **WHEN** the shared-root marker or a root config file is a link whose target
  name is over-long
- **THEN** the run ends with that error rather than listing a failure

### Requirement: A plan never calls a file it could not measure current

`cospec update --check` and `cospec update --dry-run` SHALL list a file they
could not read as a failure and exit 1, a Copilot cloud file included, which a
real `update` only warns about. A plan with no change to list and a failure
SHALL NOT say that managed files are up to date.

#### Scenario: A check over an unreadable cloud file fails

- **WHEN** the Copilot cloud workflow is mode 000, or a directory above it
  nothing may search, whether cloud files are written or removed, and
  `cospec update --check` or `--dry-run` runs
- **THEN** the file is listed under `Failed:` (`failures` in the dry run's
  `--json`), the exit code is 1, and the output does not say `no drift`

#### Scenario: A dry run with only a failure does not claim a clean tree

- **WHEN** a skill is mode 000 and every other file is current and
  `cospec update --dry-run` runs
- **THEN** the output does not say `up to date` and names the file under
  `Failures:`

### Requirement: A path is listed once however many reads and moves meet it

`update`, `update --check`, `update --dry-run` and `init` SHALL list a path once
in `Failed:`, `failed` and `failures`, however many of the reads and legacy
moves of one run met it.

#### Scenario: One unreadable file two moves name

- **WHEN** an unreadable OpenSpec skill is the destination of one legacy move
  and the file another read meets, and `cospec update --check --json` runs
- **THEN** `failed` holds one entry for it

#### Scenario: Init lists an unreadable skill once under a profile

- **WHEN** the profile leaves apply out, the delivery is `skills`,
  `.claude/skills/cospec-apply-change/SKILL.md` is mode 000, and
  `cospec init --harness claude --yes --json` runs
- **THEN** `failed` names that path once

### Requirement: Doctor does not guess about a file behind a directory nothing may search

`cospec doctor` SHALL tell a directory above a file canon names, or above a
skill a reference names, that nothing may search as one `unreadable-file` ERROR
for the directory, and SHALL NOT report the file as missing, a workflow as one
`update` would install, or a reference to it as dangling.

#### Scenario: A skill directory that nothing may search

- **WHEN** `.claude/skills/cospec-explore` is mode 000, or a home skill
  directory such as `~/.minimax/skills/cospec-explore` is, and `cospec doctor`
  runs
- **THEN** one `unreadable-file` ERROR names the directory, and no
  `schema-missing` or `installed-workflows` finding names the skill

#### Scenario: A reference to a skill behind such a directory

- **WHEN** `.claude/skills/cospec-apply-change` is mode 000 under delivery
  `skills` and `cospec doctor` runs
- **THEN** no `dangling-ref` finding is reported for the skills that name
  `/cospec:apply`

### Requirement: What cospec could not measure changes nothing it can measure

A path that a directory nothing may search hides SHALL be neither there nor
absent, current or created. For everything a run can measure, what `update`,
`update --check`, `update --dry-run` and `init` write, create, rewrite, remove
or move, their exit codes, and `doctor`'s findings SHALL be what they are when
such a path reads as absent, except as the requirements below tell what could
not be measured.

#### Scenario: A hidden surface creates nothing in the readable one

- **WHEN** the global profile installs five workflows, the delivery is `both`, a
  claude project holds those five, `.claude/skills` or `.claude/commands/cospec`
  is mode 000, and `cospec update` or `cospec init` runs
- **THEN** no file is created or rewritten in the other surface, the five files
  below the hidden directory are listed as failed, and the exit code is 1

#### Scenario: A skill folder nothing may search does not make its siblings drift

- **WHEN** the global delivery is `skills`, `.claude/skills/cospec-apply-change`
  is mode 000, and `cospec doctor` runs
- **THEN** one `unreadable-file` ERROR names the directory and no `drift`
  finding names any other skill

### Requirement: Nothing is rendered from a guess about a workflow

A directory SHALL NOT prove that a workflow is installed, whatever it is called.
A workflow none of whose files the run could read SHALL NOT be rendered, so
nothing of it is written in any surface, and a file whose text depends on
whether it is installed SHALL be left as it is and told as not measured.

#### Scenario: A skill that names a hidden workflow is left as it is

- **WHEN** the global profile installs `explore` alone, the delivery is
  `skills`, a claude project holds every skill,
  `.claude/skills/cospec-apply-change` is mode 000, and `cospec update` runs
- **THEN** no skill is rewritten, `cospec-explore/SKILL.md` and the other skills
  that name apply are listed under `Not measured`, and the exit code is 0, while
  `cospec update --check` exits 1

### Requirement: A plan and a removal take no guess about a hidden path

`update --check` and `--dry-run` SHALL list a hidden file they would write as a
failure and plan nothing for it. A removal of a hidden path SHALL NOT be made,
SHALL keep its manifest record, and SHALL NOT fail the run.

#### Scenario: A plan over an unsearchable directory plans nothing for the file

- **WHEN** `.claude/skills/cospec-explore` is mode 000 and
  `cospec update --check --json` or `--dry-run --json` runs
- **THEN** the file is listed as failed, exit code 1, and no `files` entry or
  `changes` entry names it as created or added

#### Scenario: A prune behind an unsearchable directory keeps its record

- **WHEN** a gemini project is switched to delivery `skills`, `.gemini/commands`
  is mode 000, and `cospec update` runs
- **THEN** no tracked command is removed or listed as failed, the manifest still
  records each of them, `.gemini/commands` is listed once under `Not measured`,
  and the exit code is 0

### Requirement: What could not be measured is told once and fails nothing

What could not be measured SHALL be told once, under `Not measured` and as a
`notMeasured` array in `--json` present only when non-empty, and by `doctor` as
one `unreadable-file` ERROR per directory. It SHALL block no cleanup and change
no exit code, except that `update --check` SHALL exit 1 for a file left as it is
that would have changed, and a directory below a scan root that `init`'s
leftover scan cannot list SHALL be that scan's failure.

#### Scenario: Doctor keeps the workflows update would install

- **WHEN** no profile is set, a claude project was initialised with
  `--profile core`, `.claude/commands/cospec` is mode 000, and `cospec doctor`
  runs
- **THEN** the `installed-workflows` INFO names the six workflows the project
  lacks, one `unreadable-file` ERROR names `.claude/commands/cospec`, and no
  `schema-missing` or `drift` finding names a skill

#### Scenario: Init's leftover scan lists a folder it cannot list

- **WHEN** a claude project's `.claude/skills/cospec-onboard` is mode 000 under
  delivery `skills` and a profile that leaves onboard out, and
  `cospec init --harness claude --yes` runs
- **THEN** `init` lists `.claude/skills/cospec-onboard` under `Failed:` and
  exits 1, while `cospec update` tells it under `Not measured` and exits 0

### Requirement: A legacy copy a hidden directory holds is not measured

A `.codex/skills` copy or an OpenSpec file under a legacy tool root that a
directory nothing may search hides SHALL NOT be moved, removed, reported as a
leftover or listed as a failure, and SHALL be told once as not measured. An
OpenSpec skill in a home skills directory or a global OpenSpec prompt that such
a directory hides SHALL NOT be told as not measured: it is a leftover candidate,
which the leftover scan decides.

#### Scenario: An empty folder nothing may search in .codex/skills

- **WHEN** a codex project holds an empty `.codex/skills/cospec-explore` mode
  000 and `cospec update`, `update --check` or `update --dry-run` runs
- **THEN** each exits 0, says nothing is out of date, and lists
  `.codex/skills/cospec-explore` under `Not measured`, and no file changes

#### Scenario: A hidden legacy tool-root file is not moved

- **WHEN** `.kimi/skills/openspec-explore` is mode 000 in a kimi project and
  `cospec update` runs
- **THEN** nothing moves, nothing fails, and the folder is listed under
  `Not measured`

#### Scenario: A hidden folder under a project's skills base is told whatever its name

- **WHEN** a claude project's `.claude/skills/openspec-explore` is mode 000 and
  `cospec update`, `update --check` or `update --dry-run` runs
- **THEN** each exits 0 and lists `.claude/skills/openspec-explore` under
  `Not measured`, and no file changes

#### Scenario: A hidden OpenSpec home skill is the leftover scan's

- **WHEN** a minimax-code project's `~/.minimax/skills/openspec-explore` is mode
  000 and `cospec update`, `cospec init` or `cospec doctor` runs
- **THEN** no `Not measured` entry and no `unreadable-file` finding names it,
  `cospec init` keeps it as `unreadable`, and `cospec doctor` reports it as an
  `opsx-leftover-kept` WARNING

### Requirement: A legacy copy goes only once its replacement is written

A `.codex/skills` copy SHALL be removed only when its replacement is on disk and
current after the run. A copy whose replacement is held SHALL stay. A copy kept
because the run left no current copy of it in `.agents/skills` SHALL be told as
such, never as a file that differs from a copy there, and its `--json`
`migration` entry SHALL carry `noReplacement: true`.

#### Scenario: A held replacement keeps its copy

- **WHEN** the profile installs `explore` alone, a codex project holds an
  unmodified `.codex/skills/cospec-explore/SKILL.md` and no
  `.agents/skills/cospec-explore/SKILL.md`, `.agents/skills/cospec-apply-change`
  is mode 000, and `cospec update` runs
- **THEN** neither file is written or removed, and the replacement is listed
  under `Not measured`

#### Scenario: A kept copy with no replacement is not said to differ

- **WHEN** a codex project holds
  `.codex/skills/cospec-retired-workflow/SKILL.md` carrying cospec's provenance,
  a workflow this cospec does not render, and `cospec update` runs
- **THEN** the copy stays, the receipt says
  `Left 1 file(s) in .codex/skills that have no current copy in .agents/skills this run`
  and names it, and its `migration` entry is
  `{path, outcome: "preserved-modified", noReplacement: true}`

#### Scenario: A kept copy that differs keeps its line

- **WHEN** a codex project's `.codex/skills/cospec-explore/SKILL.md` was edited
  and `.agents/skills/cospec-explore/SKILL.md` is current, and `cospec update`
  runs
- **THEN** the receipt says
  `Left 1 file(s) in .codex/skills that differ from the copy in .agents/skills`,
  as before, and the `migration` entry has no `noReplacement` key

### Requirement: A held file keeps the findings that do not depend on the guess

For a held file, a plan and `doctor` SHALL report the outcome every text the
file could have been given agrees on (missing, edited, foreign, or different
from all of them) with its own label, and only a file whose outcome depends on
the unknown workflow SHALL be left unreported. `update` SHALL still write
nothing for a held file.

#### Scenario: A hand-edited held file is still drift

- **WHEN** the profile installs `explore` alone, the delivery is `skills`,
  `.claude/skills/cospec-propose/SKILL.md` is hand-edited,
  `.claude/skills/cospec-apply-change` is mode 000, and `cospec doctor` and
  `cospec update --check` run
- **THEN** doctor reports `drift` for the propose skill as hand-edited,
  `--check` lists it as `preserved-modified`, and `cospec update` writes no
  sidecar for it

#### Scenario: A missing held file is still missing

- **WHEN** propose stays installed through its command, its skill is deleted,
  `.claude/skills/cospec-apply-change` is mode 000 under a profile of `explore`,
  and `cospec doctor` runs
- **THEN** doctor reports `schema-missing` for the propose skill

### Requirement: A read that decides what a run writes holds the legacy moves that run before generation

When a read that decides what a run writes (detection, the installed set, the
manifest, the shared-root marker, the gate-adoption read) fails, `update` and
`init` SHALL move no legacy tool root, whether the move would run before or
after generation, plan it and tell it as withheld, and print no `Migrated` line
for it. The plan SHALL cover only the roots the run would have moved, each once,
and read no other.

#### Scenario: An unreadable manifest keeps a renamed tool's root where it is

- **WHEN** `.kimi/skills/openspec-explore/SKILL.md` exists, the manifest is mode
  000, and `cospec update` runs, then the permission is restored and it runs
  again
- **THEN** the first run lists the manifest, says `Cleanup skipped`, prints no
  `Migrated` line and leaves the file in `.kimi`, and the second run moves it

#### Scenario: A held init reads no consent-gated root of a tool it does not set up

- **WHEN** `.windsurf/skills/openspec-apply-change/SKILL.md` is mode 000 beside
  a different `.devin/skills/openspec-apply-change/SKILL.md`, the manifest is
  mode 000, and `cospec init --harness claude --yes` runs
- **THEN** `Failed:` and `--json` `failed` list the manifest alone, `migration`
  is empty, and every file under `.windsurf` stays where it is

#### Scenario: A held init tells a selected consent-gated root once

- **WHEN** the same project runs `cospec init --harness devin --yes`
- **THEN** `Failed:` and `--json` `failed` list the manifest and the unreadable
  copy once each, the receipt says `Cleanup skipped` once and prints no
  `Migrated` line, and `migration` is empty
