import { describe, expect, test } from 'bun:test'

import { groupsOutOfSequence, parseTasks } from '../../../src/core/tasks.ts'

describe('parseTasks', () => {
  test('parses groups and checkbox items with state', () => {
    const text = `## 1. Build

- [ ] 1.1 implement
- [x] 1.2 test
`
    const p = parseTasks(text)
    expect(p.groups).toHaveLength(1)
    expect(p.groups[0]!.num).toBe(1)
    expect(p.items).toHaveLength(2)
    expect(p.items[0]!.checked).toBe(false)
    expect(p.items[1]!.checked).toBe(true)
  })

  test('flags malformed checkbox lines with a corrected form', () => {
    for (const bad of ['-[ ] do it', '* [ ] do it', '- [X ] do it']) {
      const p = parseTasks(bad)
      expect(p.malformed).toHaveLength(1)
      expect(p.items).toHaveLength(0)
    }
  })

  test('tolerates a leading top-level heading before the first group', () => {
    const text = `# Tasks

## 1. Build

- [ ] 1.1 implement
`
    const p = parseTasks(text)
    expect(p.groups).toHaveLength(1)
    expect(p.groups[0]!.num).toBe(1)
    expect(p.groups[0]!.title).toBe('Build')
    expect(p.items).toHaveLength(1)
  })

  test('ignores checkbox-like content inside fenced code', () => {
    const p = parseTasks('```\n- [ ] not a task\n```\n')
    expect(p.items).toHaveLength(0)
    expect(p.malformed).toHaveLength(0)
  })

  // tasks.md reads fences with the triple-backtick toggle it has always read, not the spec
  // documents' CommonMark fence (openspec #2131): a line that starts with ``` flips "inside a
  // fence", whatever follows the backticks and however many there are, and a ~~~ line is no fence
  // at all. A different reading moved the tasks gate both ways (spec-parsing-1-17, design decision 12).
  // Every expectation below is main's parse of the same input; `own-artifact-fences.test.ts`
  // holds the generated rows.
  test('a ~~~ line is no fence, so a closed ~~~ pair hides no checkbox line', () => {
    const p = parseTasks(
      '## 1. Build\n\n- [ ] 1.1 real\n\n~~~\n- [ ] 1.2 unfinished\n-[ ] nor this\n~~~\n',
    )
    expect(p.items.map((i) => i.text)).toEqual(['1.1 real', '1.2 unfinished'])
    expect(p.malformed).toHaveLength(1)
  })

  test('a stray ~~~ that a later ~~~ pair closes hides no task between them', () => {
    const p = parseTasks(
      '## 1. Build\n\n- [x] 1.1 done\n\n~~~\n\n- [ ] 1.2 not done\n\n## 2. Notes\n\n~~~\ncospec archive c1\n~~~\n',
    )
    expect(p.items.map((i) => [i.text, i.checked])).toEqual([
      ['1.1 done', true],
      ['1.2 not done', false],
    ])
  })

  test('a stray ~~~ line hides no task after it', () => {
    const p = parseTasks('## 1. Build\n\n- [x] 1.1 done\n\n~~~\n\n- [ ] 1.2 not done\n')
    expect(p.items.map((i) => [i.text, i.checked])).toEqual([
      ['1.1 done', true],
      ['1.2 not done', false],
    ])
  })

  test('a four-backtick line toggles like a three-backtick one, so the ``` after it closes it', () => {
    const p = parseTasks('````md\nexample\n```\n\n- [ ] 1.2 Add a covering test\n')
    expect(p.items.map((i) => i.text)).toEqual(['1.2 Add a covering test'])
  })

  test('a four-backtick opener closed by three, then a later four-backtick pair, hides no task', () => {
    const p = parseTasks(
      '## 1. Build\n\n- [x] 1.1 done\n\n````md\nan example tasks file:\n```\n- [ ] 1.2 Add a covering test\n\n## 2. Notes\n\n````\ncospec archive c1\n````\n',
    )
    expect(p.items.map((i) => i.checked)).toEqual([true, false])
  })

  test('the closing four-backtick line of a fence holding three opens a fence to the end', () => {
    const p = parseTasks('````md\n```\n- [ ] 1.2 inside the outer fence\n````\n\n- [ ] 1.1 after\n')
    expect(p.items.map((i) => i.text)).toEqual(['1.2 inside the outer fence'])
  })

  test('an inline triple-backtick line toggles the fence, so the next pair reads the task it holds', () => {
    const p = parseTasks(
      '## 1. Build\n\n```npm test``` must pass after every task.\n\n- [x] 1.1 done\n\n```\n- [ ] 1.2 not done\n```\n',
    )
    expect(p.items.map((i) => [i.text, i.checked])).toEqual([['1.2 not done', false]])
  })

  test('an inline triple-backtick line with no partner hides every line after it', () => {
    const p = parseTasks('```npm test``` must pass.\n\n## 1. Build\n\n- [ ] 1.1 implement\n')
    expect(p.groups).toEqual([])
    expect(p.items).toEqual([])
  })

  test('a lone unclosed ``` line hides every task after it', () => {
    const p = parseTasks('## 1. Build\n\n- [x] 1.1 done\n\n```\n\n- [ ] 1.2 not done\n')
    expect(p.items.map((i) => i.checked)).toEqual([true])
  })

  test('a clean triple-backtick pair still hides the example it holds', () => {
    const p = parseTasks(
      '## 1. Build\n\n- [ ] 1.1 real\n\n```\n- [ ] example\n```\n\n- [ ] 1.2 real\n',
    )
    expect(p.items.map((i) => i.text)).toEqual(['1.1 real', '1.2 real'])
  })

  test('a closing run on a group heading is not part of its title', () => {
    const p = parseTasks('## 1. Build ##\n\n- [ ] 1.1 x\n')
    expect(p.groups.map((g) => [g.num, g.title])).toEqual([[1, 'Build']])
  })

  test('groupsOutOfSequence detects a gap', () => {
    expect(
      groupsOutOfSequence([
        { num: 1, title: 'a', line: 1 },
        { num: 3, title: 'b', line: 2 },
      ]),
    ).toBe(true)
    expect(
      groupsOutOfSequence([
        { num: 1, title: 'a', line: 1 },
        { num: 2, title: 'b', line: 2 },
      ]),
    ).toBe(false)
  })
})

// openspec 1.13.1 widened its `TASK_LINE_PATTERN` to every CommonMark list
// marker. cospec's detector follows the marker set but not the leniency: a
// widened line is a loud `tasks/checkbox-grammar` ERROR, never a second
// accepted grammar, and never a silent drop.
describe('parseTasks — CommonMark list markers (openspec 1.13.1 parity)', () => {
  const WIDENED = ['*', '+', '1.', '1)', '9)', '999999999.']

  test('only the canonical `- ` marker yields a trackable item', () => {
    for (const marker of WIDENED) {
      for (const box of [' ', 'x', 'X']) {
        const p = parseTasks(`${marker} [${box}] 1.1 do it\n`)
        expect(p.items).toHaveLength(0)
        expect(p.malformed).toHaveLength(1)
        expect(p.malformed[0]!.corrected).toBe(`- [${box === ' ' ? ' ' : 'x'}] 1.1 do it`)
      }
    }
  })

  test('a widened marker with an unrecognised box is reported, never ignored', () => {
    for (const marker of ['-', '*', '+', '1.', '1)']) {
      for (const box of ['~', '', ' x', 'WIP']) {
        const p = parseTasks(`${marker} [${box}] 1.1 do it\n`)
        expect(p.items).toHaveLength(0)
        expect(p.malformed).toHaveLength(1)
      }
    }
  })

  test('a box holding an unrecognised marker never reads as done', () => {
    // `[ x]` and `[~]` are checkbox-like, so they are reported; neither can
    // reach `items`, so neither can satisfy the archive tasks gate.
    for (const raw of ['- [~] 1.1 do it', '- [ x] 1.1 do it', '- [] 1.1 do it']) {
      const p = parseTasks(`${raw}\n`)
      expect(p.items).toHaveLength(0)
      expect(p.malformed[0]!.raw).toBe(raw)
    }
  })

  test('link bullets are not checkbox lines (upstream `(?![([])` guard)', () => {
    for (const raw of [
      '- [Some doc](./doc.md)',
      '- [1](./one)',
      '+ [A](https://example.com)',
      '1. [ref][target]',
    ]) {
      const p = parseTasks(`${raw}\n`)
      expect(p.items).toHaveLength(0)
      expect(p.malformed).toHaveLength(0)
    }
  })

  test('a whitespace-only box keeps counting despite the link guard', () => {
    // Upstream's exception: `- [ ](./x)` could still hide open work, so the
    // guard may not drop it.
    const p = parseTasks('- [ ](./x)\n')
    expect(p.malformed).toHaveLength(1)
  })

  test('an ordered marker wider than nine digits is not a list marker', () => {
    const p = parseTasks('1234567890. [ ] 1.1 do it\n')
    expect(p.items).toHaveLength(0)
    expect(p.malformed).toHaveLength(0)
  })
})
