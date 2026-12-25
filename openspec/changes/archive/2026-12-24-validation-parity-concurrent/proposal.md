# Proposal

## Why

`validation-parity.test.ts` is the slowest contract file: 245 to 400 seconds on
a CI runner, more than any shard of the suites should take, and the last file a
local contract run waits for. Its rows each build their own projects and spend
their time waiting for cospec and the pinned binary, yet run one at a time.

## What Changes

- The rows run with `test.concurrent` and a 240-second deadline, as
  `unreadable-managed-files.test.ts` runs its cells.
- The three checks over what the rows recorded (38.0, 19.1 and 19.2) stay plain
  tests, which Bun runs after the concurrent ones before them.

## Impact

- `apps/cli/test/contract/validation-parity.test.ts` only. Its 604 tests keep
  their names and their assertions.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
