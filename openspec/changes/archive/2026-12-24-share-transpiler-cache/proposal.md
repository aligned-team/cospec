# Proposal

## Why

Bun compiles a source file once and caches the result under the home directory.
Each test that runs the CLI gives it a fresh home, so every one of those runs
compiles cospec's modules again: a fifth of the CPU time of an `init`, and 15%
of a `doctor`. The suites start the CLI thousands of times.

## What Changes

- The test preload points `BUN_RUNTIME_TRANSPILER_CACHE_PATH` into its own
  sandbox, so the CLI runs of a test run share one cache. Entries are keyed by
  content, and the sandbox is removed after the last test.
- Three workarounds for a cache inside a test's home go: `homeSandbox`'s own
  cache path, the directory `completion-install.test.ts` skipped for it, and the
  runs `passthrough-json.test.ts` made with the cache off.
- The `yes | cospec config reset --all` row gets 120 seconds instead of 30.
  `yes` makes the prompt redraw for every line it reads, so on a loaded machine
  the two runs it compares outlast the old deadline.

## Impact

- `apps/cli/test/fixtures/isolate-machine-state.ts`,
  `apps/cli/test/fixtures/support.ts` and three test files.
- No row is added, removed or weakened, and no shipped code changes.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
