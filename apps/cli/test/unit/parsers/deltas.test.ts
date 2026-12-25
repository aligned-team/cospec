import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import {
  buildCodeFenceMask,
  describeScenarioBalance,
  describeUnappliedContent,
  extractRequirementBody,
  findLivingStructureIssues,
  findScenarioDrops,
  findUnappliedContent,
  foldRequirementName,
  type LivingSpec,
  maskHtmlComments,
  normalizeBlockRaw,
  normalizeRequirementName,
  parseAdvisoryDelta,
  parseDeltaSpec,
  parseLivingSpec,
  scanDocument,
  scenarioDropMessage,
  scenarioNameFromHeader,
  type UnappliedContent,
} from '../../../src/core/deltas.ts'
import { openspecPackageDir } from '../../fixtures/openspec-package.ts'

describe('parseDeltaSpec', () => {
  test('parses an ADDED requirement with SHALL and a scenario', () => {
    const text = `## ADDED Requirements

### Requirement: Widget display

The system SHALL display widgets.

#### Scenario: Show widget

- **WHEN** open
- **THEN** shown
`
    const p = parseDeltaSpec(text, 'specs/widgets/spec.md', 'widgets')
    expect(p.headerPresent).toBe(true)
    expect(p.ops).toHaveLength(1)
    const op = p.ops[0]!
    expect(op.operation).toBe('ADDED')
    expect(op.name).toBe('Widget display')
    expect(op.hasShallMust).toBe(true)
    expect(op.scenarioCount).toBe(1)
  })

  test('tolerates a leading top-level heading before the ADDED section', () => {
    const text = `# Spec Delta

## ADDED Requirements

### Requirement: Widget display

The system SHALL display widgets.

#### Scenario: Show widget

- **WHEN** open
- **THEN** shown
`
    const p = parseDeltaSpec(text, 'specs/widgets/spec.md', 'widgets')
    expect(p.headerPresent).toBe(true)
    expect(p.ops).toHaveLength(1)
    expect(p.ops[0]!.operation).toBe('ADDED')
  })

  test('flags a 3-hashtag scenario heading as a depth issue', () => {
    const text = `## ADDED Requirements

### Requirement: X

The system MUST x.

### Scenario: bogus
`
    const p = parseDeltaSpec(text, 'specs/x/spec.md', 'x')
    expect(p.scenarioDepthIssues).toHaveLength(1)
    expect(p.scenarioDepthIssues[0]!.line).toBe(7)
  })

  test('parses REMOVED (bullet and plain), and RENAMED FROM/TO pairs', () => {
    const text = `## REMOVED Requirements

- \`### Requirement: Old thing\`

## RENAMED Requirements

- FROM: \`### Requirement: A\`
- TO: \`### Requirement: B\`
`
    const p = parseDeltaSpec(text, 'specs/x/spec.md', 'x')
    const removed = p.ops.find((o) => o.operation === 'REMOVED')
    expect(removed?.name).toBe('Old thing')
    const renamed = p.ops.find((o) => o.operation === 'RENAMED')
    expect(renamed?.fromName).toBe('A')
    expect(renamed?.toName).toBe('B')
  })

  test('reports a header present but with zero entries as an empty section', () => {
    const p = parseDeltaSpec('## ADDED Requirements\n\n(nothing)\n', 'specs/x/spec.md', 'x')
    expect(p.headerPresent).toBe(true)
    expect(p.ops).toHaveLength(0)
    expect(p.emptySections).toContain('ADDED')
  })

  test('no recognized header → headerPresent false', () => {
    const p = parseDeltaSpec('# just prose\n\nnothing here\n', 'specs/x/spec.md', 'x')
    expect(p.headerPresent).toBe(false)
    expect(p.ops).toHaveLength(0)
  })
})

describe('parseLivingSpec', () => {
  test('extracts requirement names, purpose text, and structural flags', () => {
    const text = `# Widgets Specification

## Purpose

Real purpose text.

## Requirements

### Requirement: Widget display

The system SHALL display widgets.
`
    const s = parseLivingSpec(text)
    expect(s.hasPurpose).toBe(true)
    expect(s.hasRequirements).toBe(true)
    expect(s.hasDeltaHeaders).toBe(false)
    expect(s.requirementNames.has('Widget display')).toBe(true)
    expect(s.purposeText).toBe('Real purpose text.')
  })

  test('flags delta headers appearing in a living spec', () => {
    const s = parseLivingSpec('## Purpose\n\nx\n\n## ADDED Requirements\n')
    expect(s.hasDeltaHeaders).toBe(true)
  })

  test('missing sections are reflected in the flags', () => {
    const s = parseLivingSpec('# Title\n\njust text\n')
    expect(s.hasPurpose).toBe(false)
    expect(s.hasRequirements).toBe(false)
  })

  test('counts scenarios per requirement', () => {
    const s = parseLivingSpec(`## Purpose

x

## Requirements

### Requirement: Widget rendering

The system SHALL render.

#### Scenario: a

- **WHEN** x
- **THEN** y

#### Scenario: b

- **WHEN** x
- **THEN** y

### Requirement: Other

The system SHALL other.

#### Scenario: c

- **WHEN** x
- **THEN** y
`)
    expect(s.requirementScenarioCounts.get('Widget rendering')).toBe(2)
    expect(s.requirementScenarioCounts.get('Other')).toBe(1)
  })
})

describe('parseDeltaSpec: scenario removal notes', () => {
  test('captures a `Scenario removed:` bullet under a MODIFIED requirement', () => {
    const text = `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget.

- Scenario removed: the empty-state path merged into the primary scenario.

#### Scenario: Render a widget

- **WHEN** a
- **THEN** b
`
    const p = parseDeltaSpec(text, 'specs/x/spec.md', 'x')
    const op = p.ops[0]!
    expect(op.scenarioRemovalReasons).toEqual([
      'the empty-state path merged into the primary scenario.',
    ])
  })

  test('a requirement with no note has an empty reasons list', () => {
    const text = `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget.

#### Scenario: Render a widget

- **WHEN** a
- **THEN** b
`
    const p = parseDeltaSpec(text, 'specs/x/spec.md', 'x')
    expect(p.ops[0]!.scenarioRemovalReasons).toEqual([])
  })
})

describe('findScenarioDrops', () => {
  const LIVING = parseLivingSpec(`## Purpose

x

## Requirements

### Requirement: Widget rendering

The system SHALL render.

#### Scenario: a

- **WHEN** x
- **THEN** y

#### Scenario: b

- **WHEN** x
- **THEN** y
`)

  test('flags a MODIFIED requirement whose scenario count drops with no note', () => {
    const p = parseDeltaSpec(
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render.

#### Scenario: a

- **WHEN** x
- **THEN** y
`,
      'specs/widgets/spec.md',
      'widgets',
    )
    const drops = findScenarioDrops(
      [{ capability: 'widgets', ops: p.ops }],
      new Map([['widgets', LIVING]]),
    )
    expect(drops).toEqual([
      {
        capability: 'widgets',
        name: 'Widget rendering',
        deltaCount: 1,
        livingCount: 2,
        missingNames: ['b'],
        introducedNames: [],
        deltaNameCount: 1,
        livingNameCount: 2,
        noted: false,
      },
    ])
  })

  // The escape hatch is retired: openspec 1.8.0 reports any MODIFIED block that
  // omits a living scenario as an ERROR and its archive aborts on one, so a note
  // could only delay the refusal — and below 1.8.0 honouring it silently drops
  // the scenario, which is what this gate exists to stop.
  test('a `Scenario removed:` note no longer excuses the drop, only flags it as noted', () => {
    const p = parseDeltaSpec(
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render.

- Scenario removed: b was redundant with a.

#### Scenario: a

- **WHEN** x
- **THEN** y
`,
      'specs/widgets/spec.md',
      'widgets',
    )
    const drops = findScenarioDrops(
      [{ capability: 'widgets', ops: p.ops }],
      new Map([['widgets', LIVING]]),
    )
    expect(drops).toEqual([
      {
        capability: 'widgets',
        name: 'Widget rendering',
        deltaCount: 1,
        livingCount: 2,
        missingNames: ['b'],
        introducedNames: [],
        deltaNameCount: 1,
        livingNameCount: 2,
        noted: true,
      },
    ])
  })

  test('no drop when the scenario count is unchanged or grows', () => {
    const p = parseDeltaSpec(
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render.

#### Scenario: a

- **WHEN** x
- **THEN** y

#### Scenario: b

- **WHEN** x
- **THEN** y

#### Scenario: c

- **WHEN** x
- **THEN** y
`,
      'specs/widgets/spec.md',
      'widgets',
    )
    expect(
      findScenarioDrops([{ capability: 'widgets', ops: p.ops }], new Map([['widgets', LIVING]])),
    ).toEqual([])
  })

  test('a capability with no living spec (new capability) is never flagged', () => {
    const p = parseDeltaSpec(
      `## ADDED Requirements

### Requirement: Brand new

The system SHALL do new.
`,
      'specs/fresh/spec.md',
      'fresh',
    )
    expect(findScenarioDrops([{ capability: 'fresh', ops: p.ops }], new Map())).toEqual([])
  })

  test('a MODIFIED requirement absent from the living spec is not a drop', () => {
    // Nothing to shrink against — the missing target is `archive/target-missing`'s
    // finding, not this gate's.
    const p = parseDeltaSpec(
      `## MODIFIED Requirements

### Requirement: Never existed

The system SHALL do something.

#### Scenario: a

- **WHEN** x
- **THEN** y
`,
      'specs/widgets/spec.md',
      'widgets',
    )
    expect(
      findScenarioDrops([{ capability: 'widgets', ops: p.ops }], new Map([['widgets', LIVING]])),
    ).toEqual([])
  })

  // The gap this arm closes: on the count arm alone a same-count name swap is a
  // silent scenario deletion, which openspec before 1.8.0 merged at exit 0.
  test('a same-count scenario NAME swap is a drop, naming the lost scenario', () => {
    const p = parseDeltaSpec(
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render.

#### Scenario: a

- **WHEN** x
- **THEN** y

#### Scenario: c

- **WHEN** x
- **THEN** y
`,
      'specs/widgets/spec.md',
      'widgets',
    )
    expect(
      findScenarioDrops([{ capability: 'widgets', ops: p.ops }], new Map([['widgets', LIVING]])),
    ).toEqual([
      {
        capability: 'widgets',
        name: 'Widget rendering',
        deltaCount: 2,
        livingCount: 2,
        missingNames: ['b'],
        introducedNames: ['c'],
        deltaNameCount: 2,
        livingNameCount: 2,
        noted: false,
      },
    ])
  })

  test('a GROWING block that still drops one living name is a drop', () => {
    const p = parseDeltaSpec(
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render.

#### Scenario: a

- **WHEN** x
- **THEN** y

#### Scenario: c

- **WHEN** x
- **THEN** y

#### Scenario: d

- **WHEN** x
- **THEN** y
`,
      'specs/widgets/spec.md',
      'widgets',
    )
    expect(
      findScenarioDrops([{ capability: 'widgets', ops: p.ops }], new Map([['widgets', LIVING]])),
    ).toEqual([
      {
        capability: 'widgets',
        name: 'Widget rendering',
        deltaCount: 3,
        livingCount: 2,
        missingNames: ['b'],
        introducedNames: ['c', 'd'],
        deltaNameCount: 3,
        livingNameCount: 2,
        noted: false,
      },
    ])
  })

  test('a case-only scenario rename is a drop — names compare case-sensitively', () => {
    const p = parseDeltaSpec(
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render.

#### Scenario: a

- **WHEN** x
- **THEN** y

#### Scenario: B

- **WHEN** x
- **THEN** y
`,
      'specs/widgets/spec.md',
      'widgets',
    )
    expect(
      findScenarioDrops([{ capability: 'widgets', ops: p.ops }], new Map([['widgets', LIVING]])),
    ).toEqual([
      {
        capability: 'widgets',
        name: 'Widget rendering',
        deltaCount: 2,
        livingCount: 2,
        missingNames: ['b'],
        introducedNames: ['B'],
        deltaNameCount: 2,
        livingNameCount: 2,
        noted: false,
      },
    ])
  })

  test('duplicate scenario names are counted with multiplicity, not deduped', () => {
    const living = parseLivingSpec(`## Purpose

x

## Requirements

### Requirement: Widget rendering

The system SHALL render.

#### Scenario: a

- **WHEN** x
- **THEN** y

#### Scenario: a

- **WHEN** x
- **THEN** z

#### Scenario: b

- **WHEN** x
- **THEN** y
`)
    // Same count (3), and every delta name appears in the living spec — but the
    // living spec carries `a` twice and the delta only once, so one is lost.
    const p = parseDeltaSpec(
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render.

#### Scenario: a

- **WHEN** x
- **THEN** y

#### Scenario: b

- **WHEN** x
- **THEN** y

#### Scenario: c

- **WHEN** x
- **THEN** y
`,
      'specs/widgets/spec.md',
      'widgets',
    )
    expect(
      findScenarioDrops([{ capability: 'widgets', ops: p.ops }], new Map([['widgets', living]])),
    ).toEqual([
      {
        capability: 'widgets',
        name: 'Widget rendering',
        deltaCount: 3,
        livingCount: 3,
        missingNames: ['a'],
        introducedNames: ['c'],
        deltaNameCount: 3,
        livingNameCount: 3,
        noted: false,
      },
    ])
  })

  test('reordering the living scenarios and editing their bodies is not a drop', () => {
    const p = parseDeltaSpec(
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render, quickly.

#### Scenario: b

- **WHEN** x
- **THEN** y promptly

#### Scenario: a

- **WHEN** x
- **THEN** y promptly
`,
      'specs/widgets/spec.md',
      'widgets',
    )
    expect(
      findScenarioDrops([{ capability: 'widgets', ops: p.ops }], new Map([['widgets', LIVING]])),
    ).toEqual([])
  })

  // Belt and braces: the count arm is the contract this gate shipped with, and
  // it must still fire if the two parsers ever disagree about scenario names.
  // Hand-built because a real parse can never produce counts and names that
  // disagree.
  test('the count arm still fires when name extraction sees fewer living scenarios', () => {
    const view = {
      requirementNames: new Set(['Widget rendering']),
      requirementScenarioCounts: new Map([['Widget rendering', 2]]),
      requirementScenarioNames: new Map([['Widget rendering', ['a']]]),
      requirementBlocks: new Map(),
      hasPurpose: true,
      hasRequirements: true,
      hasDeltaHeaders: false,
      purposeText: 'x',
    }
    const archive = { ...view, structureIssues: [], text: '' }
    const skewed: LivingSpec = { ...archive, archive, advisory: view }
    const p = parseDeltaSpec(
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render.

#### Scenario: a

- **WHEN** x
- **THEN** y
`,
      'specs/widgets/spec.md',
      'widgets',
    )
    const drops = findScenarioDrops(
      [{ capability: 'widgets', ops: p.ops }],
      new Map([['widgets', skewed]]),
    )
    expect(drops).toEqual([
      {
        capability: 'widgets',
        name: 'Widget rendering',
        deltaCount: 1,
        livingCount: 2,
        missingNames: [],
        introducedNames: [],
        deltaNameCount: 1,
        livingNameCount: 1,
        noted: false,
      },
    ])
    // With no names to print, the message keeps its original count wording.
    expect(scenarioDropMessage(drops[0]!)).toBe(
      'MODIFIED "Widget rendering" drops scenario count from 2 to 1. The modified block has 1 scenario; the current spec has 1 scenario. It adds none.',
    )
  })
})

describe('scenarioDropMessage', () => {
  const base = {
    capability: 'widgets',
    name: 'Widget rendering',
    noted: false,
    introducedNames: [] as string[],
    deltaNameCount: 2,
    livingNameCount: 2,
  }

  test('names every dropped scenario and keeps the living/delta counts', () => {
    expect(
      scenarioDropMessage({
        ...base,
        deltaCount: 2,
        livingCount: 3,
        missingNames: ['a', 'b'],
        livingNameCount: 3,
      }),
    ).toBe(
      'MODIFIED "Widget rendering" drops scenario(s) "a", "b" (living 3 -> delta 2). The modified block has 2 scenarios; the current spec has 3 scenarios. It adds none.',
    )
  })

  // 1.14.2's scenario balance: a rename reads as a rename.
  test('a rename names the omitted and introduced scenario with both counts', () => {
    expect(
      scenarioDropMessage({
        ...base,
        deltaCount: 1,
        livingCount: 1,
        missingNames: ['Old'],
        introducedNames: ['New'],
        deltaNameCount: 1,
        livingNameCount: 1,
      }),
    ).toBe(
      'MODIFIED "Widget rendering" drops scenario(s) "Old" (living 1 -> delta 1). The modified block has 1 scenario; the current spec has 1 scenario. It adds 1 scenario not in the current spec: "New".',
    )
  })

  test('at most three introduced scenarios are named, the rest counted', () => {
    expect(
      describeScenarioBalance({
        ...base,
        deltaCount: 5,
        livingCount: 1,
        missingNames: ['a'],
        introducedNames: ['b', 'c', 'd', 'e', 'f'],
        deltaNameCount: 5,
        livingNameCount: 1,
      }),
    ).toBe(
      'The modified block has 5 scenarios; the current spec has 1 scenario. It adds 5 scenarios not in the current spec: "b", "c", "d" and 2 more.',
    )
  })

  // The prefix `validate.ts` keys its delegated-duplicate suppressor on.
  test('both shapes start with the prefix the delegated-duplicate suppressor keys on', () => {
    const withNames = scenarioDropMessage({
      ...base,
      deltaCount: 2,
      livingCount: 2,
      missingNames: ['b'],
    })
    const countOnly = scenarioDropMessage({
      ...base,
      deltaCount: 1,
      livingCount: 2,
      missingNames: [],
    })
    for (const m of [withNames, countOnly])
      expect(/^MODIFIED "(.*)" drops scenario/.exec(m)?.[1]).toBe('Widget rendering')
  })
})

// W4 — parser tolerances ported from openspec (`buildCodeFenceMask`,
// `maskHtmlComments`, BOM/CRLF normalisation). Both hard archive gates read
// requirement and scenario counts out of these parsers, so a mis-read fence or
// a commented-out header turns a gate into a no-op or invents a phantom drop.
const BOM = '﻿'

describe('parser tolerances: BOM, CRLF, HTML comments, fences', () => {
  test('a UTF-8 BOM does not hide the first section header', () => {
    const p = parseDeltaSpec(
      `${BOM}## ADDED Requirements\n\n### Requirement: X\n\nThe system SHALL x.\n\n#### Scenario: s\n\n- **WHEN** a\n`,
      'specs/x/spec.md',
      'x',
    )
    expect(p.headerPresent).toBe(true)
    expect(p.ops).toHaveLength(1)
    expect(p.ops[0]!.name).toBe('X')
  })

  test("a BOM does not hide a living spec's Purpose or Requirements", () => {
    const living = parseLivingSpec(
      `${BOM}# Spec\n\n## Purpose\n\nWhy this exists.\n\n## Requirements\n\n### Requirement: X\n\n#### Scenario: s\n`,
    )
    expect(living.hasPurpose).toBe(true)
    expect(living.hasRequirements).toBe(true)
    expect(living.requirementNames.has('X')).toBe(true)
  })

  test('CRLF line endings do not leak a carriage return into captured names', () => {
    const p = parseDeltaSpec(
      '## ADDED Requirements\r\n\r\n### Requirement: Widget display\r\n\r\nThe system SHALL x.\r\n\r\n#### Scenario: s\r\n\r\n- **WHEN** a\r\n',
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops[0]!.name).toBe('Widget display')
    expect(p.ops[0]!.scenarioCount).toBe(1)
  })

  test('CRLF does not leak into a `Scenario removed:` reason', () => {
    const p = parseDeltaSpec(
      '## MODIFIED Requirements\r\n\r\n### Requirement: X\r\n\r\nThe system SHALL x.\r\n\r\n- Scenario removed: it merged into s1.\r\n\r\n#### Scenario: s1\r\n',
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops[0]!.scenarioRemovalReasons).toEqual(['it merged into s1.'])
  })

  const COMMENTED_DRAFT = [
    '## ADDED Requirements',
    '',
    '<!--',
    '### Requirement: Draft idea',
    '',
    '#### Scenario: never',
    '-->',
    '',
    '### Requirement: Real',
    '',
    'The system SHALL x.',
    '',
    '#### Scenario: s',
    '',
    '- **WHEN** a',
  ].join('\n')

  test('the advisory parse does not count a commented-out requirement, and line numbers do not shift', () => {
    const p = parseAdvisoryDelta(COMMENTED_DRAFT, 'specs/x/spec.md', 'x')
    expect(p.ops).toHaveLength(1)
    expect(p.ops[0]!.name).toBe('Real')
    // 1-indexed line of `### Requirement: Real` in the ORIGINAL text.
    expect(p.ops[0]!.line).toBe(9)
    expect(p.ops[0]!.scenarioCount).toBe(1)
  })

  test('parseDeltaSpec reads a commented-out requirement, as openspec does', () => {
    const p = parseDeltaSpec(COMMENTED_DRAFT, 'specs/x/spec.md', 'x')
    expect(p.ops.map((o) => [o.name, o.line, o.scenarioCount])).toEqual([
      ['Draft idea', 4, 1],
      ['Real', 9, 1],
    ])
  })

  test('a commented-out scenario does not inflate the living scenario count', () => {
    const living = parseLivingSpec(
      [
        '## Purpose',
        '',
        'Why.',
        '',
        '## Requirements',
        '',
        '### Requirement: X',
        '',
        '#### Scenario: real',
        '',
        '- **WHEN** a',
        '',
        '<!-- #### Scenario: dead -->',
      ].join('\n'),
    )
    expect(living.requirementScenarioCounts.get('X')).toBe(1)
  })

  const UNTERMINATED =
    '## ADDED Requirements\n\n### Requirement: Real\n\nThe system SHALL x.\n\n#### Scenario: s\n\n- **WHEN** a\n\n<!--\n\n### Requirement: Dead\n\n#### Scenario: dead\n'

  test('an unterminated HTML comment masks the rest of the file on the advisory parse', () => {
    const p = parseAdvisoryDelta(UNTERMINATED, 'specs/x/spec.md', 'x')
    expect(p.ops.map((o) => o.name)).toEqual(['Real'])
    expect(p.ops[0]!.scenarioCount).toBe(1)
  })

  test('parseDeltaSpec reads past an unterminated HTML comment, as openspec does', () => {
    const p = parseDeltaSpec(UNTERMINATED, 'specs/x/spec.md', 'x')
    expect(p.ops.map((o) => o.name)).toEqual(['Real', 'Dead'])
  })

  test('a `--!>` terminator closes a comment', () => {
    const p = parseDeltaSpec(
      '## ADDED Requirements\n\n<!-- ### Requirement: Dead --!>\n\n### Requirement: Real\n\nThe system SHALL x.\n\n#### Scenario: s\n',
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops.map((o) => o.name)).toEqual(['Real'])
  })

  test('an inner ``` does not close a four-backtick fence', () => {
    const p = parseDeltaSpec(
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Real',
        '',
        'The system SHALL x.',
        '',
        '````markdown',
        '```',
        '### Requirement: Documented example',
        '```',
        '````',
        '',
        '#### Scenario: s',
        '',
        '- **WHEN** a',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    // The inner ``` must not close the ```` block, so the example requirement
    // stays invisible and the real requirement keeps its scenario.
    expect(p.ops.map((o) => o.name)).toEqual(['Real'])
    expect(p.ops[0]!.scenarioCount).toBe(1)
  })

  test('a ~~~ fence hides markdown structure too', () => {
    const p = parseDeltaSpec(
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Real',
        '',
        'The system SHALL x.',
        '',
        '~~~',
        '### Requirement: Example',
        '#### Scenario: example',
        '~~~',
        '',
        '#### Scenario: s',
        '',
        '- **WHEN** a',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops.map((o) => o.name)).toEqual(['Real'])
    expect(p.ops[0]!.scenarioCount).toBe(1)
  })

  test('a ``` line does not close a ~~~ fence', () => {
    const living = parseLivingSpec(
      [
        '## Purpose',
        '',
        'Why.',
        '',
        '## Requirements',
        '',
        '### Requirement: X',
        '',
        '#### Scenario: real',
        '',
        '~~~',
        '```',
        '#### Scenario: fenced',
        '```',
        '~~~',
      ].join('\n'),
    )
    expect(living.requirementScenarioCounts.get('X')).toBe(1)
  })

  // openspec's `extractRequirementBody` skips fenced lines, so an example
  // block's SHALL is not the statement's (round 6; it used to count here).
  test("SHALL inside a requirement's example fence is not its statement's, as openspec reads it", () => {
    const p = parseDeltaSpec(
      '## ADDED Requirements\n\n### Requirement: X\n\n```\nThe system SHALL x.\n```\n\n#### Scenario: s\n',
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops[0]!.hasShallMust).toBe(false)
    expect(p.ops[0]!.parts?.[0]?.hasText).toBe(false)
  })

  test('extractRequirementBody reads the statement as openspec does', () => {
    expect(
      extractRequirementBody(['', 'The system SHALL x.', 'and wraps.', '#### Scenario: s']),
    ).toBe('The system SHALL x.\nand wraps.')
    expect(extractRequirementBody(['<!-- The system SHALL x. -->'])).toBe(
      '<!-- The system SHALL x. -->',
    )
    expect(extractRequirementBody(['```', 'The system SHALL x.', '```', 'Plain.'])).toBe('Plain.')
    expect(extractRequirementBody(['**ID**: R1', 'The system SHALL x.'])).toBe(
      'The system SHALL x.',
    )
    expect(extractRequirementBody(['**Constraint**: The system MUST x.'])).toBe(
      '**Constraint**: The system MUST x.',
    )
    expect(extractRequirementBody(['### Notes', 'The system SHALL x.'])).toBe('')
  })
})

describe('requirement-block retention', () => {
  const DELTA = [
    '## ADDED Requirements',
    '',
    '### Requirement: Alpha',
    '',
    'The system SHALL alpha.',
    '',
    '#### Scenario: one',
    '',
    '- **WHEN** x',
    '- **THEN** y',
    '',
    '### Requirement: Beta',
    '',
    'The system SHALL beta.',
    '',
    '## Notes',
    '',
    'Trailing prose that belongs to no requirement.',
    '',
  ].join('\n')

  test('a delta block runs from its header to the line before the next requirement', () => {
    const p = parseDeltaSpec(DELTA, 'specs/x/spec.md', 'x')
    expect(p.ops[0]!.raw).toBe(
      [
        '### Requirement: Alpha',
        '',
        'The system SHALL alpha.',
        '',
        '#### Scenario: one',
        '',
        '- **WHEN** x',
        '- **THEN** y',
      ].join('\n'),
    )
  })

  test('a delta block ends before the next level-2 section', () => {
    const p = parseDeltaSpec(DELTA, 'specs/x/spec.md', 'x')
    expect(p.ops[1]!.raw).toBe(['### Requirement: Beta', '', 'The system SHALL beta.'].join('\n'))
    expect(p.ops[1]!.raw).not.toContain('Notes')
  })

  test('retaining raw does not shift reported line numbers', () => {
    const p = parseDeltaSpec(DELTA, 'specs/x/spec.md', 'x')
    expect(p.ops.map((o) => o.line)).toEqual([3, 12])
  })

  test('REMOVED and RENAMED ops carry no block', () => {
    const p = parseDeltaSpec(
      [
        '## REMOVED Requirements',
        '',
        '- `### Requirement: Gone`',
        '',
        '## RENAMED Requirements',
        '',
        '- FROM: `### Requirement: A`',
        '- TO: `### Requirement: B`',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops.map((o) => o.raw)).toEqual(['', ''])
  })

  test('a living requirement block is retained with the same window', () => {
    const living = parseLivingSpec(
      [
        '## Purpose',
        '',
        'Why.',
        '',
        '## Requirements',
        '',
        '### Requirement: Alpha',
        '',
        'The system SHALL alpha.',
        '',
        '#### Scenario: one',
        '',
        '- **WHEN** x',
        '- **THEN** y',
        '',
        '## Notes',
        '',
        'Not part of Alpha.',
        '',
      ].join('\n'),
    )
    expect(living.requirementBlocks.get('Alpha')).toBe(
      [
        '### Requirement: Alpha',
        '',
        'The system SHALL alpha.',
        '',
        '#### Scenario: one',
        '',
        '- **WHEN** x',
        '- **THEN** y',
      ].join('\n'),
    )
  })

  test('a later section ends a requirement scope, so its scenarios count for nobody', () => {
    const living = parseLivingSpec(
      [
        '## Purpose',
        '',
        'Why.',
        '',
        '## Requirements',
        '',
        '### Requirement: Alpha',
        '',
        '#### Scenario: one',
        '',
        '- **WHEN** a',
        '',
        '## Notes',
        '',
        '#### Scenario: stray',
        '',
        '- **WHEN** b',
        '',
      ].join('\n'),
    )
    expect(living.requirementScenarioCounts.get('Alpha')).toBe(1)
    expect(living.requirementScenarioNames.get('Alpha')).toEqual(['one'])
  })

  test('fenced content is retained verbatim but yields no scenario', () => {
    const p = parseDeltaSpec(
      [
        '## ADDED Requirements',
        '',
        '### Requirement: X',
        '',
        'The system SHALL x.',
        '',
        '```md',
        '#### Scenario: fenced',
        '```',
        '',
        '#### Scenario: real',
        '',
        '- **WHEN** a',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops[0]!.raw).toContain('#### Scenario: fenced')
    expect(p.ops[0]!.scenarioNames).toEqual(['real'])
    expect(p.ops[0]!.scenarioCount).toBe(1)
  })

  test('an HTML comment is retained verbatim in raw, not blanked', () => {
    const p = parseDeltaSpec(
      '## ADDED Requirements\n\n### Requirement: X\n\n<!-- an author note -->\n\nThe system SHALL x.\n',
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops[0]!.raw).toContain('<!-- an author note -->')
  })
})

describe('normalizeBlockRaw', () => {
  const BODY = [
    '### Requirement: X',
    '',
    'The system SHALL x.',
    '',
    '#### Scenario: a',
    '#### Scenario: b',
  ]

  test('folds CRLF and outer blank lines but nothing else', () => {
    const lf = BODY.join('\n')
    const crlf = BODY.join('\r\n') + '\r\n\r\n'
    expect(normalizeBlockRaw(crlf)).toBe(normalizeBlockRaw(lf))
  })

  test('folds a lone CR to LF', () => {
    expect(normalizeBlockRaw(BODY.join('\r'))).toBe(normalizeBlockRaw(BODY.join('\n')))
  })

  test('trailing whitespace on an interior line is not folded away', () => {
    const padded = [
      '### Requirement: X',
      '',
      'The system SHALL x.   ',
      '',
      '#### Scenario: a',
      '#### Scenario: b',
    ]
    expect(normalizeBlockRaw(padded.join('\n'))).not.toBe(normalizeBlockRaw(BODY.join('\n')))
  })

  test('interior whitespace differences are not folded away', () => {
    const spaced = [
      '### Requirement: X',
      '',
      'The system  SHALL x.',
      '',
      '#### Scenario: a',
      '#### Scenario: b',
    ]
    expect(normalizeBlockRaw(spaced.join('\n'))).not.toBe(normalizeBlockRaw(BODY.join('\n')))
  })

  test('scenario order is not folded away', () => {
    const reordered = [
      '### Requirement: X',
      '',
      'The system SHALL x.',
      '',
      '#### Scenario: b',
      '#### Scenario: a',
    ]
    expect(normalizeBlockRaw(reordered.join('\n'))).not.toBe(normalizeBlockRaw(BODY.join('\n')))
  })

  test('a CRLF-only difference between two parsed blocks compares equal', () => {
    const text = [
      '## ADDED Requirements',
      '',
      '### Requirement: X',
      '',
      'The system SHALL x.',
      '',
    ].join('\n')
    const lf = parseDeltaSpec(text, 'specs/x/spec.md', 'x').ops[0]!.raw
    const crlf = parseDeltaSpec(text.replace(/\n/g, '\r\n'), 'specs/x/spec.md', 'x').ops[0]!.raw
    expect(normalizeBlockRaw(crlf)).toBe(normalizeBlockRaw(lf))
  })
})

describe('scenarioNameFromHeader', () => {
  test('strips the marker, an ATX close, and a Scenario: prefix', () => {
    expect(scenarioNameFromHeader('#### Scenario: Foo')).toBe('Foo')
    expect(scenarioNameFromHeader('#### Foo')).toBe('Foo')
    expect(scenarioNameFromHeader('#### Foo ####')).toBe('Foo')
    expect(scenarioNameFromHeader('#### Scenario: Foo ###')).toBe('Foo')
    expect(scenarioNameFromHeader('#### scenario:  Foo')).toBe('Foo')
  })

  test('names are case-sensitive', () => {
    expect(scenarioNameFromHeader('#### Scenario: Foo')).not.toBe(
      scenarioNameFromHeader('#### Scenario: foo'),
    )
  })

  test('a `#` run not preceded by a space or tab is kept', () => {
    expect(scenarioNameFromHeader('#### Foo#')).toBe('Foo#')
  })

  test('a `#` run after a non-breaking space is kept, as CommonMark renders it', () => {
    expect(scenarioNameFromHeader('#### Foo\u00a0####')).toBe('Foo\u00a0####')
  })

  test('parsers extract the same names on both sides', () => {
    const block = [
      '#### Scenario: Foo',
      '- **WHEN** a',
      '#### Bar ####',
      '- **WHEN** b',
      '#### baz',
      '- **WHEN** c',
    ]
    const p = parseDeltaSpec(
      ['## MODIFIED Requirements', '', '### Requirement: X', '', ...block, ''].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    const living = parseLivingSpec(
      [
        '## Purpose',
        '',
        'Why.',
        '',
        '## Requirements',
        '',
        '### Requirement: X',
        '',
        ...block,
        '',
      ].join('\n'),
    )
    expect(p.ops[0]!.scenarioNames).toEqual(['Foo', 'Bar', 'baz'])
    expect(living.requirementScenarioNames.get('X')).toEqual(['Foo', 'Bar', 'baz'])
  })

  test('duplicate scenario names are retained, not deduped', () => {
    const living = parseLivingSpec(
      [
        '## Purpose',
        '',
        'Why.',
        '',
        '## Requirements',
        '',
        '### Requirement: X',
        '',
        '#### Scenario: a',
        '- **WHEN** x',
        '#### Scenario: a',
        '- **WHEN** x',
        '',
      ].join('\n'),
    )
    expect(living.requirementScenarioNames.get('X')).toEqual(['a', 'a'])
  })
})

// Bullet-marker fidelity. openspec 1.13.1's delta reader
// (src/core/parsers/requirement-blocks.ts:452,498-499) accepts CommonMark's
// full bullet set with leading whitespace; cospec was `-`-only and anchored at
// column 0, which silently dropped the entry.
//
// The two halves of that widening sit differently against the 1.11.0 pin, and
// an earlier version of this comment got it wrong by calling both of them
// already-accepted there. Read from the tags, then confirmed by spawning the
// pinned binary (`test/contract/delta-bullet-markers.test.ts`):
//
//   - leading whitespace WAS already accepted at 1.11.0 — every one of its
//     delta regexes is `^\s*`-anchored — so that half is catch-up;
//   - the `*` and `+` markers were NOT. 1.11.0's REMOVED reader is
//     ``/^\s*-\s*`?###\s*Requirement:\s*(.+?)`?\s*$/`` and its `FROM:`/`TO:`
//     readers take an optional SINGLE hyphen. 1.13.1 widened both to `[-*+]`.
//
// So the marker class is cospec LEADING the pin: at 1.11.0 a `*`/`+` delta is
// refused by the binary (`… but no requirement entries parsed`) while the
// parser asserted below reads it. That does not become a false archive PASS
// because the delegated `openspec validate` relay carries the refusal into
// cospec's report and `archive` verifies the move on disk — both pinned by the
// contract test named above, which is where this claim is actually evidenced.
describe('delta bullet markers', () => {
  for (const marker of ['-', '*', '+'] as const) {
    test(`REMOVED accepts a \`${marker}\` bullet`, () => {
      const p = parseDeltaSpec(
        `## REMOVED Requirements\n\n${marker} \`### Requirement: Old thing\`\n`,
        'specs/x/spec.md',
        'x',
      )
      expect(p.ops).toHaveLength(1)
      expect(p.ops[0]!.operation).toBe('REMOVED')
      expect(p.ops[0]!.name).toBe('Old thing')
      expect(p.emptySections).not.toContain('REMOVED')
    })

    test(`RENAMED accepts \`${marker}\` bulleted FROM/TO`, () => {
      const p = parseDeltaSpec(
        [
          '## RENAMED Requirements',
          '',
          `${marker} FROM: \`### Requirement: A\``,
          `${marker} TO: \`### Requirement: B\``,
          '',
        ].join('\n'),
        'specs/x/spec.md',
        'x',
      )
      expect(p.ops).toHaveLength(1)
      expect(p.ops[0]!.fromName).toBe('A')
      expect(p.ops[0]!.toName).toBe('B')
    })
  }

  test('an unbulleted FROM/TO pair still parses', () => {
    const p = parseDeltaSpec(
      [
        '## RENAMED Requirements',
        '',
        'FROM: `### Requirement: A`',
        'TO: `### Requirement: B`',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops[0]!.fromName).toBe('A')
    expect(p.ops[0]!.toName).toBe('B')
  })

  test('indented bullets parse in both REMOVED and RENAMED', () => {
    const p = parseDeltaSpec(
      [
        '## REMOVED Requirements',
        '',
        '  - `### Requirement: Old thing`',
        '',
        '## RENAMED Requirements',
        '',
        '\t* FROM: `### Requirement: A`',
        '   + TO: `### Requirement: B`',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops.find((o) => o.operation === 'REMOVED')?.name).toBe('Old thing')
    const renamed = p.ops.find((o) => o.operation === 'RENAMED')
    expect(renamed?.fromName).toBe('A')
    expect(renamed?.toName).toBe('B')
    expect(p.emptySections).toEqual([])
  })

  test('bulleted delta lines inside a fence are still ignored', () => {
    const p = parseDeltaSpec(
      [
        '## REMOVED Requirements',
        '',
        '```md',
        '* `### Requirement: Fenced removal`',
        '```',
        '',
        '## RENAMED Requirements',
        '',
        '~~~',
        '+ FROM: `### Requirement: A`',
        '+ TO: `### Requirement: B`',
        '~~~',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops).toEqual([])
    expect(p.emptySections).toEqual(['REMOVED', 'RENAMED'])
  })
})

// Critique B8: cospec never keys a delta record by section title. `parseDeltaSpec`
// is a single forward pass that closes the open requirement and re-sets
// `currentOp` at every `## ` header, so a repeated header and a case variant of
// one both apply in full — matching upstream's `getSectionsCaseInsensitive`,
// which returns every matching body rather than the first.
describe('every matching delta section applies', () => {
  test('repeated and case-variant section headers both accumulate', () => {
    const p = parseDeltaSpec(
      [
        '## ADDED Requirements',
        '',
        '### Requirement: First',
        '',
        'The system SHALL first.',
        '',
        '#### Scenario: a',
        '',
        '- **WHEN** x',
        '- **THEN** y',
        '',
        '## Notes',
        '',
        'Prose.',
        '',
        '## Added Requirements',
        '',
        '### Requirement: Second',
        '',
        'The system SHALL second.',
        '',
        '#### Scenario: b',
        '',
        '- **WHEN** x',
        '- **THEN** y',
        '',
        '## REMOVED Requirements',
        '',
        '- `### Requirement: Gone one`',
        '',
        '## removed requirements',
        '',
        '* `### Requirement: Gone two`',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops.filter((o) => o.operation === 'ADDED').map((o) => o.name)).toEqual([
      'First',
      'Second',
    ])
    expect(p.ops.filter((o) => o.operation === 'REMOVED').map((o) => o.name)).toEqual([
      'Gone one',
      'Gone two',
    ])
    expect(p.emptySections).toEqual([])
  })
})

// Rename pairing. openspec 1.13.1's `parseRenamedPairs`
// (src/core/parsers/requirement-blocks.ts) forms an op only from a complete
// FROM:/TO: pair, reads pairs per section, and reports every other line as
// unpaired. cospec opened an op on the bare FROM: instead, so a dangling line
// became a RENAMED op with `toName` undefined — counted as an entry by the
// section counter, skipped by the RENAMED-TO collision check. Both pins drop a
// stray line silently — 1.11.0 (`change-parser.ts` `parseRenames`) keeps the
// last FROM: it saw and reads only the FIRST `## RENAMED Requirements` section,
// so the op set asserted here matches the pinned binary; reporting the stray is
// cospec's own, stricter, pin-independent addition.
describe('RENAMED pairs', () => {
  test('a complete pair records the op and nothing unpaired', () => {
    const p = parseDeltaSpec(
      [
        '## RENAMED Requirements',
        '',
        '- FROM: `### Requirement: A`',
        '- TO: `### Requirement: B`',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops).toHaveLength(1)
    expect(p.ops[0]!.line).toBe(3)
    expect(p.unpairedRenames).toEqual([])
  })

  test('a FROM: with no TO: at EOF records no op and reports the stray', () => {
    const p = parseDeltaSpec(
      ['## RENAMED Requirements', '', '- FROM: `### Requirement: A`', ''].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops).toEqual([])
    expect(p.unpairedRenames).toEqual([{ side: 'FROM', name: 'A', line: 3 }])
    // The phantom op used to count as a RENAMED entry and hide this.
    expect(p.emptySections).toEqual(['RENAMED'])
  })

  test('a FROM: is closed by the next `## ` header, not carried into it', () => {
    const p = parseDeltaSpec(
      [
        '## RENAMED Requirements',
        '',
        '- FROM: `### Requirement: A`',
        '',
        '## REMOVED Requirements',
        '',
        '- `### Requirement: Old thing`',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops.map((o) => o.operation)).toEqual(['REMOVED'])
    expect(p.unpairedRenames).toEqual([{ side: 'FROM', name: 'A', line: 3 }])
    expect(p.emptySections).toEqual(['RENAMED'])
  })

  test('a TO: with no pending FROM: is reported, not paired backwards', () => {
    const p = parseDeltaSpec(
      ['## RENAMED Requirements', '', '- TO: `### Requirement: B`', ''].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops).toEqual([])
    expect(p.unpairedRenames).toEqual([{ side: 'TO', name: 'B', line: 3 }])
  })

  test('two FROM: lines then one TO: pair only the second — the first is reported', () => {
    const p = parseDeltaSpec(
      [
        '## RENAMED Requirements',
        '',
        '- FROM: `### Requirement: a`',
        '- FROM: `### Requirement: b`',
        '- TO: `### Requirement: x`',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops).toHaveLength(1)
    expect(p.ops[0]!.fromName).toBe('b')
    expect(p.ops[0]!.toName).toBe('x')
    // `a` is not renamed to `x`, and it is not silently forgotten either.
    expect(p.unpairedRenames).toEqual([{ side: 'FROM', name: 'a', line: 3 }])
  })

  test('a pair split across two copies of the RENAMED header does not pair', () => {
    const p = parseDeltaSpec(
      [
        '## RENAMED Requirements',
        '',
        '- FROM: `### Requirement: A`',
        '',
        '## RENAMED Requirements',
        '',
        '- TO: `### Requirement: B`',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops).toEqual([])
    expect(p.unpairedRenames).toEqual([
      { side: 'FROM', name: 'A', line: 3 },
      { side: 'TO', name: 'B', line: 7 },
    ])
    expect(p.emptySections).toEqual(['RENAMED'])
  })
})

// openspec 1.13.1's `normalizeRequirementName` strips a CommonMark closing ATX
// run from a requirement header, so `### Requirement: Foo ###` names `Foo` on
// both sides of the comparison — the key `archive/target-missing` and the
// ADDED/RENAMED-TO collision arms test against.
describe('normalizeRequirementName', () => {
  test('strips a closing ATX run', () => {
    expect(normalizeRequirementName('Foo ###')).toBe('Foo')
    expect(normalizeRequirementName('Foo #')).toBe('Foo')
    expect(normalizeRequirementName('Foo\t####  ')).toBe('Foo')
  })

  test('keeps a `#` that is part of the name', () => {
    // No space or tab before the run, so CommonMark does not close the heading.
    expect(normalizeRequirementName('C#')).toBe('C#')
    expect(normalizeRequirementName('Support C# builds')).toBe('Support C# builds')
    expect(normalizeRequirementName('Grade A#')).toBe('Grade A#')
  })

  test('only a space- or tab-preceded run closes: an NBSP run stays in the name', () => {
    expect(normalizeRequirementName('Foo\u00a0###')).toBe('Foo\u00a0###')
  })

  test('a name that is only hashes is left alone', () => {
    expect(normalizeRequirementName('###')).toBe('###')
  })

  test('foldRequirementName inherits the strip', () => {
    expect(foldRequirementName('Foo Bar ###')).toBe(foldRequirementName('foo  bar'))
    expect(foldRequirementName('C#')).toBe('c#')
  })
})

describe('closing ATX runs in requirement headers', () => {
  test('a delta ADDED header resolves to the same name as the living header', () => {
    const delta = parseDeltaSpec(
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Widget display ###',
        '',
        'The system SHALL display widgets.',
        '',
        '#### Scenario: Shown',
        '',
        '- **WHEN** asked',
        '- **THEN** shown',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(delta.ops.map((o) => o.name)).toEqual(['Widget display'])

    const living = parseLivingSpec(
      [
        '# widgets Specification',
        '',
        '## Purpose',
        '',
        'Widgets.',
        '',
        '## Requirements',
        '',
        '### Requirement: Widget display ###',
        '',
        'The system SHALL display widgets.',
        '',
        '#### Scenario: Shown',
        '',
        '- **WHEN** asked',
        '- **THEN** shown',
      ].join('\n'),
    )
    expect([...living.requirementNames]).toEqual(['Widget display'])
    expect(living.requirementScenarioCounts.get('Widget display')).toBe(1)
  })

  test('a REMOVED bullet and a RENAMED pair strip their closing runs too', () => {
    const p = parseDeltaSpec(
      [
        '## REMOVED Requirements',
        '',
        '- `### Requirement: Old thing ###`',
        '',
        '## RENAMED Requirements',
        '',
        '- FROM: `### Requirement: Before ##`',
        '- TO: `### Requirement: After ###`',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.unpairedRenames).toEqual([])
    expect(p.ops.map((o) => [o.operation, o.name, o.fromName, o.toName])).toEqual([
      ['REMOVED', 'Old thing', undefined, undefined],
      ['RENAMED', undefined, 'Before', 'After'],
    ])
  })

  test('a requirement legitimately ending in a single `#` keeps it on both sides', () => {
    const delta = parseDeltaSpec(
      [
        '## MODIFIED Requirements',
        '',
        '### Requirement: Support C#',
        '',
        'The system MUST support C#.',
        '',
        '#### Scenario: Builds',
        '',
        '- **WHEN** built',
        '- **THEN** ok',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(delta.ops.map((o) => o.name)).toEqual(['Support C#'])

    const living = parseLivingSpec(
      [
        '## Requirements',
        '',
        '### Requirement: Support C#',
        '',
        'The system MUST support C#.',
      ].join('\n'),
    )
    expect([...living.requirementNames]).toEqual(['Support C#'])
  })

  test('CRLF input strips the run without leaving a stray carriage return', () => {
    const delta = parseDeltaSpec(
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Widget display ###',
        '',
        'The system SHALL display widgets.',
        '',
        '#### Scenario: Shown',
        '',
        '- **WHEN** asked',
        '- **THEN** shown',
      ].join('\r\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(delta.ops.map((o) => o.name)).toEqual(['Widget display'])

    const living = parseLivingSpec(
      ['## Requirements', '', '### Requirement: Widget display ###', '', 'Body.'].join('\r\n'),
    )
    expect([...living.requirementNames]).toEqual(['Widget display'])
  })
})

// Bodyless scenario headers. openspec 1.13.1's `hasScenarioBody`
// (src/core/parsers/requirement-text.ts:43) counts a `#### ` header only when
// its body holds a non-blank line, because the spec reader that validates the
// rebuilt spec drops a bare header outright. Probed at the 1.11.0 pin: a
// MODIFIED block that hollows a living scenario out to its header validates
// clean and archives at exit 0, leaving the living spec holding the hollow
// header — the steps are gone. Both counters are gated; scenario NAMES are not,
// matching upstream's `parseScenarioBlocks`, which feeds the loss check.
const deltaOf = (...body: string[]) =>
  parseDeltaSpec(
    ['## MODIFIED Requirements', '', '### Requirement: X', '', 'The system SHALL x.', ...body]
      .join('\n')
      .concat('\n'),
    'specs/x/spec.md',
    'x',
  ).ops[0]!

const livingOf = (...body: string[]) =>
  parseLivingSpec(
    ['## Purpose', '', 'Why.', '', '## Requirements', '', '### Requirement: X', ...body]
      .join('\n')
      .concat('\n'),
  )

describe('bodyless scenario headers', () => {
  test('a header with no body counts as no scenario on the delta side', () => {
    const op = deltaOf('', '#### Scenario: Hollow')
    expect(op.scenarioCount).toBe(0)
    expect(op.emptyScenarioCount).toBe(1)
    // The NAME is still extracted: upstream's loss check compares names without
    // the body filter, and withholding it would hand the refusal to the
    // delegated binary instead of cospec's own rule.
    expect(op.scenarioNames).toEqual(['Hollow'])
  })

  test('a header with no body counts as no scenario on the living side', () => {
    const living = livingOf('', '#### Scenario: Hollow')
    expect(living.requirementScenarioCounts.get('X')).toBe(0)
    expect(living.requirementScenarioNames.get('X')).toEqual(['Hollow'])
  })

  test('a header followed immediately by the next header has no body', () => {
    const op = deltaOf('', '#### Scenario: First', '#### Scenario: Second', '', '- **WHEN** a')
    expect(op.scenarioCount).toBe(1)
    expect(op.emptyScenarioCount).toBe(1)
    expect(op.scenarioNames).toEqual(['First', 'Second'])
  })

  test('blank lines alone are not a body', () => {
    const op = deltaOf('', '#### Scenario: Hollow', '', '   ', '\t', '')
    expect(op.scenarioCount).toBe(0)
    expect(op.emptyScenarioCount).toBe(1)
  })

  test('a fenced body is a body — upstream slices masked lines into it', () => {
    const op = deltaOf('', '#### Scenario: Fenced steps', '', '```ts', 'render()', '```')
    expect(op.scenarioCount).toBe(1)
    expect(op.emptyScenarioCount).toBe(0)
  })

  test('a `#####` sub-header is inside the body, not a boundary', () => {
    const op = deltaOf('', '#### Scenario: Deep', '', '##### Detail', '', '- **WHEN** a')
    expect(op.scenarioCount).toBe(1)
  })

  test("a level-3 divider ends the body, so what follows is not the scenario's", () => {
    const op = deltaOf('', '#### Scenario: Hollow', '', '### Notes', '', '- **WHEN** a')
    expect(op.scenarioCount).toBe(0)
    expect(op.emptyScenarioCount).toBe(1)
  })

  test('a body that is only an HTML comment is a body, as openspec reads it', () => {
    const op = deltaOf('', '#### Scenario: Hollow', '', '<!-- steps to be written -->')
    expect(op.scenarioCount).toBe(1)
    expect(op.raw).toContain('<!-- steps to be written -->')
  })

  test('the advisory parse reads a comment-only body as no body', () => {
    const text = [
      '## MODIFIED Requirements',
      '',
      '### Requirement: X',
      '',
      'The system SHALL x.',
      '',
      '#### Scenario: Hollow',
      '',
      '<!-- steps to be written -->',
    ].join('\n')
    expect(parseAdvisoryDelta(text, 'specs/x/spec.md', 'x').ops[0]!.scenarioCount).toBe(0)
  })

  test('the last scenario in a block keeps its body at a requirement boundary', () => {
    const p = parseDeltaSpec(
      [
        '## MODIFIED Requirements',
        '',
        '### Requirement: X',
        '',
        'The system SHALL x.',
        '',
        '#### Scenario: Has steps',
        '',
        '- **WHEN** a',
        '',
        '### Requirement: Y',
        '',
        'The system SHALL y.',
        '',
        '#### Scenario: Hollow',
        '',
        '## Notes',
        '',
        'Prose that belongs to no requirement.',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops.map((o) => [o.name, o.scenarioCount, o.emptyScenarioCount])).toEqual([
      ['X', 1, 0],
      ['Y', 0, 1],
    ])
  })

  test('a bodyless header in a later section is credited to no requirement', () => {
    const living = parseLivingSpec(
      [
        '## Purpose',
        '',
        'Why.',
        '',
        '## Requirements',
        '',
        '### Requirement: X',
        '',
        '#### Scenario: Real',
        '',
        '- **WHEN** a',
        '',
        '## Notes',
        '',
        '#### Scenario: Stray',
      ].join('\n'),
    )
    expect(living.requirementScenarioCounts.get('X')).toBe(1)
    expect(living.requirementScenarioNames.get('X')).toEqual(['Real'])
  })

  test('hollowing a living scenario out to its header is a drop the count arm catches', () => {
    const living = parseLivingSpec(
      [
        '## Purpose',
        '',
        'Why.',
        '',
        '## Requirements',
        '',
        '### Requirement: X',
        '',
        '#### Scenario: Kept',
        '',
        '- **WHEN** a',
        '',
        '#### Scenario: Hollowed',
        '',
        '- **WHEN** b',
      ].join('\n'),
    )
    const delta = parseDeltaSpec(
      [
        '## MODIFIED Requirements',
        '',
        '### Requirement: X',
        '',
        'The system SHALL x.',
        '',
        '#### Scenario: Kept',
        '',
        '- **WHEN** a',
        '',
        '#### Scenario: Hollowed',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    const drops = findScenarioDrops([{ capability: 'x', ops: delta.ops }], new Map([['x', living]]))
    // The name arm sees both names on both sides; the count arm is what refuses.
    expect(drops).toHaveLength(1)
    expect(drops[0]!.missingNames).toEqual([])
    expect(scenarioDropMessage(drops[0]!)).toBe(
      'MODIFIED "X" drops scenario count from 2 to 1. The modified block has 2 scenarios; the current spec has 2 scenarios. It adds none.',
    )
  })

  test('a delta reproducing a bodyless living header is not a phantom loss', () => {
    const block = ['#### Scenario: Real', '', '- **WHEN** a', '', '#### Scenario: Hollow']
    const living = parseLivingSpec(
      [
        '## Purpose',
        '',
        'Why.',
        '',
        '## Requirements',
        '',
        '### Requirement: X',
        '',
        ...block,
      ].join('\n'),
    )
    const delta = parseDeltaSpec(
      [
        '## MODIFIED Requirements',
        '',
        '### Requirement: X',
        '',
        'The system SHALL x.',
        '',
        ...block,
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    // Both sides read one real scenario and two names — gating one counter and
    // not the other is what used to manufacture a 2 -> 1 loss here.
    expect(living.requirementScenarioCounts.get('X')).toBe(1)
    expect(delta.ops[0]!.scenarioCount).toBe(1)
    expect(
      findScenarioDrops([{ capability: 'x', ops: delta.ops }], new Map([['x', living]])),
    ).toEqual([])
  })
})

// Ported from openspec's `findOrphanedRequirements`
// (src/core/parsers/requirement-blocks.ts, 1.13.1). Behaviour is the same at
// the 1.11.0 pin — the reader there ignores these blocks too, it just says
// nothing about them.
describe('orphaned requirements', () => {
  test('a requirement above the first section carries no section', () => {
    const p = parseDeltaSpec(
      ['### Requirement: Stray', '', 'The system SHALL x.', '', '## ADDED Requirements', ''].join(
        '\n',
      ),
      'specs/x/spec.md',
      'x',
    )
    expect(p.orphanedRequirements).toEqual([{ name: 'Stray', section: undefined, line: 1 }])
  })

  test('a requirement under a non-delta section names that section', () => {
    const p = parseDeltaSpec(
      ['## ADDED Requirements', '', '## Notes', '', '### Requirement: Stray ###', ''].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    // The name is normalized, so the closing ATX run is gone here too.
    expect(p.orphanedRequirements).toEqual([{ name: 'Stray', section: 'Notes', line: 5 }])
  })

  test('requirements inside delta sections and inside fences are not orphans', () => {
    const p = parseDeltaSpec(
      [
        '## Notes',
        '',
        '```md',
        '### Requirement: Fenced',
        '```',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Real',
        '',
        'The system SHALL x.',
        '',
        '#### Scenario: s',
        '',
        '- **WHEN** a',
        '- **THEN** b',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.orphanedRequirements).toEqual([])
    expect(p.ops).toHaveLength(1)
  })

  // openspec 1.16.1 (#2207) matches the header on the comment-masked line and
  // the `## ` sections on the verbatim ones.
  const REAL = '## ADDED Requirements\n\n### Requirement: Real\n\nThe system SHALL x.\n'
  const ORPHAN_FIXTURES = [
    `<!--\n### Requirement: Draft\n-->\n${REAL}`,
    `${REAL}\n## Notes\n\n<!-- ### Requirement: Inline -->\n`,
    `${REAL}\n## Notes\n\n<!--\n### Requirement: Draft\n\nThe system SHALL draft.\n-->\n`,
    `${REAL}\n<!--\n## DEPRECATED Requirements\n### Requirement: Draft\n-->\n`,
    `${REAL}\n## Notes\n\n<!-- todo\n\n### Requirement: Never closed\n`,
    `${REAL}\n<!--\n## Notes\n-->\n### Requirement: After a commented section\n`,
    `\`\`\`md\n<!--\n\`\`\`\n### Requirement: After a fenced opener\n\n${REAL}`,
    `<!--\n\`\`\`md\n-->\n### Requirement: Inside the fence\n\`\`\`\n-->\n${REAL}`,
    `<!--\n\`\`\`md\n\`\`\`\n-->\n### Requirement: After a fence in a comment\n\n${REAL}`,
    `## Notes\n\n### Requirement: Trailing <!-- aside -->\n\n${REAL}`,
    `## Notes\n\n<!-- a --> ### Requirement: After a closed comment\n\n${REAL}`,
    `## Notes\n\n### Requirement: <!-- all of it -->\n\n${REAL}`,
    `## Notes\n\n<!--> ### Requirement: Not closed by <!-->\n\n${REAL}`,
    `## Notes\n\n<!-- x --!>\n### Requirement: After a bang close\n\n${REAL}`,
    `﻿<!--\r\n### Requirement: Draft\r\n-->\r\n### Requirement: Visible\r\n\r\n${REAL}`,
  ]

  test('a commented-out requirement header is no orphan', () => {
    expect(
      parseDeltaSpec(ORPHAN_FIXTURES[0]!, 'specs/x/spec.md', 'x').orphanedRequirements,
    ).toEqual([])
    // A `## ` inside a comment still moves the section the header sits under.
    expect(
      parseDeltaSpec(ORPHAN_FIXTURES[5]!, 'specs/x/spec.md', 'x').orphanedRequirements,
    ).toEqual([{ name: 'After a commented section', section: 'Notes', line: 10 }])
  })

  test("every fixture answers as the pinned binary's parseDeltaSpec", async () => {
    const upstream = (await import(
      join(openspecPackageDir(), 'dist/core/parsers/requirement-blocks.js')
    )) as {
      parseDeltaSpec: (text: string) => {
        orphanedRequirements: { name: string; section: string | null; line: number }[]
      }
    }
    const answered = ORPHAN_FIXTURES.map((text) => ({
      text,
      ours: parseDeltaSpec(text, 'specs/x/spec.md', 'x').orphanedRequirements.map((o) => ({
        ...o,
        section: o.section ?? null,
      })),
      theirs: upstream.parseDeltaSpec(text).orphanedRequirements,
    }))
    for (const { text, ours, theirs } of answered)
      expect({ text, found: ours }).toEqual({ text, found: theirs })
    // The set reaches both verdicts.
    expect(answered.filter((a) => a.theirs.length === 0).length).toBeGreaterThan(4)
    expect(answered.filter((a) => a.theirs.length > 0).length).toBeGreaterThan(4)
  })
})

describe('requirement header keyword case', () => {
  const block = (header: string, name: string, scenario: string) =>
    [
      header,
      '',
      `The system SHALL ${name}.`,
      '',
      `#### Scenario: ${scenario}`,
      '',
      '- **WHEN** a',
      '- **THEN** b',
      '',
    ].join('\n')

  test('ADDED reads lower-, upper- and mixed-case keywords', () => {
    const p = parseDeltaSpec(
      [
        '## ADDED Requirements',
        '',
        block('### requirement: Lower', 'lower', 's1'),
        block('### REQUIREMENT: Upper', 'upper', 's2'),
        block('### ReQuIrEmEnT: Mixed', 'mixed', 's3'),
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops.map((o) => [o.operation, o.name, o.scenarioCount])).toEqual([
      ['ADDED', 'Lower', 1],
      ['ADDED', 'Upper', 1],
      ['ADDED', 'Mixed', 1],
    ])
    expect(p.emptySections).toEqual([])
  })

  test('MODIFIED reads a case-variant keyword and keeps its scenario names', () => {
    const p = parseDeltaSpec(
      ['## MODIFIED Requirements', '', block('### REQUIREMENT: Alpha', 'alpha', 's1')].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops).toHaveLength(1)
    expect(p.ops[0]!.operation).toBe('MODIFIED')
    expect(p.ops[0]!.name).toBe('Alpha')
    expect(p.ops[0]!.scenarioNames).toEqual(['s1'])
  })

  test('REMOVED reads a case-variant plain header', () => {
    const p = parseDeltaSpec(
      ['## REMOVED Requirements', '', '### requirement: Alpha', ''].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops.map((o) => [o.operation, o.name])).toEqual([['REMOVED', 'Alpha']])
    expect(p.emptySections).toEqual([])
  })

  test('a case-variant header closes the block above it instead of joining it', () => {
    const p = parseDeltaSpec(
      [
        '## MODIFIED Requirements',
        '',
        block('### Requirement: Alpha', 'alpha', 's1'),
        block('### requirement: Beta', 'beta', 's2'),
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops.map((o) => [o.name, o.scenarioNames])).toEqual([
      ['Alpha', ['s1']],
      ['Beta', ['s2']],
    ])
  })

  test('the captured name keeps its own case', () => {
    const p = parseDeltaSpec(
      ['## ADDED Requirements', '', block('### requirement: LOUD Name', 'x', 's1')].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops[0]!.name).toBe('LOUD Name')
  })

  test('an orphaned case-variant header is still reported as orphaned', () => {
    const p = parseDeltaSpec(
      ['## Notes', '', '### REQUIREMENT: Stray', ''].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.orphanedRequirements).toEqual([{ name: 'Stray', section: 'Notes', line: 3 }])
  })

  test('the REMOVED bullet form stays case-sensitive, as the binary is', () => {
    const p = parseDeltaSpec(
      [
        '## REMOVED Requirements',
        '',
        '- `### requirement: Alpha`',
        '- `### REQUIREMENT: Beta`',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops).toEqual([])
    expect(p.emptySections).toEqual(['REMOVED'])
  })

  test('FROM:/TO: rename keywords stay case-sensitive, as the binary is', () => {
    const p = parseDeltaSpec(
      [
        '## RENAMED Requirements',
        '',
        '- from: `### Requirement: Alpha`',
        '- to: `### Requirement: Beta`',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops).toEqual([])
    expect(p.unpairedRenames).toEqual([])
    expect(p.emptySections).toEqual(['RENAMED'])
  })

  test('a case-variant Requirement: inside a FROM:/TO: pair is still read', () => {
    const p = parseDeltaSpec(
      [
        '## RENAMED Requirements',
        '',
        '- FROM: `### requirement: Alpha`',
        '- TO: `### REQUIREMENT: Beta`',
        '',
      ].join('\n'),
      'specs/x/spec.md',
      'x',
    )
    expect(p.ops).toEqual([])
    expect(p.emptySections).toEqual(['RENAMED'])
  })

  test('a living spec reads case-variant requirement headers', () => {
    const living = parseLivingSpec(
      [
        '## Purpose',
        '',
        'Why.',
        '',
        '## Requirements',
        '',
        '### requirement: Alpha',
        '',
        'The system SHALL a.',
        '',
        '#### Scenario: s1',
        '',
        '- **WHEN** a',
        '- **THEN** b',
        '',
      ].join('\n'),
    )
    expect([...living.requirementNames]).toEqual(['Alpha'])
    expect(living.requirementScenarioCounts.get('Alpha')).toBe(1)
    expect(living.requirementScenarioNames.get('Alpha')).toEqual(['s1'])
  })
})

// Round 3: one fence-aware scan. Fences are found on the raw lines first, and
// an HTML comment can neither open nor close on a fenced line.
describe('scanDocument: fences first, then comments', () => {
  test('a "<!--" inside a fenced example opens no comment, so nothing after it is hidden', () => {
    const text = [
      '## MODIFIED Requirements',
      '',
      '### Requirement: X',
      '',
      'The system SHALL x.',
      '',
      '#### Scenario: explain',
      '',
      '```html',
      '<!-- note',
      '```',
      '',
      '#### Scenario: kept',
      '',
      '- **WHEN** a',
    ].join('\n')
    const p = parseDeltaSpec(text, 'specs/x/spec.md', 'x')
    expect(p.ops[0]!.scenarioNames).toEqual(['explain', 'kept'])
    expect(p.ops[0]!.scenarioCount).toBe(2)
    expect(scanDocument(text).masked).toEqual(text.split('\n'))
  })

  test('a "-->" inside a fence does not close a comment opened before it', () => {
    const lines = ['<!--', '```', '-->', '```', '#### Scenario: hidden', '-->', 'after']
    const { fenced, masked } = scanDocument(lines.join('\n'))
    expect(fenced).toEqual([false, true, true, true, false, false, false])
    expect(masked.map((l) => l.trim())).toEqual(['', '', '', '', '', '', 'after'])
  })

  test('a fence opener inside a comment is still a fence, as the raw-line reader sees it', () => {
    const { fenced } = scanDocument(['<!-- example', '```', '-->', '### Requirement: Y'].join('\n'))
    expect(fenced).toEqual([false, true, true, true])
  })

  test('masking keeps every line length and column', () => {
    const lines = ['a <!-- b --> c', '<!-- open', 'still', 'shut --> d']
    const masked = maskHtmlComments(lines, [false, false, false, false])
    expect(masked.map((l) => l.length)).toEqual(lines.map((l) => l.length))
    expect(masked[0]).toBe(`a ${' '.repeat(10)} c`)
    expect(masked[3]!.endsWith(' d')).toBe(true)
    expect(masked[3]!.trim()).toBe('d')
  })

  test('the BOM is stripped unless the scan keeps it; line endings always fold', () => {
    const text = '\uFEFF## Requirements\r\n\r\nx'
    expect(scanDocument(text).source).toEqual(['## Requirements', '', 'x'])
    expect(scanDocument(text, { keepBom: true }).source).toEqual(['\uFEFF## Requirements', '', 'x'])
  })
})

describe('parseLivingSpec: two views of one scan', () => {
  const living = [
    '# X',
    '',
    '## Purpose',
    '',
    'Why.',
    '',
    '## Requirements',
    '',
    '### Requirement: X',
    '',
    'The system SHALL x.',
    '',
    '#### Scenario: real',
    '',
    '- **WHEN** a',
    '',
    '<!--',
    '#### Scenario: commented',
    '',
    '- **WHEN** b',
    '-->',
  ].join('\n')

  test('the advisory view drops a commented scenario; the top level and the archive view read it', () => {
    const spec = parseLivingSpec(living)
    expect(spec.advisory.requirementScenarioNames.get('X')).toEqual(['real'])
    expect(spec.requirementScenarioNames.get('X')).toEqual(['real', 'commented'])
    expect(spec.requirementScenarioCounts.get('X')).toBe(2)
    expect(spec.archive.requirementScenarioNames.get('X')).toEqual(['real', 'commented'])
    expect(spec.archive.requirementScenarioCounts.get('X')).toBe(2)
  })

  test('the archive view carries every structure kind, a commented delta header included', () => {
    const spec = parseLivingSpec(`${living}\n\n<!--\n## REMOVED Requirements\n-->\n`)
    expect(spec.advisory.hasDeltaHeaders).toBe(false)
    expect(spec.hasDeltaHeaders).toBe(true)
    expect(spec.archive.structureIssues).toEqual([
      { kind: 'delta-header', line: 24, name: '## REMOVED Requirements' },
    ])
  })
})

// The scenario baseline is the first `## Requirements` section's blocks, as the
// binary's `extractRequirementsSection` windows them. A same-named block under a
// later section is the structure check's finding; it must not replace the baseline
// and invent a scenario drop the binary never reports.
describe('parseLivingSpec: the scenario baseline is the first Requirements section', () => {
  const REQ = (scenarios: string[]) =>
    [
      '### Requirement: Widget rendering',
      '',
      'The system SHALL render.',
      '',
      ...scenarios.flatMap((n) => [`#### Scenario: ${n}`, '', '- **WHEN** a', '']),
    ].join('\n')
  const text = [
    '## Purpose',
    '',
    'Why.',
    '',
    '## Requirements',
    '',
    REQ(['Render a widget']),
    '## Notes',
    '',
    REQ(['Render a widget', 'Render twice']),
  ].join('\n')

  test('a later copy under ## Notes neither replaces the names nor the counts', () => {
    const spec = parseLivingSpec(text)
    expect(spec.requirementScenarioNames.get('Widget rendering')).toEqual(['Render a widget'])
    expect(spec.requirementScenarioCounts.get('Widget rendering')).toBe(1)
    expect(spec.requirementBlocks.get('Widget rendering')).not.toContain('Render twice')
  })

  test('the structure check still sees the outside block, and the name still exists', () => {
    const spec = parseLivingSpec(text)
    expect(spec.requirementNames.has('Widget rendering')).toBe(true)
    expect(spec.structureIssues.map((i) => i.kind)).toContain('requirement-outside-requirements')
  })

  test('a MODIFIED that keeps the first section scenario drops nothing', () => {
    const living = parseLivingSpec(text)
    const delta = parseDeltaSpec(
      `## MODIFIED Requirements\n\n${REQ(['Render a widget'])}`,
      'specs/w/spec.md',
      'w',
    )
    expect(
      findScenarioDrops([{ capability: 'w', ops: delta.ops }], new Map([['w', living]])),
    ).toEqual([])
  })

  test('a requirement living only outside the section has no baseline to drop from', () => {
    const outside = parseLivingSpec(
      ['## Requirements', '', '## Notes', '', REQ(['Render a widget', 'Render twice'])].join('\n'),
    )
    expect(outside.requirementScenarioNames.get('Widget rendering')).toBeUndefined()
    expect(outside.requirementBlocks.get('Widget rendering')).toContain('Render twice')
  })
})

// openspec 1.14.2's `findUnappliedContent`: text the archive's merge never reads.
describe('findUnappliedContent', () => {
  const REQ =
    '### Requirement: R\n\nThe system SHALL r.\n\n#### Scenario: s\n\n- **WHEN** a\n- **THEN** b\n'

  test('a foreign section with prose is reported at its header', () => {
    const found = findUnappliedContent(`## ADDED Requirements\n\n${REQ}\n## Notes\n\nSome prose.\n`)
    expect(found).toEqual([{ section: 'Notes', line: 12 }])
    expect(describeUnappliedContent(found[0]!, true)).toBe('Section "## Notes"')
  })

  test('a preamble above the first section is reported; a `# ` title is not', () => {
    expect(
      findUnappliedContent(`# Title\n\nIntro text.\n\n## ADDED Requirements\n\n${REQ}`),
    ).toEqual([{ section: null, line: 3 }])
    expect(findUnappliedContent(`# Title\n\n## ADDED Requirements\n\n${REQ}`)).toEqual([])
  })

  test('prose before the first ADDED/MODIFIED requirement is reported; a stray ### is not', () => {
    expect(findUnappliedContent(`## MODIFIED Requirements\n\nWhy.\n\n${REQ}`)).toEqual([
      { section: 'MODIFIED Requirements', line: 3 },
    ])
    expect(findUnappliedContent(`## ADDED Requirements\n\n### Divider\n\n${REQ}`)).toEqual([])
  })

  test('comments, an empty foreign section, a visible Purpose and REMOVED bodies are not', () => {
    expect(
      findUnappliedContent(
        `<!-- note -->\n## Purpose\n\nWhy.\n\n## Empty\n\n## ADDED Requirements\n\n<!-- aside -->\n${REQ}\n## REMOVED Requirements\n\n- \`### Requirement: Old\`\n\n**Reason**: gone\n`,
      ),
    ).toEqual([])
  })

  test("every fixture answers as the pinned binary's parseDeltaSpec", async () => {
    const upstream = (await import(
      join(openspecPackageDir(), 'dist/core/parsers/requirement-blocks.js')
    )) as { parseDeltaSpec: (text: string) => { unappliedContent: UnappliedContent[] } }
    for (const text of [
      `## ADDED Requirements\n\n${REQ}\n## Notes\n\nSome prose.\n`,
      `# Title\n\nIntro text.\n\n## ADDED Requirements\n\n${REQ}`,
      `## MODIFIED Requirements\n\nWhy.\n\n${REQ}`,
      `## ADDED Requirements\n\n### Divider\n\n${REQ}`,
      `<!-- note -->\n## Purpose\n\nWhy.\n\n## Empty\n\n## ADDED Requirements\n\n<!-- aside -->\n${REQ}`,
      `<!--\n## Purpose\n-->\nWhy.\n\n## ADDED Requirements\n\n${REQ}`,
      `## ADDED Requirements\n\n\`\`\`\n## Fenced\n\`\`\`\n${REQ}`,
      `\uFEFFIntro\r\n## ADDED Requirements\r\n\r\n${REQ}`,
      'No sections at all.\n',
      '',
    ])
      expect({ text, found: findUnappliedContent(text) }).toEqual({
        text,
        found: upstream.parseDeltaSpec(text).unappliedContent,
      })
  })

  test('a CRLF delta reports the same lines as its LF form', () => {
    const lf = `## ADDED Requirements\n\n${REQ}\n## Notes\n\nSome prose.\n`
    expect(findUnappliedContent(lf.replace(/\n/g, '\r\n'))).toEqual(findUnappliedContent(lf))
  })
})

// --- openspec 1.16.0 / 1.16.1: fences, closed headings, own names, the unspaced header --------
//
// Each fixture is answered by cospec's reader and by the pinned dist's own
// function, so a future divergence fails here. The dist's `code-fence`,
// `requirement-blocks` and `spec-structure` modules are imported by path.

const DIST = join(openspecPackageDir(), 'dist/core/parsers')

interface UpstreamBlocks {
  parseDeltaSpec: (text: string) => {
    added: { name: string }[]
    modified: { name: string }[]
    removed: string[]
    renamed: { from: string; to: string }[]
    orphanedRequirements: { name: string; section: string | null; line: number }[]
    unappliedContent: UnappliedContent[]
    sectionPresence: Record<'added' | 'modified' | 'removed' | 'renamed', boolean>
  }
  extractRequirementsSection: (text: string) => {
    headerLine: string
    bodyBlocks: { name: string }[]
  }
  isUnrecognizedDeltaSection: (section: string | null) => boolean
  stripClosingSequence: (title: string) => string
}

const importDist = async <T>(file: string): Promise<T> => (await import(join(DIST, file))) as T

const REQ_BLOCK =
  '### Requirement: A\n\nThe system SHALL a.\n\n#### Scenario: s\n\n- **WHEN** a\n- **THEN** b\n'
const OTHER_BLOCK = REQ_BLOCK.replace('A', 'B')

describe('the fence rule (openspec 1.16.0, #2131)', () => {
  // [lines, the mask upstream's own tests pin for them]
  const VECTORS: [string[], boolean[]][] = [
    [
      ['Run ```npm test``` first.', '```npm test``` must pass.', '### Requirement: B', 'text'],
      [false, false, false, false],
    ],
    [
      ['```npm test``` must pass.', '### Requirement: After'],
      [false, false],
    ],
    [
      ['```js `x`', '### Requirement: After'],
      [false, false],
    ],
    [
      ['~~~ `x`', '### Requirement: hidden', '~~~', 'after'],
      [true, true, true, false],
    ],
    [
      ['```ts\r', 'const a = 1\r', '```\r', 'after\r'],
      [true, true, true, false],
    ],
    [
      ['````md', '```', '### Requirement: Inner', '````', 'after'],
      [true, true, true, true, false],
    ],
    [
      ['``` ts', '# x', '```', 'after'],
      [true, true, true, false],
    ],
    [
      ['  ~~~md', '### Requirement: hidden', '  ~~~', 'after'],
      [true, true, true, false],
    ],
    [
      ['```', '### Requirement: hidden'],
      [true, true],
    ],
  ]

  for (const [lines, mask] of VECTORS)
    test(`the mask of ${JSON.stringify(lines)} is ${JSON.stringify(mask)}, and the pinned dist's own`, async () => {
      const upstream = await importDist<{ buildCodeFenceMask: (lines: string[]) => boolean[] }>(
        'code-fence.js',
      )
      expect(buildCodeFenceMask(lines)).toEqual(mask)
      expect(buildCodeFenceMask(lines)).toEqual(upstream.buildCodeFenceMask(lines))
    })

  test('an inline triple-backtick line hides no requirement below it', () => {
    const text = `## ADDED Requirements\n\n${REQ_BLOCK}\n\`\`\`npm test\`\`\` must pass.\n\n${OTHER_BLOCK}`
    expect(parseDeltaSpec(text, 'specs/x/spec.md', 'x').ops.map((o) => o.name)).toEqual(['A', 'B'])
    expect(scanDocument(text).fenced.some(Boolean)).toBe(false)
  })
})

describe('closing runs on `##` headings, the unspaced header and inherited names answer as the pinned dist', () => {
  const ADDED = `## ADDED Requirements\n\n${REQ_BLOCK}`
  const DELTA_FIXTURES: string[] = [
    // closing runs on the four delta sections
    ADDED.replace('## ADDED Requirements', '## ADDED Requirements ##'),
    ADDED.replace('## ADDED Requirements', '## ADDED Requirements\t##'),
    ADDED.replace('## ADDED Requirements', '## ADDED Requirements ###   '),
    `${ADDED}\n## MODIFIED Requirements ##\n\n${OTHER_BLOCK}`,
    `## REMOVED Requirements ##\n\n- \`### Requirement: A\`\n`,
    '## RENAMED Requirements ##\n\n- FROM: `### Requirement: A`\n- TO: `### Requirement: B`\n',
    // a run not preceded by a space or tab is part of the title
    ADDED.replace('## ADDED Requirements', '## ADDED Requirements#'),
    ADDED.replace('## ADDED Requirements', '## ADDED Requirements ##'),
    `## C#\n\nSome prose about C#.\n\n${ADDED}`,
    `## ##\n\nSome prose.\n\n${ADDED}`,
    // orphans name the stripped section
    `${ADDED}\n## Notes ##\n\n### Requirement: Old\n\nThe system SHALL old.\n`,
    `${ADDED}\n## DEPRECATED Requirements ##\n\n### Requirement: Old\n\nThe system SHALL old.\n`,
    `${ADDED}\n## DEPRECATED Requirements\n\n### Requirement: Old\n\nThe system SHALL old.\n`,
    `${ADDED}\n## Non-functional Requirements\n\n### Requirement: Old\n\nThe system SHALL old.\n`,
    `${ADDED}\n## Requirements\n\n### Requirement: Old\n\nThe system SHALL old.\n`,
    `${ADDED}\n## ADDED  Requirements\n\n### Requirement: Old\n\nThe system SHALL old.\n`,
    // unapplied content names the stripped section too
    `${ADDED}\n## Notes ##\n\nSome prose.\n`,
    `## ADDED Requirements ##\n\nWhy.\n\n${REQ_BLOCK}`,
    // an inline triple-backtick line is not a fence
    `${ADDED}\n\`\`\`npm test\`\`\` must pass.\n\n## MODIFIED Requirements\n\n${OTHER_BLOCK}`,
    // sections named for properties every object inherits
    `${ADDED}\n## constructor\n\n### Requirement: Old\n\nThe system SHALL old.\n`,
    `${ADDED}\n## __proto__\n\n### Requirement: Old\n\nThe system SHALL old.\n`,
    `${ADDED}\n## toString\n\n### Requirement: Old\n\nThe system SHALL old.\n`,
    `${ADDED}\n## hasOwnProperty\n\n### Requirement: Old\n\nThe system SHALL old.\n`,
    `## constructor\n\nProse about constructors.\n`,
    `## __proto__\n\nProse about prototypes.\n`,
    `## valueOf\n\n${REQ_BLOCK}`,
  ]

  test("every fixture's operations, orphans, unapplied content and header answer as the dist's parseDeltaSpec", async () => {
    const upstream = await importDist<UpstreamBlocks>('requirement-blocks.js')
    for (const text of DELTA_FIXTURES) {
      const ours = parseDeltaSpec(text, 'specs/x/spec.md', 'x')
      const theirs = upstream.parseDeltaSpec(text)
      const named = (op: string): string[] =>
        ours.ops.filter((o) => o.operation === op).map((o) => o.name ?? '')
      expect({
        text,
        added: named('ADDED'),
        modified: named('MODIFIED'),
        removed: named('REMOVED'),
        header: ours.headerPresent,
        orphans: ours.orphanedRequirements.map((o) => ({ ...o, section: o.section ?? null })),
        unapplied: findUnappliedContent(text),
      }).toEqual({
        text,
        added: theirs.added.map((b) => b.name),
        modified: theirs.modified.map((b) => b.name),
        removed: theirs.removed,
        header: Object.values(theirs.sectionPresence).some(Boolean),
        orphans: theirs.orphanedRequirements,
        unapplied: theirs.unappliedContent,
      })
    }
  })

  test('the fixtures reach every verdict: closed sections found, an NBSP run not, an inherited name not', async () => {
    const upstream = await importDist<UpstreamBlocks>('requirement-blocks.js')
    const present = (i: number): boolean =>
      Object.values(upstream.parseDeltaSpec(DELTA_FIXTURES[i]!).sectionPresence).some(Boolean)
    expect([0, 1, 2, 3, 4, 5].map(present)).toEqual([true, true, true, true, true, true])
    expect([6, 7].map(present)).toEqual([false, false])
    expect([23, 24].map(present)).toEqual([false, false])
  })

  test('a closed `## ADDED Requirements ##` is a delta section: header present, requirement applied', () => {
    const p = parseDeltaSpec(DELTA_FIXTURES[0]!, 'specs/x/spec.md', 'x')
    expect(p.headerPresent).toBe(true)
    expect(p.ops.map((o) => [o.operation, o.name])).toEqual([['ADDED', 'A']])
    expect(p.orphanedRequirements).toEqual([])
  })

  test('an orphan under a closed section names the section without its closing run', () => {
    const p = parseDeltaSpec(DELTA_FIXTURES[11]!, 'specs/x/spec.md', 'x')
    expect(p.orphanedRequirements).toEqual([
      { name: 'Old', section: 'DEPRECATED Requirements', line: 14 },
    ])
  })

  test('a section named constructor, __proto__ or toString is no delta section', () => {
    for (const title of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) {
      const p = parseDeltaSpec(`## ${title}\n\n${REQ_BLOCK}`, 'specs/x/spec.md', 'x')
      expect({ title, header: p.headerPresent, ops: p.ops.length }).toEqual({
        title,
        header: false,
        ops: 0,
      })
      expect(p.orphanedRequirements).toEqual([{ name: 'A', section: title, line: 3 }])
    }
  })

  test('a living spec with a section named constructor or __proto__ holds no delta header', () => {
    for (const title of ['constructor', '__proto__', 'toString']) {
      const spec = parseLivingSpec(`${LIVING_X}\n## ${title}\n\nProse.\n`)
      expect({
        title,
        headers: spec.hasDeltaHeaders,
        advisory: spec.advisory.hasDeltaHeaders,
      }).toEqual({ title, headers: false, advisory: false })
    }
  })

  const LIVING_X = [
    '# X Specification',
    '',
    '## Purpose',
    '',
    'Why this exists, said at some length.',
    '',
    '## Requirements',
    '',
    REQ_BLOCK,
  ].join('\n')

  test('a closed `## Purpose ##` and `## Requirements ##` are read as the unclosed headings', () => {
    const spec = parseLivingSpec(
      LIVING_X.replace('## Purpose', '## Purpose ##').replace(
        '## Requirements',
        '## Requirements ##',
      ),
    )
    expect(spec.hasPurpose).toBe(true)
    expect(spec.hasRequirements).toBe(true)
    expect(spec.purposeText).toBe('Why this exists, said at some length.')
    expect([...spec.requirementNames]).toEqual(['A'])
    expect(spec.structureIssues).toEqual([])
    expect(spec.advisory.hasPurpose).toBe(true)
  })

  test('a closed delta header inside a living spec is still a structure issue', () => {
    const spec = parseLivingSpec(`${LIVING_X}\n## ADDED Requirements ##\n\nStray.\n`)
    expect(spec.hasDeltaHeaders).toBe(true)
    expect(spec.structureIssues.map((s) => s.kind)).toEqual(['delta-header'])
  })

  const STRUCTURE_FIXTURES: string[] = [
    LIVING_X,
    `${LIVING_X}\n### Requirement: A\n\nThe system SHALL again.\n`,
    // the unspaced header (#2133)
    `${LIVING_X}\n###Requirement: A\n\nThe system SHALL again.\n`,
    `${LIVING_X}\n###Requirement:A\n\nThe system SHALL again.\n`,
    `${LIVING_X}\n## Notes\n\n###Requirement: Stray\n`,
    `${LIVING_X}\n## Notes\n\n### Requirement: Stray\n`,
    '# X\n\n## Purpose\n\nPurpose.\n\n###Requirement: Early\n\n## Requirements\n\n###Requirement: Ok\n',
    // closed headings (#2205)
    LIVING_X.replace('## Requirements', '## Requirements ##'),
    LIVING_X.replace('## Requirements', '## Requirements ##').replace(
      '### Requirement: A',
      '### Requirement: A ###',
    ) + '\n### Requirement: A\n\nDup.\n',
    `${LIVING_X}\n## ADDED Requirements ##\n\nStray.\n`,
    `${LIVING_X}\n## MODIFIED Requirements\t###\n\nStray.\n`,
    `${LIVING_X}\n## REMOVED Requirements#\n\nNot a delta header.\n`,
    // fences and CRLF
    `${LIVING_X}\n\`\`\`md\n###Requirement: Hidden\n\`\`\`\n`,
    `${LIVING_X}\n\`\`\`npm test\`\`\` must pass.\n\n###Requirement: Seen\n`,
    LIVING_X.replace(/\n/g, '\r\n'),
  ]

  test("findLivingStructureIssues answers as the dist's findMainSpecStructureIssues, kind and line", async () => {
    const upstream = await importDist<{
      findMainSpecStructureIssues: (text: string) => { kind: string; line: number }[]
    }>('spec-structure.js')
    for (const text of STRUCTURE_FIXTURES) {
      const ours = findLivingStructureIssues(text).map((i) => ({
        kind: String(i.kind),
        line: i.line,
      }))
      const theirs = upstream
        .findMainSpecStructureIssues(text)
        .map((i) => ({ kind: i.kind, line: i.line }))
      expect({ text, found: ours }).toEqual({ text, found: theirs })
    }
    // The set reaches both verdicts, the unspaced shapes and the closed ones among them.
    const verdicts = STRUCTURE_FIXTURES.map((t) => findLivingStructureIssues(t).length > 0)
    expect(verdicts.filter(Boolean).length).toBeGreaterThan(7)
    expect(verdicts.filter((v) => !v).length).toBeGreaterThan(4)
  })

  test("a living spec's requirements are the ones the dist's extractRequirementsSection finds", async () => {
    const upstream = await importDist<UpstreamBlocks>('requirement-blocks.js')
    for (const text of [
      LIVING_X,
      LIVING_X.replace('## Requirements', '## Requirements ##'),
      LIVING_X.replace('## Requirements', '## Requirements\t###  '),
    ]) {
      const theirs = upstream.extractRequirementsSection(text).bodyBlocks.map((b) => b.name)
      expect({ text, names: [...parseLivingSpec(text).requirementNames] }).toEqual({
        text,
        names: theirs,
      })
    }
  })

  // `Requirements#` is no `## Requirements` header, to the dist and to cospec alike. The dist then
  // reads no requirement at all; cospec's `requirementNames` is not scoped to that section (a
  // requirement under any `## ` section is a living requirement), so the two agree on the header
  // and on the structure verdict instead, which is what refuses the archive.
  test('a `## Requirements#` heading is no requirements section, and its requirement sits outside one', async () => {
    const upstream = await importDist<UpstreamBlocks>('requirement-blocks.js')
    const text = LIVING_X.replace('## Requirements', '## Requirements#')
    expect(upstream.extractRequirementsSection(text).bodyBlocks).toEqual([])
    expect(parseLivingSpec(text).hasRequirements).toBe(false)
    expect(findLivingStructureIssues(text).map((i) => i.kind)).toEqual([
      'requirement-outside-requirements',
    ])
  })

  test("the closing-run rule is the dist's: a run counts only after a space or a tab", async () => {
    const upstream = await importDist<UpstreamBlocks>('requirement-blocks.js')
    for (const title of [
      'Purpose ##',
      'Purpose #',
      'Purpose\t##',
      'Purpose#',
      'C#',
      'Purpose ##',
      '##',
      'A ## B ##',
    ])
      expect({
        title,
        section: parseDeltaSpec(`## ${title}\n\n### Requirement: A\n`, 'specs/x/spec.md', 'x')
          .orphanedRequirements[0]?.section,
      }).toEqual({ title, section: upstream.stripClosingSequence(title) })
  })
})
