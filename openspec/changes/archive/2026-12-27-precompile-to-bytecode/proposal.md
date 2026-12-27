# Proposal

## Why

Every cospec command starts one or more processes of the same executable, and
each one parses the bundled JavaScript again: cospec's own and OpenSpec's, whose
file alone is 1.6 MB. With `BUN_JSC_verboseDiskCache=1`, a build of `main`
reports 18 modules parsed and none loaded from a stored form for `--version`,
and 30 parsed for `schemas`, which is two processes. No compile site passes
`--bytecode`.

## What Changes

- The four compile sites (`release.yml`, `ci.yml`, `apps/cli/mise.toml`,
  `test/fixtures/compiled-binary.ts`) add `--bytecode --format=esm` after
  `--splitting`, so the executable holds its modules already parsed. Bun needs
  the ESM format to keep code splitting.
- The static scan of compile sites requires both flags.
- A compiled-binary test proves that the stored form is used, and
  `scripts/smoke-windows.ps1` checks the same on Windows.
- `--version` then reports 17 modules from the stored form and 1 parsed, and
  `schemas` 28 and 2. The parsed one in each process is Bun's own.

One Linux x64 host still builds all eight targets. Bytecode does not depend on
the architecture. A Bun of another engine version ignores it and parses the
source. The binary grows by 8.5 to 8.6 MB on every target (4.2 to 4.3 MB
gzipped): darwin-arm64 goes from 92.4 to 101.0 MB. That cost is accepted.

No source file changes. Output, exit codes, JSON documents and written files
stay the same, with one exception. A split chunk is named `<name>-<hash>.js`,
and these flags change the eight-character hash. It shows in the frames of a
stack trace, such as a crash prints. Lines and columns are the same. The hash
comes from the chunk, so it is no contract.

## Benchmarks

Compiled binaries on macOS arm64, wall and CPU time, the minimum of 8
interleaved runs, on a loaded machine (load 10 to 30).

| Command                      | Metric     | Before       | After        |
| ---------------------------- | ---------- | ------------ | ------------ |
| `--version`                  | wall / CPU | 20 / 21 ms   | 11 / 12 ms   |
| `list`                       | wall / CPU | 108 / 149 ms | 55 / 93 ms   |
| `validate <change> --strict` | wall / CPU | 123 / 170 ms | 68 / 114 ms  |
| `apply <change>`             | wall / CPU | 186 / 243 ms | 98 / 154 ms  |
| `doctor`                     | wall / CPU | 192 / 263 ms | 86 / 156 ms  |
| `validate --all --strict`    | wall / CPU | 265 / 681 ms | 171 / 471 ms |

## Impact

- `.github/workflows/release.yml` (the compile step's command and comment only),
  `.github/workflows/ci.yml`, `apps/cli/mise.toml`.
- `apps/cli/test/fixtures/compiled-binary.ts`,
  `apps/cli/test/integration/openspec-in-executable.test.ts`,
  `apps/cli/test/unit/compile-autoload-flags.test.ts`,
  `apps/cli/test/integration/smoke-windows.test.ts` (new, with its row in
  `test/fixtures/test-scope.ts`), `scripts/smoke-windows.ps1`.
- `docs/release.md`, `docs/architecture.md`, `.agents/shared.md` and the
  `CLAUDE.md` / `AGENTS.md` blocks synced from it.
- No API or dependency change. No `apps/docs` change: no page states a download
  size, and the flags it names stay true. No spec change: every requirement of
  `embedded-openspec` stays true.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [x] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
