# Proposal

## Why

To find the machine-global config file, `readGlobalConfig` starts
`openspec config path`, a whole OpenSpec process, to learn one path. A trace
shows that run in `init`, `update`, twice in `doctor`, and in root selection
when the walk finds no root. cospec already computes the same folder in code, in
`core/completion-tip.ts`, so the rule also exists twice.

## What Changes

- One module, `core/global-config.ts`, computes the folder and the file path by
  the pinned binary's `getGlobalConfigDir` and `getGlobalConfigPath` rule. The
  reader of the global config and the completion tip both use it.
- `readGlobalConfig` starts no process in a normal run. It still starts
  `config path` where that run is itself the command's answer: a directory no
  process can start in, and a path that holds a line break.
- A contract test holds the function to the pinned binary's own `config path`.

Exit codes, stdout, stderr, JSON and files written are unchanged, with one
theoretical exception: a relative `XDG_CONFIG_HOME` that starts with U+FEFF.
Decoding the child's output dropped that character, so cospec read another file
than OpenSpec does. It now reads OpenSpec's. `cospec config path` stays a
passthrough.

## Benchmarks

Source runs in one scratch project on an M-series Mac, base and final code
interleaved, the minimum of 30 runs (two rounds of 15). CPU time includes the
wrapped binary's. Other work was running on the machine.

| Command                         | Metric    | Before | After  |
| ------------------------------- | --------- | ------ | ------ |
| `update --check`                | Wall time | 138 ms | 91 ms  |
| `update --check`                | CPU time  | 226 ms | 175 ms |
| `doctor`                        | Wall time | 264 ms | 166 ms |
| `doctor`                        | CPU time  | 386 ms | 274 ms |
| `list`, with a root (unchanged) | Wall time | 126 ms | 126 ms |

## Impact

- `apps/cli/src/core/global-config.ts` (new), `core/root.ts`,
  `core/completion-tip.ts`; comments in `core/global-profile.ts` and
  `commands/update.ts`.
- New integration, contract and unit tests.
- `docs/architecture.md` says how the file is found. No docs site change: no
  page there says it. No dependency or API change, and no spec delta: the living
  requirements name the file, which is the same.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
