# Proposal

## Why

`compile-autoload-flags.test.ts` is documented as failing on any source run of
the entry that omits `--no-env-file`, `--config=<empty bunfig>` and
`--no-install`, a test spawn included. It does not: it only recognises a spawn
whose entry is spelled `CLI_ENTRY` or `cliEntry()`, so
`['bun', entry, 'update']` in `profiles-init.test.ts` ran with none of the flags
and passed.

## What Changes

- A spawn-time guard in the test preload (`test/fixtures/bun-spawn-guard.ts`,
  wired in `test/fixtures/isolate-machine-state.ts`) refuses a run of cospec's
  entry or the wrapped OpenSpec binary under Bun without `--no-env-file`,
  `--config=<empty bunfig>` and `--no-install` before the script path. It reads
  the argv, not the source, so no argv spelling of the entry's path or of the
  running Bun escapes it under `bun test`. It reaches `Bun.spawn`,
  `Bun.spawnSync`, a pty run and `node:child_process`, whose `spawnSync` is
  wrapped to throw the refusal instead of returning it as its error. It does not
  reach `Bun.$`, a command line a shell runs, `-e`/`--eval` code that imports
  the entry, a copy of the Bun binary under another name, a Bun found only
  through the spawn's own `PATH`, or a spawn outside `bun test`. The `--config`
  must name an empty bunfig (it exists and parses to `{}`), since a bunfig with
  a `preload` runs code. The script is resolved against a preceding `--cwd`, and
  an extensionless path is tried with `.ts`. A run that leaves the flags out on
  purpose sets `COSPEC_TEST_UNISOLATED_BUN` to its reason in its own `env`: the
  preload deletes the variable from `process.env`, so an export in the shell
  opts nothing out. `test/unit/support-machine-isolation.test.ts` pins the
  guard, and its probe checks that every bunfig that loads the preload carries
  the guard.
- `test/unit/compile-autoload-flags.test.ts` finds every spawn of Bun by the
  program that starts its argv or command line, whatever the entry is called, in
  the TypeScript under `apps/cli/test`, `packages` and `e2e` and in every file
  under `scripts`. The program may be a variable used as the program of
  `spawn`/`spawnSync`/`execFile`/`execFileSync`, a runtime with `!`,
  `as <type>`, `?? <fallback>` or a template literal around it, `process.argv0`,
  a runtime another scanned file exports, `${runtime}` at a shell string's
  command position, or `bun` after `-c`, `-lc` or `-ec`. The flags count only
  before the script path. A spawn must carry them or be counted, per file, in
  the `BUN_SPAWNS` table with the reason it needs none. A self-test plants each
  spelling in a copy of the tree, and a second spawn with a row's head fails
  until the row counts it. The test also lists every file that uses the guard's
  opt-out. A `--config` counts only when it names `bunfig.empty.toml`, and
  `fork` is among the callees. A comment names what a text scan cannot see.
- `test/contract/profiles-init.test.ts` runs its two copies of the source entry
  with `SOURCE_RUN_FLAGS`, and `test/unit/support-test-scope.test.ts` builds its
  guard argv with `entryArgv`.
- `test/contract/doctor-parity.test.ts` and
  `test/integration/opt-out-switches.test.ts` run the pinned OpenSpec binary
  under Bun with `bunIsolationFlags()`, as
  `test/contract/support/upstream-oracle.ts` does, and leave `BUN_SPAWNS`.
- The bench's openspec arm (`packages/bench/src/sandbox.ts`, `mechanical.ts`)
  runs the pinned binary through `openspecArgv`, with the same three flags as
  `cospecSourceArgv`, so a `.env`, `bunfig.toml` or `.npmrc` in a scenario's
  sandbox cannot change a run that stock OpenSpec makes under Node; its
  `BUN_SPAWNS` row is dropped.
- `.agents/shared.md` (and the generated `CLAUDE.md` and `AGENTS.md`) and
  `docs/architecture.md` say what each guard covers and what neither sees.
  `FS_READERS` lists the packages the scan now reads.

## Impact

Tests, test fixtures and the bench's openspec-arm argv; nothing under
`apps/cli/src` changes. A new spawn of Bun without the flags fails the unit
suite until it is classified, and a test that runs the entry or the wrapped
binary under Bun without them fails when it spawns.
