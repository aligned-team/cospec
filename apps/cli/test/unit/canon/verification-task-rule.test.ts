// The apply workflow body and the `tasks` artifact instruction reach an agent in one session, so
// they must state one verification-task rule (issue #91): every task carries its own verification,
// and a separate verification task is reserved for behavior spanning several tasks. The scanners
// are exercised on fixtures first so a passing row cannot be a vacuous pass.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import { canonFile } from '../../../src/canon/embedded.ts'
import { composeSchema, COSPEC_TYPES } from '../../../src/core/schema-compose.ts'

const squash = (text: string): string => text.replace(/\s+/g, ' ')

/** A sentence that pairs every code task with a verification task of its own. */
const PAIRING_RULE = /\bpair(?:ed|ing|s)?\b[^.]*\btasks?\b[^.]*\bverification task\b/i

/** The own-verification half of the rule: each task is verified by what its description names. */
const OWN_VERIFICATION = /\bown (?:completion is verified|verification)\b/i

/** The reservation half: a separate verification task is for behavior spanning several tasks. */
const RESERVED_SEPARATE =
  /\bseparate verification task\b[^.]*\b(?:integration|system) behavior\b[^.]*\bspan(?:s|ning)? several\b/i

/** A standalone verification task prescribed for a single code task ("plus one verification task"). */
const STANDALONE_VERIFICATION =
  /\bplus one verification task\b|,\s*then verify\b|\binclude a (?:final )?no-behavior-change verification task\b/i

/** Every way a text contradicts or omits the shared rule, each as a short reason. */
function ruleViolations(text: string): string[] {
  const flat = squash(text)
  const violations: string[] = []
  if (PAIRING_RULE.test(flat)) violations.push('pairs a code task with a verification task')
  if (STANDALONE_VERIFICATION.test(flat)) {
    violations.push('prescribes a standalone verification task for a code task')
  }
  if (!OWN_VERIFICATION.test(flat)) violations.push('does not state own-task verification')
  if (!RESERVED_SEPARATE.test(flat)) {
    violations.push('does not reserve a separate verification task for spanning behavior')
  }
  return violations
}

const OLD_APPLY_SENTENCE =
  'Pair every code\n  task with its test/verification task. The `gate.synced` list shows blocker boxes.'
const NEW_APPLY_SENTENCE =
  "Run each task's own verification before ticking it; do not add a separate verification task for a single code task, which is reserved for integration or system behavior spanning several tasks."
const TASKS_SENTENCE =
  'Every task states how its own completion is verified. Reserve a separate verification task for integration or system behavior that spans several implementation tasks, not for checking one task you just wrote.'

describe('the rule scanner', () => {
  test('flags the old pairing sentence', () => {
    expect(squash(OLD_APPLY_SENTENCE)).toMatch(PAIRING_RULE)
    expect(ruleViolations(OLD_APPLY_SENTENCE)).toContain(
      'pairs a code task with a verification task',
    )
  })

  test('accepts the reworded apply sentence and the tasks instruction', () => {
    expect(ruleViolations(NEW_APPLY_SENTENCE)).toEqual([])
    expect(ruleViolations(TASKS_SENTENCE)).toEqual([])
  })

  test('flags a replacement tasks instruction that prescribes a standalone verification task', () => {
    const ci = 'Usually one group: the edits plus one verification task. '
    const revert = 'One group: revert the change, then verify (tests/build green). '
    const refactor =
      "Include a final no-behavior-change verification task that spans all the refactor's tasks. "
    for (const old of [ci, revert, refactor]) {
      expect(ruleViolations(`${old}${TASKS_SENTENCE}`)).toEqual([
        'prescribes a standalone verification task for a code task',
      ])
    }
  })

  test('flags a text that states neither half of the rule', () => {
    expect(ruleViolations('Work through the tasks in order.')).toEqual([
      'does not state own-task verification',
      'does not reserve a separate verification task for spanning behavior',
    ])
  })
})

const tasksInstructions = COSPEC_TYPES.flatMap((type) => {
  const tasks = composeSchema(type).artifacts.find((a) => a.id === 'tasks')
  return tasks === undefined ? [] : [{ type, instruction: tasks.instruction }]
})

describe('the canon states one verification-task rule', () => {
  test('the apply workflow body', () => {
    const body = readFileSync(canonFile('workflows/apply.md'), 'utf8')
    expect(ruleViolations(body)).toEqual([])
  })

  test('every type carries a tasks artifact', () => {
    expect(tasksInstructions.map((t) => t.type)).toEqual([...COSPEC_TYPES])
  })

  test('every type composes a tasks instruction that states the rule', () => {
    for (const { type, instruction } of tasksInstructions) {
      expect({ type, violations: ruleViolations(instruction) }).toEqual({ type, violations: [] })
    }
  })
})
