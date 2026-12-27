# cospec-shell-completion Specification

## Purpose

cospec ships completion for the binary users actually type, generated from its
own exported `COMMANDS` table and `GLOBAL_OPTIONS` rather than passed through
from OpenSpec — upstream's installer would write a completion function for the
`openspec` binary into the user's rc file, permanently instructing a dotfile to
call the bare binary this repo forbids.
`cospec completion [bash|zsh|fish|powershell]` prints to stdout only and writes
nothing. `cospec completion install` and `uninstall` are the only writers: they
touch cospec's own script and its own rc block, under cospec's own names and
markers, so they never touch an OpenSpec install. Both detect an omitted shell
from `$SHELL`, or PowerShell from `PSModulePath`. The hidden
`cospec __complete <changes|specs|types>` is the dynamic source behind the
generated scripts, and its failure contract — exit 1 with both streams empty —
is what keeps a failure from ever corrupting a Tab press.

## Requirements

### Requirement: Completion scripts are generated from cospec's own command table

`cospec completion [bash|zsh|fish|powershell]` and
`cospec completion generate [shell]` SHALL print a completion script for
`cospec` to stdout and exit 0, deriving every command, summary, positional
source and flag from cospec's command table and global-flag list, never the
wrapped registry. Printing SHALL have no side effects on rc files or completion
directories, and SHALL exclude hidden commands and pending flags. A flag that
parses SHALL complete, and one that completes SHALL parse.

#### Scenario: Every non-hidden command appears in each shell's script

- **WHEN** `cospec completion bash`, `cospec completion zsh`,
  `cospec completion fish`, and `cospec completion powershell` are generated
- **THEN** each script lists every non-hidden command in the table, lists no
  hidden entry, has no line where `openspec` is a command token, and per-command
  flags equal the table's handled and accepted-no-op flags for that command

#### Scenario: Generated scripts parse in their own shells

- **WHEN** each generated script is fed to its shell's syntax check
- **THEN** `bash -n`, `zsh -n`, and `fish --no-execute` all accept it without
  error, and PowerShell's own parser accepts the PowerShell script wherever
  `pwsh` is installed

#### Scenario: Generating a script writes nothing

- **WHEN** `cospec completion zsh` runs, or `cospec completion generate zsh`
- **THEN** the script is written to stdout only, and no rc file or completion
  directory on disk is created or modified

#### Scenario: A pending flag does not complete

- **WHEN** a table row marks a flag pending
- **THEN** no generated script offers that flag, and it reappears in completion
  the moment its marking changes to handled

#### Scenario: Generated scripts never invoke bare openspec

- **WHEN** any shell's script is generated
- **THEN** no line invokes bare `openspec`, while the product name "OpenSpec"
  inside a description copied from the command table is allowed as prose

#### Scenario: Only install writes into the home

- **WHEN** either printing spelling runs
- **THEN** it neither reads, writes, nor offers to modify any shell rc file or
  completions directory; writing into a user's home is the job of
  `completion install` alone

### Requirement: Completion shell resolution and its refusals

Every completion spelling given no shell SHALL detect it from the basename of
`$SHELL`, stripping a leading `-`, or resolve `powershell` when `$SHELL` is
unset and `PSModulePath` shows PowerShell, never forking to probe its parent. A
shell argument SHALL be case-insensitive. An undetectable or unsupported shell
SHALL exit 1 naming the supported shells and the explicit
`cospec completion <shell>` form. `--json` on any completion spelling SHALL exit
1 with a one-document error envelope.

#### Scenario: Shell is detected from the environment

- **WHEN** `cospec completion` runs with `SHELL=/bin/zsh`
- **THEN** the zsh script is printed and the command exits 0

#### Scenario: An unsupported shell is named, not guessed

- **WHEN** `cospec completion` runs with `SHELL=/bin/tcsh`
- **THEN** the command exits 1, names bash, zsh, fish and powershell as
  supported, and prints no script
- **AND WHEN** `cospec completion install` runs with `SHELL=/bin/tcsh`
- **THEN** it exits 1 naming the same four shells, and writes nothing

#### Scenario: JSON is refused for a shell script

- **WHEN** `cospec completion zsh --json` is invoked
- **THEN** the command exits 1 emitting exactly one JSON error document and no
  shell script

#### Scenario: PowerShell is detected when no shell variable is set

- **WHEN** `cospec completion` runs off Windows with `SHELL` unset and
  `PSModulePath` set
- **THEN** the PowerShell script is printed and the command exits 0

#### Scenario: Shell argument is case-insensitive

- **WHEN** `cospec completion ZSH` runs
- **THEN** it prints the zsh script exactly as `cospec completion zsh` does

### Requirement: The dynamic completion source fails silently

Hidden `cospec __complete <changes|specs|types|schemas|archived-changes>` SHALL
emit one tab-separated id and description per line on stdout, and on any failure
(unresolvable root, wrapped-call error, unknown source) SHALL exit 1 with no
output on stdout or stderr. The source name SHALL match case-insensitively.
`changes`/`specs` SHALL come from the typed wrapped list calls, `types` from
`COSPEC_TYPES`, `schemas` from `openspec schemas --json`, `archived-changes`
from the archive directory.

#### Scenario: Change ids complete inside a repo

- **WHEN** `cospec __complete changes` runs in a repo with active changes
- **THEN** stdout lists each active change id with a tab-separated description
  and the command exits 0

#### Scenario: Types complete without spawning the wrapped binary

- **WHEN** `cospec __complete types` runs
- **THEN** the eleven cospec conventional-commit types are listed and no wrapped
  binary is spawned

#### Scenario: Failure is silent on both streams

- **WHEN** `cospec __complete changes` runs outside any resolvable openspec
  root, or `cospec __complete nonsense` is invoked
- **THEN** the command exits 1 having written nothing to stdout and nothing to
  stderr

#### Scenario: Schemas complete from the wrapped listing

- **WHEN** `cospec __complete schemas` runs in a root with a project fork
- **THEN** stdout lists the same schema names, in the same order, as
  `openspec __complete schemas`, the fork included

#### Scenario: Archived changes complete from the archive

- **WHEN** `cospec __complete ARCHIVED-CHANGES` runs in a root with two archived
  changes
- **THEN** stdout lists both directory names, as
  `openspec __complete archived-changes` does

#### Scenario: Source details

- **WHEN** `cospec __complete` serves `types`, `schemas` or `archived-changes`
- **THEN** `types` spawns no wrapped binary; `schemas` prints one line per
  schema name described by its `description`; `archived-changes` lists the
  non-dot directories under `openspec/changes/archive/`, sorted, each described
  `archived change`, with no wrapped spawn

### Requirement: Generated scripts complete schema names

The bash, zsh and fish scripts `cospec completion` generates SHALL complete the
value of every `--schema` option a table row declares, and the first positional
of `schema which`, `schema validate` and `schema fork`, from
`cospec __complete schemas`, the positions where the wrapped binary's scripts
complete schema names. No generated script SHALL call the `openspec` binary.

#### Scenario: A --schema value completes

- **WHEN** the generated zsh script completes `cospec status --schema <Tab>`
- **THEN** it calls `cospec __complete schemas`

### Requirement: Completion install wires a shell to cospec's script

`cospec completion install [shell] [--verbose]` SHALL write the script
`cospec completion <shell>` prints to the shell's completions location under
`os.homedir()` (`XDG_CONFIG_HOME` never moves it), wire the shell to load it in
a `# COSPEC:START`/`# COSPEC:END` rc block, and exit 0 reporting the reload
command. Nothing written SHALL contain the token `openspec`. An unwritable
script SHALL fail with `✗ <reason>` on stderr, exit 1, and leave every rc file
untouched.

#### Scenario: Install and uninstall round-trip under a temporary home

- **WHEN** `cospec completion install` and then `cospec completion uninstall -y`
  run for each of bash, zsh, fish and powershell under a temporary `HOME`
- **THEN** the script exists at the shell's location after install and not after
  uninstall, every rc file that existed before install is byte-identical after
  uninstall, and an rc file that did not exist holds no `COSPEC` marker

#### Scenario: The installed files call cospec

- **WHEN** a script is installed for each shell
- **THEN** the script and every rc block contain `cospec`, no line of either has
  `openspec` as a command token, and no rc block line mentions `openspec`

#### Scenario: Fish and Oh My Zsh edit no rc file

- **WHEN** `cospec completion install fish` runs, and
  `cospec completion install zsh` runs with `ZSH` set
- **THEN** no `config.fish` and no `~/.zshrc` is created or modified

#### Scenario: Auto-configuration can be switched off

- **WHEN** `cospec completion install zsh` runs with `OPENSPEC_NO_AUTO_CONFIG=1`
- **THEN** the script is written, `~/.zshrc` is not created or modified, and the
  `fpath` lines to add are printed

#### Scenario: Install never writes to the real home

- **WHEN** the install tests run
- **THEN** every one runs with `HOME`, `USERPROFILE`, `XDG_*`, `ZDOTDIR` and
  `PROFILE` under a temporary directory and with `ZSH`, `ZSH_CUSTOM` and
  `PSModulePath` removed, and a test whose resolved home is outside that
  directory fails

#### Scenario: Install locations per shell

- **WHEN** the script is installed
- **THEN** zsh writes `~/.zsh/completions/_cospec`, or
  `${ZSH_CUSTOM:-${ZSH:-~/.oh-my-zsh}/custom}/completions/_cospec` when Oh My
  Zsh is present (`$ZSH` set, or `~/.oh-my-zsh` a directory); bash writes
  `~/.local/share/bash-completion/completions/cospec`; fish writes
  `~/.config/fish/completions/cospec.fish`; PowerShell writes
  `CospecCompletion.ps1` beside `$PROFILE` (else `~/.config/powershell/` or, on
  Windows, `~/Documents/PowerShell/`)

#### Scenario: Rc block editing rules

- **WHEN** install wires the zsh rc file (standard zsh only), `~/.bashrc` or
  `$PROFILE`
- **THEN** a missing rc file is created holding the bare block; a zsh or bash
  block is inserted at the top followed by one blank line; a PowerShell block is
  appended; an existing block is replaced in place; and a start marker without
  its end marker, or the reverse, is not edited and is reported

#### Scenario: Written names and lines invoke cospec

- **WHEN** install writes files and rc lines
- **THEN** every name and line invokes `cospec`, none contains `openspec` as a
  command token, and no rc block line or file name contains `openspec` at all

#### Scenario: Verbose install reports its paths

- **WHEN** `cospec completion install --verbose` succeeds
- **THEN** it prints the installed path, the backup path when one was made, and
  the rc file configured

#### Scenario: An unwritable script leaves rc files untouched

- **WHEN** the completion script cannot be written
- **THEN** stderr carries `✗ <reason>`, the exit code is 1, and no rc file is
  modified

### Requirement: Completion install is idempotent and backs up a changed script

`cospec completion install` run again over a script whose bytes equal the
generated script SHALL report `already installed (up to date)`, exit 0, and
change nothing on disk: no script write, no backup, and an rc block that is
byte-identical. Run over a script whose bytes differ, it SHALL copy the existing
script to `<script>.backup-<ISO timestamp with ":" and "." replaced by "-">`
before overwriting it, and SHALL NOT back up an rc file. A script that did not
exist SHALL produce no backup.

#### Scenario: A second install changes nothing

- **WHEN** `cospec completion install zsh` runs twice with no change between
- **THEN** the second run reports the script is already installed, exits 0, and
  every file under `HOME` is byte-identical and keeps its modification time

#### Scenario: A changed script is backed up first

- **WHEN** an installed script is edited and `cospec completion install` runs
  again
- **THEN** the script is regenerated, a `.backup-` copy holding the edited bytes
  exists beside it, and `--verbose` prints the backup path

### Requirement: Completion install coexists with OpenSpec's own install

`cospec completion install` and `cospec completion uninstall` SHALL name files
`_cospec`, `cospec`, `cospec.fish` and `CospecCompletion.ps1` and rc markers
`# COSPEC:START` and `# COSPEC:END`, and SHALL NOT read, replace or remove a
file or an `# OPENSPEC:START` … `# OPENSPEC:END` block the wrapped binary's
`completion install` wrote.

#### Scenario: Uninstalling cospec's completions leaves OpenSpec's alone

- **WHEN** OpenSpec's `completion install zsh` and then cospec's run under one
  temporary `HOME`, and `cospec completion uninstall -y` runs
- **THEN** `_openspec` and the `# OPENSPEC:START` block in `~/.zshrc` are
  byte-identical to what OpenSpec wrote, and `_cospec` and the `COSPEC` block
  are gone

### Requirement: Completion uninstall confirms before removing

`cospec completion uninstall [shell] [-y|--yes]` SHALL remove the script and rc
block independently, failing with `✗ Completion script is not installed` on
stderr and exit 1 only when neither exists. Without `-y` it SHALL confirm on a
terminal, remove only on `y`/`yes`, and otherwise print `Uninstall cancelled.`
and exit 0; with no terminal on stdin it SHALL exit 1 naming `-y` and remove
nothing, as it SHALL when the terminal cannot be read. An rc marker error SHALL
exit 1.

#### Scenario: A non-interactive uninstall needs -y

- **WHEN** `cospec completion uninstall zsh` runs with stdin not a terminal and
  no `-y`
- **THEN** it exits 1 naming `-y`, and the script and the rc block are still
  present

#### Scenario: Declining the prompt removes nothing

- **WHEN** `cospec completion uninstall zsh` runs on a terminal and the answer
  is `n`
- **THEN** it prints `Uninstall cancelled.`, exits 0, and the script and the rc
  block are still present

#### Scenario: Uninstalling what was never installed fails

- **WHEN** `cospec completion uninstall zsh -y` runs under an empty `HOME`
- **THEN** it exits 1 printing that the completion script is not installed

#### Scenario: An orphaned rc block is still removed

- **WHEN** the script was deleted by hand and
  `cospec completion uninstall zsh -y` runs
- **THEN** the rc block is removed and the command exits 0

#### Scenario: A terminal that cannot be read removes nothing

- **WHEN** `cospec completion uninstall bash` runs on macOS or Linux with stdin
  a terminal opened for writing only and no `-y`
- **THEN** it asks nothing, exits 1 with one line saying stdin cannot be read,
  and removes nothing

### Requirement: PowerShell completion registers cospec

`cospec completion powershell` SHALL print a script, rendered from the shared
command table, registering
`Register-ArgumentCompleter -Native -CommandName cospec` over commands,
subcommands, flags, shell values and `cospec __complete` sources. It SHALL be
ASCII only, never use `openspec` as a command token, and quote every string so
none expands. `cospec completion install powershell` SHALL keep the profile's
encoding (UTF-8, UTF-8 BOM, UTF-16 LE) and refuse UTF-16 BE.

#### Scenario: The PowerShell script is cospec's

- **WHEN** `cospec completion powershell` runs
- **THEN** the script registers a completer for `cospec`, lists every non-hidden
  command, offers each command's table flags, and has no line where `openspec`
  is a command token

#### Scenario: A profile keeps its encoding

- **WHEN** `cospec completion install powershell` runs over a `$PROFILE` that is
  UTF-16 LE with a BOM, and then `cospec completion uninstall powershell -y`
- **THEN** the profile is UTF-16 LE with a BOM throughout, and byte-identical to
  the original after uninstall

#### Scenario: A UTF-16 BE profile is refused

- **WHEN** `cospec completion install powershell` runs over a UTF-16 BE
  `$PROFILE`
- **THEN** the script is installed, the profile is not modified, and the reason
  is reported with the lines to add

### Requirement: A one-shot completion tip

After a command's own output, cospec SHALL print
`Tip: Run 'cospec completion install' for shell completions` once on stderr,
preceded by a blank line, recording it first as `completionTipSeen: true` in the
wrapped binary's global `<config dir>/openspec/config.json` by an atomic,
owner-only rewrite that re-reads the file and changes only that key. A missing
config SHALL count as empty; invalid JSON or a non-object root SHALL be left
unmodified and not tip; a failed write SHALL not tip.

#### Scenario: The tip shows once on a terminal

- **WHEN** a cospec command runs on a terminal with `CI` unset against a fresh
  config dir, and then runs again
- **THEN** the first run prints the tip on stderr after its own output and
  records `completionTipSeen: true`, and the second run prints nothing extra

#### Scenario: The tip never shows where nobody reads it

- **WHEN** a command runs with `--json`, with `CI=true`, with
  `OPENSPEC_NO_COMPLETIONS=1` or `COSPEC_NO_COMPLETIONS=1`, with stderr piped,
  as `completion`, as `__complete`, or as `help`
- **THEN** no tip is printed

#### Scenario: A parse refusal never tips, forwarded commands included

- **WHEN** a command runs on a terminal against a fresh config dir and ends in a
  parse refusal: `completion zsh --bogus`, an unknown command, or a forwarded
  command's own refusal such as `schemas --bogus` (exit 1,
  `error: unknown option '--bogus'` on stderr)
- **THEN** no tip is printed, and the config is not created or modified

#### Scenario: A deferred run keeps the tip owed

- **WHEN** a command runs with `--json`, or with stderr piped, against a fresh
  config dir
- **THEN** the config is not created or modified, and a later terminal run
  prints the tip

#### Scenario: The config write preserves other keys

- **WHEN** the tip is recorded over a config holding `{"telemetry": {...}}`
- **THEN** the file keeps its other keys and gains `completionTipSeen: true`,
  and a config whose root is an array is not modified

#### Scenario: An installed completion retires the tip silently

- **WHEN** the shell's script is installed and a command runs on a terminal
- **THEN** no tip is printed and `completionTipSeen` is recorded

#### Scenario: Config directory resolution

- **WHEN** the tip config path is resolved
- **THEN** the config dir is `$XDG_CONFIG_HOME`, else `%APPDATA%` on Windows,
  else `~/.config`

#### Scenario: Deferred runs leave the config unmodified

- **WHEN** `--json` was given, the command is `completion` (any subcommand),
  `help` or a hidden command, or stderr is not a terminal
- **THEN** the tip does not print and the config is left unmodified, so the tip
  stays owed

#### Scenario: Opted-out environments never read the config

- **WHEN** `CI` is set to anything but `''`, `false`, `0`, `no` or `off`
  (trimmed, case-insensitive), or `COSPEC_NO_COMPLETIONS` is set to a non-empty
  value other than `0`, or `OPENSPEC_NO_COMPLETIONS` is exactly `1`
- **THEN** the tip does not print and the config is not read

#### Scenario: Undetectable shell records without printing

- **WHEN** the shell is undetected or unsupported, or its script is already
  installed
- **THEN** the flag is recorded and the tip is not printed

#### Scenario: No tip after help, refusals or unknown commands

- **WHEN** the run was a help request, a parse refusal or an unknown command
- **THEN** no tip prints

### Requirement: Dynamic completion stays inside a startup budget

`cospec __complete` SHALL load only the modules completion needs, record no
telemetry, and SHALL have its startup time measured against a recorded budget by
an advisory CI benchmark that reports but never gates.

#### Scenario: Tab press

- **WHEN** the benchmark runs `cospec __complete changes` 20 times
- **THEN** the median is reported against the recorded budget, and an overrun is
  surfaced in the benchmark report without failing CI

### Requirement: Opt-out switches accept both prefixes under one rule

The opt-out switches `NO_UPDATE_CHECK`, `NO_AUTO_CONFIG` and `NO_COMPLETIONS`
SHALL each be accepted as `COSPEC_<NAME>` and `OPENSPEC_<NAME>` through one
reader, either spelling being on turning the switch on. `OPENSPEC_<NAME>` SHALL
have exactly the effect the pinned OpenSpec binary gives that value;
`COSPEC_<NAME>` SHALL be on when set to a non-empty value other than `0`.
`install` SHALL honour `NO_AUTO_CONFIG` under both on every shell, PowerShell
included. `WRAPPED_ENV` is unchanged.

#### Scenario: Either prefix switches auto-configuration off

- **WHEN** `cospec completion install zsh` runs with `COSPEC_NO_AUTO_CONFIG=1`,
  and again with `OPENSPEC_NO_AUTO_CONFIG=1`
- **THEN** each run writes the script, leaves `~/.zshrc` unmodified, and prints
  the lines to add

#### Scenario: Either prefix silences the tip

- **WHEN** a command runs on a terminal against a fresh config dir with
  `COSPEC_NO_COMPLETIONS=1`, and again with `OPENSPEC_NO_COMPLETIONS=1`
- **THEN** no tip is printed and the config is not read

#### Scenario: Empty and zero are off for every switch

- **WHEN** `COSPEC_NO_AUTO_CONFIG` or `COSPEC_NO_COMPLETIONS` is set to the
  empty string or `0`, or `OPENSPEC_NO_AUTO_CONFIG` or `OPENSPEC_NO_COMPLETIONS`
  is, and the other prefix of that switch is unset
- **THEN** the reader reports it off (`OPENSPEC_NO_UPDATE_CHECK` is the one
  spelling that is on for these values; see the `version-report` capability)

#### Scenario: A set switch never turns off

- **WHEN** one prefix of a switch holds `0` and the other holds `1`
- **THEN** the reader reports it on

#### Scenario: The OPENSPEC spelling follows OpenSpec's rule

- **WHEN** `OPENSPEC_NO_AUTO_CONFIG` or `OPENSPEC_NO_COMPLETIONS` is set to
  `true`, `yes`, `2` or ` 1`, and the `COSPEC_` spelling is unset; or
  `OPENSPEC_NO_UPDATE_CHECK` is set to any value
- **THEN** the first two are off, as the binary reads them only as exactly `1`,
  so the rc file is edited and the tip can show, and the third is on, as the
  binary reads any defined value

#### Scenario: The OPENSPEC spelling also covers the PowerShell profile

- **WHEN** `cospec completion install powershell` runs with
  `OPENSPEC_NO_AUTO_CONFIG=1`, and again with `COSPEC_NO_AUTO_CONFIG=1`
- **THEN** each run writes the script and leaves the profile unmodified, as
  `main` does, although OpenSpec's PowerShell installer would edit it for the
  first

#### Scenario: The wrapped environment is unchanged

- **WHEN** the wrapped binary is spawned
- **THEN** `WRAPPED_ENV` carries the same keys and values as before this change

### Requirement: The zsh rc block goes to the file zsh reads

For standard zsh (not Oh My Zsh), `cospec completion install zsh` SHALL write
its rc block to `$ZDOTDIR/.zshrc` when `ZDOTDIR` is an absolute path, and to
`~/.zshrc` when it is unset, empty, relative or begins with `~`. A trailing
slash SHALL name the same directory, and `ZDOTDIR` equal to home SHALL be one
file. Every path the command prints for the rc file SHALL be the file it used.

#### Scenario: An absolute ZDOTDIR receives the block

- **WHEN** `cospec completion install zsh` runs with `ZDOTDIR` set to an
  absolute directory other than home
- **THEN** the `# COSPEC:START` block is in `$ZDOTDIR/.zshrc`, `~/.zshrc` is not
  created or modified, and the receipt and `--verbose` output name
  `$ZDOTDIR/.zshrc`

#### Scenario: An unusable ZDOTDIR falls back to the home rc file

- **WHEN** `cospec completion install zsh` runs with `ZDOTDIR` empty, relative
  (`rel/dir`) or tilde-prefixed (`~/z`)
- **THEN** the block is in `~/.zshrc` and no `.zshrc` is created in the working
  directory or under a directory named `~`

#### Scenario: A trailing slash and ZDOTDIR equal to home are one file

- **WHEN** `cospec completion install zsh` runs with `ZDOTDIR` set to `<dir>/`
  and again with `ZDOTDIR` set to `HOME`
- **THEN** each run writes exactly one `.zshrc`, with one block and no duplicate

#### Scenario: Manual instructions name the file in use

- **WHEN** `cospec completion install zsh` runs with an absolute `ZDOTDIR` and
  `OPENSPEC_NO_AUTO_CONFIG=1`
- **THEN** the lines to add are introduced with `$ZDOTDIR/.zshrc`, and no rc
  file is written

#### Scenario: Re-running install repairs a block in the wrong file

- **WHEN** the script is already current, the block sits only in `~/.zshrc`, and
  `cospec completion install zsh` runs with an absolute `ZDOTDIR`
- **THEN** the block is written to `$ZDOTDIR/.zshrc` and the receipt reports it

#### Scenario: Oh My Zsh still edits no rc file under ZDOTDIR

- **WHEN** `cospec completion install zsh` runs with `ZSH` set and an absolute
  `ZDOTDIR`
- **THEN** no `.zshrc` is created or modified in either location

### Requirement: Uninstall clears a cospec block from either zsh rc file

`cospec completion uninstall zsh` SHALL remove a `# COSPEC:START` block from
`$ZDOTDIR/.zshrc` and from `~/.zshrc` when that is a different file, naming each
file it changed, and SHALL NOT read, replace or remove an `# OPENSPEC:START`
block. The confirmation prompt SHALL name every file it may edit. A block that
cannot be removed SHALL be reported with its path and exit 1.

#### Scenario: A stray block in the home rc file is cleaned

- **WHEN** an earlier install left a block in `~/.zshrc` and
  `cospec completion uninstall zsh -y` runs with an absolute `ZDOTDIR`
- **THEN** the block is removed from `~/.zshrc`, the receipt names that path,
  and a block in `$ZDOTDIR/.zshrc` is removed too

#### Scenario: Both files are named in the confirmation

- **WHEN** `cospec completion uninstall zsh` prompts with an absolute `ZDOTDIR`
  that is not home
- **THEN** the prompt names `$ZDOTDIR/.zshrc` and `~/.zshrc`

#### Scenario: A failed removal names the file

- **WHEN** one of the two rc files holds a start marker without its end marker
- **THEN** the command exits 1 naming that file, and the other file is still
  cleaned

#### Scenario: An OpenSpec block in the home rc file survives

- **WHEN** `~/.zshrc` holds an `# OPENSPEC:START` block and
  `cospec completion uninstall zsh -y` runs with an absolute `ZDOTDIR`
- **THEN** that block is byte-identical afterwards

### Requirement: Uninstall skips a candidate that is not a file and reports a denied one

A candidate rc file that is not a readable file (ENOENT, ENOTDIR, ELOOP, EISDIR)
SHALL hold no block, for every shell. A permission failure (EACCES, EPERM) on
the primary rc file (the one install writes) or on the extra `~/.zshrc` SHALL be
reported with its path and exit 1, as `main` does.

#### Scenario: An unreadable candidate holds no block

- **WHEN** `cospec completion uninstall zsh -y` runs with `ZDOTDIR` naming a
  regular file, or `$ZDOTDIR/.zshrc` a link loop or a link to a directory
- **THEN** the command exits 0 as the pinned binary does, the unreadable
  candidate is skipped, and a block in `~/.zshrc` is still removed

#### Scenario: A primary rc file denied by permission is reported

- **WHEN** the primary rc file holds a block, its mode is 000, and
  `cospec completion uninstall zsh -y` runs
- **THEN** the command exits 1 with `✗` naming that file and `EACCES`, as `main`
  does, and the script is still removed

#### Scenario: An additional candidate that is not a file is skipped

- **WHEN** `ZDOTDIR` names another directory, `~/.zshrc` is a directory, and
  `cospec completion uninstall zsh -y` runs
- **THEN** the command exits 0, `~/.zshrc` is skipped, and the block in
  `$ZDOTDIR/.zshrc` is removed

#### Scenario: An additional candidate denied by permission is reported

- **WHEN** `ZDOTDIR` names another directory, `~/.zshrc` holds a block with mode
  000, and `cospec completion uninstall zsh -y` runs
- **THEN** the command exits 1 naming `~/.zshrc`, and the block in
  `$ZDOTDIR/.zshrc` is still removed

#### Scenario: An unreadable bash rc file holds no block

- **WHEN** `~/.bashrc` is a directory and `cospec completion uninstall bash -y`
  runs
- **THEN** the command exits 0 as the pinned binary does, with no `✗` line

### Requirement: A symlinked rc file is written through and its target named

When an rc file (zsh's, `~/.bashrc` or `$PROFILE`) is a symbolic link, install
and uninstall SHALL write through it, leave the link in place, and name the
resolved target beside the link path in every receipt, each relative hop read
against the directory that physically holds its link.
`OPENSPEC_NO_AUTO_CONFIG=1` SHALL still keep install from editing any rc file;
naming a target never turns that outcome into a failure.

#### Scenario: An unresolvable link under NO_AUTO_CONFIG is not a failure

- **WHEN** `~/.zshrc` is a link whose target path runs through a regular file
  and `cospec completion install zsh` runs with `OPENSPEC_NO_AUTO_CONFIG=1`
- **THEN** the outcome is disabled, the lines to add name `~/.zshrc` alone, and
  no warning is printed

#### Scenario: Install through a symlink names the target

- **WHEN** `$ZDOTDIR/.zshrc` is a symlink to a file elsewhere and
  `cospec completion install zsh` runs
- **THEN** the block is in the target, the link is still a link, and the receipt
  names the resolved target

#### Scenario: Uninstall through a symlink names the target

- **WHEN** the same link holds a block and `cospec completion uninstall zsh -y`
  runs
- **THEN** the block is removed from the target, the link remains, and the
  receipt names the resolved target

#### Scenario: A chain of dangling links is named by the file written

- **WHEN** `$ZDOTDIR/.zshrc` is a link to a link that leads to a file that does
  not exist, and `cospec completion install zsh` and then
  `cospec completion uninstall zsh -y` run
- **THEN** both receipts name the file at the end of the chain, which holds the
  block after install

#### Scenario: A failed write through a link names the target

- **WHEN** the write to the file a `$ZDOTDIR/.zshrc` link leads to fails
- **THEN** the warning and the lines to add by hand name the link and the
  resolved target, and the exit code is 0

#### Scenario: A dangling chain through a symlinked directory is named by the file written

- **WHEN** a dangling link's `..` hop, or a hop of its chain, sits in a
  directory reached through a symbolic link (a symlinked `ZDOTDIR`, or a link
  whose directory is an alias), and install and then uninstall run
- **THEN** both receipts name the file that exists after install, the one the
  pinned binary also writes, not the lexical `path.resolve` of the hops

#### Scenario: A symlinked bash rc file is named too

- **WHEN** `~/.bashrc` is a symbolic link and `cospec completion install bash`
  and then `cospec completion uninstall bash -y` run
- **THEN** the block goes into and comes out of the link target, the link
  remains, and both receipts name the resolved target

### Requirement: PSModulePath on Windows means PowerShell only with a per-user folder

On Windows, `PSModulePath` SHALL show PowerShell only when one of its entries is
an absolute `PowerShell\Modules` or `WindowsPowerShell\Modules` folder outside
Program Files. Off Windows, any non-empty value SHALL show PowerShell.

#### Scenario: cmd.exe is not taken for PowerShell

- **WHEN** `cospec completion install` runs on Windows with `SHELL` unset and
  `PSModulePath` holding only Program Files and Windows directory folders
- **THEN** it exits 1, stderr names `cospec completion install <shell>` and says
  cmd.exe has no completion support, and no file is written

#### Scenario: A PowerShell session on Windows is detected

- **WHEN** `cospec completion` runs on Windows with `SHELL` unset and
  `PSModulePath` holding a per-user `WindowsPowerShell\Modules` (5.1) or
  `PowerShell\Modules` (7) folder, on the profile drive, under OneDrive or on a
  network share
- **THEN** the PowerShell script is printed and the command exits 0
