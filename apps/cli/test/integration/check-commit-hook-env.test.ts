// `cospec check-commit` runs inside a repository's `commit-msg` hook and reads the staged
// files of the commit in progress. A hook runs with that repository's location exported
// (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`: during `git commit -a` or hk's partial
// staging the commit's index is not the default one), so `check-commit` keeps them. This is
// the counterpart of the doctor probe, which strips them (change `doctor-hook-env`): a
// "strip everywhere" change fails here.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanupAll, cospec, mkTempRepo } from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/check-commit.ts'

afterAll(cleanupAll)

const SLUG = 'wire-it'
const MISMATCH = `cospec check-commit: commit type 'fix' does not match change '${SLUG}' (schema: feat)`

function git(cwd: string, args: string[], env: Record<string, string> = {}): void {
  const res = Bun.spawnSync(['git', ...args], { cwd, env: { ...process.env, ...env } })
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr.toString()}`)
}

/** A repository holding an active `feat` change, nothing staged. */
function mkProject(): string {
  const dir = mkTempRepo({ git: true })
  const change = join(dir, 'openspec', 'changes', SLUG)
  mkdirSync(change, { recursive: true })
  writeFileSync(join(change, '.openspec.yaml'), 'schema: feat\ncreated: 2026-12-06\n')
  writeFileSync(join(change, 'proposal.md'), '# Proposal\n')
  return dir
}

function message(dir: string): string {
  const file = join(dir, 'COMMIT_EDITMSG')
  writeFileSync(file, 'fix: wire it\n')
  return file
}

async function checkCommit(cwd: string, env: Record<string, string>): Promise<string> {
  const res = await cospec(['check-commit', message(cwd)], { cwd, env })
  expect(res.exitCode).toBe(0)
  return res.stderr
}

describe('cospec check-commit keeps the hook’s own repository and index', () => {
  test('GIT_INDEX_FILE names the index the commit is built from', async () => {
    const dir = mkProject()
    const alternate = join(mkTempRepo(), 'index')
    git(dir, ['add', `openspec/changes/${SLUG}/proposal.md`], { GIT_INDEX_FILE: alternate })
    // The default index stages nothing: only the exported index holds the change's file.
    expect(await checkCommit(dir, {})).not.toContain(MISMATCH)
    expect(await checkCommit(dir, { GIT_INDEX_FILE: alternate })).toContain(MISMATCH)
  }, 30_000)

  test('GIT_DIR and GIT_WORK_TREE name the repository whose staged files are read', async () => {
    const dir = mkProject()
    const hook = mkTempRepo({ git: true })
    mkdirSync(join(hook, 'openspec', 'changes', SLUG), { recursive: true })
    writeFileSync(join(hook, 'openspec', 'changes', SLUG, 'proposal.md'), '# Proposal\n')
    git(hook, ['add', '-A'])
    const exported = { GIT_DIR: join(hook, '.git'), GIT_WORK_TREE: hook }
    expect(await checkCommit(dir, {})).not.toContain(MISMATCH)
    expect(await checkCommit(dir, exported)).toContain(MISMATCH)
  }, 30_000)
})
