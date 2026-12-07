# Tasks

## 1. The read primitive and the containment check

- [x] 1.1 Add `apps/cli/src/core/managed-read.ts` with `readManaged` and
      `statManaged` (absent for `ENOENT`/`ENOTDIR`/`ELOOP`, unreadable for
      `EACCES`/`EPERM`/`EISDIR`, every other errno rethrown, except for a read
      that replaced an `existsSync` gate, `{ existenceTest: true }`, which
      answers any failure but a permission one as absent) and the `ReadFailures`
      collector (dedupe by path); verify with
      `test/unit/core/managed-read.test.ts` (each errno, a file, a directory, a
      mode-000 file, an over-long link target that propagates strictly and is
      absent as an existence test)
- [x] 1.2 Make `isOutsideProject` in `harness/scan-walk.ts` throw for
      `EACCES`/`EPERM` instead of answering `true`, and record the path as
      unreadable at every caller (the walk, `probeAgentsFile`,
      `findLegacyConfigBlocks`, `removeOpsxFiles`'s pre-delete check); verify
      with `test/unit/harness/scan-walk.test.ts` (a mode-000 file and directory
      are unreadable, a missing one and a loop are still not inside) and
      `test/unit/harness/legacy-config-blocks.test.ts`
- [x] 1.3 Make `walkProjectFiles` treat a root that is a regular file as absent,
      and answer `reachesWithoutLink`'s `EACCES`/`EPERM` through the recorder;
      verify with `test/unit/harness/scan-walk.test.ts` (a root that is a file
      visits nothing and throws nothing; an unlistable directory reaches
      `onUnreadable`)

## 2. Evidence reads

- [x] 2.1 Read through `readManaged` in `isManagedFile`, `isManagedCommand`,
      `installedWorkflowIds`, `hasHarnessEvidence` and `detectHarnesses`,
      counting an unreadable file as present and recording it; verify with a new
      `test/unit/init/unreadable-evidence.test.ts` (an unreadable first skill, a
      later skill, a command, a legacy-root skill; with and without a profile)
- [x] 2.2 Read `hasHomeSkillEvidence` through `readManaged`; verify with
      `test/unit/harness/home-root.test.ts` (an unreadable first and later home
      skill)
- [x] 2.3 Make `readSharedSkillTarget` and `isProjectPath` answer an unreadable
      marker through the collector, and have `resolveSharedSkillWriters` give
      the root no writer and no marker; verify with
      `test/unit/harness/shared-root.test.ts` and
      `test/integration/unreadable-managed-files.test.ts` (no skill rewritten
      for another row, a directory or loop marker still no signal)
- [x] 2.4 Record an unsearchable directory once, at the directory, when a
      manifest entry names a file below it, and not otherwise; verify with
      `test/unit/init/unreadable-evidence.test.ts` (`.gemini` mode 000 is
      reported, `.claude` mode 000 with nothing tracked is not)

## 3. generate() and the manifest

- [x] 3.1 Fold the collector's entries into `failed`, `setupBlocked` and the
      cleanup decision in `generate()`, listing a read that only decides a
      removal without blocking; verify with
      `test/unit/init/write-failure.test.ts` (unreadable skill blocks,
      unreadable orphan does not, one entry per path)
- [x] 3.2 Report an unreadable manifest through `readManifest`, measure no
      frontmatter-less file against it, leave it unwritten and block cleanup;
      verify with `test/unit/core/managed-files.test.ts` (missing, unparseable
      and unreadable are three answers),
      `test/integration/unreadable-managed-files.test.ts` (the `A` row: no
      sidecar, manifest as it was, cleanup skipped) and
      `test/integration/harness-manifest-cells.test.ts` (the existing rows
      unchanged)
- [x] 3.3 Read through `readManaged` in `migrateLegacySkills` and
      `moveOne`/`equivalent`, listing the path that failed, also when the
      migration is held back; verify with
      `test/unit/harness/legacy-skills.test.ts` and
      `test/unit/harness/legacy-tool-roots.test.ts`

- [x] 3.4 Classify the Copilot cloud files for a removal before cleanup is
      decided and the reads are folded in, so a file it cannot read (a
      permission, a directory above it, a directory in its place) is listed,
      keeps its manifest record and is not removed; record such a file, and a
      path guard that could not look, as unmeasured so that `update --check` and
      `--dry-run` fail on it where a real `update` keeps the binary's one
      warning; verify with `test/integration/unreadable-managed-files.test.ts`
      (the `R6` remove and write cells, the converge tests) and
      `test/contract/unreadable-managed-files.test.ts`
- [x] 3.5 List a path once across the failures of generation and the legacy
      moves in `update`, its plan and its `--json`, and say
      `No changes planned beyond     the failures below.` where a plan has only
      failures; verify with `test/integration/unreadable-managed-files.test.ts`
      (the kimi and the plan wording tests)

## 4. init and config

- [x] 4.1 Read through `readManaged` in `leftoverScanFiles`, `probeAgentsFile`,
      `homeSkillLeftovers` and the scan's visit callback, list an unreadable
      candidate, keep it out of `opsx.found`; verify with
      `test/unit/init/init.test.ts` (human and `--json`, a leftover that is
      still removed beside an unreadable one)
- [x] 4.2 Read `gateAlreadyPresent` through `readManaged` and list an unreadable
      `mise.toml` as a failed setup file; verify with
      `test/unit/init/init.test.ts` (unreadable, a directory, invalid TOML stays
      not adopted)
- [x] 4.3 Read the opt-in through `readManaged` in `readCopilotCloudOptIn` and
      `persistCopilotCloudOptIn`, warning with the binary's sentence; verify
      with `test/unit/harness/copilot-cloud.test.ts` and
      `test/unit/harness/copilot-cloud-persist.test.ts` (unreadable, a
      directory)

## 5. doctor

- [x] 5.1 Read the harness documents, the stale-sidecar walk, the leftover scan
      and the home leftover scan through the recorder and report one
      `unreadable-file` ERROR per path; verify with
      `test/unit/init/doctor.test.ts` (one finding for a file several checks
      read, none of `stale-harness`/`dangling-ref` for it, the rest of the
      report printed)
- [x] 5.2 Report an unreadable manifest as `unreadable-file`, not `manifest`;
      verify with `test/unit/init/doctor.test.ts`

- [x] 5.3 Tell a directory above a file canon names, or a skill a reference
      names, that nothing may search as that directory once, never as the file
      missing, a workflow `update` would install or a dangling reference; make
      `noteWalk` use the one read classifier; verify with
      `test/integration/unreadable-managed-files.test.ts` (the `R1-P` and `R5-P`
      cells and the doctor tests) and `test/unit/init/write-failure.test.ts`

## 6. Tests that walk the table

- [x] 6.1 Add `test/integration/unreadable-managed-files.test.ts`, which holds
      the design's table as data and walks every changed cell for `update`,
      `update --check`, `update --dry-run`, `init` and `doctor`, human and
      `--json`, asserting the listed path and `code` (never the syscall), no
      `cospec: E…` line, the rest of the report and the exit code; verify that
      it fails on `HEAD`'s sources and passes after, and runs on macOS and Linux
- [x] 6.2 Replace the "an errno outside the isolated set still propagates" test
      with one that pins every read by what it replaced: behind an `existsSync`
      gate the file is not there (the manifest, a skill, a tracked command, a
      home skill, a `.codex/skills` copy, a scan root, the shared skills root, a
      cloud file, `config.yaml`, `mise.toml`), with no gate the error still ends
      the run (the marker, a root config file, a walk's note); verify with
      `test/unit/init/write-failure.test.ts`
- [x] 6.3 Add `test/contract/unreadable-managed-files.test.ts`, which runs the
      same projects through the pinned binary and asserts the shape the design
      names (per-tool failure and exit 1, the config warning and exit 0, the
      marker no signal, the legacy skip) beside cospec's answer, with the oracle
      support; verify that it runs against the pinned binary

## 7. Docs

- [x] 7.1 Update `apps/docs/guide/harness-setup.md` (the unreadable-file
      section, the unknowable cells, the cleanup roles) and
      `apps/docs/reference/commands.md` (the `doctor` row); verify with
      `test/unit/docs/table-shape.test.ts`
- [x] 7.2 Update `apps/docs/reference/configuration.md` (an unreadable config is
      ignored with the warning, in `update` and `init`) and
      `docs/harness-integration.md`; verify with
      `test/unit/docs/table-shape.test.ts`
- [x] 7.3 Update `.agents/shared.md`, run `mise run agents:sync` and verify with
      `mise run agents:check`, then record the docs update in the verification
      ledger. The archive commit follows this one

## 8. A file that cannot be measured is its own outcome

- [x] 8.1 Add `readEvidence`'s `unmeasured` answer in `core/managed-read.ts`,
      `workflowPresence` in `commands/update.ts`, and tell a directory
      `doctor`'s drift check cannot search as that directory (section 9 replaced
      the own-directory proof and the held workflow of this round); verify with
      `test/unit/core/managed-read.test.ts` and
      `test/unit/init/workflow-presence.test.ts` (one row per shape: the file, a
      directory in its place, its own directory, another directory, a regular
      file, a loop; a project row and a home row)
- [x] 8.2 Ask a managed file's presence strictly where a run or a probing plan
      measures it (`presentOnDisk`, `WriteOpts.measure`), so a plan names no
      `created` for a file behind a directory nothing may search, and a removal
      (a tracked file, an orphan, the sweep's base directory) is listed and
      keeps its record; verify with `test/unit/init/write-failure.test.ts` and
      `test/integration/unreadable-managed-files.test.ts` ("its own outcome",
      the D13 table's rows)
- [x] 8.3 Hold the legacy tool-root moves that run before generation, in
      `update` and `init`, when a read that decides what a run writes fails
      (`setupReadsBlocked`, `GenerateResult.readsBlocked`); verify with
      `test/integration/unreadable-managed-files.test.ts` ("holds every legacy
      move")
- [x] 8.4 Pin which cloud files an opted-out run removes beside an unreadable
      one, correct the design's R6 row and the docs, add the R5-N doctor cell,
      and correct "Three files" to four; verify with
      `test/integration/unreadable-managed-files.test.ts` ("removes only the
      cloud files it can justify")
- [x] 8.5 Add the D13 decision and table to `design.md`, the requirements to the
      `harness-workflows` and `copilot-cloud-agent` deltas, and update
      `apps/docs/guide/harness-setup.md`, `docs/harness-integration.md` and
      `.agents/shared.md` (then `mise run agents:sync`); verify with
      `test/unit/docs/table-shape.test.ts`

## 9. What cospec could not measure changes nothing it can measure

- [x] 9.1 Answer a hidden path as `unmeasured`, with its directory, whatever the
      directory is called (`readEvidence`, `statEvidence`: no own-directory
      proof, nothing recorded), split `workflowPresence` into `installed` and
      `unknown`, render the profile's set plus the installed only, and hold a
      file whose text depends on an unknown workflow (`GenerateResult.held`);
      verify with `test/unit/core/managed-read.test.ts` and
      `test/unit/init/workflow-presence.test.ts`
- [x] 9.2 Make a removal of a hidden path (a tracked file, an orphan, a sweep's
      base directory) keep its record and fail nothing, take no hidden evidence
      in detection (a home row included), tell what could not be measured once
      (`ReadFailures.addUnmeasured`, `Not measured`, `notMeasured` in `--json`),
      and have `doctor` tell it as `unreadable-file`, drop no
      `installed-workflows` INFO for a workflow it can see missing, and guess
      nothing else; verify with
      `test/integration/unreadable-managed-files.test.ts`
- [x] 9.3 Hold the D13 table in the integration test as data, consumer by shape
      by configuration, against the floor's own runs recorded once in
      `test/integration/unreadable-managed-files.floor.json` (split per platform
      in 10.5); verify with
      `test/integration/unreadable-managed-files.test.ts -t D13`
- [x] 9.4 Pin that `doctor`'s harness-document and stale-sidecar walks tell a
      folder below their roots that cannot be listed, once; verify with
      `test/unit/init/doctor.test.ts`
- [x] 9.5 Rebuild design D2, D3, D13 and the D13 table, the `harness-workflows`
      delta, `apps/docs/guide/harness-setup.md`, `docs/harness-integration.md`
      and `.agents/shared.md` (then `mise run agents:sync`); verify with
      `mise run agents:check` and `test/unit/docs/table-shape.test.ts`

## 10. Every read is classified, and no consumer is left out

- [x] 10.1 Add `test/unit/read-site-inventory.test.ts`: every file-system read,
      stat, existence test, listing, realpath and access check in
      `commands/{update,init,doctor}.ts`, all of `harness/`, and the core
      modules they read managed files through is a row naming what it reads and
      the measuring helper it goes through, or why it needs none; a read with no
      row and a row whose read is gone both fail, and a module added under
      `harness/` is scanned by itself; verify with
      `test/unit/read-site-inventory.test.ts`
- [x] 10.2 Measure the legacy-root consumers the rows found reading a hidden
      path as absent or as a failure (`migrateLegacySkills`, `moveOne` and
      `moveLegacyToolRoots`, `consentLegacyMoves`, `homeSkillLeftovers`,
      `findGlobalPromptLeftovers`) through `readEvidence`/`statEvidence`: hidden
      is not measured, told once, never a failure; verify with
      `test/unit/harness/legacy-skills.test.ts`,
      `test/unit/harness/legacy-tool-roots.test.ts` and
      `test/unit/init/unreadable-evidence.test.ts`
- [x] 10.3 Remove a `.codex/skills` copy only when its replacement is on disk
      and current after the run (`MigrateOptions.current`), and exclude held
      files from what the legacy moves after generation count as written
      (`emittedPaths(results, held)`); verify with
      `test/unit/harness/legacy-skills.test.ts` and the D13 cell "held
      replacement"
- [x] 10.4 Hold only the outcome of a held file that depends on the unknown
      workflow: a plan and `doctor` report the outcome every candidate render
      agrees on, and `update` still writes nothing for it; list each failed path
      once inside `generate()`; verify with
      `test/unit/init/workflow-presence.test.ts` and the D13 "held" cells
- [x] 10.5 Add the legacy-root and held cells to the D13 table and the
      integration test (human and `--json`), assert no failed path is listed
      twice in every cell, record the floor from `origin/main` on macOS and on
      Linux as a user other than root (`…floor.darwin.json`,
      `…floor.linux.json`), and run the change's test files on Linux; verify
      with `test/integration/unreadable-managed-files.test.ts`
- [x] 10.6 Correct the design (D2, D3, D9, D12, D13, the sweep summary, a new
      D14), the `harness-workflows` delta, `apps/docs/guide/harness-setup.md`
      (init's leftover scan lists a directory it cannot list and exits 1),
      `docs/harness-integration.md` and `.agents/shared.md` (then
      `mise run agents:sync`); verify with `mise run agents:check`

## 11. Rebased onto edit-aware-leftover-cleanup

- [x] 11.1 Add a row to `test/unit/read-site-inventory.test.ts` for every read
      edit-aware-leftover-cleanup brought (`leftover-classify.ts`,
      `leftover-remove.ts`, `global-prompts.ts`, and the changed sites of
      `legacy-config-blocks.ts`, `legacy-skills.ts`, `scan-walk.ts` and
      `update.ts`), each through the bounded walker, `ScanReads` by its design U
      or the deleter's one error table; verify with
      `test/unit/read-site-inventory.test.ts`
- [x] 11.2 Report the three reads before the leftover scan per file: an
      unreadable OpenSpec home skill read as evidence blocks nothing
      (`hasHomeSkillEvidence`), `moveOne` asks `samePath` first through a real
      path that needs no permission on the file (`realPathOf`), and the orphan
      sweep tells no hidden OpenSpec skill folder in a home skills directory as
      not measured; turn the pinned-crash rows of
      `test/integration/leftover-unreadable.test.ts` into rows asserting the
      reported outcome; verify with that file,
      `test/unit/harness/legacy-tool-roots.test.ts` and
      `test/unit/harness/home-root.test.ts`
- [x] 11.3 Add the three cells to the D13 oracle (`fromBare` for an exit code
      the design names where the floor ended on a bare errno, `quiet` for a
      leftover candidate this change never tells), and hold the hidden home
      OpenSpec skill and the hidden prompts folder at the floor's outcome;
      verify with `test/integration/unreadable-managed-files.test.ts -t D13`
- [x] 11.4 Re-record the floor fixtures from `2c9c37b` on macOS and on Linux as
      a user other than root, and name every cell that differs from the
      `origin/main` recordings in design D12; verify with
      `test/integration/unreadable-managed-files.test.ts -t D13`
- [x] 11.5 Give a `.codex/skills` copy kept with no current replacement its own
      receipt line and `noReplacement: true` in `migration`, every other line
      byte-identical; verify with `test/unit/harness/legacy-skills.test.ts` and
      `test/integration/unreadable-managed-files.test.ts -t "kept .codex/skills copy"`
- [x] 11.6 Bring this change's own rows to edit-aware-leftover-cleanup's
      outcomes for what the leftover scan cannot read (R15, R16 by platform, a
      folder for the read that blocks nothing, R5-N, the `init` and `doctor`
      unit rows); verify with `test/unit/init/init.test.ts`,
      `test/unit/init/doctor.test.ts` and
      `test/integration/unreadable-managed-files.test.ts`
- [x] 11.7 Correct the design (D2, D3, D4, D8, D9, D12, the tables, a section on
      the reads before the leftover scan), both spec deltas,
      `apps/docs/guide/harness-setup.md`, `docs/harness-integration.md` and
      `.agents/shared.md` (then `mise run agents:sync`), and prepare the delta
      on edit-aware-leftover-cleanup's requirement for after its archive; verify
      with `mise run agents:check` and
      `mise run cospec -- validate unreadable-managed-files --strict`

## 12. Rebased onto edit-aware-leftover-cleanup's archive

- [x] 12.1 Re-record both floor fixtures from `2a88b9d` on macOS and on Linux as
      a user other than root, name every cell that differs from the `2c9c37b`
      recordings, and move the design's floor references to `2a88b9d`; verify
      with `test/integration/unreadable-managed-files.test.ts -t D13`
- [x] 12.2 Make `init`'s held plan of the moves before generation cover only the
      roots it would have moved (`moveLegacyToolRoots`' `asApplied`), so a
      consent-gated `.windsurf` is planned and read only for a selected `devin`,
      once; verify with
      `test/integration/unreadable-managed-files.test.ts -t "holding its moves"`
- [x] 12.3 Replace edit-aware-leftover-cleanup's archived requirement in the
      `opsx-migration-detection` delta (REMOVED, then ADDED as "What the
      leftover scan cannot read is never judged, removed or fatal"), and
      rehearse `sync-specs` and `archive` on scratch copies; verify with
      `mise run cospec -- validate unreadable-managed-files --strict`
- [x] 12.4 State once in `docs/harness-integration.md` when the moves before
      generation are held and that no failed write gates them, with the same
      fact in `apps/docs/guide/harness-setup.md`, design D4 and
      `.agents/shared.md` (then `mise run agents:sync`); verify with
      `mise run agents:check`
- [x] 12.5 Run every test file of this change and edit-aware-leftover-cleanup
      one at a time on macOS and in the Linux container, and re-run the sweep
      against `2a88b9d`; verify with the sweep's `analysis.txt`

## 13. The installed set stops where the floor stopped

- [x] 13.1 Read a workflow's surfaces in `workflowPresence` in the floor's order
      (each skills base, then the command) and stop at the first one read as
      cospec's, so a command the delivery no longer renders behind a readable
      skill is neither read nor recorded; verify with
      `test/unit/init/workflow-presence.test.ts`
- [x] 13.2 Add the D13 oracle cells for a surface the delivery no longer renders
      (mode 000 or a directory, delivery `skills` and `commands`, with and
      without a profile, claude and opencode, human and `--json`) and one for a
      hidden OpenSpec-named folder under a project skills base; re-record both
      floor fixtures from `origin/main` on macOS and in the Linux container;
      verify with `test/integration/unreadable-managed-files.test.ts -t D13`
- [x] 13.3 Check every site where this change replaced a short-circuiting floor
      expression for its order and stopping point, and record them in design
      D15; correct R1, R2's "Cells that stay" and the D13 selection row; verify
      with `mise run cospec -- validate unreadable-managed-files --strict`
- [x] 13.4 Make `test/unit/read-site-inventory.test.ts` scan the import graph of
      `update`, `init`, `doctor` and `harness/` with an `OUT_OF_SCOPE` list,
      fail on a read form it cannot count, count `openSync`, `readSync`,
      `createReadStream`, `copyFileSync`, `globSync`, `Bun.file` and `Bun.Glob`,
      and prove each escaping form fails in its self-test block; verify with
      `test/unit/read-site-inventory.test.ts`
- [x] 13.5 Say in `.agents/shared.md` (then `mise run agents:sync`),
      `docs/harness-integration.md`, `apps/docs/guide/harness-setup.md` and the
      design exactly which hidden places are left to the leftover scan, and name
      `doctor`'s order of `unreadable-file` findings in design D3 and the
      harness setup guide; verify with `mise run agents:check` and
      `test/integration/leftover-unreadable.test.ts`
- [x] 13.6 Replace this change's nested-quantifier regex over program output in
      `test/integration/leftover-unreadable.test.ts` with a line-by-line read;
      verify with `test/integration/leftover-unreadable.test.ts`
- [x] 13.7 Close the confirmation's findings: tighten the read-site scanner (a
      dynamic `import()` or `require` counts a specifier only when it is a lone
      string literal; `bun` is a read module; `createRequire`,
      `import.meta.require` and any `Bun` member that is no known non-read are
      problems; `Bun.resolveSync` gets a row), add each form to the self-test,
      name the folded OpenSpec findings in the `unreadable-file` order wording,
      date the floor from `main` at `5922811`, and rewrite the two remaining
      overlapping-quantifier regexes in `leftover-unreadable.test.ts` and
      `leftover-delete-sites.test.ts`; verify with
      `test/unit/read-site-inventory.test.ts` and
      `test/integration/leftover-unreadable.test.ts`
