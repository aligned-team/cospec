## MODIFIED Requirements

### Requirement: Scenario-preservation archive gate

`cospec archive` SHALL run an explicit `archive/scenario-preservation` step
before `openspec archive`, for specs-bearing changes. Each `## MODIFIED` block's
scenarios SHALL be compared with the living requirement's, found by shared
recursive spec discovery and read by cospec's BOM-, CRLF-, comment- and
fence-aware parser. It SHALL refuse with exit 1 when a living scenario name is
unmatched (case-sensitive, counted with multiplicity) or the count drops. No
annotation SHALL excuse a drop.

#### Scenario: Dropped scenario refuses archive

- **WHEN** a MODIFIED delta reduces a requirement's scenario count below the
  living spec's
- **THEN** `cospec archive` refuses with exit 1 before delegating

#### Scenario: Matched removal is allowed

- **WHEN** a requirement's scenarios disappear because the whole requirement is
  dropped through a `## REMOVED` operation, so no MODIFIED operation names it
- **THEN** the `archive/scenario-preservation` step does not apply to that
  requirement and passes, while a delta that both REMOVEs and ADDs the same
  requirement name is refused by the wrapped binary itself

#### Scenario: Refusal precedes a green openspec archive

- **WHEN** a scenario-thinning delta is archived, which OpenSpec 1.0.0 to 1.7.x
  merged with exit 0
- **THEN** cospec refuses before it starts the wrapped archive, and a contract
  test against the pinned binary asserts this refusal

#### Scenario: Gate resolves a nested capability correctly

- **WHEN** a MODIFIED delta lives at `specs/<area>/<capability>/spec.md` and
  thins a scenario
- **THEN** the gate compares against the living `<capability>` spec and refuses
  with exit 1, rather than finding no living spec and passing

#### Scenario: Fenced and commented headers do not fake preservation

- **WHEN** a MODIFIED delta's only remaining `#### Scenario:` headers sit inside
  a code fence or an HTML comment
- **THEN** the gate counts them as absent and refuses, rather than treating the
  requirement's scenarios as preserved

#### Scenario: Upstream's own check is not double-reported

- **WHEN** the wrapped binary also reports the same scenario loss for the same
  file
- **THEN** cospec's refusal is the one the user sees, and the delegated
  duplicate is suppressed in the merged report

#### Scenario: Same-count name swap refuses archive

- **WHEN** a MODIFIED delta replaces one scenario's name with a different name,
  leaving the scenario count unchanged
- **THEN** the gate refuses with exit 1 and names the dropped scenario

#### Scenario: Duplicate scenario names are counted, not deduped

- **WHEN** the living requirement carries one scenario name twice and the
  MODIFIED delta carries it once
- **THEN** the gate reports exactly one missing scenario and refuses

#### Scenario: A case-only scenario rename is a drop

- **WHEN** a MODIFIED delta renames a scenario only by letter case
- **THEN** the gate treats the original name as missing and refuses

#### Scenario: A hollowed-out scenario is still a drop

- **WHEN** a MODIFIED delta keeps a living scenario's header but removes its
  body, leaving a bare `#### Scenario: Foo` line
- **THEN** the gate counts `Foo` as missing and refuses with exit 1, rather than
  crediting the empty header as preservation

#### Scenario: A bodyless living scenario is not a phantom loss

- **WHEN** the living spec carries a bodyless `#### Scenario: Foo` header that
  the MODIFIED delta does not repeat
- **THEN** the gate does not report a loss, matching the wrapped binary, rather
  than refusing an archive the binary accepts

#### Scenario: A bodyless header is no scenario on either side

- **WHEN** a `#### ` header has no non-blank line before the next header or the
  end of input, in the delta block or in the living requirement
- **THEN** the gate does not count it as a scenario on that side

#### Scenario: A removal note excuses nothing

- **WHEN** a MODIFIED block drops a living scenario and carries a
  `Scenario removed:` note or any other annotation about it
- **THEN** the gate still refuses with exit 1

#### Scenario: cospec's gate runs ahead of the binary's own check

- **WHEN** a scenario-dropping delta is archived, which the wrapped binary's own
  overlapping check would refuse too
- **THEN** cospec's gate still runs first and refuses with cospec's own message
  and rule id

### Requirement: Archive target verification uses the local date

`cospec archive`'s post-delegation move check SHALL derive the expected archive
directory name from the **local** date the wrapped binary stamps, not a UTC
date. It SHALL accept both forms: `YYYY-MM-DD-<id>` and, for an id already
prefixed `YYYY-MM-DD-`, the id verbatim, as the pinned binary writes it. A
successful archive SHALL never be reported as a failure over a date or prefix
mismatch.

#### Scenario: Archive succeeds in a timezone ahead of UTC

- **WHEN** `cospec archive` runs late in the local day in a timezone ahead of
  UTC, so the local date and the UTC date differ
- **THEN** cospec finds the archived directory the wrapped binary created and
  reports success

#### Scenario: Both archive directory forms are accepted

- **WHEN** the wrapped binary produces either `YYYY-MM-DD-<id>` or an
  already-date-prefixed `<id>` verbatim
- **THEN** the post-move verification recognises the directory in both cases

#### Scenario: A genuinely missing move still fails

- **WHEN** the change directory was not moved into `openspec/changes/archive/`
- **THEN** cospec still reports the archive as failed, on the filesystem
  post-condition rather than the wrapped exit code
