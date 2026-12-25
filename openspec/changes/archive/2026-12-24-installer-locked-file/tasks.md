# Tasks

## 1. fix(cli): keep cospec.exe when a Windows install fails

- [x] 1.1 Add the Pester rows for a held, running, vanished and non-starting
      file, a relative `-InstallDir` and a directory at `cospec.exe` to
      `scripts/install/test/install-ps1.Tests.ps1`, and the script rows to
      `apps/cli/test/unit/install-ps1-ci.test.ts`; verify the new behaviour rows
      fail on the current script
- [x] 1.2 Change `scripts/install/install.ps1` as the design says; verify both
      test files pass

## 2. docs: describe how the Windows installer replaces cospec.exe

- [x] 2.1 Add the paragraph to the Install script section of
      `apps/docs/guide/installation.md`; verify with `mise run docs:build`. The
      archive commit follows this one

## 3. fix(cli): wait out a held file at every step of the Windows install

- [x] 3.1 Add the Pester rows for a lock at the start check, the hash, the
      unpacking and the staging copy, and for a file that vanishes before the
      hash, the unpacking and the staging copy; verify they fail on the script
      from section 1
- [x] 3.2 Route those steps in `scripts/install/install.ps1` through the same
      retry and removal report; verify the Pester file passes and the docs
      paragraph still matches
