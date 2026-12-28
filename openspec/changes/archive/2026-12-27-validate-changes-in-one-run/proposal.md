# Proposal

## Why

A bulk `cospec validate` starts one OpenSpec process for every change, up to 6
at a time. OpenSpec answers for every change from one process
(`validate --changes`), so all but one of those starts is waste, and CPU time
grows with each change. A trace of `validate --all --strict` over 16 changes
shows 17 OpenSpec runs: one `--specs` and one per change.

## What Changes

- A bulk scope with two or more changes to ask OpenSpec about asks for them in
  one `openspec validate --changes` run, beside the `--specs` run.
- A change the one run does not answer for as a run of its own would is asked
  for alone. So is every change when the one run fails or the living specs
  cannot be listed.
- With one change to ask for, or none, today's calls stay.
- `--concurrency` still bounds what OpenSpec validates at once. It is passed to
  the one run.
- The pool of per-change runs goes.

Output, exit codes, JSON keys, values and item order do not change. Where
several changes would each end the command, the first in name order is now
always the one reported; main reported whichever run ended first. `durationMs`
of a change OpenSpec validates now includes the wait for the one run.

## Benchmarks

`cospec validate --all --strict` over 29 living specs, compiled binaries from
main (`b0e59b09`) and this change, macOS arm64, minimum of 20 interleaved runs.
CPU time counts cospec and the runs it starts.

| Changes | Wall before | Wall after | CPU before | CPU after |
| ------- | ----------- | ---------- | ---------- | --------- |
| 1       | 85 ms       | 84 ms      | 210 ms     | 210 ms    |
| 2       | 85 ms       | 84 ms      | 295 ms     | 239 ms    |
| 4       | 114 ms      | 104 ms     | 494 ms     | 334 ms    |
| 16      | 259 ms      | 202 ms     | 1585 ms    | 646 ms    |
| 40      | 524 ms      | 410 ms     | 3727 ms    | 1132 ms   |

One case is slower: when every change is asked for alone, they are asked one at
a time where main ran up to 6 at once, so with a living spec that links out of
the project (one other living spec, minimum of 9) `validate --changes --json`
takes 99, 330 and 758 ms at 4, 16 and 40 changes against 44, 93 and 188 ms.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-list-validate-extensions`: a bulk validation asks OpenSpec for its
  changes in one run, and `--concurrency` bounds the changes validated at once
  and the OpenSpec runs in flight.

## Impact

- `apps/cli/src/commands/validate.ts` (the bulk branch, `validateChange`,
  `mapPool`) and its tests.
- `apps/docs/reference/validation-rules.md` and `commands.md`, and
  `docs/validation.md`: how a bulk run asks OpenSpec and what `--concurrency`
  bounds.
- No API, flag or dependency change.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
