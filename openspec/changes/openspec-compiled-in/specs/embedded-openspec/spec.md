## ADDED Requirements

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

## RENAMED Requirements

- FROM: `### Requirement: Embedded bundle extraction`
- TO: `### Requirement: Built-in schema extraction`

## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: The wrapped call's runtime flags keep the readdir preload first

**Reason:** The OpenSpec entry is code of the executable, so its argv has no
preload and, when compiled, no runtime flag to order.

**Migration:** "Wrapped calls list directories in Node's order" requires the
readdir preload module to load before OpenSpec.
