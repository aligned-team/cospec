import { describe, expect, test } from 'bun:test'

import {
  computeVerificationVerdict,
  CORE_LAYERS,
  defaultOwner,
  isKnownLayer,
  parseVerification,
} from '../../../src/core/verification.ts'

describe('parseVerification — groups', () => {
  test('parses a group heading and its rows', () => {
    const p = parseVerification(
      ['## 1. Login works', '- [ ] 1.1 @e2e (agent) drive the flow -> lands on /home'].join('\n'),
    )
    expect(p.groups).toHaveLength(1)
    expect(p.groups[0]!.num).toBe(1)
    expect(p.groups[0]!.title).toBe('Login works')
    expect(p.groups[0]!.critical).toBe(false)
    expect(p.groups[0]!.rows).toHaveLength(1)
    expect(p.rows).toHaveLength(1)
  })

  test('detects and strips a trailing [critical] marker', () => {
    const p = parseVerification(
      '## 2. Payment settles [critical]\n- [ ] 2.1 @integration hit stripe -> 200',
    )
    expect(p.groups[0]!.critical).toBe(true)
    expect(p.groups[0]!.title).toBe('Payment settles')
  })

  test('tolerates a leading top-level heading before the first group', () => {
    const p = parseVerification(
      [
        '# Verification',
        '',
        '## 1. Login works',
        '- [ ] 1.1 @e2e (agent) drive the flow -> lands on /home',
      ].join('\n'),
    )
    expect(p.groups).toHaveLength(1)
    expect(p.groups[0]!.num).toBe(1)
    expect(p.groups[0]!.title).toBe('Login works')
    expect(p.rows).toHaveLength(1)
  })

  // The ledger reads fences with the triple-backtick toggle it has always read, not the spec
  // documents' CommonMark fence (openspec #2131): a line that starts with ``` flips "inside a
  // fence", whatever follows and however many backticks, and a ~~~ line is no fence at all. A
  // different reading moved the ledger gates both ways (spec-parsing-1-17, design decision 12). Every
  // expectation below is main's parse of the same input; `own-artifact-fences.test.ts` holds the
  // generated rows.
  test('a closed ~~~ pair hides no row or group heading', () => {
    const p = parseVerification(
      [
        '## 1. G',
        '- [ ] 1.1 @unit real -> x',
        '~~~',
        '## 2. Shown',
        '- [ ] 2.1 @unit a real row -> x',
        '~~~',
      ].join('\n'),
    )
    expect(p.groups.map((g) => g.num)).toEqual([1, 2])
    expect(p.rows.map((r) => `${r.group}.${r.index}`)).toEqual(['1.1', '2.1'])
  })

  test('the closing four-backtick line of a fence holding three opens a fence to the end', () => {
    const p = parseVerification(
      [
        '## 1. G',
        '````md',
        '```',
        '- [ ] 1.1 @unit inside -> x',
        '````',
        '- [ ] 1.2 @unit after -> x',
      ].join('\n'),
    )
    expect(p.rows.map((r) => `${r.group}.${r.index}`)).toEqual(['1.1'])
  })

  test('an inline triple-backtick line with no partner hides every row after it', () => {
    const p = parseVerification(
      ['## 1. G', '```npm test``` must pass.', '- [ ] 1.1 @unit after -> x'].join('\n'),
    )
    expect(p.rows).toEqual([])
  })

  // An example row in a fence CommonMark leaves open to the end of the file is code, and so is
  // it here: it never counts as a group's row or as a [critical] group's non-@unit row
  // (review round three, C3 and C4).
  test('a row in a four-backtick fence closed by three is no row, so its group has none', () => {
    const p = parseVerification(
      [
        '## 1. Widgets behave [critical]',
        '- [x] 1.1 @integration (agent) render a widget -> rendered',
        '## 2. Widgets survive a restart [critical]',
        'A row for this group will look like:',
        '````md',
        '- [x] 2.1 @integration (agent) restart the server -> widgets still rendered',
        '```',
      ].join('\n'),
    )
    expect(p.groups.map((g) => [g.num, g.rows.length])).toEqual([
      [1, 1],
      [2, 0],
    ])
  })

  test('a row after an unclosed ``` is no row', () => {
    const p = parseVerification(
      [
        '## 1. Widgets behave [critical]',
        '- [x] 1.1 @unit (agent) render a widget -> rendered',
        'An integration row will look like:',
        '```',
        '- [x] 1.2 @integration (agent) render a widget end to end -> rendered',
      ].join('\n'),
    )
    expect(p.rows.map((r) => r.layer)).toEqual(['unit'])
  })

  // The hard gate `archive/verification-incomplete` reads these rows and the 1.17.0 binary has
  // no ledger, so a planned row hidden behind a stray fence line would be a false archive PASS.
  test('a planned row after a four-backtick opener closed only by three is read', () => {
    const p = parseVerification(
      [
        '## 1. G',
        '- [x] 1.1 @unit (agent) done -> ok',
        '````md',
        'example of a row:',
        '```',
        '- [ ] 1.2 @unit (agent) planned -> x',
      ].join('\n'),
    )
    expect(p.rows.map((r) => [`${r.group}.${r.index}`, r.state])).toEqual([
      ['1.1', 'verified'],
      ['1.2', 'planned'],
    ])
  })

  test('a planned row after a stray ~~~ line is read', () => {
    const p = parseVerification(
      [
        '## 1. G',
        '- [x] 1.1 @unit (agent) done -> ok',
        '~~~',
        '- [ ] 1.2 @unit (agent) planned -> x',
      ].join('\n'),
    )
    expect(p.rows.map((r) => r.state)).toEqual(['verified', 'planned'])
  })

  // Any later fence line closes a stray opener under a CommonMark-only reading and hides every
  // row between them, so the planned row would leave the ledger and the gate.
  test('a planned row behind a stray ~~~ that a later ~~~ pair closes is read', () => {
    const p = parseVerification(
      [
        '## 1. Widgets behave [critical]',
        '- [x] 1.1 @integration (agent) render a widget -> rendered',
        '~~~',
        '- [ ] 1.2 @integration (agent) render two widgets -> two widgets rendered',
        'Re-run the whole ledger with:',
        '~~~',
        'cospec verify c1',
        '~~~',
      ].join('\n'),
    )
    expect(p.rows.map((r) => r.state)).toEqual(['verified', 'planned'])
  })

  test('a planned row behind a four-backtick opener closed by three, then a later four-backtick pair, is read', () => {
    const p = parseVerification(
      [
        '## 1. Widgets behave [critical]',
        '- [x] 1.1 @integration (agent) render a widget -> rendered',
        '````md',
        'example of a row:',
        '```',
        '- [ ] 1.2 @integration (agent) render two widgets -> two widgets rendered',
        'Re-run with:',
        '````',
        'cospec verify c1',
        '````',
      ].join('\n'),
    )
    expect(p.rows.map((r) => r.state)).toEqual(['verified', 'planned'])
  })

  test('a planned row inside a closed ~~~ pair is read', () => {
    const p = parseVerification(
      [
        '## 1. G',
        '- [x] 1.1 @unit (agent) done -> ok',
        '~~~md',
        '- [ ] 1.2 @unit (agent) planned -> x',
        '~~~',
      ].join('\n'),
    )
    expect(p.rows.map((r) => r.state)).toEqual(['verified', 'planned'])
  })

  test('a group heading after an unclosed fence still opens its group', () => {
    const p = parseVerification(
      ['~~~', '## 1. G', '- [ ] 1.1 @unit (agent) planned -> x'].join('\n'),
    )
    expect(p.groups.map((g) => g.num)).toEqual([1])
    expect(p.rows).toHaveLength(1)
  })

  test('a closing run on a group heading keeps its [critical] marker', () => {
    const p = parseVerification(
      ['## 1. Widgets behave [critical] ##', '- [x] 1.1 @unit (agent) done -> ok'].join('\n'),
    )
    expect(p.groups.map((g) => [g.title, g.critical])).toEqual([['Widgets behave', true]])
  })

  test('ignores rows inside a fenced code block', () => {
    const p = parseVerification(
      ['## 1. G', '```', '- [ ] 1.1 @unit not a real row -> x', '```'].join('\n'),
    )
    expect(p.rows).toHaveLength(0)
    expect(p.malformed).toHaveLength(0)
  })
})

describe('parseVerification — rows', () => {
  test('captures state, number, layer, owner, probe, result', () => {
    const p = parseVerification(
      '## 1. G\n- [x] 1.2 @integration (agent) call the real API -> HTTP 200 observed',
    )
    const row = p.rows[0]!
    expect(row.state).toBe('verified')
    expect(row.group).toBe(1)
    expect(row.index).toBe(2)
    expect(row.layer).toBe('integration')
    expect(row.ownerRaw).toBe('agent')
    expect(row.owner).toBe('agent')
    expect(row.probe).toBe('call the real API')
    expect(row.result).toBe('HTTP 200 observed')
  })

  test('planned and deferred states parse', () => {
    const p = parseVerification(
      [
        '## 1. G',
        '- [ ] 1.1 @unit run tests -> expected pass',
        '- [~] 1.2 @e2e skip -> defer: flaky harness',
      ].join('\n'),
    )
    expect(p.rows[0]!.state).toBe('planned')
    expect(p.rows[1]!.state).toBe('deferred')
    expect(p.rows[1]!.deferReason).toBe('flaky harness')
  })

  test('a deferred row with an empty reason records an empty deferReason', () => {
    const p = parseVerification('## 1. G\n- [~] 1.1 @unit run -> defer:')
    expect(p.rows[0]!.deferReason).toBe('')
  })

  test('owner defaults by layer when omitted', () => {
    const p = parseVerification(
      [
        '## 1. G',
        '- [ ] 1.1 @manual click the button -> it toggles',
        '- [ ] 1.2 @unit run -> pass',
      ].join('\n'),
    )
    expect(p.rows[0]!.owner).toBe('human')
    expect(p.rows[0]!.ownerRaw).toBeUndefined()
    expect(p.rows[1]!.owner).toBe('agent')
  })

  test('an @manual or (human) row is flagged CI-uncatchable', () => {
    const p = parseVerification(
      [
        '## 1. G',
        '- [ ] 1.1 @manual click -> toggles',
        '- [ ] 1.2 @e2e (human) inspect -> looks right',
        '- [ ] 1.3 @unit run -> pass',
      ].join('\n'),
    )
    expect(p.rows[0]!.ciUncatchable).toBe(true) // @manual
    expect(p.rows[1]!.ciUncatchable).toBe(true) // (human)
    expect(p.rows[2]!.ciUncatchable).toBe(false)
  })

  test('preserves an unknown owner token for the rule layer to reject', () => {
    const p = parseVerification('## 1. G\n- [ ] 1.1 @unit (bot) run -> pass')
    expect(p.rows[0]!.ownerRaw).toBe('bot')
    expect(p.rows[0]!.owner).toBe('agent') // defaulted by layer
  })

  test('preserves an unknown layer token for the rule layer to reject', () => {
    const p = parseVerification('## 1. G\n- [ ] 1.1 @smoke run -> pass')
    expect(p.rows[0]!.layer).toBe('smoke')
    expect(p.malformed).toHaveLength(0)
  })
})

describe('parseVerification — grammar violations', () => {
  test('a checkbox-like line without the row shape is malformed', () => {
    const p = parseVerification('## 1. G\n- [ ] no numbering here')
    expect(p.rows).toHaveLength(0)
    expect(p.malformed).toHaveLength(1)
  })

  test('a row missing the ` -> ` separator is malformed', () => {
    const p = parseVerification('## 1. G\n- [ ] 1.1 @unit run the tests')
    expect(p.malformed).toHaveLength(1)
  })

  test('a row with no layer is malformed', () => {
    const p = parseVerification('## 1. G\n- [ ] 1.1 run the tests -> pass')
    expect(p.malformed).toHaveLength(1)
  })

  test('a row with an empty probe is malformed', () => {
    const p = parseVerification('## 1. G\n- [ ] 1.1 @unit -> pass')
    expect(p.malformed).toHaveLength(1)
  })

  test('an indented prose-wrap continuation after a row is rejected, not silently dropped', () => {
    // oxfmt hard-wraps a >printWidth row onto an indented continuation line;
    // the parser must flag it (row-grammar) so the evidence is never truncated.
    const p = parseVerification(
      [
        '## 1. G',
        '- [x] 1.1 @e2e drive it -> observed a very long evidence string that',
        '      wraps onto a second physical line and would otherwise be dropped',
      ].join('\n'),
    )
    expect(p.rows).toHaveLength(1)
    expect(p.rows[0]!.result).toBe('observed a very long evidence string that')
    expect(p.malformed).toHaveLength(1)
    expect(p.malformed[0]!.line).toBe(3)
  })

  test('unindented prose between rows is not treated as a continuation', () => {
    const p = parseVerification(
      ['## 1. G', '- [x] 1.1 @e2e drive it -> observed', 'A note at column zero.'].join('\n'),
    )
    expect(p.rows).toHaveLength(1)
    expect(p.malformed).toHaveLength(0)
  })
})

describe('parseVerification — line endings', () => {
  test('CRLF content parses identically to LF', () => {
    const rows = ['## 1. G', '- [ ] 1.1 @unit run -> pass', '- [x] 1.2 @e2e drive -> observed']
    const lf = parseVerification(rows.join('\n'))
    const crlf = parseVerification(rows.join('\r\n'))
    expect(crlf.rows).toHaveLength(2)
    expect(crlf.malformed).toHaveLength(0)
    expect(crlf.rows.map((r) => r.result)).toEqual(lf.rows.map((r) => r.result))
    expect(crlf.groups[0]!.rows).toHaveLength(2)
  })
})

describe('layer helpers', () => {
  test('the nine core layers are known', () => {
    for (const layer of CORE_LAYERS) expect(isKnownLayer(layer, [])).toBe(true)
    expect(CORE_LAYERS).toHaveLength(9)
  })

  test('an unknown token is rejected unless project-extended', () => {
    expect(isKnownLayer('smoke', [])).toBe(false)
    expect(isKnownLayer('smoke', ['smoke'])).toBe(true)
  })

  test('defaultOwner maps @manual to human, everything else to agent', () => {
    expect(defaultOwner('manual')).toBe('human')
    expect(defaultOwner('e2e')).toBe('agent')
  })
})

describe('computeVerificationVerdict (DESIGN §3.6 status --json block)', () => {
  test('a not-declared type reports the empty verdict', () => {
    expect(computeVerificationVerdict(false, undefined)).toEqual({
      declared: false,
      total: 0,
      verified: 0,
      deferred: 0,
      unresolved: 0,
      ciUncatchable: 0,
      blockedReasons: [],
    })
  })

  test('a declared type with no file yet is blocked with a named reason', () => {
    const v = computeVerificationVerdict(true, undefined)
    expect(v.declared).toBe(true)
    expect(v.blockedReasons).toEqual(['verification.md is not created yet'])
  })

  test('tallies verified/deferred/unresolved and flags CI-uncatchable rows', () => {
    const text = [
      '## 1. G [critical]',
      '- [x] 1.1 @e2e drive it -> observed the flow',
      '- [~] 1.2 @manual click it -> defer: no browser in CI',
      '- [ ] 1.3 @unit run it -> expected',
    ].join('\n')
    const v = computeVerificationVerdict(true, text)
    expect(v).toMatchObject({
      declared: true,
      total: 3,
      verified: 1,
      deferred: 1,
      unresolved: 1,
      ciUncatchable: 1,
    })
    expect(v.blockedReasons).toEqual(['1 row(s) still unresolved (bare [ ])'])
  })

  test('a fully resolved ledger has no blocked reasons', () => {
    const text = [
      '## 1. G',
      '- [x] 1.1 @e2e drive it -> observed',
      '- [~] 1.2 @manual click it -> defer: no browser in CI',
    ].join('\n')
    expect(computeVerificationVerdict(true, text).blockedReasons).toEqual([])
  })
})

// The ledger shares `CHECKBOX_LIKE` with the tasks parser, so it inherits
// openspec 1.13.1's list-marker set. Only the canonical `- ` row is a row;
// every other marker is a `verification/row-grammar` violation, which
// `computeVerificationVerdict` counts as a blocker.
describe('parseVerification — CommonMark list markers (openspec 1.13.1 parity)', () => {
  const ROW = '1.1 @e2e drive it -> observed'

  test('only the canonical `- ` marker yields a parsed row', () => {
    for (const marker of ['*', '+', '1.', '1)']) {
      for (const box of [' ', 'x', '~']) {
        const p = parseVerification(`## 1. G\n${marker} [${box}] ${ROW}`)
        expect(p.rows).toHaveLength(0)
        expect(p.malformed).toHaveLength(1)
      }
    }
  })

  test('the `[~] defer:` convention is untouched on the canonical marker', () => {
    const p = parseVerification('## 1. G\n- [~] 1.1 @manual click it -> defer: no browser in CI')
    expect(p.malformed).toHaveLength(0)
    expect(p.rows).toHaveLength(1)
    expect(p.rows[0]!.state).toBe('deferred')
    expect(p.rows[0]!.deferReason).toBe('no browser in CI')
  })

  test('link bullets in a ledger are not rows and are not violations', () => {
    const p = parseVerification('## 1. G\n- [Some doc](./doc.md)\n+ [1](./one)')
    expect(p.rows).toHaveLength(0)
    expect(p.malformed).toHaveLength(0)
  })

  test('a ledger written entirely with `+` bullets blocks instead of reporting 0/0', () => {
    // Before the widening this produced total 0 with no blocked reasons — a
    // false PASS on the `archive/verification-incomplete` hard gate.
    const text = [
      '## 1. G',
      '+ [x] 1.1 @e2e drive it -> observed',
      '+ [ ] 1.2 @unit run it -> expected',
    ].join('\n')
    const v = computeVerificationVerdict(true, text)
    expect(v.total).toBe(0)
    expect(v.blockedReasons).toEqual(['2 row(s) do not parse'])
  })

  test('one unfinished `+ [ ]` row among canonical rows still blocks', () => {
    const text = [
      '## 1. G',
      '- [x] 1.1 @e2e drive it -> observed',
      '+ [ ] 1.2 @unit run it -> expected',
    ].join('\n')
    const v = computeVerificationVerdict(true, text)
    expect(v.unresolved).toBe(0)
    expect(v.blockedReasons).toEqual(['1 row(s) do not parse'])
  })
})
