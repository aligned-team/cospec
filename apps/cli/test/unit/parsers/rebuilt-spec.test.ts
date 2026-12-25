import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseDeltaSpec } from '../../../src/core/deltas.ts'
import {
  describeUnaccountedContent,
  findRequirementSplits,
  rebuildSpec,
  validateRebuiltSpec,
} from '../../../src/core/rebuilt-spec.ts'
import { openspecPackageDir } from '../../fixtures/openspec-package.ts'

const LIVING = `# X Specification

## Purpose

Real purpose.

## Requirements

### Requirement: Existing

The system SHALL exist.

#### Scenario: s

- **WHEN** a
- **THEN** b
`

const rebuiltAgainst = (delta: string, living: string | undefined) =>
  rebuildSpec({
    capability: 'x',
    changeName: 'c',
    living,
    deltaText: delta,
    delta: parseDeltaSpec(delta, 'specs/x/spec.md', 'x'),
  })
const rebuildAgainst = (delta: string, living: string | undefined) =>
  rebuiltAgainst(delta, living)?.lines
const rebuild = (delta: string) => rebuildAgainst(delta, LIVING)

const ADD =
  '## ADDED Requirements\n\n### Requirement: New\n\nThe system SHALL be new.\n\n#### Scenario: n\n\n- **WHEN** c\n- **THEN** d\n'

describe('rebuildSpec', () => {
  test('appends an ADDED block after the living ones, each line tagged with its source', () => {
    const lines = rebuild(ADD)!
    expect(lines.map((l) => l.text).join('\n')).toBe(
      `${LIVING.trimEnd()}\n\n${ADD.slice(23).trimEnd()}`,
    )
    const header = lines.find((l) => l.text === '### Requirement: New')
    expect(header?.origin).toEqual({ source: 'delta', line: 3 })
    expect(lines.find((l) => l.text === '### Requirement: Existing')?.origin).toEqual({
      source: 'living',
      line: 9,
    })
  })

  test('a RENAMED rewrites the header in place and keeps the living line', () => {
    const lines = rebuild(
      '## RENAMED Requirements\n\n- FROM: `### Requirement: Existing`\n- TO: `### Requirement: Renamed`\n',
    )!
    expect(lines.find((l) => l.text === '### Requirement: Renamed')?.origin).toEqual({
      source: 'living',
      line: 9,
    })
  })

  test('every refusal before the rebuild answers undefined', () => {
    const modMissing = ADD.replace('ADDED', 'MODIFIED').replace('New', 'Missing')
    expect(rebuild(modMissing)).toBeUndefined()
    expect(rebuildAgainst(modMissing, undefined)).toBeUndefined()
    expect(rebuild(`${ADD}\n${ADD.slice(23)}`)).toBeUndefined()
    expect(rebuild(ADD.replace('New', 'Existing'))).toBeUndefined()
    expect(rebuild('## ADDED Requirements\n')).toBeUndefined()
    expect(rebuildAgainst(ADD, `${LIVING}\n## ADDED Requirements\n`)).toBeUndefined()
  })

  test('a new capability starts from the skeleton, carrying a readable delta Purpose', () => {
    const lines = rebuildAgainst(`## Purpose\n\nGadgets do things.\n\n${ADD}`, undefined)!
    expect(lines.slice(0, 5).map((l) => l.text)).toEqual([
      '# x Specification',
      '',
      '## Purpose',
      'Gadgets do things.',
      '',
    ])
    expect(lines[3]?.origin).toEqual({ source: 'delta', line: 3 })
    const placeholder = rebuildAgainst(ADD, undefined)!
    expect(placeholder[3]?.text).toBe(
      'TBD - created by archiving change c. Update Purpose after archive.',
    )
  })
})

const REMOVE_EXISTING = '## REMOVED Requirements\n\n### Requirement: Existing\n'

describe('rebuildSpec: what the retirement decision reads', () => {
  test('counts only the REMOVED ops that deleted a block', () => {
    const removed = rebuiltAgainst(REMOVE_EXISTING, LIVING)!
    expect(removed.removed).toBe(1)
    expect(removed.noRequirementBlocks).toBe(true)
    expect(removed.unaccountedContent).toEqual([])
    const absent = rebuiltAgainst(REMOVE_EXISTING.replace('Existing', 'Absent'), LIVING)!
    expect(absent.removed).toBe(0)
    expect(absent.noRequirementBlocks).toBe(false)
  })

  test("the audit names what sits outside the title, Purpose and each block's own parts", () => {
    const living = LIVING.replace(
      '## Requirements\n',
      '## Glossary\n\nTerms.\n\n## Requirements\n\nIntro.\n',
    ).concat('\nA note below the scenarios.\n\n<!-- aside -->\n\n## Notes\n\nTrailing.\n')
    expect(rebuiltAgainst(REMOVE_EXISTING, living)!.unaccountedContent).toEqual([
      '## Glossary',
      'Terms.',
      'Intro.',
      '## Notes',
      'Trailing.',
      'A note below the scenarios.',
      '<!-- aside -->',
    ])
  })

  test("a wrapped scenario bullet, a + bullet and a fenced example are the block's own", () => {
    const living = LIVING.replace(
      '- **WHEN** a\n',
      '+ **WHEN** a caller asks for something that\n  wraps\n',
    ).replace(
      'The system SHALL exist.\n',
      'The system SHALL exist.\n\n```md\n### Requirement: Fenced\n```\n',
    )
    expect(rebuiltAgainst(REMOVE_EXISTING, living)!.unaccountedContent).toEqual([])
  })

  test('a heading inside a block, and a setext Purpose sibling, are named', () => {
    const living = LIVING.replace('Real purpose.\n', 'Real purpose.\n\nScope\n-----\n').concat(
      '\n###   \n\ntext\n',
    )
    expect(rebuiltAgainst(REMOVE_EXISTING, living)!.unaccountedContent).toEqual([
      'Scope',
      '###',
      'text',
    ])
  })

  test('with no ## Requirements the whole spec is read as the part above it', () => {
    const living = '# X Specification\n\n## Purpose\n\nReal purpose.\n\n## Notes\n\nMore.\n'
    const result = rebuiltAgainst(REMOVE_EXISTING, living)!
    expect(result.removed).toBe(0)
    expect(result.unaccountedContent).toEqual(['## Notes', 'More.'])
  })
})

describe('describeUnaccountedContent', () => {
  test('quotes three lines, counts the rest, and makes control characters safe', () => {
    expect(describeUnaccountedContent(['a', 'b\u001b', 'c', 'd', 'e'])).toBe(
      '"a", "b?", "c", and 2 more line(s)',
    )
    expect(describeUnaccountedContent(['x'.repeat(201)])).toBe(`"${'x'.repeat(200)}\u2026"`)
  })
})

describe('validateRebuiltSpec', () => {
  const kinds = (text: string) => validateRebuiltSpec(text.split('\n')).map((i) => i.kind)

  test('a well-formed spec has no ERROR', () => {
    expect(kinds(LIVING)).toEqual([])
  })

  test('the Purpose is checked first, and alone', () => {
    expect(kinds(LIVING.replace('Real purpose.\n\n', ''))).toEqual(['no-purpose'])
  })

  test('every header under Requirements is a requirement that needs a scenario', () => {
    const found = validateRebuiltSpec(
      LIVING.replace('## Requirements\n\n', '## Requirements\n\n### Notes\n\n').split('\n'),
    )
    expect(found).toEqual([
      { kind: 'requirement', line: 8, header: '### Notes', noText: false, noScenario: true },
    ])
  })

  test('a fenced scenario is no scenario; a bodyless one is none either', () => {
    expect(kinds(LIVING.replace('#### Scenario: s', '```\n#### Scenario: s\n```'))).toEqual([
      'requirement',
    ])
    expect(kinds(LIVING.replace('- **WHEN** a\n- **THEN** b\n', ''))).toEqual(['requirement'])
  })

  test('a canonical requirement with no statement is its own ERROR', () => {
    expect(kinds(LIVING.replace('The system SHALL exist.\n\n', ''))).toEqual(['no-body'])
  })

  test('a blank-titled header with no statement is a requirement with no text', () => {
    const found = validateRebuiltSpec(
      LIVING.replace(
        '- **THEN** b\n',
        '- **THEN** b\n\n###   \n\n#### Scenario: t\n\n- **WHEN** c\n',
      ).split('\n'),
    )
    expect(found).toEqual([
      { kind: 'requirement', line: 17, header: '###', noText: true, noScenario: false },
    ])
  })

  test('the structure the archive refuses is reported too', () => {
    expect(
      kinds(
        `${LIVING}\n### Requirement: Existing\n\nThe system SHALL.\n\n#### Scenario: t\n\n- x\n`,
      ),
    ).toEqual(['structure'])
  })
})

describe('findRequirementSplits', () => {
  const SC = '#### Scenario: p\n\n- **WHEN** a\n- **THEN** b\n'
  const added = (body: string) =>
    `## ADDED Requirements\n\n### Requirement: New\n\nThe system SHALL be new.\n\n${body}`
  const splits = (delta: string, living: string | undefined = LIVING) => {
    const parsed = parseDeltaSpec(delta, 'specs/x/spec.md', 'x')
    const inSpec = findRequirementSplits(parsed, rebuiltAgainst(delta, living)?.lines)
    const alone = findRequirementSplits(parsed, undefined)
    // The block reads the same inside the rebuilt spec as inside one of its own.
    expect(alone.map((x) => [x.part.line, x.empty])).toEqual(
      inSpec.map((x) => [x.part.line, x.empty]),
    )
    return inSpec.map((x) => [x.part.line, x.empty])
  }

  test('a ##### child with a body is a scenario to the rebuilt spec’s parser', () => {
    expect(splits(added(`${SC}\n### Notes\n\n##### Sub\n\n- **WHEN** c\n`))).toEqual([])
    expect(splits(added(`##### Sub\n\n- **WHEN** c\n\n### Notes\n\n${SC}`))).toEqual([])
  })

  test('a piece with no child that has a body is split off', () => {
    expect(splits(added(`${SC}\n### Notes\n\n##### Sub\n`))).toEqual([[12, 'own']])
    expect(splits(added(`### Notes\n\n${SC}`))).toEqual([[7, 'head']])
    expect(splits(added(`${SC}\n###   \n\n${SC}`))).toEqual([[12, 'text']])
  })
})

// --- openspec 1.16.0 / 1.16.1: the pinned dist's own `buildUpdatedSpec` is the oracle ------------

interface BuiltSpec {
  rebuilt: string
}

/** The pinned dist's merge of `delta` into `living` (absent: a new capability), or its refusal. */
async function upstreamRebuild(
  delta: string,
  living: string | undefined,
): Promise<{ text: string } | { refused: string }> {
  const { buildUpdatedSpec } = (await import(
    join(openspecPackageDir(), 'dist/core/specs-apply.js')
  )) as {
    buildUpdatedSpec: (
      update: Record<string, string | boolean>,
      changeName: string,
      options?: { silent?: boolean },
    ) => Promise<BuiltSpec>
  }
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cospec-rebuild-')))
  try {
    mkdirSync(join(dir, 'change/x'), { recursive: true })
    mkdirSync(join(dir, 'main/x'), { recursive: true })
    writeFileSync(join(dir, 'change/x/spec.md'), delta)
    if (living !== undefined) writeFileSync(join(dir, 'main/x/spec.md'), living)
    const built = await buildUpdatedSpec(
      {
        id: 'x',
        source: join(dir, 'change/x/spec.md'),
        target: join(dir, 'main/x/spec.md'),
        sourceRoot: join(dir, 'change'),
        targetRoot: join(dir, 'main'),
      },
      'c',
      { silent: true },
    )
    return { text: built.rebuilt.replace(/\n$/, '') }
  } catch (error) {
    return { refused: (error as Error).message }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('rebuildSpec answers as the pinned dist (openspec 1.16.0 and 1.16.1)', () => {
  const MOD =
    '### Requirement: Existing\n\nThe system SHALL exist, quickly.\n\n#### Scenario: s\n\n- **WHEN** a\n- **THEN** b\n'
  const ORPHAN =
    '### Requirement: Old\n\nThe system SHALL linger.\n\n#### Scenario: o\n\n- **WHEN** a\n- **THEN** b\n'
  const closedLiving = LIVING.replace('## Purpose', '## Purpose ##').replace(
    '## Requirements',
    '## Requirements ##',
  )
  const PURPOSE =
    'Gadgets purpose that is long enough to clear the fifty character bar, said twice over.'

  /** [name, living (undefined: a new capability), delta, the dist refuses it] */
  const ROWS: [string, string | undefined, string, boolean][] = [
    [
      'a new capability carries a closed `## Purpose ##`',
      undefined,
      `## Purpose ##\n\n${PURPOSE}\n\n${ADD}`,
      false,
    ],
    [
      'a new capability carries a `## Purpose ###` with a tab',
      undefined,
      `## Purpose\t###\n\n${PURPOSE}\n\n${ADD}`,
      false,
    ],
    [
      'a closed Purpose and Requirements living spec takes a MODIFIED',
      closedLiving,
      `## MODIFIED Requirements\n\n${MOD}`,
      false,
    ],
    ['a closed Purpose and Requirements living spec takes an ADDED', closedLiving, ADD, false],
    [
      'a closed delta takes ADDED and MODIFIED',
      LIVING,
      `${ADD.replace('## ADDED Requirements', '## ADDED Requirements ##')}\n## MODIFIED Requirements ###\n\n${MOD}`,
      false,
    ],
    [
      'an inline triple-backtick line hides no later MODIFIED',
      LIVING,
      `${ADD}\n\`\`\`npm test\`\`\` must pass.\n\n## MODIFIED Requirements\n\n${MOD}`,
      false,
    ],
    [
      'a requirement under a prose section is dropped with a warning',
      LIVING,
      `${ADD}\n## Notes\n\n${ORPHAN}`,
      false,
    ],
    [
      'a requirement above the first section is dropped with a warning',
      LIVING,
      `${ORPHAN}\n${ADD}`,
      false,
    ],
    [
      'a requirement under `## constructor` is dropped with a warning',
      LIVING,
      `${ADD}\n## constructor\n\n${ORPHAN}`,
      false,
    ],
    [
      'a requirement under `## __proto__` is dropped with a warning',
      LIVING,
      `${ADD}\n## __proto__\n\n${ORPHAN}`,
      false,
    ],
    [
      'a requirement under `## DEPRECATED Requirements` is refused',
      LIVING,
      `${ADD}\n## DEPRECATED Requirements\n\n${ORPHAN}`,
      true,
    ],
    [
      'a requirement under `## DEPRECATED Requirements ##` is refused',
      LIVING,
      `${ADD}\n## DEPRECATED Requirements ##\n\n${ORPHAN}`,
      true,
    ],
    [
      'a requirement under `## Non-functional Requirements` is refused',
      LIVING,
      `${ADD}\n## Non-functional Requirements\n\n${ORPHAN}`,
      true,
    ],
    [
      'a requirement under a stray `## Requirements` is refused',
      LIVING,
      `${ADD}\n## Requirements\n\n${ORPHAN}`,
      true,
    ],
    [
      'a requirement under `## ADDED  Requirements` (two spaces) is refused',
      LIVING,
      `${ADD}\n## ADDED  Requirements\n\n${ORPHAN}`,
      true,
    ],
    [
      'a refused orphan is refused even where the delta holds nothing else',
      LIVING,
      `## DEPRECATED Requirements\n\n${ORPHAN}`,
      true,
    ],
  ]

  for (const [name, living, delta, refused] of ROWS)
    test(name, async () => {
      const theirs = await upstreamRebuild(delta, living)
      expect('refused' in theirs).toBe(refused)
      const ours = rebuildAgainst(delta, living)
      if ('refused' in theirs) expect(ours).toBeUndefined()
      else expect(ours?.map((l) => l.text).join('\n')).toBe(theirs.text)
    })
})
