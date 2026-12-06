# Tasks

## 1. Write containment

- [x] 1.1 Add a realpath containment helper (`assertInsideProject` in
      `apps/cli/src/harness/scan-walk.ts`) and call it right before every
      generated write, sidecar write and orphan delete: `put` and `drop` in
      `commands/update.ts`, and `writeManifest` in `core/managed-files.ts`
      (`removeManagedFile` has no caller in the CLI); verify with
      `test/integration/harness-write-containment.test.ts` (outside link
      refused, inside link followed)
- [x] 1.2 Report a refused path through the existing `failed` list in `init` and
      `update` and verify with the same test (receipt `Failed:` and `failed`
      array, exit 1)
- [x] 1.3 Refuse a link whose target cannot be resolved (unreadable directory,
      dangling) instead of stepping up past it, and report a link loop under its
      own message (`resolveTarget`, `LinkLoopError`); verify with
      `test/unit/harness/scan-walk.test.ts` and the write-and-search-only and
      link-loop rows of the containment test
- [x] 1.4 Route `init`'s scaffold folders, `config.yaml`, the gate files and
      `.claude/settings.json` through `containedWrite`, report only what was
      written (the settings report, the `Schemas:` line, the gate report), and
      have `doctor` name the link for a refused path; verify with the "receipt
      and --json" and "gate files" rows of the containment test
- [x] 1.5 Refuse a link loop the same way in a plan and a run on every path a
      run reads or writes, never a bare errno: the manifest
      (`manifestUpToDate`), a home-scoped skill (`assertNoLinkLoop`), a Copilot
      cloud path (its guard, a failed file for `update` too), the shared root's
      marker (`isProjectPath`) and a root config file (`unreadable`); verify
      with `test/integration/harness-link-loops.test.ts`, the `loop` rows of
      `test/integration/harness-manifest-cells.test.ts` and
      `test/unit/harness/scan-walk.test.ts`
- [x] 1.6 Report a refused path in `doctor` as a `refused-path` ERROR that says
      it is refused, a WARNING for a Copilot cloud file that links out, and a
      root config file it cannot read as a finding, not a bare errno; verify
      with the doctor rows of
      `test/integration/harness-write-containment.test.ts`,
      `test/integration/harness-plan-outcome-matrix.test.ts` and
      `test/integration/harness-link-loops.test.ts`

## 2. No cleanup after a failed setup

- [x] 2.1 Gate `--remove-opsx` removal in `commands/init.ts` and the orphan
      prune in `commands/update.ts` on no failed file, print a skipped-cleanup
      line, and verify with
      `test/integration/harness-failed-setup-cleanup.test.ts`
- [x] 2.2 Decide `init`'s cleanup once more after its own writes, so a refused
      `.claude/settings.json`, `config.yaml`, gate file or scaffold folder also
      blocks it, and verify with the "refused file of the setup" rows of
      `test/integration/harness-failed-setup-cleanup.test.ts`
- [x] 2.3 Run the legacy tool-root moves after generation for each tool that set
      up (`afterGenerationMoves`), keep back only a failed tool's moves and the
      `.codex/skills` migration after a failed `.agents/skills` write, and count
      what is kept back in `Cleanup skipped`; verify with the "legacy copies
      while another fails" rows of
      `test/integration/harness-failed-setup-cleanup.test.ts` (a differential
      row against the pinned binary)

- [x] 2.4 Decide cleanup once, before any removal: `init` writes its scaffold,
      `config.yaml`, gate and settings files before generating and passes the
      failures in (`setupFailures`), and `generate()` checks the manifest's
      containment ahead of its removal steps (a Copilot cloud removal guard does
      not count: see 2.17); verify with the "refused file of the setup" rows of
      `test/integration/harness-cleanup-decided-first.test.ts`
- [x] 2.5 Isolate a permission or path-type error in `init`'s own writes
      (`containedWrite`, `EEXIST` from `mkdir`, the manifest write) as a failed
      file with a receipt and a `--json` document; verify with the "permission
      or path-type error in init's own writes" rows of the same test and
      `test/unit/errno-isolation.test.ts`
- [x] 2.6 Follow the binary for a refused Copilot cloud file: a failed GitHub
      Copilot setup for `init` (`cloudFailureBlocks`), a warning for `update`;
      verify with the "refused Copilot cloud file" rows of the same test (a
      differential row against the pinned binary)
- [x] 2.7 Keep the `.codex/skills` migration back when codex failed or a failure
      owns no tool (`setupBlocked`); verify with the "locked codex" row of the
      same test
- [x] 2.8 Make `update --dry-run` and `--check` foresee a refused write
      (`probeWrites`): failures listed, no removal, a `cospec_cleanup_skipped`
      note, exit 1; verify with the "plan foresees" rows of the same test
- [x] 2.9 Probe the manifest (`probeWrite`) before cleanup is decided, in a run
      and in a probing plan, count its failure as blocking, report a late
      manifest failure in `writeFailed` for `init`'s removals, and drop the
      manifest's staging suffix from the message; verify with the "manifest that
      cannot be written" rows of
      `test/integration/harness-cleanup-decided-first.test.ts` and
      `test/unit/errno-isolation.test.ts`
- [x] 2.10 Compute the failed tools, `setupBlocked` and the `.agents/skills`
      test from the write failures recorded up to the decision
      (`writeFailures`), and print `Cleanup skipped` only when a write failed;
      verify with the "refused removal blocks nothing" row of the same test
- [x] 2.11 Record the planned outcome of a Copilot cloud file a plan cannot
      write (now through the shared `attemptPlanned` of 2.15), so
      `update --check` exits 1 on it; verify with the "update --check fails on a
      Copilot cloud file" rows of the same test
- [x] 2.12 Isolate the reads of `.claude/settings.json` and `mise.toml`, the
      root config files' read and block strip, the opsx and home removals, the
      `.codex/skills` migration's removals and each legacy move
      (`failureRecorder`, `OnFailure`), with the plan probing the removals and
      moves; verify with `test/integration/harness-failure-isolation.test.ts`
      and the propagation row of `test/unit/init/write-failure.test.ts`
- [x] 2.13 Skip a refused `openspec/config.yaml` as the binary's `createConfig`
      does (receipt `Config:  skipped`, `--json` `config.skipped`, no failure,
      no block) unless `--language` needs it; verify with the differential rows
      of `test/integration/harness-failure-isolation.test.ts`
- [x] 2.14 Keep the legacy-roots requirement's "for a selected harness", state
      the case the binary moves for every harness as its own requirement, verify
      it with a differential row in
      `test/integration/legacy-tool-roots.test.ts`, and add the table of every
      removal and its guard to the design
- [x] 2.15 Route every write and removal of `generate()` through one planning
      path (`attemptPlanned`), and the plan branches of `migrateLegacySkills`
      and `moveOne` likewise, so a plan whose attempt is refused or fails the
      probe still names what the run would do, for every class (an opted-out
      Copilot cloud file's removal included); verify with
      `test/integration/harness-plan-outcome-matrix.test.ts` and the planned-
      outcome row of `test/unit/init/write-failure.test.ts`
- [x] 2.16 Leave a manifest whose bytes are already current unwritten, unchecked
      and unprobed, and give the rows that need a rewrite a manifest an older
      cospec wrote; verify with the up-to-date rows of
      `test/integration/harness-cleanup-decided-first.test.ts`,
      `test/integration/harness-plan-outcome-matrix.test.ts` and
      `test/unit/init/write-failure.test.ts`
- [x] 2.17 Probe the file at a write's path (a directory, an immutable file) and
      at a removal's, list a refused Copilot cloud removal guard after the
      cleanup decision, write the manifest before the `.codex/skills` migration
      and count its late failure in `setupBlocked` (`Cleanup stopped`), and
      remove the manifest's staging file when its rename fails; verify with
      `test/unit/harness/scan-walk.test.ts`,
      `test/unit/init/write-failure.test.ts` and the manifest and removal-guard
      rows of `test/integration/harness-plan-outcome-matrix.test.ts`
- [x] 2.18 Refuse and list a `.codex/skills` copy that resolves outside the
      project instead of skipping it with a note; verify with the linked
      `.codex/skills` row of
      `test/integration/harness-plan-outcome-matrix.test.ts`
- [x] 2.19 Add the table of every class, operation, mode and outcome to the
      design, and correct the design, spec, docs and `shared.md` wording that
      said only a race escapes the probe
- [x] 2.20 Count a manifest a plan cannot write only when a removal, the
      `.codex/skills` migration or a legacy move would follow it
      (`manifestHoldsBack`, `countManifestFailure`), so a manifest-only
      difference keeps `main`'s `--check` and `--dry-run` verdict while the real
      run still lists the manifest; put the manifest's decision table in the
      design and verify with `test/integration/harness-manifest-cells.test.ts`
      and the manifest rows of
      `test/integration/harness-cleanup-decided-first.test.ts`
- [x] 2.21 Drop the claim that a full disk is listed under `Failed:` with
      `Cleanup stopped` (it ends the run with the bare error, as on `main`) from
      the docs, the spec, the design and the class table, and correct the class
      table's binary cell for commands, its home-scoped skills row, and add the
      manifest-only and kept-edited cells

## 3. Kept edited commands under delivery skills

- [x] 3.1 Report a kept edited command file without a sidecar claim in
      `commands/update.ts` and `commands/init.ts` and verify with
      `test/integration/delivery-skills-kept-command.test.ts`
- [x] 3.2 Exclude the kept file from `DRIFT_OUTCOMES` and from doctor's `drift`
      finding and verify with the same test (`update --check` exits 0, no
      `drift` finding; `doctor` reports INFO `kept-edited`)

## 4. CRLF and BOM equivalence

- [x] 4.1 Normalize BOM and CRLF in the stamped-hash and manifest-hash
      comparisons and verify with `test/unit/managed-files-equivalence.test.ts`
      (unedited CRLF/BOM unedited, real edit still preserved)
- [x] 4.2 Verify through the real CLI with
      `test/integration/crlf-checkout.test.ts` (`update --check` and `doctor`
      find nothing, `update` writes no sidecar)
- [x] 4.3 Read and compare the manifest through `normalizeEquivalent`, so a CRLF
      or BOM checkout of it is current and not rewritten; verify with
      `test/unit/managed-files-equivalence.test.ts` and the `crlf` and `bom`
      rows of `test/integration/harness-manifest-cells.test.ts`

## 5. Pre-opsx openspec/AGENTS.md

- [x] 5.1 Detect `openspec/AGENTS.md` by the opening of the released
      `agentsTemplate` (BOM and CRLF normalised) through the binary's
      component-by-component link test (`reachesWithoutLink`), list it in
      `opsx.found` and doctor, remove it under `--remove-opsx`, and verify with
      `test/integration/opsx-agents-md-leftover.test.ts` including the
      differential rows against the pinned binary, on verbatim captures of the
      0.16.0 and 0.23.0 templates

## 6. Docs

- [x] 6.1 Update `docs/harness-integration.md`,
      `apps/docs/guide/harness-setup.md`, `apps/docs/reference/commands.md`,
      `apps/docs/reference/configuration.md` and `.agents/shared.md` (then
      `mise run agents:sync`), each fact on the page that owns it, and verify
      with `mise run agents:check` and `mise run docs:build`. The archive commit
      follows this one
