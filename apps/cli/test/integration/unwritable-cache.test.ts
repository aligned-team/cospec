// The compiled binary with a cache it cannot use (issue #143). The built-in schema files are what
// a wrapped call writes there, so the rows run commands that ask for them beside commands that ask
// for none, on projects with no OpenSpec install of their own.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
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

/** A project on OpenSpec's built-in schema, with one change as OpenSpec leaves it. */
function specDrivenProject(): string {
  const dir = mkTempRepo({ git: true })
  writeFiles(dir, {
    'openspec/config.yaml': 'schema: spec-driven\n',
    'openspec/specs/.gitkeep': '',
    'openspec/changes/demo/.openspec.yaml': 'schema: spec-driven\ncreated: 2026-01-05\n',
  })
  return dir
}

const forked = (dir: string): Record<string, string> => hashTree(join(dir, 'openspec/schemas/mine'))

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

/** Sets the mode of `dir` and every directory under it, and of every file with `file` given. */
function chmodTree(dir: string, mode: number, file?: number): void {
  chmodSync(dir, mode)
  for (const entry of readdirSync(dir, { withFileTypes: true }))
    if (entry.isDirectory()) chmodTree(join(dir, entry.name), mode, file)
    else if (file !== undefined) chmodSync(join(dir, entry.name), file)
}

/** Runs `body` with `dir` and the directories under it read-only, then makes them removable. */
async function readOnly(dir: string, body: () => Promise<void>): Promise<void> {
  chmodTree(dir, 0o555)
  try {
    await body()
  } finally {
    chmodTree(dir, 0o755)
  }
}

/** As `readOnly`, with the files read-only too: what `chmod -R a-w` leaves. */
async function readOnlyFiles(dir: string, body: () => Promise<void>): Promise<void> {
  chmodTree(dir, 0o555, 0o444)
  try {
    await body()
  } finally {
    chmodTree(dir, 0o755, 0o644)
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
        ['schemas'],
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
    await expectAsGood(['schemas'], box.good, box.env(box.cache))
    expect(readdirSync(box.tmp)).toEqual([])
  })

  test.skipIf(!CAN_LOCK)(
    'a version folder with a read-only schema folder and a missing file',
    async () => {
      const box = machine()
      const warm = await run(['schemas'], box.env(box.cache))
      expect(warm.exitCode, warm.stderr).toBe(0)
      const root = join(box.cache, 'cospec')
      const version = readdirSync(root).find((name) => name.startsWith('openspec-'))!
      const schema = join(root, version, 'schemas', 'spec-driven')
      rmSync(join(schema, 'schema.yaml'))
      await readOnly(schema, async () => {
        await expectAsGood(['schemas'], box.good, box.env(box.cache))
        expect(readdirSync(schema)).toEqual(['templates'])
        // The staged copy that could not be renamed into the folder is gone too.
        expect(readdirSync(join(root, version))).toEqual(['schemas'])
        expect(readdirSync(box.tmp)).toEqual([])
      })
    },
  )

  // The built-in schema files go to the private folder.
  test.skipIf(!CAN_LOCK)('a read-only cache: instructions on a spec-driven change', async () => {
    const box = machine()
    const cwd = specDrivenProject()
    mkdirSync(box.cache)
    await readOnly(box.cache, async () => {
      const args = ['instructions', 'proposal', '--change', 'demo']
      await expectAsGood(args, box.good, box.env(box.cache), { cwd })
      expect(readdirSync(box.cache)).toEqual([])
      expect(readdirSync(box.tmp)).toEqual([])
    })
  })

  test.skipIf(!CAN_LOCK).each([
    ['a read-only empty cache', false],
    // OpenSpec's fork copies each file with its mode, then rewrites `schema.yaml`.
    ['a warm cache whose files are read-only', true],
  ])('%s: schema fork spec-driven is complete', async (_, warm) => {
    const box = machine()
    const cwd = specDrivenProject()
    // The same fork with a usable cache, in a copy: a second fork of one name is refused.
    const reference = mkTempRepo()
    cpSync(cwd, reference, { recursive: true })
    const args = ['schema', 'fork', 'spec-driven', 'mine']
    const want = await run(args, box.good, reference)
    expect(want.exitCode, want.stderr).toBe(0)
    mkdirSync(box.cache)
    if (warm) expect((await run(['schemas'], box.env(box.cache))).exitCode).toBe(0)
    await (warm ? readOnlyFiles : readOnly)(box.cache, async () => {
      const before = hashTree(box.cache)
      const got = await run(args, box.env(box.cache), cwd)
      expect(got.exitCode, got.stderr).toBe(0)
      expect(Object.keys(forked(cwd))).toContain('templates/proposal.md')
      expect(forked(cwd)).toEqual(forked(reference))
      // The fork is the user's to edit.
      for (const file of Object.keys(forked(cwd)))
        expect(statSync(join(cwd, 'openspec/schemas/mine', file)).mode & 0o200, file).toBe(0o200)
      expect(hashTree(box.cache)).toEqual(before)
      expect(readdirSync(box.tmp)).toEqual([])
    })
  })

  // No fallback and no write, since the temp dir is not there to fall back to.
  test.skipIf(!CAN_LOCK).each([
    ['folders', readOnly],
    ['folders and files', readOnlyFiles],
  ])('a warm cache of read-only %s is used as it is', async (_, locked) => {
    const box = machine()
    const commands = [
      ['config', 'path'],
      ['schemas'],
      ['list', '--json'],
      ['instructions', 'proposal', '--change', 'x'],
    ]
    for (const args of commands) {
      const warm = await run(args, box.env(box.cache))
      expect(warm.exitCode, warm.stderr).toBe(0)
    }
    await locked(box.cache, async () => {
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
    await expectAsGood(['schemas'], box.good, relative, { cwd })
    expect(existsSync(join(cwd, 'relcache', 'cospec'))).toBe(true)
    await expectAsGood(['schemas', '--cwd', project], box.good, relative, { cwd })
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
    const cwd = specDrivenProject()
    const message = expectBothNamed(await run(['schemas'], env), cache, temp)
    expect(statusOf(await run(['status', '--change', 'demo', '--json'], env, cwd))).toMatchObject([
      { severity: 'error', code: 'change_error', message },
    ])
  })

  // These ask for no built-in schema, so they have no file to write.
  test.each([
    ['config path', ['config', 'path']],
    ['workset list', ['workset', 'list']],
    ['store list', ['store', 'list']],
    ['context', ['context']],
  ])('%s needs neither place', async (_, args) => {
    const box = machine()
    await expectAsGood(args, box.good, nowhere(box).env)
  })

  // A guard: cospec reads typed changes itself, so it has no file to write.
  test.each([
    ['status', ['status']],
    ['status --change', ['status', '--change', 'x']],
  ])('%s on typed changes needs neither place', async (_, args) => {
    const box = machine()
    await expectAsGood(args, box.good, nowhere(box).env)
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
    expect(message).toStartWith("cannot write OpenSpec's built-in schema files:")
  })

  test('validate --all reports its own failure, never one against a change', async () => {
    const { env, cache, temp } = nowhere(machine())
    const message = expectBothNamed(await run(['validate', '--all'], env), cache, temp)
    const json = await run(['validate', '--all', '--json'], env)
    expect(json.stdout).not.toContain('meta/unreadable-artifact')
    expect(statusOf(json)).toMatchObject([{ severity: 'error', code: 'validate_error', message }])
  })
})
