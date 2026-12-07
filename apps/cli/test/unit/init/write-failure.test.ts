// A write failure is isolated to its file (design decision 10): a permission or path-type
// error on one generated file is recorded as `{ path, error }` and every other file of every
// selected harness is still written. `chmod` really denies here (the suite never runs as root),
// and every locked directory is made writable again before the temp repo is removed.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { run as doctorRun, UnreadableFiles } from '../../../src/commands/doctor.ts'
import { leftoverScanFiles, run as initRun } from '../../../src/commands/init.ts'
import {
  detectHarnesses,
  generate,
  installedWorkflowIds,
  run as updateRun,
} from '../../../src/commands/update.ts'
import { readManifest, writeManifest } from '../../../src/core/managed-files.ts'
import { ReadFailures } from '../../../src/core/managed-read.ts'
import { adapterFor } from '../../../src/harness/adapters.ts'
import {
  classifyCloudFile,
  COPILOT_CLOUD_FILES,
  persistCopilotCloudOptIn,
  readCopilotCloudOptIn,
} from '../../../src/harness/copilot-cloud.ts'
import { hasHomeSkillEvidence } from '../../../src/harness/home-root.ts'
import { findLegacyConfigBlocks } from '../../../src/harness/legacy-config-blocks.ts'
import { migrateLegacySkills } from '../../../src/harness/legacy-skills.ts'
import { scanReads } from '../../../src/harness/scan-walk.ts'
import { resolveSharedSkillWriters } from '../../../src/harness/shared-root.ts'
import { errnoShape } from '../../fixtures/errno.ts'
import { captureAsync, cleanup, ctx, makeRepo } from './helpers.ts'

const CODEX_RULES = '.codex/rules/cospec.rules'

/** The paths a fresh `generate()` for `harness` writes, from a dry run in an empty repo. */
function pathsOf(harness: 'cursor' | 'codex', under: string): string[] {
  const scratch = makeRepo()
  try {
    return generate(scratch, { harnesses: [harness], dryRun: true })
      .results.map((r) => r.path)
      .filter((p) => p.startsWith(under))
      .toSorted()
  } finally {
    cleanup(scratch)
  }
}

describe('generate() isolates a per-file write failure', () => {
  let dir: string
  let locked: string[]
  const lock = (relpath: string, mode = 0): void => {
    chmodSync(join(dir, relpath), mode)
    locked.push(relpath)
  }
  beforeEach(() => {
    dir = makeRepo()
    locked = []
  })
  afterEach(() => {
    for (const relpath of locked) chmodSync(join(dir, relpath), 0o755)
    cleanup(dir)
  })

  test('a locked harness dir fails once per file while every other harness is written', () => {
    mkdirSync(join(dir, '.cursor'))
    lock('.cursor')
    const result = generate(dir, { harnesses: ['claude', 'cursor'] })

    const expected = pathsOf('cursor', '.cursor/')
    expect(expected.length).toBeGreaterThan(0)
    expect(result.failed.map((f) => f.path).toSorted()).toEqual(expected)
    for (const f of result.failed) {
      const shape = errnoShape(f.error)
      expect(shape.code).toBe('EACCES')
      expect(shape.path?.startsWith(join(dir, '.cursor'))).toBe(true)
    }
    // A file that failed is not also reported as a result.
    expect(result.results.filter((r) => r.path.startsWith('.cursor/'))).toEqual([])
    expect(existsSync(join(dir, '.claude/skills/cospec-propose/SKILL.md'))).toBe(true)
    expect(existsSync(join(dir, '.claude/commands/cospec/propose.md'))).toBe(true)
    expect(existsSync(join(dir, 'openspec/schemas/feat/schema.yaml'))).toBe(true)
  })

  test('a retry after the dir is writable again writes every failed file', () => {
    mkdirSync(join(dir, '.cursor'))
    lock('.cursor')
    expect(generate(dir, { harnesses: ['claude', 'cursor'] }).failed.length).toBeGreaterThan(0)
    chmodSync(join(dir, '.cursor'), 0o755)

    const retry = generate(dir, { harnesses: ['claude', 'cursor'] })
    expect(retry.failed).toEqual([])
    for (const path of pathsOf('cursor', '.cursor/')) expect(existsSync(join(dir, path))).toBe(true)
  })

  test('a file whose parent is a regular file fails with ENOTDIR', () => {
    writeFileSync(join(dir, '.cursor'), 'not a directory\n')
    const result = generate(dir, { harnesses: ['claude', 'cursor'] })
    expect(result.failed.map((f) => f.path).toSorted()).toEqual(pathsOf('cursor', '.cursor/'))
    for (const f of result.failed) expect(errnoShape(f.error).code).toBe('ENOTDIR')
    expect(existsSync(join(dir, '.claude/skills/cospec-propose/SKILL.md'))).toBe(true)
  })

  test('a managed path that is a directory fails with EISDIR', () => {
    mkdirSync(join(dir, '.claude/skills/cospec-propose/SKILL.md'), { recursive: true })
    const result = generate(dir, { harnesses: ['claude'] })
    expect(result.failed.map((f) => f.path)).toEqual(['.claude/skills/cospec-propose/SKILL.md'])
    expect(errnoShape(result.failed[0]!.error).code).toBe('EISDIR')
    expect(existsSync(join(dir, '.claude/skills/cospec-apply-change/SKILL.md'))).toBe(true)
  })

  test('a tracked file that failed is left out of the manifest so the next run retries', () => {
    mkdirSync(join(dir, '.codex'))
    lock('.codex')
    const result = generate(dir, { harnesses: ['claude', 'codex'] })
    expect(result.failed.map((f) => f.path)).toEqual([CODEX_RULES])
    expect(result.manifest.files[CODEX_RULES]).toBeUndefined()
    expect(readManifest(dir)?.files[CODEX_RULES]).toBeUndefined()
    chmodSync(join(dir, '.codex'), 0o755)

    const retry = generate(dir, { harnesses: ['claude', 'codex'] })
    expect(retry.failed).toEqual([])
    expect(existsSync(join(dir, CODEX_RULES))).toBe(true)
    expect(readManifest(dir)?.files[CODEX_RULES]).toBeDefined()
  })

  test('a removal that failed keeps its manifest entry so the next run removes it', () => {
    generate(dir, { harnesses: ['claude', 'codex'] })
    const tracked = readManifest(dir)?.files[CODEX_RULES]
    expect(tracked).toBeDefined()
    lock('.codex/rules', 0o555)

    const failed = generate(dir, { harnesses: ['claude'] })
    expect(failed.failed.map((f) => f.path)).toEqual([CODEX_RULES])
    expect(existsSync(join(dir, CODEX_RULES))).toBe(true)
    expect(readManifest(dir)?.files[CODEX_RULES]).toBe(tracked)
    chmodSync(join(dir, '.codex/rules'), 0o755)

    const retry = generate(dir, { harnesses: ['claude'] })
    expect(retry.failed).toEqual([])
    expect(existsSync(join(dir, CODEX_RULES))).toBe(false)
  })

  test('a dry run with probeWrites foresees the failures a run meets, and without it none', () => {
    mkdirSync(join(dir, '.cursor'))
    lock('.cursor')
    const planned = generate(dir, { harnesses: ['claude', 'cursor'], dryRun: true })
    expect(planned.failed).toEqual([])

    const probed = generate(dir, {
      harnesses: ['claude', 'cursor'],
      dryRun: true,
      probeWrites: true,
    })
    const real = generate(dir, { harnesses: ['claude', 'cursor'] })
    expect(probed.failed.map((f) => f.path).toSorted()).toEqual(
      real.failed.map((f) => f.path).toSorted(),
    )
    for (const f of probed.failed) expect(errnoShape(f.error).code).toBe('EACCES')
    expect(probed.cleanupBlocked).toBe(true)
  })

  test('a probed dry run over a directory it cannot search names no change: the files are unmeasured', () => {
    mkdirSync(join(dir, '.cursor'))
    lock('.cursor')
    const probed = generate(dir, {
      harnesses: ['claude', 'cursor'],
      dryRun: true,
      probeWrites: true,
    })
    const expected = pathsOf('cursor', '.cursor/')
    expect(probed.failed.map((f) => f.path).toSorted()).toEqual(expected)
    // Each file is neither missing nor current behind the directory, so nothing is planned for it
    // (design D13): never `created`, and the plan can say it measured nothing there.
    expect(probed.results.filter((r) => r.path.startsWith('.cursor/'))).toEqual([])
    expect([...probed.unmeasured].filter((p) => p.startsWith('.cursor/')).toSorted()).toEqual(
      expected,
    )
    // A real run lists the same files.
    expect(
      generate(dir, { harnesses: ['claude', 'cursor'] })
        .failed.map((f) => f.path)
        .toSorted(),
    ).toEqual(expected)
  })

  test('a probed dry run still says what each failed write would do, beside its failure', () => {
    mkdirSync(join(dir, '.cursor'))
    // Searchable, not writable: nothing is hidden, so the missing files are known to be missing.
    lock('.cursor', 0o555)
    const probed = generate(dir, {
      harnesses: ['claude', 'cursor'],
      dryRun: true,
      probeWrites: true,
    })
    const expected = pathsOf('cursor', '.cursor/')
    expect(probed.failed.map((f) => f.path).toSorted()).toEqual(expected)
    expect(
      probed.results
        .filter((r) => r.path.startsWith('.cursor/'))
        .map((r) => [r.path, r.outcome])
        .toSorted(),
    ).toEqual(expected.map((path) => [path, 'created']))
  })

  test('an up-to-date manifest is neither rewritten nor probed', () => {
    expect(generate(dir, { harnesses: ['claude'] }).failed).toEqual([])
    lock('openspec', 0o555)
    const real = generate(dir, { harnesses: ['claude'] })
    expect(real.failed).toEqual([])
    expect(real.cleanupBlocked).toBe(false)
    const plan = generate(dir, { harnesses: ['claude'], dryRun: true, probeWrites: true })
    expect(plan.failed).toEqual([])
  })

  test('a manifest that is a directory is known before any removal, and leaves no staged copy', () => {
    generate(dir, { harnesses: ['claude'] })
    rmSync(join(dir, 'openspec/.cospec-manifest.json'))
    mkdirSync(join(dir, 'openspec/.cospec-manifest.json'))
    // Delivery `skills` makes the command files orphans this run would otherwise prune.
    const result = generate(dir, { harnesses: ['claude'], delivery: 'skills' })
    expect(result.failed.map((f) => f.path)).toEqual(['openspec/.cospec-manifest.json'])
    expect(errnoShape(result.failed[0]!.error).code).toBe('EISDIR')
    expect(result.cleanupBlocked).toBe(true)
    expect(result.setupBlocked).toBe(true)
    expect(existsSync(join(dir, '.claude/commands/cospec/propose.md'))).toBe(true)
    expect(readdirSync(join(dir, 'openspec')).filter((n) => n.includes('.tmp-'))).toEqual([])
  })

  test('a manifest whose rename fails leaves no staged copy beside it', () => {
    mkdirSync(join(dir, 'openspec/.cospec-manifest.json'), { recursive: true })
    expect(() => writeManifest(dir, { cospecVersion: 'x', files: {} })).toThrow(/EISDIR/)
    expect(readdirSync(join(dir, 'openspec'))).toEqual(['.cospec-manifest.json'])
  })

  test('a probed dry run sees a regular file where a directory belongs', () => {
    writeFileSync(join(dir, '.cursor'), 'not a directory\n')
    const probed = generate(dir, { harnesses: ['cursor'], dryRun: true, probeWrites: true })
    expect(probed.failed.map((f) => f.path).toSorted()).toEqual(pathsOf('cursor', '.cursor/'))
    for (const f of probed.failed) expect(errnoShape(f.error).code).toBe('ENOTDIR')
  })

  test('setupFailures block cleanup, and a failure of no tool keeps every tool`s legacy copies', () => {
    const clean = generate(dir, { harnesses: ['claude'] })
    expect(clean.cleanupBlocked).toBe(false)
    expect(clean.setupBlocked).toBe(false)

    const owned = generate(dir, {
      harnesses: ['claude'],
      setupFailures: [{ path: '.claude/settings.json', harness: 'claude' }],
    })
    expect(owned.cleanupBlocked).toBe(true)
    expect([...owned.failedTools]).toEqual(['claude'])
    expect(owned.setupBlocked).toBe(false)

    const unowned = generate(dir, {
      harnesses: ['claude'],
      setupFailures: [{ path: 'hk.pkl' }],
    })
    expect(unowned.cleanupBlocked).toBe(true)
    expect(unowned.setupBlocked).toBe(true)
  })

  test('a link loop at a generated path is refused as a loop, not as leaving the project', () => {
    // A symlink that points at itself: every access to it is ELOOP.
    symlinkSync('.cursor', join(dir, '.cursor'))
    const result = generate(dir, { harnesses: ['claude', 'cursor'] })
    expect(result.failed.map((f) => f.path).toSorted()).toEqual(pathsOf('cursor', '.cursor/'))
    for (const f of result.failed) {
      expect(f.error).toBe(`refused: ${f.path} is, or runs through, a link loop`)
    }
    expect(existsSync(join(dir, '.claude/skills/cospec-propose/SKILL.md'))).toBe(true)
  })

  test('an errno outside the isolated set still propagates', () => {
    // A link whose target has an over-long name: every access through it is ENAMETOOLONG.
    symlinkSync('x'.repeat(300), join(dir, '.cursor'))
    expect(() => generate(dir, { harnesses: ['claude', 'cursor'] })).toThrow(/ENAMETOOLONG/)
  })
})

// A read that decides what a run writes is a failed write for cleanup; a read that only decides a
// removal is listed and blocks nothing (unreadable-managed-files design D4).
describe('generate() counts a read failure by the role it plays', () => {
  let dir: string
  beforeEach(() => {
    dir = makeRepo()
  })
  afterEach(() => {
    cleanup(dir)
  })

  const orphanCommand = '.claude/commands/cospec/zz-orphan.md'
  /** A project with an orphan cospec command a run would remove. */
  const withOrphan = (): void => {
    generate(dir, { harnesses: ['claude'] })
    writeFileSync(
      join(dir, orphanCommand),
      readFileSync(join(dir, '.claude/commands/cospec/explore.md'), 'utf8'),
    )
  }

  test('a read that decides what is written blocks every removal and belongs to no tool', () => {
    withOrphan()
    const reads = new ReadFailures()
    reads.add('.claude/skills/cospec-explore/SKILL.md', 'EACCES: permission denied, open', true)
    const result = generate(dir, { harnesses: ['claude'], readFailures: reads })
    expect(result.failed.map((f) => f.path)).toEqual(['.claude/skills/cospec-explore/SKILL.md'])
    expect(result.cleanupBlocked).toBe(true)
    expect(result.setupBlocked).toBe(true)
    expect(result.failedTools.size).toBe(0)
    expect(existsSync(join(dir, orphanCommand))).toBe(true)
  })

  test('a read that only decides a removal is listed and blocks nothing', () => {
    withOrphan()
    const reads = new ReadFailures()
    reads.add('.codex/skills/cospec-explore/SKILL.md', 'EACCES: permission denied, open', false)
    const result = generate(dir, { harnesses: ['claude'], readFailures: reads })
    expect(result.failed.map((f) => f.path)).toEqual(['.codex/skills/cospec-explore/SKILL.md'])
    expect(result.cleanupBlocked).toBe(false)
    expect(result.setupBlocked).toBe(false)
    expect(existsSync(join(dir, orphanCommand))).toBe(false)
  })

  test('a path read in both roles is listed once and counts in the stricter one', () => {
    withOrphan()
    const reads = new ReadFailures()
    reads.add('x/SKILL.md', 'EACCES: permission denied, open', false)
    reads.add('x/SKILL.md', 'EACCES: permission denied, open', true)
    const result = generate(dir, { harnesses: ['claude'], readFailures: reads })
    expect(result.failed.filter((f) => f.path === 'x/SKILL.md')).toHaveLength(1)
    expect(result.cleanupBlocked).toBe(true)
  })
})

// Only EACCES, EPERM, EISDIR and an absence are expected of a read. What a read does with any
// other errno is decided by what it replaced (unreadable-managed-files design D11): where an
// `existsSync` gated the read, which answered `false` to every failure, the file is not there, as
// before; where nothing gated it, the error still ends the run with its own message.
describe('an errno outside the expected set, by what the read replaced', () => {
  let dir: string
  beforeEach(() => {
    dir = makeRepo()
  })
  afterEach(() => {
    cleanup(dir)
  })

  /** A link whose target has an over-long name: every access through it is `ENAMETOOLONG`. */
  const tooLong = (rel: string): void => {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    symlinkSync('x'.repeat(300), join(dir, rel))
  }
  const seed = (harness: string): void => {
    generate(dir, { harnesses: [harness as 'claude'] })
  }

  describe('behind an `existsSync` gate the file is not there', () => {
    test('the manifest', () => {
      seed('claude')
      rmSync(join(dir, 'openspec/.cospec-manifest.json'))
      tooLong('openspec/.cospec-manifest.json')
      expect(readManifest(dir)).toBeUndefined()
      expect(detectHarnesses(dir)).toEqual(['claude'])
    })

    test('a skill read as detection evidence', () => {
      seed('claude')
      rmSync(join(dir, '.claude/skills'), { recursive: true })
      tooLong('.claude/skills')
      const reads = new ReadFailures()
      expect(detectHarnesses(dir, undefined, reads)).toEqual(['claude'])
      expect(reads.entries()).toEqual([])
    })

    test('a tracked command probed as evidence', () => {
      seed('gemini')
      rmSync(join(dir, '.gemini/skills'), { recursive: true })
      rmSync(join(dir, '.gemini/commands'), { recursive: true })
      tooLong('.gemini/commands')
      const tracked = readManifest(dir)!.files
      expect(installedWorkflowIds(dir, adapterFor('gemini'), tracked).size).toBe(0)
    })

    test('a home-scoped skill', () => {
      const home = makeRepo()
      const saved = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME }
      process.env.USERPROFILE = home
      try {
        mkdirSync(join(home, '.minimax/skills/cospec-explore'), { recursive: true })
        symlinkSync('x'.repeat(300), join(home, '.minimax/skills/cospec-explore/SKILL.md'))
        expect(hasHomeSkillEvidence(adapterFor('minimax-code'), ['cospec'])).toBe(false)
      } finally {
        if (saved.USERPROFILE === undefined) delete process.env.USERPROFILE
        else process.env.USERPROFILE = saved.USERPROFILE
        cleanup(home)
      }
    })

    test('a .codex/skills copy read by the migration', () => {
      seed('codex')
      mkdirSync(join(dir, '.codex/skills/cospec-explore'), { recursive: true })
      symlinkSync('x'.repeat(300), join(dir, '.codex/skills/cospec-explore/SKILL.md'))
      const emitted = new Set(['.agents/skills/cospec-explore/SKILL.md'])
      const reads = new ReadFailures()
      expect(migrateLegacySkills(dir, emitted, { dryRun: true, force: false, reads })).toEqual([])
      expect(reads.entries()).toEqual([])
    })

    test('a scan root the leftover scan and doctor walk', async () => {
      seed('claude')
      tooLong('.cursor')
      expect(() => leftoverScanFiles(dir, undefined, scanReads(false))).not.toThrow()
      const doctor = await captureAsync(() => doctorRun(ctx(dir, [], true, 'doctor')))
      expect(doctor.err).not.toMatch(/ENAMETOOLONG/)
    })

    test('the shared skills root a walk starts from', async () => {
      seed('codex')
      rmSync(join(dir, '.agents/skills'), { recursive: true })
      tooLong('.agents/skills')
      expect(() => leftoverScanFiles(dir, undefined, scanReads(false))).not.toThrow()
      const doctor = await captureAsync(() => doctorRun(ctx(dir, [], true, 'doctor')))
      expect(doctor.err).not.toMatch(/ENAMETOOLONG/)
    })

    test('a Copilot cloud file classified for a decision or a removal', () => {
      seed('github-copilot')
      tooLong('.github/agents/cospec.agent.md')
      for (const reportUnsearchable of [false, true]) {
        const reads = new ReadFailures()
        expect(
          classifyCloudFile(
            dir,
            COPILOT_CLOUD_FILES.agent,
            undefined,
            reads,
            true,
            reportUnsearchable,
          ),
        ).toBe('absent')
        expect(reads.entries()).toEqual([])
      }
    })

    test('the config.yaml the cloud opt-in reads', () => {
      seed('github-copilot')
      mkdirSync(join(dir, 'openspec'), { recursive: true })
      tooLong('openspec/config.yaml')
      expect(readCopilotCloudOptIn(dir, () => {})).toBeUndefined()
      expect(persistCopilotCloudOptIn(dir, true, () => {})).toBe(false)
    })

    test('the gate-adoption read of mise.toml', async () => {
      mkdirSync(join(dir, 'openspec'))
      tooLong('mise.toml')
      const init = await captureAsync(() =>
        initRun(ctx(dir, ['--harness', 'claude', '--yes'], true)),
      )
      expect(init.err).not.toMatch(/ENAMETOOLONG/)
      expect((JSON.parse(init.out) as { failed: unknown[] }).failed).toEqual([])
    })
  })

  describe('with no gate it still ends the run with its own error', () => {
    test('the shared-root marker', () => {
      seed('codex')
      rmSync(join(dir, '.agents/skills/.cospec-target'))
      tooLong('.agents/skills/.cospec-target')
      expect(() => resolveSharedSkillWriters(dir, ['codex', 'agents'])).toThrow(/ENAMETOOLONG/)
    })

    test('a root config file read for a leftover block', () => {
      tooLong('CLAUDE.md')
      expect(() => findLegacyConfigBlocks(dir, scanReads(false))).toThrow(/ENAMETOOLONG/)
    })

    test('a walk that records what it cannot list notes only the expected errnos', () => {
      const files = new UnreadableFiles()
      files.noteWalk(
        'a',
        Object.assign(new Error("EACCES: permission denied, scandir 'a'"), {
          code: 'EACCES',
          syscall: 'scandir',
        }),
      )
      files.noteWalk(
        'b',
        Object.assign(new Error("ENOENT: no such file or directory, scandir 'b'"), {
          code: 'ENOENT',
          syscall: 'scandir',
        }),
      )
      expect(files.findings().map((f) => f.message)).toEqual([
        expect.stringContaining('a cannot be read'),
      ])
      expect(() =>
        files.noteWalk(
          'c',
          Object.assign(new Error("EROFS: read-only file system, scandir 'c'"), {
            code: 'EROFS',
            syscall: 'scandir',
          }),
        ),
      ).toThrow(/EROFS/)
    })
  })
})

describe('init and update report a per-file failure', () => {
  let dir: string
  let locked: string[]
  const lock = (relpath: string, mode = 0): void => {
    chmodSync(join(dir, relpath), mode)
    locked.push(relpath)
  }
  const unlock = (relpath: string): void => chmodSync(join(dir, relpath), 0o755)
  beforeEach(() => {
    dir = makeRepo()
    locked = []
  })
  afterEach(() => {
    for (const relpath of locked) unlock(relpath)
    cleanup(dir)
  })

  interface FailedDoc {
    failed: { path: string; error: string }[]
  }

  test('init lists the failures, exits 1, and update retries them', async () => {
    mkdirSync(join(dir, '.cursor'))
    lock('.cursor')
    const init = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'claude,cursor', '--yes'], true)),
    )
    expect(init.code).toBe(1)
    const doc = JSON.parse(init.out) as FailedDoc
    expect(doc.failed.map((f) => f.path).toSorted()).toEqual(pathsOf('cursor', '.cursor/'))
    expect(existsSync(join(dir, '.claude/skills/cospec-propose/SKILL.md'))).toBe(true)

    unlock('.cursor')
    const update = await captureAsync(() => updateRun(ctx(dir, [], false, 'update')))
    expect(update.code).toBe(0)
    for (const path of pathsOf('cursor', '.cursor/')) expect(existsSync(join(dir, path))).toBe(true)
  })

  test('the human receipts print a Failed: block naming each path', async () => {
    mkdirSync(join(dir, '.cursor'))
    lock('.cursor')
    const init = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'claude,cursor', '--yes'])),
    )
    expect(init.code).toBe(1)
    expect(init.out).toContain('Failed:')
    expect(init.out).toContain('.cursor/skills/cospec-propose/SKILL.md')
    expect(init.out).toContain('EACCES')
  })

  test('update records one failed entry and still writes the other harness', async () => {
    const seed = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'claude,cursor', '--yes'], true)),
    )
    expect(seed.code).toBe(0)
    const stale = [
      '.claude/skills/cospec-propose/SKILL.md',
      '.cursor/skills/cospec-propose/SKILL.md',
    ]
    for (const relpath of stale) {
      const file = join(dir, relpath)
      writeFileSync(
        file,
        readFileSync(file, 'utf8').replace(/generatedBy: \S+/, 'generatedBy: 0.0.1'),
      )
    }
    lock('.cursor/skills/cospec-propose', 0o555)

    const update = await captureAsync(() => updateRun(ctx(dir, [], true, 'update')))
    expect(update.code).toBe(1)
    const doc = JSON.parse(update.out) as FailedDoc
    expect(doc.failed.map((f) => f.path)).toEqual(['.cursor/skills/cospec-propose/SKILL.md'])
    expect(errnoShape(doc.failed[0]!.error).code).toBe('EACCES')
    expect(readFileSync(join(dir, stale[0]!), 'utf8')).not.toContain('generatedBy: 0.0.1')

    unlock('.cursor/skills/cospec-propose')
    const retry = await captureAsync(() => updateRun(ctx(dir, [], false, 'update')))
    expect(retry.code).toBe(0)
    expect(readFileSync(join(dir, stale[1]!), 'utf8')).not.toContain('generatedBy: 0.0.1')
  })
})

describe('doctor does not hide a managed file it cannot read', () => {
  let dir: string
  beforeEach(() => {
    dir = makeRepo()
  })
  afterEach(() => {
    cleanup(dir)
  })

  test('a managed path that is a directory is an unreadable-file ERROR and exit 1', async () => {
    const seed = await captureAsync(() => initRun(ctx(dir, ['--harness', 'claude', '--yes'])))
    expect(seed.code).toBe(0)
    const command = join(dir, '.claude/commands/cospec/propose.md')
    rmSync(command)
    mkdirSync(command)

    const { code, out } = await captureAsync(() => doctorRun(ctx(dir, [], true, 'doctor')))
    const findings = (
      JSON.parse(out) as { findings: { level: string; check: string; message: string }[] }
    ).findings.filter((f) => f.check === 'unreadable-file')
    expect(code).toBe(1)
    expect(findings).toHaveLength(1)
    expect(findings[0]!.level).toBe('ERROR')
    expect(findings[0]!.message).toContain('.claude/commands/cospec/propose.md')
    expect(findings[0]!.message).toContain('EISDIR')
  })
})

// The leftover scan's walk ranges overlap (`.agents` holds `.agents/skills`): a folder below both
// that nothing may list is reached twice and listed once, as a file is (design D3).
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'the leftover scan lists a folder it cannot list once',
  () => {
    let dir: string
    beforeEach(() => {
      dir = makeRepo()
    })
    afterEach(() => {
      chmodSync(join(dir, '.agents/skills/private'), 0o755)
      cleanup(dir)
    })

    test('under .agents/skills, which two walk ranges reach', () => {
      mkdirSync(join(dir, '.agents/skills/private'), { recursive: true })
      chmodSync(join(dir, '.agents/skills/private'), 0)
      const reads = scanReads(false)
      leftoverScanFiles(dir, undefined, reads)
      expect(reads.failed.map((u) => u.path)).toEqual(['.agents/skills/private'])
    })
  },
)
