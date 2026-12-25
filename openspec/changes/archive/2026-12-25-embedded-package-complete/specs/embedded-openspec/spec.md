## ADDED Requirements

### Requirement: The standalone binary resolves OpenSpec's built-in schemas

With only the embedded copy, every command SHALL resolve OpenSpec's built-in
schemas as a run with the installed package does, after the project and user
tiers. A name SHALL be read as a path under the package's `schemas/` folder; one
that climbs above the package folder SHALL find none. Exit codes and output
SHALL be the same, apart from the paths of the package files. No other
JavaScript runtime SHALL be needed.

#### Scenario: An in-flight spec-driven change is finished

- **WHEN** a compiled cospec runs `status`, `instructions`, `validate`, `apply`
  and `archive` on a `spec-driven` change, before or after `cospec init`
- **THEN** each exits and prints as a source run does, and `archive` moves the
  change and updates the main specs

#### Scenario: Schema commands on the built-in schema

- **WHEN** `templates`, `schema which`, `schema validate` or `schema fork` runs
  on `spec-driven`
- **THEN** it succeeds, every printed package path exists inside the version
  folder, and the fork equals a source run's

#### Scenario: A new spec-driven change

- **WHEN** `cospec new spec-driven <slug>`, or
  `new change --schema spec-driven`, runs
- **THEN** the change is created with `schema: spec-driven`

#### Scenario: A built-in name written another way

- **WHEN** a change or `--schema` names `./spec-driven` or
  `../schemas/spec-driven`, or `Spec-Driven` on a volume that folds case
- **THEN** every command answers as a source run does, and none exits 1 with no
  output

#### Scenario: Handover commands start with no other runtime

- **WHEN** neither `node` nor `bun` is on `PATH` and `config edit` or
  `workset open` runs
- **THEN** the editor or the tool is started

## MODIFIED Requirements

### Requirement: Embedded openspec bundle

The compiled `cospec` binary SHALL embed a single-file JS bundle of the pinned
`@fission-ai/openspec` CLI, through a static `{ type: 'file' }` import, and
every file of that package's built-in `schemas/`. Both SHALL be committed
generated assets, and the drift check SHALL compare every one with a fresh build
of the pin.

#### Scenario: Bundle is embedded in the compiled binary

- **WHEN** the standalone binary is compiled with `bun build --compile`
- **THEN** the openspec bundle is readable from the binary at runtime via its
  `$bunfs` path with no `node_modules` present on disk

#### Scenario: Stale vendored bundle fails the gate

- **WHEN** the committed vendored bundle does not match a fresh build of the
  pinned openspec version
- **THEN** the vendored-bundle drift check exits non-zero

#### Scenario: A stale vendored schema file fails the gate

- **WHEN** the committed schema texts differ from the pinned package's
  `schemas/` files
- **THEN** the vendored-bundle drift check exits non-zero and names the file

### Requirement: Embedded bundle extraction

When the embedded copy is used, cospec SHALL extract the bundle, a manifest and
the schema files to `openspec-<version>-<hash>/` under the extraction root (the
cache or the private directory), each with an atomic rename and checked against
the embedded bytes on every run. The hash SHALL cover every file and its path.
The bundle SHALL run via `process.execPath` with `BUN_BE_BUN=1`.

#### Scenario: Extraction is write-once and reused

- **WHEN** the embedded bundle has already been extracted for a version
- **THEN** a subsequent run reuses the extracted file without rewriting it

#### Scenario: Extraction post-condition holds

- **WHEN** cospec extracts the embedded bundle
- **THEN** the extracted file exists at the expected path and its bytes equal
  the embedded bundle's bytes, or the wrapped call fails

#### Scenario: A read-only cache with a good copy is used as it is

- **WHEN** the cache already holds the extracted files, is read-only, and the
  temporary directory is unusable
- **THEN** the wrapped call runs from the cache and nothing is written

#### Scenario: A changed embedded file changes the folder

- **WHEN** any embedded file, or its path in the layout, differs
- **THEN** the version folder has another name

#### Scenario: A damaged schema file is repaired

- **WHEN** an extracted schema file is missing or holds other bytes
- **THEN** the next wrapped call writes the embedded bytes again

#### Scenario: A read-only schema file is written again

- **WHEN** an extracted schema file has the embedded bytes and no owner write
  bit
- **THEN** the next wrapped call writes it again, in the cache or in the private
  directory, and uses the cache's copy as it is only when neither can take it

#### Scenario: Schemas are read inside the versioned folder only

- **WHEN** a schema is planted at `<cache>/cospec/schemas/`
- **THEN** no command lists or resolves it

### Requirement: An unusable cache directory falls back to a private temporary directory

When the file system refuses to hold the bundle, a schema file, a preload or the
empty bunfig in the cache, cospec SHALL write it to a private directory under
the temporary directory: mode 0700 on POSIX, a fresh name for every process,
removed at exit. In either place cospec SHALL check a file's bytes before it
uses the file. When both places fail, cospec SHALL say so in one message, never
as a bare errno.

#### Scenario: The cache cannot be written

- **WHEN** `XDG_CACHE_HOME` is a read-only directory, or holds a version folder
  whose bundle is missing and cannot be written, and a compiled cospec runs a
  wrapped command
- **THEN** the command exits and prints as it does with a good cache, and no
  partial file is left in the cache

#### Scenario: A file stands where the cache directory belongs

- **WHEN** a file is at `XDG_CACHE_HOME` or at its `cospec` entry
- **THEN** the wrapped command runs from the private directory

#### Scenario: Nothing is left after the run

- **WHEN** a run that used the private directory exits normally
- **THEN** that directory no longer exists

#### Scenario: Both places are unusable

- **WHEN** a command has to write the files OpenSpec runs from, and neither the
  cache nor the temporary directory can hold them
- **THEN** the command exits 1 with one line naming both paths, a reason for
  each and `XDG_CACHE_HOME`, and a command that answers errno failures under
  `--json` carries that line as its `message`
- **AND** a command that works in a temporary directory of its own, such as
  `sync-specs`, prints that line and not the errno of that directory

#### Scenario: Both places are unusable during a whole-project validate

- **WHEN** `cospec validate --all` runs with neither place writable
- **THEN** it fails with that message and reports no finding against a change

#### Scenario: A schema is forked with a read-only cache

- **WHEN** the cache is read-only and empty and `cospec schema fork spec-driven`
  runs
- **THEN** the fork is complete and the temporary directory is left empty

#### Scenario: A schema is forked from a cache whose files are read-only

- **WHEN** the cache holds every file, its folders and files are read-only, and
  `cospec schema fork spec-driven` runs
- **THEN** the fork is complete and writable, and the cache is left as it was

#### Scenario: A native command needs neither place

- **WHEN** neither place is writable and `cospec status` runs on typed changes
- **THEN** it exits 0, since it has no file to write
