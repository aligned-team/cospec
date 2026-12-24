# Design

## Context

Root cause: `runHandover` spawns the picker with the invocation directory as its
cwd. The pinned 1.17.0 `dist/commands/config.js` tests
`<process.cwd()>/openspec` (cwd only, no parents) after saving, then asks to
apply and runs `UpdateCommand`. The same test gates the drift warning on both
"no change" exits. A preset returns before the picker and reads no project, as
do `path`, `list`, `get`, `set`, `unset` and `reset`. `edit` reads no project
and starts `$EDITOR` in the user's directory.

## Goals / Non-Goals

**Goals:**

- The picker changes the global config and nothing in the project.
- The same config file is written as before.

**Non-Goals:**

- Running `cospec update` for the user, or reimplementing the picker.
- Changing any other `config` form.

## Decisions

- Only the interactive `config profile` handover starts in a fresh `mkdtemp`
  directory under the temp dir, with the child's `PWD` set to the same string.
  The binary is still resolved from the invocation directory. Rejected:
  answering or hiding the question, or patching `existsSync` or `process.cwd()`
  in a preload (internals a pin bump could change silently); running in home or
  `/` (either may hold `openspec/`).
- The directory is removed in a `finally`. Ctrl-C and Ctrl-D at a prompt are
  keypresses and take the normal path. While the picker runs, cospec forwards
  SIGINT, SIGQUIT, SIGTERM and SIGHUP, the signals a terminal or `kill` ends a
  process with, to the child and waits for it.
- When `mkdtemp` under the temp dir fails because that directory cannot take a
  new one (`ENOENT`, `ENOTDIR`, `ELOOP`, `ENAMETOOLONG`, `EACCES`, `EPERM`,
  `EROFS`, `ENOSPC`, `EDQUOT`), the empty directory is made in cospec's cache.
  The picker needs no temp dir and ran without one before. Any other error
  propagates.
- The binary joins a relative config home to its cwd, so `XDG_CONFIG_HOME`,
  `APPDATA`, `HOME` and `USERPROFILE` are resolved against the invocation
  directory when set, non-empty and relative.
- The child is also handed cospec's cache files by path (the bin, both preloads,
  the empty bunfig). `cacheRoot` and the temp-dir fallback are made absolute, or
  a `../` cache home, which 1.0.0 handles, would not resolve from the new
  directory.
- One note on exit 0. Inside a project (`findInstallations` finds one, or
  `openspec/` is in the cwd) it reads:
  `note: cospec's harness files are generated from cospec canon and the profile is machine-global. Run 'cospec update' to apply it to this project, not 'openspec update'.`
  It keeps the canon statement the living requirement demands. Elsewhere the
  existing note stays, because the binary's own line still names
  `openspec update`. Neither test throws on an unreadable path: the walk reads
  such a root as absent, and the directory's own `openspec/` still counts, as
  for `cospec update`. Rejected: comparing the config before and after to skip
  the note (extra spawns, and the note is true either way).

## Risks / Trade-offs

- A pin bump makes the binary look for a project elsewhere → a baseline test row
  runs the pinned binary itself and expects the question.
- SIGKILL, or a signal other than the four forwarded ones, leaves one empty
  directory → accepted.

## Operational surface

No server, container, secret or connection is involved. The runtime surface is
one child process on the user's terminal: the wrapped 1.17.0 binary, in a
directory under the system temp dir, on every supported OS and arch. No binary
version changes.
