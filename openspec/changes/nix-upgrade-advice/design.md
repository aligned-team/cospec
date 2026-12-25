# Design

## Context

`detectInstall` (`commands/version.ts`) has no Nix case, so a compiled binary
with no launcher marker falls through to `standalone`. That type drives
`upgradeCommand` (`cospec install`) and `installerEnv`, which sets
`COSPEC_INSTALL_DIR` to the binary's own directory.

A Nix profile holds a symlink straight to
`/nix/store/<hash>-cospec-<version>/bin/cospec`, with no wrapper script.

## Goals / Non-Goals

**Goals:**

- Name a Nix install and give it words, never a command that installs a copy.

**Non-Goals:**

- Which release is offered, majors, rc ordering, or any other install type.
- What `cospec install` does, on a Nix install too.

## Decisions

- Detect on the binary's real path: `InstallProbe` gains `realPath`, filled
  through `realPathByName` for a compiled binary. A path that cannot be read
  falls back to `execPath`; other errors propagate. `installProbe` takes
  `execPath`, so a test reaches the read with a real symlink.
- The test is a `/nix/store/` prefix, checked after `compiled` and before the
  launcher and mise checks, so an inherited launcher marker cannot override it.
  Rejected: `nix/store` anywhere in the path, which a project folder can
  contain.
- The new type is `nix`, with `scope: standalone` and `packageManager: null`.
  Rejected: a flag beside `standalone` (`install` and scripts would still treat
  it as self-replacing), and `packageManager: nix` (it changes an existing key).
- `update.command` is `null` and `update.advice` carries the sentence, set only
  when an update is available. Rejected: prose in `command`, which scripts run,
  and naming a `nix` command, which differs between profile, flake, home-manager
  and system config.
- `cospec install` keeps its behaviour, so there are two readings of one probe.
  `detectChannel` is the detection without Nix, and `currentInstall` uses it for
  `cospec install`. `detectInstall` adds Nix on top, and `reportedInstall` uses
  it for `version` and `feedback`. Rejected: `install.ts` treating `nix` as
  `standalone`, which changes what a store binary from mise or the npm launcher
  gets, since those were never `standalone`.

## Risks / Trade-offs

- [A script matching `install.type == standalone` no longer matches on Nix] →
  the old value was the defect, and the docs name the new one.
- [No Nix on the test machine] → the integration test compiles an entry that
  sets `process.execPath` to a store path, through the shared compile helper,
  and a unit row covers the symlink.
- [`cospec install` on Nix still aims the installer at the store] → outside this
  change. The advice no longer sends anyone there.

## Operational surface

No server, container, bind address or secret is involved. The runtime surface is
the compiled binary on every release arch, as a Nix store path holds it: macOS
and Linux only, since Nix has no Windows store.
