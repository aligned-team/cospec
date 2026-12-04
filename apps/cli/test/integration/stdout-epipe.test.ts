// A reader of cospec's stdout or stderr that closes early never changes the
// exit code and leaves no stack trace: `core/broken-pipe.ts` swallows the EPIPE
// and the command runs to its end with later output discarded.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { appendFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { spawnClosedReader } from '../fixtures/early-close.ts'
import { cleanupAll, CLI_ENTRY, cospec, mkTempRepo, oracleEnv } from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/new.ts'
import '../../src/commands/status.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

const SKILL = '.claude/skills/cospec-propose/SKILL.md'

interface Repo {
  dir: string
  env: Record<string, string>
}

/** An initialised project whose generated skills were deleted, so `update` has drift to repair. */
async function drifted(): Promise<Repo> {
  const r = { dir: mkTempRepo({ git: true }), env: oracleEnv(mkTempRepo()) }
  const init = await cospec(['init', '--yes', '--harness', 'claude', '--no-gate'], {
    cwd: r.dir,
    env: r.env,
  })
  expect(init.exitCode, init.stderr).toBe(0)
  rmSync(join(r.dir, '.claude/skills'), { recursive: true, force: true })
  return r
}

const closed = (r: Repo, args: string[], close: 'stdout' | 'stderr' | 'both') =>
  spawnClosedReader(['bun', CLI_ENTRY, ...args], { cwd: r.dir, env: r.env, close })

let repo: Repo
beforeAll(async () => {
  repo = await drifted()
})

describe('a closed stdout reader', () => {
  test('update finishes: no trace, exit 0, the drift repaired', async () => {
    const r = await drifted()
    const res = await closed(r, ['update'], 'stdout')
    expect(res.stderr).toBe('')
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(r.dir, SKILL))).toBe(true)
  })

  test('update --check keeps its pending exit 1 and writes nothing', async () => {
    const res = await closed(repo, ['update', '--check'], 'stdout')
    expect(res.stderr).toBe('')
    expect(res.exitCode).toBe(1)
    expect(existsSync(join(repo.dir, SKILL))).toBe(false)
  })

  test('doctor exits as it does with an open reader', async () => {
    const open = await cospec(['doctor'], { cwd: repo.dir, env: repo.env })
    const res = await closed(repo, ['doctor'], 'stdout')
    expect(res.stderr).toBe('')
    expect(res.exitCode).toBe(open.exitCode)
  })
})

describe('a closed stderr reader', () => {
  test('status still writes its stderr warning and exits as with an open reader', async () => {
    const r = { dir: mkTempRepo({ git: true }), env: oracleEnv(mkTempRepo()) }
    const init = await cospec(['init', '--yes', '--harness', 'claude', '--no-gate'], {
      cwd: r.dir,
      env: r.env,
    })
    expect(init.exitCode, init.stderr).toBe(0)
    const created = await cospec(['new', 'chore', 'epipe-warn'], { cwd: r.dir, env: r.env })
    expect(created.exitCode, created.stderr).toBe(0)
    // An unknown metadata key makes `status` print a `Warning:` line on stderr.
    appendFileSync(join(r.dir, 'openspec/changes/epipe-warn/.openspec.yaml'), 'bogus: 1\n')

    const args = ['status', '--change', 'epipe-warn']
    const open = await cospec(args, { cwd: r.dir, env: r.env })
    expect(open.stderr).toContain('Warning:')
    expect(open.exitCode).toBe(0)
    const res = await closed(r, args, 'stderr')
    expect(res.exitCode).toBe(open.exitCode)
  })
})

describe('both streams closed', () => {
  test('update finishes: exit 0, the drift repaired', async () => {
    const r = await drifted()
    const res = await closed(r, ['update'], 'both')
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(r.dir, SKILL))).toBe(true)
  })
})
