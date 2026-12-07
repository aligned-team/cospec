# Proposal

## Why

cospec deletes the Codex skills it has just written when a link makes
`.codex/skills` and `.agents/skills` one place (`.agents/skills` a link into
`.codex`, or the reverse). The `.codex/skills` migration finds each "legacy
copy" unedited and removes it, so `update` leaves no skills and `update --check`
fails on every run. OpenSpec 1.17.0 keeps its skills in these shapes. The orphan
sweep and the manifest-record removal make the same mistake through a linked
skills or command folder. Beside these, a legacy-root move calls a link loop
"outside this project", `init --help` misdescribes `--yes`, a kept unedited
release copy gets compare-by-hand advice, and a link where an emptied folder is
pruned fails the run with `ENOTDIR`. The design's Context has the details.

## What Changes

- The `.codex/skills` migration skips a copy that is its own replacement: the
  same real path once links resolve, or the same file through a hard link.
  Nothing is removed, nothing is reported as migrated, and the copy is not drift
  for `update --check`, `update --dry-run` or `doctor` (no `legacy-layout`
  warning). A real, separate legacy copy still migrates as before, also beside a
  linked one and under a `.codex/skills` that sits inside `.agents/skills`.
- The orphan sweep (skills roots, command folders, home-scoped skills roots) and
  the removal of a manifest record cospec no longer generates skip a file that
  is the same file as one this run generated, so a link that makes an old path
  and a current one the same file never deletes what the run wrote. This is a
  deliberate difference from OpenSpec 1.17.0 in the delivery shape above.
- A legacy-root move whose path, or the legacy root itself, is a link loop says
  so on stderr: `because <path> is, or runs through, a link loop`. A link out of
  the project keeps today's text.
- `cospec init` lists a project file kept because a link on its legacy-move
  destination's path loops in its own group, `that run through a link loop`,
  with the trailer
  `Replace the looping link, then run cospec init again to check them.`
  `cospec doctor`'s `opsx-leftover-kept` remedy for such a file says to replace
  the looping link. Every other group keeps its text, and `--json` is unchanged.
  (A looping root config file is already a `Failed:` refusal, and the scan lists
  no looping file outside the project.)
- `init --yes` is described as what it does: it deletes unedited OpenSpec
  leftovers in the project, as `--remove-opsx` does, and keeps edited ones.
- The
  `Left N file(s) in <legacy root>/ that differ from the copy in <new root>/`
  line says, when every copy it counts is an unedited file from an OpenSpec
  release at a path a release wrote that the leftover classification lists as
  removable, that they are unedited files from an older OpenSpec release and
  that `cospec init --remove-opsx` deletes them. A group with an edited copy, a
  copy reached through a link, or any copy in a store pointer repo keeps today's
  line. `--json` is unchanged.
- A link where a legacy move or the `.codex/skills` migration would remove an
  emptied folder stays when it leads to a folder, and is no failure. Earlier
  releases failed the run with `ENOTDIR` when the link led to an empty folder.
- The docs say exactly what `update` does with Kilo Code's old
  `.kilocode/workflows/`: it removes the `cospec-<workflow>.md` files an earlier
  cospec wrote and recorded, keeps an edited one, and leaves every file the
  manifest does not record. No code changes for this.

## Capabilities

### New Capabilities

### Modified Capabilities

- `harness-workflows`: the `.codex/skills` migration, the orphan sweep and the
  manifest removal never take a file that is one this run generated; the
  legacy-root move names a link loop; the kept-copy line for release output; a
  link where an emptied folder is pruned stays.
- `opsx-migration-detection`: a leftover kept for a link loop is listed as such
  with a trailer that says what to do; the `init --yes` description.

## Impact

- `apps/cli/src/harness/legacy-skills.ts` (`migrateLegacySkills`, `moveOne`,
  `moveLegacyToolRoots`, `legacyMoveLines`, `rmdirIfEmpty`, the `sameFile` and
  `withRemovableReleased` helpers), `apps/cli/src/harness/scan-walk.ts` (a
  placement answer that tells a loop from a path outside the project, over the
  one containment comparison), `apps/cli/src/harness/leftover-classify.ts`
  (`removableProjectFiles`), `apps/cli/src/core/root.ts`
  (`initSkipsProjectFiles`), `apps/cli/src/commands/update.ts` (orphan sweep and
  manifest removal guard, the kept-copy line), `apps/cli/src/commands/init.ts`
  (loop group, kept copies a run deleted or the scan does not list),
  `apps/cli/src/commands/doctor.ts` (loop remedy),
  `apps/cli/src/core/command-table.ts` (`--yes` description).
- Tests: unit (`legacy-skills`, `scan-walk`, `read-site-inventory`), a new
  integration file for the link class across `update`, `update --check`,
  `update --dry-run`, `init`, `doctor`, human and `--json`, and rows in
  `legacy-tool-roots` and `leftover-unreadable`.
- Docs: `apps/docs/guide/harness-setup.md`, `apps/docs/reference/commands.md`,
  `apps/docs/concepts/how-it-relates-to-openspec.md`; `.agents/shared.md` for
  the rule that a removal never takes a file the run generated.
- No `--json` key is added, removed or retyped.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
