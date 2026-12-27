// The path of the machine-global config is computed in code (`core/global-config.ts`), so a
// command starts OpenSpec only for work that is OpenSpec's. The rows record every wrapped argv
// by wrapping `Bun.spawn` around an in-process run. The other rows pin what the `config path`
// run answered besides the path: a directory no process starts in, and a path with a line break.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { run } from '../../src/cli.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'
import { OPENSPEC_ENTRY } from '../../src/core/openspec-child.ts'
import { errnoShape } from '../fixtures/errno.ts'
import { cleanupAll, cospec, emptyMachineStateEnv, mkTempRepo } from '../fixtures/support.ts'
import { fromBinPath } from '../fixtures/wrapped-argv.ts'

afterAll(cleanupAll)

/** `cospec <argv>` in-process, returning the argv of every OpenSpec run it started. */
async function openspecRuns(argv: string[]): Promise<{ code: number; runs: string[][] }> {
  const runs: string[][] = []
  const env = emptyMachineStateEnv()
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  const originalSpawn = Bun.spawn
  const originalOut = process.stdout.write
  const originalErr = process.stderr.write
  Object.assign(process.env, env)
  // @ts-expect-error — test-only override of Bun.spawn's overloaded signature.
  Bun.spawn = (cmd: string[], opts: unknown) => {
    // `[entry, '--no-color', ...args]`; a git probe is no OpenSpec run.
    if (cmd.includes(OPENSPEC_ENTRY)) runs.push(fromBinPath(cmd).slice(2))
    return originalSpawn(cmd, opts as never)
  }
  process.stdout.write = (() => true) as typeof process.stdout.write
  process.stderr.write = (() => true) as typeof process.stderr.write
  try {
    return { code: await run(argv), runs }
  } finally {
    Bun.spawn = originalSpawn
    process.stdout.write = originalOut
    process.stderr.write = originalErr
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

/** A directory `init` has set up for Claude Code. */
async function initialized(): Promise<string> {
  const dir = mkTempRepo()
  const res = await cospec(['init', '--harness', 'claude', '--yes'], { cwd: dir })
  expect(res.exitCode, res.stderr).toBe(0)
  return dir
}

describe('no OpenSpec run for the global config path', () => {
  test('init starts none', async () => {
    const dir = mkTempRepo()
    const out = await openspecRuns(['init', '--harness', 'claude', '--yes', '--cwd', dir])
    expect(out).toEqual({ code: 0, runs: [] })
  }, 30_000)

  test.each([[['update']], [['update', '--check']], [['update', '--dry-run']]])(
    '%p starts none',
    async (argv) => {
      const dir = await initialized()
      const out = await openspecRuns([...argv, '--cwd', dir])
      expect(out).toEqual({ code: 0, runs: [] })
    },
    30_000,
  )

  test.each([[['doctor']], [['doctor', '--json']]])(
    '%p starts only its relationship report',
    async (argv) => {
      const dir = await initialized()
      const out = await openspecRuns([...argv, '--cwd', dir])
      expect(out.runs).toEqual([['doctor', '--json']])
    },
    30_000,
  )

  test('a rootless `list --json` starts only the store listing and the list', async () => {
    const out = await openspecRuns(['list', '--json', '--cwd', mkTempRepo()])
    expect(out.runs).toEqual([
      ['store', 'ls', '--json'],
      ['list', '--json'],
    ])
  }, 30_000)
})

describe('the answers that came from starting OpenSpec stay', () => {
  test.skipIf(process.platform === 'win32')(
    'init in a missing directory fails to start a process there and creates nothing',
    async () => {
      const cwd = mkTempRepo()
      const gone = join(cwd, 'gone')
      const res = await cospec(['init', '--harness', 'claude', '--yes', '--cwd', gone], { cwd })
      expect(res.exitCode).toBe(1)
      expect(res.stdout).toBe('')
      const shape = errnoShape(res.stderr.replace(/^cospec: /u, '').trimEnd())
      expect(shape).toMatchObject({ code: 'ENOENT', syscall: 'posix_spawn' })
      expect(existsSync(gone)).toBe(false)
    },
    30_000,
  )

  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'update --check in a directory without search permission fails with EACCES',
    async () => {
      const cwd = mkTempRepo()
      const locked = join(cwd, 'locked')
      mkdirSync(locked)
      chmodSync(locked, 0o600)
      try {
        const res = await cospec(['update', '--check', '--cwd', locked], { cwd })
        expect(res.exitCode).toBe(1)
        expect(res.stdout).toBe('')
        const shape = errnoShape(res.stderr.replace(/^cospec: /u, '').trimEnd())
        expect(shape).toMatchObject({ code: 'EACCES', syscall: 'posix_spawn' })
      } finally {
        chmodSync(locked, 0o700)
      }
    },
    30_000,
  )

  test.skipIf(process.platform === 'win32')(
    'a line break in XDG_CONFIG_HOME is refused and nothing is created',
    async () => {
      const cwd = mkTempRepo()
      const res = await cospec(['init', '--harness', 'claude', '--yes'], {
        cwd,
        env: { XDG_CONFIG_HOME: join(cwd, 'a\nb') },
      })
      expect(res.exitCode).toBe(1)
      expect(res.stderr).toContain('did not print one path')
      expect(existsSync(join(cwd, 'openspec'))).toBe(false)
    },
    30_000,
  )

  test('a relative XDG_CONFIG_HOME is read from the invocation directory, not --cwd', async () => {
    const cwd = mkTempRepo()
    const other = mkTempRepo()
    mkdirSync(join(cwd, 'rel', 'openspec'), { recursive: true })
    writeFileSync(join(cwd, 'rel', 'openspec', 'config.json'), '{"delivery":"skills"}\n')
    const res = await cospec(['update', 'gone', '--dry-run', '--json', '--cwd', other], {
      cwd,
      env: { XDG_CONFIG_HOME: 'rel' },
    })
    const doc = JSON.parse(res.stdout) as { installation: { settings: unknown } }
    expect(doc.installation.settings).toEqual({
      source: 'global',
      config: join('rel', 'openspec', 'config.json'),
    })
  }, 30_000)
})
