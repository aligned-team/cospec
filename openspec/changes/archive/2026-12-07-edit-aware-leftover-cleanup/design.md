# Design

## Context

Leftover handling lives in `commands/init.ts`: `isLeftoverCandidate` and
`leftoverScanFiles` walk the scan roots (`walkProjectFiles`, visiting only
regular files), `isOpsxLeftover` decides provenance ("Prov") from text,
`opsxLeftoverFiles` adds the `.agents/skills/.openspec-target` marker
(`TARGET_MARKER_CONTENT`), `probeAgentsFile` adds `openspec/AGENTS.md`, and
`removeOpsxFiles`, `removeHomeSkillFile` and `stripLegacyConfigBlocks`
(`harness/legacy-config-blocks.ts`) delete or strip whatever Prov accepted.
`doctor`'s `checkOpsx` lists the same set. `harness/legacy-skills.ts` already
ports upstream's normaliser (`normalizeGeneratedSkill`, private) and
`legacySkillEquivalent`; `moveOne` drops a legacy copy with `rmSync`.

PR 6 (`harness-write-safety`, archived in this base) landed what this design
consumes: the cleanup decision `generation.writeFailed` (`cleanupBlocked` in
`init`), `assertInsideProject` / `OutsideProjectError` / `LinkLoopError` and
`reachesWithoutLink` (`harness/scan-walk.ts`), errno isolation through
`isolatedWriteFailure` and `failureRecorder` (a failed leftover delete or strip
is already a `failed` entry, exit 1, blocking nothing), `normalizeEquivalent`
(BOM + CRLF, `core/managed-files.ts`), and `openspec/AGENTS.md` detection.

OpenSpec 1.17.0 ships `dist/core/shared/released-generated-fingerprints.js`:
2867 sorted 16-hex fingerprints of every non-empty file `init --tools all` wrote
in 42 releases (0.12.0 to 1.16.1), project and home, `openspec/` and root files
included, and 1130 project paths (skills, opsx/openspec commands, the
`.openspec-target` marker; no root files, no `openspec/`, no home). So the
fingerprint set alone is not a leftover test: a default `openspec/config.yaml`
is "released". Upstream judges only paths its own rules name; cospec's floor is
today's tree: nothing may be deleted that today keeps, and nothing listed today
may go unlisted.

## Goals / Non-Goals

**Goals:**

- No deletion of a byte the user typed: removal needs two independent keys and
  is re-decided from fresh bytes at delete time, in one module.
- The port of upstream's normalisation and table is provably upstream's, and a
  pin bump cannot silently leave it stale.
- Every leftover today lists stays listed (removable or kept, with a reason).

**Non-Goals (not in PR 7):**

- Any unasked removal in `init` or `update`; `update` gaining an OpenSpec
  leftover step; widening `moveOne` to upstream's `isRedundantLegacyCopy`.
- Any way to delete an edited or unrecognised leftover (`--force`, a new flag);
  an interactive removal prompt (owner decision).
- Upstream's all-or-nothing rule and sweep preconditions (`folderOwners`,
  `migrationPending`, `replacedBeforeCleanup`).
- Recapturing historical releases, per-path or full-length fingerprints,
  compaction, reading the table from the embedded bundle.
- Any change to link containment (PR 6); the CRLF/BOM rule for cospec's own
  hashes; Cline/Qwen `legacyCommandPaths` (PR 1); the 2.0 notice.
- Pre-opsx home Codex prompts `openspec-{apply,archive,proposal}.md`; changing
  `isOpsxLeftover`'s heuristics; listing a file at a released path that is
  neither release output nor Prov; a doctor finding for Codex global prompts; a
  file-size cap; an atomic block strip; quarantine-then-delete. An edited file
  whose content carries none of that provenance (OpenSpec 1.0.0's Codex prompt
  never did) therefore stays unlisted; the spec and the docs say so.

The scan's reads are covered by decision **U** below: what the scan cannot read
is never worse than today's scan made it, and never judged or removed.

## Decisions

### T. The table

- **T1. Vendored verbatim as a generated TS module.**
  `apps/cli/src/harness/released-fingerprints.ts` exports `RELEASED_TABLE_PIN`,
  `RELEASED_TABLE_FIRST_RELEASE`, `RELEASED_GENERATED_FINGERPRINTS` and
  `RELEASED_GENERATED_PATHS`, one entry per line in upstream order, in `bun fmt`
  style, with upstream's `// Releases:` and `// Not captured:` header lines and
  a header naming the source, MIT and "OpenSpec Contributors". Written only by
  `scripts/mise-tasks/vendor/released-fingerprints.ts`, which imports the pinned
  package's data-only module by resolved path. Rejected: per-path maps (a cospec
  capture of 42 releases with no oracle), JSON under `src/vendor/` (`heavy()` in
  `complete-lazy.test.ts` would not cover it).
- **T2. Startup.** About 114 KB of source. Only `harness/released-output.ts`
  imports it; the lookup `Set` is built on first use; `__complete` never loads
  it (S20).
- **T3. Regeneration is part of `vendor:openspec`** (both modes; `--check`
  rebuilds to a temp file and compares), so a pin bump already runs it and
  `vendor:openspec:check` gates drift.
- **T4. Pinned-release supplement.**
  `apps/cli/src/harness/released-fingerprints-pinned.ts`
  (`PINNED_SUPPLEMENT_RELEASE`, `PINNED_SUPPLEMENT_FINGERPRINTS`,
  `PINNED_SUPPLEMENT_PATHS`), empty at 1.17.0, written only by the coverage test
  (T6) under `COSPEC_FIXTURE_WRITE=1`; in normal mode the test asserts it is
  exactly the pinned output minus upstream's arrays, so it self-prunes.
  Rejected: capturing inside `vendor:openspec` (`--check` would run 18 pinned
  inits on every `mise run check`).
- **T5. Drift tests:** `test/unit/harness/released-fingerprints-pin.test.ts`
  (both stamps equal `PINNED_OPENSPEC_VERSION`),
  `test/contract/released-fingerprints-drift.test.ts` (deep equality in order
  with the pinned dist, imported through `openspecPackageDir()`; the message
  names `mise run vendor:openspec`), `vendor:openspec:check`, and T6.
- **T6. Coverage:** `test/contract/released-output-coverage.test.ts` runs the
  pinned binary (`{ runtime: 'node' }`, private HOME/XDG/CODEX_HOME) over
  upstream's capture matrix (profiles `core`, `all` and the former default sets
  `ten`, `four`, `five`, `six`, each under deliveries `both`, `skills`,
  `commands`; `--tools all`) and asserts every non-empty tool-folder file is P
  and F, every home prompt and skill is F, every root block is block-F. Split
  over a shared support module if a contract shard runs over budget.
- **T7. Licence:** `third-party-notices.ts` gains one intro sentence naming the
  table as part of `@fission-ai/openspec`, covered by its MIT notice;
  `THIRD-PARTY-LICENSES.md` regenerated. Test fixtures carry a `SOURCE.md`
  (upstream at tag v1.17.0, MIT) and never ship.

### F. The fingerprint port

- **F1. `apps/cli/src/harness/released-output.ts`** exports
  `normalizeGeneratedContent` (upstream's frontmatter-version step over
  `normalizeEquivalent`; the copy in `legacy-skills.ts` is deleted),
  `fingerprintGeneratedContent` (`sha256(utf8).hex.slice(0, 16)`),
  `decodeGenerated(bytes)`
  (`TextDecoder('utf-8', { fatal: true, ignoreBOM: true })`, undefined on
  invalid UTF-8), `isReleasedContent` (vendored ∪ supplement), `isReleasedPath`,
  `extractOpenSpecBlock` (`findMarkerBlock` over CRLF → LF, built on
  `findMarkerIndex` / `isMarkerOnOwnLine`, now exported from
  `legacy-config-blocks.ts`), `hasReleasedOpenSpecBlock`, `SHARED_ROOT_IDS`
  (rows with `skillsDir: '.agents'`: codex, agents, amp, antigravity, gsd, zed),
  `isSharedRootMarker` (``normalizeEquivalent(c) === `${id}\n` `` for an id in
  `SHARED_ROOT_IDS`), `legacySkillEquivalent` (moved), `RECOGNIZED_RANGE`
  (`0.12.0–1.17.0`).
- **F2. Nothing beyond upstream's normalisation**: no trailing-whitespace,
  final-newline or lone-CR handling, since anything extra widens "unedited".
- **F3. Strict UTF-8** is a deliberate stricter divergence: invalid UTF-8 is
  never released (upstream decodes leniently). `ignoreBOM: true` keeps every BOM
  so the normaliser strips exactly one, as upstream's `readFileSync` path.
- **F4.** Equality with upstream is S6, cell for cell.

### C. Classification (`harness/leftover-classify.ts`)

Keys for a whole file: **P** `isReleasedPath(relpath)`; **F** `decodeGenerated`
succeeds and `isReleasedContent`; **M** both OpenSpec markers present, required
only at a pre-opsx command path (`isPreOpsxCommandPath`: `isLegacyCommandPath`
and an `openspec-*` file name, or a `directory` entry's managed name); **Prov**
today's `isOpsxLeftover`, unchanged, read from the same lenient text as today;
**V** `metadata.author: cospec`, or emitted this run.

- **C1. Verdict for a project file candidate, first match wins:** V → not a
  leftover; P ∧ F ∧ M → removable; Prov ∧ ¬F → kept `edited`; Prov ∧ F → kept
  `unrecognized-path` (release output, but not at a path where a release wrote
  that file); otherwise not a leftover (a user's file stays silent). Rejected: F
  alone for provenance-proven files: an unchanged backup copy at a new name
  would be deleted; P costs nothing on real projects (every legacy-move path and
  every file Prov accepts in five release corpora is at a released path).
- **C2. M is the plan's Cline/Qwen finding generalised to its class.** The
  1.17.0 binary checks the markers only for `directory` entries
  (`isGeneratedLegacyCommand`) and removes every `files`-type
  `LEGACY_SLASH_COMMAND_PATHS` match by name under `--force` or a yes (its
  unasked `update` cleanup requires every file to be released output). cospec
  requires the markers at every pre-opsx command path, and P ∧ F. Every pre-opsx
  command in the 0.12.0 and 0.23.0 corpora carries them, so M costs nothing on
  release output. `isOpsxLeftover`'s comment claiming upstream's rule is
  corrected.
- **C3. Classes:**

| Class                                                                                                           | Candidate                                                                                            | Removable when                                                                                                     | Kept when                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Skills and commands (every serializer), OpenCode commands, pre-opsx commands                                 | walk + `isLeftoverCandidate`                                                                         | C1                                                                                                                 | C1                                                                                                                                                                                            |
| H. Released paths outside today's scan (`.kimi/skills`, `.windsurf/{skills,workflows,commands/opsx}`, 46 paths) | walk roots gain the released paths' top folders; `isLeftoverCandidate` also accepts `isReleasedPath` | C1                                                                                                                 | C1                                                                                                                                                                                            |
| B. `.agents/skills/.openspec-target`                                                                            | the literal path                                                                                     | HEAD's shape, `isSharedRootMarker`, and no `openspec-*` `SKILL.md` left once this run's removals are done          | HEAD's shape and no non-leftover skill left: a kept leftover skill → `skills-kept`; otherwise not a shared-root id + newline → `edited`. A non-leftover skill left → not a leftover, as today |
| C. OpenSpec block in the 8 `LEGACY_CONFIG_FILES`                                                                | `hasOpenSpecMarkers` (unchanged)                                                                     | an own-line block exists and `hasReleasedOpenSpecBlock`                                                            | no own-line block → `markers-share-line`; block not released → `edited`; the file left byte-identical                                                                                         |
| F. `openspec/AGENTS.md`                                                                                         | PR 6's rule (literal path, `reachesWithoutLink`, the released opening)                               | the released opening and F of the whole file                                                                       | Prov ∧ ¬F → `edited`; Prov ∧ F without the opening (an OpenSpec skill's frontmatter) → `unrecognized-path`                                                                                    |
| D. Home skills                                                                                                  | today's rule (Prov)                                                                                  | name in `OPENSPEC_SKILL_DIRS`, F, replacement emitted this run                                                     | ¬F → `edited`; F with another name → `unrecognized-path`; replacement not emitted → `not-replaced`                                                                                            |
| E. Codex global prompts                                                                                         | the 12 `opsx-<id>.md` names, regular file (unchanged)                                                | F, replacement emitted this run                                                                                    | ¬F → `edited`; `not-replaced`                                                                                                                                                                 |
| G. Legacy-root move drop                                                                                        | n/a                                                                                                  | unchanged: destination byte-equal or `legacySkillEquivalent`, source released, destination a separate regular file | `preserved-modified` (differs), or `preserved-linked` (same bytes, destination a link or the copy's hard link; C5); the copy is then a class A/H candidate                                    |

Two names for one realpath (`CLAUDE.md -> AGENTS.md`, or two hard links both in
the project) share one strip and one outcome; each name is still listed
(`stripReleasedBlocks` groups the names by device and inode and strips through
the first). A root config file with more hard links than its names among the
root config files (a symbolic link is a name, not a hard link) is kept, reason
`hard-linked` (`configFileNames` groups them for the classification and the
strip alike): written in place, it would change under a name outside the project
that containment of this name cannot see. Today's run wrote through it and
exited 0, so keeping it, not failing, is the floor; the deleter still refuses
one that gained a hard link after the classification (`failed`,
`refused: <file> has another hard link, which may be outside the project`). The
binary writes through it.

A leftover under a legacy tool root whose legacy-move destination resolves to it
through a symbolic link is kept, reason `link-target`, whatever its bytes
(`legacyLink`, over `legacyMoveDestinations` and its inverse `legacyMoveSources`
in `harness/legacy-move-files.ts`). The link may be anywhere on the
destination's path from the new tool root down: the file, a folder above it
(`.kimi-code/skills/openspec-explore`, `.kimi-code/skills`) or the root itself
(`.kimi-code`). `link` names the first link on that path. The tool reads the
copy through it, so deleting the copy would break it (a file link dangles; a
folder link loses the file). The destination's own name is the same file: when
the scan reads it (the link is a root the scan walks: the tool root, or the
shared `.agents/skills`), it is kept the same way, with the same `link`. A
destination that is missing, holds a file of its own, or passes through a link
that leads nowhere (dangling) is no such link. A link loop, or a folder on the
way that cannot be searched, leaves where the destination leads unknown: the
copy is kept as `unreadable`, `error` the loop refusal or the errno naming the
destination, never removed, and nothing stops (exit 0, as the floor). The
deleter asks again right before the unlink, under either name, through
`linkLeadingHere` (a link that appeared since: kept `changed-during-run`; a loop
there: kept; an unsearchable folder there: `failed`, R1's table). Pruning never
removes a folder a kept link resolves to, or one holding what it resolves to
(R4). A file that is no leftover stays silent. Observed on 1.5.0 trees, a link
back at the file, the skill folder, `skills/` and the tool root, under each of
the four legacy roots (16 shapes): the floor deleted the copy under `.codex/`
and `.agent/` in every shape, and under `.kimi/` and `.windsurf/` for the
tool-root link (through the new-path name); the pinned binary's `update` and
`init --tools <id> --force` kept it in every shape and rewrote it through the
link with its current file (named difference 3); this tree keeps it byte for
byte in every shape, with `init` with and without `--remove-opsx`, `update` and
`doctor`, and the link still resolves.

### U. What the scan cannot read

Every read the classification makes, in the project and under the home
directory, that fails for a permission or a path type (`isolatedWriteFailure`'s
errnos), or meets a link loop (the `LinkLoopError` refusal), judges nothing and
removes nothing. Its outcome is no worse than today's scan (cospec 0.12.1) gave
the same read, which the owner ruled is the floor (table measured by running
today's build over shape × place × command):

| Read                                                                                                                                                                                                                                                                                                                | Today's scan                                      | Outcome (`ScanReads`)                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| a folder listing under a root it walked (`scanRoots`, legacy command roots, `.agents/skills`); `openspec/AGENTS.md`; a root config file read or loop                                                                                                                                                                | listed (`init` exit 1); `doctor` crashed or ERROR | `failed`: `init` `Failed:` (exit 1), removals unchanged; `doctor` `unreadable-file` ERROR or `refused-path`                                            |
| a class A candidate file; a root config file `stat` fails on (not a loop); the home skills dir listing; a home skill file, any name                                                                                                                                                                                 | crashed with a bare errno                         | `failed` and `stopped`: listed as above, and no removal that run never reached (project: none; home: no home file); receipt `Leftover cleanup skipped` |
| a class H candidate (or any file under `.kimi`, a root it never walked); a home skill folder at one of `OPENSPEC_SKILL_DIRS` it cannot search or that loops; a Codex prompt (listed by name); a root config file or `openspec/AGENTS.md` it took for outside (Bun cannot take a mode 000 file's real path on macOS) | not read (exit 0)                                 | `unread`: kept, reason `unreadable` with the error, in `found` and `kept`, never removed, exit 0; `doctor` `opsx-leftover-kept` WARNING                |
| a folder under `.kimi`; a home skill folder at any other name (cospec's own included); the home skills dir it cannot stat; a Codex prompts dir it cannot search, loops or is a file; a mode 000 folder on macOS                                                                                                     | not read (exit 0)                                 | nothing: no listing, no finding                                                                                                                        |

A path that is not there (`ENOENT`, `ENOTDIR` below it) hides nothing and is
skipped. The rows keep today's per-platform answer where it had one (macOS
skipped a mode 000 folder, root config file and `openspec/AGENTS.md`; Linux
reads them and fails).

The rows above cover only the leftover scan's own reads. Three reads come before
it and are not changed here: they end the run on a bare errno exactly as today,
so the scan never gets to judge what they meet. PR 8
(`unreadable-managed-files`) owns changing them.

| Read before the scan                                                                                                                                                                                                                       | Today                                                                  | Outcome                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| harness detection (`hasHomeSkillEvidence`, from `detectHarnesses` and the shared-root owner check) reads each skill under a home skills dir, an OpenSpec-only one among them, until it finds a cospec skill (or, for the owner check, any) | crashed with a bare errno (`init`, `update`, `doctor`), before writing | unchanged; answering would let `init` and `update` write what today's run never wrote |
| a legacy-root move reads a legacy copy beside its replacement (`samePath`'s real path on macOS, `equivalent`'s read elsewhere)                                                                                                             | crashed with a bare errno (`init`, `update`, `update --check`)         | unchanged                                                                             |
| doctor's harness-markdown walk lists each folder under the scan roots before `checkOpsx` runs (Linux: a mode 000 folder there; macOS passes it over)                                                                                       | crashed with a bare errno                                              | unchanged; the leftover scan's own listing of that folder is never reached            |

So the U rows for a home skill file and for a folder under a harness's own
folders hold only when the run gets that far: detection found a cospec skill
first, or, for a folder, on macOS or under a legacy command root the
harness-markdown walk does not visit. `leftover-unreadable.test.ts` pins the
first two rows at today's exit and stderr, and the third on Linux, each marked
for PR 8. Doctor's sidecar walk, and an unreadable managed file, are PR 8's too.

- **C4. The floor holds by construction:** every Prov file is removable or kept;
  every block, home prompt and home skill today lists is removable or kept; the
  marker is listed whenever today lists it (S21).
- **C5. Rows 4 and 5.** Row 4: the 46 paths become candidates through the
  existing walker (containment and nested-checkout pruning unchanged; an
  unreadable folder is reported under the roots it walked and passed over under
  `.kimi`, U); upstream's sweep preconditions are not ported (they exist because
  upstream deletes unasked). Order is unchanged: before-generation moves,
  generate, after-generation moves, classify, so a moved file is judged at its
  new path. Row 5: `moveOne` keeps its outcomes and gains no deletion; its
  equal-drop goes through the deleter (`dropLegacyCopy`) in a real run only, the
  `dryRun`/`probe` branches PR 6 added stay as they are. A copy the move keeps
  is a leftover at a released path: `init` lists it, `--remove-opsx` deletes it
  when F, and the receipt's `Left N file(s)…` line counts only copies still on
  disk; `migration` entries are unchanged. One case changes `update`'s output
  and `migration` relative to today: a destination with the same bytes that is a
  symbolic link, or a hard link of the copy. Today's `moveOne` dropped the copy
  (`removed`); `dropLegacyCopy` never drops it beside a link (R2), so `moveOne`
  now classifies it first, in a plan and in a run alike, as `preserved-linked`:
  the copy stays, `LegacyToolMove.linkedInPlace` counts it, and the line reads
  `Left 1 file in .kimi/ whose copy in .kimi-code/ is a link, so it was not deleted. Check where the link leads, then delete the .kimi/ copy by hand.`
  (plural: `…whose copies in .kimi-code/ are links…`), never "differs". It is
  not a move, so `update --check` exits 0 for it where today's exited 1 (today's
  `update` then deleted the copy); without the plan's classification the check
  would stay red after every `update`. Every outcome today reports correctly is
  unchanged. A link at the destination, or at a folder above it or the tool
  root, that leads back to the copy is `samePath`, as today: nothing moves, and
  the classifier keeps the copy as `link-target` (C3). `init` moves the roots
  needing no consent before it selects tools (every row, upstream's order), then
  the selected tools' roots; the second call passes `consentOnly`, so it handles
  only the roots needing consent (`.windsurf/`) and no root twice. The floor
  made the second call over every selected root, so for a copy kept under a root
  needing no consent (`.kimi/`, `kimi` selected) `init` printed the `differs`
  line twice and put two `preserved-modified` entries in `migration`, and a move
  that failed or was skipped was recorded or warned about twice. Each now
  appears once, as in `update`, which makes one call; this changes that `init`
  output relative to the floor.

### R. The deleter (`harness/leftover-remove.ts`)

`removeLeftover(cwd, target, ctx)`, `stripReleasedBlock(cwd, relpath)`,
`dropLegacyCopy(cwd, from, to)` and `pruneLeftoverDirs(cwd, removed, table)`
return `deleted | kept(reason) | gone | failed(error)`, with `beforeRead` and
`beforeUnlink` seams for tests. Callers pass a target (path and rule), never a
verdict.

- **R1. Steps for a file:** `lstat` the leaf: a link is kept
  `changed-during-run` (the scan lists only regular files), whatever it points
  at. Containment: `assertInsideProject` (project), the home location rule
  (home: directly in the resolved prompts dir, or
  `<homeSkillsDir>/openspec-<dir>/SKILL.md`), and for `openspec/AGENTS.md`
  `reachesWithoutLink`; a refusal (`OutsideProjectError`, `LinkLoopError`) is
  handed to `failureRecorder` and listed under `Failed:`, as every removal PR 6
  guards; a path now inside a nested checkout is kept `changed-during-run`. Then
  `open(O_RDONLY | O_NOFOLLOW | O_NONBLOCK)` (Windows: no `O_NOFOLLOW`; the
  `lstat` above refuses a link), `fstat` must be a regular file, read the bytes
  from the handle, close. The rule on those bytes (`removalProof` in
  `leftover-classify.ts`, the "removable" answer `judge` gives) must say
  removable, else kept `changed-during-run`. Containment is checked again after
  the read, then `lstat` dev/ino, size, mtime and ctime must equal the handle's
  (an atomic-rename save makes a new inode; an in-place edit changes the rest).
  A `released-file` target that its legacy-move destination now reaches through
  a link, under either name (`linkLeadingHere`, the classifier's question, C3),
  is kept `changed-during-run`; a loop on the destination's path is kept, an
  unsearchable folder there `failed`, by this table at the `recheck` stage. Then
  `unlinkSync`. `ENOENT` anywhere → `gone`; `ELOOP` from the leaf `lstat` → the
  link-loop refusal (`failed`), later → kept; `ENXIO`/`EOPNOTSUPP` from the open
  (a socket or device) → kept; an errno `isolatedWriteFailure` classifies →
  `failed`; anything else propagates. `removalErrorOutcome` is that one table.
- **R2. Strip:** the same steps, following an inside-resolving link to the root
  file as today; `hasReleasedOpenSpecBlock` re-checked on the fresh text; the
  result written in place through a read-write handle (no `O_CREAT`) proved
  unchanged by `fstat`, so a file that vanished is not recreated.
  `dropLegacyCopy` reads both copies from no-follow handles, requires `from` at
  a released path, byte-equal or `legacySkillEquivalent` to `to`, and the two
  distinct files; `to` missing, a link, or changed before the unlink keeps
  `from`. No removal deletes a legacy copy that a link on its new path leads
  back to, at the file, a folder above it or the tool root (C3), under either of
  its names. The pinned binary deletes no such copy either: run over 1.5.0 trees
  in all 16 shapes (four legacy roots, a link at the file, the skill folder,
  `skills/` and the tool root), its `update` and `init --tools <id> --force`
  kept the copy, rewritten through the link with its current file. So this is no
  difference in what is deleted; the one difference is that cospec leaves the
  bytes alone (named difference 3).
- **R3. Containment refusal is `failed`, not `kept`.** Rejected: the binding
  design's "kept, changed-during-run" for it, which would turn today's `Failed:`
  / exit 1 for a refused strip into exit 0 (passing where today refuses) and
  break class consistency with PR 6's removals.
- **R4. Pruning** (`rmdirSync` only, never recursive; `ENOTEMPTY`, `EEXIST`,
  `ENOENT`, `ENOTDIR` expected; isolated errnos → `failed`): the immediate
  parent of each deleted project file (never `openspec/`, never the project
  root, never a link, re-checked inside and not nested); each
  `legacyCommandDirs` entry once empty; for a copy a legacy-root move kept this
  run (`legacyCopies`: the `migration` entries `preserved-modified` or
  `preserved-linked`) and the deleter then deleted, that root's `skills/`,
  `workflows/` and the root once empty (what `moveLegacyToolRoots` already
  settles); at home only an `openspec-*` skill folder. Never a project folder a
  kept `link-target` link (`keptLinks`) resolves to, or one holding what it
  resolves to, so the link never dangles; a link that leads nowhere guards
  nothing. Deleting any other file under a legacy root (a pre-opsx command, a
  class H file no move kept) prunes only its own folder, as today. The pinned
  binary is no single oracle here: run over 0.12.0 and 0.23.0 `init --tools all`
  trees, its `update` deletes the pre-opsx commands under `.windsurf/workflows/`
  and leaves both `.windsurf/workflows/` and `.windsurf/`, while its own
  after-generation move step, which runs for every tool, removes an emptied
  `.agent/`; over 1.0.0 and 1.5.0 trees it moves `.windsurf/` and `.kimi/` and
  removes the emptied roots. So cospec keeps today's rule. Replaces
  `rmSync(dir, { recursive: true })`, where a file created after the emptiness
  check would be deleted.
- **R5. Deleted functions:** `removeOpsxFiles`, `removeHomeSkillFile`,
  `stripLegacyConfigBlocks`, `moveOne`'s `rmSync(source)`.

### K. Consent (unchanged)

Project leftovers: `--remove-opsx` or `--yes`; home leftovers: `--remove-opsx`
only; no prompt is added and the three docs lines claiming one are corrected.
`update` and `doctor` delete or write no OpenSpec file (legacy moves excepted).
`init --force` keeps its meaning and does not touch leftovers. When
`cleanupBlocked`, the deleter is never called; classification is still computed
and reported.

## Module layout

| File                                                 | Role                                                                                                                                                                       | Writes or deletes?                        |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `src/harness/released-fingerprints.ts`               | generated upstream arrays (T1)                                                                                                                                             | no                                        |
| `src/harness/released-fingerprints-pinned.ts`        | generated supplement (T4)                                                                                                                                                  | no                                        |
| `src/harness/released-output.ts`                     | the port (F1)                                                                                                                                                              | no                                        |
| `src/harness/leftover-classify.ts`                   | candidates and verdicts (`judge`, `classifyLeftovers`), one function `init` and `doctor` both call                                                                         | no (S2)                                   |
| `src/harness/leftover-remove.ts`                     | the one deleter of another tool's files (R)                                                                                                                                | yes, only here                            |
| `src/commands/init.ts`                               | wiring, receipt, `--json`; re-exports `isOpsxLeftover`, `isLeftoverCandidate`, `leftoverScanFiles`, which live in `leftover-classify.ts` (the scan returns bytes and text) | no leftover delete or strip               |
| `src/commands/doctor.ts`                             | `checkOpsx` findings                                                                                                                                                       | its closure excludes `leftover-remove.ts` |
| `scripts/mise-tasks/vendor/released-fingerprints.ts` | table generator                                                                                                                                                            | writes the generated module               |

`LeftoverRule = released-file | openspec-agents | shared-root-marker | home-skill | codex-prompt | config-block`;
`KeptReason = edited | unrecognized-path | markers-share-line | not-replaced | changed-during-run | skills-kept | unreadable | hard-linked | link-target`.
`harness/legacy-move-files.ts` holds `legacyMoveFiles` and
`legacyMoveDestinations`, pure path arithmetic the move and the classifier
share. `harness/scan-walk.ts` holds `ScanReads` and `recordRead`, the one place
a failed read is sorted by decision U.

## User-visible contract

`<range>` renders `RECOGNIZED_RANGE` (`0.12.0–1.17.0`).

**`cospec init` receipt** (same positions as today):

- Removable, no consent:
  `Found M leftover openspec (opsx) file(s) — two propose commands confuse agents:`,
  the sorted paths, then
  `Re-run with --remove-opsx to delete them (only files exactly as an OpenSpec release wrote them).`
  The "These files will be deleted entirely. Back up any custom content before
  proceeding." line is removed.
- Consent: `Removed M leftover openspec (opsx) file(s).` where M counts the
  deleter's `deleted` outcomes (omitted when M = 0).
- Kept `edited`:
  `Kept K openspec (opsx) file(s) that differ from every file OpenSpec <range> generated (likely edited):`,
  paths,
  `Move anything worth keeping into the matching cospec skill or command, then delete them by hand.`;
  without consent the header reads
  `Found K openspec (opsx) file(s) that differ from every file OpenSpec <range> generated (likely edited); --remove-opsx keeps them:`.
- Kept `unrecognized-path`:
  `Kept K openspec (opsx) file(s) that match OpenSpec output at a path no OpenSpec release wrote (likely a copy):`,
  paths, `Delete them by hand if you no longer need the copies.`; without
  consent `Found K … (likely a copy); --remove-opsx keeps them:`.
- Kept `skills-kept`:
  `Kept K openspec (opsx) file(s) that describe OpenSpec skills kept above:`,
  paths, `They go once those skills are gone.`
- Kept `changed-during-run` (consent only):
  `Kept K openspec (opsx) file(s) that changed while cospec init ran:`, paths,
  `Run cospec init --remove-opsx again to re-check them.`
- Kept `unreadable` (U): `Kept K openspec (opsx) file(s) that cannot be read:`
  (without consent `Found K … that cannot be read; --remove-opsx keeps them:`),
  each path with its error,
  `Fix their permissions, then run cospec init again to check them.`; a root
  config file:
  `Left K project config file(s) unchanged that cannot be read to look for an OpenSpec block:`
  (without consent
  `Found K project config file(s) that cannot be read to look for an OpenSpec block; --remove-opsx leaves them unchanged:`);
  a home file:
  `Kept K openspec file(s) outside this project that cannot be read:` (without
  consent `Found K … that cannot be read; --remove-opsx keeps them:`). A
  stopping read (U) adds, after `Failed:`,
  `Leftover cleanup skipped: a path listed under Failed: could not be read. Fix it, then run cospec init --remove-opsx again.`
- Kept `link-target`:
  `Kept K openspec (opsx) file(s) that a link on their new path leads to:`
  (without consent `Found K … leads to; --remove-opsx keeps them:`), each path
  followed by `(the link <link> leads to it)`, then
  `The tool reads them through that link, so deleting them would break it: replace the link with a copy of what it leads to first, then delete them by hand.`
  `<link>` is the first link on the new path: the file itself, a folder above
  it, or the tool root.
- Blocks: `Removed OpenSpec markers from X`; inline
  `Left X unchanged: its OpenSpec markers share a line with other text.`; edited
  `Left X unchanged: its OpenSpec block differs from every block OpenSpec <range> wrote (likely edited). Remove the block by hand.`;
  changed
  `Left X unchanged: it changed while cospec init ran. Run cospec init --remove-opsx again to re-check it.`;
  hard-linked
  `Left X unchanged: it has another hard link, which may be outside the project. Remove the block by hand.`
  Without consent the existing header, list and closing line stay, an edited
  entry gaining
  `  (its block differs from every block OpenSpec <range> wrote, likely edited: --remove-opsx keeps it)`.
- Home: `Removed N openspec file(s) outside this project:` and
  `Found N openspec file(s) outside this project:` stay, closing with
  `Kept: this run wrote no cospec skill to replace them.` or
  `Re-run with --remove-opsx to delete them (only files exactly as an OpenSpec release wrote them).`;
  edited home files:
  `Kept K openspec file(s) outside this project that differ from every file OpenSpec <range> generated (likely edited):`,
  absolute paths,
  `Other projects may still use them; delete them by hand once none does.`
  (without consent `Found K … (likely edited); --remove-opsx keeps them:`). A
  home file kept as `unrecognized-path` or `changed-during-run` has the same
  groups (`… under a name no OpenSpec release wrote (likely a copy)` with the
  same closing line; `… that changed while cospec init ran` with
  `Run cospec init --remove-opsx again to re-check them.`). A `not-replaced` one
  stays under `Found N openspec file(s) outside this project:` with
  `Kept: this run wrote no cospec skill to replace them.`, with or without
  consent (the flag would not remove it either).
- Legacy move lines: count only copies still on disk (C5), the `differs` line
  for `preserved-modified` and the `is a link` line for `preserved-linked`.

**`cospec init --json`** (additive, `version` stays 1): `opsx.removable`,
`opsx.kept` (with `reason`, `error` for `unreadable` and `link` for
`link-target`) and `opsx.deleted`, entries
`{ path, scope: "project" | "home", kind: "file" | "block" }`. `removable` and
`kept` partition `found` minus entries that vanished during the run; a file the
deleter refused moves to `kept`. `deleted` is `[]` without consent and when
cleanup is blocked; under consent `removable` minus `deleted` is exactly the
`failed` entries or the blocked case. `found` keeps its shape (project relpaths,
block relpaths, then `{path, scope: "home", removed}`) and grows with row 4 and
C1's second step; `removed` keeps today's computation
(`opsxWanted && !cleanupBlocked`), and is false too when a stopping read (U)
stops the project's removals. A copy a legacy-root move drops because its
replacement already holds the same file is the move's deletion, reported in
`migration` as `removed`, and is in neither `removable` nor `deleted`.
`init --json` mirrors no upstream document, so the key oracle is untouched.

**`cospec doctor`:** `opsx-leftover` (WARNING) is exactly what
`init --remove-opsx` would delete or strip, messages unchanged, a home skill's
remedy ``run `cospec init --harness <id> --remove-opsx` to delete it``.
`opsx-leftover-kept` (WARNING, new) is the classification's `kept`: edited file
`edited openspec (opsx) file: <path> — it differs from every file OpenSpec <range> generated`
/
`move anything worth keeping into the matching cospec skill or command, then delete it by hand (cospec init --remove-opsx keeps it)`
(home adds `; other projects may still use it`); unrecognized path
`openspec (opsx) file at a path no OpenSpec release wrote: <path>` /
`delete it by hand if it is a copy you no longer need (cospec init --remove-opsx keeps it)`;
skills-kept `openspec skills-root marker kept with its skills: <path>` /
`it goes with cospec init --remove-opsx once the openspec-* skills beside it are gone`;
edited block
`edited openspec marker block in <file> — it differs from every block OpenSpec <range> wrote`
/
`move anything worth keeping out of the block, then delete the lines from <!-- OPENSPEC:START --> to <!-- OPENSPEC:END --> by hand`;
inline block: message and remedy unchanged, moved here; hard-linked block
`leftover openspec marker block in <file>, which has another hard link that may be outside the project`
/
`delete the lines from <!-- OPENSPEC:START --> to <!-- OPENSPEC:END --> by hand (cospec init --remove-opsx keeps it)`;
link-target `openspec (opsx) file the link <link> leads to: <path>` /
`replace that link with a copy of what it leads to first, then delete this one by hand (cospec init --remove-opsx keeps it)`;
unreadable (U)
`<path> cannot be read to tell whether it is openspec output (<error>)` (a
block: `… whether it holds a leftover openspec marker block …`) /
``fix its permissions, then re-run `cospec doctor` (cospec init --remove-opsx keeps it)``.
A failed read (U) is an `unreadable-file` ERROR
`<path> cannot be read to look for a leftover openspec file or marker block (<error>)`,
or a `refused-path` ERROR for a loop. Doctor's JSON shape is unchanged, and its
exit code is today's (U); it still does not report Codex global prompts. Both
checks list home files first, then project files sorted by path
(`localeCompare`, the classification's order), then root config blocks in the
binary's order; today's scan listed project files in the order the file system
walked them, so the order of the findings changes, never the set
(`opsx-doctor-remedy.test.ts` pins it).

**Exit codes:** `init` exits 0 whatever is kept and 1 only when `failed` is
non-empty (now also a refused or errno-failed leftover delete or strip, as PR 6
already lists one, and a failed read, U); `doctor` and `update` unchanged: no
read exits non-zero where today's exited 0.

## Safety invariants and the test that enforces each

| ID  | Invariant                                                                                                                                                                                                                                                                                                                                                                                       | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S1  | Nothing is deleted unless, read at delete time from a no-follow handle, it is a regular file in its allowed location whose bytes satisfy its rule (C3).                                                                                                                                                                                                                                         | `test/unit/harness/leftover-remove.test.ts` (each key violated alone: edited bytes, release bytes at a non-released path, arbitrary bytes at a released path, invalid UTF-8, a symlinked leaf, a FIFO, a directory, outside, nested, `author: cospec`, home with no replacement, marker `notes\n`, marker with a skill left, markerless at a pre-opsx path: each kept, intact); `test/integration/opsx-edit-aware.test.ts` (every class A–H, unedited gone, edited sha256-identical)                                                                                                                   |
| S2  | One deleter: classifier, port, scan, `doctor` and `init` delete or write nothing of another tool's.                                                                                                                                                                                                                                                                                             | `test/unit/harness/leftover-delete-sites.test.ts`: every delete/write call in `commands/{init,doctor,update}.ts` and `harness/*.ts` outside `leftover-remove.ts` is on an allowlist naming its function and reason (PR 6's `update.ts` sites included); none in the pure modules; no `recursive: true`; `doctor.ts`'s closure excludes the deleter                                                                                                                                                                                                                                                     |
| S3  | A wrong classification cannot delete: the deleter decides from fresh bytes.                                                                                                                                                                                                                                                                                                                     | `leftover-remove.test.ts`: hand-built removable records for non-release files are kept                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| S4  | Changed between classification and delete means kept, an atomic-rename save included.                                                                                                                                                                                                                                                                                                           | `leftover-remove.test.ts` seams: append a byte, rename a same-bytes file over it, swap for a link (kept); delete it (`gone`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| S5  | Containment is re-checked before each delete and strip; a refusal is a `failed` entry.                                                                                                                                                                                                                                                                                                          | `leftover-remove.test.ts` seams: parent swapped for a link out (refused, `failed`, target intact), file moved into a nested checkout (kept); existing symlink-root and nested-worktree tests stay green                                                                                                                                                                                                                                                                                                                                                                                                |
| S6  | The port equals upstream.                                                                                                                                                                                                                                                                                                                                                                       | `test/contract/released-output-differential.test.ts`: pinned `generated-fingerprint.js` and `utils/file-system.js` vs the port over the corpus and the mutation matrix (line endings, BOMs, `generatedBy` shapes, frontmatter edge cases, block edge cases)                                                                                                                                                                                                                                                                                                                                            |
| S7  | Normalisation absorbs only one leading BOM, CR before LF, and on the first shape-matching frontmatter `generatedBy` line with a SemVer value, that value, its quoting and trailing blanks.                                                                                                                                                                                                      | `test/unit/harness/released-output.test.ts`: seeded property test, 3000 single-character mutations of corpus files                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| S8  | The table matches the pin and covers the pin's own output.                                                                                                                                                                                                                                                                                                                                      | `released-fingerprints-pin.test.ts`, `released-fingerprints-drift.test.ts`, `vendor:openspec:check`, `released-output-coverage.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| S9  | The table is well formed with a safe path universe (sorted, unique, 16-hex; fingerprints of `''`, `'\n'`, `' '` absent; every path a skill, an opsx/openspec command or the marker).                                                                                                                                                                                                            | `test/unit/harness/released-fingerprints-shape.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| S10 | cospec's own output is never a leftover.                                                                                                                                                                                                                                                                                                                                                        | same file: every `HARNESS_TABLE` row × delivery × all workflows rendered and classified                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| S11 | Without consent nothing that is not cospec's changes, in `init`, `update` or `doctor`.                                                                                                                                                                                                                                                                                                          | `test/integration/leftover-no-consent.test.ts` (digests before and after; only `migration` moves differ)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| S12 | A failed setup removes nothing, and still classifies.                                                                                                                                                                                                                                                                                                                                           | `test/integration/harness-failed-setup-cleanup.test.ts` extended: released and edited leftovers survive, `removable`/`kept` reported, `deleted: []`, exit 1                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| S13 | A strip touches only a released block, equals upstream's `removeMarkerBlock`, leaves an edited or inline block's file byte-identical, never deletes a file.                                                                                                                                                                                                                                     | `test/unit/harness/legacy-config-blocks.test.ts` + S6                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| S14 | `doctor` and `init` agree on the same tree.                                                                                                                                                                                                                                                                                                                                                     | `test/contract/leftover-sweep.test.ts` extended with edited copies                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| S15 | Each `opsx-leftover` remedy clears its finding and touches no kept file.                                                                                                                                                                                                                                                                                                                        | `test/integration/opsx-doctor-remedy.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| S16 | Pruning never removes contents.                                                                                                                                                                                                                                                                                                                                                                 | `leftover-remove.test.ts` seam (a file appears before the prune and survives) + S2's ban on `recursive`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| S17 | Every legacy-move source is a released path; equal-drop semantics unchanged.                                                                                                                                                                                                                                                                                                                    | `test/unit/harness/legacy-tool-roots.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| S18 | Every released path is a scan candidate.                                                                                                                                                                                                                                                                                                                                                        | `test/unit/harness/leftover-classify.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| S19 | Agreement with 1.17.0 `openspec update` (D1 its deletions ⊆ cospec's, apart from its one named exemption (named differences, 1), D2 cospec's ⊆ its deletions, rewrites, moves or a named exception list, D3 F and block verdicts equal, D4 no edited file deleted).                                                                                                                             | `test/contract/leftover-cleanup-differential.test.ts` (tiers 1–2; tier 3 env-gated, manual)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| S20 | The table never loads on `__complete`.                                                                                                                                                                                                                                                                                                                                                          | `test/unit/commands/complete-lazy.test.ts` explicit assertions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| S21 | Floor: every leftover today's code lists is still listed, removable or kept.                                                                                                                                                                                                                                                                                                                    | `test/unit/harness/leftover-classify.test.ts`: over the corpus and its mutations, every `isOpsxLeftover` file, block, home file and listed marker is in `removable ∪ kept`                                                                                                                                                                                                                                                                                                                                                                                                                             |
| S22 | A pre-opsx command path needs the markers (the documented difference from the binary).                                                                                                                                                                                                                                                                                                          | `leftover-classify.test.ts` (markerless F file at `.clinerules/openspec-proposal.md` and `.qwen/commands/openspec-apply.md` is not removable); `leftover-cleanup-differential.test.ts` row: the pinned binary's forced cleanup deletes it, cospec keeps it (a named exception to D1)                                                                                                                                                                                                                                                                                                                   |
| S23 | A legacy copy a link on its new path leads back to (at the file, a folder above it or the tool root) is never deleted under either name, and no folder that link leads to is pruned; a loop or an unsearchable folder on that path keeps it as `unreadable`; a legacy copy beside a link to the same bytes is kept and reported as a link, plan and run alike; `init` reports a kept copy once. | `leftover-classify.test.ts` (every legacy root, a skill and a command, a link at every prefix of the new path, a loop, an unsearchable folder), `leftover-remove.test.ts` (the deleter's re-check under both names at every prefix, the loop and errno cells, pruning beside a kept link), `legacy-tool-roots.test.ts` unit (symbolic link, hard link, link back, dry and real, `consentOnly`) and integration (`update`, `update --check`, `--json`, `init` with and without `--remove-opsx`, doctor; a skill-folder, `skills/` and tool-root link under each legacy root; a kept copy reported once) |
| S24 | A legacy tool root is pruned only after a copy its move kept is deleted under it.                                                                                                                                                                                                                                                                                                               | `leftover-remove.test.ts` (S16 block, every legacy root, kept or not); `legacy-tool-roots.test.ts` integration (pre-opsx commands under `.windsurf/` and `.agent/`)                                                                                                                                                                                                                                                                                                                                                                                                                                    |

**Corpus.** Tier 1 committed under `apps/cli/test/fixtures/released-output/`:
upstream's six `test/fixtures/released-output/*` files at v1.17.0 byte for byte,
and `released-corpus/v0.23.0.json` (content-addressed 0.23.0 `init --tools all`
tree with its HOME, re-taken only on purpose by
`test/contract/support/released-corpus-capture.ts` under
`COSPEC_FIXTURE_WRITE=1`), named by literal and listed in `FS_READERS`. Tier 2
synthesised at test time from the pinned binary's output copied onto former
released paths. Tier 3 manual: the differential with
`COSPEC_DIFFERENTIAL_RELEASES=0.12.0,0.23.0,1.0.0,1.2.0,1.5.0,1.8.0,1.11.0,1.15.0`
(1.5.0 wrote `.kimi/`), one ledger row with counts, never in CI.

## Named differences from the 1.17.0 binary

The first four are the deliberate differences in the legacy folders (`.kimi/`,
`.windsurf/`, `.codex/`, `.agent/`), the same four, in the same order, as the
list under "Deliberate differences in the legacy folders" on
`apps/docs/guide/harness-setup.md`.

1. **No regenerating over an edit.** The binary's `update` moves `.windsurf/`
   into `.devin/` and `.kimi/` into `.kimi-code/`, then regenerates its current
   files over what it moved, so an edited file is replaced and gone from its old
   path. cospec keeps the edited file and lists it as `edited`. D1 of the
   differential exempts such a path only when all four of its conditions hold
   (`movedThenRegenerated`, owner decision 2026-12-06): the run edited it; the
   pinned dist's `isReleasedGeneratedContent` says its bytes are not release
   output; it sits under `.windsurf/` or `.kimi/` and the binary's tree holds
   the same relative path under `.devin/` or `.kimi-code/`, a path in
   `currentGeneratablePaths()`; cospec's tree still holds its bytes, at the path
   or where cospec's move put it. A negative control per condition proves each
   is needed, and on tiers 1 and 2 the exemption exempts nothing.
2. **A copy beside a link stays.** The binary drops a legacy copy whose
   destination holds the same bytes behind a symbolic or hard link; cospec keeps
   it (`preserved-linked`, C5).
3. **A copy a link leads back to is left alone.** When a link on the new path
   (the file, a folder above it, or the tool root) leads back to the legacy
   copy, the binary keeps the copy but rewrites it through the link with its
   current file; cospec leaves its bytes alone and keeps it under
   `--remove-opsx` too (`link-target`, C3, R2).
4. **An emptied legacy folder goes only after a kept copy.** When its cleanup
   empties a legacy folder, the binary removes some (`.agent/`) and leaves
   others (`.windsurf/`); cospec removes one only when it deleted a copy a
   legacy move kept there (R4).
5. **Pre-opsx markers** (C2, S22) and the rest of the list on
   `how-it-relates-to-openspec.md`.

## Integration contract

- Source: `@fission-ai/openspec@1.17.0`
  `dist/core/shared/released-generated-fingerprints.js`
  (`RELEASED_GENERATED_FINGERPRINTS`: 2867 sorted unique 16-hex strings;
  `RELEASED_GENERATED_PATHS`: 1130 sorted unique project paths; header lines
  `// Releases:` and `// Not captured:`), `generated-fingerprint.js`
  (`normalizeGeneratedContent`, `fingerprintGeneratedContent`,
  `extractOpenSpecBlock`, `isReleasedGeneratedContent`,
  `hasReleasedOpenSpecBlock`) and `utils/file-system.js` (`findMarkerBlock`,
  `removeMarkerBlock`).
- Ownership: the generator and contract tests import the pinned package by
  resolved path; the runtime imports only cospec's generated module, never the
  embedded bundle.
- Shape reconciliation: fingerprints compare as lowercase 16-hex strings of
  `sha256(normalized UTF-8)`; paths compare as `/`-joined project-relative
  strings; the shared-root marker is judged by `isSharedRootMarker`, since the
  table holds only `codex\n` for it while upstream writes `${toolId}\n` for six
  ids.
- Pin bump: `mise run vendor:openspec`, then
  `COSPEC_FIXTURE_WRITE=1 bun test test/contract/released-output-coverage.test.ts`
  in `apps/cli`, then `mise run format:fix`; the drift tests fail until both are
  done.
- Licence: MIT, Copyright (c) 2024 OpenSpec Contributors, reproduced in
  `apps/cli/THIRD-PARTY-LICENSES.md`.

## Operational surface

Local CLI only: no bind address, container or runner change, no secrets, no
connection limits. The compiled binaries grow by about 0.1 MB (the table); the
lookup set is built only when a leftover is judged, never on `__complete`.
`O_NOFOLLOW` is used where the platform defines it; on Windows the leaf `lstat`
refuses a link instead. The interactive surface is the `init` receipt and
`--json` `opsx` keys and the `doctor` findings; `--json` stays additive. The
wrapped binary stays the pinned 1.17.0 (accepted range unchanged).

## Risks / Trade-offs

- [64-bit truncated hash collision, the `lstat`→`unlink` window] → P must also
  hold; the window is inherent to path-based unlink; residual stated.
- [Editor churn (trim-on-save) makes many files "kept"] → listed with a hand
  remedy, exit 0; wording says "likely edited".
- [Test churn: about fifteen files plant synthetic leftovers] → migrated to real
  release bytes before any behaviour change, review lens on weakened assertions.
- [`doctor`'s inline-block finding changes check id] → documented on the
  commands page.
- [`opsx.removed: true` with `deleted: []` when everything is kept] →
  documented; consumers read `deleted`.
- [The block strip's write is not atomic (as today)] → unchanged; a
  temp-and-rename would replace a `CLAUDE.md -> AGENTS.md` link with a file.
- [T6 runs 18 pinned inits] → split across files if a shard goes over budget.
- [Removal stays selection-independent] → `--remove-opsx` in a Claude-only init
  also removes released Cursor or Windsurf leftovers; documented.
- [Release bytes of one released file pasted over another released path are
  deleted] → nothing typed by the user is lost.
