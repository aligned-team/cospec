// `detectPreCommitHook` over real temp repos: config-based hooks, legacy
// file hooks, `core.hooksPath`, linked worktrees, and the failure paths.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { detectPreCommitHook } from '../../../src/core/git-hooks.ts'

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

const posix = process.platform !== 'win32'

function sh(cwd: string, args: string[]): void {
  const res = Bun.spawnSync(['git', ...args], { cwd })
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr.toString()}`)
}

function tmp(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cospec-git-hooks-')))
  dirs.push(dir)
  return dir
}

function mkRepo(): string {
  const dir = tmp()
  sh(dir, ['init', '-q', '-b', 'main'])
  sh(dir, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x'])
  return dir
}

function configHook(dir: string, name: string, event: string): void {
  sh(dir, ['config', `hook.${name}.event`, event])
  sh(dir, ['config', `hook.${name}.command`, 'true'])
}

function fileHook(hooksDir: string, mode = 0o755): void {
  mkdirSync(hooksDir, { recursive: true })
  const file = join(hooksDir, 'pre-commit')
  writeFileSync(file, '#!/bin/sh\nexit 0\n')
  chmodSync(file, mode)
}

function worktreeOf(dir: string): string {
  const wt = join(tmp(), 'wt')
  sh(dir, ['worktree', 'add', '-q', '-b', 'side', wt])
  return wt
}

describe('detectPreCommitHook', () => {
  test('no hooks of any kind -> not installed', () => {
    expect(detectPreCommitHook(mkRepo())).toEqual({ installed: false })
  })

  test('config hook on the pre-commit event -> installed via config', () => {
    const dir = mkRepo()
    configHook(dir, 'hk-pre-commit', 'pre-commit')
    expect(detectPreCommitHook(dir)).toEqual({ installed: true, via: 'config' })
  })

  test('config hook whose name contains a space -> installed via config', () => {
    const dir = mkRepo()
    configHook(dir, 'my hook', 'pre-commit')
    expect(detectPreCommitHook(dir)).toEqual({ installed: true, via: 'config' })
  })

  test('config hook on another event only -> not installed', () => {
    const dir = mkRepo()
    configHook(dir, 'hk-pre-push', 'pre-push')
    expect(detectPreCommitHook(dir)).toEqual({ installed: false })
  })

  test.skipIf(!posix)('executable legacy hook -> installed via file', () => {
    const dir = mkRepo()
    fileHook(join(dir, '.git', 'hooks'))
    expect(detectPreCommitHook(dir)).toEqual({ installed: true, via: 'file' })
  })

  test.skipIf(!posix)('non-executable legacy hook -> not installed', () => {
    const dir = mkRepo()
    fileHook(join(dir, '.git', 'hooks'), 0o644)
    expect(detectPreCommitHook(dir)).toEqual({ installed: false })
  })

  test.skipIf(!posix)('core.hooksPath holding an executable hook -> installed via file', () => {
    const dir = mkRepo()
    fileHook(join(dir, 'custom-hooks'))
    sh(dir, ['config', 'core.hooksPath', 'custom-hooks'])
    expect(detectPreCommitHook(dir)).toEqual({ installed: true, via: 'file' })
  })

  test.skipIf(!posix)('.git/hooks is ignored when core.hooksPath points elsewhere', () => {
    const dir = mkRepo()
    fileHook(join(dir, '.git', 'hooks'))
    mkdirSync(join(dir, 'empty-hooks'))
    sh(dir, ['config', 'core.hooksPath', 'empty-hooks'])
    expect(detectPreCommitHook(dir)).toEqual({ installed: false })
  })

  test('linked worktree sees the shared config hook', () => {
    const dir = mkRepo()
    configHook(dir, 'hk-pre-commit', 'pre-commit')
    expect(detectPreCommitHook(worktreeOf(dir))).toEqual({ installed: true, via: 'config' })
  })

  test.skipIf(!posix)('linked worktree shares the main hooks dir', () => {
    const dir = mkRepo()
    fileHook(join(dir, '.git', 'hooks'))
    expect(detectPreCommitHook(worktreeOf(dir))).toEqual({ installed: true, via: 'file' })
  })

  test('linked worktree with no hooks -> not installed', () => {
    expect(detectPreCommitHook(worktreeOf(mkRepo()))).toEqual({ installed: false })
  })

  test.skipIf(!posix)('git absent (empty PATH) -> legacy file check', () => {
    const dir = mkRepo()
    expect(detectPreCommitHook(dir, { PATH: '' })).toEqual({ installed: false })
    fileHook(join(dir, '.git', 'hooks'))
    expect(detectPreCommitHook(dir, { PATH: '' })).toEqual({ installed: true, via: 'file' })
  })

  test('a broken .git -> error result carrying the git exit status', () => {
    const dir = tmp()
    writeFileSync(join(dir, '.git'), 'not a gitdir pointer\n')
    const state = detectPreCommitHook(dir, {
      ...process.env,
      GIT_CEILING_DIRECTORIES: dirname(dir),
    })
    expect(state).toHaveProperty('error')
    expect((state as { error: string }).error).toMatch(/^git config exited \d+/)
  })
})
