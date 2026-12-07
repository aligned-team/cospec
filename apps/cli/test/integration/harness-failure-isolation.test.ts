// Every read, write and removal that fails for a permission or a path type is one file's failure
// (harness-write-safety, verification 2): the receipt and the `--json` document still print,
// listing it under `failed`, instead of the run ending on a bare errno. And a refused
// `openspec/config.yaml` is skipped, as the pinned binary skips it, not a failed setup.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { releasedOpsx } from '../fixtures/released-leftovers.ts'
import { cleanupAll, openspec } from '../fixtures/support.ts'
import {
  CAN_LOCK,
  CLAUDE_MD,
  type FailedDoc,
  OPSX_COMMAND,
  OPSX_SKILL,
  project,
  read,
  run,
  runJson,
  scratch,
  write,
} from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

/** One `--json` document on stdout, the failure listed against `path`, no bare errno, exit 1. */
async function expectFailure<T = FailedDoc>(
  p: ReturnType<typeof project>,
  args: string[],
  path: string,
): Promise<T & FailedDoc> {
  const result = await runJson<T & FailedDoc>(p, args)
  expect(result.stderr).not.toMatch(/^cospec: E[A-Z]+:/m)
  expect(result.exitCode).toBe(1)
  expect(result.doc.failed.map((f) => f.path)).toContain(path)
  return result.doc
}

describe('a setup file init cannot read is a failed file', () => {
  test('a .claude/settings.json that is a directory', async () => {
    const p = project()
    mkdirSync(join(p.dir, '.claude/settings.json'), { recursive: true })
    const doc = await expectFailure<{ settings: unknown }>(
      p,
      ['init', '--harness', 'claude', '--no-gate', '--yes'],
      '.claude/settings.json',
    )
    expect(doc.settings).toBeNull()
  }, 120_000)

  test('a mise.toml that is a directory under --gate', async () => {
    const p = project()
    mkdirSync(join(p.dir, 'mise.toml'))
    const doc = await expectFailure<{ gate: { mise: unknown } }>(
      p,
      ['init', '--harness', 'claude', '--gate'],
      'mise.toml',
    )
    expect(doc.gate.mise).toBeNull()
  }, 120_000)

  test.skipIf(!CAN_LOCK)(
    'a .claude/settings.json that cannot be read',
    async () => {
      const p = project()
      write(p.dir, '.claude/settings.json', '{}\n')
      chmodSync(join(p.dir, '.claude/settings.json'), 0)
      try {
        await expectFailure(
          p,
          ['init', '--harness', 'claude', '--no-gate', '--yes'],
          '.claude/settings.json',
        )
      } finally {
        chmodSync(join(p.dir, '.claude/settings.json'), 0o644)
      }
    },
    120_000,
  )
})

describe.skipIf(!CAN_LOCK)('a cleanup step that cannot be made is listed, and the rest go', () => {
  test('a CLAUDE.md block that cannot be stripped: the other leftovers are still removed', async () => {
    const p = project()
    write(p.dir, '.claude/skills/openspec-explore/SKILL.md', OPSX_SKILL)
    write(p.dir, '.claude/commands/opsx/explore.md', OPSX_COMMAND)
    write(p.dir, 'CLAUDE.md', CLAUDE_MD)
    chmodSync(join(p.dir, 'CLAUDE.md'), 0o444)
    try {
      const doc = await expectFailure<{ opsx: { removed: boolean } }>(
        p,
        ['init', '--harness', 'claude', '--no-gate', '--remove-opsx'],
        'CLAUDE.md',
      )
      expect(doc.opsx.removed).toBe(true)
      expect(read(p.dir, 'CLAUDE.md')).toBe(CLAUDE_MD)
      expect(existsSync(join(p.dir, '.claude/commands/opsx/explore.md'))).toBe(false)
      expect(existsSync(join(p.dir, '.claude/skills/openspec-explore'))).toBe(false)
    } finally {
      chmodSync(join(p.dir, 'CLAUDE.md'), 0o644)
    }
  }, 120_000)

  test('a .codex/skills copy that cannot be removed: --dry-run foresees it, update lists it', async () => {
    const p = project()
    expect((await run(p, ['init', '--harness', 'codex', '--no-gate', '--yes'])).exitCode).toBe(0)
    const legacy = '.codex/skills/cospec-propose'
    write(p.dir, `${legacy}/SKILL.md`, read(p.dir, '.agents/skills/cospec-propose/SKILL.md'))
    chmodSync(join(p.dir, legacy), 0o555)
    try {
      const plan = await runJson<{ failures: { path: string }[] }>(p, ['update', '--dry-run'])
      expect(plan.exitCode).toBe(1)
      expect(plan.doc.failures.map((f) => f.path)).toEqual([`${legacy}/SKILL.md`])

      await expectFailure(p, ['update'], `${legacy}/SKILL.md`)
      expect(existsSync(join(p.dir, legacy, 'SKILL.md'))).toBe(true)
    } finally {
      chmodSync(join(p.dir, legacy), 0o755)
    }
  }, 120_000)

  test('a legacy OpenSpec skill that cannot be moved stays where it is', async () => {
    const p = project()
    expect((await run(p, ['init', '--harness', 'codex', '--no-gate', '--yes'])).exitCode).toBe(0)
    const legacy = '.codex/skills/openspec-propose'
    write(p.dir, `${legacy}/SKILL.md`, releasedOpsx('.agents/skills/openspec-propose/SKILL.md'))
    chmodSync(join(p.dir, legacy), 0o555)
    try {
      const plan = await runJson<{ failures: { path: string }[] }>(p, ['update', '--dry-run'])
      expect(plan.exitCode).toBe(1)
      expect(plan.doc.failures.map((f) => f.path)).toEqual([`${legacy}/SKILL.md`])

      await expectFailure(p, ['update'], `${legacy}/SKILL.md`)
      expect(existsSync(join(p.dir, legacy, 'SKILL.md'))).toBe(true)
      expect(existsSync(join(p.dir, '.agents/skills/openspec-propose/SKILL.md'))).toBe(false)
    } finally {
      chmodSync(join(p.dir, legacy), 0o755)
    }
  }, 120_000)
})

/** A project whose config is a dangling link out of it, beside OpenSpec leftovers. */
function linkedConfig(): { p: ReturnType<typeof project>; outside: string } {
  const p = project()
  const outside = scratch()
  mkdirSync(join(p.dir, 'openspec/specs'), { recursive: true })
  symlinkSync(join(outside, 'cfg.yaml'), join(p.dir, 'openspec/config.yaml'))
  write(p.dir, '.claude/commands/opsx/explore.md', OPSX_COMMAND)
  return { p, outside }
}

describe('a refused openspec/config.yaml is skipped, as the binary skips it', () => {
  test('the binary skips it and exits 0', async () => {
    const { p, outside } = linkedConfig()
    const binary = await openspec(['init', '--tools', 'claude'], p.dir)
    expect(binary.exitCode).toBe(0)
    expect(binary.stdout).toContain('Config: skipped')
    expect(readdirSync(outside)).toEqual([])
  }, 120_000)

  test('cospec skips it too: exit 0, no failure, and the cleanup goes ahead', async () => {
    const { p, outside } = linkedConfig()
    const result = await runJson<
      FailedDoc & { config: { written: boolean; skipped?: string }; opsx: { removed: boolean } }
    >(p, ['init', '--harness', 'claude', '--no-gate', '--remove-opsx'])

    expect(result.exitCode).toBe(0)
    expect(result.doc.failed).toEqual([])
    expect(result.doc.config.written).toBe(false)
    expect(result.doc.config.skipped).toContain('openspec/config.yaml resolves outside the project')
    expect(result.doc.opsx.removed).toBe(true)
    expect(existsSync(join(p.dir, '.claude/commands/opsx/explore.md'))).toBe(false)
    expect(readdirSync(outside)).toEqual([])
  }, 120_000)

  test('the receipt says it was skipped', async () => {
    const { p } = linkedConfig()
    const result = await run(p, ['init', '--harness', 'claude', '--no-gate'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain(
      'Config:  skipped (refused: openspec/config.yaml resolves outside the project)',
    )
    expect(result.stdout).not.toContain('Failed:')
  }, 120_000)

  test('--language needs the config: both refuse before writing anything', async () => {
    const twin = linkedConfig()
    const binary = await openspec(['init', '--tools', 'claude', '--language', 'French'], twin.p.dir)
    expect(binary.exitCode).toBe(1)
    expect(binary.stdout + binary.stderr).toContain(
      'Cannot create openspec/config.yaml for --language',
    )

    const { p, outside } = linkedConfig()
    const result = await run(p, [
      'init',
      '--harness',
      'claude',
      '--no-gate',
      '--language',
      'French',
    ])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('Cannot create openspec/config.yaml for --language')
    expect(existsSync(join(p.dir, '.claude/skills'))).toBe(false)
    expect(readdirSync(outside)).toEqual([])
  }, 120_000)
})
