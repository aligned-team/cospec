# Tasks

## 1. Compile flags

- [x] 1.1 Add
      `--no-compile-autoload-dotenv --no-compile-autoload-bunfig --no-compile-autoload-tsconfig --no-compile-autoload-package-json`
      to the compile in `.github/workflows/release.yml` and to
      `apps/cli/mise.toml` `build`, and verify with
      `bun test test/unit/compile-autoload-flags.test.ts` (new, written first:
      fails on main, names both files)
- [x] 1.2 Give `apps/cli/test/integration/pack-standalone.test.ts` one
      compile-argv helper carrying the four flags for its three compiles, and
      verify with the static scan in `test/unit/compile-autoload-flags.test.ts`
      passing over that file

## 2. Runtime flags on every Bun cospec starts

- [x] 2.1 Write the empty bunfig through `core/preload-file.ts` (extension
      `toml`, cache then temp-dir fallback) behind one helper that returns
      `--no-env-file`, `--config=<path>` and `--no-install` (auto-install is the
      only thing that reads a project's `.npmrc`), and verify with
      `bun test test/unit/core/bun-isolation.test.ts` (new; rows for the flags,
      and a real Bun against a registry the project's `.npmrc` names, with a
      control without `--no-install`)
- [x] 2.2 Append the helper's flags after the preload pairs in `spawnRaw`
      (`core/openspec.ts`) and `preloadedArgv` (`core/handover-preload.ts`),
      keep `config.ts` and `workset.ts` building their argv through
      `preloadedArgv`, and verify with
      `bun test test/unit/core/openspec.test.ts` and
      `bun test test/unit/core/handover-preload.test.ts` (rows for the flags and
      the readdir-preload-first order)

## 3. Source entry

- [x] 3.1 Pass the three runtime flags (the empty bunfig committed as
      `bunfig.empty.toml`; the `--config` path relative in the two mise tasks,
      which run in the config root, so no checkout path can break them) in
      `mise.toml` `cospec`, `apps/cli/mise.toml` `dev`, `scripts/generate-self`,
      the tests' spawner (`cospec()` in `test/fixtures/support.ts`) and the eval
      and bench source-entry spawns (`e2e/eval/agent.ts`, `e2e/eval/context.ts`,
      `packages/bench/src/sandbox.ts`, `complete-timing.ts`, `mechanical.ts`),
      and verify with `bun test test/contract/no-cwd-autoload.test.ts` (new,
      written first: fails on main)
- [x] 3.2 Give the contract oracle's Bun runtime the same flags and keep the
      differential rows on `{ runtime: 'node' }`, and verify with the
      `matches the 1.17.0 binary under Node` row in
      `test/contract/no-cwd-autoload.test.ts`
- [x] 3.3 Add the child-environment row (a logging `git` on `PATH` under
      `doctor`'s hooks probe) and verify with
      `bun test test/contract/no-cwd-autoload.test.ts`
- [x] 3.4 Add the terminal-handover row (`config reset --all` on a
      pseudo-terminal in the hostile project, against the binary under Node) and
      verify with `bun test test/contract/no-cwd-autoload.test.ts`
- [x] 3.5 Build every test's spawn of the entry through one `entryArgv` helper
      in `test/fixtures/support.ts`, extend the static scan to
      `apps/cli/test/**` (a raw `[process.execPath, CLI_ENTRY, ...]` fails it),
      and verify with `bun test test/unit/compile-autoload-flags.test.ts`

## 4. Compiled binary

- [x] 4.1 Add the hostile-project rows, with a negative control compiled without
      the flags, to `apps/cli/test/integration/pack-standalone.test.ts` and
      verify with `bun test test/integration/pack-standalone.test.ts` from
      `apps/cli` (the `test:pack:standalone` command)
- [x] 4.2 Add the `.npmrc` row (a registry serving a marker `picomatch`, with a
      negative control that runs the extracted bundle without `--no-install`) to
      the same file and verify with the same command

## 5. Docs and agent guidance

- [x] 5.1 State the rule, the four compile flags, the three runtime flags and
      the launcher residual (every start of the launcher under Bun) on
      `apps/docs/reference/configuration.md` (new "The process environment"
      section), and verify with `mise run docs:build`
- [x] 5.2 Update `docs/architecture.md` (the wrapped-spawn paragraph) and
      `.agents/shared.md` (Wrapped-call discipline), run `mise run agents:sync`,
      and verify with `mise run agents:check`
- [x] 5.3 Record each verification row's observed evidence in `verification.md`
      from the named single test files, and verify with
      `mise run cospec -- validate no-cwd-autoload --strict`
