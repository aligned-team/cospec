# Proposal

## Why

In an npm install, `bin/cospec.js` starts the platform binary with `spawnSync`
and listens to no signal. Ctrl-C, or a `kill` of the launcher, ends the launcher
at once while the binary, and a tool or editor it started, keeps running: the
shell prompt returns over a running program and the binary's exit code is lost.
Under Deno a binary that is not executable also ends the launcher with exit 0
and no message.

## What Changes

- The launcher waits for the binary and ends as it ends: with its exit code, or
  by the signal that ended it. Where it cannot end by a signal, as when it is
  PID 1, it exits 1.
- A binary killed by a signal the runtime has no name for (a real-time signal,
  SIGEMT on macOS) reads as exit 0 under Node and Bun. It ended the launcher by
  SIGTERM under Node, and with exit 1 under Bun.
- It listens to SIGINT and SIGQUIT and does not pass them on, because a terminal
  key already reaches the binary. It passes SIGTERM and SIGHUP on. On Windows it
  only listens to SIGINT.
- A SIGINT or SIGQUIT sent to the launcher's process alone now ends nothing.
- A binary that cannot be started is one line and exit 1 under Deno too. The
  runtime's own words after the last colon of that line change.
- The pull-request job with a compiled Windows binary also runs the launcher
  under Node against it.

## Capabilities

### New Capabilities

### Modified Capabilities

- `embedded-openspec`, which holds the other requirements on the npm launcher:
  how the launcher ends.

## Impact

- `apps/cli/bin/cospec.js`.
- Tests: `test/integration/npm-launcher.test.ts` (new),
  `test/fixtures/npm-layout.ts` (moved out of `embedded-openspec-only.test.ts`),
  the test-scope lists.
- CI: `.github/workflows/ci.yml`, `scripts/smoke-windows.ps1`. `release.yml` is
  not touched.
- Docs: `apps/docs/reference/commands.md`, `docs/release.md`.
- No command, flag, cospec exit code or `--json` key changes.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [x] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
