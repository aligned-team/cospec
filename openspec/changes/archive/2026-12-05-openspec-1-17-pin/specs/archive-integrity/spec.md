# Spec Delta

## MODIFIED Requirements

### Requirement: Archive preconditions read what the archive merges

cospec SHALL scan each delta and living spec once, finding fences first, into a
verbatim view (fences masked, comments kept) and a masked view (comments masked
too). Every `archive/*` rule, gate-affecting `deltas/*` finding and the
scenario-preservation gate SHALL read the verbatim view, except the
`BINARY_COMMENT_RULES` pair, which applies the binary's comment rule. The masked
view SHALL feed only `deltas/skipped-header`, `deltas/scenario-depth` and
`specs/purpose-tbd`.

#### Scenario: A comment opener inside a fenced example hides nothing

- **WHEN** a MODIFIED block's first scenario is a fenced example containing
  `<!-- note`, and its second scenario is the one the living spec has
- **THEN** `cospec validate --strict` reports no finding and `cospec archive`
  archives the change, as the binary's archive does

#### Scenario: A living scenario inside a comment is one a MODIFIED can drop

- **WHEN** the living `Widget caching` block carries a scenario inside an HTML
  comment, and the MODIFIED block omits it
- **THEN** `cospec validate --strict` reports `archive/scenario-preservation`
  naming it, and the binary's archive refuses the change

#### Scenario: A scenario kept inside a comment is kept

- **WHEN** a MODIFIED block keeps a living scenario only inside an HTML comment
- **THEN** `cospec validate --strict` reports no
  `archive/scenario-preservation`, and the binary's archive applies the change

#### Scenario: The hard gate keeps a scenario kept inside a comment

- **WHEN** a MODIFIED block keeps a living scenario only inside an HTML comment
- **THEN** `cospec archive` archives the change, as the binary's archive does

#### Scenario: A comment spanning a section boundary is read as written

- **WHEN** a delta's `## ADDED Requirements` header sits inside an HTML comment
  above a complete requirement
- **THEN** `cospec validate --strict` and `cospec archive` accept the change, as
  the binary's validate and archive do

#### Scenario: A gate cannot be handed the masked parse

- **WHEN** a gate function is called with the comment-masked parse of a delta or
  living spec
- **THEN** the typecheck refuses the call

#### Scenario: A commented ADDED that collides is refused

- **WHEN** a delta's HTML comment carries an `## ADDED Requirements` section
  whose `Widget rendering` block differs from the living one
- **THEN** `cospec validate --strict` reports `archive/added-exists`, and the
  binary's archive refuses the change

#### Scenario: A commented MODIFIED with a missing target is refused

- **WHEN** a delta's HTML comment carries a `## MODIFIED Requirements` block for
  a requirement the living spec lacks
- **THEN** `cospec validate --strict` reports `archive/target-missing`, and the
  binary's archive refuses the change

#### Scenario: A comment-bearing ADDED name is not the REMOVED one

- **WHEN** a delta REMOVEs `Widget rendering` and ADDs
  `### Requirement: Widget rendering <!-- restated -->`
- **THEN** `cospec validate --strict` reports no cross-section conflict, and the
  binary's archive applies both operations

#### Scenario: Commented operations and names are read as written

- **WHEN** an operation, a requirement header's trailing comment, or a scenario
  sits inside an HTML comment in a delta or living spec
- **THEN** the operation is checked as the archive applies it, the comment is
  part of the name, and the scenario counts on both sides of the loss check

#### Scenario: Every comment shape matches the binary

- **WHEN** a statement, requirement or scenario header sits inside a comment, a
  comment spans a section boundary, a living spec carries a commented delta
  header, a scenario is kept only in a comment, a comment is unterminated, or a
  commented orphan or unread file exists
- **THEN** `cospec validate --strict` and `cospec archive` accept exactly what
  the pinned binary's `validate` and `archive` accept, under a contract test

#### Scenario: A rule-view unit test enumerates every rule

- **WHEN** the unit suite runs
- **THEN** it enumerates every `archive/*` and `deltas/*` rule and proves each
  reads the view it is registered under, the masked parse being a distinct type
  no gate accepts

#### Scenario: A BOM is stripped except for the structure check

- **WHEN** a delta or living spec opens with a UTF-8 BOM
- **THEN** both views strip it, except the living-spec structure check, which
  keeps it as the binary's structure reader does

## ADDED Requirements

### Requirement: Two delta findings apply the binary's own comment rule

`deltas/dropped-text` and `deltas/orphaned-requirement` SHALL be the exception
to the verbatim-view rule. Each SHALL read `## ` section boundaries verbatim and
treat text inside an HTML comment as absent, because that is how the pinned
binary's readers for those findings work. Both SHALL be registered in
`BINARY_COMMENT_RULES` (`core/rules/views.ts`), and the rule-view unit test
SHALL prove the comment rule for each.

#### Scenario: The rule-view test proves the comment rule

- **WHEN** `test/unit/rules/views.test.ts` runs
- **THEN** it proves, for `deltas/dropped-text` and
  `deltas/orphaned-requirement`, that a commented copy of the triggering text
  produces no finding while the uncommented text does

#### Scenario: A commented orphan matches the binary

- **WHEN** the validation-parity contract rows run a delta whose only orphan
  requirement sits inside an HTML comment above the first section, on the
  delegated and the never-delegated lane
- **THEN** `cospec validate --strict` and `cospec archive` accept it, exactly as
  the pinned binary's `validate --strict` and `archive` do
