# Proposal

## Why

Bun autoloads files from the invocation directory before any cospec code runs.
It reads `.env`, `.env.local` and the `NODE_ENV`-named `.env.<mode>` files into
`process.env`, and it reads `./bunfig.toml`, whose `preload` runs a project
script and whose `define` rewrites `process.env.*` reads in source Bun
transpiles. This happens in the dev entry (`bun run apps/cli/src/index.ts`), in
the compiled release binary on every platform target (Bun's compile flags
default to loading both), and in the second Bun cospec starts to run the
OpenSpec bundle (`process.execPath` with `BUN_BE_BUN=1`, which is a plain Bun
that ignores the compile flags). OpenSpec under Node does none of it.

Bun also reads the working directory's `.npmrc`: an import it cannot resolve —
the OpenSpec bundle's optional `picomatch` import, run from a directory with no
`node_modules` — is installed from the registry that file names, then run. So a
project whose `.npmrc` names a hostile registry gets its package executed in the
wrapped child, with `--no-env-file` and `--config` in place; with no `.npmrc`
the same import still fetches from registry.npmjs.org into the user's Bun cache,
a network call and a home write the binary under Node never makes.

So a project's `.env` changes how cospec behaves (`XDG_CONFIG_HOME` moves the
machine-global config, `COSPEC_NO_UPDATE_CHECK` and the other opt-outs flip,
`NO_COLOR` changes output) and reaches every child cospec spawns: the wrapped
binary, `git`, the installer. A project's `bunfig.toml` with a `preload` runs
arbitrary code from the working directory whenever a user runs `cospec` or
`cospec config` in an untrusted checkout. cospec's process environment and
configuration must be exactly what the invoking shell passed.

## What Changes

- Every release compile (`.github/workflows/release.yml`, `mise run build`, the
  standalone pack smoke) passes `--no-compile-autoload-dotenv`,
  `--no-compile-autoload-bunfig`, `--no-compile-autoload-tsconfig` and
  `--no-compile-autoload-package-json`, so a compiled cospec reads nothing from
  its working directory. The two defaults-off flags are passed explicitly so a
  Bun default change cannot reopen them.
- Every Bun runtime cospec starts, piped (`spawnRaw`) or a terminal handover
  (`preloadedArgv`, `workset open`, `config edit|profile|reset`), receives
  `--no-env-file`, `--config=<an empty cospec-written bunfig>` and
  `--no-install` after the preload pairs, so the wrapped binary runs as it does
  under Node (no `.env`, no `bunfig.toml`, no install from a project's `.npmrc`)
  and the readdir preload stays first.
- Every way of running cospec from source passes the same three runtime flags:
  the `mise run cospec` and `dev` tasks (the `--config` path relative to the
  config root mise runs them in, so no checkout path can break it),
  `scripts/generate-self`, the tests' spawner (every test that starts the entry
  builds its argv through one `entryArgv` helper), and the eval and bench
  harnesses' source-entry spawns.
- `WRAPPED_ENV` is unchanged. Nothing is scrubbed from `process.env` after
  startup: the loading is turned off with Bun's documented switches.
- Tests prove it: a project holding `.env` and a preloading `bunfig.toml` has no
  effect on cospec or on its children, through the dev entry and a terminal
  handover (differential against the 1.17.0 binary under Node), and through the
  compiled binary; a project `.npmrc` naming a registry that serves a marker
  package is never asked, through the compiled binary and a real Bun, each with
  a negative control; and a static test over every compile invocation, every
  source run and every test spawn of the entry.
- Docs: `apps/docs/reference/configuration.md` states the rule on the page that
  owns the process environment; `docs/architecture.md` and `.agents/shared.md`
  record the discipline.

## Capabilities

### New Capabilities

### Modified Capabilities

- `embedded-openspec`: adds the requirements that the compiled binary and every
  Bun runtime cospec starts autoload nothing from the working directory, and
  that the wrapped call's argv keeps the readdir preload first.

## Impact

- `.github/workflows/release.yml`, `apps/cli/mise.toml`, `mise.toml`,
  `scripts/generate-self`, `apps/cli/src/core/openspec.ts`,
  `apps/cli/src/core/handover-preload.ts`, `apps/cli/src/core/preload-file.ts`
  (the empty bunfig), `apps/cli/src/core/bun-isolation.ts` (the flags helper;
  `commands/config.ts` and `workset.ts` already build their argv through
  `preloadedArgv`), the tests' spawner (`apps/cli/test/fixtures/support.ts`, the
  oracle's runtime), `e2e/eval` and `packages/bench` source-entry spawns.
- New tests: `apps/cli/test/contract/no-cwd-autoload.test.ts`,
  `apps/cli/test/unit/compile-autoload-flags.test.ts`, rows in
  `apps/cli/test/unit/core/bun-isolation.test.ts` and
  `apps/cli/test/integration/pack-standalone.test.ts`, and the fixture
  `apps/cli/test/fixtures/hostile-registry.ts` (the registry the `.npmrc` rows
  name).
- No `--json` document, exit code or command surface changes.
- Launcher residual: `apps/cli/bin/cospec.js` started under Bun
  (`bun cospec.js`, `bun run --bun`, `bunx --bun`, and `bunx` or `bun run` on a
  machine without Node) inherits Bun's own autoload before its first line; see
  the design's table.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [x] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [x] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
