# Verification

## 1. From cmd.exe, no PowerShell profile is touched [critical]

- [ ] 1.1 @regression (agent) `detectShell` win32 rows and `run()` for bare, `install` and `uninstall -y` with the cmd.exe environment and an existing profile, on the unfixed and the fixed code -> fails before; after, exit 1, empty stdout, stderr names the explicit form and cmd.exe, home byte-identical

## 2. Real PowerShell sessions are still detected

- [ ] 2.1 @unit (agent) win32 rows for 5.1, 7, OneDrive, UNC, another drive, LocalSystem and forward slashes; `pwsh` rows on macOS and Linux -> each answers `powershell`

## 3. The difference from the pinned binary is the intended one

- [ ] 3.1 @equivalence (agent) the pinned `dist/utils/shell-detection.js` and cospec under the same stubbed `win32` environments -> same answer for each session row; for cmd.exe rows the pin answers `powershell` and cospec answers none

## 4. The docs state the rule

- [ ] 4.1 @manual (agent) read the three docs pages against the code -> the rule, both known limits, the refusal's exit code and the difference from OpenSpec 1.17.0 are stated
