# Spec Delta

## ADDED Requirements

### Requirement: An edited header is an edit

A generated Markdown file SHALL count as unedited only when its body matches its
`contentHash` and its header, with the `generatedBy` and `contentHash` values
blanked, is one cospec wrote for that file: one this version, or the release
named in `generatedBy`, wrote for a skill, or for a command or agent file in the
same folder. CRLF and a BOM are ignored. Any other file with cospec's provenance
SHALL be treated as one with an edited body by every path that replaces or
removes it.

#### Scenario: an edited description is kept

- **WHEN** the `description:` of a generated skill or Markdown command is
  changed and `cospec update` runs
- **THEN** the file is unchanged, the generated text is written to
  `<path>.cospec-new`, the outcome is `preserved-modified` and the exit is 0
- **AND** `update --check` exits 1 and `doctor` says the file was hand-edited

#### Scenario: an added key is kept

- **WHEN** an `allowed-tools` line is added to a generated skill's header and
  `cospec init` or `cospec update` runs
- **THEN** the line is still in the file

#### Scenario: a header another tool writes is an edit

- **WHEN** `category` and `tags` are deleted from a generated Claude command, or
  `argument-hint` from an Auggie command, leaving a header cospec writes for
  another tool, and `cospec update` runs, or the delivery drops commands
- **THEN** the file is unchanged and reported as `preserved-modified`
- **AND** a `.cospec-new` side file cut the same way is left and named

#### Scenario: a description cut back to an older release's text is kept

- **WHEN** a skill stamped by the current release has its description cut back
  to the text release 0.7.1 wrote
- **THEN** it is reported as `preserved-modified`

#### Scenario: force replaces an edited header

- **WHEN** `cospec update --force` runs over a file with an edited header
- **THEN** the file holds the generated text and the outcome is `forced`

#### Scenario: an unedited file from any published release is not edited

- **WHEN** `cospec update` runs over an unedited project that any published
  release generated
- **THEN** no file is reported as `preserved-modified` or `preserved-foreign`

#### Scenario: an edited file cospec no longer generates stays

- **WHEN** a generated file with an edited header is no longer wanted, after a
  delivery change or as an orphan
- **THEN** it stays on disk with no side file, `update --check` exits 0 and
  `doctor` reports it as `kept-edited`

#### Scenario: an edited header under CRLF is an edit

- **WHEN** a generated file is checked out with CRLF line endings or a BOM
- **THEN** it is unedited if nothing else differs, and edited if its header was
  also changed

### Requirement: A side file cospec did not write is left alone

A `<path>.cospec-new` file SHALL be replaced only when its text is cospec's: a
generated Markdown file that is unedited, or a header-less text whose hash is
that of the text to write or the one the manifest recorded for the path. Any
other text SHALL be left, reported by name and marked `sidecarKept: true` in
`--json`. `--force` SHALL NOT overwrite it.

#### Scenario: a hand-merged side file is left and named

- **WHEN** a line is added to a `.cospec-new` file and `cospec update` or
  `cospec init` runs
- **THEN** the side file is unchanged, the receipt names it, and the result has
  `sidecarKept: true`
- **AND** `--check` exits 1 and `--dry-run` plans no write for it and adds the
  `cospec_sidecar_kept` note

#### Scenario: a side file cospec wrote is replaced

- **WHEN** the side file holds the text the last run wrote there, or a CRLF copy
  of it
- **THEN** it is replaced with the new text

#### Scenario: a side file an older release left is replaced

- **WHEN** the side file is an unedited Markdown file that an older release
  wrote, or a header-less file whose hash the manifest still holds
- **THEN** it is replaced with the new text

#### Scenario: an unreadable side file is left

- **WHEN** the side file cannot be read for a permission
- **THEN** it is not written, it is named, and the run does not fail for it

### Requirement: A file under two tools' names is judged at both

A generated file that is, through a link or a hard link, also a file cospec
writes at another path SHALL be judged by what cospec wrote at either path, and
so SHALL its `.cospec-new` side file.

#### Scenario: one file under two tools' names is not edited

- **WHEN** one tool's command folder, or command file, is through a link or a
  hard link another tool's, nothing was edited, and `cospec update` runs
- **THEN** no file is reported as `preserved-modified`, no side file is written
  and none is marked `sidecarKept`

#### Scenario: a side file another tool wrote to the same file is replaced

- **WHEN** two tools' commands are one folder, the shared file was edited, and
  one tool's side file holds the text the other wrote
- **THEN** it is replaced, and not marked `sidecarKept`

## MODIFIED Requirements

### Requirement: Legacy .codex/skills installs are migrated non-destructively

cospec SHALL migrate `.codex/skills/cospec-*` to `.agents/skills` after the
replacement is written, removing only a `SKILL.md` whose replacement was
rendered and that is unedited, body and header (or with `--force`), pruning with
`rmdir`-if-empty, never `.codex/`, and not in a run where codex or a write under
`.agents/skills` failed. A remaining legacy layout SHALL be drift.
`init`/`update --json` SHALL carry a top-level `migration` array.

#### Scenario: an untouched legacy skill is removed

- **WHEN** `cospec update` runs in a repo whose `.codex/skills/cospec-propose/`
  holds an unmodified cospec-authored `SKILL.md`
- **THEN** that file is removed, its directory is pruned, the replacement under
  `.agents/skills/cospec-propose/` exists, and the receipt reports the migration

#### Scenario: a hand-edited legacy skill survives

- **WHEN** the legacy `SKILL.md` has an edited body or an edited header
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
