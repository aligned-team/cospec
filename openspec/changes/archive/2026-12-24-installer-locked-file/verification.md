# Verification

## 1. A held or running cospec.exe [critical]

- [x] 1.1 @regression (agent) run the lock rows of `scripts/install/test/install-ps1.Tests.ps1` under PowerShell 7 for Windows against the released script and the fixed one -> Wine 10, PowerShell 7.7.1 for Windows (arm64), real file locks: fixed 71 passed, 0 failed; released script (plus two stub functions) 33 passed, 38 failed, every lock row among them (some other rows fail only because the stubs stand in for functions it lacks). The rows for a lock at the start check, hash, unpacking and copy also failed on the script as it was before those steps were retried (58 passed, 13 failed). `curl.exe`, which Wine does not ship, was a copy of the 1.0.0 `cospec.exe` in the start-check rows. Seen under Wine, not on real Windows. Windows PowerShell 5.1 was not run here
- [x] 1.2 @regression (agent) run the error-code rows on the host PowerShell -> PowerShell 7.7.1 on macOS: fixed 61 passed, 0 failed, 10 skipped (Windows only); errors 32 and 33 retried at the start check and at each file step, full disk and access denied without a lock immediate with their message and the old file kept
- [x] 1.3 @e2e (agent) run the fixed script under PowerShell for Windows with the published 1.0.0 archive, over a running `cospec.exe`, then again -> Wine 10, PowerShell 7.7.1 for Windows (arm64), published 1.0.0 arm64 archive: installed over a running `cospec.exe` (a copy of `ping.exe`), which kept running as `cospec.exe.old-<id>`; the second install removed it; `--version` printed `1.0.0`. Two installs into `C:\cospec [1] dir` also succeeded
- [x] 1.4 @regression (agent) hold the downloaded 1.0.0 archive for one second while `Get-FileHash` reports it as Windows PowerShell 5.1 does (a message with no error code, as in the script version of that cmdlet) -> Wine 10, PowerShell 7.7.1 for Windows: the fixed script waited and installed 1.0.0; the same script without its own open of the archive failed at once. A stand-in function, not Windows PowerShell 5.1 itself

## 2. A vanished or broken binary

- [x] 2.1 @regression (agent) run the vanished-file and does-not-start rows of the Pester file -> macOS and Wine, fixed script: every vanished-file row and the does-not-start row show the npm command and keep the old `cospec.exe`; the wrong-CPU, no-exe-in-archive, checksum and download rows do not name antivirus software. The rows for a file gone before the hash, the unpacking and the copy failed with a bare "not found" message before those steps reported removal. A removed file stands in for antivirus software
- [x] 2.2 @unit (agent) run `apps/cli/test/unit/install-ps1-ci.test.ts` -> 19 passed, 0 failed; against the released script the npm-command and `Move-Item -Force` rows fail (the ASCII row holds on both)

## 3. Docs

- [x] 3.1 @manual (agent) read the new paragraph of `apps/docs/guide/installation.md` against the script and build the docs -> each sentence matches the script's behaviour and the build succeeds -> read against `scripts/install/install.ps1` sentence by sentence: start check before the replace, ten tries 500 ms apart for a lock only, old copy swept after a successful install, errors 193 and 216 without antivirus advice, old file restored on failure; `mise run docs:build` succeeded
