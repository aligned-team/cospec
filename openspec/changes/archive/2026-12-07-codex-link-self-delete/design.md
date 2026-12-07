# Design

## Context

Every removal of a path cospec no longer generates asks one question: is the
file at this path still what cospec wrote there (its stamped hash, or the hash
the manifest recorded)? A link can make that path and a path the same run just
wrote one file. Then the answer is yes, because the run has just written it, and
the removal deletes the file the run wrote. Nothing asked whether the two paths
are one file. The `.codex/skills` migration is the plain case: with
`.agents/skills` a link to `.codex/skills`, every "legacy copy" is a fresh
skill. The orphan sweep has the same blind spot (delivery `commands` with
`.claude/skills` linked to `.agents/skills`, one tool's command folder linked to
another's, `~/.minimax/skills` linked into the project), and so does the removal
of a manifest record whose folder now links to the current one.

The OpenSpec legacy-root moves already ask it: `moveOne` skips a source that is
its destination (`samePath`), and the one deleter refuses two names of one
inode. That is why those moves are not affected.

What a user sees. With `.agents/skills` a link to `.codex/skills`,
`cospec update` prints `cospec update: everything up to date` and
`Migrated 12 skill file(s): .codex/skills -> .agents/skills`, exits 0 and leaves
no skills; the next run writes and deletes them again, and
`cospec update --check` exits 1 on every run. The link the other way
(`.codex/skills` or `.codex` a link to the `.agents` side) and a link at one
skill folder or one `SKILL.md` do the same. OpenSpec 1.17.0 keeps its skills in
both shapes: its drift code skips a legacy skill whose real path is the current
one. With delivery `commands` and `.claude/skills` a link to `.agents/skills`,
the sweep of `.claude/skills/cospec-*` removes the 12 skills codex wrote in the
same run, and `update --check` then reports all 12 as `created`; OpenSpec 1.17.0
deletes them too in that shape. A home skills folder (`~/.minimax/skills`)
linked into the project, a tool's command folder linked to another tool's (24
commands removed), and a manifest record whose folder is now a link to the
current one do the same.

The smaller defects. A legacy-root move whose path is a link loop prints
`cospec: skipping legacy .agent/skills/openspec-explore/SKILL.md migration because it resolves outside this project`,
though the path is inside the project, and `cospec init` lists a copy kept for a
loop under `that cannot be read` with the trailer
`Fix their permissions, then run cospec init again to check them.`, which no
permission fixes. `cospec init --help` says `--yes` means
`Skip prompts; auto-remove detected opsx leftovers`, though since edit-aware
cleanup it removes only unedited OpenSpec leftovers in the project, as
`--remove-opsx` does, and it never skipped the GitHub Copilot cloud question. A
legacy-root copy kept because it differs from the copy in the new root is
reported with
`compare the two and delete the … copy once you have kept anything you customized`
even when it is an unedited file from an older OpenSpec release, which
`cospec init --remove-opsx` deletes. A `.codex/skills` (or `.kimi/skills`, or a
moved skill's folder) that is a link to an empty folder makes `cospec update`
exit 1 with `Failed: .codex/skills  ENOTDIR: not a directory, rmdir …`, because
the prune calls `rmdir` on the link.

## Decisions

- **D1. Identity, not hashes, decides whether a path is an old copy.** The
  migration asks per entry whether the `.codex/skills` copy is its
  `.agents/skills` replacement, by real path (the module's `samePath`) or by
  inode (a hard link): `sameFile`. Such a copy is skipped before it is read, so
  it is not removed, not reported, and not drift. The alternative, comparing
  bytes, cannot tell one file from two equal files.
- **D2. The per-copy question is the only one.** A `.codex/skills` that resolves
  to `.agents/skills` itself makes every copy its own replacement, so D1 skips
  each and nothing more is needed. One that resolves inside it (`.agents/skills`
  a link to `../.codex`) is no reason to skip: its copies are separate files,
  which the floor and OpenSpec 1.17.0 both migrate (OpenSpec prints
  `Migrated 6 skills: .codex → .agents` and keeps its skills), so cospec
  migrates them too and every skill under `.agents/skills` stays. An earlier
  draft skipped the whole migration for that shape and left those copies
  unmigrated and unreported.
- **D3. Every removal of an old path asks the same.** `generate()` builds the
  identities of the files it rendered, once and only when a removal asks
  (`isGenerated`), and the orphan sweep and the manifest-record loop skip a
  target among them. The record of a skipped path is dropped: cospec no longer
  writes a file by that name. This differs from OpenSpec 1.17.0 in the delivery
  shape, where OpenSpec removes the skills it reports up to date; cospec keeps
  them on purpose.
- **D4. An identity that cannot be taken is no identity.** `fileIdentity`
  answers "unknown" for any errno (an over-long link target, say), and the
  caller then makes the read it always made, which meets that errno as before.
  So no run crashes, fails or passes where it did not.
- **D5. A loop is named as one.** `placementOf` answers `inside`, `outside` or
  `loop` from `resolveTarget`; `resolvesInsideProject` is its `inside` answer. A
  move asks its two paths in the order it always did, and a loop's note uses
  `loopSentence`, the `LinkLoopError` wording. `init` lists a project file kept
  for a loop in its own group; `--json` keeps reason `unreadable`, since its
  `error` already names the loop and a new reason would change an existing
  value.
- **D6. The kept-copy line uses the deleter's proof.** A copy a move keeps
  because it differs is released output when `removalProof`'s `released-file`
  rule holds for its bytes, the rule `cospec init --remove-opsx` deletes by.
  `LegacyToolMove.released` lists those copies (not in `--json`), and the
  `Left …` line points at `--remove-opsx` only when every counted copy is in it.
  `init` with consent already offered each one to the deleter, so it keeps the
  compare line for any copy still on disk. The proof alone is not enough: the
  leftover scan does not list every copy: one reached through a link below the
  legacy tool root (the file itself, its skill folder, or `skills/`) is never
  listed, so `--remove-opsx` never deletes it, while a legacy tool root that is
  itself a link to a folder inside the project is listed. A copy is therefore
  marked only when the leftover classification also lists it as removable
  (`removableProjectFiles`, none while a failed read stops the project's
  removals). `init` intersects with the classification it already made. `update`
  makes the same classification, only when a move kept a copy the proof marks,
  with nothing written and its read failures left to `init`; in a store pointer
  repo (`initSkipsProjectFiles`, the `initPointerCheck` answer at the project),
  where `init` removes no project leftover, it marks none. A second, private
  rule (an `lstat` of the copy, say) would drift from the scan; asking the
  classification cannot.
- **D7. A link is no folder to prune.** `rmdirIfEmpty` removes an emptied folder
  after a move or the `.codex/skills` migration. A link there that leads to an
  empty folder made `rmdir` fail with `ENOTDIR` and the run exit 1. It now
  returns for a link, after the same `existsSync` and `readdir` it always made,
  so a link to a folder it cannot list still fails as before, and the only
  change is that the `ENOTDIR` failure becomes exit 0 with the link in place.
  `pruneLeftoverDirs` already skips anything that is not a directory by `lstat`,
  so it needs no change. On Windows `rmdir` of a directory link removes the
  link; that removal is gone too.
- **D8. Kilo Code's old folder, stated exactly.** cospec 0.11.2 and earlier
  wrote its commands to `.kilocode/workflows/cospec-<workflow>.md` and recorded
  each one in its manifest; 0.12.0 moved them to `.kilo/command/`. A real
  upgrade from cospec 0.11.2 shows that `update` removes all twelve (`removed`
  lines), keeps one edited since under
  `Kept N edited file(s) cospec no longer generates`, and leaves a file the
  manifest does not record, even a hand-placed `cospec-propose.md`. The docs
  said `update` "prunes cospec's own `cospec-<workflow>.md` there as stale",
  which a reader could take to cover a file cospec never recorded; the sentence
  now says which files go. No code changes.

## Risks / Trade-offs

- A hard link that joins a `.codex/skills` copy to its replacement is now kept
  where the floor removed the second name, which lost nothing. The brief asks
  for the same rule for every way of joining the two names, and one rule is
  easier to reason about.
- `isGenerated` stats every generated file once per run that removes anything.
  That is one `stat` per file, made only when a removal candidate exists.

## Operational surface

Local CLI only: no bind address, container or runner change, no secrets, no
connection limits. The wrapped binary stays the pinned 1.17.0 (accepted range
unchanged). The interactive surface is the `update`, `update --check`,
`update --dry-run` and `init` receipts, the stderr note of a skipped legacy
move, `doctor`'s `opsx-leftover-kept` remedy and `init --help`; no `--json` key
or value changes. Links and hard links behave the same on macOS and Linux (both
checked); the link rows skip on Windows, as the suite's other link rows do.
