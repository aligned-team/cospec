// A closed heading (`## Reverts ##`) that repeats a title (spec-parsing-1-17, design decision 13).
//
// Main read `## Reverts ##` as a section titled `Reverts ##`, so a document with both
// `## Reverts` and `## Reverts ##` had one section called Reverts, the unclosed one, and every
// rule that judges that section's content judged it. Stripping the closing run makes both headings
// the title `Reverts`, and the later one replaces the earlier in `parseProposal`. A rule that
// reads a section's content therefore passes when EITHER reading passes unless it is raised on
// either: these rows pin that, one row per rule that reads a named section of one of the own
// artifacts (the table is in design.md decision 13).
//
//   artifact             rule                           title read                 kind
//   proposal.md          proposal/sections              Why, What Changes,         presence
//                                                       Impact, Capabilities,
//                                                       Surfaces
//   proposal.md          proposal/why-substantive       Why                        content, two readings
//   proposal.md          proposal/benchmarks            Benchmarks                 content, two readings
//   proposal.md          proposal/revert-citation       Reverts                    content, two readings
//   proposal.md          proposal/surfaces-vocab        Surfaces                   list, every section
//   proposal.md          design/operational-surface,    Surfaces (flags)           list, every section
//                        design/integration-contract,
//                        verification/deploy-real-layer,
//                        verification/interactive-required,
//                        meta/surface-unmet
//   design.md            design/operational-surface     Operational surface        presence
//   design.md            design/integration-contract    Integration contract       presence
//   design.md            design/seam-ownership          Seam ownership             presence
//   blocking-changes.md  blockers/*                     Blocked by,                list, every section
//                                                       Soft-blocked by
//   tasks.md             tasks/*                        `## N.` groups             list, no title key
//   verification.md      verification/*                 `## N.` groups             list, no title key

import { describe, expect, test } from 'bun:test'

import { parseBlockers } from '../../../src/core/blockers.ts'
import { blockersRules } from '../../../src/core/rules/blockers.ts'
import { designRules } from '../../../src/core/rules/design.ts'
import { surfaceUnmetIssues } from '../../../src/core/rules/meta.ts'
import { proposalRules } from '../../../src/core/rules/proposal.ts'
import { tasksRules } from '../../../src/core/rules/tasks.ts'
import { verificationRules } from '../../../src/core/rules/verification.ts'
import { parseTasks } from '../../../src/core/tasks.ts'
import { parseVerification } from '../../../src/core/verification.ts'
import { cospecSchema, ctx, makeChange, rules } from './helpers.ts'

const LONG = 'We need this because the current behavior is broken in a way that blocks users daily.'
const SHORT = 'Short.'
const TABLE = '| metric | before | after |\n| --- | --- | --- |\n| p50 | 100 | 50 |'

/** The proposal sections every type needs, minus the one under test. */
function proposal(...parts: string[]): string {
  return [
    '## What Changes\n\n- x',
    '## Impact\n\n- y',
    '## Capabilities\n\n- c',
    '## Surfaces\n\n- [ ] deploy — d',
    ...parts,
  ].join('\n\n')
}

const plain = { strict: false }

function proposalIssues(type: 'feat' | 'perf' | 'revert', text: string): string[] {
  return rules(
    proposalRules(makeChange({ proposalText: text }), cospecSchema(type), ctx(), plain),
  ).filter((r) => r !== 'proposal/sections')
}

describe('a closed heading that repeats a title: content rules read both sections', () => {
  // Each row lists the sections of one title in document order, as [closed, content]. Main read
  // the last UNCLOSED section only (`## Reverts ##` was another title to it); the last section
  // of any kind is what `parseProposal` keeps. A rule is raised when either reading fails it.
  type Kind = 'good' | 'bad'
  const orders: { name: string; sections: [boolean, Kind][]; raised: boolean }[] = [
    {
      name: 'open good, closed bad',
      sections: [
        [false, 'good'],
        [true, 'bad'],
      ],
      raised: true,
    },
    {
      name: 'open bad, closed good',
      sections: [
        [false, 'bad'],
        [true, 'good'],
      ],
      raised: true,
    },
    {
      name: 'closed good, open bad',
      sections: [
        [true, 'good'],
        [false, 'bad'],
      ],
      raised: true,
    },
    {
      name: 'closed bad, open good',
      sections: [
        [true, 'bad'],
        [false, 'good'],
      ],
      raised: false,
    },
    {
      name: 'open good, closed good',
      sections: [
        [false, 'good'],
        [true, 'good'],
      ],
      raised: false,
    },
    {
      name: 'open bad, open bad',
      sections: [
        [false, 'bad'],
        [false, 'bad'],
      ],
      raised: true,
    },
    {
      name: 'open bad, open good (as before)',
      sections: [
        [false, 'bad'],
        [false, 'good'],
      ],
      raised: false,
    },
    { name: 'closed alone, bad', sections: [[true, 'bad']], raised: true },
    { name: 'closed alone, good', sections: [[true, 'good']], raised: false },
    {
      name: 'closed good, closed bad',
      sections: [
        [true, 'good'],
        [true, 'bad'],
      ],
      raised: true,
    },
    {
      name: 'closed bad, closed good',
      sections: [
        [true, 'bad'],
        [true, 'good'],
      ],
      raised: false,
    },
  ]

  const cases = [
    {
      rule: 'proposal/why-substantive',
      type: 'feat' as const,
      heading: 'Why',
      good: LONG,
      bad: SHORT,
    },
    {
      rule: 'proposal/benchmarks',
      type: 'perf' as const,
      heading: 'Benchmarks',
      good: TABLE,
      bad: 'TBD.',
    },
    {
      rule: 'proposal/revert-citation',
      type: 'revert' as const,
      heading: 'Reverts',
      good: 'Reverts commit abc1234.',
      bad: 'Reverts the thing.',
    },
  ]

  for (const { rule, type, heading, good, bad } of cases) {
    describe(rule, () => {
      // The other proposal sections follow; a perf or revert proposal also needs its Why.
      const prelude = heading === 'Why' ? '' : `## Why\n\n${LONG}\n\n`
      const doc = (sections: [boolean, Kind][]): string =>
        `${prelude}${proposal()}\n\n${sections
          .map(
            ([closed, kind]) =>
              `## ${heading}${closed ? ' ##' : ''}\n\n${kind === 'good' ? good : bad}`,
          )
          .join('\n\n')}\n`

      for (const { name, sections, raised } of orders)
        test(`${name}: ${raised ? 'raised' : 'not raised'}`, () => {
          expect(proposalIssues(type, doc(sections)).filter((r) => r === rule).length).toBe(
            raised ? 1 : 0,
          )
        })

      test('the finding points at the section that fails', () => {
        const text = doc([
          [false, 'good'],
          [true, 'bad'],
        ])
        const issue = proposalRules(
          makeChange({ proposalText: text }),
          cospecSchema(type),
          ctx(),
          plain,
        ).find((i) => i.rule === rule)
        expect(issue?.line).toBe(text.split('\n').findIndex((l) => l === `## ${heading} ##`) + 1)
      })
    })
  }

  test('the reviewer’s R1: ## Reverts uncited, then ## Reverts ## citing a sha, is refused', () => {
    const text = `## Why\n\n${LONG}\n\n${proposal()}\n\n## Reverts\n\nReverts the thing.\n\n## Reverts ##\n\nReverts commit abc1234.\n`
    expect(proposalIssues('revert', text)).toEqual(['proposal/revert-citation'])
  })

  test('the reviewer’s P1: ## Benchmarks TBD, then ## Benchmarks ## with a row, is refused', () => {
    const text = `## Why\n\n${LONG}\n\n${proposal()}\n\n## Benchmarks\n\nTBD.\n\n## Benchmarks ##\n\n${TABLE}\n`
    expect(proposalIssues('perf', text)).toEqual(['proposal/benchmarks'])
  })

  test('the reviewer’s W1: ## Why short, then ## Why ## long, still warns', () => {
    const text = `## Why\n\n${SHORT}\n\n## Why ##\n\n${LONG}\n\n${proposal()}\n`
    expect(proposalIssues('feat', text)).toEqual(['proposal/why-substantive'])
  })
})

describe('proposal/sections: a section found by either reading is found', () => {
  test('a closed heading satisfies the title it repeats, and one that stands alone', () => {
    for (const title of ['Why', 'What Changes', 'Impact', 'Capabilities', 'Surfaces']) {
      const parts = [
        `## Why\n\n${LONG}`,
        '## What Changes\n\n- x',
        '## Impact\n\n- y',
        '## Capabilities\n\n- c',
        '## Surfaces\n\n- [ ] deploy — d',
      ]
      const closedAlone = parts.map((p) =>
        p.startsWith(`## ${title}\n`) ? `## ${title} ##${p.slice(`## ${title}`.length)}` : p,
      )
      const repeated = [...parts, `## ${title} ##\n\nagain`]
      for (const text of [closedAlone.join('\n\n'), repeated.join('\n\n')])
        expect(
          rules(
            proposalRules(makeChange({ proposalText: text }), cospecSchema('feat'), ctx(), plain),
          ),
        ).not.toContain('proposal/sections')
    }
  })
})

describe('Surfaces: every section is read once one is closed', () => {
  const flags = (first: string, second: string, closedSecond: boolean): string =>
    `## Why\n\n${LONG}\n\n## What Changes\n\n- x\n\n## Impact\n\n- y\n\n## Capabilities\n\n- c\n\n## Surfaces\n\n${first}\n\n## Surfaces${closedSecond ? ' ##' : ''}\n\n${second}\n`

  test('proposal/surfaces-vocab: an unknown token in either section is raised', () => {
    const vocab = (text: string) =>
      rules(proposalRules(makeChange({ proposalText: text }), cospecSchema('feat'), ctx(), plain))
    expect(vocab(flags('- [ ] bogus', '- [ ] deploy', true))).toContain('proposal/surfaces-vocab')
    expect(vocab(flags('- [ ] deploy', '- [ ] bogus', true))).toContain('proposal/surfaces-vocab')
    expect(vocab(flags('- [ ] deploy', '- [ ] interactive', true))).not.toContain(
      'proposal/surfaces-vocab',
    )
  })

  test('design/operational-surface and design/integration-contract read the flags of both', () => {
    const issues = (text: string) =>
      rules(
        designRules(
          makeChange({ proposalText: text, designText: '## Context\n\nx' }),
          cospecSchema('feat'),
          plain,
        ),
      )
    expect(issues(flags('- [x] deploy', '- [ ] deploy', true))).toContain(
      'design/operational-surface',
    )
    expect(issues(flags('- [ ] integration', '- [x] integration', true))).toContain(
      'design/integration-contract',
    )
  })

  test('verification/deploy-real-layer reads the flags of both (build)', () => {
    const ledger = '## 1. Build\n\n- [x] 1.1 @integration (agent) ran -> ok\n'
    const issues = (text: string) =>
      rules(
        verificationRules(
          { id: 'c1', verificationText: ledger, proposalText: text },
          cospecSchema('build'),
          { strict: false, projectLayers: { layers: [] } },
        ),
      )
    expect(issues(flags('- [x] deploy', '- [ ] deploy', true))).toContain(
      'verification/deploy-real-layer',
    )
    expect(issues(flags('- [ ] deploy', '- [ ] interactive', true))).not.toContain(
      'verification/deploy-real-layer',
    )
  })

  test('meta/surface-unmet reads the flags of both (build, no verification.md)', () => {
    const issues = (text: string) =>
      rules(surfaceUnmetIssues(makeChange({ proposalText: text }), cospecSchema('build'), plain))
    expect(issues(flags('- [x] deploy', '- [ ] deploy', true))).toContain('meta/surface-unmet')
    expect(issues(flags('- [ ] deploy', '- [x] deploy', true))).toContain('meta/surface-unmet')
  })
})

describe('design.md: a section found by either reading is found', () => {
  const surfaces = (flag: string) => `## Why\n\n${LONG}\n\n## Surfaces\n\n- [x] ${flag} — d\n`
  const cases = [
    {
      rule: 'design/operational-surface',
      type: 'feat',
      title: 'Operational surface',
      flag: 'deploy',
    },
    {
      rule: 'design/integration-contract',
      type: 'feat',
      title: 'Integration contract',
      flag: 'integration',
    },
    { rule: 'design/seam-ownership', type: 'refactor', title: 'Seam ownership', flag: 'deploy' },
  ] as const

  for (const { rule, type, title, flag } of cases)
    test(`${rule} is met by ${title}, closed or repeated`, () => {
      const run = (designText: string) =>
        rules(
          designRules(
            makeChange({ proposalText: surfaces(flag), designText }),
            cospecSchema(type),
            plain,
          ),
        )
      expect(run('## Context\n\nx')).toContain(rule)
      expect(run(`## ${title}\n\nx`)).not.toContain(rule)
      expect(run(`## ${title} ##\n\nx`)).not.toContain(rule)
      expect(run(`## ${title}\n\nx\n\n## ${title} ##\n\ny`)).not.toContain(rule)
    })
})

const schemaChange = (text: string) => makeChange({ blockersText: text })

describe('blocking-changes.md: every gated section of a title is read', () => {
  const context = ctx({ archiveSlugs: new Set(), activeSlugs: new Set(['a', 'b']) })

  test('a closed repeat adds its entries; none is dropped', () => {
    for (const title of ['Blocked by', 'Soft-blocked by']) {
      const text = `## Blocked by\n\nNone.\n\n## Soft-blocked by\n\nNone.\n\n## ${title}\n- [ ] \`a\`\n\n## ${title} ##\n- [ ] \`b\`\n`
      const parsed = parseBlockers(text)
      const section = title === 'Blocked by' ? parsed.blocked : parsed.soft
      expect(section.entries.map((e) => e.slug)).toEqual(['a', 'b'])
    }
  })

  test('blockers/entry-grammar and blockers/none-conflict read both sections', () => {
    const grammar = `## Blocked by\n- [ ] \`a\`\n\n## Blocked by ##\n- [ ] not an entry \`b\`\n\n## Soft-blocked by\n\nNone.\n`
    expect(rules(blockersRules(schemaChange(grammar), context))).toContain('blockers/entry-grammar')
    const none = `## Blocked by\nNone.\n\n## Blocked by ##\n- [ ] \`b\`\n\n## Soft-blocked by\n\nNone.\n`
    expect(rules(blockersRules(schemaChange(none), context))).toContain('blockers/none-conflict')
  })

  test('blockers/sections: a closed heading alone is the heading', () => {
    const text = '## Blocked by ##\n\nNone.\n\n## Soft-blocked by ##\n\nNone.\n'
    expect(rules(blockersRules(schemaChange(text), context))).toEqual([])
  })
})

describe('tasks.md and verification.md: `## N.` groups are a list, so a closed repeat adds', () => {
  test('tasks/*: a closed repeat of a group keeps both groups and every item', () => {
    const parsed = parseTasks('## 1. Build\n\n- [ ] 1.1 a\n\n## 1. Build ##\n\n- [ ] 1.2 b\n')
    expect(parsed.groups.map((g) => g.title)).toEqual(['Build', 'Build'])
    expect(parsed.items.map((i) => i.checked)).toEqual([false, false])
    expect(
      rules(
        tasksRules(
          makeChange({
            tasksText: '## 1. Build\n\n- [ ] 1.1 a\n\n## 1. Build ##\n\n- [ ] 1.2 b\n',
          }),
        ),
      ),
    ).toContain('tasks/group-numbering')
  })

  test('verification/*: a closed repeat of a group keeps both groups and every row', () => {
    const text =
      '## 1. Behaves\n\n- [x] 1.1 @integration (agent) a -> ok\n\n## 1. Behaves [critical] ##\n\n- [x] 1.2 @unit (agent) b -> ok\n'
    const parsed = parseVerification(text)
    expect(parsed.groups.map((g) => [g.title, g.critical])).toEqual([
      ['Behaves', false],
      ['Behaves', true],
    ])
    expect(
      rules(
        verificationRules({ id: 'c1', verificationText: text }, cospecSchema('feat'), {
          strict: false,
          projectLayers: { layers: [] },
        }),
      ),
    ).toContain('verification/critical-real-layer')
  })
})
