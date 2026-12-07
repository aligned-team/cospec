// The port of the pinned binary's `migrateLegacyToolDirs` (design decision 9), through the
// `table` seam: antigravity's `.agent` root is exercised here because its row lands in task 8.3.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { isolatedWriteFailure } from '../../../src/core/errno.ts'
import { ReadFailures } from '../../../src/core/managed-read.ts'
import {
  buildOpencodeCommandFrontmatter,
  HARNESS_TABLE,
  type HarnessAdapter,
} from '../../../src/harness/adapters.ts'
import { classifyLeftovers, removableProjectFiles } from '../../../src/harness/leftover-classify.ts'
import { legacyMoveFiles } from '../../../src/harness/legacy-move-files.ts'
import {
  canAskLegacyConsent,
  consentLegacyMoves,
  legacyMoveLines,
  moveLegacyToolRoots,
  withRemovableReleased,
} from '../../../src/harness/legacy-skills.ts'
import { isReleasedPath } from '../../../src/harness/released-output.ts'
import { releasedOpsx, stampedAs } from '../../fixtures/released-leftovers.ts'
import { row } from './shared-root-table.ts'

const TABLE: readonly HarnessAdapter[] = [
  row('kimi', {
    skillsDir: '.kimi-code',
    legacyToolRoots: [{ root: '.kimi', needsConsent: false }],
    detectionPaths: ['.kimi-code', '.kimi'],
  }),
  row('devin', {
    skillsDir: '.devin',
    legacyToolRoots: [{ root: '.windsurf', needsConsent: true }],
    detectionPaths: ['.devin', '.windsurf'],
    commands: {
      dir: '.devin/workflows',
      namespacing: 'flat',
      file: 'cospec-{command}',
      extension: '.md',
      serializer: 'markdown',
      frontmatter: buildOpencodeCommandFrontmatter,
    },
  }),
  row('antigravity', {
    legacySkillsDirs: ['.agent'],
    legacyToolRoots: [{ root: '.agent', needsConsent: false, timing: 'after-generation' }],
    commands: {
      dir: '.agents/workflows',
      namespacing: 'flat',
      file: 'cospec-{command}',
      extension: '.md',
      serializer: 'markdown',
      frontmatter: buildOpencodeCommandFrontmatter,
    },
  }),
]

// The pinned binary's own skill (propose, unless `name` says otherwise), stamped as `version`'s
// release stamped it; `extra` is an edit appended to it. What a legacy root holds is OpenSpec's
// real output (`released-leftovers.ts`), so a copy dropped as redundant is one that was released.
const skill = (version: string, extra = '', name = 'openspec-propose'): string =>
  `${stampedAs(releasedOpsx(`.claude/skills/${name}/SKILL.md`), version)}${extra}`

const OPSX_APPLY = releasedOpsx('.claude/commands/opsx/apply.md')
const OPSX_PROPOSE = releasedOpsx('.claude/commands/opsx/propose.md')
const OPSX_EXPLORE = releasedOpsx('.claude/commands/opsx/explore.md')

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cospec-legacy-roots-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function put(rel: string, text: string): void {
  const abs = join(dir, rel)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, text)
}
const has = (rel: string): boolean => existsSync(join(dir, rel))
const read = (rel: string): string => readFileSync(join(dir, rel), 'utf8')

describe('moveLegacyToolRoots', () => {
  test('without a tool list, only roots needing no consent move', () => {
    put('.kimi/skills/openspec-propose/SKILL.md', skill('1.13.1'))
    put('.windsurf/workflows/opsx-apply.md', OPSX_APPLY)
    const moves = moveLegacyToolRoots(dir, {
      timing: 'before-generation',
      dryRun: false,
      table: TABLE,
    })
    expect(moves.map((m) => m.toolId)).toEqual(['kimi'])
    expect(has('.kimi')).toBe(false)
    expect(has('.kimi-code/skills/openspec-propose/SKILL.md')).toBe(true)
    expect(has('.windsurf/workflows/opsx-apply.md')).toBe(true)
  })

  test('a dry run reports every root, consent-gated ones included, and moves nothing', () => {
    put('.kimi/skills/openspec-propose/SKILL.md', skill('1.13.1'))
    put('.windsurf/workflows/opsx-apply.md', OPSX_APPLY)
    const moves = moveLegacyToolRoots(dir, {
      timing: 'before-generation',
      dryRun: true,
      table: TABLE,
    })
    expect(moves.map((m) => [m.toolId, m.skillDirs, m.commandFiles])).toEqual([
      ['kimi', 1, 0],
      ['devin', 0, 1],
    ])
    expect(has('.kimi/skills/openspec-propose/SKILL.md')).toBe(true)
  })

  test('only OpenSpec-named files move; a user skill and an unknown command stay', () => {
    put('.windsurf/skills/openspec-propose/SKILL.md', skill('1.13.1'))
    put('.windsurf/skills/openspec-propose/notes.md', 'mine\n')
    put('.windsurf/skills/my-skill/SKILL.md', 'mine\n')
    put('.windsurf/workflows/opsx-mine.md', 'mine\n')
    moveLegacyToolRoots(dir, {
      timing: 'before-generation',
      toolIds: ['devin'],
      dryRun: false,
      table: TABLE,
    })
    expect(has('.devin/skills/openspec-propose/SKILL.md')).toBe(true)
    expect(has('.windsurf/skills/openspec-propose/notes.md')).toBe(true)
    expect(has('.windsurf/skills/my-skill/SKILL.md')).toBe(true)
    expect(has('.windsurf/workflows/opsx-mine.md')).toBe(true)
  })

  test('an identical destination drops the legacy copy; a generatedBy-only difference too', () => {
    put('.kimi/skills/openspec-propose/SKILL.md', skill('1.12.0'))
    put('.kimi-code/skills/openspec-propose/SKILL.md', skill('1.13.1'))
    const [move] = moveLegacyToolRoots(dir, {
      timing: 'before-generation',
      dryRun: false,
      table: TABLE,
    })
    expect(move!.entries).toEqual([
      {
        path: '.kimi/skills/openspec-propose/SKILL.md',
        outcome: 'removed',
        to: '.kimi-code/skills/openspec-propose/SKILL.md',
      },
    ])
    expect(read('.kimi-code/skills/openspec-propose/SKILL.md')).toBe(skill('1.13.1'))
    expect(has('.kimi')).toBe(false)
  })

  test('a differing destination keeps both and is reported', () => {
    put('.kimi/skills/openspec-propose/SKILL.md', skill('1.13.1', 'Mine.\n'))
    put('.kimi-code/skills/openspec-propose/SKILL.md', skill('1.13.1'))
    const moves = moveLegacyToolRoots(dir, {
      timing: 'before-generation',
      dryRun: false,
      table: TABLE,
    })
    expect(moves[0]!.keptInPlace).toBe(1)
    expect(read('.kimi/skills/openspec-propose/SKILL.md')).toBe(skill('1.13.1', 'Mine.\n'))
    expect(legacyMoveLines(moves, false)).toEqual([
      'Left 1 file in .kimi/ that differs from the copy in .kimi-code/. Nothing was ' +
        'overwritten — compare the two and delete the .kimi/ copy once you have kept ' +
        'anything you customized.',
    ])
  })

  // The same bytes at the destination, which is a link: the deleter never drops the copy then
  // (design R2), so the move reports it kept for that reason, in a plan as in a run, and never
  // says the two differ. The binary drops it (`removed`), as cospec did before edit-aware cleanup.
  const FROM = '.kimi/skills/openspec-propose/SKILL.md'
  const TO = '.kimi-code/skills/openspec-propose/SKILL.md'
  const LINKED_LINE =
    'Left 1 file in .kimi/ whose copy in .kimi-code/ is a link, so it was not deleted. ' +
    'Check where the link leads, then delete the .kimi/ copy by hand.'
  const linkCases: [string, () => void][] = [
    [
      'a symbolic link to an identical file',
      () => {
        put('docs/propose.md', skill('1.13.1'))
        mkdirSync(join(dir, dirname(TO)), { recursive: true })
        symlinkSync(join(dir, 'docs/propose.md'), join(dir, TO))
      },
    ],
    ['a hard link of the legacy copy', () => linkSync(join(dir, FROM), join(dir, TO))],
  ]
  for (const [label, makeLink] of linkCases) {
    test.skipIf(process.platform === 'win32')(
      `an identical destination that is ${label} keeps the copy, plan and run alike`,
      () => {
        for (const dryRun of [true, false]) {
          rmSync(join(dir, '.kimi'), { recursive: true, force: true })
          rmSync(join(dir, '.kimi-code'), { recursive: true, force: true })
          put(FROM, skill('1.13.1'))
          mkdirSync(join(dir, dirname(TO)), { recursive: true })
          makeLink()
          const moves = moveLegacyToolRoots(dir, {
            timing: 'before-generation',
            dryRun,
            table: TABLE,
          })
          expect({ dryRun, entries: moves[0]!.entries }).toEqual({
            dryRun,
            entries: [{ path: FROM, outcome: 'preserved-linked', to: TO }],
          })
          expect([moves[0]!.keptInPlace, moves[0]!.linkedInPlace]).toEqual([0, 1])
          expect(legacyMoveLines(moves, dryRun)).toEqual([LINKED_LINE])
          expect(read(FROM)).toBe(skill('1.13.1'))
          expect(read(TO)).toBe(skill('1.13.1'))
        }
      },
    )
  }

  test.skipIf(process.platform === 'win32')(
    'a destination link that leads back to the legacy copy moves nothing and keeps it',
    () => {
      put(FROM, skill('1.13.1'))
      mkdirSync(join(dir, dirname(TO)), { recursive: true })
      symlinkSync(join(dir, FROM), join(dir, TO))
      for (const dryRun of [true, false]) {
        const moves = moveLegacyToolRoots(dir, {
          timing: 'before-generation',
          dryRun,
          table: TABLE,
        })
        expect({ dryRun, moves }).toEqual({ dryRun, moves: [] })
        expect(read(FROM)).toBe(skill('1.13.1'))
        expect(read(TO)).toBe(skill('1.13.1'))
      }
    },
  )

  test('two links in one root are counted together', () => {
    const moves = [
      {
        toolId: 'kimi',
        from: '.kimi',
        to: '.kimi-code',
        needsConsent: false,
        skillDirs: 0,
        commandFiles: 0,
        keptInPlace: 0,
        linkedInPlace: 2,
        released: [],
        declined: false,
        entries: [],
      },
    ]
    expect(legacyMoveLines(moves, false)).toEqual([
      'Left 2 files in .kimi/ whose copies in .kimi-code/ are links, so they were not deleted. ' +
        'Check where each link leads, then delete the .kimi/ copies by hand.',
    ])
  })

  test('a legacy root symlinked to the current one is never treated as a duplicate', () => {
    put('.kimi-code/skills/openspec-propose/SKILL.md', skill('1.13.1'))
    symlinkSync(join(dir, '.kimi-code'), join(dir, '.kimi'))
    expect(
      moveLegacyToolRoots(dir, { timing: 'before-generation', dryRun: false, table: TABLE }),
    ).toEqual([])
    expect(read('.kimi-code/skills/openspec-propose/SKILL.md')).toBe(skill('1.13.1'))
  })

  test('after generation, a file moves only once cospec emitted its replacement', () => {
    put('.agent/skills/openspec-propose/SKILL.md', skill('1.13.1'))
    put('.agent/skills/openspec-explore/SKILL.md', skill('1.13.1', '', 'openspec-explore'))
    put('.agent/workflows/opsx-propose.md', OPSX_PROPOSE)
    put('.agent/workflows/opsx-explore.md', OPSX_EXPLORE)
    const emitted = new Set([
      '.agents/skills/cospec-propose/SKILL.md',
      '.agents/workflows/cospec-propose.md',
    ])
    const before = moveLegacyToolRoots(dir, {
      timing: 'before-generation',
      toolIds: ['antigravity'],
      dryRun: false,
      table: TABLE,
    })
    expect(before).toEqual([])
    const [move] = moveLegacyToolRoots(dir, {
      timing: 'after-generation',
      toolIds: ['antigravity'],
      emitted,
      dryRun: false,
      table: TABLE,
    })
    expect([move!.skillDirs, move!.commandFiles]).toEqual([1, 1])
    expect(has('.agents/skills/openspec-propose/SKILL.md')).toBe(true)
    expect(has('.agents/workflows/opsx-propose.md')).toBe(true)
    expect(has('.agent/skills/openspec-explore/SKILL.md')).toBe(true)
    expect(has('.agent/workflows/opsx-explore.md')).toBe(true)
  })

  // `init` applies the roots needing no consent first, whatever is selected, then the selected
  // tools' roots needing consent. The second call never handles a root the first did, so a copy it
  // kept is reported once.
  test('consentOnly: a root needing no consent is left to the call without a tool list', () => {
    put('.kimi/skills/openspec-propose/SKILL.md', skill('1.13.1', 'Mine.\n'))
    put('.kimi-code/skills/openspec-propose/SKILL.md', skill('1.13.1'))
    put('.windsurf/workflows/opsx-apply.md', OPSX_APPLY)
    const first = moveLegacyToolRoots(dir, {
      timing: 'before-generation',
      dryRun: false,
      table: TABLE,
    })
    expect(first.map((m) => [m.toolId, m.keptInPlace])).toEqual([['kimi', 1]])
    const second = moveLegacyToolRoots(dir, {
      timing: 'before-generation',
      toolIds: ['kimi', 'devin'],
      consentOnly: true,
      dryRun: false,
      table: TABLE,
    })
    expect(second.map((m) => [m.toolId, m.commandFiles, m.keptInPlace])).toEqual([['devin', 1, 0]])
    expect(
      legacyMoveLines([...first, ...second], false).filter((l) => l.includes('.kimi/')),
    ).toEqual([
      'Left 1 file in .kimi/ that differs from the copy in .kimi-code/. Nothing was overwritten — compare the two and delete the .kimi/ copy once you have kept anything you customized.',
    ])
    expect(has('.devin/workflows/opsx-apply.md')).toBe(true)
  })

  test('a tool not in the list is left alone', () => {
    put('.windsurf/workflows/opsx-apply.md', OPSX_APPLY)
    expect(
      moveLegacyToolRoots(dir, {
        timing: 'before-generation',
        toolIds: ['kimi'],
        dryRun: false,
        table: TABLE,
      }),
    ).toEqual([])
  })
})

describe('the equal-drop of a real run goes through the one deleter', () => {
  const real = (
    onFailure?: (relpath: string, error: unknown) => void,
    table = TABLE,
  ): ReturnType<typeof moveLegacyToolRoots> =>
    moveLegacyToolRoots(dir, { timing: 'before-generation', dryRun: false, table, onFailure })

  test('an equal copy at a root no release wrote is kept, and reported as kept in place', () => {
    const table = [
      row('zed-fork', {
        skillsDir: '.fork-skills',
        legacyToolRoots: [{ root: '.fork-old', needsConsent: false }],
        detectionPaths: ['.fork-skills', '.fork-old'],
      }),
    ]
    put('.fork-old/skills/openspec-propose/SKILL.md', skill('1.13.1'))
    put('.fork-skills/skills/openspec-propose/SKILL.md', skill('1.13.1'))
    const [move] = real(undefined, table)
    expect(move!.entries).toEqual([
      {
        path: '.fork-old/skills/openspec-propose/SKILL.md',
        outcome: 'preserved-modified',
        to: '.fork-skills/skills/openspec-propose/SKILL.md',
      },
    ])
    expect(move!.keptInPlace).toBe(1)
    expect(has('.fork-old/skills/openspec-propose/SKILL.md')).toBe(true)
  })

  test('two copies that differ only in bytes a lenient reading would merge are both kept', () => {
    const bytes = (tail: number): Buffer =>
      Buffer.concat([Buffer.from(skill('1.13.1'), 'utf8'), Buffer.from([0xff, tail])])
    mkdirSync(join(dir, '.kimi/skills/openspec-propose'), { recursive: true })
    mkdirSync(join(dir, '.kimi-code/skills/openspec-propose'), { recursive: true })
    writeFileSync(join(dir, '.kimi/skills/openspec-propose/SKILL.md'), bytes(0xfe))
    writeFileSync(join(dir, '.kimi-code/skills/openspec-propose/SKILL.md'), bytes(0xfd))
    const [move] = real()
    expect(move!.entries.map((e) => e.outcome)).toEqual(['preserved-modified'])
    expect(has('.kimi/skills/openspec-propose/SKILL.md')).toBe(true)
  })

  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'a copy that cannot be deleted is recorded and stays, and without a recorder it propagates',
    () => {
      put('.kimi/skills/openspec-propose/SKILL.md', skill('1.13.1'))
      put('.kimi-code/skills/openspec-propose/SKILL.md', skill('1.13.1'))
      const folder = join(dir, '.kimi/skills/openspec-propose')
      chmodSync(folder, 0o555)
      try {
        const recorded: [string, string][] = []
        const moves = real((relpath, error) => {
          const message = isolatedWriteFailure(error)
          if (message === undefined) throw error
          recorded.push([relpath, message])
        })
        expect(recorded.map(([path]) => path)).toEqual(['.kimi/skills/openspec-propose/SKILL.md'])
        expect(recorded[0]![1]).toContain('EACCES')
        expect(moves.flatMap((m) => m.entries)).toEqual([])
        expect(has('.kimi/skills/openspec-propose/SKILL.md')).toBe(true)
        expect(() => real()).toThrow(/EACCES/)
      } finally {
        chmodSync(folder, 0o755)
      }
    },
  )
})

describe('update consent', () => {
  test('asked only on a terminal, without --json and without --force', () => {
    const base = { stdinIsTTY: true, stdoutIsTTY: true, json: false, force: false }
    expect(canAskLegacyConsent(base)).toBe(true)
    expect(canAskLegacyConsent({ ...base, stdinIsTTY: false })).toBe(false)
    expect(canAskLegacyConsent({ ...base, stdoutIsTTY: false })).toBe(false)
    expect(canAskLegacyConsent({ ...base, json: true })).toBe(false)
    expect(canAskLegacyConsent({ ...base, force: true })).toBe(false)
  })

  test('"no" leaves .windsurf in place and reports it', () => {
    put('.windsurf/workflows/opsx-apply.md', OPSX_APPLY)
    const asked: string[] = []
    const moves = consentLegacyMoves(dir, {
      interactive: true,
      ask: (question) => {
        asked.push(question)
        return false
      },
      table: TABLE,
    })
    expect(asked).toEqual(['Move 1 command from .windsurf/ to .devin/?'])
    expect(has('.windsurf/workflows/opsx-apply.md')).toBe(true)
    expect(moves[0]!.declined).toBe(true)
    expect(moves[0]!.entries).toEqual([
      {
        path: '.windsurf/workflows/opsx-apply.md',
        outcome: 'declined',
        to: '.devin/workflows/opsx-apply.md',
      },
    ])
    expect(legacyMoveLines(moves, false)).toEqual([
      'Left in place: 1 command in .windsurf/ stays where it is until you move it. ' +
        'You will be asked again next run.',
    ])
  })

  test('without a terminal it moves without asking', () => {
    put('.windsurf/workflows/opsx-apply.md', OPSX_APPLY)
    const moves = consentLegacyMoves(dir, {
      interactive: false,
      ask: () => {
        throw new Error('must not ask')
      },
      table: TABLE,
    })
    expect(has('.devin/workflows/opsx-apply.md')).toBe(true)
    expect(legacyMoveLines(moves, false)).toEqual(['Migrated 1 command: .windsurf → .devin'])
  })
})

// S17: a copy a legacy-root move leaves behind is judged as a leftover at its own path, and its
// equal-drop deletes it, so every file a move looks at, where it was and where it goes, must be
// a path a release wrote. Read from the shipped table through the move's own enumeration.
describe('every file a legacy-root move looks at is a released path', () => {
  const files = (HARNESS_TABLE as readonly HarnessAdapter[]).flatMap((r) =>
    (r.legacyToolRoots ?? [])
      .filter((legacy) => legacy.root !== r.skillsDir)
      .flatMap((legacy) => legacyMoveFiles(r, legacy.root)),
  )

  test('its sources and destinations, every row of the shipped table', () => {
    expect(files.length).toBeGreaterThan(0)
    expect(files.filter((f) => !isReleasedPath(f.from)).map((f) => f.from)).toEqual([])
    expect(files.filter((f) => !isReleasedPath(f.to)).map((f) => f.to)).toEqual([])
  })

  test('the move looks at exactly those files', () => {
    for (const f of files) put(f.from, 'x\n')
    const emitted = new Set(files.map((f) => f.replacement))
    const looked = [
      ...moveLegacyToolRoots(dir, { timing: 'before-generation', dryRun: true }),
      ...moveLegacyToolRoots(dir, { timing: 'after-generation', dryRun: true, emitted }),
    ].flatMap((m) => m.entries.map((e) => e.path))
    expect(looked.toSorted()).toEqual(files.map((f) => f.from).toSorted())
  })
})

// The destination decides whether a file is the same, so a source or a destination that cannot be
// read stays and is listed against its own path, on every platform: never moved or dropped on a
// guess (unreadable-managed-files design D9). A source with no destination moves without a read.
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'moveLegacyToolRoots with a file it cannot read',
  () => {
    const restore: (() => void)[] = []
    afterEach(() => {
      for (const undo of restore.splice(0).toReversed()) undo()
    })
    const lock = (rel: string, back = 0o644): void => {
      chmodSync(join(dir, rel), 0)
      // The file may have moved by the time the test ends.
      restore.push(() => {
        if (existsSync(join(dir, rel))) chmodSync(join(dir, rel), back)
      })
    }
    const source = '.kimi/skills/openspec-propose/SKILL.md'
    const destination = '.kimi-code/skills/openspec-propose/SKILL.md'
    const move = (failures: [string, string][]) =>
      moveLegacyToolRoots(dir, {
        timing: 'before-generation',
        dryRun: false,
        table: TABLE,
        onFailure: (path, error) => failures.push([path, (error as NodeJS.ErrnoException).code!]),
      })

    test('an unreadable source with a destination stays and is listed against the source', () => {
      put(source, skill('1.13.1'))
      put(destination, skill('1.13.1'))
      lock(source)
      const failures: [string, string][] = []
      expect(move(failures)).toEqual([])
      expect(failures).toEqual([[source, 'EACCES']])
      expect(has(source)).toBe(true)
      expect(has(destination)).toBe(true)
    })

    test('an unreadable destination is listed against the destination, and the source stays', () => {
      put(source, skill('1.13.1'))
      put(destination, skill('1.13.1'))
      lock(destination)
      const failures: [string, string][] = []
      expect(move(failures)).toEqual([])
      expect(failures).toEqual([[destination, 'EACCES']])
      expect(has(source)).toBe(true)
    })

    test('a directory where the destination belongs is listed with EISDIR', () => {
      put(source, skill('1.13.1'))
      mkdirSync(join(dir, destination), { recursive: true })
      const failures: [string, string][] = []
      expect(move(failures)).toEqual([])
      expect(failures).toEqual([[destination, 'EISDIR']])
      expect(has(source)).toBe(true)
    })

    test('an unreadable source with no destination moves, as the binary renames it', () => {
      put(source, skill('1.13.1'))
      lock(source)
      const failures: [string, string][] = []
      const moves = move(failures)
      expect(failures).toEqual([])
      expect(moves.map((m) => m.entries.map((e) => e.outcome))).toEqual([['moved']])
      expect(has(destination)).toBe(true)
    })

    test('the consent pass reads every root again, and records each file once', () => {
      put(source, skill('1.13.1'))
      put(destination, skill('1.13.1'))
      lock(source)
      const failures: [string, string][] = []
      consentLegacyMoves(dir, {
        interactive: false,
        ask: () => true,
        table: TABLE,
        onFailure: (path, error) => failures.push([path, (error as NodeJS.ErrnoException).code!]),
      })
      expect(failures.map(([path]) => path)).toEqual([source])
    })

    // One file under two names moves nothing, readable or not, on every platform: macOS cannot take
    // the real path of a mode 000 file, so the same-file check takes the folder's real path instead
    // of failing (or of reading the file, which would list it).
    test('a legacy root that links to the current one moves nothing for an unreadable file', () => {
      put(destination, skill('1.13.1'))
      symlinkSync(join(dir, '.kimi-code'), join(dir, '.kimi'))
      lock(destination)
      for (const dryRun of [true, false]) {
        const failures: [string, string][] = []
        const moves = moveLegacyToolRoots(dir, {
          timing: 'before-generation',
          dryRun,
          table: TABLE,
          onFailure: (path, error) => failures.push([path, (error as NodeJS.ErrnoException).code!]),
        })
        expect({ dryRun, moves, failures }).toEqual({ dryRun, moves: [], failures: [] })
      }
      chmodSync(join(dir, destination), 0o644)
      expect(read(destination)).toBe(skill('1.13.1'))
    })

    test('a destination that links back to an unreadable copy moves nothing and lists nothing', () => {
      put(source, skill('1.13.1'))
      mkdirSync(join(dir, dirname(destination)), { recursive: true })
      symlinkSync(join(dir, source), join(dir, destination))
      lock(source)
      const failures: [string, string][] = []
      const moves = move(failures)
      // The link cannot be resolved through a file of mode 000 on macOS, so the containment check
      // passes it over there (a line on stderr); elsewhere the two names are one file. Either way
      // nothing moves and nothing is read.
      expect(moves.flatMap((m) => m.entries)).toEqual([])
      expect(failures).toEqual([])
      expect(has(source)).toBe(true)
    })

    // edit-aware-leftover-cleanup's last fix keeps such a copy as a leftover; the move, before it,
    // must not end on it either (`2a88b9d` ends `init` and `update` on `realpath` on macOS).
    test('a destination folder that links back to an unreadable copy moves nothing and lists nothing', () => {
      put(source, skill('1.13.1'))
      mkdirSync(join(dir, dirname(dirname(destination))), { recursive: true })
      symlinkSync(join(dir, dirname(source)), join(dir, dirname(destination)))
      lock(source)
      for (const dryRun of [true, false]) {
        const failures: [string, string][] = []
        const moves = moveLegacyToolRoots(dir, {
          timing: 'before-generation',
          dryRun,
          table: TABLE,
          onFailure: (path, error) => failures.push([path, (error as NodeJS.ErrnoException).code!]),
        })
        expect({ dryRun, entries: moves.flatMap((m) => m.entries), failures }).toEqual({
          dryRun,
          entries: [],
          failures: [],
        })
      }
      chmodSync(join(dir, source), 0o644)
      expect(read(source)).toBe(skill('1.13.1'))
    })

    test('without a recorder the error propagates, as it always did', () => {
      put(source, skill('1.13.1'))
      put(destination, skill('1.13.1'))
      lock(source)
      expect(() =>
        moveLegacyToolRoots(dir, { timing: 'before-generation', dryRun: false, table: TABLE }),
      ).toThrow(/EACCES/)
    })

    // Design D13: a source a directory nothing may search hides was "not there" to the floor's
    // `existsSync`. It moves nothing, fails nothing, and is noted as not measured, in a plan, a run
    // and the consent pass alike; the other files still move.
    for (const [what, hide] of [
      ['its own folder', '.kimi/skills/openspec-propose'],
      ['the legacy root', '.kimi'],
    ] as const) {
      test(`a source hidden by ${what} is not measured`, () => {
        put(source, skill('1.13.1'))
        if (hide !== '.kimi') put('.kimi/skills/openspec-explore/SKILL.md', skill('1.13.1'))
        lock(hide, 0o755)
        for (const dryRun of [true, false]) {
          const failures: [string, string][] = []
          const reads = new ReadFailures()
          const moves = moveLegacyToolRoots(dir, {
            timing: 'before-generation',
            dryRun,
            table: TABLE,
            reads,
            onFailure: (path, error) =>
              failures.push([path, (error as NodeJS.ErrnoException).code!]),
          })
          // A run still tries to remove the emptied root, and a root it cannot list fails that
          // cleanup, as the floor's run did (its exit code is the floor's): nothing new.
          expect(failures).toEqual(hide === '.kimi' && !dryRun ? [['.kimi', 'EACCES']] : [])
          expect(reads.entries()).toEqual([])
          expect(reads.unmeasured().map((u) => u.path)).toEqual([hide])
          expect(moves.flatMap((m) => m.entries.map((e) => e.path))).toEqual(
            hide === '.kimi' ? [] : ['.kimi/skills/openspec-explore/SKILL.md'],
          )
        }
        expect(has(destination)).toBe(false)
        const reads = new ReadFailures()
        consentLegacyMoves(dir, { interactive: false, ask: () => true, table: TABLE, reads })
        expect(reads.unmeasured().map((u) => u.path)).toEqual([hide])
      })
    }
  },
)

// A copy kept because it differs from the destination is often an unedited file from an older
// OpenSpec release, which `cospec init --remove-opsx` deletes: comparing by hand is the wrong
// advice for those (change codex-link-self-delete). A group with an edited copy keeps the line.
describe('the line for copies kept because they differ', () => {
  const COPY = '.kimi/skills/openspec-propose/SKILL.md'
  const DEST = '.kimi-code/skills/openspec-propose/SKILL.md'
  const COPY2 = '.kimi/skills/openspec-explore/SKILL.md'
  const DEST2 = '.kimi-code/skills/openspec-explore/SKILL.md'
  const COMPARE =
    'Nothing was overwritten — compare the two and delete the .kimi/ copy once you have kept ' +
    'anything you customized.'

  for (const dryRun of [false, true]) {
    const mode = dryRun ? ' (plan)' : ''
    test(`one unedited release copy points at --remove-opsx${mode}`, () => {
      put(COPY, skill('1.13.1'))
      put(DEST, '# customised\n')
      const moves = moveLegacyToolRoots(dir, { timing: 'before-generation', dryRun, table: TABLE })
      expect(moves[0]!.released).toEqual([COPY])
      expect(legacyMoveLines(moves, dryRun)).toEqual([
        'Left 1 file in .kimi/ that differs from the copy in .kimi-code/. It is an unedited ' +
          'file from an older OpenSpec release: cospec init --remove-opsx deletes it.',
      ])
      expect(read(COPY)).toBe(skill('1.13.1'))
    })

    test(`two unedited release copies, the plural${mode}`, () => {
      put(COPY, skill('1.13.1'))
      put(COPY2, skill('1.13.1', '', 'openspec-explore'))
      put(DEST, '# customised\n')
      put(DEST2, '# customised\n')
      const moves = moveLegacyToolRoots(dir, { timing: 'before-generation', dryRun, table: TABLE })
      expect(legacyMoveLines(moves, dryRun)).toEqual([
        'Left 2 files in .kimi/ that differ from the copy in .kimi-code/. They are unedited ' +
          'files from an older OpenSpec release: cospec init --remove-opsx deletes them.',
      ])
    })

    test(`only a copy the leftover classification lists as removable is marked${mode}`, () => {
      put(COPY, skill('1.13.1'))
      put(DEST, '# customised\n')
      const moves = moveLegacyToolRoots(dir, { timing: 'before-generation', dryRun, table: TABLE })
      expect(legacyMoveLines(withRemovableReleased(moves, new Set()), dryRun)).toEqual([
        `Left 1 file in .kimi/ that differs from the copy in .kimi-code/. ${COMPARE}`,
      ])
      expect(legacyMoveLines(withRemovableReleased(moves, new Set([COPY])), dryRun)).toEqual(
        legacyMoveLines(moves, dryRun),
      )
    })

    test(`an edited copy in the group keeps the compare line${mode}`, () => {
      put(COPY, skill('1.13.1'))
      put(COPY2, skill('1.13.1', 'Mine.\n', 'openspec-explore'))
      put(DEST, '# customised\n')
      put(DEST2, '# customised\n')
      const moves = moveLegacyToolRoots(dir, { timing: 'before-generation', dryRun, table: TABLE })
      expect(moves[0]!.released).toEqual([COPY])
      expect(legacyMoveLines(moves, dryRun)).toEqual([
        `Left 2 files in .kimi/ that differ from the copy in .kimi-code/. ${COMPARE}`,
      ])
    })
  }
})

// A link loop on a move's path is a loop, never "outside this project" (change
// codex-link-self-delete); a link out of the project keeps its note.
describe.skipIf(process.platform === 'win32')('a legacy move skipped for a link', () => {
  const COPY = '.kimi/skills/openspec-propose/SKILL.md'
  const notes = (fn: () => void): string => {
    const out: string[] = []
    const write = process.stderr.write.bind(process.stderr)
    process.stderr.write = ((chunk: string | Uint8Array) => {
      out.push(String(chunk))
      return true
    }) as typeof process.stderr.write
    try {
      fn()
    } finally {
      process.stderr.write = write
    }
    return out.join('')
  }

  for (const dryRun of [false, true]) {
    test(`a looping destination folder says it loops${dryRun ? ' (plan)' : ''}`, () => {
      put(COPY, skill('1.13.1'))
      mkdirSync(join(dir, '.kimi-code/skills'), { recursive: true })
      symlinkSync('openspec-propose', join(dir, '.kimi-code/skills/openspec-propose'))
      const said = notes(() =>
        moveLegacyToolRoots(dir, { timing: 'before-generation', dryRun, table: TABLE }),
      )
      expect(said).toBe(
        `cospec: skipping legacy ${COPY} migration because ` +
          '.kimi-code/skills/openspec-propose/SKILL.md is, or runs through, a link loop\n',
      )
      expect(read(COPY)).toBe(skill('1.13.1'))
    })
  }

  test('a looping new root says it loops', () => {
    put(COPY, skill('1.13.1'))
    symlinkSync('.kimi-code', join(dir, '.kimi-code'))
    const said = notes(() =>
      moveLegacyToolRoots(dir, { timing: 'before-generation', dryRun: false, table: TABLE }),
    )
    expect(said).toBe(
      'cospec: skipping legacy .kimi/ migration because .kimi-code is, or runs through, a link loop\n',
    )
  })

  test('a destination out of the project keeps its note', () => {
    put(COPY, skill('1.13.1'))
    const outside = mkdtempSync(join(tmpdir(), 'cospec-legacy-outside-'))
    try {
      mkdirSync(join(dir, '.kimi-code/skills'), { recursive: true })
      symlinkSync(outside, join(dir, '.kimi-code/skills/openspec-propose'))
      const said = notes(() =>
        moveLegacyToolRoots(dir, { timing: 'before-generation', dryRun: false, table: TABLE }),
      )
      expect(said).toBe(
        `cospec: skipping legacy ${COPY} migration because it resolves outside this project\n`,
      )
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

// What `cospec init --remove-opsx` deletes is what the leftover classification lists as removable
// (change codex-link-self-delete): a plain release copy is, one reached through a link is not, and
// none is while a failed read stops the project's removals.
describe.skipIf(process.platform === 'win32')('removableProjectFiles', () => {
  const COPY = '.kimi/skills/openspec-propose/SKILL.md'
  const removable = (): Set<string> =>
    removableProjectFiles(classifyLeftovers(dir, { homeRows: [], unreadable: [] }))

  test('a plain release copy is removable', () => {
    put(COPY, skill('1.13.1'))
    expect(removable()).toEqual(new Set([COPY]))
  })

  test('a copy that is a link is not', () => {
    put('real.md', skill('1.13.1'))
    mkdirSync(join(dir, dirname(COPY)), { recursive: true })
    symlinkSync('../../../real.md', join(dir, COPY))
    expect(removable()).toEqual(new Set())
  })

  test('a copy under a linked skill folder is not', () => {
    put('realdir/SKILL.md', skill('1.13.1'))
    mkdirSync(join(dir, '.kimi/skills'), { recursive: true })
    symlinkSync('../../realdir', join(dir, dirname(COPY)))
    expect(removable()).toEqual(new Set())
  })

  test('none while a failed read stops the removals', () => {
    expect(
      removableProjectFiles({
        removable: [{ scope: 'project', path: COPY, kind: 'file', rule: 'released-file' }],
        kept: [],
        stopped: { project: true, home: false },
      }),
    ).toEqual(new Set())
  })
})

/** A failure recorder for a move, and what it recorded. */
const failures = (): { failed: string[]; onFailure: (path: string) => void } => {
  const failed: string[] = []
  return { failed, onFailure: (path) => failed.push(path) }
}

// A link where a move prunes an emptied folder is no folder to remove, wherever it leads (change
// codex-link-self-delete): it stays, and nothing fails. On the floor `rmdir` met the link and the
// run failed with ENOTDIR.
describe.skipIf(process.platform === 'win32')('a link where an emptied folder is pruned', () => {
  const COPY = '.kimi/skills/openspec-propose/SKILL.md'

  for (const [what, target] of [
    ['an empty folder', (): string => (mkdirSync(join(dir, 'empty')), '../empty')],
    [
      'an empty folder out of the project',
      (): string => mkdtempSync(join(tmpdir(), 'cospec-legacy-empty-')),
    ],
  ] as const) {
    test(`.kimi/skills a link to ${what}: the link stays, nothing fails`, () => {
      mkdirSync(join(dir, '.kimi'))
      const to = target()
      symlinkSync(to, join(dir, '.kimi/skills'))
      const { failed, onFailure } = failures()
      try {
        moveLegacyToolRoots(dir, {
          timing: 'before-generation',
          dryRun: false,
          table: TABLE,
          onFailure,
        })
        expect(failed).toEqual([])
        expect(lstatSync(join(dir, '.kimi/skills')).isSymbolicLink()).toBe(true)
        expect(existsSync(join(dir, '.kimi/skills'))).toBe(true)
      } finally {
        if (to.startsWith('/')) rmSync(to, { recursive: true, force: true })
      }
    })
  }

  test('a skill moved out of a linked skill folder: the link and its emptied folder stay', () => {
    put('realdir/SKILL.md', skill('1.13.1'))
    mkdirSync(join(dir, '.kimi/skills'), { recursive: true })
    symlinkSync('../../realdir', join(dir, dirname(COPY)))
    const { failed, onFailure } = failures()
    const moves = moveLegacyToolRoots(dir, {
      timing: 'before-generation',
      dryRun: false,
      table: TABLE,
      onFailure,
    })
    expect(failed).toEqual([])
    expect(moves[0]!.entries).toEqual([
      { path: COPY, outcome: 'moved', to: '.kimi-code/skills/openspec-propose/SKILL.md' },
    ])
    expect(read('.kimi-code/skills/openspec-propose/SKILL.md')).toBe(skill('1.13.1'))
    expect(lstatSync(join(dir, dirname(COPY))).isSymbolicLink()).toBe(true)
    expect(existsSync(join(dir, 'realdir'))).toBe(true)
  })

  test('a link to a folder that is not empty stays, as it did', () => {
    put('full/keep.txt', 'keep\n')
    mkdirSync(join(dir, '.kimi'))
    symlinkSync('../full', join(dir, '.kimi/skills'))
    const { failed, onFailure } = failures()
    moveLegacyToolRoots(dir, {
      timing: 'before-generation',
      dryRun: false,
      table: TABLE,
      onFailure,
    })
    expect(failed).toEqual([])
    expect(read('.kimi/skills/keep.txt')).toBe('keep\n')
  })
})
