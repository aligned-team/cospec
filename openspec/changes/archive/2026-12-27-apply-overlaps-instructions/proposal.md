# Proposal

## Why

`cospec apply` runs two read-only OpenSpec calls one after the other: `validate`
for a change with delta specs, then, on a clear gate, `instructions apply`. Each
takes about 65 ms in its own process, and the second is given nothing from the
first's answer, so about a third of a clear `apply` is a wait that is not
needed. Agents run `apply` before every implementation.

## What Changes

- For a change whose validation is delegated, `apply` starts
  `instructions apply` as soon as `validate` has been started, unless cospec's
  own findings already hold an ERROR. It reads the answer where it reads it
  today.
- When the gate has rewritten `blocking-changes.md`, the instructions are asked
  for again.
- Exit codes, stdout, stderr, JSON documents and project files do not change.

The cost: a refused or blocked `apply` of such a change makes the second run and
does not use it. That answer, or failure, is shown nowhere. `apply` exits once
the run is over.

## Capabilities

None. Behaviour is identical and no performance target becomes a requirement, so
this change has no delta spec.

## Benchmarks

Compiled binaries of `main` (95b0cd32) and of this change on macOS arm64, 25
interleaved runs of `cospec apply` in a scratch project, load average 7 to 12.
Wall time is minimum / median; CPU time is the minimum and includes the OpenSpec
runs. "8 references" is the same project with `references:` to eight stores of
29 capabilities each.

| Case                             | Metric | Before       | After        |
| -------------------------------- | ------ | ------------ | ------------ |
| Clear gate, exit 0               | Wall   | 205 / 212 ms | 137 / 141 ms |
| Clear gate, exit 0               | CPU    | 268 ms       | 271 ms       |
| Clear gate, second series        | Wall   | 212 / 224 ms | 140 / 149 ms |
| Clear gate, second series        | CPU    | 278 ms       | 280 ms       |
| Hard blocker, exit 2             | Wall   | 123 / 133 ms | 123 / 133 ms |
| Hard blocker, exit 2             | CPU    | 162 ms       | 254 ms       |
| Error only OpenSpec finds, 1     | Wall   | 123 / 126 ms | 123 / 129 ms |
| Error only OpenSpec finds, 1     | CPU    | 160 ms       | 257 ms       |
| 8 references, clear gate         | Wall   | 250 / 260 ms | 176 / 186 ms |
| 8 references, clear gate         | CPU    | 359 ms       | 364 ms       |
| 8 references, hard blocker       | Wall   | 126 / 130 ms | 162 / 182 ms |
| 8 references, hard blocker       | CPU    | 167 ms       | 352 ms       |
| 8 references, only OpenSpec errs | Wall   | 130 / 137 ms | 164 / 188 ms |
| 8 references, only OpenSpec errs | CPU    | 173 ms       | 353 ms       |

A blocked or refused `apply` costs about 95 ms more CPU and no more wall time in
a plain project. The unused run can take longer than `validate`: with eight
referenced stores a blocked or refused `apply` is 35 to 50 ms slower and uses
about 180 ms more CPU.

## Impact

- `apps/cli/src/commands/apply.ts`, and `commands/validate.ts` for a hook
  between starting the delegated `validate` and reading its answer.
- `docs/architecture.md`. No apps/docs page: nothing it states changes. No
  dependency change.
- Covers `cospec apply` and `cospec instructions apply --change`. Legacy
  schemas, types without delta specs, `validate`, `archive` and `sync-specs` do
  not change.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
