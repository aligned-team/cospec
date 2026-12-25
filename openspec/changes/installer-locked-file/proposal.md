# Proposal

## Why

`install.ps1` replaces `cospec.exe` with one `Move-Item -Force` (issue #149). It
fails when `cospec.exe` is running or another program holds it, which is every
`cospec install` from a standalone cospec on Windows. When the held file is the
staged one, `Move-Item -Force` deletes the old `cospec.exe` first, so no cospec
is left. A failure also leaves the staged file behind, a new binary that cannot
start is installed and reported as a success, and a binary that antivirus
software removed gives an unrelated error.

## What Changes

- The old `cospec.exe` is renamed aside and the new one renamed into place, so a
  running `cospec.exe` can be replaced.
- Each step on the archive or the binary (hash, unpack, copy, start, rename) is
  tried ten times, 500 ms apart, only while another program holds the file.
  Every other failure stays immediate and keeps its message.
- A failed install keeps the `cospec.exe` that was there and removes its staged
  file.
- The new file is run with `--version` before the old one is touched. If it has
  vanished or does not start, the script says that antivirus software is the
  likely cause and shows `npm install -g @aligned-team/cospec`.
- A relative install directory is made absolute. A directory at `cospec.exe` is
  refused; before, the file was moved into it and the install reported success.
- `install.sh` does not change.

## Capabilities

### New Capabilities

### Modified Capabilities

- `standalone-install`: nothing says what the Windows installer does with a
  held, vanished or broken binary, or what a failed install leaves behind.

## Impact

- `scripts/install/install.ps1`, `scripts/install/test/install-ps1.Tests.ps1`.
- `apps/cli/test/unit/install-ps1-ci.test.ts`.
- `apps/docs/guide/installation.md`.
- `cospec install` runs the same script; no TypeScript change. Exit codes do not
  change. A held or running `cospec.exe` now installs (was 1); a new binary that
  cannot start now fails (was 0).

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
