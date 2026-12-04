// `cospec doctor`'s `gate-hooks` check end to end through the real CLI: hk.pkl
// present, and the pre-commit hook wired the legacy way, through git config
// (hk 2.x with git >= 2.54), through `core.hooksPath`, or not at all, in a main
// checkout and in a linked worktree (issue #97). Config keys are plain
// `git config` writes, so no row depends on the host's git version.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { cleanupAll, cospec, mkTempRepo } from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'

afterAll(cleanupAll)

const posix = process.platform !== 'win32'

interface Finding {
  level: string
  check: string
  message: string
}

function sh(cwd: string, args: string[]): void {
  const res = Bun.spawnSync(['git', ...args], { cwd })
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr.toString()}`)
}

// A committed, cospec-shaped repo carrying an hk.pkl, so a linked worktree of
// it is a root doctor accepts too.
function mkGateRepo(): string {
  const dir = mkTempRepo({ git: true })
  mkdirSync(join(dir, 'openspec', 'changes', 'archive'), { recursive: true })
  mkdirSync(join(dir, 'openspec', 'specs'), { recursive: true })
  writeFileSync(join(dir, 'openspec', 'config.yaml'), 'schema: feat\n')
  writeFileSync(join(dir, 'openspec', 'changes', 'archive', '.gitkeep'), '')
  writeFileSync(join(dir, 'openspec', 'specs', '.gitkeep'), '')
  writeFileSync(join(dir, 'hk.pkl'), 'amends "package://example/hk.pkl"\n')
  sh(dir, ['add', '-A'])
  sh(dir, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'init'])
  return dir
}

function configHook(dir: string): void {
  sh(dir, ['config', 'hook.hk-pre-commit.event', 'pre-commit'])
  sh(dir, ['config', 'hook.hk-pre-commit.command', 'true'])
}

function executableHook(hooksDir: string): void {
  mkdirSync(hooksDir, { recursive: true })
  const file = join(hooksDir, 'pre-commit')
  writeFileSync(file, '#!/bin/sh\nexit 0\n')
  chmodSync(file, 0o755)
}

function worktreeOf(dir: string): string {
  const wt = join(realpathSync(mkdtempSync(join(tmpdir(), 'cospec-wt-'))), 'wt')
  sh(dir, ['worktree', 'add', '-q', '-b', 'side', wt])
  return wt
}

async function gateHooks(cwd: string): Promise<Finding | undefined> {
  const res = await cospec(['doctor', '--json'], { cwd })
  const parsed = JSON.parse(res.stdout) as { findings: Finding[] }
  return parsed.findings.find((f) => f.check === 'gate-hooks')
}

describe('cospec doctor — gate-hooks detection', () => {
  test('hk.pkl and no hooks of any kind still warns', async () => {
    const finding = await gateHooks(mkGateRepo())
    expect(finding?.level).toBe('WARNING')
    expect(finding?.message).toBe('hk.pkl is present but git hooks are not installed')
  }, 30_000)

  test('@regression config-based hooks (empty .git/hooks) raise no finding', async () => {
    const dir = mkGateRepo()
    configHook(dir)
    expect(await gateHooks(dir)).toBeUndefined()
  }, 30_000)

  test('@regression config-based hooks raise no finding in a linked worktree', async () => {
    const dir = mkGateRepo()
    configHook(dir)
    expect(await gateHooks(worktreeOf(dir))).toBeUndefined()
  }, 30_000)

  test.skipIf(!posix)(
    'an executable legacy .git/hooks/pre-commit raises no finding',
    async () => {
      const dir = mkGateRepo()
      executableHook(join(dir, '.git', 'hooks'))
      expect(await gateHooks(dir)).toBeUndefined()
    },
    30_000,
  )

  test.skipIf(!posix)(
    'core.hooksPath holding an executable pre-commit raises no finding',
    async () => {
      const dir = mkGateRepo()
      executableHook(join(dir, 'custom-hooks'))
      sh(dir, ['config', 'core.hooksPath', 'custom-hooks'])
      expect(await gateHooks(dir)).toBeUndefined()
    },
    30_000,
  )
})
