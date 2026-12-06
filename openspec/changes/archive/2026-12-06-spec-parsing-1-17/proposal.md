# Proposal

## Why

OpenSpec 1.16.0 and 1.16.1 changed how the binary reads specs and deltas, and
cospec's own readers still read them the 1.15.0 way. Now that the pin is 1.17.0,
`cospec validate`, `apply`, `sync-specs` and `archive` can disagree with the
binary they wrap. In the safe direction cospec refuses what the binary accepts.
In the unsafe direction `cospec validate` exits 0 where `openspec validate`
exits 1. Gaps, each reproduced against the pinned 1.17.0 binary:

- **Fence opener (#2131).** A line like ` ```npm test``` must pass ` is inline
  code, because a backtick fence's info string cannot contain a backtick. cospec
  reads it as a fence opener and masks the rest of the file, which hides every
  later requirement from validation and from both hard archive gates. cospec's
  own artifacts (`proposal.md`, its `## Surfaces` block, `tasks.md`,
  `verification.md`, `design.md`) are not documents the binary parses as specs
  (its archive only counts the checkboxes of `tasks.md`); they read fences with
  their own triple-backtick toggle, and keep it (design decision 12).
- **Unspaced requirement header (#2133).** The binary's main-spec structure
  check matches `###Requirement: Dup`. cospec's `archive/target-invalid` does
  not, so it misses a duplicate the binary refuses. The verdict still holds only
  because the binary's ERROR is relayed.
- **Closing `#` runs on section headings (#2205).** The binary reads
  `## ADDED Requirements ##`, `## Requirements ##` and `## Purpose ##` as the
  unclosed headings. cospec reads the run as part of the title. It raises a
  false `deltas/header-present` and false `archive/target-invalid` findings,
  counts no requirement in a closed `## Requirements ##` section, drops a new
  capability's `## Purpose ##`, and names the wrong section in
  `deltas/dropped-text`. cospec's own artifact grammars read the run as part of
  the title too: a proposal with `## Why ##` fails `proposal/sections` where the
  binary validates it, a `## 1. G [critical] ##` verification group loses its
  marker and silences `verification/critical-real-layer`, and a
  `## Blocked by ##` heading reads as no blocker, so `status` and `list` report
  a blocked change as clear.
- **Requirement under an unrecognized `## … Requirements` section (#2207,
  finding a).** The binary now reports a requirement under
  `## DEPRECATED Requirements` as an ERROR, and its archive refuses the change,
  even with `--no-validate`. cospec's `deltas/orphaned-requirement` is always a
  WARNING. Its twin dedupe then suppresses the binary's ERROR, because the
  dedupe ignores levels. So `cospec validate` passes a change the binary
  refuses, and the cospec rebuild treats the merge as one that succeeds.
- **Unreadable or unparseable `openspec/config.yaml` (#2127, finding b).** The
  binary's `validate` now refuses the whole run with an `unreadable_config` or
  `unparseable_config` failure document and exits 1. Every other binary command
  warns and carries on. `cospec validate` instead prints a warning and then
  reports the binary's refusal again as an `openspec/validate` ERROR on each
  delegated item, or passes when nothing is delegated. `cospec apply`,
  `sync-specs` and `archive` make the same relayed refusal a finding, so
  `cospec archive` refuses a change the binary's archive accepts.
- **A scenario baseline from the wrong section.** The living-spec reader credits
  a requirement under a later `## Notes` section, whatever the section, and a
  same-named copy there replaces the baseline. A phantom
  `archive/scenario-preservation` drop appears beside `archive/target-invalid`
  that the binary never reports.
- **A refusal relayed as `archive_error`.** Under `--no-validate`, the wrapped
  archive's spec-merge refusal (the #2207 one included) reaches
  `cospec archive --json` as the generic `archive_error` with no fix, where the
  binary's document carries `archive_spec_update_failed` and its fix.
- **Inherited section names (finding c).** The delta reader looks a `##` title
  up in a plain object. So `## constructor` or `## __proto__` finds an inherited
  `Object.prototype` property and is read as a delta operation. The native
  orphan and header-present rules then miss what the binary reports.

## What Changes

- **One fence rule for spec documents.** The fence helper the delta and
  living-spec readers share ports 1.16.0's `getFenceMarker`. A backtick opener
  whose info string contains a backtick opens no fence, and the opener match is
  not anchored at the end, so a CRLF line still opens one. Tilde fences keep
  their rule. cospec's own artifacts keep the triple-backtick toggle their
  parsers already read (design decision 12): three review rounds showed every
  other reading of their fences moves a cospec gate in both directions, so
  `parseProposal`, `parseSurfaces`, `parseTasks` and `parseVerification` read
  each document exactly as before, and a stray, unbalanced or `~~~` fence there
  hides what it hid before and nothing more.
- **Unspaced header in the structure check.** The main-spec structure reader
  matches `###Requirement:` as well as `### Requirement:`, as 1.16.0's
  `spec-structure` does. `archive/target-invalid` names an unspaced duplicate,
  or an unspaced header outside `## Requirements`.
- **Closing runs stripped at every native `##` reader.** One helper,
  `stripClosingSequence`, ports upstream's `[ \t]+#+[ \t]*$` rule. A run counts
  only after a space or tab, so `## C#` keeps its `#`. Every native reader of a
  `##` heading strips the run before it compares the title: the delta reader,
  the living-spec reader, the structure check (where a closed
  `## ADDED Requirements ##` is still a delta header), the rebuilt spec's
  sections and a new capability's `## Purpose`, the unapplied-content finder and
  the `specs/*` rules. cospec's own artifact grammars strip it through the same
  helper: the `##` sections of `proposal.md` and `design.md` (one parser, so
  `design/*` finds a section written `## Operational surface ##`), the group
  headings of `tasks.md` and `verification.md` (so `## 1. G [critical] ##` stays
  critical), and the gated `## Blocked by` and `## Soft-blocked by` headings of
  `blocking-changes.md`. A closed `## Surfaces ##` is the same title as
  `## Surfaces`, so once any Surfaces heading is closed the flags and tokens are
  the union of every Surfaces section; stripping a run can never drop a flag.
  The same floor holds for every title a rule judges by content: a closed
  heading that repeats `## Why`, `## Benchmarks` or `## Reverts` is read as well
  as the unclosed section main read, and the rule is raised if either fails
  (`sectionReadings`, design decision 13). Nothing else about those artifacts
  changes. `contentTheMergeCannotName`'s literal `Purpose` test stays as
  upstream left it.
- **Unrecognized `## … Requirements` is an ERROR.**
  `deltas/orphaned-requirement` is an ERROR when the requirement's section title
  (closing run stripped) ends in `Requirement` or `Requirements` and is not one
  of the four delta sections, as 1.16.1's `isUnrecognizedDeltaSection` decides.
  Above the first section, or under a prose section such as `## Notes`, it stays
  a WARNING. The rule keeps its id and the binary's comment rule
  (`BINARY_COMMENT_RULES`). `rebuildSpec` treats such a delta as one the merge
  refuses, so the rebuilt-spec rule does not run for it. `validate`, `apply`,
  `sync-specs` and `archive` refuse it natively. Under `--no-validate`,
  `cospec archive` reports the wrapped archive's refusal and leaves the change
  in place.
- **The twin dedupe respects levels.** A delegated issue is suppressed as a
  native rule's twin only when the native finding's level is at least the
  delegated one's (ERROR above WARNING above INFO). A binary ERROR never
  disappears behind a cospec WARNING.
- **`validate` refuses a broken config as the binary does.** Right after the
  root is resolved, and before `--archived`, item resolution or any scope,
  `cospec validate` reads the root's `openspec/config.yaml` (else `config.yml`),
  the store's config under `--store` or a `store:` pointer. If the file cannot
  be read, cospec prints upstream's `Error: Could not read <file> (<cause>).` /
  `Fix: Make <file> a readable file, or remove it.` on stderr. If it does not
  parse, it prints `Error: Could not parse <file> (<first line>).` /
  `Fix: Fix the YAML syntax in <file>.`. Under `--json`, stdout is the one
  `{status: [{severity, code, message, fix}]}` document with code
  `unreadable_config` or `unparseable_config`. Either way it exits 1, exactly as
  the binary does. `apply`, `sync-specs` and `archive` print the binary's
  `could not parse` warning and carry on. The binary's config failure document
  from their delegated validate call is never a finding, so `cospec archive`
  does not refuse a change because of it. cospec's own
  `verification/config-unreadable` fails a verification ledger in those gates
  only where a row is on a layer outside the core set, because only such a row
  cannot be judged without the config. A ledger of core-layer rows needs no
  config, so no gate refuses a change the binary's archive accepts for it.
- **Scenario preservation grades as the binary does in `validate`.** With the
  dedupe level-aware, a dropped scenario NAME is an
  `archive/scenario-preservation` ERROR whether or not `--strict` is set, as the
  binary's scenario-loss check grades it (`openspec validate` exits 1 on it
  too), so one drop is one finding. A drop that keeps every living name but
  leaves a header with no body is one the binary's `validate` accepts, so it
  keeps its old grade: WARNING, ERROR under `--strict`. `archive` and
  `sync-specs` ignore that one rule in their pre-merge revalidation
  (`refusesBeforeMerge`) and refuse every such drop at the hard gate right
  after, under the failure codes they had (`archive_spec_update_failed` in
  `archive --json`). The count-only refusal now carries cospec's own sentence
  under that code, since the binary's archive performs it and has no sentence to
  relay.
- **The living scenario baseline is the first `## Requirements` section.**
  `readLivingView` records scenario names, counts and blocks only for the
  requirement blocks of the first `## Requirements` window, as the binary's
  scenario-loss check windows them. A requirement elsewhere keeps its name for
  the structure finding and nothing more.
- **`--no-validate` relays the binary's merge refusal by its code.** A wrapped
  archive that printed a spec-merge refusal and `Aborted.` is reported as
  `archive_spec_update_failed` with the binary's message and fix.
- **Own-name section lookups.** Delta section titles are looked up by own name
  (a `Map`, or `Object.hasOwn`), so `## constructor`, `## toString` and
  `## __proto__` are ordinary non-delta sections, as they are for the binary.
- **Docs.** `docs/validation.md`, `apps/docs/reference/validation-rules.md`,
  `apps/docs/reference/commands.md`, `apps/docs/reference/configuration.md`,
  `apps/docs/concepts/verification.md`,
  `apps/docs/concepts/how-it-relates-to-openspec.md` and `docs/apply-archive.md`
  change on the page that owns each fact. The fence (spec documents and own
  artifacts), level-aware dedupe and broken-config statements each have one
  owner page (`apps/docs/reference/validation-rules.md`) the others link to, and
  `.agents/shared.md` (then `mise run agents:sync`) records the rules a future
  change must follow.

Out of scope, owned by other changes of this round: the pin itself, the
scenario-step WARNING and the commented-orphan rule (`openspec-1-17-pin`,
archived), the store suggestion (`store-suggestion`), and leftover cleanup
(`harness-write-safety`, `edit-aware-leftover-cleanup`).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `spec-parsing-and-discovery`: an orphan under an unrecognized
  `## … Requirements` section is an ERROR. The twin dedupe never hides a
  delegated issue above its native twin's level. Section headings ignore a
  closing run (in `design.md` too), a closed `## Surfaces ##` adds its flags to
  the block's, and a closed repeat of a title a rule judges never lets it pass.
  A backtick fence opener with a backtick in its info string is not a fence in a
  delta or living spec, and every reader of those shares one fence helper;
  cospec's own artifacts read fences as before. Section titles are looked up by
  own name.
- `archive-integrity`: the structure check reads `###Requirement:` and a closed
  `## Requirements ##`. A requirement under an unrecognized `## … Requirements`
  section is refused natively by every gate, and by the wrapped archive under
  `--no-validate`.
- `openspec-list-validate-extensions`: `validate` refuses an unreadable or
  unparseable project config with the binary's failure document, and `apply`,
  `sync-specs` and `archive` carry on past it.
- `verification-artifact`: under such a config, `validate` answers with that
  failure document, not with a `verification/config-unreadable` item finding.
  The other gates and verdicts fail only a ledger with a row outside the core
  layers, and judge a ledger of core-layer rows as usual.

## Impact

- `apps/cli/src/core/deltas.ts` (fence opener, `stripClosingSequence`,
  `SECTION_RE` consumers, `readLivingView`, structure-check regexes,
  `findUnappliedContent`, own-name section lookup, unrecognized-section helper),
  `apps/cli/src/core/rebuilt-spec.ts` (`REQUIREMENTS_SECTION_RE`,
  `deltaPurpose`, `parseSections`, `rebuildSpec`'s refusal),
  `apps/cli/src/core/rules/deltas.ts` (orphan level),
  `apps/cli/src/core/rules/specs.ts` (through `readLivingView`).
- `apps/cli/src/core/proposal.ts` (`sectionReadings`),
  `apps/cli/src/core/rules/proposal.ts`, `apps/cli/src/core/tasks.ts`,
  `apps/cli/src/core/verification.ts` (closing runs on their headings, their
  fence toggle unchanged; the Surfaces union), `apps/cli/src/core/blockers.ts`
  (closing run on the gated headings), `apps/cli/src/core/rules/archive.ts` (the
  scenario-preservation grade), `apps/cli/src/core/rules/views.ts` (the comment
  rule on the ERROR shape).
- `apps/cli/src/core/archive-output.ts` (`isSpecUpdateRefusal`,
  `specUpdateFailed`, the count-only `scenarioDropped` sentence).
- `apps/cli/src/commands/validate.ts` (`mergeDelegated` level rule,
  `refusesBeforeMerge`, early config refusal, the config failure document
  dropped from `apply`/`sync-specs`/`archive` validation),
  `apps/cli/src/commands/archive.ts` and `apps/cli/src/commands/sync-specs.ts`
  (`refusesBeforeMerge`; the relayed `archive_spec_update_failed`).
- Tests:
  `test/unit/parsers/{deltas,rebuilt-spec,proposal,tasks,verification,blockers,fence-helper,own-artifact-fences}.test.ts`
  (with `own-artifact-docs.ts` and the rows observed on main,
  `own-artifact-fences.main.json`),
  `test/unit/rules/{archive,deltas,views,delegated-dedupe,specs}.test.ts`,
  `test/unit/core/archive-output.test.ts`,
  `test/contract/{validation-parity,archive-parity,archive-no-validate,cli-surface,sync-specs}.test.ts`,
  `test/integration/{verification-layers,apply-surfaces}.test.ts`.
- Docs: `docs/validation.md`, `docs/apply-archive.md`,
  `apps/docs/reference/validation-rules.md`, `apps/docs/reference/commands.md`,
  `apps/docs/reference/configuration.md`, `apps/docs/concepts/verification.md`,
  `apps/docs/concepts/how-it-relates-to-openspec.md`, `.agents/shared.md`,
  `AGENTS.md`, `CLAUDE.md`.
- Behaviour users can see: a requirement under `## DEPRECATED Requirements`
  fails `cospec validate` and `cospec archive`, as it fails the binary.
  `cospec validate` exits 1 with the binary's failure document under a broken
  config. Closed `##` headings validate and archive. An inline triple-backtick
  span no longer hides the rest of a spec or delta. `tasks.md`,
  `verification.md`, `proposal.md` and `design.md` read every fence as before.
  `## Why ##`, `## 1. G [critical] ##`, `## Surfaces ##` and `## Blocked by ##`
  read as their unclosed headings, and a closed `## Surfaces ##` beside
  `## Surfaces` adds its flags, while `## Reverts` without a citation followed
  by `## Reverts ##` with one (and likewise `## Benchmarks`) is still refused.
  Plain `cospec validate` exits 1 on a dropped scenario name, as
  `openspec validate` does, where it exited 0 with a WARNING; a drop that keeps
  every name stays a WARNING. `cospec archive --no-validate --json` reports
  `archive_spec_update_failed` for a merge the binary refuses. No `--json` key
  is removed or changed. The rule id `deltas/orphaned-requirement` keeps its id
  and gains an ERROR level for the new shape. This repo's own tree trips none of
  these (0 closed headings, 0 unspaced headers, 0 orphans).

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [x] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
