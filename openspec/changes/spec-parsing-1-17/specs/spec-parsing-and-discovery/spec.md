# Spec Delta

## MODIFIED Requirements

### Requirement: Delegated duplicates are suppressed

When merging delegated OpenSpec issues into its report, cospec SHALL suppress a
delegated issue that duplicates a native cospec issue on the same file for the
same defect, only when that native rule fired at a level no lower than the
delegated issue's; otherwise the delegated issue SHALL still be reported. Each
pairing SHALL be keyed so a second real finding survives and contract-tested
with the pinned binary's real message. Suppression SHALL NOT move a verdict or
an exit code.

#### Scenario: One diagnostic per defect

- **WHEN** `cospec validate --strict` runs on a change whose delta thins
  scenarios, and both cospec's own rule and the wrapped binary report it
- **THEN** the merged report contains exactly one issue for that defect, the
  cospec-native one, and the exit code is unchanged

#### Scenario: Unmatched delegated issue survives

- **WHEN** the wrapped binary reports a spec defect that no cospec rule covers
- **THEN** the delegated issue appears in the merged report unchanged

#### Scenario: An archive-precondition dry-run issue is deduped

- **WHEN** `cospec validate --strict` runs on a change whose `## MODIFIED` delta
  targets a requirement absent from the living spec, and the wrapped binary's
  merge dry-run reports the same precondition failure
- **THEN** the merged report contains exactly one finding for it, cospec's own
  `archive/target-missing`, and both the `valid` verdict and the exit code are
  unchanged from the previous pin

#### Scenario: A header-mismatch dry-run issue has no twin and survives

- **WHEN** the wrapped binary's merge dry-run reports a `MODIFIED` header
  mismatch in content, for which cospec has no native rule
- **THEN** the delegated issue appears in the merged report unchanged

#### Scenario: Zero-checkbox reporting is not doubled

- **WHEN** a change's `tasks.md` contains only plain list items, so cospec's
  `tasks/has-tasks` ERROR and the wrapped binary's zero-task WARNING both
  describe it
- **THEN** the merged report contains exactly one finding, cospec's ERROR

#### Scenario: An unpaired rename line is not doubled

- **WHEN** a change's delta carries a `RENAMED` `FROM:` line with no matching
  `TO:` line, so cospec's `deltas/unpaired-rename` ERROR and the wrapped
  binary's own unpaired-line ERROR both describe it
- **THEN** the merged report contains exactly one finding, cospec's ERROR

#### Scenario: A second unpaired rename line is a second finding

- **WHEN** the wrapped binary reports an unpaired line for a different side of
  the pair, a different requirement name, or a different delta file than the one
  cospec's rule fired on
- **THEN** the delegated issue is not suppressed and appears in the merged
  report

#### Scenario: A shared prefix does not suppress a different defect

- **WHEN** a change carries a delta-shaped file whose delegated message begins
  with the same prefix as the root-level `specs/spec.md` message but describes a
  different path
- **THEN** the root-level pairing does not suppress it, and the defect is
  reported

#### Scenario: An empty delta section is reported once

- **WHEN** a cospec-typed change's only delta file carries
  `## ADDED Requirements` with no requirement under it, and the wrapped binary
  reports both its empty-sections ERROR and its no-deltas ERROR
- **THEN** the merged report contains exactly one finding for it, cospec's
  `archive/no-ops`

#### Scenario: A skipped header is reported once

- **WHEN** a cospec-typed change's ADDED section carries
  `### Documentation Requirements` and a nameless `### Requirement:` line above
  its first requirement, and the wrapped binary reports an INFO for each
- **THEN** the merged report contains one `deltas/skipped-header` INFO per line
  and no delegated INFO for either

#### Scenario: A splitting header is reported once

- **WHEN** a `### Notes` line inside a requirement block leaves a piece of it
  with no scenario, and the wrapped binary reports it as a skipped header
- **THEN** the merged report contains one `archive/split-requirement` ERROR for
  that line and no delegated INFO for it

#### Scenario: A commented three-hashtag scenario keeps its INFO

- **WHEN** a delta carries a real `### Scenario: Shallow` inside a block and a
  `### Scenario: Commented` inside an HTML comment above the first requirement
- **THEN** the merged report contains the `deltas/scenario-depth` ERROR for
  `Shallow` and the wrapped binary's INFO for `Commented`

#### Scenario: A comment-bearing requirement name is reported once

- **WHEN** an ADDED `### Requirement: Widget polishing <!-- restated -->` lacks
  SHALL/MUST, and the wrapped binary warns under that whole name
- **THEN** the merged report contains one `deltas/requirement-shape` ERROR
  naming `Widget polishing <!-- restated -->` and no delegated WARNING

#### Scenario: A three-hashtag scenario is reported once

- **WHEN** an ADDED section carries `### Scenario: Shallow`, which cospec
  reports as `deltas/scenario-depth` and the wrapped binary reports as a skipped
  header
- **THEN** the merged report contains the `deltas/scenario-depth` ERROR and
  neither a `deltas/skipped-header` nor a delegated INFO for that line

#### Scenario: A missing SHALL/MUST is reported once

- **WHEN** a cospec-typed change's ADDED requirements lack SHALL/MUST in the
  body, one with the keyword only in its header, one with an empty body and one
  with no keyword anywhere
- **THEN** the merged report contains one `deltas/requirement-shape` ERROR per
  requirement and none of the wrapped binary's three messages

#### Scenario: A cross-section conflict is reported once

- **WHEN** a cospec-typed change's delta both REMOVEs and ADDs
  `Widget rendering`, and the wrapped binary reports the pair
- **THEN** the merged report contains exactly one `archive/added-exists` ERROR
  naming `Widget rendering` and no delegated cross-section message

#### Scenario: Conflict, orphan and headerless doubles are reported once

- **WHEN** a cospec-typed change's delta MODIFIES a requirement's RENAMED
  source, MODIFIES on a capability with no living spec, carries a requirement
  under `## Notes`, has no delta section, MODIFIES one requirement twice, or
  carries a blank-titled `###` header that splits a block
- **THEN** the merged report carries cospec's finding for it and not the wrapped
  binary's twin, and the sweep over the parity suite finds no double report

#### Scenario: A different header or requirement is a second finding

- **WHEN** the wrapped binary reports a skipped header, a missing keyword or a
  cross-section conflict for a header text, requirement name or delta file that
  cospec's own rule did not fire on
- **THEN** the delegated issue is not suppressed and appears in the merged
  report

#### Scenario: Suppression patterns are anchored on a distinguishing clause

- **WHEN** two delegated messages share a prefix
- **THEN** each suppression regex is anchored through a clause that
  distinguishes it from the other, never through the shared prefix alone

#### Scenario: The suppressed defect classes

- **WHEN** a delegated issue duplicates a native one for the same file
- **THEN** the classes suppressed are: the placeholder `Purpose`; a root-level
  `specs/spec.md`; scenario loss in a MODIFIED delta; an archive-precondition
  failure the binary dry-runs during validate; a delta-shaped file cospec's
  discovery skips; tracked task files with no checkbox at all; an unpaired
  `RENAMED` `FROM:`/`TO:` line; a delta file whose sections parse to no entries;
  a non-requirement `###` header the delta reader skips; a requirement missing
  SHALL/MUST, its text or a scenario; an `## ADDED` name the same delta also
  removes or modifies; a `## MODIFIED` name it also removes; a duplicate
  `## ADDED` name; two `RENAMED` pairs sharing a source or a target; a `RENAMED`
  target the same delta ADDs; a skipped header splitting a requirement the
  archive refuses; a living spec the archive refuses as structurally invalid; a
  `## MODIFIED` of a `RENAMED` source; a `## MODIFIED` or `## RENAMED` on a
  capability with no living spec; a requirement outside every delta section; a
  delta with no delta section; a duplicate `## MODIFIED` or `## REMOVED` name;
  and a `## REMOVED` of a `RENAMED` source

#### Scenario: Section and header pairing keys

- **WHEN** an empty-section, no-deltas, no-delta-sections or skipped-header
  message is relayed
- **THEN** the empty-sections message pairs with `archive/no-ops` on the same
  delta file and the change-level no-deltas message with `archive/no-ops` fired
  anywhere on the item (the binary raises it only when no delta file parsed an
  entry); the no-delta-sections message pairs with `deltas/header-present` on
  the same file, and the change-level no-deltas message with it fired anywhere
  on the item; both skipped-header messages (a non-requirement header, and a
  `### Requirement:` with no name) pair with `deltas/skipped-header` on the same
  file and header text, and both, a `### Scenario:` header included, also pair
  with `archive/split-requirement` on the same file and header text; a header
  key matches an empty header text, so a blank-titled `###` header pairs too

#### Scenario: Skipped scenario headers pair on their text

- **WHEN** the binary skips a `### Scenario:` header
- **THEN** it pairs with `deltas/scenario-depth` on the same file and header
  text, so one inside an HTML comment, which cospec's advisory reader masks,
  keeps its delegated INFO beside a real one with different text in the same
  file, and a commented and a real `### Scenario:` with the same text both pair
  with the real one's finding

#### Scenario: Requirement-shape pairing keys

- **WHEN** a keyword, missing-text or missing-scenario message is relayed
- **THEN** it pairs with `deltas/requirement-shape` on the same file, operation
  and requirement name, read off the header as written, a trailing HTML comment
  included as the binary reads it; the missing-text message pairs with either of
  that rule's two empty-statement wordings, and the missing-scenario message
  pairs with or without the binary's empty-scenario hint

#### Scenario: Commented requirement pairing keys

- **WHEN** a delta writes a requirement inside an HTML comment
- **THEN** the missing-text, keyword-only-in-the-header and missing-scenario
  messages pair with `archive/rebuilt-spec-invalid`'s finding on that block's
  delta line, on the same file and requirement name

#### Scenario: Cross-section and conflict pairing keys

- **WHEN** a cross-section, duplicate or rename-conflict message is relayed
- **THEN** `ADDED and REMOVED`, `MODIFIED and ADDED`, duplicate-ADDED,
  duplicate-RENAMED-target and RENAMED-target-collides-with-ADDED pair with
  `archive/added-exists` on the same file and requirement name;
  `MODIFIED and REMOVED` and duplicate-RENAMED-source pair with
  `archive/target-missing`'s "no longer exists" finding on the same file and
  requirement name; duplicate-MODIFIED, duplicate-REMOVED and
  RENAMED-and-REMOVED pair with `archive/op-conflict` on the same file and
  requirement name, the RENAMED FROM for the last

#### Scenario: Target and structure pairing keys

- **WHEN** a target, orphan or structurally-invalid message is relayed
- **THEN** the dry-run's structurally-invalid-target message pairs with
  `archive/target-invalid` on the same file and capability only when every
  defect it lists is a delta header, a requirement outside `## Requirements` or
  a duplicate requirement; MODIFIED-references-old-name pairs with
  `archive/target-missing` on the same file and the rename's TO name; the
  dry-run's target-spec-does-not-exist pairs with `archive/new-spec-non-added`
  on the same file and capability; and the orphaned-requirement message pairs
  with `deltas/orphaned-requirement` on the same file and requirement name,
  never the section text

#### Scenario: The archive-precondition family pairs per upstream shape

- **WHEN** an archive-precondition dry-run message is relayed
- **THEN** it is paired by one entry per upstream shape, since one class carries
  one native rule id: `MODIFIED` target, `REMOVED` target and `RENAMED` source
  not found pair with `archive/target-missing`; a `RENAMED` target or `ADDED`
  name that already exists, and their two case-or-spacing variants, pair with
  `archive/added-exists`; the name capture stops before the binary's
  `, but "…" exists` and `… and differs only in case or spacing` tails; and a
  `MODIFIED` header mismatch in content, with no cospec twin, is not suppressed

#### Scenario: Scenario preservation needs no suppression entry

- **WHEN** a MODIFIED delta drops a scenario
- **THEN** no suppression entry is added for scenario preservation, because the
  binary skips a path that already produced an ERROR and its own scenario-loss
  check emits one there, the existing scenario-loss pairing is unchanged, and at
  most one archive-precondition dry-run issue is reported per delta file per run

#### Scenario: The parity sweep finds no doubled finding

- **WHEN** every report the parity suite produces is swept
- **THEN** no relayed finding names the same requirement or header as a cospec
  finding on the same file, and the dry-run issues arrive at INFO, counted and
  rendered but never scored

#### Scenario: A delegated issue above its native twin's level survives

- **WHEN** the wrapped binary reports an ERROR for a defect whose paired native
  rule fired on the same file and key only as a WARNING or an INFO
- **THEN** the binary's ERROR stays in the merged report beside the native
  finding, so `valid` and the exit code are the ones the binary's ERROR gives,
  and a delegated WARNING behind a native INFO survives the same way

#### Scenario: Levels are ordered ERROR, WARNING, INFO

- **WHEN** a delegated issue is compared with its native twin
- **THEN** it is suppressed when the native level is the same or higher in the
  order ERROR above WARNING above INFO, and kept otherwise

### Requirement: Orphaned requirement blocks are reported

cospec SHALL report a `### Requirement:` block that sits outside all four delta
sections — before the first `## ` header, or under a section that is not
`ADDED`, `MODIFIED`, `REMOVED` or `RENAMED Requirements` — as rule id
`deltas/orphaned-requirement`, naming the requirement and its line. It SHALL be
an ERROR under an unrecognized `## … Requirements` section, as the pinned binary
decides, and a WARNING elsewhere, because pre-format archived changes legally
carry that shape.

#### Scenario: A requirement above the first section is reported

- **WHEN** a delta file opens with a `### Requirement: Foo` block before any
  `## ` section header
- **THEN** `cospec validate` reports `deltas/orphaned-requirement` as a WARNING
  naming `Foo`

#### Scenario: A requirement under an unrecognised section is reported

- **WHEN** a `### Requirement: Foo` block appears under a `## Notes` section
- **THEN** the same WARNING is reported, and the block contributes no delta
  operation

#### Scenario: Orphaned blocks do not change the exit code

- **WHEN** a delta's only defect is an orphaned requirement block above the
  first section or under a prose section such as `## Notes`
- **THEN** `cospec validate` reports the WARNING and the non-strict exit code is
  unchanged

#### Scenario: A commented-out requirement above the first section is no orphan

- **WHEN** a delta opens with `<!-- ### Requirement: Old draft … -->` above its
  `## ADDED Requirements` section
- **THEN** `cospec validate --strict` reports no `deltas/orphaned-requirement`
  and passes, and `cospec archive` archives the change, as the pinned binary's
  `validate --strict` and `archive` do

#### Scenario: A section header inside a comment still bounds the orphan scan

- **WHEN** an HTML comment inside a delta's `## ADDED Requirements` section
  holds a `## Notes` line, and an uncommented `### Requirement: Foo` block
  follows the comment
- **THEN** `Foo` is reported as an orphan under `## Notes`, because section
  headers are read verbatim, as the pinned binary reads them

#### Scenario: A requirement under an unrecognized Requirements section is an error

- **WHEN** a delta holds `### Requirement: Old` under
  `## DEPRECATED Requirements`
- **THEN** `cospec validate` reports `deltas/orphaned-requirement` as an ERROR
  naming `Old` and exits 1 without `--strict`, the binary's own ERROR for it is
  not relayed beside it, and the pinned `openspec validate` exits 1 too

#### Scenario: The section is judged with its closing run stripped

- **WHEN** the requirement sits under `## DEPRECATED Requirements ##`, or under
  `## Notes ##`
- **THEN** the first is an ERROR quoting `## DEPRECATED Requirements` and the
  second a WARNING quoting `## Notes`, as the pinned binary reports them

#### Scenario: A commented requirement under an unrecognized section is no orphan

- **WHEN** `### Requirement: Old` sits inside an HTML comment under
  `## DEPRECATED Requirements`
- **THEN** `cospec validate --strict` reports no `deltas/orphaned-requirement`
  and `cospec archive` archives the change, as the pinned binary's
  `validate --strict` and `archive` do

#### Scenario: What makes a section unrecognized

- **WHEN** an orphan's section title, closing run stripped, ends in the word
  `Requirement` or `Requirements` in any case (`## Non-functional Requirements`,
  `## Requirements`) and is not one of the four delta section titles
- **THEN** the finding is an ERROR; above the first section, or under any other
  title, it is a WARNING

## ADDED Requirements

### Requirement: Section headings ignore a closing ATX run

Every native reader of a `##` heading SHALL strip a CommonMark closing `#` run
before comparing the title, by the pinned binary's rule: a run counts only after
a space or a tab. cospec's own artifact grammars (`proposal.md`, `design.md`,
the group headings of `tasks.md` and `verification.md`, the gated headings of
`blocking-changes.md`) SHALL strip it through the same helper. A `#` with no
space before it stays part of the title.

#### Scenario: A closed delta header opens its delta section

- **WHEN** a delta writes `## ADDED Requirements ##` above a complete
  requirement
- **THEN** `cospec validate --strict` reports no `deltas/header-present` and no
  `deltas/orphaned-requirement`, and `cospec archive` archives the change, as
  the pinned binary's validate and archive do

#### Scenario: A closed living spec keeps its Purpose and Requirements

- **WHEN** a living spec writes `## Purpose ##` and `## Requirements ##`, and a
  delta MODIFIES one of its requirements
- **THEN** cospec reports no `archive/target-invalid` and no
  `archive/rebuilt-spec-invalid`, its rebuilt spec equals what the pinned
  binary's archive writes, and `cospec archive` archives the change

#### Scenario: A closed placeholder Purpose is flagged

- **WHEN** a living spec's `## Purpose ##` section holds only `TBD`
- **THEN** `cospec validate` reports `specs/purpose-tbd`, as the pinned binary
  warns on the placeholder

#### Scenario: A new capability keeps its closed Purpose

- **WHEN** a delta for a capability with no living spec carries `## Purpose ##`
  with text above its `## ADDED Requirements`
- **THEN** the spec cospec rebuilds for it carries that Purpose text, byte for
  byte what the pinned binary's archive writes

#### Scenario: Dropped text names the section without its run

- **WHEN** a delta carries prose under `## Notes ##`
- **THEN** `deltas/dropped-text` names the section `Notes`, as the pinned
  binary's unapplied-content finder does

#### Scenario: A hash with no space before it is part of the title

- **WHEN** a delta's only section heading is `## ADDED Requirements#`
- **THEN** it is not a delta section, so `cospec validate` reports
  `deltas/header-present`, as the pinned binary reports no delta section

#### Scenario: A closed proposal heading is its section

- **WHEN** a `feat` change's `proposal.md` writes `## Why ##`,
  `## What Changes ##`, `## Capabilities ##`, `## Impact ##` and
  `## Surfaces ##`
- **THEN** `cospec validate` and `cospec apply` report no `proposal/sections`
  finding and exit as they do for the unclosed headings, as the pinned
  `openspec validate` accepts the change

#### Scenario: A closed verification group keeps its critical marker

- **WHEN** `verification.md` writes `## 1. Widgets behave [critical] ##` over a
  single `@unit` row
- **THEN** `cospec validate` reports `verification/critical-real-layer`, as it
  does for the unclosed heading

#### Scenario: A closed blocked-by heading still blocks

- **WHEN** `blocking-changes.md` writes `## Blocked by ##` over an unchecked
  entry whose change is still active
- **THEN** `cospec status` and `cospec list` report the gate as blocked, as for
  `## Blocked by`

### Requirement: A closed Surfaces heading never drops a flag

Stripping a closing run SHALL never drop a `## Surfaces` flag. Once any heading
titled Surfaces carries a closing run, the checked flags and vocabulary tokens
SHALL be the union of every section titled Surfaces; otherwise the block SHALL
be the last section titled Surfaces, as before this change.

#### Scenario: A closed Surfaces heading adds its flags

- **WHEN** a `feat` proposal holds `## Surfaces` with a checked `interactive`
  flag and, later, `## Surfaces ##` with only an unchecked `interactive`
- **THEN** `cospec apply` soft-blocks on the interactive surface (exit 3), as it
  does with the first section alone

### Requirement: A closed heading never lets a rule pass that an unclosed one fails

Stripping a closing run SHALL never let a rule read a section more leniently
than main read the unclosed section. When a closed heading repeats a title that
another section carries unclosed, a rule that judges that section's content
(`proposal/why-substantive`, `proposal/benchmarks`, `proposal/revert-citation`)
SHALL be raised if either the unclosed section or the last section of the title
fails it. A closed heading that is its title's only section SHALL be read as
that section.

#### Scenario: A closed Reverts repeat does not hide an uncited one

- **WHEN** a `revert` proposal holds `## Reverts` with no citation and, later,
  `## Reverts ##` citing a commit sha
- **THEN** `cospec validate`, `cospec apply` and `cospec archive` refuse on
  `proposal/revert-citation` and leave the change in place

#### Scenario: A closed Benchmarks repeat does not hide an empty one

- **WHEN** a `perf` proposal holds `## Benchmarks` with no row and, later,
  `## Benchmarks ##` holding a before/after row
- **THEN** `cospec validate --strict`, `cospec apply` and `cospec archive`
  refuse on `proposal/benchmarks` and leave the change in place

#### Scenario: A closed Why repeat does not hide a short one

- **WHEN** a `feat` proposal holds a `## Why` shorter than fifty characters and,
  later, a long `## Why ##`
- **THEN** `cospec validate --strict` reports `proposal/why-substantive`

#### Scenario: Presence checks and lists lose nothing to a closed repeat

- **WHEN** `design.md` writes `## Operational surface ##` (alone, or after
  `## Operational surface`), or `blocking-changes.md` repeats `## Blocked by` as
  `## Blocked by ##` over more entries
- **THEN** `design/operational-surface` is not raised, and the entries under
  both headings gate the change

### Requirement: One fence rule serves every spec document parser

cospec SHALL find fenced code in the documents the pinned binary's validate and
archive read — delta specs and living specs — through one helper, ported from
the binary's `buildCodeFenceMask` (1.16.0, #2131), which every delta and
living-spec reader uses and none duplicates. A fence that never closes SHALL
mask to the end of the file, as the binary's does.

#### Scenario: Inline triple backticks open no fence

- **WHEN** a requirement's statement reads ` ```npm test``` must pass ` and a
  `### Requirement: After` block follows it
- **THEN** `After` is counted by validation and by both hard archive gates, as
  the pinned binary's delta reader counts it

#### Scenario: A tilde fence may carry a backtick

- **WHEN** a tilde opener whose info string holds a backtick (`` ~~~ `x` ``)
  starts a block holding `### Requirement: Hidden`, and a bare tilde line closes
  it
- **THEN** `Hidden` is fenced content and no requirement, as for the pinned
  binary

#### Scenario: A CRLF opener opens a fence

- **WHEN** a ` ```ts ` opener and its closer end in `\r` and the block holds a
  `#### Scenario:` line
- **THEN** that line is fenced content and counts as no scenario

#### Scenario: Each spec reader masks exactly what the helper masks

- **WHEN** the unit suite checks the source of the delta and living-spec readers
  (`core/deltas.ts`, `core/rebuilt-spec.ts`)
- **THEN** each takes its mask from `buildCodeFenceMask` and none keeps a
  triple-backtick toggle of its own

### Requirement: cospec's own artifacts read fences as before

The parsers of `tasks.md`, `verification.md`, `proposal.md` (its `## Surfaces`
block included) and `design.md` SHALL read fences as before this change: a line
starting, after optional whitespace, with three backticks flips the fence state,
an open fence hides the rest of the file, and no other line is a fence.
`blocking-changes.md` SHALL mask no fences. With no closing-run `##` heading,
every parsed fact and rule outcome SHALL be what it was before this change.

#### Scenario: A tilde or four-backtick line in an own artifact reads as before

- **WHEN** a proposal holds a `## Not a header` line between two `~~~` lines,
  and `tasks.md` holds a four-backtick line, an example, a three-backtick line
  and then an unchecked task
- **THEN** the proposal reads `Not a header` as a section, and the task counts,
  as they did before this change

#### Scenario: A fence that never closes hides no task from archive

- **WHEN** `tasks.md` holds a stray `~~~` line (that a later `~~~` pair does or
  does not close), a four-backtick opener closed only by a three-backtick line
  (with a later four-backtick pair or without), an inline ` ```npm test``` `
  line before a fenced task, or a closed `~~~` pair, around an unchecked
  `- [ ] 1.2` task
- **THEN** `cospec archive` refuses on the incomplete task and leaves the change
  in place, as the pinned `openspec archive` without `--yes` does

#### Scenario: A fence that never closes hides no planned row from archive

- **WHEN** `verification.md` holds a stray `~~~` line (that a later `~~~` pair
  does or does not close), a four-backtick opener closed only by three (with a
  later four-backtick pair or without), or a closed `~~~` pair, around a
  `- [ ] 1.2` planned row
- **THEN** `cospec archive` refuses on `archive/verification-incomplete` and
  names the row, though the pinned binary, which has no ledger, archives the
  change

#### Scenario: A fenced example row satisfies no ledger rule

- **WHEN** a `[critical]` group's only row sits in a four-backtick fence closed
  by a three-backtick line, or a `[critical]` group of `@unit` rows is followed
  by an `@integration` example row after an unclosed triple-backtick line
- **THEN** `cospec validate --strict` and `cospec archive` refuse on
  `verification/structure` or `verification/critical-real-layer` and keep the
  change, as before this change

#### Scenario: A fenced example heading does not end the Surfaces block

- **WHEN** a `feat` proposal's `## Surfaces` holds a stray `~~~` line or a
  four-backtick opener, then a fenced example with a `## Example` line, then a
  checked `interactive` flag
- **THEN** `cospec apply` soft-blocks on the interactive surface (exit 3) and
  `cospec validate --strict` fails, as before this change

#### Scenario: Generated documents parse and judge as before

- **WHEN** the unit suite replays generated `tasks.md`, `verification.md` and
  proposal documents against rows observed on the parsers before this change
- **THEN** a document with no closing-run heading yields the same facts and rule
  outcomes, and one with closing-run headings yields no fewer unchecked tasks,
  planned or malformed rows, critical groups, Surfaces flags or tokens, and no
  fewer findings except those raised only because a closed heading went
  unrecognised

### Requirement: Delta section titles are looked up by own name

cospec's delta and living-spec readers SHALL look a `##` title up among the four
delta section titles by own name only. A title that names an inherited object
property, such as `constructor`, `toString` or `__proto__`, SHALL be an ordinary
non-delta section, as it is for the pinned binary.

#### Scenario: A constructor section is no delta section

- **WHEN** a delta's only section is `## constructor`, holding a
  `### Requirement: Foo` block
- **THEN** `cospec validate` reports `deltas/header-present` and a
  `deltas/orphaned-requirement` WARNING naming `Foo`, and `cospec validate` and
  `cospec archive` refuse the change exactly where the pinned binary's validate
  and archive refuse it

#### Scenario: Every inherited name is a plain section

- **WHEN** the section is `## toString` or `## __proto__` instead, on a change
  cospec delegates and on one it never delegates
- **THEN** each is read as the plain unrecognized section `## constructor` is,
  under a contract row against the pinned binary

### Requirement: The living scenario baseline is the first Requirements section

The scenario baseline of `archive/scenario-preservation` and of the hard gate
SHALL be read from the requirement blocks of the first `## Requirements` section
of a living spec, as the pinned binary's scenario-loss check windows them. A
same-named requirement under a later section SHALL stay the structure check's
finding (`archive/target-invalid`) and SHALL NOT replace the baseline.

#### Scenario: A later same-named requirement invents no scenario drop

- **WHEN** a living spec's `## Requirements` holds `Widget rendering` with one
  scenario, a later `## Notes` holds a second `Widget rendering` with two, and a
  MODIFIED block keeps the first scenario
- **THEN** `cospec validate` reports `archive/target-invalid` once and no
  `archive/scenario-preservation`, as the pinned binary reports no scenario loss
  for it and its archive refuses the structure
