# Tasks

## 1. Change artifacts

- [x] 1.1 Author the proposal, blocking-changes, spec deltas, design,
      verification ledger and tasks from the binding design reconciled with the
      tree after `harness-write-safety`; verify with
      `mise run cospec -- validate edit-aware-leftover-cleanup --strict` (0
      errors, 0 warnings) and
      `mise run cospec -- apply     edit-aware-leftover-cleanup` (exit 0)

## 2. Corpus

- [x] 2.1 Commit upstream's six `test/fixtures/released-output/*` files from
      `Fission-AI/OpenSpec` at v1.17.0 byte for byte under
      `apps/cli/test/fixtures/released-output/`, with a `SOURCE.md` (source,
      tag, MIT); verify each file's sha256 against the tag
- [x] 2.2 Add `apps/cli/test/contract/support/released-corpus-capture.ts` (npm
      install of 0.23.0 `--ignore-scripts` into a cache outside the repo,
      `init --tools all` under a private HOME, written only under
      `COSPEC_FIXTURE_WRITE=1`) and commit its `released-corpus/v0.23.0.json`;
      name both by literal in `copyFixture`/`FS_READERS`; verify with
      `bun test test/unit/support-test-scope.test.ts`

## 3. Failing differential tests, written first

- [x] 3.1 Write `test/contract/released-output-differential.test.ts` (S6) over
      the corpus and the mutation matrix; verify it fails on `HEAD` only for the
      missing port module
- [x] 3.2 Write `test/contract/released-fingerprints-drift.test.ts` (T5); verify
      it fails on `HEAD` only for the missing table module
- [x] 3.3 Write `test/contract/leftover-cleanup-differential.test.ts` (S19,
      tiers 1–2 and the env-gated tier 3, the S22 exception row); verify it
      fails on `HEAD` for edited files deleted, `.windsurf/commands/opsx` not
      covered and provenance-blind files not found

## 4. The vendored table

- [x] 4.1 Add `scripts/mise-tasks/vendor/released-fingerprints.ts`, call it in
      both modes from `scripts/mise-tasks/vendor/openspec`, generate
      `apps/cli/src/harness/released-fingerprints.ts` and the empty
      `released-fingerprints-pinned.ts`; verify `mise run vendor:openspec:check`
      exits 0 and `test/contract/released-fingerprints-drift.test.ts` passes
- [x] 4.2 Add the notices sentence to `third-party-notices.ts` and regenerate
      `apps/cli/THIRD-PARTY-LICENSES.md`; verify
      `mise run vendor:openspec:check`
- [x] 4.3 Add `test/unit/harness/released-fingerprints-shape.test.ts` (S9),
      `test/unit/harness/released-fingerprints-pin.test.ts` (T5) and the two
      explicit assertions in `test/unit/commands/complete-lazy.test.ts` (S20);
      verify each file passes

## 5. The fingerprint port

- [x] 5.1 Add `apps/cli/src/harness/released-output.ts` (F1), move
      `normalizeGeneratedSkill` (as `normalizeGeneratedContent`, over
      `normalizeEquivalent`) and `legacySkillEquivalent` out of
      `harness/legacy-skills.ts`, export `findMarkerIndex` and
      `isMarkerOnOwnLine` from `harness/legacy-config-blocks.ts`; verify
      `test/contract/released-output-differential.test.ts` passes and
      `test/unit/harness/legacy-skills.test.ts` stays green
- [x] 5.2 Add the seeded property test (S7) in
      `test/unit/harness/released-output.test.ts`; verify it passes

## 6. Coverage of the pinned release

- [x] 6.1 Add `test/contract/released-output-coverage.test.ts` (T6) with its
      `COSPEC_FIXTURE_WRITE=1` writer of `released-fingerprints-pinned.ts`;
      re-take (expect empty at 1.17.0); verify the test passes in normal mode

## 7. Existing tests move to real release bytes

- [x] 7.1 Rebuild `test/fixtures/vanilla-openspec/` from the pinned binary's
      real output; verify every test that copies it stays green on current code
- [x] 7.2 Migrate, one file at a time, `doctor-rows`, `legacy-command-sweep`,
      `opsx-target-marker`, `vanilla-legacy`, `legacy-tool-roots` (unit and
      integration), `legacy-config-blocks`, `init`, `profiles-*` and the Codex
      prompt tests: real release bytes where a test means "leftover", an edit
      where it means "edited", no assertion weakened; verify each file stays
      green on current code

## 8. The deleter

- [x] 8.1 Add `apps/cli/src/harness/leftover-remove.ts` (`removeLeftover`,
      `stripReleasedBlock`, `dropLegacyCopy`, `pruneLeftoverDirs`, seams) with
      the step order and outcomes of design R1–R4; verify with
      `test/unit/harness/leftover-remove.test.ts` (S1, S3, S4, S5, S16)
- [x] 8.2 Add `test/unit/harness/leftover-delete-sites.test.ts` (S2) with its
      allowlist; verify it passes and fails on a stray `rmSync`

## 9. The classifier

- [x] 9.1 Add `apps/cli/src/harness/leftover-classify.ts` (`judge`,
      `classifyLeftovers`: C1, C3, row 4 roots and candidates, the marker rule
      with `skills-kept`, the pre-opsx marker rule, home rules); the scan reads
      bytes; verify with per-class unit tests in
      `test/unit/harness/leftover-classify.test.ts` (S18, S21, S22)
- [x] 9.2 Verify S10 in `test/unit/harness/released-fingerprints-shape.test.ts`
      and S17 in `test/unit/harness/legacy-tool-roots.test.ts`

## 10. Every deletion goes through the deleter

- [x] 10.1 Route init's file, home, block and marker deletions, `moveOne`'s
      real-run equal-drop and the `openspec/AGENTS.md` removal through the
      deleter; delete `removeOpsxFiles`, `removeHomeSkillFile`,
      `stripLegacyConfigBlocks` and `moveOne`'s `rmSync(source)`; correct
      `isOpsxLeftover`'s comment on the pre-opsx markers; verify
      `test/unit/harness/leftover-delete-sites.test.ts` passes and
      `cospec update --check`/`--dry-run` output of
      `test/integration/legacy-tool-roots.test.ts` is unchanged

## 11. init wiring

- [x] 11.1 Wire the receipt (design contract), `--json` `opsx.removable` /
      `kept` / `deleted`, the legacy-move line count, the `cleanupBlocked`
      pass-through and the errno and refusal mapping; verify with
      `test/integration/opsx-edit-aware.test.ts` (S1, every-leftover-edited,
      JSON additivity), `test/integration/leftover-no-consent.test.ts` (S11),
      `test/integration/harness-failed-setup-cleanup.test.ts` (S12),
      `test/integration/legacy-tool-roots.test.ts` (the R2 rows) and
      `test/contract/leftover-cleanup-differential.test.ts` (S19)

## 12. doctor split

- [x] 12.1 Split `checkOpsx` into `opsx-leftover` and `opsx-leftover-kept`, move
      the inline-block finding, name the harness in the home remedy, and
      re-record the goldens; verify with `test/contract/leftover-sweep.test.ts`
      (S14) and `test/integration/opsx-doctor-remedy.test.ts` (S15)

## 13. Docs and shared guidance

- [x] 13.1 Update `apps/docs/guide/harness-setup.md`,
      `apps/docs/reference/commands.md`,
      `apps/docs/concepts/how-it-relates-to-openspec.md`,
      `docs/harness-integration.md`, `docs/architecture.md` and
      `docs/release.md` on the page that owns each fact, removing the three
      interactive-prompt claims and recording the pre-opsx marker difference;
      verify with `mise run docs:build` and ledger rows 9.1–9.4
- [x] 13.2 Update `.agents/shared.md` (the one deleter; the pin-bump re-take)
      and run `mise run agents:sync`; verify `mise run agents:check` prints
      `All shared blocks are in sync.`

## 14. Manual verification

- [x] 14.1 Run the tier-3 differential and the receipt walk-through (ledger rows
      4.3 and 8.2) in a sandbox outside the repository before the review pass;
      verify by recording the counts and observed output in the ledger -> tier 3
      over eight releases (0.12.0, 0.23.0, 1.0.0, 1.2.0, 1.5.0, 1.8.0, 1.11.0,
      1.15.0) with HOME, XDG and the release cache under the scratchpad: 296
      pass, 0 fail, counts in row 4.3; the walk-through re-run on the pinned
      binary's `init --tools claude,cursor` output (all twelve workflows)
      printed `Found 47 leftover openspec (opsx) file(s)`, the `(likely edited)`
      and `(likely a copy)` groups and the edited `CLAUDE.md` block, then under
      `--remove-opsx` `Removed 47 leftover openspec (opsx)     file(s).` with 47
      files gone and the three kept files intact, and doctor three
      `opsx-leftover-kept` warnings, exit 0 each (row 8.2)

## 15. Independent review

- [x] 15.1 Review the classifier and the deleter at xhigh and the rest at opus /
      high against the plan, verify and fix each finding with a test that fails
      without the fix; verify every ledger row is `[x]` with evidence. The
      archive commit follows this one -> two independent confirmations reviewed
      them. The first (three lenses: safety, parity, scope and docs) ran 12 real
      releases from 0.12.0 to 1.16.1 against `HEAD` and the pinned binary and
      fuzzed the two keys (35 mutation runs, 41k inputs); it found no deletion
      of an edited or user file, and 1 blocker, 3 majors and 12 minors, each
      fixed with a test (rows 10.1–10.10). The second ran 370 paired cases
      against `HEAD` over seven releases and found no deletion beyond unedited
      release output or an empty folder, and 1 major (docs and spec overstated
      what the scan cannot read) and 3 minors, each fixed with a test (rows
      10.11–10.16, tasks 16.5–16.9); every ledger row is `[x]`

## 16. Review fixes

- [x] 16.1 Make what the leftover scan cannot read never worse than today's scan
      (the owner's floor ruling, design U): a read it made is a listed failure
      (`init` `Failed:`, doctor `unreadable-file`), one it ended the run on also
      stops the removals it never reached, a candidate it never read or listed
      by name only (a Codex prompt) is kept as `unreadable` with exit 0, and
      anything else it never read (cospec's own home skill folder, a folder
      under `.kimi`, the Codex prompts dir) is nothing; the walk and
      `hasHomeSkillEvidence` answer as on `HEAD`; verify with
      `test/integration/leftover-unreadable.test.ts`,
      `test/unit/harness/leftover-classify.test.ts`,
      `test/unit/harness/scan-walk.test.ts`,
      `test/unit/harness/home-root.test.ts` and
      `test/integration/harness-link-loops.test.ts` (ledger 10.1–10.4, 10.10)
- [x] 16.2 Strip two names of one root config file once (`stripReleasedBlocks`)
      and keep one with a hard link under another name (`hard-linked`, exit 0 as
      on `HEAD`; the strip still refuses one linked after the classification);
      verify with `test/unit/harness/leftover-remove.test.ts`,
      `test/unit/harness/leftover-classify.test.ts` and
      `test/integration/opsx-edit-aware.test.ts` (ledger 10.5, 10.6)
- [x] 16.3 Follow cospec's own legacy-root moves in the differential's D4 and
      report rows, D1 untouched; verify with
      `test/contract/leftover-cleanup-differential.test.ts` at tiers 1–2 and for
      1.5.0 (ledger 10.7)
- [x] 16.4 Correct the docs, the spec, the design, the proposal's Impact, the
      `--remove-opsx` help text and `.agents/shared.md` (then
      `mise run agents:sync`); verify with ledger 9.1–9.4, 9.7, 10.8 and 10.9
- [x] 16.5 Name the reads before the leftover scan (harness detection's
      `hasHomeSkillEvidence`, the legacy-root move's compare, doctor's
      harness-markdown walk on Linux), which still end the run on a bare errno
      as before, in the docs, the spec and design U, and pin them at the earlier
      output; verify with `test/integration/leftover-unreadable.test.ts` (ledger
      10.11)
- [x] 16.6 Prune a legacy tool root only after a copy its move kept is deleted
      under it, as before this change, since the pinned binary leaves an emptied
      `.windsurf/`; verify with `test/unit/harness/leftover-remove.test.ts` and
      `test/integration/legacy-tool-roots.test.ts` (ledger 10.12)
- [x] 16.7 Report a legacy copy beside a link to the same bytes as
      `preserved-linked` with its own line, plan and run alike, and keep a
      legacy copy a link on its new path leads to as `link-target`; verify with
      `test/unit/harness/legacy-tool-roots.test.ts`,
      `test/unit/harness/leftover-classify.test.ts`,
      `test/unit/harness/leftover-remove.test.ts` and
      `test/integration/legacy-tool-roots.test.ts` (ledger 10.13)
- [x] 16.8 Name doctor's path order in the design and pin it; verify with
      `test/integration/opsx-doctor-remedy.test.ts` (ledger 10.14)
- [x] 16.9 Exempt from D1 only an edited file the binary moved and regenerated
      over (`movedThenRegenerated`, four conditions, one negative control each),
      name the difference in the docs and the design, and run tier 3; verify
      with `test/contract/leftover-cleanup-differential.test.ts` (ledger 4.3,
      10.15) and run the platform-branching files on Linux (ledger 10.16)
- [x] 16.10 Keep a legacy copy that a link anywhere on its new path leads back
      to (the file, a folder above it, or the new tool root) under both of its
      names, keep it as `unreadable` when a loop or an unsearchable folder on
      that path hides where it leads, re-check it in the deleter under either
      name, and never prune a folder a kept link resolves to; verify with
      `test/unit/harness/leftover-classify.test.ts`,
      `test/unit/harness/leftover-remove.test.ts` and
      `test/integration/legacy-tool-roots.test.ts` (ledger 10.19)
- [x] 16.11 Make `init`'s second before-generation move call handle only the
      roots needing consent, so a kept copy has one receipt line and one
      `migration` entry; verify with
      `test/unit/harness/legacy-tool-roots.test.ts` and
      `test/integration/legacy-tool-roots.test.ts` (ledger 10.20)
- [x] 16.12 Make `leftover-delete-sites.test.ts` also fail on Bun's runtime
      writes and deletes and on any `child_process` import in the scoped files,
      and prove it with the two strays it let through; verify with
      `test/unit/harness/leftover-delete-sites.test.ts` (ledger 10.21)
- [x] 16.13 List the deliberate differences in the legacy folders together,
      once, on `apps/docs/guide/harness-setup.md`, and keep the design's named
      differences the same; update the spec deltas, design C3, C5, R1, R2, R4,
      `docs/harness-integration.md` and `.agents/shared.md` (ledger 10.22,
      10.23)
