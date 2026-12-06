# Spec Delta

## ADDED Requirements

### Requirement: The Windows installer detects the CPU on Windows PowerShell 5.1

`install.ps1` SHALL read the OS architecture through the `mscorlib`-qualified
`RuntimeInformation` type, treating a failed or empty read as unknown, and then
fall back to the Machine-scoped `PROCESSOR_ARCHITECTURE` (which names the OS CPU
even for an x64 shell on Arm). `X64` and `AMD64` map to x64, `Arm64` to arm64,
and anything else SHALL fail naming the value.

#### Scenario: The primary source is empty

- **WHEN** the `RuntimeInformation` read yields nothing, as on some Windows
  PowerShell 5.1 machines
- **THEN** the Machine-scoped `PROCESSOR_ARCHITECTURE` names the CPU and the
  installer selects the matching archive

#### Scenario: An x64 shell on a Windows on Arm machine

- **WHEN** the installer runs in an emulated x64 PowerShell on Windows on Arm
- **THEN** it selects the arm64 archive

#### Scenario: An unsupported CPU

- **WHEN** neither source names `X64`, `AMD64` or `Arm64`
- **THEN** the installer throws an error that includes the unsupported value

### Requirement: CI runs the Windows installer under Windows PowerShell 5.1

The installer CI jobs SHALL run `install.ps1`'s Pester tests under both `pwsh`
and Windows PowerShell 5.1 (`shell: powershell`), and the release smoke job
SHALL install with `install.ps1` once under 5.1, so the documented 5.1 support
is exercised.

#### Scenario: The Pester suite runs on both shells

- **WHEN** the installer CI job runs on a Windows runner
- **THEN** one step runs the Pester file with `shell: pwsh` and another with
  `shell: powershell`

#### Scenario: The release smoke installs under 5.1

- **WHEN** the release smoke job installs the Windows archive
- **THEN** a step with `shell: powershell` runs `install.ps1` and then
  `cospec.exe`
