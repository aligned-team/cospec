# Spec Delta

## ADDED Requirements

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

Every Bun runtime cospec starts, piped or a terminal handover, SHALL receive
`--no-env-file`, `--config=<an empty bunfig cospec writes>` and `--no-install`
after the preload pairs, so the wrapped binary behaves as the OpenSpec binary
does under Node, which reads neither `.env` nor `bunfig.toml` and installs
nothing from a project's `.npmrc`. The values the working directory's files hold
SHALL reach no child cospec spawns, and no package SHALL be fetched from a
registry those files name.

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
- **THEN** each carries `--no-env-file`, `--config=<the empty bunfig>` and
  `--no-install` after its preload pairs

#### Scenario: The source entry carries the flags

- **WHEN** a task, script or test starts cospec from `apps/cli/src/index.ts`
- **THEN** it passes `--no-env-file`, `--config=<an empty bunfig>` and
  `--no-install` to Bun, and a project's `.env`, `bunfig.toml` and `.npmrc` have
  no effect on the run

### Requirement: A project's own OpenSpec install is the one thing the invocation directory chooses

Nothing in the directory cospec runs in SHALL choose what cospec runs, except
that a project's own `@fission-ai/openspec` install (a
`node_modules/@fission-ai/openspec` in that directory or a parent) SHALL be
resolved before the embedded copy, as cospec's documented resolution order
states. The runtime flags SHALL still apply to the Bun that runs that copy.

#### Scenario: A project copy of OpenSpec is run, with the flags

- **WHEN** a project holds `node_modules/@fission-ai/openspec` in the working
  directory or a parent and cospec runs a wrapped call there
- **THEN** that copy is the wrapped binary, and its Bun argv still carries
  `--no-env-file`, `--config=<the empty bunfig>` and `--no-install`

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

### Requirement: The wrapped call's runtime flags keep the readdir preload first

The readdir preload SHALL stay the first `--preload` on every wrapped spawn's
argv with the runtime flags present, and the flags SHALL NOT change which
preloads run or their order.

#### Scenario: The preload order survives the runtime flags

- **WHEN** cospec builds the argv of a wrapped call with a handover preload
- **THEN** the readdir preload is the first `--preload`, the handover preload
  the second, and the runtime flags follow both
