# standalone-install Specification

## Purpose

Defines how cospec is installed without Node.js: the checksum-verified
`install.sh`/`install.ps1` release installers, the `cospec install` command, the
platform binaries each release ships, and the Nix flake overlay.

## Requirements

### Requirement: Checksum-verified single-file installers

The repository SHALL ship `scripts/install/install.sh` (macOS, Linux) and
`scripts/install/install.ps1` (Windows) that detect OS, architecture and libc,
download the matching standalone archive from a GitHub release, verify it
against that release's `SHA256SUMS`, and install `cospec` onto the user's path.
A checksum mismatch SHALL abort before anything is installed.

#### Scenario: Linux musl install

- **WHEN** `install.sh` runs on Alpine Linux x64
- **THEN** it selects the `linux-x64-musl` archive, verifies its checksum, and
  `cospec version` reports install type `standalone`

#### Scenario: Tampered archive

- **WHEN** the downloaded archive's SHA-256 differs from `SHA256SUMS`
- **THEN** the installer exits nonzero and writes no binary

#### Scenario: Pinned version

- **WHEN** the installer is run with `COSPEC_VERSION=0.12.0`
- **THEN** it installs that release instead of the latest

### Requirement: Release covers every upstream binary platform

Each release SHALL publish standalone binaries for macOS, Linux glibc, Linux
musl, and Windows on x64 and arm64, with every archive listed in `SHA256SUMS`,
and SHALL attach both installer scripts as release assets.

#### Scenario: Release asset set

- **WHEN** the release workflow completes
- **THEN** the release lists eight platform archives, `SHA256SUMS`,
  `install.sh`, and `install.ps1`

### Requirement: Nix flake overlay

The repository SHALL expose a Nix flake with `packages.default` and
`overlays.default` that build `cospec` from the pinned release, so
`nix run github:aligned-team/cospec -- version` works.

#### Scenario: Overlay consumption

- **WHEN** a flake applies `cospec.overlays.default`
- **THEN** `pkgs.cospec` is available and `cospec --version` matches the flake's
  pinned release

### Requirement: Install command runs the release installer

`cospec install [version]` SHALL download the release's `install.sh` (or
`install.ps1` on Windows) and run it with `COSPEC_VERSION` and
`COSPEC_INSTALL_DIR` passed through, so it is reachable wherever OpenSpec
1.15.0's `install` command is.

#### Scenario: Pinned install

- **WHEN** a user runs `cospec install 0.12.0`
- **THEN** the release installer runs with `COSPEC_VERSION=0.12.0`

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
