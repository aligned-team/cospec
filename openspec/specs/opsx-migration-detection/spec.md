# opsx-migration-detection Specification

## Purpose

Covers cospec's detection and removal of leftover vanilla-OpenSpec artifacts
from a repo that migrated to cospec, so `cospec doctor` and
`cospec init --remove-opsx` find and clean up files openspec wrote — including
under the shared `.agents/skills/` root it has used since 1.8.0 — while never
touching a file that merely lives in a scanned directory without matching
openspec's own authored shape.

## Requirements

### Requirement: Removal is shape-gated

Leftover removal SHALL be decided by the file's own content, bytes a released
OpenSpec generated at a path a release wrote them to, read again when the file
is deleted, and never by directory membership alone. A file under a scanned root
that is not SHALL be left in place, whether it was authored by cospec, by
another tool, or by hand; the openspec-authored markers the detector matches
decide only whether a file that is not removed is listed.

#### Scenario: A third-party skill under .agents survives

- **WHEN** `.agents/skills/` contains a skill that is not openspec-authored and
  `cospec init --remove-opsx` runs
- **THEN** that file is untouched and is not reported as an `opsx-leftover`

#### Scenario: A cospec-authored file is never removed

- **WHEN** a scanned root contains a file cospec itself generated
- **THEN** the leftover scan does not report it and removal does not delete it

### Requirement: Leftover scan shares the agents skills root

cospec SHALL scan `.agents/skills/` for leftover vanilla-openspec artifacts,
alongside the `.claude`, `.codex`, and `.opencode` harness directories, since
OpenSpec writes its shared skills there from 1.8.0; `cospec init --remove-opsx`
and `cospec doctor`'s `opsx-leftover` finding share that scan. As cospec's own
`cospec-*` skills also live there, removal SHALL stay decided by a file's own
content and SHALL never touch a file cospec generated.

#### Scenario: Doctor sees an opsx skill under .agents

- **WHEN** `cospec doctor` runs in a repo containing
  `.agents/skills/openspec-propose/SKILL.md` written by vanilla openspec and not
  edited since
- **THEN** the `opsx-leftover` finding names that file

#### Scenario: Remove-opsx deletes it and prunes the directory

- **WHEN** `cospec init --remove-opsx` runs in that repo
- **THEN** the file is deleted and the emptied `.agents/skills/openspec-propose`
  directory is pruned

#### Scenario: cospec and openspec skills coexist in the shared root

- **WHEN** `.agents/skills/` holds both cospec's generated `cospec-*` skills and
  an unedited leftover `openspec-*` skill, and `cospec init --remove-opsx` runs
- **THEN** only the openspec-authored leftover is removed and every `cospec-*`
  skill is left in place

#### Scenario: An overlapping walk reports a leftover once

- **WHEN** `cospec doctor --json` and `cospec init --json` run in a repo with
  one leftover under `.agents/skills/`
- **THEN** each reports that file exactly once, despite `.agents` and
  `.agents/skills` both being walked

#### Scenario: The overlapping agents walk is deduplicated by path

- **WHEN** the `agents` harness directory walk and the shared `.agents/skills/`
  walk both reach the same leftover
- **THEN** the scan deduplicates by path, so `cospec doctor` reports it once and
  `cospec init --json`'s `opsx.found` counts it once

### Requirement: Leftover scan does not cross a nested worktree boundary

The opsx leftover scan (behind `cospec init --remove-opsx`, `init --json`'s
`opsx.found`, and `cospec doctor`'s `opsx-leftover` finding) SHALL NOT descend
into a nested git working tree distinct from the project's own: a directory with
its own `.git` entry, file (worktree) or directory (embedded clone). A file
inside one SHALL NOT be listed, reported, or removed, whatever its shape. Only
the walk boundary is affected; accepting a file in the project's own tree is
unchanged.

#### Scenario: A nested worktree's own leftover is left for its own scan

- **WHEN** `cospec init --remove-opsx` runs in a repo that holds a nested git
  worktree checkout under `.claude/worktrees/<name>/`, whose own
  `.claude/commands/opsx/<id>.md` is a real openspec-authored command leftover
- **THEN** that file is not listed in `opsx.found`, `cospec doctor` reports no
  `opsx-leftover` finding for it, and `--remove-opsx` does not delete it

#### Scenario: A file outside any nested worktree is still found

- **WHEN** the same repo also holds an openspec-authored leftover directly under
  its own `.claude/`, not inside `.claude/worktrees/`
- **THEN** that file is still listed in `opsx.found` and removed by
  `--remove-opsx`

### Requirement: Leftover scan never follows a symlinked scan root outside the project

The opsx leftover scan SHALL NOT read or remove a file that resolves, symlinks
followed, outside the project's own tree. Before reading a scan root (any
`scanRoots` entry such as `.claude` or `.agents`, or the shared `.agents/skills`
walk) it SHALL resolve it and skip it unless it stays inside the project's
resolved directory; `--remove-opsx` SHALL re-check containment just before each
delete or prune. A symlink resolving inside the project is walked normally.

#### Scenario: A symlinked `.claude` outside the project is never read or removed

- **WHEN** a project's `.claude` is a symlink to a directory outside the project
  (a shared dotfiles directory, or another project's checkout) holding a real
  openspec-authored command leftover, and `cospec init --remove-opsx` runs
- **THEN** that file is not listed in `opsx.found`, produces no `opsx-leftover`
  finding, is not removed, and still exists afterward

#### Scenario: A symlinked `.agents/skills` outside the project is never read or removed

- **WHEN** a project's `.agents` is a real directory but `.agents/skills` within
  it is a symlink to a directory outside the project holding a real
  openspec-authored skill leftover, and `cospec init --remove-opsx` runs
- **THEN** that file is not listed in `opsx.found`, is not removed, and still
  exists afterward

#### Scenario: A scan root that is, or resolves into, a nested checkout is never read or removed

- **WHEN** a scan root (`.claude`, `.agents`, `.agents/skills`, `openspec`) is
  itself an embedded clone (holds its own `.git`), sits inside one, or is a
  symlink resolving into a nested worktree checkout inside the project, holding
  a real openspec-authored leftover, and `cospec init --remove-opsx` runs
- **THEN** that file is not listed in `opsx.found`, is not removed, and still
  exists afterward; `--remove-opsx` re-checks the same nested-checkout test on
  the path and its resolved target immediately before each delete

### Requirement: Doctor's other scan-root walks share the same boundary

`cospec doctor`'s `stale-sidecar` check and its read of cospec-written harness
files (behind `stale-harness`, `mixed-versions` and `dangling-ref`) SHALL
descend the scan roots with the same boundary as the opsx leftover scan: never
into a nested git working tree (a scan root that is, sits in, or resolves into
one included), and never out of the project through a scan root (or `openspec/`)
that resolves outside it.

#### Scenario: A nested worktree's sidecar is not reported

- **WHEN** a repo holds a nested git worktree checkout under
  `.claude/worktrees/<name>/` containing a `.cospec-new` sidecar, and
  `cospec doctor` runs in the outer project
- **THEN** no `stale-sidecar` finding names a path inside that worktree, while a
  `.cospec-new` sidecar under the project's own `.claude/` is still reported

#### Scenario: A symlinked `.claude` outside the project is not walked

- **WHEN** a project's `.claude` is a symlink to a directory outside the project
  holding a `.cospec-new` sidecar or a cospec-stamped harness file, and
  `cospec doctor` runs
- **THEN** no `stale-sidecar` or harness-file finding is produced for it

### Requirement: OpenCode command leftovers are detected by their own shape

The leftover scan SHALL also treat as openspec-authored a file at
`.opencode/commands/opsx-<id>.md`, `<id>` one of the 12 workflow ids the pinned
dist writes, whose frontmatter has only `description` and whose body holds both
the pinned `PROJECT_ROOT_GUARD` lead sentence
`**Project check:** These steps expect a project that already uses OpenSpec.`
and the backtick-quoted `` `openspec list --json` ``. Path shape, frontmatter
shape, or the command reference alone SHALL never suffice.

#### Scenario: A real OpenCode opsx leftover is detected and removed

- **WHEN** `.opencode/commands/opsx-propose.md` is the file the pinned binary
  wrote, unedited, carrying only a `description` key in its frontmatter and a
  body containing the `PROJECT_ROOT_GUARD` lead sentence and
  `` `openspec list --json` ``, and `cospec init --remove-opsx` runs
- **THEN** `init --json`'s `opsx.found` lists that file, `cospec doctor` reports
  an `opsx-leftover` finding for it, and `--remove-opsx` deletes it

#### Scenario: A user's own file at the same path shape survives

- **WHEN** `.opencode/commands/opsx-notes.md` carries only a `description` key
  in its frontmatter but a body of the user's own prose, with no
  `` `openspec list --json` `` reference, and `cospec init --remove-opsx` runs
- **THEN** that file is not listed in `opsx.found`, produces no `opsx-leftover`
  finding, and is not removed

#### Scenario: A user's own file at an id the pinned dist never generates survives

- **WHEN** `.opencode/commands/opsx-status.md` carries only a `description` key
  in its frontmatter and a body that invokes or documents
  `` `openspec list --json` `` for the user's own purposes, and
  `cospec init --remove-opsx` runs
- **THEN** that file is not listed in `opsx.found`, produces no `opsx-leftover`
  finding, and is not removed, because `status` is not one of the 12 ids the
  pinned dist ever generates

#### Scenario: A real-id user file with only the bare command reference survives

- **WHEN** `.opencode/commands/opsx-propose.md` carries only a `description` key
  in its frontmatter and a body that quotes `` `openspec list --json` `` without
  the `PROJECT_ROOT_GUARD` lead sentence, and `cospec init --remove-opsx` runs
- **THEN** that file is not listed in `opsx.found`, produces no `opsx-leftover`
  finding, and is not removed

#### Scenario: The twelve ids are the pinned dist's

- **WHEN** the OpenCode command shape is checked
- **THEN** `<id>` must be one of `propose`, `explore`, `new`, `continue`,
  `apply`, `update`, `ff`, `sync`, `archive`, `bulk-archive`, `verify`,
  `onboard`, because the pinned adapter writes `description`-only frontmatter
  that neither the skill `metadata.author: openspec` nor the command
  `name: "OPSX: …"` marker can match

### Requirement: Leftovers are found for every tool

The leftover scan SHALL read, per harness row, where the pinned binary writes
that tool's commands (`opsx-<id>` or `opsx/<id>`, with its `.md`, `.toml`,
`.prompt` or `.prompt.md` extension), its project skills root, and its
`LEGACY_SLASH_COMMAND_PATHS` entries, directory-scoped ones and their
`managedFileNames` included. A file SHALL be a leftover only when its content
proves OpenSpec wrote it. A legacy folder SHALL be removed only once empty.

#### Scenario: a Gemini TOML leftover is found and removed

- **WHEN** the pinned binary's own `init --tools gemini` output is in the repo
  and `cospec init --harness gemini --remove-opsx` runs
- **THEN** every `.gemini/commands/opsx/<id>.toml` and
  `.gemini/skills/openspec-*/SKILL.md` it wrote is removed, and every cospec
  file is left in place

#### Scenario: every tool's own upstream output is found

- **WHEN** the pinned binary's `init --tools <id>` output for any harness row is
  in the repo and `cospec doctor` runs
- **THEN** every file that output wrote under the tool's directories is named by
  an `opsx-leftover` finding

#### Scenario: a pre-opsx Cursor command is found

- **WHEN** `.cursor/commands/openspec-proposal.md` holds the bytes a pre-opsx
  release wrote there, OpenSpec markers included
- **THEN** it is reported as a removable leftover, and a
  `.cursor/commands/openspec-notes.md` without the markers is not reported

#### Scenario: pre-opsx Cline and Qwen commands are found

- **WHEN** `.clinerules/openspec-proposal.md` and
  `.qwen/commands/openspec-apply.md` hold the bytes a pre-opsx release wrote
  there, OpenSpec markers included, at the paths the 1.17.0 binary's
  `LEGACY_SLASH_COMMAND_PATHS` adds for `cline` and `qwen`
- **THEN** `cospec doctor` names each in an `opsx-leftover` finding and
  `cospec init --remove-opsx` removes both, while a
  `.clinerules/openspec-archive.md` without the markers is neither listed nor
  removed, although the binary's forced cleanup removes it by name

#### Scenario: the shared-root ownership marker goes with its skills

- **WHEN** `.agents/skills/.openspec-target` holds `codex` and a newline, the
  root holds OpenSpec's unedited `openspec-propose/SKILL.md`, and
  `cospec init --harness codex --remove-opsx` runs
- **THEN** the marker is listed in `opsx.found` and removed with the skill, and
  `.agents/skills/.cospec-target` is untouched

#### Scenario: a skill of the user's own keeps the marker

- **WHEN** the same marker sits beside a user-authored
  `.agents/skills/openspec-mine/SKILL.md` that carries no OpenSpec provenance
- **THEN** the marker is not listed and not removed

#### Scenario: a legacy command folder keeps the user's file

- **WHEN** `.claude/commands/openspec/` holds OpenSpec's unedited `proposal.md`,
  `apply.md` and `archive.md` plus the user's `mine.md`, and
  `cospec init --remove-opsx` runs
- **THEN** only the three OpenSpec files are removed and the folder stays

#### Scenario: A selected home-relative skills root is scanned

- **WHEN** a selected harness's skills root is home-relative
- **THEN** that home skills root is also read and each match is listed with its
  absolute path and `scope: "home"`

#### Scenario: Content markers prove authorship

- **WHEN** a candidate file is examined
- **THEN** it is a leftover only when it carries the pinned root-guard reference
  to `` `openspec list --json` `` or the existing skill and command markers,
  when a pre-opsx file carries the
  `<!-- OPENSPEC:START -->`/`<!-- OPENSPEC:END -->` markers, or when its bytes
  are a released file at a released path; a same-named file with none of these
  is the user's, stricter than the binary's by-name removal

#### Scenario: The shared-root ownership marker is the one exception

- **WHEN** `.agents/skills/.openspec-target` holds one tool id
- **THEN** it is a leftover once no non-leftover `openspec-*` skill remains
  under `.agents/skills`, removable only when it holds one of the six
  shared-root tool ids and a newline and no `openspec-*` skill is left after the
  run's removals, and listed as kept otherwise

### Requirement: OpenSpec-written Codex global prompts are cleaned up

With the `codex` harness selected, the leftover scan SHALL read the Codex global
prompts directory (`$CODEX_HOME/prompts` when `CODEX_HOME` is non-empty, else
`<home>/.codex/prompts`) for the twelve names the pinned binary allowlists
(`opsx-<workflow>.md`), list each match with its absolute path and
`scope: "home"`, and delete an unedited match only under `--remove-opsx`, after
the replacement Codex skills are written in the same run. Any other file there
SHALL be left alone.

#### Scenario: CODEX_HOME is honoured

- **WHEN** `CODEX_HOME` points at a temp directory whose `prompts/` holds
  `opsx-apply.md` as an OpenSpec release wrote it and `my-prompt.md`, and
  `cospec init --harness codex --remove-opsx` runs
- **THEN** `opsx-apply.md` is removed after
  `.agents/skills/cospec-apply-change/SKILL.md` exists, `my-prompt.md` stays,
  and nothing under the real home directory is read or touched

#### Scenario: codex not selected leaves global prompts alone

- **WHEN** the same prompts directory exists and
  `cospec init --harness claude --remove-opsx` runs
- **THEN** no global prompt is listed or removed

#### Scenario: An edited global prompt is kept and listed

- **WHEN** `opsx-apply.md` in that directory differs from every file an OpenSpec
  release generated and `cospec init --harness codex --remove-opsx` runs
- **THEN** it stays byte-identical, the receipt lists it under
  `Kept 1 openspec file(s) outside this project that differ from every file OpenSpec 0.12.0–1.17.0 generated (likely edited):`,
  `opsx.kept` names it with reason `edited`, and the exit code is 0

### Requirement: Root-level legacy config files are swept for OpenSpec blocks

The leftover scan SHALL also read the eight root files in the pinned
`LEGACY_CONFIG_FILES`, reporting one holding both `<!-- OPENSPEC:START -->` and
`<!-- OPENSPEC:END -->`. With `--remove-opsx` or `--yes` it SHALL remove a block
a release wrote as the binary's `removeMarkerBlock` does, never deleting the
file, keeping other content byte-for-byte, except in a run where a file failed
to write. An edited block, and any block without consent, SHALL only be listed.

#### Scenario: Every legacy config file name is read

- **WHEN** each of `CLAUDE.md`, `CLINE.md`, `CODEBUDDY.md`, `COSTRICT.md`,
  `QODER.md`, `IFLOW.md`, `AGENTS.md` and `QWEN.md` carries a block a release
  wrote, and `cospec init` runs, then `cospec init --remove-opsx`
- **THEN** the first run lists all eight and changes none, and the second strips
  the block from each, deleting none of the files

#### Scenario: A block is stripped and the rest kept

- **WHEN** `AGENTS.md` holds `keep me`, a blank line and a block a release
  wrote, and `cospec init --remove-opsx` runs
- **THEN** `AGENTS.md` is `keep me` and one newline, and the receipt says
  `Removed OpenSpec markers from AGENTS.md`

#### Scenario: A file that is only the block is kept, empty

- **WHEN** `CLAUDE.md` holds nothing but a block a release wrote and
  `cospec init --remove-opsx` runs
- **THEN** `CLAUDE.md` still exists and is zero bytes, matching what
  `openspec init --force` leaves

#### Scenario: Without consent nothing changes

- **WHEN** `cospec init` runs without `--remove-opsx` or `--yes` over a root
  file carrying a block a release wrote
- **THEN** the file is byte-identical, the receipt lists it, and `cospec doctor`
  reports an `opsx-leftover` WARNING naming it

#### Scenario: An inline mention is not a block

- **WHEN** a root file mentions the start marker inside a sentence, and the end
  marker on a line of its own
- **THEN** removal changes nothing, as the pinned binary's does

#### Scenario: CRLF files keep their line endings

- **WHEN** a root file with `\r\n` line endings carries a block a release wrote
  and removal runs
- **THEN** the remaining lines end in `\r\n`

#### Scenario: Block removal follows removeMarkerBlock

- **WHEN** a block is removed
- **THEN** only a marker alone on its line counts, the lines from the start
  marker's through the end marker's are removed, runs of three or more line
  breaks become two, trailing whitespace is trimmed, the line-ending style is
  kept, and a file holding only the block is written empty

#### Scenario: A failed run strips no block

- **WHEN** a harness directory is not writable, `CLAUDE.md` carries a block, and
  `cospec init --remove-opsx` runs
- **THEN** `CLAUDE.md` is byte-identical, the failures are listed, and the
  receipt says `Cleanup skipped`

#### Scenario: An edited block is left byte-identical

- **WHEN** the block in `CLAUDE.md` differs from every block an OpenSpec release
  wrote and `cospec init --remove-opsx` runs
- **THEN** `CLAUDE.md` is byte-identical, the receipt says
  `Left CLAUDE.md unchanged: its OpenSpec block differs from every block OpenSpec 0.12.0–1.17.0 wrote (likely edited). Remove the block by hand.`,
  `cospec doctor` reports it as `opsx-leftover-kept`, and the exit code is 0

#### Scenario: Two names of one file share one strip

- **WHEN** `AGENTS.md` carries a block a release wrote, `CLAUDE.md` is a link to
  it (or `AGENTS.md` a link to `CLAUDE.md`), and `cospec init --remove-opsx`
  runs
- **THEN** the block is stripped once, the receipt says
  `Removed OpenSpec markers from` each of the two names, and `opsx.deleted`
  names both

#### Scenario: A root file with a hard link elsewhere is kept

- **WHEN** `CLAUDE.md` carries a block a release wrote and is a hard link to a
  file outside the project, and `cospec init --remove-opsx` runs
- **THEN** the file outside the project is byte-identical, the receipt says
  `Left CLAUDE.md unchanged: it has another hard link, which may be outside the project. Remove the block by hand.`,
  `opsx.kept` lists it with the reason `hard-linked`, `cospec doctor` reports it
  as `opsx-leftover-kept`, and the exit code is 0

### Requirement: The eight legacy filenames follow the pinned binary

The list of root-level filenames cospec sweeps SHALL equal the pinned OpenSpec's
exported `LEGACY_CONFIG_FILES`, in order, verified by a contract test that
imports the pinned module in tests only. A pin bump that changes the list SHALL
fail that test.

#### Scenario: The list matches the pinned dist

- **WHEN** the contract test compares cospec's list with the pinned
  `core/legacy-cleanup.js`
- **THEN** the two are equal, and the test fails if either gains or loses a name

### Requirement: The pre-opsx openspec/AGENTS.md is a leftover

`cospec doctor` and `cospec init` SHALL list the pre-opsx `openspec/AGENTS.md`
the pinned binary's cleanup deletes, when it is a regular file reached without a
symlink at any path component and opens as the `agentsTemplate` that releases
0.2.0 through 0.23.0 wrote to it (no marker pair). `cospec init --remove-opsx`
SHALL remove it, only when its bytes are a file a release wrote, under the same
consent as other leftovers, never `openspec/`; an edited copy SHALL be kept.

#### Scenario: It is listed and removed with consent

- **WHEN** `openspec/AGENTS.md` holds the released pre-opsx template and
  `cospec init --remove-opsx` runs
- **THEN** the file is listed in `opsx.found`, reported by `cospec doctor` as an
  `opsx-leftover`, and removed

#### Scenario: Without consent it stays

- **WHEN** the same file exists and `cospec init` runs without `--remove-opsx`
  or `--yes`
- **THEN** the file is listed but not removed

#### Scenario: A user's own file at that path survives

- **WHEN** `openspec/AGENTS.md` does not open as the released template and
  carries no OpenSpec skill or command frontmatter, or `openspec/` or the file
  is a symbolic link, and `cospec init --remove-opsx` runs
- **THEN** the file is neither listed nor removed

#### Scenario: An edited copy is listed and kept

- **WHEN** `openspec/AGENTS.md` opens as the released template but a later line
  was edited, and `cospec init --remove-opsx` runs
- **THEN** the file stays byte-identical, `opsx.kept` names it with reason
  `edited`, and `cospec doctor` reports it as `opsx-leftover-kept`

### Requirement: Removal deletes only unedited release output

`cospec init --remove-opsx` (or `--yes` for project files) SHALL delete a
leftover file only when its bytes, decoded as strict UTF-8 and normalised as the
pinned OpenSpec normalises them (one leading BOM, CRLF, a SemVer `generatedBy`
value), fingerprint as a file a release generated, and its path is one a release
wrote. A leftover failing either key SHALL be kept byte-identical, and listed as
"A kept file is listed while its content proves OpenSpec wrote it" says.

#### Scenario: An unedited leftover is removed

- **WHEN** `.claude/commands/opsx/apply.md` holds the bytes the pinned binary's
  `init --tools claude` wrote and `cospec init --remove-opsx --json` runs
- **THEN** the file is gone and `opsx.deleted` names it

#### Scenario: An edited leftover is kept and listed

- **WHEN** one line of an OpenSpec-written
  `.claude/skills/openspec-apply-change/SKILL.md` was changed and
  `cospec init --remove-opsx` runs
- **THEN** the file is byte-identical, the receipt lists it under
  `Kept 1 openspec (opsx) file(s) that differ from every file OpenSpec 0.12.0–1.17.0 generated (likely edited):`,
  `opsx.kept` names it with reason `edited`, and the exit code is 0

#### Scenario: A version stamp, CRLF or BOM difference is not an edit

- **WHEN** a released file differs only in its frontmatter `generatedBy`
  version, in CRLF line endings, or in one leading BOM, and
  `cospec init --remove-opsx` runs
- **THEN** it is removed

#### Scenario: A whitespace edit is an edit

- **WHEN** a released file gains a trailing space on a body line, or loses its
  final newline, the result is not exactly another release's output, and
  `cospec init --remove-opsx` runs
- **THEN** it is kept and listed with reason `edited`

#### Scenario: Every leftover edited removes nothing

- **WHEN** every leftover in the project is edited and
  `cospec init --remove-opsx` runs
- **THEN** nothing is deleted or stripped, no `Removed` line is printed, each
  file whose content still carries OpenSpec's provenance is listed as kept, and
  the exit code is 0

#### Scenario: Release bytes at a path no release wrote are kept

- **WHEN** an unedited `.claude/commands/opsx/apply.md` was copied to
  `.claude/commands/opsx/apply-backup.md` and `cospec init --remove-opsx` runs
- **THEN** the copy stays and is listed with reason `unrecognized-path`, and the
  original is removed

#### Scenario: Invalid UTF-8 is never release output

- **WHEN** a released path holds bytes that are not valid UTF-8 and
  `cospec init --remove-opsx` runs
- **THEN** the file is not removed

#### Scenario: An edited file outside the project is kept

- **WHEN** a selected home-scoped harness's `openspec-*` skill was edited after
  OpenSpec wrote it and `cospec init --remove-opsx` runs
- **THEN** it stays byte-identical and is listed by its absolute path with
  reason `edited`

#### Scenario: No flag deletes a kept leftover

- **WHEN** `cospec init --remove-opsx --yes --force` runs over an edited
  leftover
- **THEN** the leftover stays byte-identical

### Requirement: A kept file is listed while its content proves OpenSpec wrote it

A leftover `--remove-opsx` keeps SHALL be listed with its reason when its own
content still proves OpenSpec wrote it (the provenance check); a root config
block and a Codex global prompt SHALL always be listed. An edited file whose
content no longer carries that provenance, at a released path or not, SHALL stay
unlisted, as a file of the user's own does.

#### Scenario: An edit that leaves no provenance stays unlisted

- **WHEN** `.codex/prompts/opsx-new.md` in the project holds OpenSpec 1.0.0's
  prompt, whose text carries no OpenSpec frontmatter and no project-root guard,
  with one character appended, and `cospec init --remove-opsx --json` runs
- **THEN** it stays byte-identical and is in neither `opsx.removable` nor
  `opsx.kept`

### Requirement: Removal re-verifies each leftover when it deletes it

Each deletion or block strip SHALL first re-read the file through a handle that
does not follow a link, and re-check its containment and its rule on those
bytes. A file that changed since the scan SHALL be kept and listed as changed
during the run; a path that now resolves outside the project or loops SHALL be
listed under `Failed:` as refused; a permission or path-type error SHALL be
listed under `Failed:`. None of these blocks other removals.

#### Scenario: Bytes changed after the scan are kept

- **WHEN** a removable leftover gains one byte between the scan and its deletion
- **THEN** it is kept, listed under
  `Kept 1 openspec (opsx) file(s) that changed while cospec init ran:`, and
  `opsx.kept` names it with reason `changed-during-run`

#### Scenario: A file replaced by a save is kept

- **WHEN** a removable leftover is replaced by an atomic rename with the same
  bytes between the scan and its deletion
- **THEN** the replacement is kept and listed with reason `changed-during-run`

#### Scenario: A leaf swapped for a link is kept

- **WHEN** a removable leftover is replaced by a symbolic link between the scan
  and its deletion
- **THEN** neither the link nor what it points at is removed, and the leftover
  is listed with reason `changed-during-run`

#### Scenario: A folder swapped for a link out of the project is refused

- **WHEN** a removable leftover's folder is replaced by a link to a directory
  outside the project between the scan and its deletion
- **THEN** nothing outside the project is removed, the path is listed under
  `Failed:` as `refused: <path> resolves outside the project`, the other
  leftovers are removed, and the exit code is 1

#### Scenario: A leftover that cannot be removed is its own failure

- **WHEN** a removable leftover's folder is read-only
- **THEN** the leftover stays, it is listed under `Failed:` and in `--json`
  `failed`, the other leftovers are removed, and the exit code is 1

#### Scenario: A verdict handed to the deleter is never trusted

- **WHEN** the deleter is handed a removable record for a file whose bytes are
  not release output
- **THEN** the file is kept

### Requirement: A pre-opsx command needs its markers as well as release bytes

At a pre-opsx command path a row's `legacyCommandPaths` names (an `openspec-*`
file name, or a directory entry's managed name), a leftover SHALL be removable
only when it also carries both OpenSpec markers. The 1.17.0 binary checks the
markers only for directory entries and removes every file-pattern match by name,
Cline's and Qwen's exact pre-opsx names included; cospec SHALL NOT remove a file
there without them.

#### Scenario: A marked, unedited pre-opsx command is removed

- **WHEN** `.qwen/commands/openspec-apply.md` holds the bytes a pre-opsx release
  wrote there and `cospec init --remove-opsx` runs
- **THEN** it is removed

#### Scenario: A markerless file at a pre-opsx name stays

- **WHEN** `.clinerules/openspec-proposal.md` holds the bytes of another file an
  OpenSpec release generated, without the OpenSpec markers, and
  `cospec init --remove-opsx` runs
- **THEN** the file is not removed, where the pinned binary's `init --force`
  removes it by name

### Requirement: A legacy copy a link on its new path leads to is kept

A leftover under a legacy tool root SHALL be kept with the reason `link-target`
and the link named, under `--remove-opsx` too, when its legacy-move destination
resolves to it through a symbolic link anywhere on the destination's path: the
file itself, a folder above it, or the new tool root. The destination's own
name, when the scan reads it, SHALL be kept the same way. The deleter SHALL
check the link again right before it deletes, under either name.

#### Scenario: A link back to the legacy copy keeps it

- **WHEN** `.kimi-code/skills/openspec-propose/SKILL.md` is a link to
  `.kimi/skills/openspec-propose/SKILL.md`, which holds release bytes, and
  `cospec init --harness kimi --remove-opsx --json` runs
- **THEN** `opsx.kept` lists the `.kimi/` copy with reason `link-target` and
  `link` naming the `.kimi-code/` path, the copy stays, the link still resolves,
  and `cospec doctor` reports it as `opsx-leftover-kept`

#### Scenario: A folder link back keeps the copy

- **WHEN** `.devin/skills/openspec-propose` is a link to
  `.windsurf/skills/openspec-propose`, whose `SKILL.md` holds release bytes, and
  `cospec init --harness devin --remove-opsx --json` runs
- **THEN** `opsx.kept` lists the `.windsurf/` copy with reason `link-target` and
  `link` `.devin/skills/openspec-propose`, the copy and its folder stay, and the
  link still resolves

#### Scenario: A tool-root link back keeps both names

- **WHEN** `.agents` is a link to `.codex`,
  `.codex/skills/openspec-propose/SKILL.md` holds release bytes, and
  `cospec init --harness codex --remove-opsx --json` runs
- **THEN** `opsx.kept` lists both `.codex/skills/openspec-propose/SKILL.md` and
  `.agents/skills/openspec-propose/SKILL.md` with reason `link-target` and
  `link` `.agents`, and neither is deleted

### Requirement: A link on the new path that cannot be resolved keeps the copy

A link loop, or a folder that cannot be searched, on a legacy copy's legacy-move
destination path SHALL keep the copy as `unreadable`, never remove it, and SHALL
not fail the run. Pruning SHALL never remove a folder a kept `link-target` link
resolves to, or one holding what it resolves to.

#### Scenario: A link loop on the new path keeps the copy

- **WHEN** `.kimi-code/skills/openspec-propose` is a link to itself and
  `.kimi/skills/openspec-propose/SKILL.md` holds release bytes
- **THEN** the classification keeps the copy as `unreadable`, with the link-loop
  refusal naming `.kimi-code/skills/openspec-propose/SKILL.md`, and
  `cospec init --remove-opsx` exits 0 without deleting it

### Requirement: Released paths are leftover locations

The leftover scan SHALL read every path in the vendored released-path list,
including the `.kimi/skills`, `.windsurf/skills`, `.windsurf/workflows` and
`.windsurf/commands/opsx` paths no scan read before. A file at a released path
whose bytes are release output SHALL be a removable leftover even when its
frontmatter is not one the provenance check recognises.

#### Scenario: A Windsurf opsx command is removed

- **WHEN** `.windsurf/commands/opsx/apply.md` holds the bytes an OpenSpec
  release wrote there, `devin` is not selected, and `cospec init --remove-opsx`
  runs
- **THEN** the file is removed

#### Scenario: An old Kimi copy left by the move is a leftover

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` as an older release wrote it
  differs from `.kimi-code/skills/openspec-propose/SKILL.md` and
  `cospec init --harness kimi` runs
- **THEN** the copy stays and is listed in `opsx.found`, and with
  `--remove-opsx` it is removed

#### Scenario: A leftover the provenance check misses is found and removed

- **WHEN** `.codex/prompts/opsx-new.md` holds the bytes OpenSpec 1.0.0 wrote
  there and `cospec doctor` runs, then `cospec init --remove-opsx`
- **THEN** doctor names it in an `opsx-leftover` finding and init removes it

#### Scenario: Every released path is a scan candidate

- **WHEN** the scan's candidate rule is checked against every path in the
  vendored released-path list
- **THEN** each one is a candidate

### Requirement: The released-output table follows the pinned binary

cospec SHALL carry the pinned OpenSpec's released-output fingerprints and paths
verbatim in a generated module written only by `mise run vendor:openspec`, plus
a pinned-release supplement written only by its coverage test. A pin bump SHALL
fail tests until both are refreshed, and the pinned release's own `init` output
SHALL be recognised as release output.

#### Scenario: The table equals the pinned dist

- **WHEN** the contract test compares the vendored arrays with the pinned
  `dist/core/shared/released-generated-fingerprints.js`
- **THEN** they are equal in order, and the test fails, naming
  `mise run vendor:openspec`, on any difference

#### Scenario: The table's pin is the binary's pin

- **WHEN** the unit test reads the table's and the supplement's release stamps
- **THEN** both equal `PINNED_OPENSPEC_VERSION`

#### Scenario: The pinned release's own output is recognised

- **WHEN** the pinned binary's `init --tools all` runs under each profile and
  former default workflow set and each delivery
- **THEN** every non-empty tool-folder file it writes is at a released path with
  released bytes, and the supplement holds exactly what the vendored table lacks

#### Scenario: The port equals upstream's normalisation

- **WHEN** cospec's normaliser, fingerprint, block extraction, block check and
  block strip are compared with the pinned dist's over the corpus and a mutation
  matrix
- **THEN** every cell is equal

#### Scenario: The table never loads for completion

- **WHEN** the module closure of `__complete` is computed
- **THEN** it holds neither table module

### Requirement: Doctor separates removable and kept leftovers

`cospec doctor`'s `opsx-leftover` WARNING SHALL name exactly what
`cospec init --remove-opsx` would delete or strip, and a new
`opsx-leftover-kept` WARNING SHALL name each leftover it would keep, with a
remedy to finish by hand. Running an `opsx-leftover` remedy as printed SHALL
clear its finding and touch no file an `opsx-leftover-kept` finding names.

#### Scenario: Doctor and init agree

- **WHEN** `cospec doctor --json` and `cospec init --json` run over the same
  tree of unedited and edited leftovers
- **THEN** the paths of the `opsx-leftover` findings equal `opsx.removable` and
  those of the `opsx-leftover-kept` findings equal `opsx.kept`

#### Scenario: An edited leftover gets the hand remedy

- **WHEN** a leftover file is edited and `cospec doctor` runs
- **THEN** an `opsx-leftover-kept` WARNING says
  `edited openspec (opsx) file: <path> — it differs from every file OpenSpec 0.12.0–1.17.0 generated`
  with a remedy to move anything worth keeping into the matching cospec skill or
  command and delete it by hand

#### Scenario: An inline-marker block moves to the kept check

- **WHEN** a root config file's OpenSpec markers share a line with other text
  and `cospec doctor` runs
- **THEN** it is reported as `opsx-leftover-kept`, not `opsx-leftover`

#### Scenario: The remedy clears the finding

- **WHEN** each `opsx-leftover` remedy is run as printed and `cospec doctor`
  runs again
- **THEN** no `opsx-leftover` finding remains and every file an
  `opsx-leftover-kept` finding named is byte-identical

#### Scenario: A home skill's remedy names its harness

- **WHEN** an unedited OpenSpec skill sits under a home-scoped row's skills root
  and `cospec doctor` runs
- **THEN** its `opsx-leftover` remedy is
  ``run `cospec init --harness <id> --remove-opsx` to delete it``

#### Scenario: Findings come in a fixed order

- **WHEN** `cospec doctor --json` reports leftovers at home and in the project
- **THEN** the home files come first, then the project files sorted by path,
  then the root config blocks

### Requirement: init --json reports removable, kept and deleted leftovers

`cospec init --json`'s `opsx` object SHALL add `removable`, `kept` and `deleted`
arrays of `{path, scope, kind}` entries, each `kept` one with a `reason` (and an
`unreadable` one with the `error` it could not be read for), while `found` and
`removed` keep their shape and meaning and `version` stays 1. `removable` and
`kept` SHALL be computed with or without consent; `deleted` SHALL be empty
without consent and when the run's cleanup is skipped.

#### Scenario: Without consent the leftovers are classified

- **WHEN** `cospec init --json` runs over unedited and edited leftovers
- **THEN** `opsx.removable` and `opsx.kept` partition `opsx.found`,
  `opsx.deleted` is empty, and `opsx.removed` is false

#### Scenario: Under consent deleted is what went

- **WHEN** `cospec init --remove-opsx --json` runs over the same tree
- **THEN** `opsx.deleted` names every removable leftover the run deleted or
  stripped, and any removable one not deleted is listed in `failed`

#### Scenario: A copy a move dropped is not a deleted leftover

- **WHEN** a legacy-root move drops a copy because its replacement already holds
  the same file and `cospec init --remove-opsx --json` runs
- **THEN** the copy is in `migration` as `removed` and in neither
  `opsx.removable` nor `opsx.deleted`

#### Scenario: A failed setup classifies and deletes nothing

- **WHEN** a harness directory is not writable and
  `cospec init --remove-opsx --json` runs over leftovers
- **THEN** `opsx.removable` and `opsx.kept` are reported, `opsx.deleted` is
  empty, every leftover still exists, and the exit code is 1

#### Scenario: Existing keys are unchanged

- **WHEN** `cospec init --json` runs over a tree whose leftovers are all
  recognised by the provenance check today
- **THEN** every key the document carried before holds the value it held before

### Requirement: Leftover removal needs explicit consent

Project leftovers SHALL be deleted or stripped only under `--remove-opsx` or
`--yes`, and leftovers outside the project only under `--remove-opsx`.
`cospec init` SHALL NOT ask interactively, `--force` SHALL NOT delete a
leftover, and `cospec update` and `cospec doctor` SHALL delete or rewrite no
OpenSpec leftover, the legacy tool-root moves excepted.

#### Scenario: A terminal is not asked

- **WHEN** `cospec init` runs with a terminal on stdin and stdout over
  leftovers, without `--remove-opsx` or `--yes`
- **THEN** no question is asked, nothing is deleted, and the receipt prints the
  re-run hint

#### Scenario: update and doctor change nothing that is not cospec's

- **WHEN** `cospec init` without consent, `cospec update` and `cospec doctor`
  run over a tree holding OpenSpec leftovers
- **THEN** every file that is not cospec's is byte-identical afterwards, apart
  from the legacy tool-root moves recorded in `migration`

### Requirement: A read the earlier scan ended the run on stops what it never reached

When a read fails that the scan before edit-aware cleanup ended the run on (a
candidate file under a root it walked, a root config file it could not look at,
the home skills directory or a home skill file), `cospec init` SHALL remove no
leftover after a project read and no home leftover after a home read, and SHALL
print `Leftover cleanup skipped`.

#### Scenario: An unreadable candidate the scan read before stops the removals

- **WHEN** `.claude/commands/opsx/apply.md` is mode 000 and
  `cospec init --harness claude --remove-opsx` runs
- **THEN** the file is listed under `Failed:`, no leftover is removed, the
  receipt says `Leftover cleanup skipped`, the exit code is 1, and
  `cospec doctor` reports an `unreadable-file` ERROR and exits 1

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
