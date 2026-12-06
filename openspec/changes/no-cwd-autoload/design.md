# Design

## Context

Bun reads project files from the current directory at startup, before the
entry's first line. Facts below were observed on Bun 1.4.4 (the `mise.toml` pin)
with a hostile project directory holding `.env`, `.env.local`,
`.env.development`, `.env.production`, a `bunfig.toml` with `preload` (and, in a
second project, a `[define]` table), a `tsconfig.json` with `paths` and a
`package.json` with `imports`, and read against Bun's documentation for that
version: `https://bun.com/docs/runtime/environment-variables` (automatic
loading, `--no-env-file`, `bunfig` `env = false`),
`https://bun.com/docs/runtime/bunfig` (`preload`, `define`, `--config`, global
files read only by package-manager commands), and
`https://bun.com/docs/compiler/executables` ("Disabling autoloading": `.env` and
`bunfig.toml` load by default in a compiled executable, `tsconfig.json` and
`package.json` do not; `BUN_BE_BUN=1` makes the executable act as the `bun`
CLI). The `bundler/executables` page the docs index still lists is gone; the
compiler page is its successor.

Re-observed at implementation on the same Bun (a project holding `.env`,
`.env.local`, a `bunfig.toml` with `preload`, run from a scratch HOME): a `.env`
never overrides a variable the shell exported, so it changes behaviour only for
unset ones (`XDG_CONFIG_HOME` unset in the shell: `config path` printed the
`.env`'s); `bun test` sets `NODE_ENV=test`, under which Bun skips `.env.local`;
`bun file.js` and `bun run ./file.js` load the files even for a file with a node
shebang, while a bin resolved through `node_modules/.bin` (`bun run name`,
`bunx name`) runs under Node and loads nothing, and `bun run --bun name` loads
nothing either (Bun fakes `node` for it). Only the invocation directory is read:
the same files one or two directories up were not loaded. `$HOME/.bunfig.toml`
and `$XDG_CONFIG_HOME/.bunfig.toml` are read by package-manager commands only,
never by a run.

| Surface                                                                                                                     | File                                                                                                                                 | Loaded?                                       | Effect                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) dev entry, `bun run apps/cli/src/index.ts` / `bun <file>`                                                               | `.env`, `.env.local`, `.env.<NODE_ENV>` (`NODE_ENV` unset: `.env.development` observed loaded; `production` loads `.env.production`) | yes                                           | values enter `process.env` and reach every child (wrapped binary, `git`)                                                                                                                                                                                                                                            |
| (a)                                                                                                                         | `bunfig.toml` `preload`                                                                                                              | yes                                           | runs a project script: arbitrary code execution from the working directory                                                                                                                                                                                                                                          |
| (a)                                                                                                                         | `bunfig.toml` `[define]`                                                                                                             | yes                                           | rewrites `process.env.X` reads in the transpiled cospec source                                                                                                                                                                                                                                                      |
| (a)                                                                                                                         | `tsconfig.json`, `package.json`                                                                                                      | not applied to cospec's own files             | `paths` and `imports` did not redirect an import from a file outside the directory                                                                                                                                                                                                                                  |
| (a) with `--no-env-file` alone                                                                                              | `.env*` off; `bunfig.toml` `preload` and `define` still apply                                                                        |                                               | the flag does not cover bunfig                                                                                                                                                                                                                                                                                      |
| (a) with `--no-env-file --config=<empty file>`                                                                              | nothing from the directory                                                                                                           | none                                          | clean; `--config` replaces the directory's bunfig; a missing file is an error (`ENOENT … while reading config`), so the file must exist                                                                                                                                                                             |
| (a) with an unresolved import and a project `.npmrc`                                                                        | `.npmrc`                                                                                                                             | yes, through Bun auto-install                 | as the (d) row; `--no-install` stops it, and the entry's own imports resolve from `node_modules`                                                                                                                                                                                                                    |
| (b) compiled binary, default compile flags                                                                                  | `.env*`                                                                                                                              | yes                                           | as (a)                                                                                                                                                                                                                                                                                                              |
| (b)                                                                                                                         | `bunfig.toml` `preload`                                                                                                              | yes                                           | as (a); `define` has no effect (already transpiled)                                                                                                                                                                                                                                                                 |
| (b)                                                                                                                         | `tsconfig.json`, `package.json`                                                                                                      | no (defaults off)                             | none                                                                                                                                                                                                                                                                                                                |
| (b) built with the four `--no-compile-autoload-*` flags                                                                     | all four                                                                                                                             | no                                            | clean (probe built both ways)                                                                                                                                                                                                                                                                                       |
| (c) `apps/cli/bin/cospec.js` under Node (shebang, `node` on `PATH`; `npx`, `bunx`, `bun run cospec`, `npm exec`)            | none                                                                                                                                 | no                                            | Node reads nothing from the directory; the launcher passes the shell's env to the binary                                                                                                                                                                                                                            |
| (c) `bunx --bun cospec`, `bun run --bun cospec`                                                                             | `.env*`                                                                                                                              | no                                            | Bun treats the launcher as `node` and disables `.env` loading                                                                                                                                                                                                                                                       |
| (c) the same two, and `bunx cospec` / `bun run cospec` on a machine with no `node` on `PATH` (Bun runs the launcher itself) | `bunfig.toml` `preload`                                                                                                              | yes                                           | observed on Bun 1.4.4: the project's preload ran before the launcher's first line, `.env*` did not load; no flag in the launcher can run earlier                                                                                                                                                                    |
| (c) `bun cospec.js` run directly                                                                                            | `.env*`, `bunfig.toml`                                                                                                               | yes                                           | loaded before the launcher's first line; the shell chose Bun as the runtime, and no flag in the launcher can run earlier                                                                                                                                                                                            |
| (d) `process.execPath` + `BUN_BE_BUN=1` child (`spawnRaw`, handover), from a compiled binary built with the flags           | `.env*`, `bunfig.toml` `preload` and `define`                                                                                        | yes                                           | `BUN_BE_BUN` makes the executable a plain `bun`: the compile flags do not apply, so this is the leak the compile flags alone leave (observed: `cospec config path` still printed the `.env`'s `XDG_CONFIG_HOME` and the marker preload still ran)                                                                   |
| (d) with `--no-env-file --config=<empty file>` after the preloads                                                           | nothing from the directory                                                                                                           | none                                          | clean in either argv order; a CLI `--preload` does not replace a bunfig `preload`, so `--config` is what stops it                                                                                                                                                                                                   |
| (d) the bundle's optional `picomatch` import, no `node_modules`, a project `.npmrc` naming a registry                       | `.npmrc`                                                                                                                             | yes, through Bun auto-install                 | Bun fetches the package from that registry and runs it in the wrapped child (`--no-env-file --config=<empty file>` did not stop it: observed on the compiled binary, the registry was asked and its package executed); with no `.npmrc` at all it still fetches from registry.npmjs.org into `$XDG_CACHE_HOME/.bun` |
| (d) with `--no-install` added                                                                                               | nothing                                                                                                                              | none                                          | the import fails inside the bundle's `try`, as under Node; no request, no execution, no cache write                                                                                                                                                                                                                 |
| (d) project-installed openspec (`node_modules` in the project)                                                              | the copy's own files                                                                                                                 | existing behaviour                            | resolved by path as before; the flags cover its Bun too                                                                                                                                                                                                                                                             |
| (e) a project's own `node_modules/@fission-ai/openspec` (the working directory or a parent), any wrapped call               | the copy's own files                                                                                                                 | yes, by cospec's resolution order, not by Bun | `openspecPackageDir` resolves a project copy before the embedded bundle (docs/architecture.md, "The wrapping boundary", owns the order); unchanged on main and deliberate, so the one thing in the invocation directory that chooses what cospec runs. The runtime flags cover its Bun, not the choice              |
| every spawn of `git` or the installer                                                                                       | none of its own                                                                                                                      | n/a                                           | sees `process.env` only, so a clean cospec process means a clean child                                                                                                                                                                                                                                              |

No Bun surface, with the flags, depends on a directory file: the eval and bench
harnesses read their keys from the process environment (`mise.toml`'s
`[env] _.file = [".env.local"]` is mise's loader, which exports into the shell
before Bun starts, and is unaffected); `apps/docs` is VitePress under its own
runtime and has no cospec spawn; the tests' preload (`isolate-machine-state.ts`)
is a `bunfig.toml` `[test] preload` of the repository, not a project's, and runs
under `bun test`, which this change does not touch.

## Goals / Non-Goals

**Goals:**

- Nothing in the invocation directory chooses what cospec runs, with one
  deliberate exception: a project's own `@fission-ai/openspec` install is
  resolved before the embedded copy (docs/architecture.md owns the order).
- cospec's `process.env` and configuration are exactly what the shell passed: no
  `.env` value, no bunfig `preload`, `define` or other key, and no package
  fetched from a registry the invocation directory's `.npmrc` names, on the dev
  entry, the compiled binary for every platform target, and every Bun runtime
  cospec starts.
- The switches are Bun's documented ones, not a scrub after startup.
- A new platform target or a new spawn cannot silently drop them: a static test
  over the compile invocations, one helper for every Bun argv, and a test of
  each spawn's argv.
- `WRAPPED_ENV` and the readdir-preload-first rule are unchanged.

**Non-Goals:**

- Changing what cospec deliberately passes to children (`WRAPPED_ENV`).
- The launcher started under Bun (row (c): `bun cospec.js`, `bun run --bun`,
  `bunx --bun`, and `bunx` or `bun run` without Node on `PATH`): Bun's loading
  precedes any launcher code. Reported as a residual, not worked around by
  scrubbing.
- The `git` origin probe (PR 3) and `doctor`'s hook probe environment (PR 9).
- Anything in `bun install` or package-manager commands.
- Which OpenSpec copy a wrapped call resolves. A
  `node_modules/@fission-ai/openspec` under the working directory is picked
  before the embedded bundle (`openspecPackageDir`'s documented order, "a
  consumer project that installed openspec directly"); that is cospec's own
  resolution, not a Bun autoload, and the binary under Node has no counterpart.
  It is unchanged here and reported as an open question for Imogen: dropping the
  working directory from the bases removes a documented consumer path.

## Decisions

1. **Compile flags on every compile invocation.**
   `--no-compile-autoload-dotenv --no-compile-autoload-bunfig --no-compile-autoload-tsconfig --no-compile-autoload-package-json`.
   The last two restate Bun's defaults so a default change cannot reopen them;
   the compiler page itself says `.env` and `bunfig.toml` "may also be disabled
   by default" later. Rejected: a post-start scrub of `process.env` (by then a
   preload has already run, and a scrub cannot tell the shell's value from the
   file's).
2. **Runtime flags on every Bun cospec starts:
   `--no-env-file --config=<empty bunfig> --no-install`.** `--no-env-file` alone
   leaves `preload` and `define`; `bunfig.toml`'s `env = false` is itself a
   bunfig key and would need the same `--config`. Neither stops Bun reading
   `.npmrc` from the working directory, which it does when it auto-installs an
   import it cannot resolve (the OpenSpec bundle's optional `picomatch`, in a
   directory with no `node_modules`, installs from the registry the project
   names and runs it); `--no-install` turns auto-install off, and the import
   fails inside the bundle's `try` as it does under Node. The empty bunfig is
   cospec-written, content-addressed into the cache by the same
   `core/preload-file.ts` writer as the preloads (extension `toml`, falling back
   to the temp dir when the cache is read-only), because `/dev/null` does not
   exist on Windows and a missing path is an error. The flags follow the
   `--preload` pairs, so the readdir preload stays first on the argv (observed
   to work in either order). One helper in `core/` owns the flags and the empty
   file; `spawnRaw`, `preloadedArgv` (hence `workset open` and
   `config edit|profile|reset`, which build their argv through it) take them
   from it, so a new spawn path has one place to get them. Implementation
   re-greps every `process.execPath` and `BUN_BE_BUN` site first; today those
   are `spawnRaw` and `preloadedArgv`. A unit test asserts the argv of each.
3. **Dev entry: the same three flags in every invocation.** `mise run cospec`,
   `apps/cli` `dev` (mise runs a task with the config root as its working
   directory, so both name the file by a relative path, `bunfig.empty.toml` and
   `../../bunfig.empty.toml`, with nothing interpolated: a checkout path holding
   a space or an apostrophe cannot break the command), `scripts/generate-self`,
   the tests' spawner (`entryArgv()` in `test/fixtures/support.ts`, which
   `cospec()` and every test that starts the entry on a terminal or a pipe build
   their argv through, and the oracle's `bun` runtime under
   `openspec()`/`openspecRaw()`), and the eval and bench source-entry spawns
   (the bench ones through one `cospecSourceArgv` helper in
   `packages/bench/src/sandbox.ts`). `--config` replaces the repository's
   `bunfig.toml` for those runs; its `[run]`, `[install]`, `[test]` and `[fmt]`
   keys do not affect a run of the entry, and `bun test` and `bun fmt` keep
   reading the repository's file. The empty file for these is committed once
   (`bunfig.empty.toml` at the repository root) and referenced from each site by
   the path that site can reach it by (relative in the mise tasks, absolute
   elsewhere).
4. **The test oracle.** The 1.17.0 binary's own behaviour is the oracle, run
   under Node (`{ runtime: 'node' }`, the `mise.toml` node pin) for the
   differential rows: it never reads `.env` or `bunfig.toml`. The oracle's Bun
   runtime, where used for other rows, gets the flags so an oracle run is not
   itself contaminated.
5. **Spec home.** `embedded-openspec` owns the compiled binary, the wrapped
   spawn and the readdir-preload rule, so the new requirements are added there;
   no existing requirement text changes.

## Risks / Trade-offs

- [`--config` hides repository-level `[define]` or similar a developer relied on
  for the dev entry] -> the repository's root bunfig has none that applies to a
  run of the entry; the contract row runs the entry under the flags.
- [`--config` also drops the repository bunfig's top-level `telemetry = false`
  for a source run of the entry] -> a developer's Bun analytics setting for that
  run is not preserved; no cospec behaviour depends on it, and `bun test` and
  `bun fmt` still read the repository's file.
- [`--no-install` makes an import that does not resolve fail where Bun would
  have installed it] -> that is the Node behaviour the wrapped binary is meant
  to have (its one optional import sits in a `try`), and the source entry's
  imports all resolve from the repository's `node_modules`; a missing dependency
  is a loud error instead of a silent download.
- [A future Bun releases `--no-env-file` semantics change] -> the contract row
  and the pack-smoke row run the real binaries with a planted `.env` and
  `bunfig.toml`, so a change fails a test instead of shipping.
- [A new compile target is added to `release.yml` without the flags] -> the
  static test fails on any `bun build --compile` / `--compile` argv in the
  scanned build and release files and in tests that compile.
- [The empty bunfig cannot be written (read-only cache and temp)] -> the same
  failure the preloads already have; the call fails, it does not run with
  autoload on.
- [Launcher run directly by Bun, `bun path/to/cospec.js`] -> Bun loads the
  project's `.env` and `bunfig.toml` before the launcher's first line, so no
  code in cospec can stop it. Residual, not closed: no warning and no new
  behaviour is added; the docs name it, the spec delta says what is and is not
  guaranteed for that invocation, and it is reported to the orchestrator. Owned
  by the shell's choice of runtime.

## Operational surface

- Compile targets: the eight `bun-<os>-<arch>[-musl]` targets in `release.yml`'s
  matrix, all cross-compiled from one ubuntu runner, each
  `bun build --compile --target=<t>` carrying the four flags; the host build
  (`mise run build`) and the pack smoke's three compiles carry them too.
- Runtime: no new files outside cospec's existing cache directory; no new
  secrets; the Bun version is the `mise.toml` pin 1.4.4.

## Integration contract

- The contract with Bun is its documented switches: compile flags
  `--[no-]compile-autoload-{dotenv,bunfig,tsconfig,package-json}`; runtime
  `--no-env-file`, `-c/--config` and `--no-install`. The contract with OpenSpec
  is that the wrapped binary behaves as under Node, which reads neither file.
