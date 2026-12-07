# Tasks

## 1. The scan

- [x] 1.1 Replace the name-based `RAW_ENTRY_SPAWN` scan in
      `apps/cli/test/unit/compile-autoload-flags.test.ts` with a scan by the
      program that starts an argv or command line, and verify that
      `bun test test/unit/compile-autoload-flags.test.ts` reports every planted
      spelling in a copy of the tree
- [x] 1.2 Add the `BUN_SPAWNS` table with a reason per row, and verify that a
      test fails on a row that classifies no spawn and on a spawn in no row

## 2. The offenders

- [x] 2.1 Run the two source copies in
      `apps/cli/test/contract/profiles-init.test.ts` with `SOURCE_RUN_FLAGS` and
      build the guard argv in `apps/cli/test/unit/support-test-scope.test.ts`
      with `entryArgv`, and verify that both files pass with their pass counts
      unchanged

## 3. The docs

- [x] 3.1 Make `.agents/shared.md` and `docs/architecture.md` state what the
      test now does, run `mise run agents:sync`, and verify that
      `mise run agents:check` passes

## 4. The spawn-time guard

- [x] 4.1 Add `apps/cli/test/fixtures/bun-spawn-guard.ts` and call it from the
      wrapped `Bun.spawn`/`Bun.spawnSync` in
      `apps/cli/test/fixtures/isolate-machine-state.ts`, with
      `node:child_process`'s `spawnSync` rethrowing the refusal, and verify that
      `bun test test/unit/support-machine-isolation.test.ts` passes: 28 pass, 0
      fail. A run of the entry without the flags throws through `Bun.spawn`,
      `Bun.spawnSync` (both call forms), `spawnSync`, `execFileSync` and
      `spawn`; through `process.execPath`, a renamed variable and a relative
      path; for the wrapped binary; and with the flags after the entry. With the
      flags before the entry, or with `COSPEC_TEST_UNISOLATED_BUN` set, it runs.
      `git`, `sh`, `bun --version`, `bun build` and `bun test` pass untouched.
      The probe from each of the four bunfig roots reports 2 pass. Observed
      under Bun 1.4.4: `node:child_process` spawns go through
      `Bun.spawn`/`Bun.spawnSync`; `Bun.$` does not; `spawnSync` returns a throw
      from `Bun.spawnSync` as its result's `error`
- [x] 4.2 Run spawning test files one at a time under the guard and verify none
      breaks: `core/handover-preload` 7 pass (after the guard learned that `-e`
      takes a value and that inline code is no path), `core/bun-isolation` 9,
      `core/readdir-preload` 7, `json-envelope` 34, `core/openspec` 31,
      `support-env` 6, `contract/no-cwd-autoload` 6,
      `contract/handover-prevalidation` (pty) 73,
      `integration/check-commit-hook-env` 2, bench `mechanical` 48, `sandbox` 3
      and `planted` 10, all 0 fail

## 5. The static scan's gaps

- [x] 5.1 Read a runtime variable as the program of `spawn`, `spawnSync`,
      `execFile` and `execFileSync`; strip `!`, `as <type>`, `?? <fallback>` and
      a template literal from a first argv element; add `process.argv0`,
      runtimes exported by another scanned file, `${runtime}` at a shell
      string's command position and `-lc`/`-ec`; count the flags only before the
      script path; give each `BUN_SPAWNS` row a count per file; and verify that
      `bun test test/unit/compile-autoload-flags.test.ts` passes: 26 pass, 0
      fail, with each new spelling planted and reported, a second spawn with a
      row's head reported, and the opt-out's users listed
- [x] 5.2 Run `apps/cli/test/contract/doctor-parity.test.ts` and
      `apps/cli/test/integration/opt-out-switches.test.ts` with
      `bunIsolationFlags()` and drop their rows, and verify both pass with no
      test added or removed: 29 pass and 85 pass, 0 fail, 0 skip
- [x] 5.3 Make `.agents/shared.md` and `docs/architecture.md` say what the
      spawn-time guard refuses, what the scan covers and what neither sees, run
      `mise run agents:sync`, and verify that `mise run agents:check` reports
      all shared blocks in sync

## 6. The re-review's findings

- [x] 6.1 Delete `COSPEC_TEST_UNISOLATED_BUN` from `process.env` in the preload
      before `Bun.spawn` is wrapped, so only a spawn's own `env` opts out, and
      verify that `bun test test/unit/support-machine-isolation.test.ts` passes
      with a new row: a child `bun test` run whose parent environment exports
      the variable sees it unset and a bare run of the entry still throws. 33
      pass, 0 fail
- [x] 6.2 Make the spawn-time guard require that a `--config` (either spelling,
      resolved against the spawn's cwd) names an existing file that
      `Bun.TOML.parse` reads as `{}`, and make the static scan accept
      `SOURCE_RUN_FLAGS`, `bunIsolationFlags()` or a `--config=` value that
      names `bunfig.empty.toml`, and verify the rows: a preloading, a missing
      and a broken config are refused, the repository's empty bunfig, the one
      `bunIsolationFlags()` writes and a cwd-relative empty one pass, and a
      planted `--config=/real/bunfig.toml` (and a template naming `bunfig.toml`)
      is reported. In the real tree the tighter rule flagged only
      `packages/bench/test/unit/mechanical.test.ts`, whose four
      `scoreMechanical('/repo-root-unused', ...)` calls spawn the entry with a
      `--config` that does not exist: they now take a scratch root that holds a
      copy of `bunfig.empty.toml`.
      `bun test test/unit/compile-autoload-flags.test.ts`: 26 pass, 0 fail;
      bench `mise run test:bench`: 354 pass, 0 fail
- [x] 6.3 State what is true in the proposal, name the unrefused spellings
      (extensionless entry, entry relative to `--cwd`, `-e` code that imports
      the entry, a copied or hard-linked Bun, a Bun found only through the
      spawn's own `PATH`) in the guard's header and both docs, resolve the
      script against a preceding `--cwd`, try `.ts` on a path that does not
      exist, add `fork` to the scan's callees, and verify the rows in
      `support-machine-isolation.test.ts` and the planted `fork` row
- [x] 6.4 Stop the guard's walk at `-e`, `--eval`, `-p` and `--print`, say in
      its header that a fixture at a path ending in `apps/cli/src/index.ts` is
      refused on purpose, and verify that `['bun', '-p', '1+1', <entry>]` is not
      refused, in both flag spellings
- [x] 6.5 Give the bench's openspec arm `openspecArgv` (the same three flags as
      `cospecSourceArgv`, so the arm stays a stock-OpenSpec run that reads
      nothing from the sandbox) and drop its `BUN_SPAWNS` row, and verify that
      the new `sandbox.test.ts` rows pass: the argv shape, and a run in a
      directory with a preloading `bunfig.toml` that does not load it (a run
      without the flags does). Bench: 354 pass, 0 fail
- [x] 6.6 Bring `.agents/shared.md` and `docs/architecture.md` in line with both
      guards, run `mise run agents:sync`, and verify that
      `mise run agents:check` reports all shared blocks in sync
- [x] 6.7 Run the spawning test files one at a time and verify they pass:
      `contract/doctor-parity` 29, `integration/opt-out-switches` 85,
      `contract/profiles-init` 67, `unit/support-test-scope` 44,
      `unit/core/bun-isolation` 9, `integration/leftover-no-consent` (pty) 3,
      `integration/generate-self-home` 2, `e2e/eval/context` 5, all 0 fail
