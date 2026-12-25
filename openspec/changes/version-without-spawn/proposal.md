# Proposal

## Why

cospec asserts the wrapped OpenSpec's version before the first call it makes in
a process, and it asked by starting the binary with `--version`. Every command
that calls the binary therefore paid for a second runtime startup before its own
work: `list`, `status`, `instructions`, `archive`, `doctor`, `init` and `update`
alike. The answer is already on disk. The binary prints the `version` of its own
`package.json`, which cospec has just resolved to find the binary.

## What Changes

- `wrappedOpenspecVersion()` reads the version from the resolved package's
  `package.json`, or, for the embedded copy, takes the version cospec extracts
  it under. It starts no process.
- The assertion is a function of its own, `assertOpenspecVersion()`, which
  `config` and `workset` call before they hand the terminal over, instead of
  starting the binary with `--version` a second time.
- A manifest that states no version, or cannot be parsed, counts as an unknown
  version and is refused, as when the binary could not answer.

The accepted range, the refusal message and `COSPEC_ALLOW_OPENSPEC_DRIFT` are
unchanged.

## Benchmarks

Source runs in an empty project, the median of 15 runs of each version,
alternating, on an M-series Mac. CPU time includes the wrapped binary's.

| Command          | Metric    | Before | After  |
| ---------------- | --------- | ------ | ------ |
| `list --json`    | Wall time | 176 ms | 136 ms |
| `list --json`    | CPU time  | 224 ms | 178 ms |
| `schemas --json` | Wall time | 166 ms | 126 ms |
| `schemas --json` | CPU time  | 212 ms | 167 ms |

## Impact

- `apps/cli/src/core/openspec.ts`, `commands/config.ts`, `commands/workset.ts`,
  `commands/list.ts`, `commands/validate.ts`; the version bullet in
  `docs/architecture.md`.
- No API, dependency or docs site change: the site does not say how the version
  is read.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
