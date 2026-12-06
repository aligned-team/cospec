# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
