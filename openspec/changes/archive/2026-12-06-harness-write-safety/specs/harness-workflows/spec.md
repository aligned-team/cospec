# Spec Delta

## ADDED Requirements

### Requirement: Generated writes and pruning stay inside the project

`cospec init` and `cospec update` SHALL NOT write a generated file or sidecar,
nor remove an orphaned generated file, through a path that resolves outside the
project, checked by realpath immediately before each write and delete. A link
that resolves inside the project is followed; a path that cannot be proven
confined is refused, and a link loop is refused as a loop. The receipt and
`--json` SHALL report only what was written.

#### Scenario: A symlinked workflows folder outside the project is never written

- **WHEN** `.clinerules/workflows` is a symlink to a directory outside the
  project and `cospec init --harness cline` runs
- **THEN** nothing is created in the target directory, each refused path is
  listed under `Failed:` and in the `failed` array, and the exit code is 1

#### Scenario: Orphan pruning never deletes through a link

- **WHEN** a project's `.clinerules/workflows` links outside the project to a
  directory holding `cospec-*.md` files and `cospec update` runs under delivery
  `skills`
- **THEN** every file in the target directory still exists afterward

#### Scenario: A link back inside the project is followed

- **WHEN** a harness directory is a symlink to another directory inside the
  project and `cospec init` runs
- **THEN** the generated files are written through the link

#### Scenario: A link to a directory that cannot be read is refused

- **WHEN** `.clinerules/workflows` or `.claude/skills` is a symlink to a
  directory outside the project that the process may search and write but not
  read, and `cospec init` runs
- **THEN** nothing is written there and each path under the link is listed under
  `Failed:` as resolving outside the project

#### Scenario: A link loop is refused as a loop

- **WHEN** `.cursor` is a symlink to itself and `cospec init --harness cursor`
  runs
- **THEN** each path under it is listed under `Failed:` as running through a
  link loop, the other selected tools are written, and the exit code is 1

#### Scenario: A link loop is the same refusal in a plan and a run

- **WHEN** the manifest, a home-scoped skill folder, the GitHub Copilot cloud
  workflow folder or the shared skills root's `.cospec-target` marker is a link
  to itself and `cospec update --check`, `cospec update --dry-run`,
  `cospec update` or `cospec init` runs
- **THEN** no mode ends with a bare errno, every mode that would write there
  lists the path as running through a link loop and exits 1, and a plan writes
  nothing

#### Scenario: doctor names a refused path as refused

- **WHEN** a managed file's folder links outside the project, or loops, and
  `cospec doctor` runs
- **THEN** it reports a `refused-path` ERROR whose message says the path is
  refused and exits 1, while a Copilot cloud-agent file that links out is a
  `refused-path` WARNING, as `update` only warns about it

#### Scenario: The gate files are written inside the project only

- **WHEN** `hk.pkl` is a dangling link, or `mise.toml` a link to a file outside
  the project, and `cospec init --gate` runs
- **THEN** nothing is written outside the project, both paths are listed under
  `Failed:`, and the receipt and `--json` do not report them as written

#### Scenario: A refused file is not reported as written

- **WHEN** `.claude` or `openspec/` is a symlink to a directory outside the
  project and `cospec init --harness claude` runs
- **THEN** the receipt prints no `Permissions: merged` line and no `Schemas:`
  line, and `--json` carries `settings: null`

### Requirement: A failed tool setup removes nothing in that run

When a file of a `cospec init` or `cospec update` run fails to write, however it
fails, that run SHALL remove no leftover OpenSpec file, strip no block, and
prune no orphaned or tracked generated file, and the receipt SHALL say cleanup
was skipped. This is decided before any removal, the manifest's writability
included. The legacy moves after generation SHALL still run for each tool that
set up, and for none that failed. A refused removal does not block the run's
other removals.

#### Scenario: Failed writes keep the opsx leftovers

- **WHEN** a harness directory is not writable, OpenSpec opsx files exist, and
  `cospec init --remove-opsx` runs
- **THEN** every opsx leftover still exists, the failures are listed, and the
  exit code is 1

#### Scenario: A clean rerun removes them

- **WHEN** the directory is made writable and the same command runs again
- **THEN** the leftovers are removed and the exit code is 0

#### Scenario: A refused setup file keeps the opsx leftovers

- **WHEN** `.claude/settings.json` is a dangling link, OpenSpec opsx files
  exist, and `cospec init --harness claude --remove-opsx` runs
- **THEN** the refusal is listed, every opsx leftover still exists, the receipt
  says `Cleanup skipped`, and the exit code is 1

#### Scenario: A tool that set up still moves its legacy copies

- **WHEN** `.codex/skills` holds an OpenSpec skill, `.claude` is a link outside
  the project, and `cospec init --harness codex,claude` runs
- **THEN** claude's files are listed under `Failed:`, codex's legacy skill is
  moved as the pinned binary moves it, and the exit code is 1

#### Scenario: A failed tool keeps its own legacy copies

- **WHEN** the shared `.agents/skills` root cannot be written and
  `.codex/skills` holds an OpenSpec skill
- **THEN** the legacy skill stays in place and the receipt says
  `Cleanup skipped`

#### Scenario: Any refused file of the setup keeps the orphans

- **WHEN** delivery `skills` makes every command file an orphan, and the run
  meets one refused file: a dangling `.claude/settings.json`, an `hk.pkl` that
  is a link out under `--gate`, an `openspec/specs` that is a link out
  (`cospec init`), or a manifest that is a link out (`cospec update`)
- **THEN** every orphan stays, the refusal is listed, the receipt says
  `Cleanup skipped`, and the exit code is 1

#### Scenario: A permission or path-type error in a setup write is a failed file

- **WHEN** `cospec init` meets a read-only `.claude/settings.json`, a read-only
  `mise.toml` under `--gate`, an `openspec/` that cannot be written, or a
  `.claude` that is a regular file
- **THEN** the file is listed under `Failed:` and in the `--json` document,
  which is still printed, the other tools still set up, nothing is removed where
  something would have been, and the receipt says `Cleanup skipped`

#### Scenario: A refused Copilot cloud file fails the tool at init, not at update

- **WHEN** `.github/agents` is a link out of the project, OpenSpec opsx files
  exist, and
  `cospec init --harness github-copilot --copilot-cloud --remove-opsx` runs
- **THEN** the refusal is listed under `Failed:`, no opsx leftover is removed,
  the receipt says `Cleanup skipped`, and the exit code is 1; `cospec update`
  meets the same refusal with one warning, as the pinned binary does, and exits
  0

#### Scenario: A plan foresees the write a permission refuses

- **WHEN** a harness directory cannot be written and `cospec update --dry-run`
  or `--check` runs where a real run would prune orphans
- **THEN** the plan lists the failure and no removal, says the cleanup would be
  skipped, and exits 1 as the run does

#### Scenario: A manifest that cannot be written keeps every removal back

- **WHEN** `openspec/` cannot be written while its folders can, and
  `cospec init --remove-opsx` runs with OpenSpec opsx files present, or
  `cospec update` runs where delivery `skills` makes every command file an
  orphan
- **THEN** the manifest is listed under `Failed:` by its own name, no opsx
  leftover and no orphan is removed, the receipt says `Cleanup skipped`, the
  exit code is 1, and `cospec update --dry-run` and `--check` foresee the same
  failure and exit 1

### Requirement: The manifest is probed whole and left alone when it is current

Whether the manifest can be written SHALL be asked of its folder and of the file
itself, so a directory or an immutable file where it belongs is a failed write
known before any removal. A manifest whose bytes already equal the run's SHALL
NOT be written, checked or probed.

#### Scenario: A manifest the file system already refuses is known before any removal

- **WHEN** the manifest path is a directory, or the manifest is an immutable
  file the run has to rewrite, delivery `skills` makes every command file an
  orphan, `.codex/skills` holds an OpenSpec skill, and `cospec update` runs
- **THEN** the manifest is listed under `Failed:`, every orphan and the legacy
  skill stay, the receipt says `Cleanup skipped`, no staging file is left, and
  `cospec update --dry-run` and `--check` foresee the failure and exit 1

### Requirement: A manifest that fails although its probe passed stops the cleanup that follows

A manifest write that fails although its probe passed (an ACL that denies
replacing it, a race) SHALL leave the removals already made in place, SHALL hold
every removal and legacy move that follows it, the `.codex/skills` migration
included, and the receipt SHALL say cleanup stopped; its staging file SHALL NOT
be left behind.

#### Scenario: A manifest write the probe cannot foresee stops the cleanup that follows

- **WHEN** an ACL keeps the manifest, which the run has to rewrite, from being
  replaced, delivery `skills` makes every command file an orphan,
  `.codex/skills` holds an OpenSpec skill and a cospec skill, and
  `cospec update` runs
- **THEN** the orphans are pruned as before, the manifest is listed under
  `Failed:`, the legacy skill and the cospec skill stay, the receipt says
  `Cleanup stopped`, no staging file is left, and the exit code is 1

### Requirement: A cleanup step or a read that fails is one file's failure

A removal, block strip, legacy move, or read of a setup file that fails for a
refused link, a permission or a path type SHALL be listed as a failure of that
file, with the receipt and `--json` document still printed; the file stays and
the rest of the run goes on. Only a failed write SHALL decide that cleanup is
skipped. Any other error SHALL propagate.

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

### Requirement: A refused cloud removal guard or linked .codex/skills copy blocks nothing

A refused Copilot cloud removal guard under `cospec init` is a removal that
could not be made: it SHALL be listed and SHALL NOT block cleanup or fail the
GitHub Copilot setup. A `.codex/skills` copy that resolves outside the project
SHALL be refused and listed like any other removal, never skipped with a note.

#### Scenario: A refused cloud removal guard under init blocks nothing

- **WHEN** OpenSpec opsx files exist,
  `.github/workflows/copilot-setup-steps.yml` is a directory, and
  `cospec init --harness github-copilot,claude --no-copilot-cloud --remove-opsx`
  runs
- **THEN** the path is listed under `Failed:`, the leftovers are removed, the
  receipt does not say `Cleanup skipped`, and the exit code is 1

#### Scenario: A .codex/skills copy behind a link out of the project is refused

- **WHEN** `.codex/skills` links outside the project and holds an unmodified
  cospec-authored `SKILL.md`, and `cospec update` runs
- **THEN** the file is listed under `Failed:` as refused, nothing outside the
  project is deleted, the receipt does not say it migrated, and the exit code is
  1

### Requirement: A refused config.yaml is skipped as the binary skips it

A refused or unwritable `openspec/config.yaml` SHALL be skipped and reported, as
the pinned binary skips it, without failing the run or blocking cleanup, unless
`--language` needs it.

#### Scenario: A refused config.yaml is skipped

- **WHEN** `openspec/config.yaml` is a dangling link out of the project,
  OpenSpec opsx files exist, and `cospec init --remove-opsx` runs without
  `--language`
- **THEN** nothing is written outside the project, the receipt says
  `Config:  skipped` with the reason and `--json` carries it as
  `config.skipped`, no failure is listed, the leftovers are removed, and the
  exit code is 0, as the pinned binary skips it; with `--language` the run is
  refused before any write, as the binary refuses it

### Requirement: update --check counts an unwritable Copilot cloud file as drift

`cospec update --check` SHALL count a Copilot cloud file the run needs and
cannot write as drift, while the real `cospec update` keeps the binary's warning
and exit code. It SHALL count a managed Copilot cloud file the run would remove
(the files opted out, the tool dropped) and cannot remove, for a refused link or
a failed probe, as drift the same way.

#### Scenario: A Copilot cloud file update cannot write is drift for --check

- **WHEN** `.github/workflows/copilot-setup-steps.yml` is missing, the Copilot
  cloud files are opted in, `.github/workflows` cannot be written or links out
  of the project, and `cospec update --check` runs
- **THEN** it lists the file as one that would be created and exits 1; the real
  `cospec update` prints the one warning and exits 0

#### Scenario: A Copilot cloud file update cannot remove is drift for --check

- **WHEN** the managed `.github/workflows/copilot-setup-steps.yml` is on disk,
  `githubCopilot.cloudAgent` is `false`, `.github/workflows` cannot be written
  or links out of the project, and `cospec update --check` runs
- **THEN** it lists the file as one that would be removed and exits 1,
  `cospec update --dry-run` lists the deletion beside the failure, and the real
  `cospec update` prints the one warning, keeps the file and exits 0

### Requirement: A plan names the change a refused or unwritable file needs

Wherever a write or a removal of any managed class (a generated file, a sidecar,
a tracked or orphaned file, a Copilot cloud file, a legacy move, the
`.codex/skills` migration) is refused for leaving the project or fails the
writability probe, `cospec update --check` SHALL still name the outcome the run
would have and exit 1, and `cospec update --dry-run` SHALL list the change
beside the failure.

#### Scenario: A refused write and a refused removal are still planned

- **WHEN** a generated skill is missing and its folder links out of the project,
  or delivery `skills` makes a command an orphan and its folder cannot be
  written, and `cospec update --check` and `cospec update --dry-run --json` run
- **THEN** `--check` lists the skill as created, or the command as removed,
  beside the failure and exits 1, and the dry run lists the same change and the
  failure and exits 1

### Requirement: An up-to-date file is never written or probed

A managed file that is already up to date, the manifest included, SHALL NOT be
written, checked or probed, so a read-only checkout with nothing to change SHALL
pass `cospec update --check` and `--dry-run`, and `cospec update` SHALL exit 0
there. A manifest that differs from the run's only in CRLF line endings or a
leading BOM SHALL count as up to date.

#### Scenario: A read-only checkout with nothing to change passes

- **WHEN** every managed file and the manifest are current, every folder and
  file of the project is read-only, and `cospec update --check`,
  `cospec update --dry-run` and `cospec update` run
- **THEN** `--check` prints `no drift` and exits 0, the dry run lists no change
  and no failure and exits 0, the run exits 0, and nothing on disk changes

#### Scenario: A CRLF and BOM checkout of the manifest is current

- **WHEN** the manifest is converted to CRLF and gains a leading BOM with no
  other change, `openspec/` is read-only, and `cospec update --check`,
  `cospec update --dry-run` and `cospec update` run
- **THEN** each exits 0 with no failure, and the manifest is not rewritten

### Requirement: A plan counts the manifest only where it holds something back

`cospec update --check` and `--dry-run` SHALL consult whether the manifest can
be written only when a removal (an orphan, a manifest-tracked file, a Copilot
cloud file), the `.codex/skills` migration or a legacy move after generation is
pending; when none is, a manifest the run cannot write SHALL NOT change the
plan's exit code or output. A real `cospec update` or `cospec init` that has to
write a manifest it cannot write SHALL list it under `Failed:` and exit 1.

#### Scenario: A manifest-only difference keeps the writable verdict

- **WHEN** the manifest still records the files of a harness folder deleted by
  hand, or an older cospec stamped it, nothing else differs, `openspec/` is
  read-only or the manifest links out of the project, and
  `cospec update --check` and `cospec update --dry-run` run
- **THEN** `--check` prints `no drift` and exits 0, the dry run lists no change
  and no failure and exits 0, and `cospec update` lists the manifest under
  `Failed:` and exits 1

#### Scenario: A pending removal makes the plan count the manifest

- **WHEN** the same manifest cannot be written and an orphaned cospec command is
  also present, and `cospec update --check` and `cospec update --dry-run` run
- **THEN** both list the manifest as a failure, plan no removal, say the cleanup
  would be skipped, and exit 1

### Requirement: A legacy root needing no consent moves before generation for any harness

Before generation, cospec SHALL also move each legacy root that needs no consent
for a harness that is not selected, as the pinned binary's `init` and `update`
move every such root with no tool list.

#### Scenario: Kimi's legacy root moves when only claude is selected

- **WHEN** `.kimi/skills/` holds OpenSpec's skills and
  `cospec init --harness claude` runs
- **THEN** they are now under `.kimi-code/skills/` and `.kimi/` is gone, as
  after the pinned binary's `init --tools claude`

### Requirement: Content equivalence ignores CRLF and a BOM

A generated file whose content differs from the current render only in CRLF line
endings or a leading BOM SHALL be treated as unedited: it is updated or left
alone by its stamp, never `preserved-modified`, and no `.cospec-new` sidecar is
written for it.

#### Scenario: A CRLF checkout of an unedited skill is unedited

- **WHEN** a generated `SKILL.md` is converted to CRLF with no other change and
  `cospec update` runs
- **THEN** its outcome is not `preserved-modified` and no `.cospec-new` file
  exists

#### Scenario: A BOM alone is not an edit

- **WHEN** a generated frontmatter-less command file gains a leading BOM and
  `cospec update` runs
- **THEN** its outcome is not `preserved-modified` and no sidecar is written

#### Scenario: A real edit under CRLF is still preserved

- **WHEN** a CRLF-converted generated skill also has a line of the user's text
  added and `cospec update` runs
- **THEN** its outcome is `preserved-modified`

## MODIFIED Requirements

### Requirement: Legacy .codex/skills installs are migrated non-destructively

cospec SHALL migrate `.codex/skills/cospec-*` to `.agents/skills` after the
replacement is written, removing only a `SKILL.md` whose replacement was
rendered and that still matches its stamped `contentHash` (or with `--force`),
pruning with `rmdir`-if-empty, never `.codex/`, and not in a run where codex or
a write under `.agents/skills` failed. A remaining legacy layout SHALL be drift.
`init`/`update --json` SHALL carry a top-level `migration` array.

#### Scenario: an untouched legacy skill is removed

- **WHEN** `cospec update` runs in a repo whose `.codex/skills/cospec-propose/`
  holds an unmodified cospec-authored `SKILL.md`
- **THEN** that file is removed, its directory is pruned, the replacement under
  `.agents/skills/cospec-propose/` exists, and the receipt reports the migration

#### Scenario: a hand-edited legacy skill survives

- **WHEN** the legacy `SKILL.md` no longer matches its stamped `contentHash`
- **THEN** it is left on disk, reported as preserved with instructions to
  compare and re-run with `--force`, and the generated replacement is unchanged

#### Scenario: foreign files and .codex/rules are never touched

- **WHEN** `.codex/skills/` also contains a skill cospec did not author and a
  stray user file
- **THEN** neither is removed or reported, `.codex/skills/` is not pruned, and
  `.codex/rules/cospec.rules` and `.codex/` survive

#### Scenario: a remaining legacy layout is drift

- **WHEN** `cospec doctor` and `cospec update --check` run against a repo that
  still holds a legacy `.codex/skills` install
- **THEN** doctor reports a `legacy-layout` WARNING naming each legacy path and
  `cospec update --check` exits 1; after `cospec update` both are clean

#### Scenario: a preserved file keeps its replacement generated

- **WHEN** a hand-edited legacy file is preserved during migration
- **THEN** its freshly generated `.agents/skills` replacement is not overwritten
  with legacy content, and a legacy file cospec did not author is neither
  touched nor reported

#### Scenario: doctor reports legacy files, not canon drift

- **WHEN** `cospec doctor` finds a remaining legacy file
- **THEN** it reports one `legacy-layout` WARNING per file rather than
  describing it as canon drift

#### Scenario: check and dry-run compute outcomes without writing

- **WHEN** `cospec update --check` or `--dry-run` runs with a legacy install
- **THEN** every migration outcome is computed and the disk is untouched

#### Scenario: a failed write under the shared root keeps the legacy skill

- **WHEN** a file under `.agents/skills` cannot be written and
  `.codex/skills/cospec-propose/` holds an unmodified cospec-authored `SKILL.md`
- **THEN** that file stays, nothing is reported as migrated, and the receipt
  says `Cleanup skipped`

#### Scenario: a failed codex keeps the legacy skill

- **WHEN** codex's own `.codex/rules/cospec.rules` cannot be written, though
  `.agents/skills` was, and `.codex/skills/cospec-propose/` holds an unmodified
  cospec-authored `SKILL.md`
- **THEN** that file stays, nothing is reported as migrated, and the receipt
  says `Cleanup skipped`

#### Scenario: a user file beside SKILL.md keeps the folder

- **WHEN** `.codex/skills/cospec-propose/` holds an unmodified cospec-authored
  `SKILL.md` and a file of the user's own
- **THEN** only `SKILL.md` is removed, the user's file and its folder stay, and
  `.codex/skills/` and `.codex/` are not removed

### Requirement: Legacy tool roots move OpenSpec-managed content

cospec SHALL port the binary's legacy root moves for a selected harness:
`.kimi`→`.kimi-code` without consent, `.agent` and `.codex`→`.agents` without
consent after generation (never for a failed tool), `.windsurf`→`.devin` with
consent. Only `openspec-<skill>/SKILL.md` and `opsx-*` commands SHALL move; an
identical destination drops the legacy copy, a differing one keeps both and is
reported; directories go only when empty. Every move SHALL be reported in the
receipt and `--json` `migration`.

#### Scenario: init moves Kimi's legacy skills

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` was written by OpenSpec and
  `cospec init --harness kimi` runs
- **THEN** it is now at `.kimi-code/skills/openspec-propose/SKILL.md`, `.kimi/`
  is removed if empty, and the receipt reports the move

#### Scenario: a user file under the legacy root stays

- **WHEN** `.windsurf/workflows/` also holds a workflow the user wrote and
  `cospec init --harness devin` runs
- **THEN** the user's workflow stays in `.windsurf/workflows/` and only the
  OpenSpec-managed files move

#### Scenario: a non-interactive update migrates Windsurf

- **WHEN** `cospec update --json` runs in a repo where `devin` is detected and
  `.windsurf/` holds OpenSpec-managed workflows
- **THEN** they are moved to `.devin/workflows/` without a question and listed
  in the document's `migration` array

#### Scenario: consent for the Windsurf move

- **WHEN** `.windsurf` holds OpenSpec-managed content
- **THEN** `cospec init` treats selecting the tool as consent, and
  `cospec update` asks before moving only when stdin and stdout are terminals
  and neither `--json` nor `--force` is passed, moving without asking otherwise

#### Scenario: a failed tool does not stop another tool's move

- **WHEN** `.codex/skills` holds an OpenSpec skill, `.claude` is a link outside
  the project, and `cospec init --harness codex,claude` runs
- **THEN** the skill is moved to `.agents/skills` as the pinned binary moves it,
  and claude's files are listed under `Failed:`

#### Scenario: a failed tool's own legacy copy stays

- **WHEN** the shared `.agents/skills` root cannot be written and
  `.codex/skills` holds an OpenSpec skill
- **THEN** the skill stays under `.codex/skills` and the receipt says
  `Cleanup skipped`

#### Scenario: a differing legacy copy is kept and reported

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` differs from the copy at
  `.kimi-code/skills/openspec-propose/SKILL.md` and `cospec init --harness kimi`
  runs
- **THEN** both files stay and the receipt says
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/`, naming that
  nothing was overwritten
