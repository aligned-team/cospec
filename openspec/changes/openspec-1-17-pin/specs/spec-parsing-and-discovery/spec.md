# Spec Delta

## MODIFIED Requirements

### Requirement: Orphaned requirement blocks are reported

cospec SHALL report a `### Requirement:` block that sits outside all four delta
sections — before the first `## ` header, or under a section that is not
`ADDED`, `MODIFIED`, `REMOVED` or `RENAMED Requirements` — instead of discarding
it silently. The diagnostic SHALL carry rule id `deltas/orphaned-requirement` at
WARNING level, naming the requirement and its line, because archived changes
written before the current delta format legally carry this shape.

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

- **WHEN** a delta's only defect is an orphaned requirement block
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
