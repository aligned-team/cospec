# Proposal

## Why

A bulk `cospec validate` that covers changes and specs validates every change in
a pool and only then starts the specs' OpenSpec run. Nothing that run reads
comes from the changes, so the command waits for no reason. A trace of the child
processes of `validate --all --strict` over 4 changes and 29 specs shows the
specs' run starting only after the last change run has ended.

## What Changes

- The specs are validated as one more item of the changes' pool. With a bound
  above 1 it is taken first. With a bound of 1 it runs last, as today.
- `--concurrency` bounds the specs' run and the changes' runs together. The
  one-by-one fallback for specs runs inside the one slot.
- When a change's validation fails the command, the pool starts nothing further,
  the specs' one-by-one fallback included, and waits for the runs in flight. The
  same error is printed.

Output, exit codes, JSON and item order do not change. `durationMs` of a spec
item still runs from the sweep's start, and now includes the time it shares the
machine with the change validations.

## Benchmarks

`validate --all --strict` over 29 specs, compiled binaries built the same way
from main and from this change, on an M-series Mac. Runs interleaved, minimum of
30 at 4 changes and of 18, 12 and 8 at 16 changes for bounds 6, 2 and 1. CPU
time counts cospec and the runs it starts.

| Project, bound | Metric    | Before  | After   |
| -------------- | --------- | ------- | ------- |
| 4 changes, 6   | Wall time | 279 ms  | 186 ms  |
| 4 changes, 6   | CPU time  | 730 ms  | 768 ms  |
| 16 changes, 6  | Wall time | 468 ms  | 399 ms  |
| 16 changes, 6  | CPU time  | 2383 ms | 2441 ms |
| 16 changes, 2  | Wall time | 889 ms  | 862 ms  |
| 16 changes, 2  | CPU time  | 2246 ms | 2260 ms |
| 16 changes, 1  | Wall time | 1622 ms | 1620 ms |
| 16 changes, 1  | CPU time  | 2294 ms | 2287 ms |

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-list-validate-extensions`: `--concurrency` bounds the specs' run
  too, the specs are validated beside the changes, and a failed change leaves no
  run behind.

## Impact

- `apps/cli/src/commands/validate.ts` (the bulk branch, `mapPool`,
  `concurrencyBound`'s comment) and its tests.
- `apps/docs/reference/validation-rules.md` and `commands.md`: what
  `--concurrency` bounds.
- No API, flag or dependency change.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
