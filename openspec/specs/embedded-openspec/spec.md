# embedded-openspec Specification

## Purpose

Make every install of cospec run the one OpenSpec it ships. The pinned OpenSpec
CLI is code of the compiled executable, which runs it as a second process of
itself with no node_modules, no bun, and no npm. Only its built-in schema files
are written to disk. No project or machine copy is run.

## Requirements

### Requirement: Embedded openspec bundle

The compiled `cospec` binary SHALL hold a single-file JS bundle of the pinned
`@fission-ai/openspec` CLI as a module of its own code, and the text of every
file of that package's built-in `schemas/`. Both SHALL be committed generated
assets, and the drift check SHALL compare every one with a fresh build of the
pin.

#### Scenario: Bundle is embedded in the compiled binary

- **WHEN** the standalone binary is compiled with `bun build --compile`
- **THEN** OpenSpec runs from the binary with no `node_modules` present on disk

#### Scenario: Stale vendored bundle fails the gate

- **WHEN** the committed vendored bundle does not match a fresh build of the
  pinned openspec version
- **THEN** the vendored-bundle drift check exits non-zero

#### Scenario: A stale vendored schema file fails the gate

- **WHEN** the committed schema texts differ from the pinned package's
  `schemas/` files
- **THEN** the vendored-bundle drift check exits non-zero and names the file

### Requirement: Built-in schema extraction

When OpenSpec asks for its built-in schemas, cospec SHALL write them to
`openspec-<version>-<hash>/schemas/` under the extraction root (the cache or the
private directory), each with an atomic rename and checked against the embedded
bytes on every run. The hash SHALL cover every file and its path. Nothing else
of OpenSpec SHALL be written.

#### Scenario: Extraction is write-once and reused

- **WHEN** the schema files have already been extracted for a version
- **THEN** a subsequent run reuses them without rewriting them

#### Scenario: Extraction post-condition holds

- **WHEN** cospec extracts the schema files
- **THEN** each exists at the expected path and its bytes equal the embedded
  bytes, or the wrapped call fails

#### Scenario: A read-only cache with a good copy is used as it is

- **WHEN** the cache already holds the extracted files, is read-only, and the
  temporary directory is unusable
- **THEN** the wrapped call reads them from the cache and nothing is written

#### Scenario: A changed embedded file changes the folder

- **WHEN** any embedded file, or its path in the layout, differs
- **THEN** the version folder has another name

#### Scenario: A damaged schema file is repaired

- **WHEN** an extracted schema file is missing or holds other bytes
- **THEN** the next call that asks for the schemas writes the embedded bytes
  again

#### Scenario: A read-only schema file is written again

- **WHEN** an extracted schema file has the embedded bytes and no owner write
  bit
- **THEN** the next call that asks for the schemas writes it again, in the cache
  or in the private directory, and uses the cache's copy as it is only when
  neither can take it

#### Scenario: Schemas are read inside the versioned folder only

- **WHEN** a schema is planted at `<cache>/cospec/schemas/`
- **THEN** no command lists or resolves it

### Requirement: Wrapped calls list directories in Node's order

Every wrapped openspec call, piped or a terminal handover, SHALL load a readdir
preload module before OpenSpec, that returns a non-recursive directory listing
in the order Node returns it: sorted by the bytes of each name, except on
Windows, where Node does not sort and the preload SHALL change nothing. A
contract row SHALL fail a pinned dist that lists a directory through an API the
preload does not cover.

#### Scenario: Available changes are listed as upstream lists them

- **WHEN** the filesystem returns a project's change directories out of byte
  order and `cospec instructions` runs without a change
- **THEN** its `Available changes` lines, and the exit code, are byte-identical
  to the pinned binary's under Node

#### Scenario: Every wrapped spawn carries the preload first

- **WHEN** cospec spawns the wrapped OpenSpec, piped or as a terminal handover
- **THEN** the listings are ordered before any module of OpenSpec is loaded, and
  the call fails if they are not

#### Scenario: The preload covers a project copy and the embedded bundle

- **WHEN** a wrapped call runs in a project that holds a copy of OpenSpec, or in
  one that holds none
- **THEN** the embedded bundle runs with ordered listings either way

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

### Requirement: Glob port follows the pin's glob stack

`core/glob.ts` SHALL match artifact paths as the pinned binary does. Since
1.15.0 the pin resolves globs through `tinyglobby`, `picomatch`, and
`brace-expansion` instead of `fast-glob`, so cospec's exact glob devDependencies
SHALL be the versions the pin resolves, and `test/contract/glob.test.ts` SHALL
agree with the binary.

#### Scenario: Glob differential

- **WHEN** `test/contract/glob.test.ts` runs at the pinned version
- **THEN** every pattern in its matrix matches the same paths in cospec and in
  the binary

### Requirement: The compiled binary autoloads nothing from the working directory

Every `bun build --compile` invocation that produces a cospec binary SHALL pass
`--no-compile-autoload-dotenv`, `--no-compile-autoload-bunfig`,
`--no-compile-autoload-tsconfig` and `--no-compile-autoload-package-json`, so a
compiled cospec's process environment and configuration are exactly what the
invoking shell passed. A static test SHALL fail on any compile invocation in the
build and release scripts, workflows and tests that omits one.

#### Scenario: A project's .env does not reach the compiled binary

- **WHEN** a compiled cospec runs in a project whose `.env` sets
  `XDG_CONFIG_HOME` and an opt-out switch
- **THEN** `cospec config path` prints the path for the shell's environment, and
  the opt-out switch is not on

#### Scenario: A project's bunfig.toml does not run code in the compiled binary

- **WHEN** a compiled cospec runs in a project whose `bunfig.toml` has a
  `preload` that writes a marker file
- **THEN** no marker file is written, by cospec or by the wrapped binary it
  starts

#### Scenario: A new compile target cannot drop the flags

- **WHEN** a build script, workflow or test compiles cospec with a
  `bun build --compile` invocation that lacks one of the four flags
- **THEN** the static test over those files fails and names the file

### Requirement: Every Bun runtime cospec starts autoloads nothing from the working directory

Every Bun runtime cospec starts, piped or a terminal handover, SHALL read no
`.env`, `bunfig.toml`, `tsconfig.json` or `jsconfig.json` of the working
directory and SHALL receive neither `BUN_OPTIONS` nor `BUN_INSPECT_PRELOAD`. It
SHALL fetch no package from a registry its `.npmrc` names, and the values those
files hold SHALL reach no child cospec spawns. The compile flags cover a
compiled cospec; a source run passes the four runtime flags.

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

- **WHEN** a source run builds the argv of a piped wrapped call, a `config`
  handover or a `workset open` handover
- **THEN** each carries `--no-env-file`, `--config=<an empty bunfig>`,
  `--no-install` and `--tsconfig-override=<an empty tsconfig>` ahead of the
  entry, and a compiled cospec's argv carries none, the compile flags covering
  it

#### Scenario: The source entry carries the flags

- **WHEN** a task, script or test starts cospec from `apps/cli/src/index.ts`
- **THEN** it passes `--no-env-file`, `--config=<an empty bunfig>`,
  `--no-install` and `--tsconfig-override=<an empty tsconfig>` to Bun, and the
  run reads no `.env`, `bunfig.toml`, `.npmrc` or `tsconfig.json` of the
  project. `packages/bench`, which this change does not edit, passes the first
  three

### Requirement: Running the npm launcher directly under Bun is outside the guarantee

cospec SHALL NOT claim that a project's `.env` and `bunfig.toml` are ignored
when the npm launcher is started by Bun itself (`bun path/to/cospec.js`, and the
other starts that choose Bun as the launcher's runtime): Bun loads them before
the launcher's first line, which no cospec code can precede. cospec SHALL add no
warning and no scrub for it.

#### Scenario: What is and is not guaranteed for `bun cospec.js`

- **WHEN** a user runs `bun path/to/cospec.js` in a project with a `.env` or a
  preloading `bunfig.toml`
- **THEN** Bun has loaded both before the launcher runs and the launcher hands
  the resulting environment on, and cospec guarantees nothing about it; the same
  user running the launcher under Node, or the compiled binary, gets the
  guarantee of the requirements above

### Requirement: Every bundled module is resolved at build time

The compiled `cospec` binary, OpenSpec's code in it included, SHALL carry every
module it loads, resolved when it is built. It SHALL look no module up while it
runs, except a Node builtin. Which module loads SHALL NOT depend on the working
directory, a parent of it, or the cache directory.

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

- **WHEN** the code of cospec or of the OpenSpec bundle holds a lookup that is
  not a builtin's, other than inside a string that the program turns into code
  or into a member name while it runs
- **THEN** the unit test over that code fails and names it, and
  `mise run vendor:openspec` fails for the OpenSpec bundle

### Requirement: Files handed to the Bun runtime are named by absolute path

cospec SHALL name every file it hands a Bun runtime, the source entry and the
empty bunfig and tsconfig of a source run, by an absolute path, so that none is
read as a package name. It SHALL name the cache and temporary directories it
hands the OpenSpec entry by absolute paths. A source run SHALL start that entry
with Bun's transpiler cache off and give the variable back before OpenSpec runs,
so that the runtime places no file under the entry's working directory.

#### Scenario: A relative cache directory

- **WHEN** `XDG_CACHE_HOME` is a relative path and a command runs with `--cwd`,
  in a compiled cospec or in one run from source
- **THEN** the schema files are written under that path as resolved from the
  invocation directory, and nothing is written in the `--cwd` directory

### Requirement: An unusable cache directory falls back to a private temporary directory

When the file system refuses to hold a schema file in the cache, cospec SHALL
write the schema files to a private directory under the temporary directory:
mode 0700 on POSIX, a fresh name for every process, removed at exit. In either
place cospec SHALL check a file's bytes before it uses the file. When both
places fail, cospec SHALL say so in one message, never as a bare errno.

#### Scenario: The cache cannot be written

- **WHEN** `XDG_CACHE_HOME` is a read-only directory, or holds a version folder
  where a schema file is missing and cannot be written, and a compiled cospec
  runs a command that needs the built-in schemas
- **THEN** the command exits and prints as it does with a good cache, and no
  partial file is left in the cache

#### Scenario: A file stands where the cache directory belongs

- **WHEN** a file is at `XDG_CACHE_HOME` or at its `cospec` entry
- **THEN** a command that needs the built-in schemas runs from the private
  directory

#### Scenario: Nothing is left after the run

- **WHEN** a run that used the private directory exits normally
- **THEN** that directory no longer exists

#### Scenario: Both places are unusable

- **WHEN** a command needs the built-in schema files, and neither the cache nor
  the temporary directory can hold them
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

### Requirement: OpenSpec runs inside the cospec executable

OpenSpec's code SHALL be compiled into the cospec executable. cospec SHALL run
it as a second process of itself, started with a hidden first argument, that
runs OpenSpec's CLI and no cospec command. No file of OpenSpec's code SHALL be
written to disk, and no plain Bun SHALL be started. Every compile of cospec
SHALL pass `--splitting`.

#### Scenario: A wrapped call writes no code

- **WHEN** a compiled cospec runs a wrapped command
- **THEN** it starts its own executable, and writes no script, preload, bunfig
  or tsconfig to the cache or the temporary directory

#### Scenario: A command that needs no schema path writes nothing

- **WHEN** `config path`, `workset list`, `store list`, `context` or `list` with
  no change runs
- **THEN** the cache directory gets no file, and `config path` exits 0 when
  neither the cache nor the temporary directory can be written

#### Scenario: A schema command writes the schema files only

- **WHEN** `cospec schemas` runs with an empty cache
- **THEN** the cache holds `openspec-<version>-<hash>/schemas/` and nothing else
  of OpenSpec's

#### Scenario: An older version folder is left alone

- **WHEN** the cache holds an `openspec-<version>-<hash>` folder of an earlier
  cospec and a command writes the schema files
- **THEN** that folder is left byte for byte

#### Scenario: A compile without splitting is refused

- **WHEN** a build script, workflow or test compiles cospec without
  `--splitting`
- **THEN** the static test over those files fails and names the file

### Requirement: Only cospec starts the OpenSpec entry

The OpenSpec entry SHALL run only for a marker that cospec sets for that one
spawn, naming the starting process, which SHALL be the entry's parent. The
marker SHALL be removed from the environment before anything of OpenSpec runs.
Without it the hidden argument SHALL be an unknown command, and a program
OpenSpec starts SHALL find a normal cospec.

#### Scenario: The hidden argument typed by a person

- **WHEN** a person runs `cospec __openspec list`
- **THEN** cospec answers an unknown command and exits 1

#### Scenario: A marker of another process

- **WHEN** the marker is set, does not name the process's parent or is not JSON,
  and `cospec __openspec list` or `cospec list` runs
- **THEN** the first is an unknown command and the second answers as without the
  marker

#### Scenario: A cospec that OpenSpec's programs start

- **WHEN** `cospec version` is run by the editor of `config edit`, by a git hook
  of `store setup --init-git` or by the tool of `workset open`
- **THEN** it answers as cospec, and its environment holds neither the marker
  nor `BUN_BE_BUN`

### Requirement: The npm launcher ends as its binary ends

The npm launcher SHALL wait for the platform binary and end as it ends: with its
exit code, or, except on Windows, by the signal that ended it when the runtime
names that signal. Where it cannot end by that signal it SHALL exit 1 without
waiting. While the binary runs it SHALL NOT end on SIGINT, nor, except on
Windows, on SIGQUIT, SIGHUP or SIGTERM. It SHALL pass SIGTERM and SIGHUP on to
the binary, except on Windows, and no other signal.

#### Scenario: A signal the binary handles

- **WHEN** SIGINT, SIGQUIT, SIGHUP or SIGTERM reaches the process group, on
  macOS or Linux, and the binary handles it and exits with a code
- **THEN** the launcher ends after the binary, with that code

#### Scenario: A binary that dies of a signal

- **WHEN** the binary is ended by a signal it does not handle and the runtime
  names, on macOS or Linux
- **THEN** the launcher ends by the same signal, or with exit 1 for a signal the
  runtime ignores (Node ignores SIGPIPE) or cannot send

#### Scenario: A launcher that is PID 1

- **WHEN** the launcher is PID 1, as in a container with no init, and the binary
  is ended by a signal the runtime names
- **THEN** the launcher sends itself no signal and exits 1

#### Scenario: A keyboard signal is not passed on

- **WHEN** SIGINT or SIGQUIT reaches the launcher's process alone while the
  binary runs
- **THEN** the binary gets no signal and the launcher goes on waiting for it

#### Scenario: A keyboard signal before the binary starts

- **WHEN** SIGINT or SIGQUIT reaches the launcher before it starts the binary,
  on macOS or Linux
- **THEN** the launcher ends by that signal and the run does not go on

#### Scenario: A SIGTERM or SIGHUP to the launcher alone reaches the binary

- **WHEN** SIGTERM or SIGHUP reaches the launcher's process alone, on macOS or
  Linux, while the binary starts or runs
- **THEN** the binary gets that signal

#### Scenario: A binary that cannot be started

- **WHEN** the runtime cannot start the platform binary, as with one that is not
  executable or names no interpreter, under Node, Deno or Bun
- **THEN** stderr is one `cospec: failed to launch <path>: …` line and the
  launcher exits 1
