## MODIFIED Requirements

### Requirement: Sync-specs merges a change's delta specs without archiving it

`cospec sync-specs <change>` SHALL, in order, stopping at the first refusal with
the real tree untouched: resolve as archive does; run archive's revalidation and
scenario-preservation gate; run the binary's `archive <change> -y` on a scratch
copy; copy back only what that run changed; verify on disk. The change SHALL
stay active and byte-identical, nothing written under
`openspec/changes/archive/`. The required-artifacts gate, the tasks gate and
`archive/verification-incomplete` SHALL NOT run.

#### Scenario: A MODIFIED delta is synced and the change stays active

- **WHEN** `cospec sync-specs add-widget` runs on a change whose delta MODIFIES
  `Widget rendering`, keeping every living scenario
- **THEN** `openspec/specs/widgets/spec.md` carries the modified requirement,
  `openspec/changes/add-widget/` is unchanged, and the command exits 0

#### Scenario: A scenario-dropping MODIFIED is refused before any write

- **WHEN** the delta's MODIFIED block omits a scenario the living requirement
  has
- **THEN** the command prints the `archive/scenario-preservation` refusal, exits
  1, and no file under `openspec/` changes

#### Scenario: Resolution and pre-merge checks refuse as archive does

- **WHEN** `cospec sync-specs` targets a namespace folder, or a change that
  fails the archive-precondition validation `cospec archive` runs or the shared
  scenario-preservation helper
- **THEN** it refuses with the binary's namespace-folder explanation, or prints
  the same report or gate message archive prints, and exits 1

#### Scenario: Only the run's own changes are copied back and verified

- **WHEN** the scratch run succeeds
- **THEN** only the files it created, changed or deleted are copied into the
  real `openspec/specs/`, a directory it left empty is pruned there, and the
  command verifies on disk that every copied file's bytes equal the scratch
  file's, every deleted file is absent, and no other file under
  `openspec/specs/` changed

#### Scenario: A change archive refuses as unwritten is still synced

- **WHEN** `cospec sync-specs` runs on a stamped `feat` change that has a valid
  delta but no `proposal.md` and no `tasks.md`
- **THEN** it merges the delta and exits 0, the change stays active, and
  `cospec archive` still refuses it, naming both files
