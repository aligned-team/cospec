# Design

## Context

Two independent defects share this change because both are "the installer and
the user's environment" parity gaps from OpenSpec 1.17.0.

`install.ps1` binds `[System.Runtime.InteropServices.RuntimeInformation]` by its
bare name. On Windows PowerShell 5.1 that can resolve to a copy whose
`OSArchitecture` is empty, which is upstream's `unsupported CPU .` (#2222).
cospec's `Get-CospecArch` only falls back when the call throws, so an empty
string reaches the `default` branch, and its fallback reads the process-scoped
`PROCESSOR_ARCHITECTURE`, which says `AMD64` for an emulated x64 shell on
Windows on Arm.

The three opt-out switches each have a hand-written reader today: `registryUrl`
(`commands/version.ts`) accepts any value but empty and `0` under
`COSPEC_NO_UPDATE_CHECK` only; `core/completion-tip.ts` and
`core/completions/install.ts` accept exactly `1` under `OPENSPEC_NO_COMPLETIONS`
and `OPENSPEC_NO_AUTO_CONFIG` only.

## Goals / Non-Goals

**Goals:**

- `Get-CospecArch` matches upstream 1.17.0's detection order and tolerates an
  empty primary source.
- CI exercises `install.ps1` under Windows PowerShell 5.1.
- One reader, both prefixes, for all three switches; the `OPENSPEC_` spelling
  has exactly the pinned binary's effect per value, the `COSPEC_` spelling keeps
  cospec's own rule.

**Non-Goals:**

- A hosted installer URL, or the Atom-feed standalone release probe (see the
  report on #2206; cospec's release order makes it unnecessary).
- Adding any new `OPENSPEC_NO_*` key to `WRAPPED_ENV`.
- A native upstream-style `version --check` background check in `update`.

## Decisions

- **Installer detection** copies upstream's shape: the type is
  `[System.Runtime.InteropServices.RuntimeInformation, mscorlib]` inside a
  `try { ... } catch { $null }`; a falsy result falls to
  `[Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITECTURE', 'Machine')`;
  the existing regex maps `X64|AMD64` and `Arm64|ARM64`. Rejected: keeping the
  process-scoped `PROCESSOR_ARCHITEW6432` fallback, because it cannot be shown
  to name the OS CPU for an x64 shell on Arm.
- **One reader**, `optOut(env, name)` in a new `core/opt-out.ts`, takes the bare
  name (`NO_UPDATE_CHECK`) and reads `COSPEC_<name>` and `OPENSPEC_<name>`.
  Every call site, including `registryUrl`, goes through it; no site keeps an
  inline comparison, and `opt-out-readers.test.ts` fails on any other `src` file
  that names one of the six variables in code outside the `WRAPPED_ENV` writes
  and the `--check` description. A text scan cannot see a name assembled at
  runtime, so the same test also runs the three consumers over an environment
  that records every read of a switch key and fails any read made from outside
  the reader.
- **Two rules, one per spelling.** `OPENSPEC_<name>` is what the 1.17.0 binary
  does with the value, read out of its dist and run against it in the
  integration test: `NO_UPDATE_CHECK` on for any defined value
  (`version-check.js` tests `!== undefined` before anything else, so `0` and the
  empty string disable the check), `NO_AUTO_CONFIG` on for exactly `1` in its
  zsh and bash installers (none in fish or PowerShell), `NO_COMPLETIONS` on for
  exactly `1`. `COSPEC_<name>` is on when set, non-empty and not `0`:
  `COSPEC_NO_UPDATE_CHECK` already followed it, and the other two `COSPEC_`
  names are new. Either spelling being on turns the switch on. Rejected: one
  rule for both prefixes, which cannot both match the binary for
  `OPENSPEC_NO_UPDATE_CHECK=0` (on) and keep `COSPEC_NO_UPDATE_CHECK=0` off, a
  value that leaves the check on today.
- **The PowerShell profile keeps the wider protection.** `install` calls
  `optOut(env, 'NO_AUTO_CONFIG')` for every shell, so both spellings stop the rc
  edit on bash, zsh and PowerShell. The binary's PowerShell installer makes no
  `NO_AUTO_CONFIG` check and would edit the profile, so for that one cell cospec
  is deliberately a superset of the binary: it protects a managed profile that
  the binary would edit, and never edits one the binary leaves alone. This is
  what cospec did for `OPENSPEC_NO_AUTO_CONFIG=1` before this change, so no rc
  edit a user could stop comes back (a narrower gate would be less safe than
  `main`). The superset is stated on `guide/installation.md`, which owns the
  switch, and the integration test requires `binary || !ours` per value on
  PowerShell and `ours` to leave the profile alone for `1`. Rejected: an
  `openspecSpelling` option that drops the `OPENSPEC_` spelling for PowerShell.
- **CI**: `ci-install-ps1` gets one Pester step per shell (`pwsh`, then
  `powershell`), the `Install-Module Pester` bootstrap repeated per shell since
  each shell has its own module path; `smoke-windows` adds one install step
  under `shell: powershell` beside the `pwsh` one. A bun unit test asserts the
  steps and the installer's constructs so a regression is caught on any machine,
  since the Pester suites need Windows.
- **`WRAPPED_ENV` is untouched.** It already sets `OPENSPEC_NO_COMPLETIONS=1`
  and `OPENSPEC_TELEMETRY=0`; the wrapped binary is never asked to check for an
  update, so it needs no `OPENSPEC_NO_UPDATE_CHECK`.

## Risks / Trade-offs

- The two prefixes have different truthiness (`OPENSPEC_NO_UPDATE_CHECK=0`
  disables the check, `COSPEC_NO_UPDATE_CHECK=0` does not;
  `COSPEC_NO_COMPLETIONS=true` silences the tip, `OPENSPEC_NO_COMPLETIONS=true`
  does not) → documented once in `installation.md`, and every `OPENSPEC_` row of
  the integration test requires cospec's outcome to equal the binary's. No
  `COSPEC_` value that turned a switch on turns it off.
- `OPENSPEC_NO_AUTO_CONFIG=1` stops the PowerShell profile edit although the
  binary's PowerShell installer would not → deliberate, as cospec always did;
  documented on `installation.md`, and guarded so it cannot narrow.
- Windows PowerShell 5.1 is only reachable on a Windows runner → the static
  contract test plus the CI steps; the Pester run itself is CI-only.
- Pester 5.7.1 install under 5.1 needs NuGet/PSGallery bootstrap → the existing
  `-Force -SkipPublisherCheck` install is kept, and the step fails loudly rather
  than skipping.

## Operational surface

- **Bind address / secrets / connection limits:** none; no service is added and
  no secret is read.
- **Runner:** `ci-install-ps1` stays on `windows-latest`; `smoke-windows` stays
  on its Windows matrix runners. Only the step `shell:` changes.
- **Binary versions / arches:** the installer maps x64 and arm64 only; the
  Pester pin (5.7.1) is unchanged. No release asset changes.
