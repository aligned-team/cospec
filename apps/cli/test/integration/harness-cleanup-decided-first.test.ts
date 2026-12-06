// Cleanup is decided before any removal (harness-write-safety, verification 2): a run in which
// any file of its setup fails removes nothing and says `Cleanup skipped`, whichever file it is
// (a refused setup file, a refused manifest, a file that cannot be written for a permission or a
// path type, a refused Copilot cloud file under `init`, a locked tool that owns the `.codex/skills`
// copy). A plan (`update --dry-run`, `--check`) foresees the write a permission refuses.

import { afterAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { cleanupAll, openspec } from '../fixtures/support.ts'
import {
  CAN_LOCK,
  type FailedDoc,
  lock,
  outputOf,
  project,
  run,
  runJson,
  scratch,
  setDelivery,
  snapshot,
  staleManifest,
  unlock,
} from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

const COMMANDS = '.claude/commands/cospec'

function commandFiles(dir: string): string[] {
  return existsSync(join(dir, COMMANDS)) ? readdirSync(join(dir, COMMANDS)).toSorted() : []
}

/** A claude project with its command files, which delivery `skills` turns into orphans. */
async function claudeWithOrphans(): Promise<ReturnType<typeof project>> {
  const p = project()
  expect((await run(p, ['init', '--harness', 'claude', '--no-gate', '--yes'])).exitCode).toBe(0)
  expect(commandFiles(p.dir).length).toBe(12)
  setDelivery(p, 'skills')
  return p
}

function expectOrphansKept(dir: string, result: { stdout: string; exitCode: number }): void {
  expect(result.exitCode).toBe(1)
  expect(commandFiles(dir).length).toBe(12)
  expect(result.stdout).toContain('Cleanup skipped')
}

describe('a refused file of the setup keeps the run from pruning', () => {
  test('init: a dangling .claude/settings.json', async () => {
    const p = await claudeWithOrphans()
    rmSync(join(p.dir, '.claude/settings.json'))
    symlinkSync(join(scratch(), 'settings.json'), join(p.dir, '.claude/settings.json'))

    expectOrphansKept(p.dir, await run(p, ['init', '--harness', 'claude', '--no-gate']))
  }, 120_000)

  test('init --gate: an hk.pkl that is a link out of the project', async () => {
    const p = await claudeWithOrphans()
    symlinkSync(join(scratch(), 'hk.pkl'), join(p.dir, 'hk.pkl'))
    // A link to a file that exists is a file the gate never overwrites; a dangling one is refused.
    const result = await run(p, ['init', '--harness', 'claude', '--gate'])

    expectOrphansKept(p.dir, result)
    expect(outputOf(result)).toContain('hk.pkl')
  }, 120_000)

  test('init: openspec/specs that is a link out of the project', async () => {
    const p = await claudeWithOrphans()
    rmSync(join(p.dir, 'openspec/specs'), { recursive: true })
    symlinkSync(scratch(), join(p.dir, 'openspec/specs'))

    expectOrphansKept(p.dir, await run(p, ['init', '--harness', 'claude', '--no-gate']))
  }, 120_000)

  test('update: a manifest that is a link out of the project', async () => {
    const p = await claudeWithOrphans()
    const outside = scratch()
    renameSync(join(p.dir, 'openspec/.cospec-manifest.json'), join(outside, 'cospec-manifest.json'))
    symlinkSync(
      join(outside, 'cospec-manifest.json'),
      join(p.dir, 'openspec/.cospec-manifest.json'),
    )
    // The run has to rewrite it: an up-to-date manifest is left as it is, link or not.
    staleManifest(p.dir, join(outside, 'cospec-manifest.json'))

    expectOrphansKept(p.dir, await run(p, ['update']))
  }, 120_000)

  test('update: an up-to-date manifest behind a link is not written, so it blocks nothing', async () => {
    const p = await claudeWithOrphans()
    const outside = scratch()
    renameSync(join(p.dir, 'openspec/.cospec-manifest.json'), join(outside, 'cospec-manifest.json'))
    symlinkSync(
      join(outside, 'cospec-manifest.json'),
      join(p.dir, 'openspec/.cospec-manifest.json'),
    )
    const before = readFileSync(join(outside, 'cospec-manifest.json'), 'utf8')

    const result = await run(p, ['update'])
    expect(result.exitCode).toBe(0)
    expect(commandFiles(p.dir)).toEqual([])
    expect(outputOf(result)).not.toContain('Cleanup skipped')
    expect(readFileSync(join(outside, 'cospec-manifest.json'), 'utf8')).toBe(before)
  }, 120_000)
})

// The write an earlier version let escape as a bare errno: no receipt, no `--json` document.
async function expectFailedFile(
  p: ReturnType<typeof project>,
  args: string[],
  path: string,
): Promise<FailedDoc> {
  const result = await runJson<FailedDoc>(p, args)
  expect(result.stderr).not.toMatch(/^cospec: E[A-Z]+:/m)
  expect(result.exitCode).toBe(1)
  expect(result.doc.failed.map((f) => f.path)).toContain(path)
  return result.doc
}

// `openspec/` itself cannot be written, while its folders (the schemas, `specs/`) still can: the
// manifest is the one file that fails, and the last a run writes.
const lockOpenspec = (dir: string): void => chmodSync(join(dir, 'openspec'), 0o555)
const unlockOpenspec = (dir: string): void => chmodSync(join(dir, 'openspec'), 0o755)

describe.skipIf(!CAN_LOCK)('a manifest that cannot be written is known before any removal', () => {
  const MANIFEST = 'openspec/.cospec-manifest.json'

  test('init --remove-opsx removes no leftover, and the message names the manifest', async () => {
    const p = project()
    expect((await openspec(['init', '--tools', 'claude'], p.dir)).exitCode).toBe(0)
    rmSync(join(p.dir, 'openspec'), { recursive: true })
    expect((await run(p, ['init', '--harness', 'claude', '--no-gate'])).exitCode).toBe(0)
    const opsx = readdirSync(join(p.dir, '.claude/commands/opsx')).toSorted()
    expect(opsx.length).toBeGreaterThan(0)
    staleManifest(p.dir)
    lockOpenspec(p.dir)
    try {
      const args = ['init', '--harness', 'claude', '--no-gate', '--remove-opsx']
      const doc = await expectFailedFile(p, args, MANIFEST)
      const failure = doc.failed.find((f) => f.path === MANIFEST)!
      expect(failure.error).not.toMatch(/\.tmp-\d/)
      expect((doc as unknown as { opsx: { removed: boolean } }).opsx.removed).toBe(false)
      expect(readdirSync(join(p.dir, '.claude/commands/opsx')).toSorted()).toEqual(opsx)

      const text = await run(p, args)
      expect(text.exitCode).toBe(1)
      expect(text.stdout).toContain('Cleanup skipped')
      expect(text.stdout).not.toMatch(/Removed \d+ leftover/)
      expect(readdirSync(join(p.dir, '.claude/commands/opsx')).toSorted()).toEqual(opsx)
    } finally {
      unlockOpenspec(p.dir)
    }
  }, 120_000)

  test('update prunes no orphan and says the cleanup was skipped', async () => {
    const p = await claudeWithOrphans()
    staleManifest(p.dir)
    lockOpenspec(p.dir)
    try {
      const result = await run(p, ['update'])
      expectOrphansKept(p.dir, result)
      expect(result.stdout).toContain(MANIFEST)
      expect(result.stdout).not.toMatch(/\.tmp-\d/)
    } finally {
      unlockOpenspec(p.dir)
    }
  }, 120_000)

  test('--dry-run and --check foresee it', async () => {
    const p = await claudeWithOrphans()
    staleManifest(p.dir)
    lockOpenspec(p.dir)
    try {
      const plan = await runJson<{
        changes: { action: string }[]
        failures: { path: string }[]
        notes: { code: string }[]
      }>(p, ['update', '--dry-run'])
      expect(plan.exitCode).toBe(1)
      expect(plan.doc.failures.map((f) => f.path)).toEqual([MANIFEST])
      expect(plan.doc.changes.filter((c) => c.action === 'delete')).toEqual([])
      expect(plan.doc.notes.map((n) => n.code)).toContain('cospec_cleanup_skipped')

      const check = await run(p, ['update', '--check'])
      expect(check.exitCode).toBe(1)
      expect(check.stdout).toContain(MANIFEST)
      expect(commandFiles(p.dir).length).toBe(12)
    } finally {
      unlockOpenspec(p.dir)
    }
  }, 120_000)

  // `main` reports "no drift" here, and so does this tree's own --check on the writable checkout:
  // the manifest is the only difference, and its failure holds nothing back. The run that has to
  // write it still lists it and exits 1 (main crashed there).
  test('a project whose only change is its manifest keeps main`s --check verdict; the run fails', async () => {
    const p = project()
    expect((await run(p, ['init', '--harness', 'claude', '--no-gate', '--yes'])).exitCode).toBe(0)
    staleManifest(p.dir)
    const writable = await run(p, ['update', '--check'])
    expect(writable.exitCode).toBe(0)
    expect(writable.stdout).toContain('cospec update --check: no drift')
    lockOpenspec(p.dir)
    try {
      const check = await run(p, ['update', '--check'])
      expect(check.exitCode).toBe(0)
      expect(check.stdout).toContain('cospec update --check: no drift')
      expect(outputOf(check)).not.toContain(MANIFEST)
      const plan = await runJson<{ changes: unknown[]; failures: unknown[]; notes: unknown[] }>(p, [
        'update',
        '--dry-run',
      ])
      expect(plan.exitCode).toBe(0)
      expect(plan.doc.changes).toEqual([])
      expect(plan.doc.failures).toEqual([])
      expect(plan.doc.notes).toEqual([])
      const real = await run(p, ['update'])
      expect(real.exitCode).toBe(1)
      expect(real.stdout).toContain(`  ${MANIFEST}  EACCES`)
    } finally {
      unlockOpenspec(p.dir)
    }
  }, 120_000)

  // `main` reports "no drift" here: nothing needs writing, so nothing is probed or written.
  test('an up-to-date read-only checkout passes --check and --dry-run, and the run writes nothing', async () => {
    const p = project()
    expect(
      (await run(p, ['init', '--harness', 'claude,codex', '--no-gate', '--yes'])).exitCode,
    ).toBe(0)
    const before = snapshot(p.dir)
    const restore = lockTree(p.dir)
    try {
      const check = await run(p, ['update', '--check'])
      expect(check.exitCode).toBe(0)
      expect(check.stdout).toContain('cospec update --check: no drift')
      const plan = await runJson<{ changes: unknown[]; failures: unknown[] }>(p, [
        'update',
        '--dry-run',
      ])
      expect(plan.exitCode).toBe(0)
      expect(plan.doc.changes).toEqual([])
      expect(plan.doc.failures).toEqual([])
      const real = await run(p, ['update'])
      expect(real.exitCode).toBe(0)
      expect(real.stdout).toContain('cospec update: everything up to date')
    } finally {
      restore()
    }
    expect(snapshot(p.dir)).toEqual(before)
  }, 120_000)
})

/**
 * Take write permission from every folder and file of the project, as `chmod -R a-w` does, and
 * return what gives each its own mode back.
 */
function lockTree(dir: string): () => void {
  const modes = new Map<string, number>()
  const walk = (abs: string): void => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (entry.name === '.git') continue
      const child = join(abs, entry.name)
      if (entry.isDirectory()) walk(child)
      else if (!entry.isFile()) continue
      modes.set(child, statSync(child).mode & 0o7777)
    }
  }
  walk(dir)
  modes.set(dir, statSync(dir).mode & 0o7777)
  for (const [path, mode] of modes) chmodSync(path, mode & ~0o222)
  return () => {
    for (const [path, mode] of [...modes].toReversed()) chmodSync(path, mode)
  }
}

describe('a removal that is refused blocks nothing', () => {
  test('a linked command folder under delivery skills: the .codex/skills migration still runs', async () => {
    const p = project()
    const made = await run(p, ['init', '--harness', 'claude,codex', '--no-gate', '--yes'])
    expect(made.exitCode).toBe(0)
    mkdirSync(join(p.dir, '.codex/skills'), { recursive: true })
    cpSync(
      join(p.dir, '.agents/skills/cospec-propose'),
      join(p.dir, '.codex/skills/cospec-propose'),
      { recursive: true },
    )
    const outside = scratch()
    renameSync(join(p.dir, COMMANDS), join(outside, 'cospec'))
    symlinkSync(join(outside, 'cospec'), join(p.dir, COMMANDS))
    setDelivery(p, 'skills')

    const result = await run(p, ['update'])

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('Failed:')
    expect(result.stdout).toContain(`${COMMANDS}/propose.md  refused:`)
    expect(result.stdout).toContain('Migrated 1 skill file(s)')
    expect(result.stdout).not.toContain('Cleanup skipped')
    expect(existsSync(join(p.dir, '.codex/skills/cospec-propose'))).toBe(false)
    expect(readdirSync(join(outside, 'cospec')).length).toBe(12)
  }, 120_000)
})

describe.skipIf(!CAN_LOCK)(
  'a permission or path-type error in init`s own writes is a failed file',
  () => {
    test('a read-only .claude/settings.json removes no leftover and the receipt says so', async () => {
      const p = project()
      expect((await openspec(['init', '--tools', 'claude'], p.dir)).exitCode).toBe(0)
      rmSync(join(p.dir, 'openspec'), { recursive: true })
      mkdirSync(join(p.dir, '.claude'), { recursive: true })
      writeFileSync(join(p.dir, '.claude/settings.json'), '{"permissions":{"allow":[]}}\n')
      chmodSync(join(p.dir, '.claude/settings.json'), 0o444)
      try {
        const doc = await expectFailedFile(
          p,
          ['init', '--harness', 'claude', '--no-gate', '--remove-opsx'],
          '.claude/settings.json',
        )
        expect((doc as unknown as { opsx: { removed: boolean } }).opsx.removed).toBe(false)
        expect(existsSync(join(p.dir, '.claude/commands/opsx/explore.md'))).toBe(true)

        const text = await run(p, ['init', '--harness', 'claude', '--no-gate', '--remove-opsx'])
        expect(text.stdout).toContain('Failed:')
        expect(text.stdout).toContain('Cleanup skipped')
      } finally {
        chmodSync(join(p.dir, '.claude/settings.json'), 0o644)
      }
    }, 120_000)

    test('a read-only mise.toml under --gate', async () => {
      const p = project()
      writeFileSync(join(p.dir, 'mise.toml'), '[tools]\n')
      chmodSync(join(p.dir, 'mise.toml'), 0o444)
      try {
        await expectFailedFile(p, ['init', '--harness', 'claude', '--gate'], 'mise.toml')
      } finally {
        chmodSync(join(p.dir, 'mise.toml'), 0o644)
      }
    }, 120_000)

    test('an openspec/ directory that cannot be written', async () => {
      const p = project()
      mkdirSync(join(p.dir, 'openspec'))
      chmodSync(join(p.dir, 'openspec'), 0o555)
      try {
        await expectFailedFile(
          p,
          ['init', '--harness', 'claude', '--no-gate', '--yes'],
          'openspec/specs',
        )
      } finally {
        chmodSync(join(p.dir, 'openspec'), 0o755)
      }
    }, 120_000)

    test('a .claude that is a regular file: the other tools still set up, as the binary does', async () => {
      const twin = project()
      writeFileSync(join(twin.dir, '.claude'), 'not a directory\n')
      const binary = await openspec(['init', '--tools', 'claude,cursor'], twin.dir)
      expect(binary.exitCode).toBe(1)
      expect(binary.stdout + binary.stderr).toContain('Claude Code')
      expect(existsSync(join(twin.dir, '.cursor'))).toBe(true)

      const p = project()
      writeFileSync(join(p.dir, '.claude'), 'not a directory\n')
      const doc = await expectFailedFile(
        p,
        ['init', '--harness', 'claude,cursor', '--no-gate', '--yes'],
        '.claude/settings.json',
      )
      expect(doc.failed.length).toBeGreaterThan(0)
      expect(existsSync(join(p.dir, '.cursor'))).toBe(true)
    }, 120_000)
  },
)

async function copilotLeftovers(): Promise<ReturnType<typeof project>> {
  const p = project()
  const made = await openspec(['init', '--tools', 'github-copilot', '--no-copilot-cloud'], p.dir)
  expect(made.exitCode).toBe(0)
  rmSync(join(p.dir, 'openspec'), { recursive: true })
  symlinkSync(scratch(), join(p.dir, '.github/agents'))
  return p
}

describe('a refused Copilot cloud file under init is a failed GitHub Copilot setup', () => {
  test('the binary fails the tool on the same input', async () => {
    const twin = await copilotLeftovers()
    const binary = await openspec(
      ['init', '--tools', 'github-copilot', '--copilot-cloud'],
      twin.dir,
    )
    expect(binary.exitCode).toBe(1)
    expect(binary.stdout + binary.stderr).toContain('OpenSpec setup failed for: GitHub Copilot')
  }, 120_000)

  test('cospec removes no leftover and says the cleanup was skipped', async () => {
    const p = await copilotLeftovers()
    const opsxFiles = (): string[] =>
      readdirSync(join(p.dir, '.github/prompts')).filter((name) => name.startsWith('opsx-'))
    const opsx = opsxFiles()
    expect(opsx.length).toBeGreaterThan(0)

    const result = await run(p, [
      'init',
      '--harness',
      'github-copilot',
      '--copilot-cloud',
      '--no-gate',
      '--remove-opsx',
    ])

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('Failed:')
    expect(result.stdout).toContain('Cleanup skipped')
    expect(result.stdout).not.toMatch(/Removed \d+ leftover/)
    expect(opsxFiles()).toEqual(opsx)
  }, 120_000)

  test('update keeps the same refusal a warning, as the binary does', async () => {
    const p = project()
    const made = await run(p, [
      'init',
      '--harness',
      'github-copilot',
      '--copilot-cloud',
      '--no-gate',
    ])
    expect(made.exitCode).toBe(0)
    const outside = scratch()
    cpSync(join(p.dir, '.github/agents'), join(outside, 'agents'), { recursive: true })
    rmSync(join(p.dir, '.github/agents'), { recursive: true })
    symlinkSync(join(outside, 'agents'), join(p.dir, '.github/agents'))
    // Nothing is written for an unchanged file, so nothing is refused: make it need a write.
    rmSync(join(outside, 'agents/cospec.agent.md'))

    const result = await run(p, ['update'])

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toContain('Warning: failed to sync Copilot cloud agent files')
  }, 120_000)
})

describe('update --check fails on a Copilot cloud file it needs and cannot write', () => {
  const SETUP_STEPS = '.github/workflows/copilot-setup-steps.yml'

  async function cloudProject(): Promise<ReturnType<typeof project>> {
    const p = project()
    const made = await run(p, [
      'init',
      '--harness',
      'github-copilot',
      '--copilot-cloud',
      '--no-gate',
    ])
    expect(made.exitCode).toBe(0)
    rmSync(join(p.dir, SETUP_STEPS))
    return p
  }

  async function expectDrift(p: ReturnType<typeof project>): Promise<void> {
    const check = await run(p, ['update', '--check'])
    expect(check.exitCode).toBe(1)
    expect(check.stdout).toContain(`created  ${SETUP_STEPS}`)
    expect(check.stdout).not.toContain('no drift')

    const plan = await runJson<{ changes: { path: string; action: string }[] }>(p, [
      'update',
      '--dry-run',
    ])
    expect(plan.doc.changes).toContainEqual(
      expect.objectContaining({ path: SETUP_STEPS, action: 'add' }),
    )

    // The real run keeps the binary's one warning and its exit code.
    const real = await run(p, ['update'])
    expect(real.exitCode).toBe(0)
    expect(real.stderr).toContain('Warning: failed to sync Copilot cloud agent files')
  }

  test.skipIf(!CAN_LOCK)(
    '.github/workflows that cannot be written',
    async () => {
      const p = await cloudProject()
      chmodSync(join(p.dir, '.github/workflows'), 0o555)
      try {
        await expectDrift(p)
      } finally {
        chmodSync(join(p.dir, '.github/workflows'), 0o755)
      }
    },
    120_000,
  )

  test('.github/workflows linked out of the project', async () => {
    const p = await cloudProject()
    const outside = scratch()
    rmSync(join(p.dir, '.github/workflows'), { recursive: true })
    symlinkSync(outside, join(p.dir, '.github/workflows'))

    await expectDrift(p)
    expect(readdirSync(outside)).toEqual([])
  }, 120_000)
})

describe.skipIf(!CAN_LOCK)('a locked codex keeps its .codex/skills copy in place', () => {
  test('a rules file that cannot be written holds the migration back and says so', async () => {
    const p = project()
    expect((await run(p, ['init', '--harness', 'codex', '--no-gate', '--yes'])).exitCode).toBe(0)
    mkdirSync(join(p.dir, '.codex/skills'), { recursive: true })
    cpSync(
      join(p.dir, '.agents/skills/cospec-propose'),
      join(p.dir, '.codex/skills/cospec-propose'),
      { recursive: true },
    )
    rmSync(join(p.dir, '.codex/rules'), { recursive: true })
    lock(p.dir, '.codex/rules')
    try {
      const result = await run(p, ['update'])

      expect(result.exitCode).toBe(1)
      expect(result.stdout).toContain('.codex/rules/cospec.rules')
      expect(existsSync(join(p.dir, '.codex/skills/cospec-propose/SKILL.md'))).toBe(true)
      expect(result.stdout).not.toContain('Migrated')
      expect(result.stdout).toContain('Cleanup skipped')
    } finally {
      unlock(p.dir, '.codex/rules')
    }
  }, 120_000)
})

describe.skipIf(!CAN_LOCK)('a plan foresees the write a permission refuses', () => {
  // The first run fails cursor and writes claude and gemini; delivery `skills` then makes their
  // command files orphans. Cursor still cannot be written, so a real update removes none.
  const HARNESSES = ['init', '--harness', 'claude,gemini,cursor', '--no-gate']

  async function whileCursorFails(
    body: (p: ReturnType<typeof project>) => Promise<void>,
  ): Promise<void> {
    const p = project()
    lock(p.dir, '.cursor')
    try {
      expect((await runJson<FailedDoc>(p, HARNESSES)).exitCode).toBe(1)
      setDelivery(p, 'skills')
      await body(p)
    } finally {
      unlock(p.dir, '.cursor')
    }
  }

  interface PlanDoc {
    changes: { path: string; action: string }[]
    failures: { path: string; error: string }[]
    notes: { code: string }[]
  }

  test('--dry-run lists the failure and no removal, exits 1 as the run does', async () => {
    await whileCursorFails(async (p) => {
      const real = await runJson<FailedDoc & { files: { outcome: string }[] }>(p, ['update'])
      expect(real.exitCode).toBe(1)
      expect(real.doc.files.some((f) => f.outcome === 'removed')).toBe(false)
      // The real run's failure set is the plan's.
      const failedPaths = real.doc.failed.map((f) => f.path).toSorted()
      expect(failedPaths.length).toBeGreaterThan(0)

      const plan = await runJson<PlanDoc>(p, ['update', '--dry-run'])

      expect(plan.exitCode).toBe(1)
      expect(plan.doc.failures.map((f) => f.path).toSorted()).toEqual(failedPaths)
      expect(plan.doc.changes.filter((c) => c.action === 'delete')).toEqual([])
      expect(plan.doc.notes.map((n) => n.code)).toContain('cospec_cleanup_skipped')
      expect(commandFiles(p.dir).length).toBe(12)
    })
  }, 120_000)

  test('--dry-run in text says the cleanup would be skipped; --check fails', async () => {
    await whileCursorFails(async (p) => {
      const text = await run(p, ['update', '--dry-run'])
      expect(text.exitCode).toBe(1)
      expect(text.stdout).toContain('Failures:')
      expect(text.stdout).toContain('Cleanup skipped')

      const check = await run(p, ['update', '--check'])
      expect(check.exitCode).toBe(1)
      expect(check.stdout).toContain('Failed:')
    })
  }, 120_000)

  test('a plan of an unlocked project is unchanged: removals listed, exit 0', async () => {
    const p = await claudeWithOrphans()
    const plan = await runJson<PlanDoc>(p, ['update', '--dry-run'])
    expect(plan.exitCode).toBe(0)
    expect(plan.doc.failures).toEqual([])
    expect(plan.doc.changes.filter((c) => c.action === 'delete').length).toBe(12)
    expect(plan.doc.notes.map((n) => n.code)).not.toContain('cospec_cleanup_skipped')
  }, 120_000)
})
