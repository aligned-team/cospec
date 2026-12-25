# Proposal

## Why

A cospec installed through Nix is classified as `standalone`, so
`cospec version --check` tells the user to run `cospec install` (issue #150).
That command aims the installer at the store directory. In 1.0.0 it downloads
the release and then writes there: as a normal user it fails with
`Permission denied`, and as root it replaces the store file and exits 0.

## What Changes

- A compiled binary whose real path is under `/nix/store/` is install type
  `nix`.
- `version --check` on a Nix install gives advice in words: update the flake
  input or the package that provides cospec. In `--json`, `update.command` is
  `null` and the new `update.advice` key holds the sentence.
- `cospec feedback` reports the install type `nix` in its environment line.
- `cospec install` does not change. On a Nix install it does what it did before.
- Every other install type behaves as before. Which release is offered does not
  change.

## Capabilities

### New Capabilities

### Modified Capabilities

- `version-report`: the install types have no Nix case, and an available update
  is promised a command for every install.

## Impact

- `apps/cli/src/commands/version.ts`, `apps/cli/src/commands/feedback.ts`.
- Tests: `test/unit/commands/version.test.ts` and a new
  `test/integration/nix-install.test.ts`, which compiles through the shared
  `test/fixtures/compiled-binary.ts`.
- `apps/docs/reference/commands.md`, `apps/docs/guide/installation.md`.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
