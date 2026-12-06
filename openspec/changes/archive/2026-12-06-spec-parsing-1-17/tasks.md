# Tasks

## 1. Differential rows first

- [x] 1.1 Add the failing contract rows against the pinned 1.17.0 binary: in
      `apps/cli/test/contract/validation-parity.test.ts`, rows for
      `## DEPRECATED Requirements` (delegated and never-delegated), closed
      `## ADDED Requirements ##` and `## Purpose ##`/`## Requirements ##`, an
      unspaced duplicate `###Requirement:`, a closed delta header in a living
      spec, ` ```npm test``` ` above a later requirement, and
      `## constructor`/`## toString`/`## __proto__`; in
      `apps/cli/test/contract/cli-surface.test.ts`, the config-refusal rows
      beside 7.5 (text, `--json`, parse, EISDIR, `config.yml`, `--store`); in
      `apps/cli/test/contract/archive-parity.test.ts` and
      `apps/cli/test/contract/archive-no-validate.test.ts`, the
      unrecognized-section refusal and the broken-config archive; verify each
      new row fails on the current tree for the reason the proposal names

## 2. Fences

- [x] 2.1 Port `getFenceMarker` into `buildCodeFenceMask` in
      `apps/cli/src/core/deltas.ts`: the opener is unanchored at the end, and a
      backtick opener whose info string holds a backtick opens no fence; verify
      with upstream's vectors added to
      `apps/cli/test/unit/parsers/deltas.test.ts` and its pinned-dist
      `parseDeltaSpec` oracle test
- [x] 2.2 Keep the delta and living-spec readers (`apps/cli/src/core/deltas.ts`,
      `apps/cli/src/core/rebuilt-spec.ts`) on `buildCodeFenceMask` alone, with
      no toggle of their own; verify with
      `apps/cli/test/unit/parsers/fence-helper.test.ts`
- [x] 2.3 Run the self-hosting equivalence probe (verification 4.6) from a
      scratch script outside the repository over every `proposal.md` (with its
      `design.md`), `tasks.md`, `verification.md` and `blocking-changes.md`
      under `openspec/changes/`; verify every parse and rule outcome equals
      main's, and 0 headings end in a closing run
- [x] 2.4 Restore main's fence handling in `parseTasks`
      (`apps/cli/src/core/tasks.ts`), `parseVerification`
      (`apps/cli/src/core/verification.ts`), `parseProposal` and `parseSurfaces`
      (`apps/cli/src/core/proposal.ts`) line for line, keeping only the
      closing-run strip on their `##` headings, and remove
      `buildCodeFenceMask`'s `failClosed` mode and `backtickToggleMask` (design
      decision 12); verify with the main-equality rows of
      `apps/cli/test/unit/parsers/tasks.test.ts`, `verification.test.ts` and
      `proposal.test.ts`, the stray and unbalanced fence rows and the C3/C4 rows
      of `apps/cli/test/contract/archive-parity.test.ts`, and the C1/C2 rows of
      `apps/cli/test/integration/apply-surfaces.test.ts` (verification 5.1 to
      5.4)
- [x] 2.5 Have `parseSurfaces` read every section titled Surfaces once any such
      heading carries a closing run, and the last one otherwise, as main does;
      verify with the repeated-heading rows of
      `apps/cli/test/unit/parsers/proposal.test.ts` and
      `apps/cli/test/integration/apply-surfaces.test.ts` (verification 5.3)
- [x] 2.6 Add the own-artifact differential: the generator and observer
      `apps/cli/test/unit/parsers/own-artifact-docs.ts`, rows observed once on
      main's source (`own-artifact-fences.main.json`, seeds 101 to 103) and
      `apps/cli/test/unit/parsers/own-artifact-fences.test.ts`; run the full
      differential against main from a scratch script (3 seeds × 20,000
      documents per family, with and without closing-run headings, mode 2 with
      sections that repeat a title in closed and unclosed forms); verify with
      verification 5.5, 5.6 and 9.4

## 3. Section headings and the structure check

- [x] 3.1 Add `stripClosingSequence` to `apps/cli/src/core/deltas.ts` and apply
      it to `readDelta`'s section lookup and `currentSection`,
      `readLivingView`'s title checks and `findUnappliedContent`'s titles;
      verify with closed-heading cases in
      `apps/cli/test/unit/parsers/deltas.test.ts` (oracle test included) and the
      closed-heading rows in `validation-parity.test.ts`
- [x] 3.2 Let `MAIN_REQUIREMENTS_HEADER_RE` and `MAIN_DELTA_HEADER_RE` in
      `core/deltas.ts`, and `REQUIREMENTS_SECTION_RE`, `deltaPurpose` and
      `parseSections` in `apps/cli/src/core/rebuilt-spec.ts`, accept a closing
      run (leave `contentTheMergeCannotName` as upstream left it); verify with
      `apps/cli/test/unit/parsers/rebuilt-spec.test.ts` (a new capability's
      `## Purpose ##` carried over byte for byte) and the closed living-spec row
- [x] 3.3 Change `MAIN_REQUIREMENT_RE` to `\s*` after `###` and correct its
      comment; verify with an unspaced-duplicate case in
      `apps/cli/test/unit/rules/archive.test.ts` and the unspaced row in
      `validation-parity.test.ts`
- [x] 3.4 Make `SECTION_TITLES` an own-name lookup (a `Map`) at both read sites
      in `core/deltas.ts`; verify with the `## constructor`/`## toString`/
      `## __proto__` rows in `validation-parity.test.ts`
- [x] 3.5 Strip a closing run through `stripClosingSequence` in cospec's own
      artifact grammars: `parseProposal`'s `##` titles
      (`apps/cli/src/core/proposal.ts`), the `GROUP_RE` titles of `parseTasks`
      and `parseVerification` (before the `[critical]` marker is read) and the
      gated headings and near-miss titles of `parseBlockers`
      (`apps/cli/src/core/blockers.ts`); verify with the closing-run rows of
      `apps/cli/test/unit/parsers/{proposal,tasks,verification,blockers}.test.ts`
      and rows 40.6 to 40.8 of `validation-parity.test.ts` (verification 7.1 to
      7.4)
- [x] 3.6 Read the living scenario baseline (`requirementScenarioNames`,
      `requirementScenarioCounts`, the block) only from the first
      `## Requirements` window in `readLivingView`; verify with the baseline
      rows of `apps/cli/test/unit/parsers/deltas.test.ts` and rows 40.5 and
      40.5n of `validation-parity.test.ts`

- [x] 3.7 Keep a closed heading from letting a rule pass that main raises:
      `parseProposal` also keeps the last unclosed section of each title,
      `sectionReadings` (`apps/cli/src/core/proposal.ts`) returns main's section
      and the last one when they differ, and `proposal/why-substantive`,
      `proposal/benchmarks` and `proposal/revert-citation`
      (`apps/cli/src/core/rules/proposal.ts`) are raised if any reading fails;
      enumerate every rule that reads a named section (design decision 13);
      verify with `apps/cli/test/unit/rules/closed-duplicate-sections.test.ts`,
      the R1 and P1 rows of `apps/cli/test/contract/archive-parity.test.ts` and
      the repeat-title fuzzer of verification 9.4

## 4. The unrecognized-section ERROR and the level-aware dedupe

- [x] 4.1 Add `isUnrecognizedDeltaSection` in `core/deltas.ts` and emit
      `deltas/orphaned-requirement` at ERROR for it in
      `apps/cli/src/core/rules/deltas.ts`, WARNING otherwise; verify with
      `apps/cli/test/unit/rules/deltas.test.ts` and the comment-rule branch of
      `apps/cli/test/unit/rules/views.test.ts` on the ERROR shape
- [x] 4.2 Return `undefined` from `rebuildSpec` when an orphan sits under an
      unrecognized section; verify with
      `apps/cli/test/unit/parsers/rebuilt-spec.test.ts` and the one-finding
      assertion of the `## DEPRECATED Requirements` row
- [x] 4.3 Make `mergeDelegated` in `apps/cli/src/commands/validate.ts` suppress
      a delegated issue only when its native twin's level is at least as high;
      verify with `apps/cli/test/unit/rules/delegated-dedupe.test.ts` and the
      section 19 sweep of `validation-parity.test.ts`
- [x] 4.4 Prove the refusal end to end: the archive, `--no-validate`, apply and
      sync-specs rows for the unrecognized section pass in
      `archive-parity.test.ts` (the apply rows are its describe "apply gates on
      what the binary refuses, and not on its validate-only refusal"),
      `archive-no-validate.test.ts` and
      `apps/cli/test/contract/sync-specs.test.ts`; verify the change stays in
      place and the main specs are byte-identical after each refusal
- [x] 4.5 Grade `archive/scenario-preservation` as the binary does at validate
      time: restore `ArchiveRuleOptions.strict` in
      `apps/cli/src/core/rules/archive.ts` and emit an ERROR for a dropped name
      (strict or not) and a WARNING, an ERROR under `--strict`, for a
      count-arm-only drop; keep `refusesBeforeMerge` in
      `apps/cli/src/commands/validate.ts` (used by `archive` and `sync-specs`)
      ignoring the rule at either level, so the hard gate refuses every drop
      with the failure codes it had; word the count-only refusal in
      `diagnostics.scenarioDropped` (`apps/cli/src/core/archive-output.ts`)
      instead of the binary's sentence over an empty list; verify with
      `apps/cli/test/unit/rules/archive.test.ts`,
      `apps/cli/test/unit/core/archive-output.test.ts` and rows 40.1 to 40.4 of
      `validation-parity.test.ts` (verification 6.1 to 6.5)
- [x] 4.6 Relay the wrapped archive's spec-merge refusal under `--no-validate`
      by the binary's `archive_spec_update_failed` code and fix
      (`isSpecUpdateRefusal`, `diagnostics.specUpdateFailed`, used by
      `apps/cli/src/commands/archive.ts`); verify with row 9.3 of
      `apps/cli/test/contract/archive-no-validate.test.ts` and
      `apps/cli/test/unit/core/archive-output.test.ts`

## 5. The project-config refusal

- [x] 5.1 After `resolveRootOrDocument` in `validate()`, refuse an unreadable or
      unparseable `openspec/config.yaml` (else `config.yml`) with upstream's
      text or `{status: [...]}` document, codes `unreadable_config` and
      `unparseable_config`, exit 1, before `--archived` and item resolution;
      verify with the config-refusal rows in `cli-surface.test.ts`, the
      `--store` row included
- [x] 5.2 Drop a delegated refusal carrying only those two codes in
      `delegatedIssues`, so `apply`, `sync-specs` and `archive` carry on; verify
      with the broken-config archive row in `archive-parity.test.ts`
- [x] 5.3 Update `apps/cli/test/integration/verification-layers.test.ts` for
      validate's refusal (no item report) while `apply`, `archive`, `status` and
      `list` keep `verification/config-unreadable`; verify the file passes
- [x] 5.4 Run the temp-project probe of verification 3.5 (cospec from source
      beside the pinned binary, HOME and XDG dirs in a temp dir); verify both
      print the same `unparseable_config` document and exit 1
- [x] 5.5 Fail `verification/config-unreadable` in
      `apps/cli/src/core/rules/verification.ts` only for a ledger with a row
      outside the core layers (`isCoreLayer`, `core/verification.ts`), so
      `apply`, `archive` and `sync-specs` do not refuse a change the binary's
      archive accepts for a ledger that needs no config; verify with the
      core-layer rows of `apps/cli/test/contract/archive-parity.test.ts` and
      `apps/cli/test/unit/rules/verification.test.ts` (verification 3.6)

## 6. Docs

- [x] 6.1 Update `docs/validation.md` (parser tolerances: fence info string for
      spec documents, the unchanged fence toggle of cospec's own artifacts,
      closing runs on section headings and the Surfaces union, `###Requirement:`
      in the structure check; the orphan paragraph's W/E levels; the
      duplicate-diagnostics section's level rule; the composition section's
      config refusal) and verify it states each fact against this change's specs
- [x] 6.2 Update `apps/docs/reference/validation-rules.md` (the command
      section's `unreadable_config`/`unparseable_config` refusal, said once for
      validate and for the three gates that carry on, ledgers excepted; the
      `deltas/orphaned-requirement` row and sample-message row as W/E; the
      `archive/target-invalid` row's unspaced header and closed headings; the
      fence statement for `tasks.md`, `verification.md` and the proposal's
      `## Surfaces` (main's toggle, closing runs and the Surfaces union); the
      `archive/scenario-preservation` row's two grades; the level condition of
      the twin dedupe, stated once), the validate and archive rows of
      `apps/docs/reference/commands.md`, the config paragraph of
      `apps/docs/concepts/verification.md`, the dedupe sentence of
      `apps/docs/concepts/how-it-relates-to-openspec.md`, plus
      `apps/docs/reference/configuration.md` and `docs/apply-archive.md`; verify
      with `mise run docs:build` and a read of each page against the specs; the
      closing-run paragraph names `design.md` and the closed-repeat rule
      (verification 8.1)
- [x] 6.3 Update `.agents/shared.md` with the rules a later change must follow
      (the two fence rules and the guard and differential tests that hold them,
      the closing-run helper at every `##` site, own-name section lookup, the
      level-aware dedupe and the scenario-preservation grades with
      `refusesBeforeMerge`, the first-window baseline), then run
      `mise run agents:sync`; verify with `mise run agents:check`
