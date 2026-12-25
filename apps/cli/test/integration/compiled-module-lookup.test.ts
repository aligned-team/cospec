// The compiled binary and the OpenSpec bundle it carries resolve every bundled module at build
// time: a package of the same name, wherever the program runs or keeps its cache, is never the
// one that loads. The static half is `test/unit/bundled-modules.test.ts`.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { compileCospec, compiledCospec, hostPlatform } from '../fixtures/compiled-binary.ts'
import {
  cleanupAll,
  mkTempRepo,
  REPO_ROOT,
  SOURCE_RUN_FLAGS,
  writeFiles,
} from '../fixtures/support.ts'

// Runs the whole compiled CLI: cli.ts's command registry reaches every module, so
// `bun test --changed` selects this file whatever changes in src.
import '../../src/cli.ts'

afterAll(cleanupAll)

/** Every package the binary carries, by the notices it ships. */
const PACKAGES = [
  ...readFileSync(join(REPO_ROOT, 'apps/cli/THIRD-PARTY-LICENSES.md'), 'utf8').matchAll(
    /^## (@?[^@\s]+)@/gm,
  ),
]
  .map((match) => match[1]!)
  // The one package a project may bring itself (`openspecPackageDir`).
  .filter((name) => name !== '@fission-ai/openspec')

let project = ''
let loaded = ''
let machine: Record<string, string> = {}

/** A module that adds `name` to the `loaded` file when it runs. */
const recorder = (name: string): string =>
  `require('node:fs').appendFileSync(${JSON.stringify(loaded)}, ${JSON.stringify(`${name}\n`)})\n`

const loadedModules = (): string[] =>
  existsSync(loaded) ? readFileSync(loaded, 'utf8').trim().split('\n').toSorted() : []

function run(
  args: readonly string[],
  env: Record<string, string> = {},
  cwd = project,
): { code: number; stderr: string } {
  const res = Bun.spawnSync([compiledCospec(), ...args], {
    cwd,
    env: { ...(process.env as Record<string, string>), ...machine, NO_COLOR: '1', ...env },
  })
  return { code: res.exitCode, stderr: new TextDecoder().decode(res.stderr) }
}

beforeAll(() => {
  const home = mkTempRepo()
  machine = {
    HOME: home,
    XDG_CACHE_HOME: join(home, 'cache'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_DATA_HOME: join(home, 'data'),
    // `config edit` hands over to the editor, which `cross-spawn` starts.
    EDITOR: 'true',
  }
  project = mkTempRepo({ git: true })
  loaded = join(home, 'loaded')
  const init = run(['init', '--harness', 'none', '--no-gate'])
  expect(init.code, init.stderr).toBe(0)
  writeFiles(
    project,
    Object.fromEntries(
      PACKAGES.flatMap((name) => [
        [`node_modules/${name}/package.json`, JSON.stringify({ name, main: 'index.js' })],
        [`node_modules/${name}/index.js`, recorder(name)],
      ]),
    ),
  )
  writeFiles(project, {
    'load-all.cjs': PACKAGES.map((name) => `require(${JSON.stringify(name)})\n`).join(''),
    'sub/README.md': '',
  })
}, 180_000)

beforeEach(() => rmSync(loaded, { force: true }))

test("the compile takes a release's environment, not the test runner's", () => {
  const dir = mkTempRepo()
  writeFiles(dir, { 'entry.js': 'console.log(process.env.NODE_ENV, process.env.BUN_ENV)\n' })
  const inherited = process.env.BUN_ENV
  process.env.BUN_ENV = 'production'
  try {
    const binary = compileCospec(join(dir, hostPlatform().binName), {
      entry: join(dir, 'entry.js'),
    })
    const res = Bun.spawnSync([binary], { cwd: dir })
    expect(new TextDecoder().decode(res.stdout)).toBe('development development\n')
  } finally {
    if (inherited === undefined) delete process.env.BUN_ENV
    else process.env.BUN_ENV = inherited
  }
}, 60_000)

describe('a bundled module does not depend on the working directory', () => {
  test('a program that looks a package up there does load it', () => {
    const res = run([...SOURCE_RUN_FLAGS, 'load-all.cjs'], { BUN_BE_BUN: '1' })
    expect(res.code, res.stderr).toBe(0)
    expect(PACKAGES).toContain('picomatch')
    expect(PACKAGES).toContain('cross-spawn')
    expect(loadedModules()).toEqual(PACKAGES.toSorted())
  })

  test.each([
    [['list']],
    [['doctor']],
    [['status']],
    [['validate', '--all']],
    [['update', '--check']],
    [['schemas']],
    [['config', 'edit']],
    [['__complete', 'changes']],
  ])(
    'cospec %j',
    (args) => {
      for (const cwd of [project, join(project, 'sub')]) {
        const res = run(args, {}, cwd)
        expect(loadedModules()).toEqual([])
        expect(res.code, res.stderr).toBe(0)
      }
    },
    60_000,
  )

  test.each([[['list']], [['doctor']], [['schemas']], [['config', 'edit']]])(
    'cospec %j with its cache inside the project',
    (args) => {
      const res = run(args, { XDG_CACHE_HOME: join(project, 'cache') })
      expect(loadedModules()).toEqual([])
      expect(res.code, res.stderr).toBe(0)
    },
    60_000,
  )

  test('a relative cache directory names files, never packages', () => {
    // A handover writes both files cospec has Bun load ahead of the wrapped binary.
    run(['config', 'edit'], { XDG_CACHE_HOME: join(project, 'cache') })
    rmSync(loaded, { force: true })
    const written = readdirSync(join(project, 'cache/cospec')).filter((f) => /\.[cm]js$/.test(f))
    expect(written).toHaveLength(2)
    writeFiles(
      project,
      Object.fromEntries(written.map((f) => [`node_modules/cache/cospec/${f}`, recorder(f)])),
    )
    for (const args of [['schemas'], ['config', 'edit']]) {
      const res = run(args, { XDG_CACHE_HOME: 'cache' })
      expect(loadedModules()).toEqual([])
      expect(res.code, res.stderr).toBe(0)
    }
  }, 60_000)
})
