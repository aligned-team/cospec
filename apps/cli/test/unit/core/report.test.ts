import { describe, expect, test } from 'bun:test'
import { stripVTControlCharacters } from 'node:util'

import {
  exitCode,
  type Issue,
  type ItemReport,
  renderHuman,
  renderJson,
  type ReportJson,
  summarize,
  toFindings,
} from '../../../src/core/report.ts'

function issue(partial: Partial<Issue> & Pick<Issue, 'level' | 'rule'>): Issue {
  return { path: 'proposal.md', message: 'msg', ...partial }
}

const sample: ItemReport[] = [
  {
    id: 'add-widget',
    kind: 'change',
    type: 'feat',
    valid: false,
    issues: [
      issue({
        level: 'ERROR',
        rule: 'deltas/scenario-depth',
        path: 'specs/widgets/spec.md',
        line: 14,
        message: 'scenario heading uses 3 hashtags; must be `#### Scenario:`',
      }),
      issue({
        level: 'ERROR',
        rule: 'blockers/dangling-ref',
        path: 'blocking-changes.md',
        line: 7,
        message: '`add-auth` is not an active or archived change',
        hint: '`cospec list` shows active changes; fix the slug or remove the entry',
        fixable: false,
      }),
      issue({
        level: 'WARNING',
        rule: 'proposal/why-substantive',
        message: '## Why is shorter than 50 characters',
      }),
    ],
  },
  { id: 'fix-null-crash', kind: 'change', type: 'fix', valid: true, issues: [] },
]

describe('summarize', () => {
  test('counts by level and by rule', () => {
    const summary = summarize(sample)
    expect(summary.errors).toBe(2)
    expect(summary.warnings).toBe(1)
    expect(summary.infos).toBe(0)
    expect(summary.byRule['deltas/scenario-depth']).toBe(1)
    expect(summary.byRule['blockers/dangling-ref']).toBe(1)
  })
})

describe('exitCode', () => {
  test('errors fail regardless of strict', () => {
    expect(exitCode(sample)).toBe(1)
    expect(exitCode(sample, true)).toBe(1)
  })

  test('warnings only fail under strict', () => {
    const warnOnly: ItemReport[] = [
      { id: 'x', kind: 'change', valid: true, issues: [issue({ level: 'WARNING', rule: 'a/b' })] },
    ]
    expect(exitCode(warnOnly)).toBe(0)
    expect(exitCode(warnOnly, true)).toBe(1)
  })

  test('info-only and clean pass in both modes', () => {
    const infoOnly: ItemReport[] = [
      { id: 'x', kind: 'change', valid: true, issues: [issue({ level: 'INFO', rule: 'meta/x' })] },
    ]
    expect(exitCode(infoOnly, true)).toBe(0)
    expect(exitCode([], true)).toBe(0)
  })
})

describe('renderJson', () => {
  test('matches the DESIGN §4.4 shape', () => {
    const parsed = JSON.parse(renderJson(sample)) as ReportJson
    expect(parsed.version).toBe(1)
    expect(parsed.items).toHaveLength(2)
    expect(parsed.items[0]!.issues[0]!.rule).toBe('deltas/scenario-depth')
    expect(parsed.items[0]!.issues[0]!.line).toBe(14)
    expect(parsed.summary).toEqual({
      errors: 2,
      warnings: 1,
      byRule: {
        'deltas/scenario-depth': 1,
        'blockers/dangling-ref': 1,
        'proposal/why-substantive': 1,
      },
    })
  })
})

describe('renderHuman', () => {
  const text = renderHuman(sample, { color: false })

  test('header counts changes and specs', () => {
    expect(text.startsWith('cospec validate — 2 changes, 0 specs\n')).toBe(true)
  })

  test('marks invalid and valid changes with type suffix', () => {
    expect(text).toContain('✗ add-widget  (feat)')
    expect(text).toContain('✓ fix-null-crash  (fix)')
  })

  test('renders rule id, path:line, message and hint', () => {
    expect(text).toContain('deltas/scenario-depth')
    expect(text).toContain('specs/widgets/spec.md:14')
    expect(text).toContain('hint: `cospec list` shows active changes')
  })

  test('footer pluralizes and reports failure', () => {
    expect(text).toContain('2 errors, 1 warning — validation failed')
  })

  test('passing footer when clean', () => {
    const clean = renderHuman([{ id: 'ok', kind: 'change', type: 'ci', valid: true, issues: [] }], {
      color: false,
    })
    expect(clean).toContain('0 errors, 0 warnings — validation passed')
  })

  test('folds valid specs into an aggregate line', () => {
    const withSpecs: ItemReport[] = [
      { id: 's1', kind: 'spec', valid: true, issues: [] },
      { id: 's2', kind: 'spec', valid: true, issues: [] },
    ]
    const out = renderHuman(withSpecs, { color: false })
    expect(out).toContain('specs: 2/2 valid')
    expect(out).not.toContain('✓ s1')
  })

  test('color false has no escape codes', () => {
    expect(text.includes('\x1b[')).toBe(false)
  })

  test('color true paints the marks, levels and hint with these codes', () => {
    const colored = renderHuman(sample, { color: true })
    expect(colored).toContain('\x1b[31m✗\x1b[0m add-widget')
    expect(colored).toContain('\x1b[32m✓\x1b[0m fix-null-crash')
    expect(colored).toContain('\x1b[31mERROR  \x1b[0m')
    expect(colored).toContain('\x1b[33mWARNING\x1b[0m')
    expect(colored).toContain(
      '\x1b[2mhint: `cospec list` shows active changes; fix the slug or remove the entry\x1b[0m',
    )
    expect(stripVTControlCharacters(colored)).toBe(text)
  })

  test('color true still colours with NO_COLOR set: the caller decides', () => {
    const before = process.env.NO_COLOR
    process.env.NO_COLOR = '1'
    try {
      expect(renderHuman(sample, { color: true })).toContain('\x1b[31m✗\x1b[0m')
    } finally {
      if (before === undefined) delete process.env.NO_COLOR
      else process.env.NO_COLOR = before
    }
  })
})

describe('toFindings (--report findings)', () => {
  const clean: ItemReport = { id: 'clean', kind: 'change', type: 'chore', valid: true, issues: [] }
  const items = [...sample, clean]

  test("keeps only the items with issues under the binary's report object, inside version 1", () => {
    const doc = toFindings(
      { items, summary: { errors: 1 }, root: { path: '/r', source: 'nearest' } },
      'all',
    )
    expect(doc).toEqual({
      version: 1,
      report: {
        kind: 'validation-findings',
        version: '1.0',
        scope: 'all',
        returnedItems: items.filter((i) => i.issues.length > 0).length,
        totalItems: items.length,
      },
      itemFindings: items.filter((i) => i.issues.length > 0),
      summary: { errors: 1 },
      root: { path: '/r', source: 'nearest' },
    })
  })

  test('a findings human report folds an issue-free change into the counts, as a valid spec is', () => {
    const out = renderHuman(items, { color: false, findingsOnly: true })
    expect(out).not.toContain('clean')
    expect(out).toContain('add-widget')
    expect(renderHuman(items, { color: false })).toContain('clean')
  })
})
