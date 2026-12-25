# Design

## Context

PowerShell's `Move-Item -Force` over an existing file tries the move, deletes
the target, moves again, and on failure reports the first error
(`FileSystemProvider.cs`, `MoveFileInfoItem`). So a held target looks like
"already exists", and a held source costs the user the old file. Windows never
lets a running exe be overwritten or deleted, but it does let it be renamed.
Retrying the existing call cannot work: the lock is not visible in its error, a
running cospec never lets go, and each try can delete the old exe.

## Goals / Non-Goals

**Goals:**

- A failed install leaves the old `cospec.exe` working and no staged file.
- Works on Windows PowerShell 5.1 and PowerShell 7.

**Non-Goals:**

- `install.sh`.
- Detecting a binary that vanishes some time after the script ended.

## Decisions

- Stage, run `--version`, rename the old file to `cospec.exe.old-<guid>`, rename
  the staged file to `cospec.exe`, no `-Force`. Rejected: `[IO.File]::Replace`,
  which fails half way with its own error states and needs the same rename of a
  running exe.
- Every step that reads, copies, starts or renames the archive or the binary
  waits out a lock, the start check included: a scanner holds a file it has just
  seen written. The same steps report a vanished file as antivirus removal.
- Before the hash and the unpacking, the script opens the archive itself.
  Windows PowerShell 5.1 runs `Get-FileHash` as a script function that reports a
  held file in its own words, without the error code.
- A lock is Win32 error 32 or 33, or 5 when a second, exclusive open of the file
  fails with 32 or 33. Rejected: retrying every error, because other failures
  must stay immediate. Access denied without a lock is file permissions, so it
  does not blame antivirus software either.
- `finally` (also run on Ctrl+C) puts the old copy back when `cospec.exe` is
  missing, then removes the staged file. A failure there is a warning naming the
  file. Old copies are swept only after a success, so one left by a killed
  install is not lost when the next install fails.
- The sweep removes only files named `cospec.exe.old-` plus 32 hex digits, the
  names the script makes. The install directory can be any directory, so a file
  such as `cospec.exe.old-0.11.0` is the user's.
- A missing unpacked `cospec.exe` is put down to antivirus software when the
  archive lists it, or when the archive has vanished too.
- The start check calls the file with `&` under
  `$ErrorActionPreference = 'Continue'`, because on 5.1 a redirected stderr line
  is an error that `Stop` throws. Errors 193 and 216 mean the binary is for
  another machine and do not blame antivirus software.
- `$InstallDir` is made absolute, because the exclusive open is a .NET call and
  .NET ignores the PowerShell location.

## Risks / Trade-offs

- [A running copy cannot be deleted] → it stays as `cospec.exe.old-<guid>` until
  the next successful install.
- [Windows PowerShell 5.1 and real antivirus software are not available where
  the change is written] → the script keeps to 5.1 syntax and the existing
  `ci-install-ps1` job runs the Pester file under both shells; a removed file
  stands in for antivirus software in the tests.

## Operational surface

No server, container, bind address, connection limit or secret is involved. The
script runs on the user's Windows machine (x64 and arm64) under Windows
PowerShell 5.1 or PowerShell 7+, started by `irm ... | iex` or by
`cospec install`. It writes only to the install directory, a temporary folder
and the user `PATH`, as before. CI runs it on Windows runners under both shells;
no workflow changes.
