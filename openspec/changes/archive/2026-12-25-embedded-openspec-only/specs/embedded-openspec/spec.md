## ADDED Requirements

### Requirement: cospec runs only the OpenSpec it ships

Every wrapped OpenSpec call, piped or a terminal handover, SHALL run the
embedded copy, which is the pin, from every install (npm, npx, bunx, standalone,
mise, Nix) and from a source run. Nothing in the working directory, a parent of
it, the executable's directory, a `node_modules` folder or the environment SHALL
choose another copy. One function SHALL resolve and start it.

#### Scenario: A project holds its own OpenSpec

- **WHEN** a project, or a parent directory, holds
  `node_modules/@fission-ai/openspec` at 1.16.0 or 2.0.0 and cospec runs any
  command there
- **THEN** the command prints and exits as in a project that holds none, and the
  project's copy is neither started nor read

#### Scenario: OpenSpec is installed beside cospec

- **WHEN** cospec runs through the npm launcher and an OpenSpec package is
  installed in the same `node_modules`, or `NODE_PATH` names a folder that holds
  one
- **THEN** the embedded copy runs

#### Scenario: The old drift setting is set

- **WHEN** `COSPEC_ALLOW_OPENSPEC_DRIFT=1` is set
- **THEN** it has no effect

#### Scenario: Every call keeps the wrapped-call discipline

- **WHEN** cospec makes a piped wrapped call
- **THEN** it declares the call's exit codes, stdout deny-list and observable
  post-condition

#### Scenario: A terminal handover

- **WHEN** `cospec config edit` runs in a project that holds its own OpenSpec
- **THEN** the embedded copy takes the terminal

#### Scenario: The working directory's tsconfig is not read

- **WHEN** the working directory, or a parent of it, has a `tsconfig.json` or
  `jsconfig.json` and cospec runs any command there, from a compiled binary or
  from source
- **THEN** the wrapped runtime reads neither, and the command answers as without
  the file

#### Scenario: The two Bun variables are withheld

- **WHEN** `BUN_OPTIONS` or `BUN_INSPECT_PRELOAD` is set and a compiled cospec
  runs a wrapped call, piped or a terminal handover
- **THEN** the wrapped Bun receives neither

#### Scenario: A source run

- **WHEN** cospec runs from `apps/cli/src/index.ts`, as every test does
- **THEN** it runs the committed bundle, so a stale one fails the contract suite

#### Scenario: Doctor has no finding about a copy or its version

- **WHEN** `cospec doctor` runs, in a project with or without its own OpenSpec
- **THEN** it reports neither an `openspec-resolve` nor an `openspec-version`
  finding, and extracts nothing for one

### Requirement: An npm install of cospec carries no OpenSpec

`@aligned-team/cospec` SHALL declare no runtime `dependencies`.
`@fission-ai/openspec` SHALL be a devDependency at the pin, for the tests that
compare cospec with it and for the task that vendors the bundle.

#### Scenario: The packed package is installed

- **WHEN** the tarball of `@aligned-team/cospec` is installed in an empty
  project
- **THEN** only packages of the `@aligned-team` scope are installed

### Requirement: npm installs declare the launcher's Node floor

`apps/cli/package.json`'s `engines.node` SHALL be `>=22.12.0`, the Node that
starts the npm launcher. It SHALL NOT follow the floor of the pinned OpenSpec
package, which an npm install does not carry. The tests-only `mise.toml` Node
pin SHALL satisfy it and the pinned package's own floor, because contract rows
run that package under Node. The standalone binary, mise and Nix installs need
no Node.

#### Scenario: The floors are read

- **WHEN** the engines-floor test reads `apps/cli/package.json`, `mise.toml` and
  the pinned package's `package.json`
- **THEN** cospec's floor is `>=22.12.0`, and the `node` pin satisfies it and
  the pinned package's floor

## MODIFIED Requirements

### Requirement: Embedded bundle extraction

For a wrapped call cospec SHALL extract the bundle, a manifest and the schema
files to `openspec-<version>-<hash>/` under the extraction root (the cache or
the private directory), each with an atomic rename and checked against the
embedded bytes on every run. The hash SHALL cover every file and its path. The
bundle SHALL run via `process.execPath` with `BUN_BE_BUN=1`.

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

### Requirement: Wrapped calls list directories in Node's order

Every wrapped openspec call, piped or a terminal handover, SHALL run behind a
readdir preload, first on the argv, that returns a non-recursive directory
listing in the order Node returns it: sorted by the bytes of each name, except
on Windows, where Node does not sort and the preload SHALL change nothing. A
contract row SHALL fail a pinned dist that lists a directory through an API the
preload does not cover.

#### Scenario: Available changes are listed as upstream lists them

- **WHEN** the filesystem returns a project's change directories out of byte
  order and `cospec instructions` runs without a change
- **THEN** its `Available changes` lines, and the exit code, are byte-identical
  to the pinned binary's under Node

#### Scenario: Every wrapped spawn carries the preload first

- **WHEN** cospec spawns the wrapped binary, piped or as a terminal handover
- **THEN** the readdir preload is the first `--preload` on the argv, ahead of
  the handover preload where there is one

#### Scenario: The preload covers a project copy and the embedded bundle

- **WHEN** a wrapped call runs in a project that holds a copy of OpenSpec, or in
  one that holds none
- **THEN** the embedded bundle runs behind the readdir preload either way

#### Scenario: The preload reaches every import form the pinned dist uses

- **WHEN** the binary lists a directory through `fs.readdirSync`, callback
  `fs.readdir` or `fs.promises.readdir`, imported through the `node:fs` or `fs`
  namespace, `promises`, or `node:fs/promises`
- **THEN** the entries, as names, `Dirent`s or buffers, come back sorted by the
  bytes of each name

#### Scenario: Windows listings are left unchanged

- **WHEN** a wrapped call runs on Windows
- **THEN** the preload changes no listing

#### Scenario: A dist that lists directories another way fails the contract suite

- **WHEN** the pinned dist calls `opendir`, a recursive `readdir`, or `fs.glob`
- **THEN** the contract row that enumerates the dist's directory listings fails

### Requirement: OpenSpec 1.17.0 pin

The dev/CI pin and the embedded bundle SHALL be `@fission-ai/openspec` 1.17.0,
with `PINNED_OPENSPEC_VERSION` equal to it, and it is the only version cospec
runs. The contract, reachability, remedy-enumeration, key-oracle, and
optional-workflow differential suites SHALL pass against that pin with
`parity-pending.yaml` empty, and each upstream-init capture SHALL be the 1.17.0
binary's own `init --tools <id>` output.

#### Scenario: Pin agreement

- **WHEN** the version tripwire and `mise run vendor:openspec:check` run
- **THEN** `package.json`, `mise.toml`, `mise.lock`, `PINNED_OPENSPEC_VERSION`,
  `THIRD-PARTY-LICENSES.md` and the vendored bundle all name 1.17.0 and
  `vendor:openspec:check` reports no drift

#### Scenario: No pending surfaces

- **WHEN** the reachability test runs against the 1.17.0 dist
- **THEN** every command, flag, tool id and workflow resolves to the command
  table, an alias, or a named exception, and `parity-pending.yaml` is `[]`

#### Scenario: Upstream-init captures come from the pinned binary

- **WHEN** `test/contract/upstream-init-fixtures.test.ts` runs without
  `COSPEC_FIXTURE_WRITE`
- **THEN** each of the 53 captures under `test/fixtures/upstream-init/` equals
  the 1.17.0 binary's output for its tool ids, version and hashes included

#### Scenario: Update-only remedy lines are classified as never relayed

- **WHEN** `test/contract/remedy-enumeration.test.ts` reads the 1.17.0 dist
- **THEN** `core/update.js`'s `openspec update --force` line and
  `core/command-surface.js`'s `Switch now: openspec config set delivery skills`
  line are each listed in `remedy-sources.ts` as never relayed, because cospec
  never spawns upstream's `update`, and neither has a `remedies.ts` entry

### Requirement: Every bundled module is resolved at build time

The compiled `cospec` binary and the OpenSpec bundle it embeds SHALL carry every
module they load, resolved when they are built. Neither SHALL look a module up
while it runs, except a Node builtin. Which module loads SHALL NOT depend on the
working directory, a parent of it, or the cache directory.

#### Scenario: A module of the same name in the working directory

- **WHEN** a compiled cospec runs `list`, `doctor` or a wrapped command in a
  project whose `node_modules` holds packages named like the bundled ones, or in
  a directory below it
- **THEN** only the bundled modules load and the command exits as it does
  without them

#### Scenario: The cache directory is inside the project

- **WHEN** `XDG_CACHE_HOME` is inside that project
- **THEN** the wrapped binary loads only the modules it carries, and
  `cospec config edit` starts the editor

#### Scenario: A dependency bump leaves a lookup for run time

- **WHEN** the code of either bundle holds a lookup that is not a builtin's,
  other than inside a string that the program turns into code or into a member
  name while it runs
- **THEN** the unit test over both bundles fails and names it, and
  `mise run vendor:openspec` fails for the OpenSpec bundle

### Requirement: The standalone binary resolves OpenSpec's built-in schemas

Every command SHALL resolve OpenSpec's built-in schemas from the embedded copy,
as the OpenSpec binary does from its own package, after the project and user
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

### Requirement: Every Bun runtime cospec starts autoloads nothing from the working directory

Every Bun runtime cospec starts, piped or a terminal handover, SHALL receive
`--no-env-file`, `--config=<an empty bunfig>`, `--no-install` and
`--tsconfig-override=<an empty tsconfig>` after the preload pairs, and neither
`BUN_OPTIONS` nor `BUN_INSPECT_PRELOAD`. It SHALL read no `.env`, `bunfig.toml`,
`tsconfig.json` or `jsconfig.json` of the working directory, SHALL fetch no
package from a registry its `.npmrc` names, and the values those files hold
SHALL reach no child cospec spawns.

#### Scenario: The wrapped binary does not see a project's .env

- **WHEN** a project's `.env` sets `XDG_CONFIG_HOME` and cospec runs a wrapped
  passthrough there
- **THEN** its output is byte-identical to the pinned binary's under Node run in
  the same directory with the same environment

#### Scenario: A child of cospec does not see a project's .env

- **WHEN** a project's `.env` sets `GIT_CONFIG_COUNT` and a variable the wrapped
  binary reads, and cospec runs a command that spawns `git`
- **THEN** a logging `git` on `PATH` records neither variable in its environment

#### Scenario: A project's .npmrc registry is never asked

- **WHEN** a project's `.npmrc` names a registry that serves a `picomatch`
  package whose code writes a marker file, and a compiled cospec runs a wrapped
  passthrough there
- **THEN** the registry receives no request, no marker file is written, and no
  Bun install cache is created

#### Scenario: Every Bun argv carries the flags

- **WHEN** cospec builds the argv of a piped wrapped call, a `config` handover
  or a `workset open` handover
- **THEN** each carries `--no-env-file`, `--config=<the empty bunfig>`,
  `--no-install` and `--tsconfig-override=<the empty tsconfig>` after its
  preload pairs

#### Scenario: The source entry carries the flags

- **WHEN** a task, script or test starts cospec from `apps/cli/src/index.ts`
- **THEN** it passes `--no-env-file`, `--config=<an empty bunfig>`,
  `--no-install` and `--tsconfig-override=<an empty tsconfig>` to Bun, and the
  run reads no `.env`, `bunfig.toml`, `.npmrc` or `tsconfig.json` of the
  project. `packages/bench`, which this change does not edit, passes the first
  three

## REMOVED Requirements

### Requirement: Wrapped-openspec resolution order

**Reason**: There is no order any more. cospec runs its embedded copy and never
looks for another, so no version has to be checked.

**Migration**: None for most projects. A repository that installed its own
`@fission-ai/openspec` now gets the pinned version, and can remove that package.
`COSPEC_ALLOW_OPENSPEC_DRIFT` has no effect. See "cospec runs only the OpenSpec
it ships".

### Requirement: npm installs declare the wrapped package's Node floor

**Reason**: npm no longer installs `@fission-ai/openspec` with cospec, so its
floor does not bind an npm install.

**Migration**: The published floor stays `>=22.12.0`. See "npm installs declare
the launcher's Node floor".

### Requirement: A project's own OpenSpec install is the one thing the invocation directory chooses

**Reason**: The exception is gone: nothing in the invocation directory chooses
what cospec runs.

**Migration**: See "cospec runs only the OpenSpec it ships".
