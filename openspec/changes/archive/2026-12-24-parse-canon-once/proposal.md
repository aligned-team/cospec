# Proposal

## Why

`init`, `update` and `doctor` each spent two to three seconds of CPU before
doing anything useful. Harness detection asks every tool row whether it holds a
cospec skill or command, and each question read and parsed the embedded workflow
manifest (`canon/workflows/harness.yaml`) again: 75 to 80% of each command's CPU
time was the same YAML document parsed dozens of times. The schema composer does
the same with the shared artifact files, once per type and again for each type's
templates. Every user pays this on every run, and so does CI, where the test
suites run these three commands thousands of times.

## What Changes

- A new `canon/yaml.ts` parses each embedded canon YAML file once per process
  and hands every caller the same frozen document. The embedded canon cannot
  change while a process runs.
- `readWorkflowManifest()` and the schema composer read through it. Their
  `canonDir` override, which tests point at a directory of their own, still
  reads and parses on every call.

No output, exit code or file written changes.

## Benchmarks

User CPU time of one source run in an empty git repository with a private home,
on an M-series Mac under other load (so wall time is not comparable), measured
with bash's `time`:

| Command                       | Before | After  |
| ----------------------------- | ------ | ------ |
| `init --yes --harness claude` | 2.87 s | 0.35 s |
| `update`                      | 2.14 s | 0.30 s |
| `update --check`              | 2.12 s | 0.29 s |
| `doctor`                      | 1.95 s | 0.46 s |

## Impact

- `apps/cli/src/canon/yaml.ts` (new), `apps/cli/src/harness/render.ts`,
  `apps/cli/src/core/schema-compose.ts`.
- No API, dependency or documentation change: the docs site states no timing for
  these commands.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
