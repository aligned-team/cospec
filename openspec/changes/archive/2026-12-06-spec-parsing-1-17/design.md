# Design

## Context

OpenSpec 1.16.0 and 1.16.1 changed six parser and validate facts. The 1.17.0 pin
now relays them wherever cospec delegates, but cospec's own readers still read
them the 1.15.0 way. Most gaps are one-line ports. Three have root causes that
are not obvious from the symptom:

- **The twin dedupe swallows a stricter delegated finding (finding a).**
  `mergeDelegated` (`commands/validate.ts`) drops a delegated issue whenever a
  `DUPLICATE_CLASSES` entry matches it and the paired native rule fired on the
  same key. It never compares levels. The binary raised its orphan message from
  WARNING to ERROR for an unrecognized `## … Requirements` section, and cospec's
  `deltas/orphaned-requirement` WARNING still fires on the same key. So the
  binary's ERROR is suppressed, and `cospec validate` exits 0 where
  `openspec validate` exits 1. The living requirement already says suppression
  must never move a verdict, and here it does.
- **A relayed config refusal becomes a gate refusal (finding b).** From 1.16.0
  the binary's `validate` command refuses the whole run on an unreadable or
  unparseable config, before it reads any item. cospec's `validateChange`
  delegates `openspec validate <id> --type change --strict --json` and maps any
  failure document to one `openspec/validate` ERROR per item
  (`delegatedIssues`). `apply`, `sync-specs` and `archive` all go through
  `validateChange`, so the binary's validate-only refusal becomes a refusal in
  commands whose binary counterparts warn and carry on. The binary's archive
  runs its `Validator` directly, not the validate command, so it archives.
- **An inherited property reads as a delta operation (finding c).**
  `SECTION_TITLES` is a plain object literal. `SECTION_TITLES['constructor']`
  and `SECTION_TITLES['__proto__']` return `Object.prototype` members, which are
  not `undefined`, so `readDelta` treats such a section as a delta section and
  `readLivingView` sets `hasDeltaHeaders`. The binary uses a `Set`.

The other three are direct ports:

- `getFenceMarker`'s info-string rule (#2131).
- `spec-structure`'s `\s*` after `###` (#2133).
- `stripClosingSequence` and `REQUIREMENTS_SECTION_HEADER_REGEX` (#2205).

They touch more sites than the upstream diff suggests, because cospec spreads
one reader across `core/deltas.ts`, `core/rebuilt-spec.ts` and the rules.

## Goals / Non-Goals

**Goals:**

- `cospec validate`, `apply`, `sync-specs` and `archive` accept and refuse
  exactly what the pinned binary's validate and archive accept and refuse, for
  each of the six shapes, under a differential contract row.
- One fence helper for the spec documents the binary reads and one closing-run
  helper, with no per-parser copies. cospec's own artifacts parse as they did.
- `validate`'s config refusal is byte-identical to the binary's, in text and
  under `--json`, `--store` included.

**Non-Goals:**

- A new rule id. `deltas/orphaned-requirement` keeps its id and gains an ERROR
  level for one shape. The config codes are failure-document codes, not `Issue`
  rules.
- Changing `contentTheMergeCannotName`'s literal `Purpose` test. Upstream left
  `specs-apply`'s equivalent untouched, so a faithful port keeps `## Purpose ##`
  there as content the merge cannot name.

## Decisions

1. **Fence helper.** Port `getFenceMarker` into the existing
   `buildCodeFenceMask` in `core/deltas.ts`. The opener pattern captures the
   marker run and the rest of the line with no end anchor, so a `\r` before the
   newline still opens a fence. A backtick marker whose rest of line contains a
   backtick returns no fence. A fence that never closes masks to the end, as the
   binary's does. Every reader of a delta or living spec (`core/deltas.ts`,
   `core/rebuilt-spec.ts`) takes its mask from it and none keeps a toggle of its
   own. cospec's own artifacts do not use it (decision 12).

2. **Closing runs.** Add one exported `stripClosingSequence(title)` =
   `title.replace(/[ \t]+#+[ \t]*$/, '').trim()` in `core/deltas.ts`, and apply
   it at every native `##` title site:
   - `readDelta`'s section lookup and `currentSection`.
   - `readLivingView`'s `purpose`/`requirements`/delta-header checks.
   - `findUnappliedContent`'s titles.
   - `rebuilt-spec.ts`'s `parseSections`.
   - cospec's own artifact grammars, through the same helper: `parseProposal`'s
     `##` sections (which `proposal.md` and `design.md` share, so `design/*`
     reads a closed `## Operational surface ##`), the `GROUP_RE` titles of
     `parseTasks` and `parseVerification` (before `CRITICAL_RE`, so
     `## 1. G [critical] ##` stays critical), and `parseBlockers`' gated
     headings and near-miss titles. This is the only change to those parsers.

   A closed `## Surfaces ##` is the same title as `## Surfaces`, and
   `parseProposal` keeps one body per title, so stripping the run could drop the
   flags of the earlier section, and with them their soft nudges. So once any
   heading titled Surfaces carries a closing run, `parseSurfaces` reads every
   section titled Surfaces and returns the union of their flags; with no closed
   Surfaces heading it reads the last one, as before. Decision 13 states the
   same rule for every other title a rule reads.

   Fixed-title regexes gain `(?:[ \t]+#+)?`, as upstream's do:
   `MAIN_REQUIREMENTS_HEADER_RE`, `MAIN_DELTA_HEADER_RE`,
   `REQUIREMENTS_SECTION_RE` and `deltaPurpose`'s Purpose test. _Rejected:_
   stripping `\s#+$`. Upstream's rule is space-or-tab only, so `C#` and an
   NBSP-separated run keep their `#`.

3. **Unspaced requirement header.** `MAIN_REQUIREMENT_RE` becomes
   `/^###\s*Requirement:\s*(.+)\s*$/i`, and the comment that defends `\s+` is
   corrected.
4. **Unrecognized section is an ERROR.** Add `isUnrecognizedDeltaSection`
   (`/\brequirements?$/i` on the stripped title, and not one of the four delta
   titles) beside the orphan scan. `rules/deltas.ts` emits ERROR for it and
   WARNING otherwise, with the same id, message and hint. The rule stays in
   `BINARY_COMMENT_RULES`, because the header is matched on the comment-masked
   line and section boundaries are read verbatim. `views.test.ts` proves the
   comment rule on the ERROR shape too. `rebuildSpec` returns `undefined` when
   any orphan sits under an unrecognized section, beside the unpaired-rename
   check, because that is where the binary's `buildUpdatedSpec` throws. So no
   rebuilt-spec finding is computed for a merge that never happens.
5. **Level-aware dedupe.** `mergeDelegated` suppresses a delegated issue only
   when the matching native twin's level ranks at least as high (ERROR >
   WARNING > INFO). This is general, not orphan-specific. Any future upstream
   level raise surfaces as a relayed finding rather than vanishing. With
   decision 4 the native orphan is an ERROR, so the binary's identical ERROR is
   still reported once. _Rejected:_ special-casing the orphan entry in
   `DUPLICATE_CLASSES`. That fixes this instance but leaves the class of bug.
6. **Own-name lookup.** `SECTION_TITLES` becomes a `Map` (or every read uses
   `Object.hasOwn`). The other title tables already use `Set`. Any other
   plain-object lookup keyed by document text found in `core/deltas.ts`,
   `core/rebuilt-spec.ts` or the rules gets the same treatment.
7. **Config refusal in validate.** Right after `resolveRootOrDocument` in
   `validate()`, call `readConfigFile(projectConfigPath(root.base))`. That is
   the same `config.yaml`-else-`config.yml` resolution as upstream's
   `resolveConfigFilePath`, with read failures and YAML failures kept apart and
   the first line of the cause kept. On a failure, print upstream's two lines or
   its `{status: [...]}` document (through the existing `status`-envelope
   writer) and return 1. The message names the absolute file path, as the
   binary's does. `root.base` is the store's canonical local path under
   `--store` or a `store:` pointer, which is the `root.path` upstream passes, so
   the same file is read. This is checked by a `--store` differential row, not
   assumed, and the rows run from a macOS temp dir (`/var` links to
   `/private/var`), so they also check that the printed path is spelled as the
   binary spells it. The check sits before `--archived` and before item
   resolution, as upstream's does. The `no openspec/ directory` branch cannot
   trip it, because no config exists there.
8. **Config refusal elsewhere.** `delegatedIssues` drops a refusal whose
   diagnostics are exactly the binary's `unreadable_config` or
   `unparseable_config` code. Every other refusal (an `ambiguous_item`, an
   errno) is still the item's ERROR. `validate` itself never reaches
   `validateChange` with a broken config (decision 7), so only `apply`,
   `sync-specs` and `archive` take this path. Each already prints the binary's
   could-not-parse warning through `readValidateContext`. cospec's native rules
   still run, and the wrapped `openspec archive` still runs its own `Validator`.
   _Rejected:_ skipping delegation whenever cospec's own config read fails.
   Recognising the binary's own codes keys the decision on what the binary said,
   so a future binary that validates past a broken config is relayed in full.

   The refusal cospec's own `verification/config-unreadable` makes follows the
   same rule. It fires only for a ledger with a row outside the core layers
   (`isCoreLayer`), because only such a row cannot be judged without the config.
   A ledger of core-layer rows decides nothing from it, so `apply`, `archive`
   and `sync-specs` do not refuse a change the binary's archive accepts for a
   file that does not matter to it. _Rejected:_ failing every ledger under a
   broken config, which made every new feat, fix, perf or refactor change (each
   carries a ledger) unarchivable where the binary archives it.

9. **Validate-time `archive/scenario-preservation` grades as the binary does.**
   The level-aware dedupe stopped hiding the binary's scenario-loss ERROR behind
   cospec's non-strict WARNING, which reported one drop twice. The binary checks
   scenario NAMES only. So a dropped name is now an ERROR whatever `--strict`
   says, and `openspec validate` exits 1 on the same change. A count-arm-only
   drop (every living name kept, one header left with no body) is cospec's own:
   the binary's validate accepts it, `--strict` included, and its archive
   performs it. It keeps the grade it had, WARNING and ERROR under `--strict` (a
   deliberate, documented strictness over `openspec validate --strict`)
   (`ArchiveRuleOptions.strict` is back), because grading it ERROR would make
   plain `cospec validate` fail what `openspec validate` passes, with no parity
   reason. `archive` and `sync-specs` would refuse on the name ERROR in their
   revalidation, which the binary's archive never does (it runs its validator
   without the scenario-loss check and its merge refuses the drop), so their
   pre-merge verdict (`refusesBeforeMerge` in `commands/validate.ts`) ignores
   that one rule at either level and the hard gate right after refuses every
   such drop with the binary archive's failure code,
   `archive_spec_update_failed`. The binary has no sentence for the count-only
   drop (it merges it), so `diagnostics.scenarioDropped` words that refusal
   itself instead of relaying the binary's sentence over an empty name list.
   _Rejected:_ keeping the WARNING for names and exempting it from the dedupe,
   which keeps two findings for one defect; and ERROR for the count arm, which
   fails a plain validate the binary passes.
10. **The living scenario baseline is the first `## Requirements` window.**
    `readLivingView` records `requirementScenarioNames`,
    `requirementScenarioCounts` and the block only for requirements inside the
    first `## Requirements` section (the binary's `extractRequirementsSection`
    window). A requirement under another section keeps its name in
    `requirementNames` for the structure finding, and its block is recorded only
    when no block of that name was. Otherwise a later same-named copy overwrote
    the baseline and the rule raised a phantom drop beside
    `archive/target-invalid`.
11. **`--no-validate` relays the merge refusal by its code.** The wrapped
    archive runs in human mode; a spec-merge refusal prints its sentence and the
    closing `Aborted. No files were changed.` and nothing else (`--json` carries
    it as `archive_spec_update_failed` with a fix). `isSpecUpdateRefusal`
    recognizes that output (the `Aborted.` closer, and no
    `Validation errors in rebuilt spec` report, which is another code that
    `--no-validate` skips) and the failure document carries the binary's code,
    message and fix instead of `archive_error`.

12. **Own artifacts keep their fence toggle.** `parseTasks`,
    `parseVerification`, `parseProposal` (and through it `design.md`) and
    `parseSurfaces` read fences exactly as before this change: a line starting,
    after optional whitespace, with three backticks flips the fence state, a
    fence still open at the end hides the rest, and no other line is a fence.
    `parseBlockers` masks no fences, as before. The #2131 rule and the shared
    helper apply only to the documents the binary's validate and archive read.
    For a document with no closing-run `##` heading these parsers give main's
    parse and main's rule outcomes, byte for byte.

    Why: these files feed cospec's own gates (the tasks gate,
    `archive/verification-incomplete`, the ledger rules, the Surfaces nudges and
    the proposal and design section rules), and the binary parses none of them
    as a spec (its archive only counts the checkboxes of `tasks.md`, every one
    wherever it sits, which no fence rule matches), so there is no upstream
    fence reading to match. Three review rounds tried to bring them under the
    shared helper, and each design moved a gate the unsafe way: a CommonMark
    mask hid an unfinished task behind a stray opener that a later fence closed;
    clearing an unclosed fence and intersecting with the old toggle
    (`failClosed`) stopped hiding planned rows but let an example row that
    CommonMark and main both read as code satisfy `verification/structure` and
    `verification/critical-real-layer`, and let a fenced example heading end
    `## Surfaces` early and drop a flag (round three, C1–C4). Every reading
    other than the old one both adds and removes lines, and a gate reads lines
    in both roles (a planned row blocks, a verified row satisfies), so none is
    safe in both directions. The old toggle is the reading every existing change
    was written against.

    Proof: a differential fuzzer compared this tree with main on 60,000
    generated documents per family (`tasks.md`, `verification.md`, proposals
    with a design.md companion), in two modes. Without closing-run headings,
    every parsed fact and every rule outcome of the tasks, verification,
    proposal, design and surface-unmet rules, across all eleven types plain and
    strict, was identical. With closing-run headings, this tree never had fewer
    unchecked tasks, planned or malformed rows, critical groups, checked flags
    or tokens; the findings it lacked were each one main raised only because the
    document's sole sections of the title were closed (`proposal/sections`,
    `proposal/why-substantive`, `proposal/benchmarks`,
    `proposal/revert-citation`, `design/operational-surface`,
    `design/integration-contract`, `design/seam-ownership`, `blockers/sections`;
    decision 13 gives the definition and its check).
    `own-artifact-fences.test.ts` replays a fixed-seed subset against rows
    observed on main.

    _Rejected:_ (a) the shared helper with a fail-closed mode for the facts that
    add blockers and main's toggle for the facts that satisfy rules: two
    readings per document, each fact assigned a reading, and rules evaluated
    over a mix, which no reader of the docs could predict and which round three
    showed still leaks; (b) counting every checkbox line, as the binary's task
    counter does: it changes main's verdicts in both directions for the ledger
    and Surfaces, which are not the binary's facts. The known hole of the old
    toggle — a lone unclosed triple-backtick line hides every task after it,
    where the binary counts them — stays as it was, a round leftover for the
    project owner.

13. **A closed heading never lets a rule pass that main raises.** Main read
    `## Reverts ##` as a section titled `Reverts ##`, so a document with
    `## Reverts` and `## Reverts ##` had one section called Reverts (the
    unclosed one) and every rule that judges a section's content judged it.
    Stripping the run makes both headings the title `Reverts`, and
    `parseProposal` keeps the last section of a title, so the earlier section's
    content stopped being judged: `## Reverts` with no citation followed by
    `## Reverts ##` with one passed `proposal/revert-citation`, and so for
    `## Benchmarks` and `## Why`. The floor is main: nothing that main refuses
    may pass. So `parseProposal` also keeps `unclosed`, the last UNCLOSED
    section of each title (main's reading), and `sectionReadings(p, title)`
    returns main's section followed by the last section when they differ, and
    the one section otherwise (a closed heading that is its title's only section
    has no main reading and is read alone, as `## Why ##` is `## Why`). A rule
    that judges content is raised if ANY reading fails it. That is one mechanism
    for every title a rule reads, the way the Surfaces union fixed one title.
    The class, enumerated from every rule under `core/rules/` that reads a named
    `##` section:

    | Artifact              | Rule(s)                                                                                                                                                                             | Title read                                                  | Closed repeat of the title                                                                            |
    | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
    | `proposal.md`         | `proposal/sections`                                                                                                                                                                 | `Why`, `What Changes`, `Impact`, `Capabilities`, `Surfaces` | presence: a section found by either reading is found, so nothing is lost                              |
    | `proposal.md`         | `proposal/why-substantive`                                                                                                                                                          | `Why`                                                       | content: raised if either reading fails (`sectionReadings`)                                           |
    | `proposal.md`         | `proposal/benchmarks`                                                                                                                                                               | `Benchmarks`                                                | content: raised if either reading fails (`sectionReadings`)                                           |
    | `proposal.md`         | `proposal/revert-citation`                                                                                                                                                          | `Reverts`                                                   | content: raised if either reading fails (`sectionReadings`)                                           |
    | `proposal.md`         | `proposal/surfaces-vocab`; the flags `design/operational-surface`, `design/integration-contract`, `verification/*` (deploy, interactive, integration) and `meta/surface-unmet` read | `Surfaces`                                                  | list: every section titled Surfaces once one is closed, a superset of both readings (`parseSurfaces`) |
    | `design.md`           | `design/operational-surface`                                                                                                                                                        | `Operational surface`                                       | presence: found by either reading                                                                     |
    | `design.md`           | `design/integration-contract`                                                                                                                                                       | `Integration contract`                                      | presence: found by either reading                                                                     |
    | `design.md`           | `design/seam-ownership`                                                                                                                                                             | `Seam ownership`                                            | presence: found by either reading                                                                     |
    | `blocking-changes.md` | `blockers/sections`, `blockers/entry-grammar`, `blockers/none-conflict`, `blockers/dangling-ref`, `blockers/stale-unchecked`, `blockers/premature-checked`                          | `Blocked by`, `Soft-blocked by`                             | list: a repeated gated heading re-enters its section and accumulates entries, so a closed repeat adds |
    | `tasks.md`            | `tasks/group-numbering`, `tasks/id-mismatch`, `tasks/id-duplicate`                                                                                                                  | the numbered groups (`## N.`), by number, not by title      | list: each heading is a group of its own; no title key, nothing is replaced                           |
    | `verification.md`     | `verification/structure`, `verification/critical-real-layer`                                                                                                                        | the numbered groups (`## N.`), by number, not by title      | list: each heading is a group of its own; a closed `[critical]` heading now counts, which only adds   |

    The same fixtures are a unit row each in
    `test/unit/rules/closed-duplicate-sections.test.ts`, and the reviewer's R1
    (`## Reverts` then `## Reverts ##`) and P1 (`## Benchmarks` then
    `## Benchmarks ##`) are contract rows in `archive-parity.test.ts` that
    refuse as main does. The deliberate differences from main are stricter,
    never looser: a later closed repeat that fails `proposal/why-substantive`,
    `proposal/benchmarks` or `proposal/revert-citation` is raised where main
    read only the earlier unclosed section (for example `## Why` long then
    `## Why ##` short; `## Reverts` cited then `## Reverts ##` uncited).

    The fuzzer's mode 2 repeats titles in closed and unclosed forms, in every
    order, with content a rule accepts and refuses, and counts a lost ERROR or
    WARNING as justified only when main raised it because the document's sole
    sections of that title were closed: read from main's own parse of the
    document as written (it has no unclosed section of the rule's title), never
    from a rewritten document, so a repeat of a title main did read cannot be
    excused. _Rejected:_ reading every same-titled section and raising on any
    failure, which refuses `## Why`, `## Why ##` (short), `## Why` (long)
    although main and the last section both pass it; and a per-title patch,
    which leaves the next title read by content to repeat the gap.

## Risks / Trade-offs

- [A closing run on an own-artifact heading changes a cospec-only verdict] →
  Stripping it only makes a heading readable, so it can add a section, a
  critical marker, a blocker or Surfaces flags, and remove only the findings
  main raised because the document's sole sections of a title were closed
  (`proposal/sections` for a title present only as `## Why ##`, and the like). A
  closed heading that repeats a title main did read never removes a finding: the
  Surfaces union and `sectionReadings` (decision 13) judge main's section as
  well as the last one. The fuzzer and `own-artifact-fences.test.ts` check both
  directions against main.
- [cospec's own artifacts keep a fence reading the spec documents no longer use]
  → It is the reading every existing change was written against, the binary
  reads none of these files, and the docs state the two rules and the files each
  one covers (`apps/docs/reference/validation-rules.md`).
- [Level-aware dedupe could double-report where a native twin was deliberately
  laxer than the binary] → The parity sweep (`validation-parity.test.ts`
  section 19) runs over every fixture and fails on any doubled finding. A
  doubled pair is then either a level the native rule must match or a real
  disagreement to fix, never a silent suppression.
- [A false archive PASS for the unrecognized section] → The ERROR is native, so
  it does not depend on delegation. `rebuildSpec` refuses the merge. A
  `--no-validate` row proves the wrapped archive's refusal leaves the change in
  place.
- [Dropping the config refusal in `apply`/`sync-specs`/`archive` loses the
  binary's other findings for that change, which the binary's validate never
  produced anyway] → The native rules and the wrapped archive's own `Validator`
  still gate. Under a broken config, `cospec validate` refuses the whole run,
  which is where CI catches it, as upstream intends (#1892).

## Operational surface

- No new network call, process, binary, flag or command. The validate config
  check reads one file the root already holds, through the existing
  `readConfigFile`.
- Interactive output changes in four places. `cospec validate` prints the
  binary's two-line `Error:`/`Fix:` refusal (or its one `--json` document) under
  an unreadable or unparseable config. `deltas/orphaned-requirement` renders as
  an ERROR under an unrecognized `## … Requirements` section. A relayed binary
  ERROR that used to vanish behind a native WARNING now prints. False findings
  on closed `##` headings, inline triple backticks and `## constructor`-style
  titles no longer print.
- Exit codes keep their meaning: 1 for a refused validation or archive, the
  apply gate's existing codes, and 0 where the binary accepts.

## Integration contract

- **Oracle.** The pinned `@fission-ai/openspec` 1.17.0 binary. Every ported
  shape has a row in `test/contract/validation-parity.test.ts`,
  `archive-parity.test.ts`, `archive-no-validate.test.ts`, `cli-surface.test.ts`
  or `sync-specs.test.ts`. Each row runs the binary and cospec over the same
  fixture and compares verdicts, exit codes, and (for the config refusal) the
  exact stdout document and stderr lines. Upstream's own vectors are reused
  where they exist (`code-fence` tests, `closed-section-heading`,
  `closed-requirement-heading`, `unrecognized-delta-section`,
  `orphaned-requirements`).
- **Unit oracle.** `test/unit/parsers/deltas.test.ts`'s "every fixture answers
  as the pinned binary's parseDeltaSpec" test imports the pinned dist. It gains
  the fence and closed-heading fixtures, so the native reader is compared with
  the binary's own reader function by function.
- **Failure-document shape.**
  `{status: [{severity: "error", code, message, fix}]}`, codes
  `unreadable_config` and `unparseable_config`. No `items`, no `root`. Exit 1.
  This is an additive mirror. cospec adds no key and changes no existing cospec
  key, so the key oracle needs no `NAMED_COLLISIONS` entry.
- **Accepted range.** Before 1.16.0 the binary's validate warned and carried on.
  cospec's refusal is native and pin-independent, which matches the pinned
  binary and is stricter than older binaries in the `>=1.0.0 <2.0.0` range, the
  same posture cospec takes for its other native gates.
