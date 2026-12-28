# Spec Delta

## MODIFIED Requirements

### Requirement: Validate --concurrency bounds the change validations

`cospec validate` SHALL validate at most N changes at once in a bulk scope and
SHALL have at most N OpenSpec runs in flight, the living specs' runs one at a
time. It SHALL validate the specs beside the changes when N is above 1, after
them when N is 1. N SHALL be `--concurrency <n>` when it parses as a positive
integer, else `OPENSPEC_CONCURRENCY` when that does, else 6. Any other value
SHALL be ignored, not refused, as the binary does. The report's item order SHALL
NOT depend on N.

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

## ADDED Requirements

### Requirement: A bulk validate asks OpenSpec for its changes in one run

In a bulk scope, `cospec validate` SHALL ask OpenSpec for two or more changes in
one run, and SHALL report for each change what an OpenSpec run for that change
alone gives. A change the one run does not answer for in that way, or every
change when that run fails, SHALL be asked for alone, one at a time. A single
change to ask for SHALL be asked for alone.

#### Scenario: One run for every change

- **WHEN** `cospec validate --all` runs over three changes OpenSpec validates
- **THEN** OpenSpec is asked for the changes in one run, passed the bound as
  `--concurrency`

#### Scenario: Each change is reported as it is alone

- **WHEN** a bulk validation answers for a change from the one run
- **THEN** that change's findings equal those of `cospec validate <change>`

#### Scenario: A change OpenSpec cannot read past is asked for alone

- **WHEN** one change holds a file OpenSpec cannot read, or has a name it reads
  as an option or a path
- **THEN** that change alone is asked for by a run of its own, and its findings
  equal those of `cospec validate <change>`

#### Scenario: A failed run falls back to one run per change

- **WHEN** the one run is refused, fails in text, is killed or answers no report
- **THEN** every change is asked for alone, one at a time, and a change's own
  failure is reported as it is today

#### Scenario: One change is asked for alone

- **WHEN** a bulk validation has one change to ask OpenSpec for, or none
- **THEN** no run for all changes starts, and one change is asked for alone
