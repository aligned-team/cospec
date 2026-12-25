// Preloaded by every `bun test` run through `bunfig.toml` (the repo root's, `apps/cli`'s,
// `packages/bench`'s and `e2e`'s: Bun reads only the bunfig in its working directory), so a run
// started without flags is as isolated as the mise tasks.
//
// 1. The completion tip: in-process `run()` calls inherit the test runner's stderr, a terminal
//    when a person runs the suite, so the tip would write the machine-global config of whoever
//    runs it. The tip's own unit tests inject their environment and never read this.
// 2. The machine: `init`, `update` and `doctor` read the machine-global OpenSpec config (the
//    workflow profile, `defaultStore`) at the path `openspec config path` prints, from
//    `XDG_CONFIG_HOME` else `HOME`. `HOME` and `USERPROFILE` and the XDG and Codex directories
//    point at a private sandbox, so no run reads, or depends on, the config of whoever runs
//    it. A test that wants a profile sets `XDG_CONFIG_HOME` itself.
// 3. Child processes: Bun starts a child with the environment the test process STARTED with unless
//    the call passes `env`, so `process.env.HOME` assigned here would never reach a bare
//    `Bun.spawn`/`Bun.spawnSync` (`bun add`, `npm pack`, `git init`, a shell syntax check), which
//    would read the real `~/.npmrc`, `~/.gitconfig` and rc files and write the real package-manager
//    caches. Both are wrapped so an omitted `env` is the sandboxed `process.env`; an explicit one
//    is the test's own and is left alone.
// 4. A guard: before every test, the global config path the environment resolves to must lie
//    outside the real home. A test that deletes or reassigns those variables and does not
//    restore them fails the next test, not a later machine.
// 5. The repository: a git hook (the hooks run the tests) exports GIT_DIR, GIT_INDEX_FILE and the
//    rest of `git rev-parse --local-env-vars` for this repository. Inherited, a test's `git init`
//    or `git commit` in its temporary repository acts on this one instead (it once re-initialized
//    it as bare), so they are removed before any test runs.
// 6. Test selection: a test file under apps/cli/test that spawns the CLI entry must import the
//    module of the command it runs, or `bun test --changed` (the hooks' and PR CI's selection)
//    would skip it when that command changes. The wrapped spawn refuses one that does not
//    (`assertSpawnSelectable`, test/fixtures/test-scope.ts).
// 7. Bun's isolation flags: a spawn that runs cospec's entry or the wrapped OpenSpec binary under
//    Bun without `--no-env-file`, `--config=<empty bunfig>`, `--no-install` and
//    `--tsconfig-override=<empty tsconfig>` before the script is refused (`assertBunIsolated`, test/fixtures/bun-spawn-guard.ts, which says what reaches
//    it). `node:child_process`'s `spawnSync` turns a throw from `Bun.spawnSync` into its
//    result's `error`, so it is wrapped to throw the refusal instead. The opt-out variable is
//    deleted from `process.env` first: only a spawn's own `env` counts.
// 8. Bun's transpiler cache: Bun keeps it under the home, and a test's CLI runs each get a fresh
//    one, so each would compile the CLI's modules again: a fifth of the CPU time of an
//    `init`. All of them share one in the sandbox instead (entries are keyed by content).
// 9. The repository's own settings: `mise.toml`'s `[env]` sets OPENSPEC_NO_COMPLETIONS and
//    OPENSPEC_TELEMETRY for this repository's runs, and mise hands them to every hook and task
//    that runs tests. Tests keep testing the shipped defaults, so OPENSPEC_TELEMETRY is deleted.
//    OPENSPEC_NO_COMPLETIONS is assigned over (1).
// 10. cospec's cache: `XDG_CACHE_HOME` is one folder in the sandbox, so the children of a run
//    share one set of extracted schemas whatever private home they get. Sharing is safe: cospec
//    compares every file there with its own bytes on each run. A test about the cache names its
//    own.

import { afterAll, beforeEach, mock } from 'bun:test'
import type * as ChildProcess from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import osDefault, * as nodeOs from 'node:os'
import { join } from 'node:path'

import {
  assertBunIsolated,
  UNISOLATED_BUN_ENV,
  UnisolatedBunSpawnError,
} from './bun-spawn-guard.ts'
import {
  assertGlobalConfigOffRealHome,
  REAL_HOMES_KEY,
  realHomes,
  REPOSITORY_GIT_KEYS,
  SANDBOXED_KEYS,
  STARTED_ENV_KEY,
} from './machine-isolation.ts'
import { assertSpawnSelectable } from './test-scope.ts'

// `spawn(cmd[], options?)` or `spawn({ cmd, ...options })`; an `env` of `undefined` is no env.
type Spawn = (...args: unknown[]) => unknown
const withEnv = (options: unknown): Record<string, unknown> => {
  const given = (options ?? {}) as { env?: unknown }
  return given.env === undefined ? { ...given, env: { ...process.env } } : { ...given }
}
const sandboxed =
  (spawn: Spawn): Spawn =>
  (first, ...rest) => {
    const cmd = Array.isArray(first) ? first : (first as { cmd?: unknown } | undefined)?.cmd
    const options = withEnv(Array.isArray(first) ? rest[0] : first)
    if (Array.isArray(cmd)) {
      assertSpawnSelectable(cmd)
      assertBunIsolated(cmd, options as { cwd?: unknown; env?: Record<string, unknown> })
    }
    return Array.isArray(first) ? spawn(first, options, ...rest.slice(1)) : spawn(options, ...rest)
  }

const registry = globalThis as {
  [REAL_HOMES_KEY]?: readonly string[]
  [STARTED_ENV_KEY]?: Record<string, string | undefined>
}

// A second load (a `--preload` flag beside the bunfig's) must not sandbox the sandbox.
if (registry[REAL_HOMES_KEY] === undefined) {
  process.env.OPENSPEC_NO_COMPLETIONS = '1'
  for (const key of REPOSITORY_GIT_KEYS) delete process.env[key]
  delete process.env.OPENSPEC_TELEMETRY
  // Only a spawn's own `env` may opt out of the isolation-flags guard: one exported in the shell
  // would be copied into every spawn's environment and switch the guard off for the whole run.
  delete process.env[UNISOLATED_BUN_ENV]

  const homes = realHomes({ HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE })
  registry[REAL_HOMES_KEY] = homes
  registry[STARTED_ENV_KEY] = Object.fromEntries(SANDBOXED_KEYS.map((k) => [k, process.env[k]]))
  const root = mkdtempSync(join(nodeOs.tmpdir(), 'cospec-test-machine-'))
  const home = join(root, 'home')
  const dirs = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_DATA_HOME: join(root, 'data'),
    XDG_STATE_HOME: join(root, 'state'),
    XDG_CACHE_HOME: join(root, 'cache'),
    CODEX_HOME: join(home, '.codex'),
  }
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true })
  Object.assign(process.env, dirs)
  process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH = join(root, 'transpiler-cache')

  // Bun's `os.homedir()` is the home the process started with, whatever `process.env.HOME` is
  // assigned afterwards, so every in-process `homedir()` call (the completion and schema
  // readers, the legacy prompts fallback) would still read the real one. Replaced for ESM
  // imports (the module mock) and for `require` (the patched export object).
  const homedir = (): string => process.env.HOME ?? home
  const realOs = { ...nodeOs }
  ;(osDefault as { homedir: () => string }).homedir = homedir
  mock.module('node:os', () => ({
    ...realOs,
    homedir,
    default: { ...osDefault, homedir },
  }))

  // `bun test` never emits `exit` to a preload's `process.on('exit')` (Bun 1.4.4), so a handler
  // there leaves one directory behind per run; a preload-level `afterAll` runs after the last file.
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  Bun.spawn = sandboxed(Bun.spawn.bind(Bun) as Spawn) as typeof Bun.spawn
  Bun.spawnSync = sandboxed(Bun.spawnSync.bind(Bun) as Spawn) as typeof Bun.spawnSync
  // Replaced for `require` (the patched export object) and for ESM imports (the module mock):
  // an ESM import made before this line, as this file's own imports make, holds a copy.
  const childProcess = require('node:child_process') as typeof ChildProcess
  const nodeSpawnSync = childProcess.spawnSync
  const spawnSync = ((...args: Parameters<typeof nodeSpawnSync>) => {
    const result = nodeSpawnSync(...args)
    if (result.error instanceof UnisolatedBunSpawnError) throw result.error
    return result
  }) as typeof nodeSpawnSync
  childProcess.spawnSync = spawnSync
  mock.module('node:child_process', () => ({
    ...childProcess,
    spawnSync,
    default: childProcess,
  }))

  assertGlobalConfigOffRealHome(process.env, homes)
  beforeEach(() => assertGlobalConfigOffRealHome(process.env, homes))
}
