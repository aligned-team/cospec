# Spec Delta

## MODIFIED Requirements

### Requirement: update honours its path

`cospec update [path]` SHALL regenerate the managed files of the project at
`path`, resolved against the working directory, instead of the working directory
itself, and SHALL leave the working directory untouched. An explicit path SHALL
be used as given and never walked up from. A path with no `openspec/` directory
SHALL get the same refusal `cospec update` gives in such a directory, naming the
path.

#### Scenario: Updating another project

- **WHEN** `cospec update ./other` runs from a directory whose `./other` is a
  cospec-initialised project with a drifted managed file
- **THEN** the drifted file under `./other` is regenerated, nothing outside
  `./other` changes, and the exit code is 0

#### Scenario: An explicit path is never walked up from

- **WHEN** `cospec update ./sub` runs where `./sub` has no `openspec/` but a
  parent directory does
- **THEN** the run is refused with `no openspec/ directory at` the resolved
  path, and no discovery notice or prompt appears
