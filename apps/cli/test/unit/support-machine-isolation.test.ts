// The guard behind `fixtures/isolate-machine-state.ts`: whatever suite a `bun test` run holds, the
// machine-global config it reads is a sandbox's, never the real home's (CLAUDE.md: tests run over
// a private HOME/XDG sandbox). It runs in the unit suite, so a run that loses the preload fails
// here by name instead of failing an init test over the profile of whoever ran it.

import { describe, expect, test } from 'bun:test'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { bunIsolationFlags } from '../../src/core/bun-isolation.ts'
import { extractEmbeddedOpenspec } from '../../src/core/openspec-embedded.ts'
import { PINNED_OPENSPEC_VERSION, runOpenspec } from '../../src/core/openspec.ts'
import { readdirPreload } from '../../src/core/readdir-preload.ts'
import { readGlobalConfigDocument } from '../../src/core/root.ts'
import { assertBunIsolated, UNISOLATED_BUN_ENV } from '../fixtures/bun-spawn-guard.ts'
import {
  assertGlobalConfigOffRealHome,
  globalConfigPath,
  hostToolEnv,
  isUnder,
  REAL_HOMES_KEY,
  realHomes,
  REPOSITORY_GIT_KEYS,
} from '../fixtures/machine-isolation.ts'
import { entryArgv, openspecBinPath, SOURCE_RUN_FLAGS } from '../fixtures/support.ts'
import { CLI_DIR, CLI_ENTRY_PATH, ROOT_DIR } from '../fixtures/test-scope.ts'

const preloaded = (globalThis as { [REAL_HOMES_KEY]?: readonly string[] })[REAL_HOMES_KEY]
const homes = preloaded ?? realHomes({})

describe('the test run is off the real home', () => {
  test('the bunfig preload ran', () => {
    expect(preloaded).toBeDefined()
    expect(process.env.OPENSPEC_NO_COMPLETIONS).toBe('1')
  })

  test('the environment resolves the global config under the temporary directory', () => {
    const path = globalConfigPath(process.env)
    expect(isUnder(path, tmpdir())).toBe(true)
    for (const home of homes) expect(isUnder(path, home)).toBe(false)
    expect(() => assertGlobalConfigOffRealHome(process.env, homes)).not.toThrow()
  })

  test('os.homedir() and the XDG directories lie off the real home', () => {
    const dirs = [
      homedir(),
      process.env.XDG_CONFIG_HOME,
      process.env.XDG_DATA_HOME,
      process.env.XDG_STATE_HOME,
      process.env.XDG_CACHE_HOME,
      process.env.CODEX_HOME,
    ]
    for (const dir of dirs) {
      expect(dir).toBeDefined()
      for (const home of homes) expect(isUnder(dir!, home)).toBe(false)
    }
  })

  test('the path the binary prints for an in-process read is off the real home', async () => {
    const result = await runOpenspec(['config', 'path'], {
      cwd: tmpdir(),
      expect: { exitCodes: [0] },
    })
    const printed = result.stdout.trim()
    expect(printed.endsWith(join('openspec', 'config.json'))).toBe(true)
    for (const home of homes) expect(isUnder(printed, home)).toBe(false)
    expect(await readGlobalConfigDocument(tmpdir())).toBeUndefined()
  })
})

// An argv that starts with Bun, for the rows that only ask the guard and spawn nothing.
const bun = (...rest: string[]): string[] => ['bun', ...rest]
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes).trim()
const text = async (proc: ReturnType<typeof Bun.spawn>): Promise<string> =>
  (await new Response(proc.stdout as ReadableStream).text()).trim()
const printHome = ['sh', '-c', 'printf %s "$HOME"']

describe('a child process is off the real home', () => {
  // Bun starts a child with the environment the process STARTED with unless the call passes `env`
  // (a bare `Bun.spawnSync(['sh', '-c', 'echo $HOME'])` prints the real HOME after the preload
  // assigned `process.env.HOME`), so `bun add`, `npm pack` and `git init` would read `~/.npmrc` and
  // `~/.gitconfig` and fill the real package-manager caches.
  test('Bun.spawnSync without env sees the sandbox HOME, in both call forms', () => {
    const home = process.env.HOME!
    for (const real of homes) expect(isUnder(home, real)).toBe(false)
    expect(decode(Bun.spawnSync(printHome).stdout)).toBe(home)
    expect(decode(Bun.spawnSync({ cmd: printHome }).stdout)).toBe(home)
    expect(decode(Bun.spawnSync(printHome, { env: undefined }).stdout)).toBe(home)
  })

  test('Bun.spawn without env sees the sandbox HOME, in both call forms', async () => {
    const home = process.env.HOME!
    expect(await text(Bun.spawn(printHome, { stdout: 'pipe' }))).toBe(home)
    expect(await text(Bun.spawn({ cmd: printHome, stdout: 'pipe' }))).toBe(home)
  })

  test('a call that passes its own env keeps it', () => {
    const explicit = join(tmpdir(), 'cospec-explicit-home')
    const out = Bun.spawnSync(printHome, { env: { ...process.env, HOME: explicit } })
    expect(decode(out.stdout)).toBe(explicit)
    expect(decode(Bun.spawnSync({ cmd: printHome, env: { HOME: explicit } }).stdout)).toBe(explicit)
  })

  test('a child sees an environment change made after the preload', () => {
    const before = process.env.HOME
    process.env.HOME = join(tmpdir(), 'cospec-reassigned-home')
    try {
      expect(decode(Bun.spawnSync(printHome).stdout)).toBe(process.env.HOME)
    } finally {
      process.env.HOME = before
    }
  })
})

describe('hostToolEnv', () => {
  test('puts the started HOME back for a host tool and leaves the sandbox in place', () => {
    const env = hostToolEnv()
    const started = (globalThis as { [k: symbol]: Record<string, string | undefined> })[
      Symbol.for('cospec.test.started-env')
    ]!
    expect(env.HOME).toBe(started.HOME)
    expect(env.XDG_CONFIG_HOME).toBe(started.XDG_CONFIG_HOME)
    expect(env.HOME).not.toBe(process.env.HOME)
    expect(isUnder(process.env.HOME!, tmpdir())).toBe(true)
    expect(decode(Bun.spawnSync(printHome, { env }).stdout)).toBe(started.HOME ?? '')
  })
})

describe('every test root loads the preload and cleans up after it', () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
  const roots = ['.', 'apps/cli', 'packages/bench', 'e2e']

  // Bun reads only the bunfig in its working directory, so each directory a mise task runs
  // `bun test` from must name the preload itself. The probe runs a bare `bun test` there, and
  // checks that the sandbox and the spawn-time isolation-flags guard both reach it.
  test.each(roots)('bun test from %s', (root) => {
    const scratch = mkdtempSync(join(tmpdir(), 'cospec-probe-'))
    try {
      const probe = join(scratch, 'probe.test.ts')
      writeFileSync(
        probe,
        [
          "import { expect, test } from 'bun:test'",
          "import { tmpdir } from 'node:os'",
          "import { join } from 'node:path'",
          "test('runs over the sandbox', () => {",
          "  expect(process.env.HOME).toStartWith(join(tmpdir(), 'cospec-test-machine-'))",
          "  const out = Bun.spawnSync(['sh', '-c', 'printf %s \"$HOME\"'])",
          '  expect(new TextDecoder().decode(out.stdout)).toBe(process.env.HOME!)',
          '})',
          "test('refuses a run of the entry under Bun without the isolation flags', () => {",
          `  const entry = ${JSON.stringify(CLI_ENTRY_PATH)}`,
          "  expect(() => Bun.spawnSync([process.execPath, entry, '--version'])).toThrow('--no-env-file')",
          '})',
          '',
        ].join('\n'),
      )
      const tmp = join(scratch, 'tmp')
      mkdirSync(tmp)
      const result = Bun.spawnSync([process.execPath, 'test', probe], {
        cwd: join(repo, root),
        env: { ...process.env, TMPDIR: tmp },
      })
      expect(`${decode(result.stdout)}${decode(result.stderr)}`).toContain('2 pass')
      expect(result.exitCode).toBe(0)
      expect(readdirSync(tmp)).toEqual([])
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })
})

describe("a git hook's repository never reaches a test", () => {
  test('the list is every variable git names as locating a repository', () => {
    const named = Bun.spawnSync(['git', 'rev-parse', '--local-env-vars'], { env: hostToolEnv() })
    expect(named.exitCode).toBe(0)
    const listed: string[] = [...REPOSITORY_GIT_KEYS]
    expect(listed.toSorted()).toEqual(decode(named.stdout).trim().split('\n').toSorted())
  })

  // As hk's hooks start it: git has exported this repository's GIT_DIR and friends.
  test('a run started inside a hook sees none of them, and its git acts on its own repository', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'cospec-probe-'))
    try {
      const probe = join(scratch, 'probe.test.ts')
      writeFileSync(
        probe,
        [
          "import { expect, test } from 'bun:test'",
          "import { existsSync, mkdtempSync } from 'node:fs'",
          "import { tmpdir } from 'node:os'",
          "import { join } from 'node:path'",
          "test('git is off the outer repository', () => {",
          `  for (const key of ${JSON.stringify(REPOSITORY_GIT_KEYS)}) expect(process.env[key]).toBeUndefined()`,
          "  const repo = mkdtempSync(join(tmpdir(), 'probe-repo-'))",
          "  expect(Bun.spawnSync(['git', 'init', '-q'], { cwd: repo }).exitCode).toBe(0)",
          "  expect(existsSync(join(repo, '.git', 'HEAD'))).toBe(true)",
          '})',
          '',
        ].join('\n'),
      )
      const outer = join(scratch, 'outer.git')
      const result = Bun.spawnSync([process.execPath, 'test', probe], {
        cwd: resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'),
        env: {
          ...process.env,
          GIT_DIR: outer,
          GIT_WORK_TREE: scratch,
          GIT_INDEX_FILE: join(outer, 'index'),
        },
      })
      expect(`${decode(result.stdout)}${decode(result.stderr)}`).toContain('1 pass')
      expect(result.exitCode).toBe(0)
      expect(existsSync(outer)).toBe(false)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })
})

describe("the repository's own settings never reach a test", () => {
  // As mise starts it: `[env]` hands every task and hook the repository's values.
  test.each([
    ['1', '0'],
    ['0', '1'],
    ['true', 'false'],
  ])('OPENSPEC_NO_COMPLETIONS=%s OPENSPEC_TELEMETRY=%s', (completions, telemetry) => {
    const scratch = mkdtempSync(join(tmpdir(), 'cospec-probe-'))
    try {
      const probe = join(scratch, 'probe.test.ts')
      writeFileSync(
        probe,
        [
          "import { expect, test } from 'bun:test'",
          "test('sees neither value', () => {",
          '  expect(process.env.OPENSPEC_TELEMETRY).toBeUndefined()',
          "  expect(process.env.OPENSPEC_NO_COMPLETIONS).toBe('1')",
          "  const script = 'echo ${OPENSPEC_TELEMETRY-unset} $OPENSPEC_NO_COMPLETIONS'",
          "  const out = Bun.spawnSync(['sh', '-c', script])",
          "  expect(new TextDecoder().decode(out.stdout)).toBe('unset 1\\n')",
          '})',
          '',
        ].join('\n'),
      )
      const result = Bun.spawnSync([process.execPath, 'test', probe], {
        cwd: CLI_DIR,
        env: {
          ...process.env,
          OPENSPEC_NO_COMPLETIONS: completions,
          OPENSPEC_TELEMETRY: telemetry,
        },
      })
      expect(`${decode(result.stdout)}${decode(result.stderr)}`).toContain('1 pass')
      expect(result.exitCode).toBe(0)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })
})

describe('the guard itself', () => {
  const home = join(tmpdir(), 'cospec-fake-real-home')

  test('refuses a global config under a real home, by XDG_CONFIG_HOME or by HOME', () => {
    expect(() =>
      assertGlobalConfigOffRealHome({ XDG_CONFIG_HOME: join(home, '.config') }, [home]),
    ).toThrow(/real home/u)
    expect(() => assertGlobalConfigOffRealHome({ HOME: home }, [home])).toThrow(/real home/u)
    expect(() =>
      assertGlobalConfigOffRealHome({ XDG_CONFIG_HOME: '', HOME: home }, [home]),
    ).toThrow(/real home/u)
  })

  test('accepts one outside it', () => {
    expect(() =>
      assertGlobalConfigOffRealHome({ XDG_CONFIG_HOME: join(tmpdir(), 'elsewhere') }, [home]),
    ).not.toThrow()
  })

  test('isUnder matches a directory, not a name that merely starts with it', () => {
    expect(isUnder(join(home, 'a'), home)).toBe(true)
    expect(isUnder(home, home)).toBe(true)
    expect(isUnder(`${home}-two`, home)).toBe(false)
  })

  test('a home that holds the temporary directory is not a real home', () => {
    expect(realHomes({ HOME: tmpdir() })).not.toContain(tmpdir())
  })
})

// The spawn-time guard (`fixtures/bun-spawn-guard.ts`): Bun reads the `.env` and `bunfig.toml` of
// the directory it runs in, installs from the registry its `.npmrc` names and reads its
// `tsconfig.json`, unless it is started with the four isolation flags before the
// script. A test that runs cospec's entry or the wrapped OpenSpec binary under Bun without them is
// refused when it spawns, however it spelled the argv. The refused spawns below never start a
// child.
describe('a run of the entry or the wrapped binary under Bun without the isolation flags', () => {
  const refused =
    /without --no-env-file, --config=<empty bunfig>, --no-install, --tsconfig-override=<empty tsconfig> before the script/

  test('throws, through Bun.spawn and Bun.spawnSync in both call forms', () => {
    expect(() => Bun.spawnSync(['bun', CLI_ENTRY_PATH, '--version'])).toThrow(refused)
    expect(() => Bun.spawnSync({ cmd: ['bun', CLI_ENTRY_PATH, '--version'] })).toThrow(refused)
    expect(() => Bun.spawn(['bun', CLI_ENTRY_PATH, '--version'])).toThrow(refused)
    expect(() => Bun.spawn({ cmd: ['bun', CLI_ENTRY_PATH, '--version'] })).toThrow(refused)
  })

  test('throws through node:child_process, whose spawnSync would return it as its error', () => {
    expect(() => spawnSync('bun', [CLI_ENTRY_PATH, '--version'])).toThrow(refused)
    expect(() => execFileSync('bun', [CLI_ENTRY_PATH, '--version'])).toThrow(refused)
    expect(() => spawn('bun', [CLI_ENTRY_PATH, '--version'])).toThrow(refused)
  })

  test('throws through process.execPath, a renamed variable and a relative path', () => {
    expect(() => Bun.spawnSync([process.execPath, CLI_ENTRY_PATH, '--version'])).toThrow(refused)
    const runtime = process.execPath
    const script = CLI_ENTRY_PATH
    expect(() => Bun.spawnSync([runtime, script, '--version'])).toThrow(refused)
    expect(() => Bun.spawnSync([runtime, 'run', 'src/index.ts'], { cwd: CLI_DIR })).toThrow(refused)
  })

  test('throws for the wrapped OpenSpec binary, with a preload before it or without', () => {
    const binary = /runs the wrapped OpenSpec binary under Bun without/
    expect(() => Bun.spawnSync([process.execPath, openspecBinPath(), '--version'])).toThrow(binary)
    const behindPreload = [process.execPath, '--preload', readdirPreload(), openspecBinPath()]
    expect(() => Bun.spawnSync(behindPreload)).toThrow(binary)
  })

  test('throws for the embedded copy cospec extracts and runs', () => {
    const embedded = extractEmbeddedOpenspec(PINNED_OPENSPEC_VERSION)
    expect(embedded).toEndWith(join('cli', 'vendor', 'bin', 'openspec.js'))
    expect(() => Bun.spawnSync([process.execPath, embedded, '--version'])).toThrow(
      /runs the wrapped OpenSpec binary under Bun without/,
    )
    const flagged = [process.execPath, ...bunIsolationFlags(), embedded]
    expect(() => assertBunIsolated(flagged)).not.toThrow()
  })

  test('throws when the flags come after the entry, where they are its arguments, not Bun’s', () => {
    const late = [process.execPath, CLI_ENTRY_PATH, ...SOURCE_RUN_FLAGS, '--version']
    expect(() => Bun.spawnSync(late)).toThrow(refused)
  })

  test('names the one flag that is missing', () => {
    for (const [left, named] of [
      ['--config', '--config=<empty bunfig>'],
      ['--tsconfig-override', '--tsconfig-override=<empty tsconfig>'],
    ] as const) {
      const flags = SOURCE_RUN_FLAGS.filter((flag) => !flag.startsWith(`${left}=`))
      const partial = [process.execPath, ...flags, CLI_ENTRY_PATH, '--version']
      expect(() => Bun.spawnSync(partial)).toThrow(`without ${named} before the script`)
    }
  })

  test('runs when the flags come before the entry', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'cospec-guard-'))
    try {
      const entry = Bun.spawnSync(entryArgv(['--version']), { cwd: scratch })
      expect(entry.exitCode, decode(entry.stderr)).toBe(0)
      const binary = Bun.spawnSync(
        [process.execPath, ...bunIsolationFlags(), openspecBinPath(), '--version'],
        { cwd: scratch },
      )
      expect(binary.exitCode, decode(binary.stderr)).toBe(0)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })

  test('refuses a --tsconfig-override that is not empty, in either spelling', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'cospec-guard-'))
    try {
      writeFileSync(join(scratch, 'mapping.json'), '{"compilerOptions":{"paths":{}}}\n')
      const argv = (...tsconfig: string[]): string[] => {
        const flags = SOURCE_RUN_FLAGS.slice(0, -1)
        return [process.execPath, ...flags, ...tsconfig, CLI_ENTRY_PATH]
      }
      const notEmpty = /--tsconfig-override that is not empty/
      const mapping = join(scratch, 'mapping.json')
      expect(() => assertBunIsolated(argv(`--tsconfig-override=${mapping}`))).toThrow(notEmpty)
      expect(() => assertBunIsolated(argv('--tsconfig-override', mapping))).toThrow(notEmpty)
      expect(() =>
        assertBunIsolated(argv('--tsconfig-override=none.json'), { cwd: scratch }),
      ).toThrow(/does not exist/)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })

  test('lets a test of packages/bench leave out --tsconfig-override, and nothing else', () => {
    const bench = join(ROOT_DIR, 'packages/bench/test/unit/sandbox.test.ts')
    const argv = [process.execPath, ...SOURCE_RUN_FLAGS.slice(0, -1), CLI_ENTRY_PATH]
    expect(() => assertBunIsolated(argv, {}, bench)).not.toThrow()
    expect(() => assertBunIsolated(argv)).toThrow(/without --tsconfig-override/)
    const bare = [process.execPath, CLI_ENTRY_PATH]
    expect(() => assertBunIsolated(bare, {}, bench)).toThrow(/without --no-env-file/)
  })

  test('runs with the opt-out, whose value is the reason, and not with an empty one', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'cospec-guard-'))
    try {
      const env = { ...process.env, [UNISOLATED_BUN_ENV]: 'the guard’s own test of its opt-out' }
      const run = Bun.spawnSync([process.execPath, CLI_ENTRY_PATH, '--version'], {
        cwd: scratch,
        env,
      })
      expect(run.exitCode, decode(run.stderr)).toBe(0)
      const empty = { ...process.env, [UNISOLATED_BUN_ENV]: '' }
      expect(() => Bun.spawnSync([process.execPath, CLI_ENTRY_PATH], { env: empty })).toThrow(
        refused,
      )
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })

  test('an exported opt-out does not switch the guard off: only a spawn’s own env counts', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'cospec-probe-'))
    try {
      const probe = join(scratch, 'probe.test.ts')
      writeFileSync(
        probe,
        [
          "import { expect, test } from 'bun:test'",
          `const name = ${JSON.stringify(UNISOLATED_BUN_ENV)}`,
          "test('the preload dropped the exported variable', () => {",
          '  expect(process.env[name]).toBeUndefined()',
          '})',
          "test('a bare run of the entry without the flags still throws', () => {",
          `  const script = ${JSON.stringify(CLI_ENTRY_PATH)}`,
          "  expect(() => Bun.spawnSync([process.execPath, script, '--version'])).toThrow('--no-env-file')",
          '  expect(() => Bun.spawnSync([process.execPath, script], { env: { ...process.env } })).toThrow(',
          "    '--no-env-file',",
          '  )',
          '})',
          '',
        ].join('\n'),
      )
      const result = Bun.spawnSync([process.execPath, 'test', probe], {
        cwd: CLI_DIR,
        env: { ...process.env, [UNISOLATED_BUN_ENV]: 'exported in the parent environment' },
      })
      expect(`${decode(result.stdout)}${decode(result.stderr)}`).toContain('2 pass')
      expect(result.exitCode).toBe(0)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })

  test('refuses a --config that is not an empty bunfig, in either spelling and from the cwd', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'cospec-guard-'))
    try {
      writeFileSync(join(scratch, 'preloading.toml'), 'preload = ["./p.ts"]\n')
      writeFileSync(join(scratch, 'empty.toml'), '# nothing\n')
      writeFileSync(join(scratch, 'broken.toml'), 'preload = [\n')
      const tsconfig = SOURCE_RUN_FLAGS.at(-1)!
      const argv = (...config: string[]): string[] =>
        bun('--no-env-file', ...config, '--no-install', tsconfig, CLI_ENTRY_PATH)
      const notEmpty = /--config that is not empty/
      const preloading = join(scratch, 'preloading.toml')
      expect(() => assertBunIsolated(argv(`--config=${preloading}`))).toThrow(notEmpty)
      expect(() => assertBunIsolated(argv('--config', preloading))).toThrow(notEmpty)
      expect(() => assertBunIsolated(argv('-c', preloading))).toThrow(notEmpty)
      expect(() => assertBunIsolated(argv('--config=preloading.toml'), { cwd: scratch })).toThrow(
        /sets preload/,
      )
      expect(() => assertBunIsolated(argv('--config=missing.toml'), { cwd: scratch })).toThrow(
        /does not exist/,
      )
      expect(() => assertBunIsolated(argv(`--config=${join(scratch, 'broken.toml')}`))).toThrow(
        /is not TOML/,
      )
      // An empty one passes: the repository's, the one cospec writes, and one resolved from the cwd.
      expect(() => assertBunIsolated(entryArgv([]))).not.toThrow()
      expect(() =>
        assertBunIsolated([process.execPath, ...bunIsolationFlags(), CLI_ENTRY_PATH]),
      ).not.toThrow()
      expect(() => assertBunIsolated(argv('--config=empty.toml'), { cwd: scratch })).not.toThrow()
      // The opt-out of the spawn's own env lets a run name any config.
      const env = { [UNISOLATED_BUN_ENV]: 'a test of the guard’s opt-out' }
      expect(() => assertBunIsolated(argv(`--config=${preloading}`), { env })).not.toThrow()
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })

  test('resolves the script against a preceding --cwd and appends .ts when it does not exist', () => {
    const refusedRun = /runs cospec’s entry under Bun without/
    const extensionless = CLI_ENTRY_PATH.slice(0, -'.ts'.length)
    expect(() => assertBunIsolated(bun('--cwd', CLI_DIR, 'src/index.ts'))).toThrow(refusedRun)
    expect(() => assertBunIsolated(bun(`--cwd=${CLI_DIR}`, 'run', 'src/index.ts'))).toThrow(
      refusedRun,
    )
    expect(() => assertBunIsolated(bun(extensionless))).toThrow(refusedRun)
    expect(() => assertBunIsolated(bun('src/index'), { cwd: CLI_DIR })).toThrow(refusedRun)
    expect(() => assertBunIsolated(bun('--cwd', CLI_DIR, 'src/index'))).toThrow(refusedRun)
    // The same relative script from a directory that has no such file is not the entry.
    expect(() => assertBunIsolated(bun('src/index.ts'), { cwd: tmpdir() })).not.toThrow()
  })

  test('stops at -e, --eval, -p and --print: no script file runs, so a later path is data', () => {
    for (const flag of ['-e', '--eval', '-p', '--print'])
      expect(() => assertBunIsolated(bun(flag, '1+1', CLI_ENTRY_PATH))).not.toThrow()
    expect(() => assertBunIsolated(bun('--eval=1+1', CLI_ENTRY_PATH))).not.toThrow()
    expect(() => assertBunIsolated(bun('--print=1', CLI_ENTRY_PATH))).not.toThrow()
    expect(Bun.spawnSync(bun('-p', '1+1', CLI_ENTRY_PATH)).exitCode).toBe(0)
  })

  test('refuses a script at a path that ends in apps/cli/src/index.ts, a copy of the tree too', () => {
    const copy = join(tmpdir(), 'cospec-copy', 'apps', 'cli', 'src', 'index.ts')
    expect(() => assertBunIsolated(bun(copy))).toThrow(/runs cospec’s entry/)
  })

  test('leaves every other spawn alone: git, sh, bun --version, bun build, bun test', () => {
    expect(Bun.spawnSync(['git', '--version']).exitCode).toBe(0)
    expect(Bun.spawnSync(['sh', '-c', 'true']).exitCode).toBe(0)
    expect(Bun.spawnSync(['bun', '--version']).exitCode).toBe(0)
    const build = Bun.spawnSync([process.execPath, 'build', '--no-bundle', CLI_ENTRY_PATH])
    expect(build.exitCode, decode(build.stderr)).toBe(0)
    // Not spawned: a nested `bun test` would load this preload and run the suite's machinery.
    expect(() => assertBunIsolated(['bun', 'test', CLI_ENTRY_PATH])).not.toThrow()
    expect(() => assertBunIsolated(['bun', '--preload', 'p.ts', 'x', CLI_ENTRY_PATH])).not.toThrow()
    expect(() => assertBunIsolated(['node', CLI_ENTRY_PATH])).not.toThrow()
    expect(() => assertBunIsolated(['sh', '-c', `bun ${CLI_ENTRY_PATH}`])).not.toThrow()
  })
})
