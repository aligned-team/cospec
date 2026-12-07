// Every class of file a run writes or removes, under every outcome a plan can foresee
// (harness-write-safety, round 4; design "Every class, operation, mode and outcome"). `main` is the
// floor: wherever its `update --check` exits 1 and names a change, this tree's does too, also when
// the write or the removal is refused for leaving the project or fails the writability probe,
// and `--dry-run` lists that change beside the failure. An up-to-date file is never probed, a
// manifest that already cannot be written is known before any removal, and a removal that could
// not be made never blocks any other cleanup.

import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { releasedOpsx } from '../fixtures/released-leftovers.ts'
import { cleanupAll } from '../fixtures/support.ts'
import {
  CAN_LOCK,
  OPSX_LEFTOVER_PATHS,
  opsxLeftovers,
  outputOf,
  project,
  run,
  runJson,
  scratch,
  setDelivery,
  staleManifest,
  write,
} from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

type Project = ReturnType<typeof project>

interface PlanDoc {
  changes: { path: string; action: string }[]
  failures: { path: string; error: string }[]
  notes: { code: string }[]
}

const SETUP_STEPS = '.github/workflows/copilot-setup-steps.yml'
const MANIFEST = 'openspec/.cospec-manifest.json'

/** Move the directory at `rel` out of the project and leave a link to it in its place. */
function linkOut(dir: string, rel: string): string {
  const moved = join(scratch(), 'moved')
  renameSync(join(dir, rel), moved)
  symlinkSync(moved, join(dir, rel))
  return moved
}

async function init(p: Project, harnesses: string, ...extra: string[]): Promise<void> {
  const made = await run(p, ['init', '--harness', harnesses, '--no-gate', '--yes', ...extra])
  expect(made.exitCode).toBe(0)
}

/** `update --check`'s drift line for one file: the outcome, padded to the widest, then the path. */
const driftLine = (outcome: string, path: string): RegExp =>
  new RegExp(`^  ${outcome} +${path.replaceAll('.', '\\.')}$`, 'm')

/**
 * `update --check` exits 1 and names `line`, and `--dry-run --json` lists `change` beside a
 * failure for `failure`: the plan reports what the run would do and what it cannot. The dry run
 * exits 1 as the run does, except for a Copilot cloud file, which the run only warns about.
 */
async function expectPlanned(
  p: Project,
  line: string | RegExp,
  change: { path: string; action: string },
  failure: string,
  planExit = 1,
): Promise<void> {
  const check = await run(p, ['update', '--check'])
  expect(check.exitCode).toBe(1)
  if (typeof line === 'string') expect(check.stdout).toContain(line)
  else expect(check.stdout).toMatch(line)
  expect(check.stdout).not.toContain('no drift')

  const plan = await runJson<PlanDoc>(p, ['update', '--dry-run'])
  expect(plan.exitCode).toBe(planExit)
  expect(plan.doc.changes).toContainEqual(expect.objectContaining(change))
  expect(plan.doc.failures.map((f) => f.path)).toContain(failure)
}

describe('update --check counts a removal an opted-out Copilot cloud file cannot have as drift', () => {
  /** A project whose cloud files were opted out after they were written; the agent is gone. */
  async function optedOut(): Promise<Project> {
    const p = project()
    await init(p, 'github-copilot', '--copilot-cloud')
    const config = join(p.dir, 'openspec/config.yaml')
    writeFileSync(
      config,
      readFileSync(config, 'utf8').replace('cloudAgent: true', 'cloudAgent: false'),
    )
    rmSync(join(p.dir, '.github/agents/cospec.agent.md'))
    return p
  }

  async function expectRemovalDrift(p: Project): Promise<void> {
    await expectPlanned(
      p,
      driftLine('removed', SETUP_STEPS),
      { path: SETUP_STEPS, action: 'delete' },
      SETUP_STEPS,
      0,
    )
    // The real run keeps the binary's one warning and its exit code, and the file stays.
    const real = await run(p, ['update'])
    expect(real.exitCode).toBe(0)
    expect(real.stderr).toContain('Warning: failed to sync Copilot cloud agent files')
  }

  test.skipIf(!CAN_LOCK)(
    '.github/workflows that cannot be written',
    async () => {
      const p = await optedOut()
      chmodSync(join(p.dir, '.github/workflows'), 0o555)
      try {
        await expectRemovalDrift(p)
        expect(existsSync(join(p.dir, SETUP_STEPS))).toBe(true)
      } finally {
        chmodSync(join(p.dir, '.github/workflows'), 0o755)
      }
    },
    120_000,
  )

  test('.github/workflows linked out of the project', async () => {
    const p = await optedOut()
    const outside = linkOut(p.dir, '.github/workflows')
    await expectRemovalDrift(p)
    expect(readdirSync(outside)).toEqual(['copilot-setup-steps.yml'])
  }, 120_000)

  test('doctor warns about the refused cloud file, as update does, and keeps exit 0', async () => {
    const p = await optedOut()
    linkOut(p.dir, '.github/workflows')
    const doctor = await run(p, ['doctor', '--json'])
    const findings = (
      JSON.parse(doctor.stdout) as {
        findings: { level: string; check: string; message: string; remedy?: string }[]
      }
    ).findings.filter((f) => f.check === 'refused-path')
    expect(doctor.exitCode).toBe(0)
    expect(findings).toEqual([
      {
        level: 'WARNING',
        check: 'refused-path',
        message: `refused: ${SETUP_STEPS} resolves outside the project; cospec will not write or remove it`,
        remedy: expect.stringMatching(/link/),
      },
    ])
  }, 120_000)
})

describe('a plan names what every class of file would do, beside the failure that stops it', () => {
  test('a generated skill whose folder is linked out of the project', async () => {
    const p = project()
    await init(p, 'claude')
    const skill = '.claude/skills/cospec-propose/SKILL.md'
    rmSync(join(p.dir, '.claude/skills/cospec-propose'), { recursive: true })
    const outside = scratch()
    symlinkSync(outside, join(p.dir, '.claude/skills/cospec-propose'))

    await expectPlanned(p, driftLine('created', skill), { path: skill, action: 'add' }, skill)
    expect((await run(p, ['update'])).exitCode).toBe(1)
    expect(readdirSync(outside)).toEqual([])
  }, 120_000)

  test.skipIf(!CAN_LOCK)(
    'a generated skill, and an edited skill`s sidecar, whose folder cannot be written',
    async () => {
      const p = project()
      await init(p, 'claude')
      const missing = '.claude/skills/cospec-propose/SKILL.md'
      const edited = '.claude/skills/cospec-explore/SKILL.md'
      rmSync(join(p.dir, missing))
      writeFileSync(join(p.dir, edited), `${readFileSync(join(p.dir, edited), 'utf8')}edit\n`)
      for (const rel of [missing, edited]) chmodSync(join(p.dir, rel, '..'), 0o555)
      try {
        await expectPlanned(
          p,
          driftLine('created', missing),
          { path: missing, action: 'add' },
          missing,
        )
        await expectPlanned(
          p,
          driftLine('preserved-modified', edited),
          { path: `${edited}.cospec-new`, action: 'add' },
          edited,
        )
      } finally {
        for (const rel of [missing, edited]) chmodSync(join(p.dir, rel, '..'), 0o755)
      }
    },
    120_000,
  )

  test.skipIf(!CAN_LOCK)(
    'an orphaned command whose folder cannot be written',
    async () => {
      const p = project()
      await init(p, 'claude')
      setDelivery(p, 'skills')
      const command = '.claude/commands/cospec/propose.md'
      chmodSync(join(p.dir, '.claude/commands/cospec'), 0o555)
      try {
        await expectPlanned(
          p,
          driftLine('removed', command),
          { path: command, action: 'delete' },
          command,
        )
        expect(existsSync(join(p.dir, command))).toBe(true)
      } finally {
        chmodSync(join(p.dir, '.claude/commands/cospec'), 0o755)
      }
    },
    120_000,
  )

  test('a manifest-tracked command whose folder is linked out of the project', async () => {
    const p = project()
    await init(p, 'gemini')
    setDelivery(p, 'skills')
    const command = '.gemini/commands/cospec/propose.toml'
    const outside = linkOut(p.dir, '.gemini/commands/cospec')
    const before = readdirSync(outside).toSorted()
    expect(before).toContain('propose.toml')

    await expectPlanned(
      p,
      driftLine('removed', command),
      { path: command, action: 'delete' },
      command,
    )
    const real = await run(p, ['update'])
    expect(real.exitCode).toBe(1)
    expect(real.stdout).toContain(`refused: ${command} resolves outside the project`)
    expect(readdirSync(outside).toSorted()).toEqual(before)
  }, 120_000)

  test.skipIf(!CAN_LOCK)(
    'a legacy .codex skill the binary wrote, whose folder cannot be written',
    async () => {
      const p = project()
      await init(p, 'codex')
      const legacy = '.codex/skills/openspec-propose/SKILL.md'
      write(p.dir, legacy, releasedOpsx('.agents/skills/openspec-propose/SKILL.md'))
      chmodSync(join(p.dir, legacy, '..'), 0o555)
      try {
        await expectPlanned(
          p,
          'Would migrate 1 skill: .codex → .agents',
          { path: legacy, action: 'delete' },
          legacy,
        )
        expect((await run(p, ['update'])).exitCode).toBe(1)
        expect(existsSync(join(p.dir, legacy))).toBe(true)
      } finally {
        chmodSync(join(p.dir, legacy, '..'), 0o755)
      }
    },
    120_000,
  )

  test('cospec`s own .codex/skills copy, linked out of the project', async () => {
    const p = project()
    await init(p, 'codex')
    const outside = scratch()
    cpSync(join(p.dir, '.agents/skills/cospec-propose'), join(outside, 'cospec-propose'), {
      recursive: true,
    })
    mkdirSync(join(p.dir, '.codex'), { recursive: true })
    symlinkSync(outside, join(p.dir, '.codex/skills'))
    const legacy = '.codex/skills/cospec-propose/SKILL.md'

    await expectPlanned(
      p,
      'Would migrate 1 skill file(s): .codex/skills -> .agents/skills',
      { path: legacy, action: 'delete' },
      legacy,
    )
    const real = await run(p, ['update'])
    expect(real.exitCode).toBe(1)
    expect(real.stdout).toContain(`refused: ${legacy} resolves outside the project`)
    expect(real.stdout).not.toContain('Migrated')
    expect(existsSync(join(outside, 'cospec-propose/SKILL.md'))).toBe(true)
  }, 120_000)

  test.skipIf(!CAN_LOCK)(
    'cospec`s own .codex/skills copy, whose folder cannot be written',
    async () => {
      const p = project()
      await init(p, 'codex')
      const legacy = '.codex/skills/cospec-propose/SKILL.md'
      cpSync(
        join(p.dir, '.agents/skills/cospec-propose'),
        join(p.dir, '.codex/skills/cospec-propose'),
        {
          recursive: true,
        },
      )
      chmodSync(join(p.dir, legacy, '..'), 0o555)
      try {
        await expectPlanned(
          p,
          'Would migrate 1 skill file(s): .codex/skills -> .agents/skills',
          { path: legacy, action: 'delete' },
          legacy,
        )
        expect((await run(p, ['update'])).exitCode).toBe(1)
        expect(existsSync(join(p.dir, legacy))).toBe(true)
      } finally {
        chmodSync(join(p.dir, legacy, '..'), 0o755)
      }
    },
    120_000,
  )
})

describe.skipIf(!CAN_LOCK)('an up-to-date file is never probed for writability', () => {
  test('a read-only folder whose file is current costs nothing while another file drifts', async () => {
    const p = project()
    await init(p, 'claude')
    const current = '.claude/skills/cospec-propose'
    const missing = '.claude/skills/cospec-explore/SKILL.md'
    rmSync(join(p.dir, missing))
    chmodSync(join(p.dir, current), 0o555)
    try {
      const check = await run(p, ['update', '--check'])
      expect(check.exitCode).toBe(1)
      expect(check.stdout).toMatch(driftLine('created', missing))
      expect(check.stdout).not.toContain('Failed:')
      const plan = await runJson<PlanDoc>(p, ['update', '--dry-run'])
      expect(plan.exitCode).toBe(0)
      expect(plan.doc.failures).toEqual([])
      const real = await run(p, ['update'])
      expect(real.exitCode).toBe(0)
      expect(existsSync(join(p.dir, missing))).toBe(true)
    } finally {
      chmodSync(join(p.dir, current), 0o755)
    }
  }, 120_000)
})

describe('a manifest that already cannot be written is known before any removal', () => {
  /** A claude project whose commands delivery `skills` turns into orphans, with a legacy codex skill. */
  async function withOrphansAndLegacy(): Promise<Project> {
    const p = project()
    await init(p, 'claude,codex')
    setDelivery(p, 'skills')
    write(
      p.dir,
      '.codex/skills/openspec-propose/SKILL.md',
      releasedOpsx('.agents/skills/openspec-propose/SKILL.md'),
    )
    return p
  }
  const commands = (dir: string): number =>
    existsSync(join(dir, '.claude/commands/cospec'))
      ? readdirSync(join(dir, '.claude/commands/cospec')).length
      : 0
  const staged = (dir: string): string[] =>
    readdirSync(join(dir, 'openspec')).filter((name) => name.includes('.tmp-'))

  async function expectKnownFirst(p: Project): Promise<void> {
    const plan = await runJson<PlanDoc>(p, ['update', '--dry-run'])
    expect(plan.exitCode).toBe(1)
    expect(plan.doc.failures.map((f) => f.path)).toContain(MANIFEST)
    expect(plan.doc.changes.filter((c) => c.action === 'delete')).toEqual([])
    expect(plan.doc.notes.map((n) => n.code)).toContain('cospec_cleanup_skipped')
    expect((await run(p, ['update', '--check'])).exitCode).toBe(1)

    const real = await run(p, ['update'])
    expect(real.exitCode).toBe(1)
    expect(real.stdout).toContain(MANIFEST)
    expect(real.stdout).toContain('Cleanup skipped')
    expect(commands(p.dir)).toBe(12)
    expect(existsSync(join(p.dir, '.codex/skills/openspec-propose/SKILL.md'))).toBe(true)
    expect(staged(p.dir)).toEqual([])
  }

  test('a directory where the manifest belongs', async () => {
    const p = await withOrphansAndLegacy()
    rmSync(join(p.dir, MANIFEST))
    mkdirSync(join(p.dir, MANIFEST))
    await expectKnownFirst(p)
  }, 120_000)

  test.skipIf(process.platform !== 'darwin')(
    'an immutable manifest the run has to rewrite',
    async () => {
      const p = await withOrphansAndLegacy()
      staleManifest(p.dir)
      expect(spawnSync('chflags', ['uchg', join(p.dir, MANIFEST)]).status).toBe(0)
      try {
        await expectKnownFirst(p)
      } finally {
        spawnSync('chflags', ['nouchg', join(p.dir, MANIFEST)])
      }
    },
    120_000,
  )

  // What no probe sees: an ACL that denies replacing the file. The prune that came first stays
  // (as `main` pruned before it failed), and the failed manifest holds back every legacy move
  // and the `.codex/skills` migration that follow, as any failed write no tool owns does.
  test.skipIf(process.platform !== 'darwin')(
    'a manifest an ACL keeps from being replaced',
    async () => {
      const p = await withOrphansAndLegacy()
      cpSync(
        join(p.dir, '.agents/skills/cospec-propose'),
        join(p.dir, '.codex/skills/cospec-propose'),
        { recursive: true },
      )
      staleManifest(p.dir)
      const acl = spawnSync('chmod', ['+a', 'everyone deny delete', join(p.dir, MANIFEST)])
      expect(acl.status).toBe(0)
      try {
        const real = await run(p, ['update'])
        expect(real.exitCode).toBe(1)
        expect(real.stdout).toContain(`${MANIFEST}  EACCES`)
        // The removals before the manifest were made; the line says only the later ones were not.
        expect(real.stdout).toContain('Cleanup stopped')
        expect(real.stdout).not.toContain('Cleanup skipped')
        expect(commands(p.dir)).toBe(0)
        expect(real.stdout).not.toContain('Migrated')
        expect(existsSync(join(p.dir, '.codex/skills/openspec-propose/SKILL.md'))).toBe(true)
        expect(existsSync(join(p.dir, '.codex/skills/cospec-propose/SKILL.md'))).toBe(true)
        expect(staged(p.dir)).toEqual([])
      } finally {
        spawnSync('chmod', ['-N', join(p.dir, MANIFEST)])
      }
    },
    120_000,
  )
})

describe('a refused Copilot cloud removal guard under init blocks nothing', () => {
  test('--no-copilot-cloud with a directory where the workflow belongs still removes the leftovers', async () => {
    const p = project()
    opsxLeftovers(p.dir)
    mkdirSync(join(p.dir, SETUP_STEPS), { recursive: true })

    const result = await run(p, [
      'init',
      '--harness',
      'github-copilot,claude',
      '--no-gate',
      '--no-copilot-cloud',
      '--remove-opsx',
    ])

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain(SETUP_STEPS)
    expect(outputOf(result)).not.toContain('Cleanup skipped')
    expect(outputOf(result)).not.toContain('a file failed to write')
    expect(result.stdout).toMatch(/Removed \d+ leftover openspec \(opsx\) file\(s\)\./)
    for (const rel of OPSX_LEFTOVER_PATHS.filter((r) => r !== 'CLAUDE.md')) {
      expect(existsSync(join(p.dir, rel))).toBe(false)
    }
    expect(readFileSync(join(p.dir, 'CLAUDE.md'), 'utf8')).not.toContain('OPENSPEC:START')
  }, 120_000)
})
