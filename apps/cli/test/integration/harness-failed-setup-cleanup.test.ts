// A failed tool setup removes nothing in that run (harness-write-safety, verification 2): when any
// selected tool fails to set up, `init` removes no OpenSpec leftover and strips no legacy block,
// and neither `init` nor `update` prunes an orphaned generated file. The next run that succeeds
// does the cleanup. The failure is forced with a harness directory no run can write into.

import { afterAll, describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { releasedOpsx } from '../fixtures/released-leftovers.ts'
import { cleanupAll, listTree, openspec } from '../fixtures/support.ts'
import {
  CAN_LOCK,
  type FailedDoc,
  lock,
  OPSX_LEFTOVER_PATHS,
  opsxLeftovers,
  project,
  run,
  runJson,
  scratch,
  setDelivery,
  snapshot,
  unlock,
  write,
} from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

// Claude's commands are markdown (pruned by their own provenance); Gemini's are TOML (pruned by
// the manifest). Cursor is the tool that fails.
const HARNESSES = 'claude,gemini,cursor'
const INIT = ['init', '--harness', HARNESSES, '--no-gate']

function leftoversOf(dir: string): Record<string, string> {
  return Object.fromEntries(
    OPSX_LEFTOVER_PATHS.map((rel) => [rel, readFileSync(join(dir, rel), 'utf8')]),
  )
}

const COMMAND_DIRS = ['.claude/commands/cospec', '.gemini/commands/cospec']

function commandFiles(dir: string): string[] {
  return COMMAND_DIRS.flatMap((rel) =>
    existsSync(join(dir, rel)) ? readdirSync(join(dir, rel)).map((name) => `${rel}/${name}`) : [],
  ).toSorted()
}

describe.skipIf(!CAN_LOCK)('init --remove-opsx after a failed setup', () => {
  test('removes no leftover and strips no block, and a clean rerun removes them', async () => {
    const p = project()
    opsxLeftovers(p.dir)
    const before = leftoversOf(p.dir)
    lock(p.dir, '.cursor')
    try {
      const failed = await runJson<FailedDoc & { opsx: { found: string[]; removed: boolean } }>(p, [
        'init',
        '--harness',
        'claude,cursor',
        '--no-gate',
        '--remove-opsx',
      ])

      expect(failed.exitCode).toBe(1)
      expect(failed.doc.failed.length).toBeGreaterThan(0)
      expect(failed.doc.opsx.removed).toBe(false)
      expect(leftoversOf(p.dir)).toEqual(before)
    } finally {
      unlock(p.dir, '.cursor')
    }

    const clean = await runJson<FailedDoc & { opsx: { removed: boolean } }>(p, [
      'init',
      '--harness',
      'claude,cursor',
      '--no-gate',
      '--remove-opsx',
    ])
    expect(clean.exitCode).toBe(0)
    expect(clean.doc.failed).toEqual([])
    expect(clean.doc.opsx.removed).toBe(true)
    for (const rel of OPSX_LEFTOVER_PATHS.filter((leftover) => leftover !== 'CLAUDE.md')) {
      expect(existsSync(join(p.dir, rel))).toBe(false)
    }
    expect(readFileSync(join(p.dir, 'CLAUDE.md'), 'utf8')).not.toContain('OPENSPEC:START')
  }, 120_000)

  test('still classifies: the removable and the kept leftovers are reported, none is deleted (S12)', async () => {
    const p = project()
    opsxLeftovers(p.dir)
    const mine = '.claude/skills/openspec-propose/SKILL.md'
    write(p.dir, mine, `${releasedOpsx(mine)}\nMy own step.\n`)
    const before = { ...leftoversOf(p.dir), [mine]: readFileSync(join(p.dir, mine), 'utf8') }
    lock(p.dir, '.cursor')
    try {
      const result = await runJson<
        FailedDoc & {
          opsx: {
            removed: boolean
            removable: { path: string; kind: string }[]
            kept: { path: string; reason: string }[]
            deleted: unknown[]
          }
        }
      >(p, ['init', '--harness', 'claude,cursor', '--no-gate', '--remove-opsx'])

      expect(result.exitCode).toBe(1)
      expect(result.doc.failed.length).toBeGreaterThan(0)
      expect(result.doc.opsx.removed).toBe(false)
      expect(result.doc.opsx.deleted).toEqual([])
      expect(result.doc.opsx.removable.map((r) => r.path).toSorted()).toEqual(
        [...OPSX_LEFTOVER_PATHS].toSorted(),
      )
      expect(result.doc.opsx.kept).toEqual([
        expect.objectContaining({ path: mine, reason: 'edited' }),
      ])
      expect({ ...leftoversOf(p.dir), [mine]: readFileSync(join(p.dir, mine), 'utf8') }).toEqual(
        before,
      )

      const text = await run(p, [
        'init',
        '--harness',
        'claude,cursor',
        '--no-gate',
        '--remove-opsx',
      ])
      expect(text.exitCode).toBe(1)
      expect(text.stdout).toContain('Cleanup skipped')
      expect(text.stdout).toContain(
        'Found 3 leftover openspec (opsx) file(s) — two propose commands confuse agents:',
      )
      expect(text.stdout).toContain('Kept 1 openspec (opsx) file(s) that differ from every file')
      expect(text.stdout).not.toMatch(/Removed \d+ leftover/)
      expect(text.stdout).not.toContain('Removed OpenSpec markers')
    } finally {
      unlock(p.dir, '.cursor')
    }
  }, 120_000)

  test('the receipt says the cleanup was skipped, and --yes is no different', async () => {
    for (const flag of ['--remove-opsx', '--yes']) {
      const p = project()
      opsxLeftovers(p.dir)
      const before = leftoversOf(p.dir)
      lock(p.dir, '.cursor')
      try {
        // eslint-disable-next-line no-await-in-loop
        const result = await run(p, ['init', '--harness', 'claude,cursor', '--no-gate', flag])

        expect(result.exitCode).toBe(1)
        const skipped = result.stdout
          .split('\n')
          .filter((line) => /skipped|not removed|left in place/i.test(line))
          .filter((line) => /clean ?up|leftover|opsx|removal/i.test(line))
        expect(skipped.length).toBeGreaterThan(0)
        expect(result.stdout).not.toMatch(/Removed \d+ leftover/)
        expect(leftoversOf(p.dir)).toEqual(before)
      } finally {
        unlock(p.dir, '.cursor')
      }
    }
  }, 120_000)
})

describe('a refused file of the setup is a failed setup too', () => {
  // The Claude settings merge, the config and the gate files are not a tool's own files, but
  // their refusal fails the run, and a run that failed removes nothing.
  async function withRefusedSettings(): Promise<{
    p: ReturnType<typeof project>
    outside: string
    before: Record<string, string>
  }> {
    const p = project()
    opsxLeftovers(p.dir)
    const outside = scratch()
    symlinkSync(join(outside, 'settings.json'), join(p.dir, '.claude/settings.json'))
    return { p, outside, before: leftoversOf(p.dir) }
  }

  test('a dangling .claude/settings.json keeps --remove-opsx from removing anything', async () => {
    const { p, outside, before } = await withRefusedSettings()

    const result = await runJson<FailedDoc & { opsx: { found: string[]; removed: boolean } }>(p, [
      'init',
      '--harness',
      'claude',
      '--no-gate',
      '--remove-opsx',
    ])

    expect(result.exitCode).toBe(1)
    expect(result.doc.failed.map((f) => f.path)).toEqual(['.claude/settings.json'])
    expect(result.doc.opsx.found.length).toBeGreaterThan(0)
    expect(result.doc.opsx.removed).toBe(false)
    expect(leftoversOf(p.dir)).toEqual(before)
    expect(readdirSync(outside)).toEqual([])
  }, 120_000)

  test('the receipt says the cleanup was skipped', async () => {
    const { p, before } = await withRefusedSettings()

    const result = await run(p, ['init', '--harness', 'claude', '--no-gate', '--remove-opsx'])

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('Cleanup skipped')
    expect(result.stdout).not.toMatch(/Removed \d+ leftover/)
    expect(leftoversOf(p.dir)).toEqual(before)
  }, 120_000)
})

describe.skipIf(!CAN_LOCK)('a failed setup prunes no orphaned generated file', () => {
  // The first run fails cursor and writes claude and gemini; a delivery switch to skills then
  // makes every command file of those two an orphan. Cursor still fails, so none may go.
  async function whileCursorFails(
    body: (p: ReturnType<typeof project>) => Promise<void>,
  ): Promise<ReturnType<typeof project>> {
    const p = project()
    lock(p.dir, '.cursor')
    try {
      const first = await runJson<FailedDoc>(p, INIT)
      expect(first.exitCode).toBe(1)
      expect(commandFiles(p.dir).length).toBeGreaterThanOrEqual(24)
      setDelivery(p, 'skills')
      await body(p)
    } finally {
      unlock(p.dir, '.cursor')
    }
    return p
  }

  const AGAIN: [string, string[]][] = [
    ['update', ['update']],
    ['init', INIT],
  ]

  for (const [name, args] of AGAIN) {
    test(`${name}: every orphan stays while cursor fails, and goes once the run is clean`, async () => {
      const p = await whileCursorFails(async (locked) => {
        const orphans = commandFiles(locked.dir)
        const tree = snapshot(locked.dir, ['.cursor'])

        const failed = await runJson<FailedDoc>(locked, args)

        expect(failed.doc.failed.length).toBeGreaterThan(0)
        expect(failed.exitCode).toBe(1)
        expect(commandFiles(locked.dir)).toEqual(orphans)
        // Nothing went: every file is still there. The manifest keeps the retry marker, and a
        // skill is re-rendered for the new delivery (its cross-references name skills, not
        // commands), so those two may differ; every other file is byte-identical.
        const after = snapshot(locked.dir, ['.cursor'])
        for (const rel of Object.keys(tree)) {
          expect(after[rel], rel).toBeDefined()
          if (rel === 'openspec/.cospec-manifest.json' || rel.includes('/skills/')) continue
          expect(after[rel], rel).toBe(tree[rel])
        }
      })

      const clean = await runJson<FailedDoc>(p, args)
      expect(clean.exitCode).toBe(0)
      expect(clean.doc.failed).toEqual([])
      expect(commandFiles(p.dir)).toEqual([])
    }, 120_000)
  }

  test('the receipt says the pruning was skipped', async () => {
    await whileCursorFails(async (locked) => {
      const result = await run(locked, ['update'])

      expect(result.exitCode).toBe(1)
      const skipped = result.stdout
        .split('\n')
        .filter((line) => /skipped|not removed|left in place/i.test(line))
        .filter((line) => /clean ?up|prun|orphan|removal/i.test(line))
      expect(skipped.length).toBeGreaterThan(0)
    })
  }, 120_000)
})

describe('a tool that set up still moves its legacy copies while another fails', () => {
  const LEGACY = '.codex/skills/openspec-explore'

  /**
   * A project the binary set up for codex, whose OpenSpec explore skill also sits under the
   * legacy `.codex/skills` root, and whose `.claude` is a link out of the project, so claude is
   * the tool that fails.
   */
  async function codexWithLegacyCopy(): Promise<{ dir: string; env: Record<string, string> }> {
    const p = project()
    expect((await openspec(['init', '--tools', 'codex'], p.dir)).exitCode).toBe(0)
    mkdirSync(join(p.dir, '.codex/skills'), { recursive: true })
    cpSync(join(p.dir, '.agents/skills/openspec-explore'), join(p.dir, LEGACY), { recursive: true })
    symlinkSync(scratch(), join(p.dir, '.claude'))
    return p
  }

  test('the binary moves the legacy copy of the tool that set up although claude failed', async () => {
    const twin = await codexWithLegacyCopy()
    const binary = await openspec(['init', '--tools', 'codex,claude', '--force'], twin.dir)
    expect(binary.exitCode).toBe(1)
    expect(binary.stderr + binary.stdout).toContain('OpenSpec setup failed for: Claude Code')
    expect(existsSync(join(twin.dir, LEGACY))).toBe(false)
  }, 120_000)

  test('cospec does the same: the failed tool is reported, the legacy copy is moved', async () => {
    const p = await codexWithLegacyCopy()

    const result = await runJson<
      FailedDoc & { migration: { path: string; outcome: string }[]; opsx: { found: string[] } }
    >(p, ['init', '--harness', 'codex,claude', '--no-gate'])

    expect(result.exitCode).toBe(1)
    expect(result.doc.failed.some((f) => f.path.startsWith('.claude/'))).toBe(true)
    expect(existsSync(join(p.dir, LEGACY))).toBe(false)
    expect(result.doc.opsx.found).not.toContain(`${LEGACY}/SKILL.md`)
    expect(listTree(p.dir)).toContain('.agents/skills/cospec-explore/SKILL.md')
  }, 120_000)

  test.skipIf(!CAN_LOCK)(
    'a failed tool keeps its own legacy copies in place, and the receipt says so',
    async () => {
      // The tool that fails is codex itself: its shared skills root cannot be written, so the
      // replacement for its legacy copy is missing and the copy must stay.
      const p = project()
      expect((await openspec(['init', '--tools', 'codex'], p.dir)).exitCode).toBe(0)
      mkdirSync(join(p.dir, '.codex/skills'), { recursive: true })
      cpSync(join(p.dir, '.agents/skills/openspec-explore'), join(p.dir, LEGACY), {
        recursive: true,
      })
      lock(p.dir, '.agents/skills')
      try {
        const result = await run(p, ['init', '--harness', 'codex', '--no-gate'])

        expect(result.exitCode).toBe(1)
        expect(existsSync(join(p.dir, LEGACY))).toBe(true)
        expect(result.stdout).toContain('Cleanup skipped')
      } finally {
        unlock(p.dir, '.agents/skills')
      }
    },
    120_000,
  )
})
