# Spec Delta

## MODIFIED Requirements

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

- **WHEN** `.cursor/commands/openspec-proposal.md` carries the OpenSpec markers
- **THEN** it is reported as a leftover, and a
  `.cursor/commands/openspec-notes.md` without the markers is not

#### Scenario: pre-opsx Cline and Qwen commands are found

- **WHEN** `.clinerules/openspec-proposal.md` and
  `.qwen/commands/openspec-apply.md` carry the OpenSpec markers, the paths the
  1.17.0 binary's `LEGACY_SLASH_COMMAND_PATHS` adds for `cline` and `qwen`
- **THEN** `cospec doctor` names each in an `opsx-leftover` finding and
  `cospec init --remove-opsx` removes both, while a
  `.clinerules/openspec-archive.md` without the markers is neither listed nor
  removed

#### Scenario: the shared-root ownership marker goes with its skills

- **WHEN** `.agents/skills/.openspec-target` names `codex`, the root holds
  OpenSpec's `openspec-propose/SKILL.md`, and
  `cospec init --harness codex --remove-opsx` runs
- **THEN** the marker is listed in `opsx.found` and removed with the skill, and
  `.agents/skills/.cospec-target` is untouched

#### Scenario: a skill of the user's own keeps the marker

- **WHEN** the same marker sits beside a user-authored
  `.agents/skills/openspec-mine/SKILL.md` that carries no OpenSpec provenance
- **THEN** the marker is not listed and not removed

#### Scenario: a legacy command folder keeps the user's file

- **WHEN** `.claude/commands/openspec/` holds OpenSpec's `proposal.md`,
  `apply.md` and `archive.md` plus the user's `mine.md`, and
  `cospec init --remove-opsx` runs
- **THEN** only the three OpenSpec files are removed and the folder stays

#### Scenario: A selected home-relative skills root is scanned

- **WHEN** a selected harness's skills root is home-relative
- **THEN** that home skills root is also read and each match is listed with its
  absolute path and `scope: "home"`

#### Scenario: Content markers prove authorship

- **WHEN** a candidate file is examined
- **THEN** an opsx-era file is a leftover only when it carries the pinned
  root-guard reference to `` `openspec list --json` `` or the existing skill and
  command markers, and a pre-opsx file only with the
  `<!-- OPENSPEC:START -->`/`<!-- OPENSPEC:END -->` markers, a same-named file
  without them being the user's, stricter than the binary's by-name removal

#### Scenario: The shared-root ownership marker is the one exception

- **WHEN** `.agents/skills/.openspec-target` holds one tool id
- **THEN** it is a leftover once no non-leftover `openspec-*` skill remains
  under `.agents/skills`
