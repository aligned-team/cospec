# Spec Delta

## MODIFIED Requirements

### Requirement: Validate --concurrency bounds the change validations

`cospec validate` SHALL run at most N validations at once in a bulk scope, the
living specs together counting as one, their OpenSpec runs one at a time. It
SHALL validate the specs beside the changes when N is above 1, after them when N
is 1. N SHALL be `--concurrency <n>` when it parses as a positive integer, else
`OPENSPEC_CONCURRENCY` when that does, else 6. Any other value SHALL be ignored,
not refused, as the binary does. The report's item order SHALL NOT depend on N.

#### Scenario: The bound holds

- **WHEN** a bulk validation of eight changes runs with `--concurrency 2`
- **THEN** no more than two change validations are ever in flight, and the
  report equals the report of the same run with `--concurrency 8`

#### Scenario: A bad value falls back

- **WHEN** `cospec validate --all --concurrency abc` runs with
  `OPENSPEC_CONCURRENCY=3`
- **THEN** the run is bounded at three and exits as an unbounded run would

#### Scenario: The specs are validated beside the changes

- **WHEN** `cospec validate --all` runs over changes and specs with N above 1
- **THEN** the specs' run starts before the changes' runs have ended, no more
  than N runs are in flight, and the report lists the changes, then the specs

#### Scenario: A failed change is the answer

- **WHEN** a change's validation fails the command while the specs' run is in
  flight
- **THEN** the change's error is printed, no further run starts, and the command
  ends with no OpenSpec run left
