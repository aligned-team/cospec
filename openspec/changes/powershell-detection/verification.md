# Verification

## 1. From cmd.exe, no PowerShell profile is touched [critical]

- [x] 1.1 @regression (agent) `detectShell` win32 rows and `run()` for bare, `install` and `uninstall -y` with the cmd.exe environment and an existing profile, on the unfixed and the fixed code -> fails before; after, exit 1, empty stdout, stderr names the explicit form and cmd.exe, home byte-identical -> unfixed: the 3 `run()` rows fail (bare prints the PowerShell script and exits 0 with the profile untouched, `install` writes the profile and exits 0, `uninstall -y` removes the block) and, behind the new signature with the old rule, the 6 win32 none rows fail; fixed: completion-command.test.ts 87 pass, 0 fail

## 2. Real PowerShell sessions are still detected

- [x] 2.1 @unit (agent) win32 rows for 5.1, 7, OneDrive, UNC, another drive, LocalSystem and forward slashes; `pwsh` rows on macOS and Linux -> each answers `powershell` -> completion-command.test.ts 87 pass, 0 fail, the 7 session rows, cmd.exe from PowerShell and both `pwsh` rows among them; 5 rows for entries that are not a per-user folder answer none

## 3. The difference from the pinned binary is the intended one

- [x] 3.1 @equivalence (agent) the pinned `dist/utils/shell-detection.js` and cospec under the same stubbed `win32` environments -> same answer for each session row; for cmd.exe rows the pin answers `powershell` and cospec answers none -> shell-detection.test.ts 15 pass, 0 fail against 1.17.0: 8 rows agree, on 7 only the pin answers `powershell`

## 4. The docs state the rule

- [x] 4.1 @manual (agent) read the three docs pages against the code -> the rule, both known limits, the refusal's exit code and the difference from OpenSpec 1.17.0 are stated -> read against `detectShell`, `resolveShell` and the pinned `shell-detection.js`: all four are stated (three limits listed); `mise run docs:build` exit 0; test/unit/docs 67 pass, 0 fail
