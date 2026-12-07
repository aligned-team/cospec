// What the file system says of a workflow (unreadable-managed-files design D13): installed (a
// file this run read), absent, or unknown: a cospec file stands there unreadable, or a directory
// nothing may search hides one. Unknown is never installed and never absent, and a directory
// proves nothing about what is below it, whatever it is called. One row per shape of unreadable,
// for a project row and a home-scoped one, and the generation that must not write from a guess.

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

import { generate, workflowPresence } from '../../../src/commands/update.ts'
import { computeContentHash, splitFrontmatter } from '../../../src/core/managed-files.ts'
import { ReadFailures } from '../../../src/core/managed-read.ts'
import { adapterFor } from '../../../src/harness/adapters.ts'
import { readWorkflowManifest } from '../../../src/harness/render.ts'
import { cleanup, makeRepo } from './helpers.ts'

const CAN_LOCK = process.platform !== 'win32' && process.getuid?.() !== 0
const ALL = readWorkflowManifest().workflows.map((w) => w.id)
const APPLY = readWorkflowManifest().workflows.find((w) => w.id === 'apply')!

interface Row {
  shape: string
  /** Makes the failure in `dir` (project) or `home`. */
  fail: (dir: string, home: string) => void
  installed: readonly string[]
  /** Unknown ids, each with the directories that hide it (none for an unreadable file). */
  unknown: Readonly<Record<string, readonly string[]>>
  /** The unknown ids whose file stands there unreadable. */
  unreadable: readonly string[]
  /** What the read recorded as a failure (every one blocks). */
  recorded: readonly string[]
}

const without = (...ids: string[]): string[] => ALL.filter((id) => !ids.includes(id))
const each = (ids: readonly string[], dirs: readonly string[]): Record<string, string[]> =>
  Object.fromEntries(ids.map((id) => [id, [...dirs]]))

const SKILLS = '.claude/skills'
const COMMANDS = '.claude/commands/cospec'
const applySkill = `${SKILLS}/${APPLY.skill}/SKILL.md`
/** Leave the skill as apply's one surface, so what the skill's shape says is all that is known. */
const dropApplyCommand = (dir: string): void => rmSync(join(dir, COMMANDS, 'apply.md'))

const PROJECT_ROWS: readonly Row[] = [
  { shape: 'none', fail: () => {}, installed: ALL, unknown: {}, unreadable: [], recorded: [] },
  {
    // The file itself stands there, unreadable: there, but not read, so unknown, and a failure.
    shape: 'A (the file, mode 000, its only surface)',
    fail: (dir) => {
      dropApplyCommand(dir)
      chmodSync(join(dir, applySkill), 0)
    },
    installed: without('apply'),
    unknown: { apply: [] },
    unreadable: ['apply'],
    recorded: [applySkill],
  },
  {
    // The surfaces are read in the floor's order and the read stops at the first one that proves
    // the workflow (design D15): a command behind a readable skill is never read, so it is no
    // failure, whatever it is.
    shape: 'A (the command, mode 000, behind a readable skill)',
    fail: (dir) => chmodSync(join(dir, COMMANDS, 'apply.md'), 0),
    installed: ALL,
    unknown: {},
    unreadable: [],
    recorded: [],
  },
  {
    shape: 'D (a directory where the command belongs, behind a readable skill)',
    fail: (dir) => {
      dropApplyCommand(dir)
      mkdirSync(join(dir, COMMANDS, 'apply.md'))
    },
    installed: ALL,
    unknown: {},
    unreadable: [],
    recorded: [],
  },
  {
    // A surface this run read proves the workflow; the unreadable one is still a failure.
    shape: 'A (the file, mode 000, its command readable)',
    fail: (dir) => chmodSync(join(dir, applySkill), 0),
    installed: ALL,
    unknown: {},
    unreadable: [],
    recorded: [applySkill],
  },
  {
    shape: 'D (a directory where the file belongs, EISDIR)',
    fail: (dir) => {
      dropApplyCommand(dir)
      rmSync(join(dir, applySkill))
      mkdirSync(join(dir, applySkill))
    },
    installed: without('apply'),
    unknown: { apply: [] },
    unreadable: ['apply'],
    recorded: [applySkill],
  },
  {
    // The skill's own directory, which can hold that one workflow's file only: it hides that one
    // workflow, and proves nothing about it.
    shape: 'P (its own directory, mode 000)',
    fail: (dir) => {
      dropApplyCommand(dir)
      chmodSync(join(dir, SKILLS, APPLY.skill), 0)
    },
    installed: without('apply'),
    unknown: { apply: [`${SKILLS}/${APPLY.skill}`] },
    unreadable: [],
    recorded: [],
  },
  {
    // The shared commands directory proves nothing in particular: the readable skills prove all.
    shape: 'P (the shared commands directory, mode 000, skills readable)',
    fail: (dir) => chmodSync(join(dir, COMMANDS), 0),
    installed: ALL,
    unknown: {},
    unreadable: [],
    recorded: [],
  },
  {
    // ... and where the skill is gone, the workflow is unknown, hidden by that one directory.
    shape: 'P (the shared commands directory, mode 000, one skill removed)',
    fail: (dir) => {
      rmSync(join(dir, SKILLS, APPLY.skill), { recursive: true })
      chmodSync(join(dir, COMMANDS), 0)
    },
    installed: without('apply'),
    unknown: { apply: [COMMANDS] },
    unreadable: [],
    recorded: [],
  },
  {
    shape: 'X (the skills root, mode 000, no command surface)',
    fail: (dir) => {
      rmSync(join(dir, '.claude/commands'), { recursive: true })
      chmodSync(join(dir, SKILLS), 0)
    },
    installed: [],
    unknown: each(ALL, [SKILLS]),
    unreadable: [],
    recorded: [],
  },
  {
    shape: 'X (the skills root, mode 000, commands readable)',
    fail: (dir) => chmodSync(join(dir, SKILLS), 0),
    installed: ALL,
    unknown: {},
    unreadable: [],
    recorded: [],
  },
  {
    // A parent of both surfaces: every workflow, hidden by it.
    shape: 'X (.claude, mode 000)',
    fail: (dir) => chmodSync(join(dir, '.claude'), 0),
    installed: [],
    unknown: Object.fromEntries(ALL.map((id) => [id, ['.claude', '.claude']])),
    unreadable: [],
    recorded: [],
  },
  {
    shape: 'N (a regular file where the skills root belongs, ENOTDIR)',
    fail: (dir) => {
      rmSync(join(dir, '.claude/commands'), { recursive: true })
      rmSync(join(dir, SKILLS), { recursive: true })
      writeFileSync(join(dir, SKILLS), 'a file\n')
    },
    installed: [],
    unknown: {},
    unreadable: [],
    recorded: [],
  },
  {
    shape: 'L (a link loop where the file belongs, ELOOP): absent, as a write refuses it',
    fail: (dir) => {
      rmSync(join(dir, applySkill))
      symlinkSync('SKILL.md', join(dir, applySkill))
      dropApplyCommand(dir)
    },
    installed: without('apply'),
    unknown: {},
    unreadable: [],
    recorded: [],
  },
]

/** Restore what a row locked, so the directory can be removed. */
const restore = (path: string): void => {
  try {
    chmodSync(path, 0o755)
    for (const name of readdirSync(path)) restore(join(path, name))
  } catch {
    // a file, or already restored
  }
}

describe.skipIf(!CAN_LOCK)('workflowPresence: a project row', () => {
  let dir: string
  beforeEach(() => {
    dir = makeRepo()
    generate(dir, { harnesses: ['claude'] })
  })
  afterEach(() => {
    restore(dir)
    cleanup(dir)
  })

  for (const row of PROJECT_ROWS) {
    test(row.shape, () => {
      row.fail(dir, dir)
      const reads = new ReadFailures()
      const presence = workflowPresence(dir, adapterFor('claude'), {}, join(dir, 'home'), reads)
      expect([...presence.installed].toSorted()).toEqual([...row.installed].toSorted())
      const unknown: Record<string, readonly string[]> = Object.fromEntries(
        [...presence.unknown].map(([id, hidden]) => [id, hidden.map((h) => h.dir)]),
      )
      expect(unknown).toEqual(row.unknown)
      expect([...presence.unreadable]).toEqual([...row.unreadable])
      expect(reads.entries().map((r) => r.path)).toEqual([...row.recorded])
      // Nothing is noted as unmeasured here: the caller decides what to tell.
      expect(reads.unmeasured()).toEqual([])
      // Whatever was recorded decides what the run writes.
      for (const r of reads.entries()) expect(r.blocks).toBe(true)
    })
  }
})

describe.skipIf(!CAN_LOCK)('workflowPresence: a home-scoped row', () => {
  let dir: string
  let home: string
  beforeEach(() => {
    dir = makeRepo()
    // Outside the project, as a real home directory is, so its paths are told as absolute ones.
    home = makeRepo()
    // `USERPROFILE` outranks `HOME` for the home directory a home-scoped skill lives in.
    const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
    process.env.HOME = home
    process.env.USERPROFILE = home
    try {
      generate(dir, { harnesses: ['minimax-code'] })
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
  afterEach(() => {
    for (const path of [
      join(home, '.minimax/skills'),
      join(home, '.minimax/skills', APPLY.skill),
    ]) {
      try {
        chmodSync(path, 0o755)
      } catch {
        // already restored or not there
      }
    }
    cleanup(dir)
    cleanup(home)
  })

  test('P: the skill directory hides that workflow, named by its absolute path, and nothing fails', () => {
    chmodSync(join(home, '.minimax/skills', APPLY.skill), 0)
    const reads = new ReadFailures()
    const presence = workflowPresence(dir, adapterFor('minimax-code'), {}, home, reads)
    expect(presence.installed.has('apply')).toBe(false)
    expect(presence.unknown.get('apply')?.map((h) => h.dir)).toEqual([
      join(home, '.minimax/skills', APPLY.skill),
    ])
    expect(reads.entries()).toEqual([])
  })

  test('X: the home skills directory hides every skill: unknown, and nothing is said', () => {
    chmodSync(join(home, '.minimax/skills'), 0)
    const reads = new ReadFailures()
    const presence = workflowPresence(dir, adapterFor('minimax-code'), {}, home, reads)
    expect([...presence.installed]).toEqual([])
    expect([...presence.unknown.keys()].toSorted()).toEqual([...ALL].toSorted())
    expect(reads.entries()).toEqual([])
  })
})

// The generation under a profile with a second, readable surface (design D13): what the run could
// not measure writes nothing in any surface, and leaves every file as a run that cannot see the
// hidden directory leaves it. The profile has 5 workflows; the project held exactly those.
describe.skipIf(!CAN_LOCK)(
  'generate: nothing is written from a workflow it could not measure',
  () => {
    const PROFILE = new Set(['propose', 'explore', 'apply', 'sync-specs', 'archive'])
    let dir: string
    beforeEach(() => {
      dir = makeRepo()
      generate(dir, { harnesses: ['claude'], workflows: PROFILE })
    })
    afterEach(() => {
      restore(dir)
      cleanup(dir)
    })

    const listing = (rel: string): string[] => {
      restore(join(dir, rel))
      return readdirSync(join(dir, rel)).toSorted()
    }

    for (const [hidden, other] of [
      [SKILLS, COMMANDS],
      [COMMANDS, SKILLS],
      ['.claude/commands', SKILLS],
    ] as const) {
      test(`${hidden} mode 000: the readable surface keeps exactly its files`, () => {
        const before = readdirSync(join(dir, other)).toSorted()
        chmodSync(join(dir, hidden), 0)
        const result = generate(dir, { harnesses: ['claude'], workflows: PROFILE })
        expect(listing(other)).toEqual(before)
        // Nothing created or rewritten, and nothing planned as such either.
        expect(result.results.filter((r) => r.outcome !== 'unchanged')).toEqual([])
        expect(result.held).toEqual([])
        // The five profile files below the hidden directory fail, as every write to them does.
        expect(result.failed.length).toBeGreaterThanOrEqual(5)
      })
    }

    test('a workflow it could not measure is never created where it could be', () => {
      chmodSync(join(dir, SKILLS), 0)
      generate(dir, { harnesses: ['claude'], workflows: PROFILE })
      restore(dir)
      for (const id of ALL.filter((w) => !PROFILE.has(w))) {
        expect(existsSync(join(dir, COMMANDS, `${id}.md`))).toBe(false)
      }
    })
  },
)

/** A run's outcome for `path`, if it has one. */
const outcomeOf = (r: ReturnType<typeof generate>, path: string): string | undefined =>
  r.results.find((x) => x.path === path)?.outcome

// A held file (its text depends on a workflow the run could not measure) is never written. Only the
// outcome that depends on that workflow is held: where the file system gives the same answer for
// every text the file could have been given, a plan reports it with its own label, as the floor did.
describe.skipIf(!CAN_LOCK)(
  'generate: a held file reports what does not depend on the guess',
  () => {
    const EXPLORE = new Set(['explore'])
    const APPLY_DIR = `${SKILLS}/${APPLY.skill}`
    const PROPOSE = `${SKILLS}/cospec-propose/SKILL.md`
    const EXPLORE_SKILL = `${SKILLS}/cospec-explore/SKILL.md`
    let dir: string
    beforeEach(() => {
      dir = makeRepo()
      // Every workflow, skills only, then a profile of `explore` alone: seven skills name `apply`.
      generate(dir, { harnesses: ['claude'], delivery: 'skills' })
    })
    afterEach(() => {
      restore(dir)
      cleanup(dir)
    })
    const plan = (): ReturnType<typeof generate> =>
      generate(dir, { harnesses: ['claude'], workflows: EXPLORE, delivery: 'skills', dryRun: true })

    test('candidates disagree (the file is the render with `apply`): held, nothing reported', () => {
      chmodSync(join(dir, APPLY_DIR), 0)
      const result = plan()
      expect(result.held.map((r) => r.path)).toContain(EXPLORE_SKILL)
      expect(outcomeOf(result, EXPLORE_SKILL)).toBeUndefined()
    })

    test('hand-edited: `preserved-modified` for every candidate, so the plan reports it', () => {
      writeFileSync(join(dir, PROPOSE), `${readFileSync(join(dir, PROPOSE), 'utf8')}user edit\n`)
      chmodSync(join(dir, APPLY_DIR), 0)
      const result = plan()
      expect(outcomeOf(result, PROPOSE)).toBe('preserved-modified')
      expect(result.held.map((r) => r.path)).toContain(PROPOSE)
      // A real run still writes nothing for it, not even the sidecar.
      const real = generate(dir, { harnesses: ['claude'], workflows: EXPLORE, delivery: 'skills' })
      expect(outcomeOf(real, PROPOSE)).toBeUndefined()
      restore(dir)
      expect(existsSync(join(dir, `${PROPOSE}.cospec-new`))).toBe(false)
    })

    test('absent: `created` for every candidate, so the plan reports it, and the run creates nothing', () => {
      // `explore` is the profile's: rendered whatever the file system says, and its text names apply.
      rmSync(join(dir, EXPLORE_SKILL))
      chmodSync(join(dir, APPLY_DIR), 0)
      expect(outcomeOf(plan(), EXPLORE_SKILL)).toBe('created')
      generate(dir, { harnesses: ['claude'], workflows: EXPLORE, delivery: 'skills' })
      restore(dir)
      expect(existsSync(join(dir, EXPLORE_SKILL))).toBe(false)
    })

    test('different from every candidate and not edited: `updated`, reported', () => {
      // An older render: the body changed and its own hash restamped, so it is cospec's, unedited.
      const text = readFileSync(join(dir, PROPOSE), 'utf8')
      const { body } = splitFrontmatter(text)
      const older = `${body}An older line.\n`
      const restamped = text
        .replace(/contentHash: \S+/, () => `contentHash: ${computeContentHash(older)}`)
        .replace(body, () => older)
      writeFileSync(join(dir, PROPOSE), restamped)
      chmodSync(join(dir, APPLY_DIR), 0)
      expect(outcomeOf(plan(), PROPOSE)).toBe('updated')
    })

    test('a path met by two reads is listed once in `failed`', () => {
      chmodSync(join(dir, `${APPLY_DIR}/SKILL.md`), 0)
      const result = generate(dir, {
        harnesses: ['claude'],
        workflows: EXPLORE,
        delivery: 'skills',
      })
      const paths = result.failed.map((f) => f.path)
      expect(paths).toContain(`${APPLY_DIR}/SKILL.md`)
      expect(paths.length).toBe(new Set(paths).size)
    })
  },
)
