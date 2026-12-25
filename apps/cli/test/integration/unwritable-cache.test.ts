// The compiled binary with a cache it cannot use (issue #143). Only a compiled binary extracts the
// embedded OpenSpec: a source run uses the installed package and never writes the bundle. So these
// rows run the compiled binary on projects with no OpenSpec install of their own.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { compiledCospec } from '../fixtures/compiled-binary.ts'
import {
  cleanupAll,
  cospecBin,
  hashTree,
  homeSandbox,
  mkTempRepo,
  type SpawnResult,
  writeFiles,
} from '../fixtures/support.ts'
import { authorFeat } from './support.ts'

// Runs the whole compiled CLI: cli.ts's command registry reaches every module, so
// `bun test --changed` selects this file whatever changes in src.
import '../../src/cli.ts'

setDefaultTimeout(60_000)

/** Whether a mode can stop a write here: not for root, not on Windows. */
const CAN_LOCK = process.platform !== 'win32' && process.getuid?.() !== 0

let binary = ''
let project = ''

beforeAll(async () => {
  binary = compiledCospec()

  project = mkTempRepo({ git: true })
  const init = await run(['init', '--tools', 'claude'], machine().good)
  expect(init.exitCode, init.stderr).toBe(0)
  authorFeat(project, 'x', 'cap')
}, 180_000)

afterAll(cleanupAll)

/** One row's own HOME, temp dir and cache, and a usable cache to compare its answers with. */
function machine() {
  const box = homeSandbox()
  const tmp = join(box.root, 'tmp')
  mkdirSync(tmp)
  const env = (cacheHome: string, temp: string = tmp): Record<string, string> => ({
    ...box.env,
    XDG_CACHE_HOME: cacheHome,
    // POSIX reads TMPDIR, Windows TEMP and TMP.
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
  })
  return {
    root: box.root,
    tmp,
    cache: join(box.root, 'cache'),
    env,
    good: env(join(box.root, 'good')),
  }
}

function run(
  args: readonly string[],
  env: Record<string, string>,
  cwd: string = project,
): Promise<SpawnResult> {
  return cospecBin(binary, [...args], { cwd, env })
}

/** `args` answers under `broken` byte for byte as with a usable cache, and it exits `code`. */
async function expectAsGood(
  args: readonly string[],
  good: Record<string, string>,
  broken: Record<string, string>,
  { cwd = project, code = 0 }: { cwd?: string; code?: number } = {},
): Promise<SpawnResult> {
  const want = await run(args, good, cwd)
  expect(want.exitCode, want.stderr).toBe(code)
  expect(await run(args, broken, cwd), args.join(' ')).toEqual(want)
  return want
}

/** Sets the mode of `dir` and every directory under it. */
function chmodDirs(dir: string, mode: number): void {
  chmodSync(dir, mode)
  for (const entry of readdirSync(dir, { withFileTypes: true }))
    if (entry.isDirectory()) chmodDirs(join(dir, entry.name), mode)
}

/** Runs `body` with `dir` and the directories under it read-only, then makes them removable. */
async function readOnly(dir: string, body: () => Promise<void>): Promise<void> {
  chmodDirs(dir, 0o555)
  try {
    await body()
  } finally {
    chmodDirs(dir, 0o755)
  }
}

/** A file where a directory belongs, and a temp dir that is not there: nothing can be written. */
function nowhere(box: ReturnType<typeof machine>) {
  const file = join(box.root, 'file')
  writeFiles(box.root, { file: '' })
  const missing = join(box.root, 'missing')
  return { env: box.env(file, missing), cache: join(file, 'cospec'), temp: missing }
}

/** `message` without the folder name `mkdtemp` asked for, which differs on every run. */
const settled = (message: string): string => message.replace(/mkdtemp '[^']*'/, 'mkdtemp')

/** The one line a run prints when it can write neither place, without its `cospec: ` prefix. */
function expectBothNamed(result: SpawnResult, cache: string, temp: string): string {
  expect(result.exitCode).toBe(1)
  expect(result.stdout).toBe('')
  const lines = result.stderr.trimEnd().split('\n')
  expect(lines).toHaveLength(1)
  for (const part of [cache, temp, 'ENOTDIR', 'ENOENT', 'XDG_CACHE_HOME'])
    expect(lines[0]).toContain(part)
  return settled(lines[0]!.replace(/^cospec: /, ''))
}

/** The `status[]` of the one document a `--json` run prints. */
function statusOf(result: SpawnResult): { message: string }[] {
  expect(result.exitCode).toBe(1)
  const { status } = JSON.parse(result.stdout) as { status: { message: string }[] }
  return status.map((entry) => ({ ...entry, message: settled(entry.message) }))
}

describe('an unusable cache, a usable temp dir', () => {
  test.skipIf(!CAN_LOCK).each([
    ['XDG_CACHE_HOME', []],
    ['its cospec entry', ['cospec']],
  ])('a read-only %s: each command answers as with a good cache', async (_, inside) => {
    const box = machine()
    const locked = join(box.cache, ...inside)
    mkdirSync(locked, { recursive: true })
    await readOnly(locked, async () => {
      for (const args of [
        ['list', '--json'],
        ['config', 'path'],
        ['instructions', 'proposal', '--change', 'x'],
        ['status', '--change', 'x', '--json'],
      ])
        await expectAsGood(args, box.good, box.env(box.cache))
      expect(readdirSync(locked)).toEqual([])
      expect(readdirSync(box.tmp)).toEqual([])
    })
  })

  test.each([
    ['XDG_CACHE_HOME itself', 'cache'],
    ['its cospec entry', 'cache/cospec'],
  ])('a file at %s', async (_, file) => {
    const box = machine()
    writeFiles(box.root, { [file]: '' })
    await expectAsGood(['config', 'path'], box.good, box.env(box.cache))
    expect(readdirSync(box.tmp)).toEqual([])
  })

  test.skipIf(!CAN_LOCK)('a version folder with a read-only bin/ and no bundle', async () => {
    const box = machine()
    const warm = await run(['config', 'path'], box.env(box.cache))
    expect(warm.exitCode, warm.stderr).toBe(0)
    const root = join(box.cache, 'cospec')
    const version = readdirSync(root).find((name) => name.startsWith('openspec-'))!
    const bin = join(root, version, 'vendor', 'bin')
    rmSync(join(bin, 'openspec.js'))
    await readOnly(bin, async () => {
      await expectAsGood(['config', 'path'], box.good, box.env(box.cache))
      expect(readdirSync(bin)).toEqual([])
      expect(readdirSync(box.tmp)).toEqual([])
    })
  })

  // A guard: no fallback and no write, since the temp dir is not there to fall back to.
  test.skipIf(!CAN_LOCK)('a warm read-only cache is used as it is', async () => {
    const box = machine()
    const commands = [
      ['config', 'path'],
      ['list', '--json'],
      ['instructions', 'proposal', '--change', 'x'],
    ]
    for (const args of commands) {
      const warm = await run(args, box.env(box.cache))
      expect(warm.exitCode, warm.stderr).toBe(0)
    }
    await readOnly(box.cache, async () => {
      const before = hashTree(box.cache)
      const broken = box.env(box.cache, join(box.root, 'missing'))
      for (const args of commands) await expectAsGood(args, box.good, broken)
      expect(hashTree(box.cache)).toEqual(before)
    })
  })

  // A guard: the cache path is absolute before it reaches Bun or another working directory.
  test('a relative XDG_CACHE_HOME, with and without --cwd', async () => {
    const box = machine()
    // A copy, so the cache the relative path names lands in no other row's project.
    const cwd = mkTempRepo()
    cpSync(project, cwd, { recursive: true })
    const relative = box.env('relcache')
    await expectAsGood(['config', 'path'], box.good, relative, { cwd })
    expect(existsSync(join(cwd, 'relcache', 'cospec'))).toBe(true)
    await expectAsGood(['context', '--cwd', project], box.good, relative, { cwd })
    expect(readdirSync(box.tmp)).toEqual([])
  })

  test.skipIf(!CAN_LOCK)('a handover command: config reset --all still prompts', async () => {
    const box = machine()
    mkdirSync(box.cache)
    await readOnly(box.cache, async () => {
      // `run` gives the child no stdin, so the confirmation reads end of file.
      const want = await expectAsGood(['config', 'reset', '--all'], box.good, box.env(box.cache), {
        code: 130,
      })
      expect(`${want.stdout}${want.stderr}`).toContain('Reset cancelled.')
      expect(readdirSync(box.cache)).toEqual([])
      expect(readdirSync(box.tmp)).toEqual([])
    })
  })
})

describe('neither the cache nor the temp dir is usable', () => {
  test('one line names both, and a --json command carries it as its message', async () => {
    const { env, cache, temp } = nowhere(machine())
    const message = expectBothNamed(await run(['config', 'path'], env), cache, temp)
    expect(statusOf(await run(['status', '--change', 'x', '--json'], env))).toMatchObject([
      { severity: 'error', code: 'change_error', message },
    ])
  })

  // These two make a temp dir of their own for a wrapped run, and reach it with no wrapped call
  // before: sync-specs on a change with no proposal (nothing is delegated to the binary), and a
  // forward command that asks the binary to parse its line once root selection has failed.
  test.each([
    ['sync-specs', ['sync-specs', 'x']],
    ['sync-specs --json', ['sync-specs', 'x', '--json']],
    ['a forward command whose root selection fails', ['show', 'x', '--cwd', 'no-such-dir']],
  ])('%s names both, never the errno of its own temp dir', async (_, args) => {
    const cwd = mkTempRepo()
    cpSync(project, cwd, { recursive: true })
    rmSync(join(cwd, 'openspec/changes/x/proposal.md'))
    const { env, cache, temp } = nowhere(machine())
    const message = expectBothNamed(await run(args, env, cwd), cache, temp)
    expect(message).toStartWith('cannot write the files OpenSpec runs from:')
  })

  test('validate --all reports its own failure, never one against a change', async () => {
    const { env, cache, temp } = nowhere(machine())
    const message = expectBothNamed(await run(['validate', '--all'], env), cache, temp)
    const json = await run(['validate', '--all', '--json'], env)
    expect(json.stdout).not.toContain('meta/unreadable-artifact')
    expect(statusOf(json)).toMatchObject([{ severity: 'error', code: 'validate_error', message }])
  })
})
