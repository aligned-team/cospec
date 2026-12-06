import { describe, expect, test } from 'bun:test'

import {
  benchmarkDataRows,
  checkedSurfaces,
  getSection,
  hasCommitSha,
  hasSection,
  parseProposal,
  parseSurfaces,
  revertSlugs,
} from '../../../src/core/proposal.ts'

describe('parseProposal', () => {
  test('extracts H2 sections case-insensitively with body text', () => {
    const p = parseProposal('## Why\n\nBecause.\n\n## What Changes\n\n- a\n')
    expect(hasSection(p, 'why')).toBe(true)
    expect(hasSection(p, 'What Changes')).toBe(true)
    expect(getSection(p, 'Why')!.body).toBe('Because.')
    expect(p.order).toEqual(['Why', 'What Changes'])
  })

  // `## Why ##` is the heading `Why` (CommonMark closing run), as the binary reads every `##`.
  test('a closing # run is no part of a section title', () => {
    const p = parseProposal('## Why ##\n\nBecause.\n\n## What Changes ###  \n\n- a\n\n## C#\n\nx\n')
    expect(p.order).toEqual(['Why', 'What Changes', 'C#'])
    expect(hasSection(p, 'why')).toBe(true)
    expect(getSection(p, 'What Changes')!.body).toBe('- a')
  })

  test('does not treat a fenced ## line as a section header', () => {
    const p = parseProposal('## Why\n\n```\n## Not a header\n```\n')
    expect(p.order).toEqual(['Why'])
  })
})

// proposal.md (and design.md, through the same parser) reads fences with the triple-backtick
// toggle it has always read, not the spec documents' CommonMark fence (openspec #2131): a line
// that starts with ``` flips "inside a fence", whatever follows and however many backticks, and a
// ~~~ line is no fence at all. A different reading moved the Surfaces nudges and the section
// rules both ways (spec-parsing-1-17, design decision 12). Every expectation below is main's parse of the
// same input; `own-artifact-fences.test.ts` holds the generated rows.
describe('parseProposal and parseSurfaces read fences as main does', () => {
  test('a ~~~ line is no fence, so a ## line between two is a section', () => {
    const p = parseProposal('## Why\n\n~~~md\n## Not a header\n~~~\n\n## What Changes\n\nx\n')
    expect(p.order).toEqual(['Why', 'Not a header', 'What Changes'])
  })

  test('a four-backtick line toggles like a three-backtick one', () => {
    const p = parseProposal(
      '## Why\n\n````md\n```\n## Not a header\n````\n\n## What Changes\n\nx\n',
    )
    expect(p.order).toEqual(['Why', 'Not a header'])
  })

  test('an inline triple-backtick line with no partner hides every heading after it', () => {
    const p = parseProposal('## Why\n\n```npm test``` must pass.\n\n## What Changes\n\nx\n')
    expect(p.order).toEqual(['Why'])
    expect(getSection(p, 'Why')!.body).toBe('```npm test``` must pass.\n\n## What Changes\n\nx')
  })

  test('a clean triple-backtick pair hides its checkbox, and so does an unpartnered inline line', () => {
    const fenced = '## Surfaces\n\n- [ ] deploy\n\n```\n- [x] integration\n```\n'
    expect([...checkedSurfaces(fenced)]).toEqual([])
    const inline = '## Surfaces\n\n```x``` is inline.\n- [x] deploy — runtime pin\n'
    expect([...checkedSurfaces(inline)]).toEqual([])
  })

  test('a ~~~ pair, or a four-backtick line closed by three, hides no flag', () => {
    expect([
      ...checkedSurfaces('## Surfaces\n\n- [ ] deploy\n\n~~~\n- [x] integration\n~~~\n'),
    ]).toEqual(['integration'])
    const text = '## Surfaces\n\n````md\n```\n- [x] integration\n````\n'
    expect(parseSurfaces(text).map((s) => s.token)).toEqual(['integration'])
  })

  test('a stray ~~~ above or inside the block hides no checked flag', () => {
    const flag = '- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)\n'
    expect([...checkedSurfaces(`## Surfaces\n\n~~~\n\n${flag}`)]).toEqual(['interactive'])
    expect([...checkedSurfaces(`~~~\n\n## Surfaces\n\n${flag}`)]).toEqual(['interactive'])
    expect([
      ...checkedSurfaces(`~~~\n\n## Surfaces\n\n${flag}\n## Notes\n\n~~~\nx\n~~~\n`),
    ]).toEqual(['interactive'])
  })

  // Review round three, C1 and C2: an H2 inside a fenced example never ends the block early, so
  // the flag after it stays a Surfaces flag.
  test('a fenced example heading after a stray fence line does not end the block', () => {
    const flag = '- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)\n'
    for (const body of [
      `~~~\n\n\`\`\`md\n## Example\n\`\`\`\n\n${flag}`,
      `\`\`\`\`md\n## Example\n\`\`\`\n\n${flag}`,
    ])
      expect([...checkedSurfaces(`## Why\n\nx\n\n## Surfaces\n\n${body}`)]).toEqual(['interactive'])
  })
})

// A closing run on `## Surfaces ##` makes it the same title as `## Surfaces`. parseProposal keeps
// one body per title, but the flags are read from every Surfaces section once one is closed, so
// stripping the run can never drop a flag main read.
describe('parseSurfaces with repeated Surfaces sections', () => {
  test('without a closing run, the last Surfaces section is the block, as on main', () => {
    const text = '## Surfaces\n\n- [x] interactive — ui\n\n## Surfaces\n\n- [ ] deploy\n'
    expect(parseSurfaces(text).map((s) => [s.token, s.checked, s.line])).toEqual([
      ['deploy', false, 6],
    ])
  })

  test('with a closing run, every Surfaces section is read, in either order', () => {
    const later = '## Surfaces\n\n- [x] interactive — ui\n\n## Surfaces ##\n\n- [ ] deploy\n'
    expect(parseSurfaces(later).map((s) => [s.token, s.checked, s.line])).toEqual([
      ['interactive', true, 2],
      ['deploy', false, 6],
    ])
    expect([...checkedSurfaces(later)]).toEqual(['interactive'])
    const earlier = '## Surfaces ##\n\n- [ ] bogus\n\n## Surfaces\n\n- [x] deploy — pin\n'
    expect(parseSurfaces(earlier).map((s) => s.token)).toEqual(['bogus', 'deploy'])
    expect([...checkedSurfaces(earlier)]).toEqual(['deploy'])
  })

  test('a closed Surfaces heading alone is the block', () => {
    expect([...checkedSurfaces('## Why\n\nx\n\n## Surfaces ##\n\n- [x] deploy — pin\n')]).toEqual([
      'deploy',
    ])
  })
})

describe('benchmarkDataRows', () => {
  test('counts data rows excluding the header and separator', () => {
    const body = '| metric | before | after |\n| --- | --- | --- |\n| latency | 100ms | 50ms |'
    expect(benchmarkDataRows(body)).toBe(1)
  })

  test('a table with only a header has zero data rows', () => {
    expect(benchmarkDataRows('| metric | before | after |\n| --- | --- | --- |')).toBe(0)
  })
})

describe('checkedSurfaces', () => {
  test('reads checked flags from the ## Surfaces block', () => {
    const text = '## Surfaces\n\n- [x] deploy — runtime pin\n- [ ] interactive\n'
    expect([...checkedSurfaces(text)]).toEqual(['deploy'])
  })

  test('a checkbox inside a fenced code example is not a live flag', () => {
    const text = [
      '## Surfaces',
      '',
      '- [ ] deploy',
      '',
      '```',
      "- [x] integration — illustrative example, don't count this",
      '```',
    ].join('\n')
    // The real items are all unchecked; the fenced line must not leak through.
    expect(checkedSurfaces(text).has('integration')).toBe(false)
    expect(checkedSurfaces(text).size).toBe(0)
  })

  // `parseSurfaces` has no malformed-line path — an unmatched line is skipped
  // outright — so a narrow marker set made a `+ [x] deploy` flag silently
  // unread, taking its soft nudges (design/*, verification/*,
  // meta/surface-unmet) and its `proposal/surfaces-vocab` check with it.
  test('reads every CommonMark list marker', () => {
    for (const marker of ['-', '*', '+', '1.', '1)', '999999999.']) {
      expect([...checkedSurfaces(`## Surfaces\n\n${marker} [x] deploy — runtime pin\n`)]).toEqual([
        'deploy',
      ])
    }
  })

  test('an unchecked widened flag is read as declared-but-unchecked', () => {
    const items = parseSurfaces('## Surfaces\n\n+ [ ] deploy\n1. [x] interactive\n')
    expect(items.map((i) => [i.token, i.checked])).toEqual([
      ['deploy', false],
      ['interactive', true],
    ])
  })

  test('a widened flag carrying an unknown token still reaches the vocab rule', () => {
    expect(parseSurfaces('## Surfaces\n\n+ [x] telepathy\n')[0]!.token).toBe('telepathy')
  })
})

describe('revert citation helpers', () => {
  test('revertSlugs extracts backticked slugs', () => {
    expect(revertSlugs('Reverting `add-widget` and `add-thing`.')).toEqual([
      'add-widget',
      'add-thing',
    ])
  })

  test('hasCommitSha detects a 7–40 hex sha', () => {
    expect(hasCommitSha('reverts abc1234')).toBe(true)
    expect(hasCommitSha('no sha here')).toBe(false)
  })
})
