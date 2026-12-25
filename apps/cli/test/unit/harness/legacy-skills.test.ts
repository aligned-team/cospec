import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { computeContentHash } from '../../../src/core/managed-files.ts'
import { ReadFailures } from '../../../src/core/managed-read.ts'
import { migrateLegacySkills } from '../../../src/harness/legacy-skills.ts'

const EMITTED = new Set([
  '.agents/skills/cospec-propose/SKILL.md',
  '.agents/skills/cospec-apply-change/SKILL.md',
])

const DELIM = '-'.repeat(3)

const SKILL_BODY = '\nWorkflow body.\n'

/** The descriptions 0.6.0 wrote for the two skills these rows plant as cospec's own. */
const DESCRIPTIONS_0_6_0: Record<string, string> = {
  'cospec-propose':
    'Propose a new change and generate every artifact its type requires, in one guided pass.',
  'cospec-apply-change':
    "Run the apply gate for a change and implement its tasks, obeying the gate's exit code.",
}

/** Write a legacy `.codex/skills/<name>/SKILL.md` carrying cospec provenance. */
function seedLegacy(
  dir: string,
  name: string,
  opts: { author?: string; edited?: boolean } = {},
): string {
  const author = opts.author ?? 'cospec'
  const onDisk = opts.edited === true ? `${SKILL_BODY}user edit\n` : SKILL_BODY
  // The header 0.6.0 wrote for the skill; a skill it did not write takes `cospec-propose`'s shape.
  const description = DESCRIPTIONS_0_6_0[name] ?? DESCRIPTIONS_0_6_0['cospec-propose']!
  const frontmatter = [
    DELIM,
    `name: ${name}`,
    `description: ${description}`,
    'license: MIT',
    'compatibility: Requires the cospec CLI (@aligned-team/cospec).',
    'metadata:',
    `  author: ${author}`,
    '  generatedBy: cospec@0.6.0',
    `  contentHash: ${computeContentHash(SKILL_BODY)}`,
    DELIM,
  ].join('\n')
  const relpath = `.codex/skills/${name}/SKILL.md`
  const abspath = join(dir, relpath)
  mkdirSync(dirname(abspath), { recursive: true })
  writeFileSync(abspath, `${frontmatter}\n${onDisk}`)
  return relpath
}

/** Every file under `root`, repo-relative and sorted. */
function inventory(root: string): string[] {
  const out: string[] = []
  const walk = (abs: string, rel: string): void => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) walk(join(abs, entry.name), child)
      else out.push(child)
    }
  }
  walk(root, '')
  return out.toSorted()
}

describe('migrateLegacySkills (.codex/skills to .agents/skills)', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cospec-legacy-'))
    mkdirSync(join(dir, '.codex/rules'), { recursive: true })
    writeFileSync(join(dir, '.codex/rules/cospec.rules'), '# rules\n')
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  test('no-ops when there is no legacy tree', () => {
    expect(migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false })).toEqual([])
  })

  test('never migrates when this run rendered no shared-root skills', () => {
    const relpath = seedLegacy(dir, 'cospec-propose')
    const results = migrateLegacySkills(dir, new Set(['.claude/skills/cospec-propose/SKILL.md']), {
      dryRun: false,
      force: false,
    })
    expect(results).toEqual([])
    expect(existsSync(join(dir, relpath))).toBe(true)
  })

  test('removes an unmodified legacy skill and prunes its directory', () => {
    const relpath = seedLegacy(dir, 'cospec-propose')
    const results = migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false })
    expect(results).toEqual([{ path: relpath, outcome: 'removed' }])
    expect(existsSync(join(dir, relpath))).toBe(false)
    expect(existsSync(join(dir, '.codex/skills/cospec-propose'))).toBe(false)
    // The skills root is pruned; `.codex/` and its rules file survive.
    expect(existsSync(join(dir, '.codex/skills'))).toBe(false)
    expect(existsSync(join(dir, '.codex/rules/cospec.rules'))).toBe(true)
  })

  test('preserves a user-edited legacy skill and reports it', () => {
    const relpath = seedLegacy(dir, 'cospec-propose', { edited: true })
    const results = migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false })
    expect(results).toEqual([{ path: relpath, outcome: 'preserved-modified' }])
    expect(existsSync(join(dir, relpath))).toBe(true)
  })

  test('force removes an edited legacy skill', () => {
    const relpath = seedLegacy(dir, 'cospec-propose', { edited: true })
    const results = migrateLegacySkills(dir, EMITTED, { dryRun: false, force: true })
    expect(results).toEqual([{ path: relpath, outcome: 'removed' }])
    expect(existsSync(join(dir, relpath))).toBe(false)
  })

  test('leaves a skill cospec did not author alone, and does not report it', () => {
    const relpath = seedLegacy(dir, 'cospec-propose', { author: 'someone-else' })
    expect(migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false })).toEqual([])
    expect(existsSync(join(dir, relpath))).toBe(true)
  })

  test('never deletes a legacy skill this version no longer renders', () => {
    const relpath = seedLegacy(dir, 'cospec-retired-workflow')
    const results = migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false })
    // Kept with no replacement: there is no copy in `.agents/skills` it could differ from.
    expect(results).toEqual([{ path: relpath, outcome: 'preserved-modified', noReplacement: true }])
    expect(existsSync(join(dir, relpath))).toBe(true)
  })

  test('a stray user file keeps the legacy dirs alive', () => {
    seedLegacy(dir, 'cospec-propose')
    writeFileSync(join(dir, '.codex/skills/cospec-propose/notes.md'), 'mine\n')
    writeFileSync(join(dir, '.codex/skills/README.md'), 'mine\n')
    migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false })
    expect(existsSync(join(dir, '.codex/skills/cospec-propose/notes.md'))).toBe(true)
    expect(existsSync(join(dir, '.codex/skills/README.md'))).toBe(true)
    expect(existsSync(join(dir, '.codex/skills/cospec-propose/SKILL.md'))).toBe(false)
  })

  test('dryRun reports the same outcomes and touches nothing', () => {
    const removable = seedLegacy(dir, 'cospec-propose')
    const edited = seedLegacy(dir, 'cospec-apply-change', { edited: true })
    const before = inventory(join(dir, '.codex'))
    const results = migrateLegacySkills(dir, EMITTED, { dryRun: true, force: false })
    expect(results).toEqual([
      { path: edited, outcome: 'preserved-modified' },
      { path: removable, outcome: 'removed' },
    ])
    expect(inventory(join(dir, '.codex'))).toEqual(before)
  })
})

// A copy or a directory the migration cannot read stays, is listed against the path that failed,
// and is never reported as moved, removed or preserved: also when the migration is held back
// (unreadable-managed-files design D9).
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'migrateLegacySkills with a copy it cannot read',
  () => {
    let dir: string
    const restore: (() => void)[] = []
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'cospec-legacy-unreadable-'))
    })
    afterEach(() => {
      for (const undo of restore.splice(0).toReversed()) undo()
      rmSync(dir, { recursive: true, force: true })
    })
    const lock = (rel: string, back: number): void => {
      chmodSync(join(dir, rel), 0)
      restore.push(() => chmodSync(join(dir, rel), back))
    }

    test('the copy stays, is listed non-blocking, and the others still migrate', () => {
      const locked = seedLegacy(dir, 'cospec-propose')
      const other = seedLegacy(dir, 'cospec-apply-change')
      lock(locked, 0o644)
      const reads = new ReadFailures()
      const results = migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false, reads })
      expect(results).toEqual([{ path: other, outcome: 'removed' }])
      expect(reads.entries().map((e) => [e.path, e.blocks])).toEqual([[locked, false]])
      expect(existsSync(join(dir, locked))).toBe(true)
    })

    test('a migration held back (a plan with nowhere to record a removal) still lists it', () => {
      const locked = seedLegacy(dir, 'cospec-propose')
      lock(locked, 0o644)
      const reads = new ReadFailures()
      expect(migrateLegacySkills(dir, EMITTED, { dryRun: true, force: false, reads })).toEqual([])
      expect(reads.entries().map((e) => e.path)).toEqual([locked])
    })

    test('a directory where SKILL.md belongs is listed with EISDIR', () => {
      seedLegacy(dir, 'cospec-propose')
      rmSync(join(dir, '.codex/skills/cospec-propose/SKILL.md'))
      mkdirSync(join(dir, '.codex/skills/cospec-propose/SKILL.md'))
      const reads = new ReadFailures()
      migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false, reads })
      expect(reads.entries().map((e) => [e.path, e.error.split(':')[0]])).toEqual([
        ['.codex/skills/cospec-propose/SKILL.md', 'EISDIR'],
      ])
    })

    test('a legacy root that cannot be listed is listed as the root', () => {
      seedLegacy(dir, 'cospec-propose')
      lock('.codex/skills', 0o755)
      const reads = new ReadFailures()
      expect(migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false, reads })).toEqual([])
      expect(reads.entries().map((e) => e.path)).toEqual(['.codex/skills'])
    })

    // Design D13: a copy a directory nothing may search hides is neither there nor absent. It is
    // noted as not measured, never a failure, and nothing is removed because of it.
    for (const [what, hide, back] of [
      ['an empty own folder', 'empty', 0o755],
      ['an own folder holding a copy', 'copy', 0o755],
    ] as const) {
      test(`${what} nothing may search is not measured: no failure, no removal`, () => {
        const other = seedLegacy(dir, 'cospec-apply-change')
        if (hide === 'copy') seedLegacy(dir, 'cospec-propose')
        else mkdirSync(join(dir, '.codex/skills/cospec-propose'), { recursive: true })
        lock('.codex/skills/cospec-propose', back)
        const reads = new ReadFailures()
        const results = migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false, reads })
        expect(results).toEqual([{ path: other, outcome: 'removed' }])
        expect(reads.entries()).toEqual([])
        expect(reads.unmeasured().map((u) => u.path)).toEqual(['.codex/skills/cospec-propose'])
        // Without a recorder it is still no failure: the floor's `existsSync` saw nothing there.
        expect(migrateLegacySkills(dir, EMITTED, { dryRun: true, force: false })).toEqual([])
      })
    }

    test('`.codex/skills` hidden by `.codex` is not measured, and nothing migrates', () => {
      seedLegacy(dir, 'cospec-propose')
      lock('.codex', 0o755)
      const reads = new ReadFailures()
      expect(migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false, reads })).toEqual([])
      expect(reads.entries()).toEqual([])
      expect(reads.unmeasured().map((u) => u.path)).toEqual(['.codex'])
    })

    test('without a recorder the error propagates, as it always did', () => {
      const locked = seedLegacy(dir, 'cospec-propose')
      lock(locked, 0o644)
      expect(() => migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false })).toThrow(
        /EACCES/,
      )
    })
  },
)

// A copy goes only once its replacement is on disk and current after this run: a held replacement
// (whose text depends on a workflow the run could not measure) is never written, so its copy stays.
describe('migrateLegacySkills keeps a copy whose replacement is not current', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cospec-legacy-current-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  test('a rendered replacement left out of `current` keeps its copy, as one never rendered does', () => {
    const held = seedLegacy(dir, 'cospec-propose')
    const other = seedLegacy(dir, 'cospec-apply-change')
    const current = new Set(['.agents/skills/cospec-apply-change/SKILL.md'])
    const results = migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false, current })
    expect(results).toEqual([
      { path: other, outcome: 'removed' },
      { path: held, outcome: 'preserved-modified', noReplacement: true },
    ])
    expect(existsSync(join(dir, held))).toBe(true)
    expect(existsSync(join(dir, other))).toBe(false)
  })

  test('without `current`, every rendered replacement counts, as before', () => {
    seedLegacy(dir, 'cospec-propose')
    const results = migrateLegacySkills(dir, EMITTED, { dryRun: true, force: false })
    expect(results.map((r) => r.outcome)).toEqual(['removed'])
  })
})

// A legacy copy that is its own replacement (change codex-link-self-delete): `.agents/skills`, or
// one skill under it, reaches the very file under `.codex/skills` through a link, or a hard link
// joins the two names. Deleting the "legacy copy" would delete the skill this run just wrote, so
// it is no legacy copy: nothing is removed or reported, in a plan as in a run. A separate legacy
// copy beside a linked one still migrates. Each shape is set up from real copies in both roots.
describe.skipIf(process.platform === 'win32')(
  'migrateLegacySkills and a copy that is its replacement',
  () => {
    const NAMES = ['cospec-apply-change', 'cospec-propose'] as const
    let dir: string
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'cospec-legacy-link-'))
      mkdirSync(join(dir, '.codex/rules'), { recursive: true })
      writeFileSync(join(dir, '.codex/rules/cospec.rules'), '# rules\n')
    })
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true })
    })

    /** Unmodified cospec copies of both skills under `.codex/skills` and `.agents/skills`. */
    const seedBoth = (): void => {
      for (const name of NAMES) {
        seedLegacy(dir, name)
        mkdirSync(join(dir, '.agents/skills', name), { recursive: true })
        writeFileSync(
          join(dir, '.agents/skills', name, 'SKILL.md'),
          readFileSync(join(dir, '.codex/skills', name, 'SKILL.md')),
        )
      }
    }
    const at = (rel: string): string => join(dir, rel)
    const swap = (rel: string, target: string): void => {
      rmSync(at(rel), { recursive: true, force: true })
      symlinkSync(target, at(rel))
    }
    const legacy = (name: string): string => `.codex/skills/${name}/SKILL.md`

    interface Shape {
      name: string
      /** Turns the two real trees into the shape. */
      make: () => void
      /** What the migration reports: only the separate copies, never the linked ones. */
      expected: { path: string; outcome: 'removed' }[]
    }
    const SHAPES: Shape[] = [
      {
        name: '.agents/skills a link to ../.codex/skills',
        make: () => swap('.agents/skills', '../.codex/skills'),
        expected: [],
      },
      {
        name: '.agents a link to .codex',
        make: () => swap('.agents', '.codex'),
        expected: [],
      },
      {
        // The legacy root is inside the shared root, yet its copies are separate files: they
        // migrate, as on the floor and for the binary, and every skill under `.agents/skills` stays.
        name: '.agents/skills a link to ../.codex (separate copies in the legacy root inside it)',
        make: () => {
          for (const name of NAMES) {
            cpSync(at(`.agents/skills/${name}`), at(`.codex/${name}`), { recursive: true })
          }
          swap('.agents/skills', '../.codex')
        },
        expected: NAMES.map((name) => ({ path: legacy(name), outcome: 'removed' as const })),
      },
      {
        name: 'one skill folder under .agents/skills a link into .codex/skills',
        make: () => swap('.agents/skills/cospec-propose', '../../.codex/skills/cospec-propose'),
        expected: [{ path: legacy('cospec-apply-change'), outcome: 'removed' }],
      },
      {
        name: 'one SKILL.md under .agents/skills a link into .codex/skills',
        make: () =>
          swap(
            '.agents/skills/cospec-propose/SKILL.md',
            '../../../.codex/skills/cospec-propose/SKILL.md',
          ),
        expected: [{ path: legacy('cospec-apply-change'), outcome: 'removed' }],
      },
      {
        name: '.codex/skills a link to ../.agents/skills',
        make: () => swap('.codex/skills', '../.agents/skills'),
        expected: [],
      },
      {
        name: '.codex a link to .agents',
        make: () => {
          mkdirSync(at('.agents/rules'), { recursive: true })
          writeFileSync(at('.agents/rules/cospec.rules'), '# rules\n')
          swap('.codex', '.agents')
        },
        expected: [],
      },
      {
        name: 'one SKILL.md under .codex/skills a link to its .agents/skills copy',
        make: () =>
          swap(
            '.codex/skills/cospec-propose/SKILL.md',
            '../../../.agents/skills/cospec-propose/SKILL.md',
          ),
        expected: [{ path: legacy('cospec-apply-change'), outcome: 'removed' }],
      },
      {
        name: 'one SKILL.md under .codex/skills a hard link of its .agents/skills copy',
        make: () => {
          rmSync(at(legacy('cospec-propose')))
          linkSync(at('.agents/skills/cospec-propose/SKILL.md'), at(legacy('cospec-propose')))
        },
        expected: [{ path: legacy('cospec-apply-change'), outcome: 'removed' }],
      },
    ]

    for (const shape of SHAPES) {
      for (const dryRun of [false, true]) {
        test(`${shape.name}${dryRun ? ' (plan)' : ''}: no skill this run wrote goes`, () => {
          seedBoth()
          shape.make()
          const before = NAMES.map((name) => readFileSync(at(`.agents/skills/${name}/SKILL.md`)))
          const results = migrateLegacySkills(dir, EMITTED, { dryRun, force: false })
          expect(results).toEqual(shape.expected)
          // Every skill is still there, byte for byte, read through `.agents/skills`.
          expect(NAMES.map((name) => readFileSync(at(`.agents/skills/${name}/SKILL.md`)))).toEqual(
            before,
          )
          expect(existsSync(at('.codex/rules/cospec.rules'))).toBe(true)
        })
      }
    }

    test('with --force a linked copy is still no legacy copy', () => {
      seedBoth()
      swap('.agents/skills', '../.codex/skills')
      expect(migrateLegacySkills(dir, EMITTED, { dryRun: false, force: true })).toEqual([])
      expect(existsSync(at('.agents/skills/cospec-propose/SKILL.md'))).toBe(true)
    })

    // On the floor `rmdir` met the link and the run failed with ENOTDIR.
    test('.codex/skills a link to an empty folder: the link stays, nothing fails', () => {
      mkdirSync(at('empty'))
      symlinkSync('../empty', at('.codex/skills'))
      const failed: string[] = []
      const results = migrateLegacySkills(dir, EMITTED, {
        dryRun: false,
        force: false,
        onFailure: (path) => failed.push(path),
      })
      expect({ results, failed }).toEqual({ results: [], failed: [] })
      expect(lstatSync(at('.codex/skills')).isSymbolicLink()).toBe(true)
      expect(existsSync(at('empty'))).toBe(true)
    })

    test('a skill this run did not render, reached through the linked root, is not reported', () => {
      seedBoth()
      seedLegacy(dir, 'cospec-retired-workflow')
      swap('.agents/skills', '../.codex/skills')
      expect(migrateLegacySkills(dir, EMITTED, { dryRun: false, force: false })).toEqual([])
      expect(existsSync(at(legacy('cospec-retired-workflow')))).toBe(true)
    })
  },
)
