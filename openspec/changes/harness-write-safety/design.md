# Design

## Context

`generate()` and `removeOrphanMarkdown` in `core/managed-files.ts` write and
delete by joining the project root with a relative path. Only manifest-keyed
removals go through `resolveContainedPath`. The leftover scan
(`harness/scan-walk.ts`, `removeOpsxFiles`) already checks realpath containment,
so the gap is the generation side only. Separately, `init.ts` runs opsx removal
after `generate()` without reading its `failed` list, and `update.ts` counts
`preserved-modified` as drift even when the outcome is a removal that left an
edited file in place. `computeContentHash` hashes the body as read, so CRLF or a
BOM changes the hash of an unedited file.

## Goals / Non-Goals

**Goals:**

- One containment check shared by every generated write, sidecar write and
  orphan delete, run immediately before the operation.
- All-or-nothing cleanup per run: any failed tool setup disables leftover
  removal and orphan pruning for that run.
- A kept edited command file is truthful in the receipt and inert for drift.
- CRLF and BOM never turn an unedited file into an edited one.
- `openspec/AGENTS.md` joins the existing explicit leftover consent.

**Non-Goals:**

- Edit-aware leftover removal and the released-fingerprint table
  (`edit-aware-leftover-cleanup`).
- Refusing links that resolve back inside the project; that stays followed.
- Any change to the pinned binary or its wrapped calls.

## Decisions

- Containment is `assertInsideProject` in `harness/scan-walk.ts` (the leftover
  scan's own comparison, now shared) over `realpath` of the deepest existing
  ancestor of the target, compared with the project's realpath; it is called at
  each write and each delete rather than once per run, because a link can appear
  between planning and writing. The walk up goes only past a path that is
  missing, sits below a directory the process may not search, or is a real
  directory or file it may not resolve (the write then fails with its own
  error). A link that exists but cannot be resolved (to a directory the process
  may not read, or dangling) is refused as leaving the project, as the binary's
  `canonicalizePotentialPath` refuses a dangling link: stepping up past it would
  call a write inside the project that lands in the target. A link loop is
  refused under its own `LinkLoopError` message, not as leaving the project; any
  other errno propagates. The check lives at the write sites
  (`commands/update.ts` `put`/`drop`, `containedWrite` in `commands/init.ts` for
  the scaffold folders, `config.yaml`, the gate files and
  `.claude/settings.json`, `core/managed-files.ts` `writeManifest`), not inside
  `writeManaged` or `removeManagedFile`, which nothing in the CLI calls.
  Alternative rejected: validating the render plan up front, which misses a link
  created mid-run and the prune step.
- A refused path is recorded as `{ path, error }` in the existing `failed` list,
  so the run exits 1 and, by the next decision, removes nothing. Alternative
  rejected: skipping silently, which hides a misconfigured link. A refused file
  is never reported as written: the Claude settings report, the `Schemas:` line
  and the gate report come from what the contained write returned, and `doctor`
  names the link, not the permissions, in the remedy for a refused path.
- Cleanup is decided once, inside `generate()`, before its first removal, from
  every write that failed: its own writes, the manifest (its containment and,
  through `probeWrite`, whether the file system would let it be written, the
  folder and the file itself when it is there, both asked ahead of the removal
  steps although the manifest is written after them, since its content records
  them), and the files of `init`'s own setup (the scaffold folders, the gate
  files and `.claude/settings.json`, written or read). A manifest that already
  equals what the run would write, up to CRLF and a leading BOM, is neither
  written nor checked nor probed: the removals can only drop the record of a
  path tracked before and no longer emitted, so with no such path (a cloud
  record whose removal guards did not pass is kept for certain) the final
  manifest is known before any removal, and an up-to-date read-only checkout is
  not a failed run. A refused Copilot cloud removal guard is a removal that
  could not be made, not a failed write: it is listed after the decision and
  neither blocks cleanup nor names a failed tool. `init` therefore makes those
  writes before it generates, and passes the failures in as `setupFailures`;
  none of them reads what generation produces. When any failed, `generate()`
  withholds every removal step it owns (orphan prune, tracked-file removal,
  cloud-file removal) and `init` runs no `--remove-opsx` removal and strips no
  block, on the one `cleanupBlocked`. A blocked run plans its removals in a dry
  run (`withheld`) so the receipt can say `Cleanup skipped`, and keeps those
  files' manifest entries. Only a failure writing a file blocks cleanup: a
  removal that is itself refused is reported under `Failed:` and the run's other
  removals proceed. A write in `init`'s setup that fails for a permission or a
  path type (an `EEXIST` from `mkdir` onto a regular file counts, as the binary
  reports that case as `ENOTDIR`) is a failed file like a refused link, not a
  bare errno. A refused Copilot cloud file follows the binary per command: its
  `init` calls `writeCopilotCloudFiles` inside the per-tool `try`, so it is a
  failed GitHub Copilot setup (`cloudFailureBlocks`, which blocks cleanup and
  names the tool), while its `update` only warns, as cospec's does. The legacy
  tool-root moves after generation follow the binary (it moves each tool that
  set up, whichever other tool failed): they run for every selected tool with no
  failed file (`failedTools`, from the rendered path of each failed file, the
  Claude settings counting for claude) and are planned for the failed ones, so
  their receipt line is honest. A failed write that belongs to no tool (a
  schema, the manifest, a gate file) leaves it unknown which replacement is
  missing, so it keeps every tool's moves (`setupBlocked`). The `.codex/skills`
  to `.agents/skills` migration is codex's own legacy copy: it is kept back by a
  failed file under `.agents/skills`, by a failed codex row (its rules file,
  say) and by `setupBlocked`. The moves before generation (`.kimi`, `.windsurf`)
  precede generation and are not gated. The living legacy-roots requirement said
  the moves run "for a selected harness"; the binary's `init` and `update` move
  every root that needs no consent before generation with no tool filter
  (`migrateLegacyToolDirs(projectPath)`), and so does cospec, so the MODIFIED
  requirement keeps the qualifier and an ADDED requirement states that case,
  with a differential row. Alternative rejected: per-tool gating of removals,
  since a failed tool may be the replacement for the files being removed; and
  deciding after `init`'s own writes, which let generation prune before a late
  refusal. The failed-tool set, `setupBlocked` and the `.agents/skills` test
  read only the failures recorded up to that decision (`writeFailures`): a
  removal refused later (an orphan behind a link, a directory that could not be
  listed) names no tool and holds nothing back, and `Cleanup skipped` is printed
  only when `cleanupBlocked`, that is when a write failed. The manifest is
  written after generation's prune and before the `.codex/skills` migration. The
  probe foresees a permission on its folder, a directory where the file belongs
  and an immutable file; it cannot foresee an ACL that denies replacing the file
  or a file system that changes in between. When the write fails anyway with a
  permission or path-type errno, the prune before it stands (as `main` pruned
  before it stopped), `generate()` reports the failure in `writeFailed` and
  counts it in `setupBlocked`, so the migration, every tool's legacy moves and
  `init`'s `--remove-opsx` removal and block strip, which all follow, are
  skipped, and the receipt says `Cleanup stopped` rather than `Cleanup skipped`.
  Its staging file is removed when the rename fails. Alternative rejected for
  the manifest: staging its temp file before the removals, which writes in
  `--check` and leaves a file behind on a crash.
- A refused or unwritable `openspec/config.yaml` follows the binary's
  `createConfig`, which catches the write and returns `skipped`: without
  `--language` it is not a failed file, keeps the exit code and blocks nothing,
  and the receipt says `Config:  skipped (<reason>)` (`--json` `config.skipped`,
  a key present only then). With `--language`, `languageRefusal` refuses the run
  before any write, as the binary's `assertLanguageCanBeApplied` does; a write
  that fails after that check passed is a failed file, as the binary's
  `createConfig` throws.
- Every read, removal, strip and move the run makes is isolated like a write: a
  refused link or a permission or path-type errno (`isolatedWriteFailure`,
  through one `failureRecorder`) is listed against its own file, the receipt and
  `--json` document are still printed, and any other errno propagates. That
  covers the reads of `.claude/settings.json` and `mise.toml` (a failure is a
  failed setup file, as a refused write is), the root config files' read and
  block strip, `removeOpsxFiles` and the home skill removal, the `.codex/skills`
  migration's `rm` and `rmdir`, and each legacy move's `rename`, `rm` and
  `rmdir` (`OnFailure` in `harness/legacy-skills.ts`). A removal-side failure
  blocks nothing, and the file stays. The binary prints these as warnings and
  exits 0; cospec exits 1 for them because `main` ended the run there with a
  bare errno and exit 1, and a run must not pass where `main` failed.
- A plan foresees the write a permission refuses. `update --dry-run` and
  `--check` run the same containment check and, with `probeWrites`, ask the file
  system (`access` on the nearest existing directory, or the directory being a
  file; and, for a file already at the path, a directory there or an immutable
  file, which `access` answers with `EPERM`) whether each write or delete would
  be allowed, recording the errno failure a run would meet. The plan then
  withholds removals as the run does, lists the failure, says `Cleanup skipped`
  (a `cospec_cleanup_skipped` note) and exits 1. The probe also covers the
  manifest, the `.codex/skills` migration's removals and each legacy move, so a
  plan exits 1 wherever the run would, with one exception: the manifest's
  failure counts in a plan only when a removal, the migration or a legacy move
  would follow it, and a manifest-only difference keeps `main`'s verdict (see
  "The manifest, cell by cell"). Every write and removal goes through one path
  (`attemptPlanned` in `generate()`; the plan branches of `migrateLegacySkills`
  and `moveOne`): when a plan's attempt is refused or fails the probe, the same
  operation with no check and no probe still says what the run would do, so
  `--check` names the drift `main` named and exits 1, and `--dry-run` lists the
  change beside the failure. That holds for every class, the Copilot cloud files
  included, whose failures `update` only warns about (a write the plan would
  make, and, under `cloudAgent: false`, a removal). A file that is up to date is
  never written, so it is never checked or probed. `doctor` runs its dry run
  without the probe: it reports drift and must not call an unwritable directory
  an unreadable file. A plan cannot foresee an ACL that denies the change or a
  race; nothing is claimed for them. Any errno outside the isolated set
  (`ENOSPC` from a full disk, for one) is not isolated anywhere: it ends the run
  with the bare error and exit 1, as on `main`.
- cospec's own `.codex/skills` migration has no counterpart in the binary, and
  `main` deleted through a linked `.codex/skills`. A file there that resolves
  outside the project is refused like any other removal (listed under `Failed:`,
  exit 1, blocks nothing), never skipped with a note: a skip let `--check` pass
  where `main` exited 1.
- Kept edited command files under delivery `skills` get their own outcome
  reporting (kept, listed, no sidecar claim) and are excluded from drift
  (`isKeptEdited`: `preserved-modified` with no sidecar; `doctor` tells it once
  at INFO `kept-edited`) because no later run can reconcile them. Alternative
  rejected: writing a sidecar, which would contradict that the surface is no
  longer generated.
- Content equivalence (`normalizeEquivalent` in `core/managed-files.ts`)
  normalizes a leading BOM and CRLF to LF before hashing and comparing, for the
  stamped hash and the manifest hash alike; LF text is unchanged, so every
  stamped hash still verifies. A file that is otherwise edited still reports
  `preserved-modified`.
- `openspec/AGENTS.md` is recognised by the released `agentsTemplate` of the
  pre-opsx releases, which they wrote whole and never wrapped in the
  `<!-- OPENSPEC:START -->` pair (that pair wraps the root-level config files).
  Every release from 0.2.0 to 0.23.0 opens it identically (title, purpose line,
  `## TL;DR Quick Checklist`), so the opening, compared after BOM and CRLF
  normalisation, is the provenance; verbatim captures of 0.16.0 and 0.23.0 are
  the test fixtures. It is probed as one path, not scanned, because `openspec/`
  holds user content; it must be a regular file reached without a link at any
  component, `openspec/` included, as the binary's `reachesWithoutLink` requires
  (checked again right before the delete), and its folder is never removed. The
  binary deletes the path whatever it holds; cospec requires the opening, so a
  user's own file there survives. An edited copy that keeps the opening is
  listed and removed under the same consent until `edit-aware-leftover-cleanup`
  makes removal edit-aware for every leftover.

## Every removal and its guard

Derived by grepping every `rmSync`, `rmdirSync`, `unlinkSync` and `renameSync`
in `commands/init.ts`, `commands/update.ts`, `core/managed-files.ts` and
`harness/`. "Isolated" means a refused link or a permission or path-type errno
is listed under `Failed:` and the run goes on; anything else propagates.

| Site                                                                                   | What it removes                                                                     | Guards, in order                                                                                                                                                                                                                                                                                                    | On failure                                                                   |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `update.ts` `drop` from `removeFrontmatterless`                                        | a manifest-tracked file no longer emitted                                           | not `cleanupBlocked` (else planned into `withheld`); `resolveContainedPath` within the removal roots; hash matches (or `--force`); `assertInsideProject`                                                                                                                                                            | isolated; stays tracked                                                      |
| `update.ts` `drop` from `removeMarkdown` (`removeOrphanMarkdown`)                      | an orphaned cospec skill or command                                                 | not `cleanupBlocked`; listing isolated; cospec provenance and matching hash (or `--force`); `assertInsideProject` (a home skill: inside its home base)                                                                                                                                                              | isolated; blocks nothing                                                     |
| `update.ts` `drop` from `removeCloudFile`                                              | a managed Copilot cloud file                                                        | directive `remove` with `assertCopilotCloudRemovalPaths` passed, or `remove-managed` with `assertCopilotCloudPaths` passed; `classifyCloudFile` is `managed`; not `cleanupBlocked`; `assertInsideProject`                                                                                                           | isolated (a warning for `update`); a plan still counts the removal           |
| `update.ts` `atomicWrite` `rmSync(tmp)`                                                | its own staging file                                                                | only after its own `rename` failed                                                                                                                                                                                                                                                                                  | the rename's error                                                           |
| `update.ts` `atomicWrite` `renameSync`                                                 | the generated file it replaces                                                      | `put`: `assertInsideProject` (a plan: `probeWrite`)                                                                                                                                                                                                                                                                 | isolated                                                                     |
| `managed-files.ts` `atomicWrite` `renameSync`                                          | the manifest it replaces                                                            | its bytes differ from what is on disk; containment and `probeWrite` (folder, then the file) before `cleanupBlocked`; `assertInsideProject` in `writeManifest`                                                                                                                                                       | isolated; sets `writeFailed` and `setupBlocked`; its staging file is removed |
| `legacy-skills.ts` `migrateLegacySkills` `rmSync`, `rmdirIfEmpty`                      | `.codex/skills/cospec-*/SKILL.md` and empty folders                                 | not `holdMigration` (a write failure under `.agents/skills`, a failed codex, `setupBlocked`, from write failures and a failed manifest); shared skills rendered; cospec provenance; replacement rendered; hash (or `--force`); file inside, else refused (a plan: `probeRemove`); the root removed only when inside | isolated; file stays; a plan still lists it                                  |
| `legacy-skills.ts` `moveOne` `rmSync`, `renameSync`, `rmdirIfEmpty`, before generation | OpenSpec files under `.kimi`, `.agent`, `.windsurf`                                 | root and destination inside; only upstream's file names; source and destination inside; not the same file; identical for a drop; consent for `.windsurf` (selection, or `update`'s answer); not gated on failure, as the binary (a plan: `probeRemove`, `probeWrite`)                                               | isolated; file stays                                                         |
| `legacy-skills.ts` `moveOne`, after generation                                         | OpenSpec files under `.codex`                                                       | as above; replacement rendered; tool not in `failedTools` and not `setupBlocked`                                                                                                                                                                                                                                    | isolated; file stays                                                         |
| `legacy-skills.ts` `moveLegacyToolRoots` `rmdirIfEmpty`                                | an emptied legacy root, `skills/`, `workflows/`                                     | not a dry run; empty                                                                                                                                                                                                                                                                                                | isolated                                                                     |
| `init.ts` `removeOpsxFiles` `rmSync`                                                   | an opsx leftover                                                                    | `--remove-opsx` or `--yes`; not `writeFailed`; `isOpsxLeftover` provenance; exists; not outside; not in a nested checkout; `openspec/AGENTS.md` reached without a link                                                                                                                                              | isolated; counted as kept                                                    |
| `init.ts` `removeOpsxFiles` `rmSync(dir)`, `rmdirSync`                                 | a now-empty leftover folder, an empty `legacyCommandDirs` folder                    | as above; empty; a legacy command folder must be a directory, not a link                                                                                                                                                                                                                                            | isolated                                                                     |
| `init.ts` `removeHomeSkillFile` `rmSync`, `rmdirSync`                                  | an OpenSpec prompt or skill under the home directory, its empty `openspec-*` folder | `--remove-opsx` only; not `writeFailed`; this run wrote its replacement; provenance; a regular file                                                                                                                                                                                                                 | isolated; reported kept                                                      |
| `legacy-config-blocks.ts` `stripLegacyConfigBlocks` (a rewrite, not a delete)          | the OpenSpec block of a root config file                                            | `--remove-opsx` or `--yes`; not `writeFailed`; a regular file inside the project, not nested; `assertInsideProject`                                                                                                                                                                                                 | isolated; file unchanged                                                     |
| `managed-files.ts` `removeManagedFile`                                                 | a tracked file                                                                      | `resolveContainedPath`; `assertInsideProject`                                                                                                                                                                                                                                                                       | no CLI caller                                                                |
| `managed-files.ts` `atomicWrite` `rmSync(tmp)`                                         | the manifest's own staging file                                                     | only after its own `rename` failed                                                                                                                                                                                                                                                                                  | the rename's error                                                           |

## Every class, operation, mode and outcome

Rows are the classes of file `init` and `update` manage or touch, by operation;
each row's outcomes are allowed (OK), up to date (UTD: nothing to write),
refused by containment (RF), failing the writability probe (PR) and failing at
the syscall after the probe passed (SY: an ACL, a race, with a permission or
path-type errno; a plan cannot foresee it, so a plan shows what `main` showed).
A full disk (`ENOSPC`) is no outcome of this table: it is not isolated, and the
run ends with the bare error and exit 1, as on `main`. Each mode cell reads
`main` → this tree; "=" means identical to `main`. `init` has only a real run.

Outcome LP is a link loop on the path (a folder on it, or the file itself, a
link to itself): it is refused under its own message, the same way in a plan and
a run, wherever `main` ended the run with a bare `ELOOP` (or `EEXIST` from
`mkdir` on a looping folder) or wrote through it.

Legend: X0/X1 exit code; F listed under `Failed:` (`failed`, `failures`); crash
a bare errno line, no receipt, exit 1; OUT written or deleted outside the
project; P the planned outcome named (a `--check` drift line, a `--dry-run`
change); B cleanup blocked (`Cleanup skipped`: no removal, no legacy move of a
failed tool, records kept); S `Cleanup stopped` (the manifest failed after the
prune: the migration, legacy moves and `--remove-opsx` that follow are held); W
the binary's one `Warning: failed to sync Copilot cloud agent files`, X0. Rules:
R1 `--check` exits 1 wherever `main` does and names P; R2 an up-to-date file is
never written or probed; R3 only a failed write known before the removal phase
blocks, a refused removal blocks nothing; R4 nothing outside the project,
healthy output byte-identical to `main`.

| Class · operation                                                                                                  | Outcome                                                                                                   | `update` (real)                                                                                                                                                                      | `update --check`                                       | `update --dry-run`                                                | `init`                                                                                              | 1.17.0 binary                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Generated skills, commands (Markdown and TOML), rules files, schemas and templates, the shared-root marker · write | OK                                                                                                        | =                                                                                                                                                                                    | = (X1 P on drift)                                      | = (X0 P)                                                          | =                                                                                                   | writes                                                                                                                        |
| same                                                                                                               | UTD                                                                                                       | = X0, no write, no probe                                                                                                                                                             | = X0 `no drift`, a read-only folder costs nothing      | = X0 no change                                                    | =                                                                                                   | —                                                                                                                             |
| same                                                                                                               | RF (a folder on the path links out)                                                                       | OUT X0 → F X1 B, nothing outside                                                                                                                                                     | X1 P → X1 P + F                                        | X0 P → X1 P + F + `cospec_cleanup_skipped`                        | OUT X0 → F X1 B                                                                                     | skills and commands: `assertPathWithin` refuses the path and fails the tool, X1, cleanup skipped; rules files: no counterpart |
| same                                                                                                               | LP (the shared root's `.cospec-target` marker included)                                                   | a folder: crash X1 (`EEXIST`, `ELOOP`); the file: X0, the link replaced; the marker: crash X1 while detecting → F X1 B, refused as a loop                                            | X1 P (the marker: crash X1) → X1 P + F                 | X0 P (the marker: crash X1) → X1 P + F + `cospec_cleanup_skipped` | as `update`                                                                                         | skills and commands: `ELOOP` from its own containment check fails the tool, X1 (checked: `.cursor` a link to itself)          |
| same                                                                                                               | PR (folder mode, a file where a folder belongs)                                                           | crash X1 (`EEXIST`) → F X1, prunes → F X1 B                                                                                                                                          | X1 P → X1 P + F                                        | X0 P → X1 P + F                                                   | crash X1 (`EEXIST`) → F X1, cleanup runs → F X1 B                                                   | the tool fails, X1, cleanup skipped                                                                                           |
| same                                                                                                               | PR (a directory at the path)                                                                              | F X1, prunes = F X1 B                                                                                                                                                                | X1 P + F = X1 P + F                                    | X1 P + F = X1 P + F                                               | F X1, cleanup runs = F X1 B                                                                         | the tool fails, X1, cleanup skipped                                                                                           |
| same                                                                                                               | PR (an immutable file at the path)                                                                        | F X1, prunes → F X1 B                                                                                                                                                                | X1 P → X1 P + F                                        | X0 P → X1 P + F + note                                            | F X1, cleanup runs → F X1 B                                                                         | the tool fails, X1, cleanup skipped                                                                                           |
| same                                                                                                               | SY                                                                                                        | F X1, prunes → F X1 B (writes precede the decision)                                                                                                                                  | = X1 P                                                 | = X0 P                                                            | F X1 → F X1 B                                                                                       | the tool fails, X1                                                                                                            |
| Sidecars (`.cospec-new`) · write                                                                                   | OK, UTD                                                                                                   | = (rewritten each run, as `main`)                                                                                                                                                    | = X1 `preserved-modified`                              | = X0 `add <sidecar>`                                              | =                                                                                                   | —                                                                                                                             |
| same                                                                                                               | RF, PR, SY                                                                                                | as the generated-file row: F X1 B                                                                                                                                                    | X1 P → X1 P + F                                        | X0 P → X1 P + F                                                   | as `update`                                                                                         | —                                                                                                                             |
| same                                                                                                               | LP                                                                                                        | X0, the link replaced → F X1 B                                                                                                                                                       | X1 P → X1 P + F                                        | X0 P → X1 P + F                                                   | as `update`                                                                                         | —                                                                                                                             |
| Copilot cloud files · write (`cloudAgent: true`)                                                                   | OK, UTD                                                                                                   | =                                                                                                                                                                                    | =                                                      | =                                                                 | =                                                                                                   | writes                                                                                                                        |
| same                                                                                                               | RF, PR, SY                                                                                                | RF OUT X0, PR W → W X0, nothing outside, blocks nothing                                                                                                                              | X1 P → X1 P (W on stderr)                              | X0 P → X0 P + failure                                             | F X1 (RF OUT), cleanup runs → F X1 B, GitHub Copilot failed                                         | `update` W X0; `init` fails the tool, X1                                                                                      |
| same                                                                                                               | path guard (a non-regular path, conflicting profiles)                                                     | = W X0, no P                                                                                                                                                                         | = X0 no P                                              | = X0 failure                                                      | F X1 → F X1 B                                                                                       | `update` W; `init` fails the tool                                                                                             |
| same                                                                                                               | LP (`.github/workflows` or `.github/agents` a link to itself)                                             | crash X1 → F X1 B, not a warning: every removal and move held                                                                                                                        | crash X1 → X1 F                                        | crash X1 → X1 F                                                   | crash X1 → F X1 B                                                                                   | its path guard throws `ELOOP`: `update` W X0; `init` fails the tool, X1                                                       |
| Copilot cloud files · remove (`cloudAgent: false`, tool dropped, `remove-managed`)                                 | OK                                                                                                        | =                                                                                                                                                                                    | = X1 `removed`                                         | = X0 `delete`                                                     | =                                                                                                   | removes                                                                                                                       |
| same                                                                                                               | RF, PR (drop)                                                                                             | RF OUT X0, PR W → W X0, the file stays, nothing outside                                                                                                                              | X1 P → X1 P (fixed this round; round 3 X0 `no drift`)  | X0 P → X0 P + failure                                             | F X1 (RF OUT) → F X1, blocks nothing                                                                | non-fatal catch, X0                                                                                                           |
| same                                                                                                               | removal guard (a non-regular cloud path)                                                                  | = W X0, nothing planned                                                                                                                                                              | = X0                                                   | = X0 failure                                                      | F X1, leftovers removed → = (fixed this round; round 3 B)                                           | non-fatal catch, X0                                                                                                           |
| same                                                                                                               | LP (the removal guard meets a loop)                                                                       | crash X1 → F X1 B, not a warning                                                                                                                                                     | crash X1 → X1 F                                        | crash X1 → X1 F                                                   | crash X1 → F X1 B                                                                                   | non-fatal catch, X0                                                                                                           |
| same                                                                                                               | blocked by a failed write                                                                                 | removed → withheld, B                                                                                                                                                                | = X1                                                   | X0 P → X1 no delete + note                                        | removed → withheld, B                                                                               | cleanup skipped                                                                                                               |
| Manifest · write                                                                                                   | UTD (same bytes, or the same up to CRLF and a BOM)                                                        | rewritten; a read-only checkout crashes X1 → X0 no write, no check, no probe                                                                                                         | = X0 `no drift` (a BOM: X1, every schema foreign → X0) | = X0                                                              | rewritten → not written                                                                             | —                                                                                                                             |
| same                                                                                                               | OK (bytes change)                                                                                         | =                                                                                                                                                                                    | =                                                      | =                                                                 | =                                                                                                   | —                                                                                                                             |
| same                                                                                                               | RF (`openspec/` links out: OUT; the file links out: the link is replaced)                                 | X0 → F X1 (B when a removal is pending), nothing outside                                                                                                                             | removal pending: X1 P → X1 F + note; else =            | removal pending: X0 P → X1 F + note; else =                       | X0 → F X1 (B when a removal is pending), no leftover removed                                        | —                                                                                                                             |
| same                                                                                                               | LP (the file a link to itself)                                                                            | X0 M, the link replaced → F X1 (B when a removal is pending), the link kept                                                                                                          | removal pending: X1 P → X1 F + note; else =            | removal pending: X0 P → X1 F + note; else =                       | X0 M → F X1 (B when a removal is pending)                                                           | —                                                                                                                             |
| same                                                                                                               | PR (`openspec/` mode, a directory at the path, an immutable file)                                         | prunes, then crash X1, staging file left → F X1 (B when a removal is pending), nothing pruned, no staging file                                                                       | removal pending: X1 P → X1 F + note; else =            | removal pending: X0 P → X1 F + note; else =                       | crash X1 → F X1 (B when a removal is pending)                                                       | —                                                                                                                             |
| same                                                                                                               | SY (an ACL denying replace)                                                                               | prunes, then crash X1, staging left → prunes, F X1 S, migration and moves held, no staging file                                                                                      | = (not foreseen)                                       | = (not foreseen)                                                  | crash → F X1 S, no leftover removed                                                                 | —                                                                                                                             |
| same                                                                                                               | manifest-only: RF or PR with no removal, migration or legacy move pending                                 | crash X1 (RF: X0, the link replaced) → F X1                                                                                                                                          | = (`no drift` when nothing else differs)               | =                                                                 | crash X1 (RF: X0) → F X1                                                                            | —                                                                                                                             |
| Orphaned generated Markdown (skills, commands) · remove                                                            | OK                                                                                                        | =                                                                                                                                                                                    | = X1 `removed`                                         | = X0 `delete`                                                     | =                                                                                                   | removes                                                                                                                       |
| same                                                                                                               | RF                                                                                                        | OUT deletes X0 → F X1, stays, blocks nothing                                                                                                                                         | X1 P → X1 P + F                                        | X0 P → X1 P + F                                                   | OUT → F X1, blocks nothing                                                                          | skills `assertPathWithin` fails the tool                                                                                      |
| same                                                                                                               | LP                                                                                                        | = never found: a looping folder is not there, a looping entry is no folder                                                                                                           | =                                                      | =                                                                 | =                                                                                                   | —                                                                                                                             |
| same                                                                                                               | PR, SY                                                                                                    | F X1 → = F X1, blocks nothing                                                                                                                                                        | X1 P → X1 P + F                                        | X0 P → X1 P + F                                                   | =                                                                                                   | errors ignored                                                                                                                |
| same                                                                                                               | blocked by a failed write                                                                                 | removed → withheld, B                                                                                                                                                                | = X1                                                   | X0 P → X1 no delete + note                                        | removed → withheld, B                                                                               | cleanup skipped                                                                                                               |
| same                                                                                                               | kept edited (an edited orphan, delivery `skills` say)                                                     | `preserved-modified` counted as drift, a `.cospec-new` claimed → `Kept` lines, not drift, no sidecar claim                                                                           | X1 `preserved-modified` → not drift                    | X0 → X0 + a `cospec_kept` note                                    | as `update`                                                                                         | keeps it                                                                                                                      |
| Manifest-tracked files no longer emitted (TOML commands, rules, schemas) · remove                                  | OK                                                                                                        | = (keys contained to the removal roots first)                                                                                                                                        | =                                                      | =                                                                 | =                                                                                                   | —                                                                                                                             |
| same                                                                                                               | RF                                                                                                        | OUT deletes X0 → F X1, stays, record kept                                                                                                                                            | X1 P → X1 P + F                                        | X0 P → X1 P + F                                                   | OUT → F X1                                                                                          | —                                                                                                                             |
| same                                                                                                               | LP                                                                                                        | = nothing to remove (a looping path is not there), record dropped as on `main`                                                                                                       | =                                                      | =                                                                 | =                                                                                                   | —                                                                                                                             |
| same                                                                                                               | PR, SY                                                                                                    | F X1 → = F X1, record kept                                                                                                                                                           | X1 P → X1 P + F                                        | X0 P → X1 P + F                                                   | =                                                                                                   | —                                                                                                                             |
| same                                                                                                               | kept edited (an edited TOML command no longer emitted)                                                    | as the orphan row: `Kept` lines, not drift; record dropped, as on `main`                                                                                                             | X1 `preserved-modified` → not drift                    | X0 → X0 + a `cospec_kept` note                                    | as `update`                                                                                         | —                                                                                                                             |
| Legacy tool roots (`.kimi`, `.agent`, `.windsurf` before generation; `.codex` after) · move                        | OK                                                                                                        | = (after generation: held for a failed tool, `setupBlocked`, S)                                                                                                                      | = X1 `Would migrate`                                   | = X0 `add` + `delete`                                             | =                                                                                                   | moves                                                                                                                         |
| same                                                                                                               | RF (root, source or destination outside)                                                                  | = stderr skip note, nothing moved                                                                                                                                                    | =                                                      | =                                                                 | =                                                                                                   | skips with a warning                                                                                                          |
| same                                                                                                               | LP                                                                                                        | a looping source: = (not there); a looping destination: crash X1 → X0 and the skip note                                                                                              | crash X1 → X0 and the skip note                        | crash X1 → X0 and the skip note                                   | crash X1 → X0 and the skip note                                                                     | a looping source is not there; a destination: skips with a warning                                                            |
| same                                                                                                               | PR, SY                                                                                                    | crash X1 → F X1, stays, blocks nothing                                                                                                                                               | X1 P → X1 P + F                                        | X0 P → X1 P + F                                                   | crash X1 → F X1                                                                                     | catches, warns, X0                                                                                                            |
| cospec's `.codex/skills` copy · remove (migration)                                                                 | OK                                                                                                        | = (held by a failed `.agents/skills` write, a failed codex, `setupBlocked`, S)                                                                                                       | = X1 `Would migrate`                                   | = X0 `delete`                                                     | =                                                                                                   | —                                                                                                                             |
| same                                                                                                               | RF (`.codex/skills` linked out)                                                                           | OUT deletes, then crash ENOTDIR X1 → F X1 refused, stays, blocks nothing (fixed this round; round 3 skipped with a note)                                                             | X1 P → X1 P + F (round 3 X0)                           | X0 P → X1 P + F                                                   | as `update`                                                                                         | —                                                                                                                             |
| same                                                                                                               | LP                                                                                                        | = nothing found: a looping root is not there, a looping entry is no folder                                                                                                           | =                                                      | =                                                                 | =                                                                                                   | —                                                                                                                             |
| same                                                                                                               | PR, SY                                                                                                    | crash X1 → F X1, stays                                                                                                                                                               | X1 P → X1 P + F                                        | X0 P → X1 P + F                                                   | crash → F X1                                                                                        | —                                                                                                                             |
| OpenSpec (opsx) leftovers, `openspec/AGENTS.md` included · remove (`--remove-opsx`)                                | OK                                                                                                        | —                                                                                                                                                                                    | —                                                      | —                                                                 | = (AGENTS.md: the released opening, no link on the way)                                             | removes (`reachesWithoutLink`)                                                                                                |
| same                                                                                                               | RF, LP (outside, nested, a linked component, a loop)                                                      | —                                                                                                                                                                                    | —                                                      | —                                                                 | = never found                                                                                       | =                                                                                                                             |
| same                                                                                                               | PR, SY                                                                                                    | —                                                                                                                                                                                    | —                                                      | —                                                                 | crash X1 → F X1, the rest removed                                                                   | collects, warns, X0                                                                                                           |
| same                                                                                                               | blocked by a failed write                                                                                 | —                                                                                                                                                                                    | —                                                      | —                                                                 | removed → none removed, B (or S)                                                                    | cleanup skipped                                                                                                               |
| Legacy marker blocks in root config files · write (strip)                                                          | OK                                                                                                        | —                                                                                                                                                                                    | —                                                      | —                                                                 | =                                                                                                   | strips                                                                                                                        |
| same                                                                                                               | RF (a file that resolves outside or into a nested checkout)                                               | —                                                                                                                                                                                    | —                                                      | —                                                                 | = never found                                                                                       | =                                                                                                                             |
| same                                                                                                               | LP (the file a link to itself)                                                                            | —                                                                                                                                                                                    | —                                                      | —                                                                 | crash X1 → F X1, refused as a loop, the rest proceeds (`doctor`: crash → a `refused-path` ERROR)    | `fileExists` answers false: skipped, X0                                                                                       |
| same                                                                                                               | PR, SY (a read-only or unreadable file)                                                                   | —                                                                                                                                                                                    | —                                                      | —                                                                 | crash X1 → F X1, block stays, the rest proceeds                                                     | warns, X0                                                                                                                     |
| same                                                                                                               | blocked by a failed write                                                                                 | —                                                                                                                                                                                    | —                                                      | —                                                                 | stripped → kept, B (or S)                                                                           | cleanup skipped                                                                                                               |
| Home prompt and skill leftovers · remove (`--remove-opsx`, outside by design)                                      | PR, SY                                                                                                    | —                                                                                                                                                                                    | —                                                      | —                                                                 | crash → F X1, kept                                                                                  | warns                                                                                                                         |
| `init` setup: scaffold folders, gate files and `mise.toml`, `.claude/settings.json` · write (and read)             | OK                                                                                                        | —                                                                                                                                                                                    | —                                                      | —                                                                 | =                                                                                                   | scaffold: =                                                                                                                   |
| same                                                                                                               | RF                                                                                                        | —                                                                                                                                                                                    | —                                                      | —                                                                 | OUT X0 → F X1 B (settings: only claude's moves held)                                                | —                                                                                                                             |
| same                                                                                                               | LP                                                                                                        | —                                                                                                                                                                                    | —                                                      | —                                                                 | crash X1 → F X1 B, refused as a loop                                                                | —                                                                                                                             |
| same                                                                                                               | PR, SY, unreadable (a directory, no permission)                                                           | —                                                                                                                                                                                    | —                                                      | —                                                                 | crash X1 → F X1 B                                                                                   | —                                                                                                                             |
| `openspec/config.yaml` · write (`init`)                                                                            | RF, PR, SY, LP                                                                                            | —                                                                                                                                                                                    | —                                                      | —                                                                 | OUT or crash → `Config: skipped (…)` X0, blocks nothing; with `--language` refused before any write | `createConfig` skipped, X0                                                                                                    |
| `githubCopilot.cloudAgent` in `openspec/config.yaml` · write (`init`)                                              | RF, PR                                                                                                    | —                                                                                                                                                                                    | —                                                      | —                                                                 | warning X0 → warning X0 (a refusal warns too)                                                       | warns                                                                                                                         |
| Home-scoped skills (`globalSkillsDir` rows) · write, remove                                                        | OK, UTD; RF not applied (outside by design; orphans contained to their home base)                         | =                                                                                                                                                                                    | =                                                      | =                                                                 | =                                                                                                   | writes                                                                                                                        |
| same                                                                                                               | PR, SY (a home skills folder that cannot be written)                                                      | F X1, prunes → F X1 B, nothing pruned                                                                                                                                                | X1 P, removals listed → X1 P + F, no removal           | X0 P → X1 P + F + note                                            | F X1, prunes → F X1 B                                                                               | not compared                                                                                                                  |
| same                                                                                                               | LP (a home skills folder, or the file, a link to itself; containment is not applied, the loop is refused) | a skill folder: crash X1 (`EEXIST`); the file: X0, the link replaced → F X1 B, refused as a loop (a looping skills root is not detected by `update`; `init`: crash `ELOOP` → F X1 B) | X1 P → X1 P + F                                        | X0 P → X1 P + F + note                                            | as `update`                                                                                         | not compared                                                                                                                  |

Doctor runs the same dry run without the probe: a refused path is a
`refused-path` ERROR
(`refused: <path> resolves outside the project; cospec will not write or remove it`,
exit 1) and, now, also the drift `main` reported for it. A Copilot cloud file
that links out is a `refused-path` WARNING instead, since `update` only warns
about it (`main`'s doctor exited 0 there); one whose path loops stays an ERROR,
as `update` fails on it and `main` crashed. A root config file doctor cannot
read for a leftover block, or that loops, is an `unreadable-file` or
`refused-path` ERROR where `main` crashed with the bare errno. Doctor never
counts the manifest (`countManifestFailure` is a plan's second pass only), as
`main` never looked at it.

## The manifest, cell by cell

The manifest is written after every other file, so whether it can be written
changes only what a run removes or moves after it. The rule:

- A real run (`update`, `init`) that has to write the manifest and cannot lists
  it under `Failed:` and exits 1; a removal still to come is withheld
  (`Cleanup skipped`).
- A plan (`--check`, `--dry-run`) sets that failure aside
  (`uncountedManifestFailure`) and plans again counting it
  (`countManifestFailure`) only when `manifestHoldsBack`: a removal generation
  makes (an orphan, a manifest-tracked file, a Copilot cloud file), the
  `.codex/skills` migration or a legacy move after generation is pending.
  Otherwise the plan is `main`'s, byte for byte.
- A manifest equal to the run's, compared through `normalizeEquivalent` (CRLF
  and a leading BOM ignored, and read the same way), is not written, checked or
  probed.

Rows: the manifest's state × the checkout × what else the run has to do. States:
`absent`; `identical`; `crlf` (CRLF line endings); `bom` (CRLF and a leading
BOM); `stale` (an older `cospecVersion`: stale records only); `new-records` (a
record to add, which happens only beside a write: the schema it records is
missing, so `none` equals `writes` there); `gone-records` (records to remove: a
harness folder deleted by hand). Checkouts: `writable`; `ro-dir` (`openspec/` at
555); `ro-file` (the manifest at 444, which a rename still replaces); `dir` (a
directory at the path, so only `absent`: nothing can be read there); `linked`
(the file links to a file outside the project); `loop` (the path a link to
itself, so only `absent`, as for `dir`). Also pending: `none`; `writes` (a
generated skill missing); `removals` (an orphaned cospec command). Each cell
reads `main` → this tree, or `=` and the shared value. Tokens: X0/X1 the exit
code; F the manifest listed as failed; B `Cleanup skipped`; D (a plan) the
orphan's removal planned; K (a run) the orphan still there afterwards; M (a run)
the manifest path changed on disk (rewritten, or a link replaced by a file);
crash a bare errno line with no receipt. No cell writes outside the project on
this tree, and no plan writes at all.

Every cell was run on `main` (a `git archive` of this worktree's `HEAD`) and on
this tree from the same `init --harness claude,gemini` template;
`test/integration/harness-manifest-cells.test.ts` walks the same 84 rows on this
tree. The plan output of every `none` and `writes` cell outside `bom` is
byte-identical to `main`'s (92 outputs compared for the 81 rows before `loop`,
and the 4 of `loop`). The `removals` column stands for every step
`manifestHoldsBack` names; the migration, the legacy moves and the cloud removal
take the same path and have their own rows in
`harness-cleanup-decided-first.test.ts` and
`harness-plan-outcome-matrix.test.ts`.

Why a cell differs, by the plan's PR 6 row:

- f: `main` pruned, then crashed with a bare errno at the manifest; the tree
  knows the failure before any removal and lists it, same exit code ("no cleanup
  when a tool fails to set up": cleanup is decided before the first removal, so
  the manifest's failure must be known then).
- b: a removal is pending, so the failed manifest withholds it, and the plan
  foresees that ("no cleanup when a tool fails to set up").
- l: the manifest links out of the project, or is a link to itself; `main`
  replaced the link with a file, the tree refuses the path as it refuses every
  generated file that resolves outside or loops ("link containment for generated
  writes and orphan removal"; a loop crashed this tree's read of the manifest
  with a bare `ELOOP` before round six).
- c: "CRLF/BOM content equivalence": an equivalent manifest is current and is
  not rewritten; a BOM manifest, which `main` could not parse (every schema then
  foreign, `--check` X1), reads as current.
- u: an up-to-date manifest is not rewritten, so a read-only `openspec/` no
  longer crashes the run and a link is left alone. No sentence of the row asks
  for it; it is the round-3 rule R2 (an up-to-date file is never written or
  probed), recorded for the orchestrator as a floor question, since a real run
  now exits 0 where `main` crashed.

| Manifest       | Checkout   | Also pending | `update`            | `update --check` | `update --dry-run` | `init`              | Why it differs |
| -------------- | ---------- | ------------ | ------------------- | ---------------- | ------------------ | ------------------- | -------------- |
| `absent`       | `writable` | `none`       | = X0 M              | = X1             | = X0               | = X0 M              | —              |
| `absent`       | `writable` | `writes`     | = X0 M              | = X1             | = X0               | = X0 M              | —              |
| `absent`       | `writable` | `removals`   | = X0 M              | = X1 D           | = X0 D             | = X0 M              | —              |
| `absent`       | `ro-dir`   | `none`       | X1 crash → X1 F     | = X1             | = X0               | X1 crash → X1 F     | f              |
| `absent`       | `ro-dir`   | `writes`     | X1 crash → X1 F     | = X1             | = X0               | X1 crash → X1 F     | f              |
| `absent`       | `ro-dir`   | `removals`   | X1 crash → X1 F B K | X1 D → X1 F B    | X0 D → X1 F B      | X1 crash → X1 F B K | f, b           |
| `absent`       | `dir`      | `none`       | X1 crash → X1 F     | = X1             | = X0               | X1 crash → X1 F     | f              |
| `absent`       | `dir`      | `writes`     | X1 crash → X1 F     | = X1             | = X0               | X1 crash → X1 F     | f              |
| `absent`       | `dir`      | `removals`   | X1 crash → X1 F B K | X1 D → X1 F B    | X0 D → X1 F B      | X1 crash → X1 F B K | f, b           |
| `absent`       | `loop`     | `none`       | X0 M → X1 F         | = X1             | = X0               | X0 M → X1 F         | l              |
| `absent`       | `loop`     | `writes`     | X0 M → X1 F         | = X1             | = X0               | X0 M → X1 F         | l              |
| `absent`       | `loop`     | `removals`   | X0 M → X1 F B K     | X1 D → X1 F B    | X0 D → X1 F B      | X0 M → X1 F B K     | l, b           |
| `identical`    | `writable` | `none`       | = X0                | = X0             | = X0               | = X0                | —              |
| `identical`    | `writable` | `writes`     | = X0                | = X1             | = X0               | = X0                | —              |
| `identical`    | `writable` | `removals`   | = X0                | = X1 D           | = X0 D             | = X0                | —              |
| `identical`    | `ro-dir`   | `none`       | X1 crash → X0       | = X0             | = X0               | X1 crash → X0       | u              |
| `identical`    | `ro-dir`   | `writes`     | X1 crash → X0       | = X1             | = X0               | X1 crash → X0       | u              |
| `identical`    | `ro-dir`   | `removals`   | X1 crash → X0       | = X1 D           | = X0 D             | X1 crash → X0       | u              |
| `identical`    | `ro-file`  | `none`       | = X0                | = X0             | = X0               | = X0                | —              |
| `identical`    | `ro-file`  | `writes`     | = X0                | = X1             | = X0               | = X0                | —              |
| `identical`    | `ro-file`  | `removals`   | = X0                | = X1 D           | = X0 D             | = X0                | —              |
| `identical`    | `linked`   | `none`       | X0 M → X0           | = X0             | = X0               | X0 M → X0           | u              |
| `identical`    | `linked`   | `writes`     | X0 M → X0           | = X1             | = X0               | X0 M → X0           | u              |
| `identical`    | `linked`   | `removals`   | X0 M → X0           | = X1 D           | = X0 D             | X0 M → X0           | u              |
| `crlf`         | `writable` | `none`       | X0 M → X0           | = X0             | = X0               | X0 M → X0           | c              |
| `crlf`         | `writable` | `writes`     | X0 M → X0           | = X1             | = X0               | X0 M → X0           | c              |
| `crlf`         | `writable` | `removals`   | X0 M → X0           | = X1 D           | = X0 D             | X0 M → X0           | c              |
| `crlf`         | `ro-dir`   | `none`       | X1 crash → X0       | = X0             | = X0               | X1 crash → X0       | c              |
| `crlf`         | `ro-dir`   | `writes`     | X1 crash → X0       | = X1             | = X0               | X1 crash → X0       | c              |
| `crlf`         | `ro-dir`   | `removals`   | X1 crash → X0       | = X1 D           | = X0 D             | X1 crash → X0       | c              |
| `crlf`         | `ro-file`  | `none`       | X0 M → X0           | = X0             | = X0               | X0 M → X0           | c              |
| `crlf`         | `ro-file`  | `writes`     | X0 M → X0           | = X1             | = X0               | X0 M → X0           | c              |
| `crlf`         | `ro-file`  | `removals`   | X0 M → X0           | = X1 D           | = X0 D             | X0 M → X0           | c              |
| `crlf`         | `linked`   | `none`       | X0 M → X0           | = X0             | = X0               | X0 M → X0           | c              |
| `crlf`         | `linked`   | `writes`     | X0 M → X0           | = X1             | = X0               | X0 M → X0           | c              |
| `crlf`         | `linked`   | `removals`   | X0 M → X0           | = X1 D           | = X0 D             | X0 M → X0           | c              |
| `bom`          | `writable` | `none`       | X0 M → X0           | X1 → X0          | = X0               | X0 M → X0           | c              |
| `bom`          | `writable` | `writes`     | X0 M → X0           | = X1             | = X0               | X0 M → X0           | c              |
| `bom`          | `writable` | `removals`   | X0 M → X0           | = X1 D           | = X0 D             | X0 M → X0           | c              |
| `bom`          | `ro-dir`   | `none`       | X1 crash → X0       | X1 → X0          | = X0               | X1 crash → X0       | c              |
| `bom`          | `ro-dir`   | `writes`     | X1 crash → X0       | = X1             | = X0               | X1 crash → X0       | c              |
| `bom`          | `ro-dir`   | `removals`   | X1 crash → X0       | = X1 D           | = X0 D             | X1 crash → X0       | c              |
| `bom`          | `ro-file`  | `none`       | X0 M → X0           | X1 → X0          | = X0               | X0 M → X0           | c              |
| `bom`          | `ro-file`  | `writes`     | X0 M → X0           | = X1             | = X0               | X0 M → X0           | c              |
| `bom`          | `ro-file`  | `removals`   | X0 M → X0           | = X1 D           | = X0 D             | X0 M → X0           | c              |
| `bom`          | `linked`   | `none`       | X0 M → X0           | X1 → X0          | = X0               | X0 M → X0           | c              |
| `bom`          | `linked`   | `writes`     | X0 M → X0           | = X1             | = X0               | X0 M → X0           | c              |
| `bom`          | `linked`   | `removals`   | X0 M → X0           | = X1 D           | = X0 D             | X0 M → X0           | c              |
| `stale`        | `writable` | `none`       | = X0 M              | = X0             | = X0               | = X0 M              | —              |
| `stale`        | `writable` | `writes`     | = X0 M              | = X1             | = X0               | = X0 M              | —              |
| `stale`        | `writable` | `removals`   | = X0 M              | = X1 D           | = X0 D             | = X0 M              | —              |
| `stale`        | `ro-dir`   | `none`       | X1 crash → X1 F     | = X0             | = X0               | X1 crash → X1 F     | f              |
| `stale`        | `ro-dir`   | `writes`     | X1 crash → X1 F     | = X1             | = X0               | X1 crash → X1 F     | f              |
| `stale`        | `ro-dir`   | `removals`   | X1 crash → X1 F B K | X1 D → X1 F B    | X0 D → X1 F B      | X1 crash → X1 F B K | f, b           |
| `stale`        | `ro-file`  | `none`       | = X0 M              | = X0             | = X0               | = X0 M              | —              |
| `stale`        | `ro-file`  | `writes`     | = X0 M              | = X1             | = X0               | = X0 M              | —              |
| `stale`        | `ro-file`  | `removals`   | = X0 M              | = X1 D           | = X0 D             | = X0 M              | —              |
| `stale`        | `linked`   | `none`       | X0 M → X1 F         | = X0             | = X0               | X0 M → X1 F         | l              |
| `stale`        | `linked`   | `writes`     | X0 M → X1 F         | = X1             | = X0               | X0 M → X1 F         | l              |
| `stale`        | `linked`   | `removals`   | X0 M → X1 F B K     | X1 D → X1 F B    | X0 D → X1 F B      | X0 M → X1 F B K     | l, b           |
| `new-records`  | `writable` | `none`       | = X0 M              | = X1             | = X0               | = X0 M              | —              |
| `new-records`  | `writable` | `writes`     | = X0 M              | = X1             | = X0               | = X0 M              | —              |
| `new-records`  | `writable` | `removals`   | = X0 M              | = X1 D           | = X0 D             | = X0 M              | —              |
| `new-records`  | `ro-dir`   | `none`       | X1 crash → X1 F     | = X1             | = X0               | X1 crash → X1 F     | f              |
| `new-records`  | `ro-dir`   | `writes`     | X1 crash → X1 F     | = X1             | = X0               | X1 crash → X1 F     | f              |
| `new-records`  | `ro-dir`   | `removals`   | X1 crash → X1 F B K | X1 D → X1 F B    | X0 D → X1 F B      | X1 crash → X1 F B K | f, b           |
| `new-records`  | `ro-file`  | `none`       | = X0 M              | = X1             | = X0               | = X0 M              | —              |
| `new-records`  | `ro-file`  | `writes`     | = X0 M              | = X1             | = X0               | = X0 M              | —              |
| `new-records`  | `ro-file`  | `removals`   | = X0 M              | = X1 D           | = X0 D             | = X0 M              | —              |
| `new-records`  | `linked`   | `none`       | X0 M → X1 F         | = X1             | = X0               | X0 M → X1 F         | l              |
| `new-records`  | `linked`   | `writes`     | X0 M → X1 F         | = X1             | = X0               | X0 M → X1 F         | l              |
| `new-records`  | `linked`   | `removals`   | X0 M → X1 F B K     | X1 D → X1 F B    | X0 D → X1 F B      | X0 M → X1 F B K     | l, b           |
| `gone-records` | `writable` | `none`       | = X0 M              | = X0             | = X0               | = X0 M              | —              |
| `gone-records` | `writable` | `writes`     | = X0 M              | = X1             | = X0               | = X0 M              | —              |
| `gone-records` | `writable` | `removals`   | = X0 M              | = X1 D           | = X0 D             | = X0 M              | —              |
| `gone-records` | `ro-dir`   | `none`       | X1 crash → X1 F     | = X0             | = X0               | X1 crash → X1 F     | f              |
| `gone-records` | `ro-dir`   | `writes`     | X1 crash → X1 F     | = X1             | = X0               | X1 crash → X1 F     | f              |
| `gone-records` | `ro-dir`   | `removals`   | X1 crash → X1 F B K | X1 D → X1 F B    | X0 D → X1 F B      | X1 crash → X1 F B K | f, b           |
| `gone-records` | `ro-file`  | `none`       | = X0 M              | = X0             | = X0               | = X0 M              | —              |
| `gone-records` | `ro-file`  | `writes`     | = X0 M              | = X1             | = X0               | = X0 M              | —              |
| `gone-records` | `ro-file`  | `removals`   | = X0 M              | = X1 D           | = X0 D             | = X0 M              | —              |
| `gone-records` | `linked`   | `none`       | X0 M → X1 F         | = X0             | = X0               | X0 M → X1 F         | l              |
| `gone-records` | `linked`   | `writes`     | X0 M → X1 F         | = X1             | = X0               | X0 M → X1 F         | l              |
| `gone-records` | `linked`   | `removals`   | X0 M → X1 F B K     | X1 D → X1 F B    | X0 D → X1 F B      | X0 M → X1 F B K     | l, b           |

## Risks / Trade-offs

- A containment check per operation costs a few `realpath` calls per file →
  generation touches tens of files, negligible.
- All-or-nothing cleanup means one locked directory leaves leftovers in place →
  the next successful run removes them; the receipt says cleanup was skipped.
- Refusing a link whose target cannot be read refuses a layout the binary would
  also fail on (it rethrows the same errors) → accepted: the alternative writes
  outside the project.
- Normalizing line endings could hide a real CRLF-only user edit → accepted:
  equivalent content is by definition unedited, and the file is not rewritten
  unless its stamp is stale.

## Operational surface

Local CLI only: no bind address, container or runner change, no secrets, no
connection limits. The wrapped binary stays the pinned 1.17.0 (accepted range
unchanged). The interactive surface is the `init` and `update` receipts, the
`update --check` exit code and `doctor` findings; `--json` keys stay additive.
