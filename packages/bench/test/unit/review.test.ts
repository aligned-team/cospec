import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import type { ClaudeResult } from '../../src/claude-cli.ts'
import {
  assertArmBlind,
  buildReviewPrompt,
  buildVerifierPrompt,
  containsArmIdentifier,
  dedupeFindings,
  defaultReviewRunner,
  hasReviewableDiff,
  parseFindings,
  parseVerdict,
  reviewArgs,
  reviewDiff,
  type ReviewFinding,
  reviewReply,
  type ReviewRunner,
  scrubArmIdentifiers,
} from '../../src/review.ts'

// A diff and task that deliberately name both tools, to prove the prompt
// builders scrub them and never leak the arm to a reviewer.
const LEAKY_DIFF = [
  'diff --git a/x.ts b/x.ts',
  '+// cospec generated this; OPENSPEC validated it',
  '+export const n = 1',
].join('\n')
const LEAKY_TASK = 'Refactor using cospec conventions and the OpenSpec workflow.'

describe('arm-blindness guard', () => {
  test('containsArmIdentifier detects either tool, case-insensitively', () => {
    expect(containsArmIdentifier('uses cospec here')).toBe(true)
    expect(containsArmIdentifier('OPENSPEC init')).toBe(true)
    expect(containsArmIdentifier('CoSpEc')).toBe(true)
    expect(containsArmIdentifier('a neutral diff with no tool names')).toBe(false)
  })

  test('containsArmIdentifier is stateless across calls (global-regex lastIndex reset)', () => {
    // A /g regex reused via .test() advances lastIndex; two identical calls must
    // both return true rather than alternating.
    expect(containsArmIdentifier('cospec')).toBe(true)
    expect(containsArmIdentifier('cospec')).toBe(true)
  })

  test('scrubArmIdentifiers replaces every occurrence with a neutral placeholder', () => {
    const out = scrubArmIdentifiers('cospec vs openspec, again cospec')
    expect(containsArmIdentifier(out)).toBe(false)
    expect(out).toBe('the-tool vs the-tool, again the-tool')
  })

  test('assertArmBlind throws on a leaking prompt and passes a clean one through', () => {
    expect(() => assertArmBlind('mentions cospec')).toThrow(/arm-blind/)
    expect(assertArmBlind('clean prompt')).toBe('clean prompt')
  })
})

describe('buildReviewPrompt / buildVerifierPrompt', () => {
  test('review prompt embeds the (scrubbed) diff + task and is arm-blind', () => {
    const prompt = buildReviewPrompt(LEAKY_DIFF, LEAKY_TASK)
    expect(containsArmIdentifier(prompt)).toBe(false)
    expect(prompt).toContain('export const n = 1')
    expect(prompt).toContain('Refactor using the-tool conventions')
    expect(prompt).toContain('```diff')
    expect(prompt).toContain('correctness')
  })

  test('verifier prompt embeds the finding + (scrubbed) diff and is arm-blind', () => {
    const finding: ReviewFinding = {
      title: 'off-by-one in cospec loop',
      location: 'x.ts:openspec',
      explanation: 'iterates one past the end',
    }
    const prompt = buildVerifierPrompt(finding, LEAKY_DIFF, LEAKY_TASK)
    expect(containsArmIdentifier(prompt)).toBe(false)
    expect(prompt).toContain('off-by-one in the-tool loop')
    expect(prompt).toContain('REFUTE')
  })
})

describe('parseFindings', () => {
  test('parses a bare JSON array of findings', () => {
    const raw = JSON.stringify([
      { title: 'bug a', location: 'f.ts', explanation: 'why a' },
      { title: 'bug b', location: 'g.ts', explanation: 'why b' },
    ])
    expect(parseFindings(raw)).toEqual([
      { title: 'bug a', location: 'f.ts', explanation: 'why a' },
      { title: 'bug b', location: 'g.ts', explanation: 'why b' },
    ])
  })

  test('tolerates code fences and surrounding prose', () => {
    const raw =
      'Here are my findings:\n```json\n[{"title":"x","location":"","explanation":""}]\n```\ndone'
    expect(parseFindings(raw)).toEqual([{ title: 'x', location: '', explanation: '' }])
  })

  test('an empty array (no bugs found) parses to []', () => {
    expect(parseFindings('[]')).toEqual([])
  })

  test('drops entries missing a title, defaults location/explanation to empty string', () => {
    const raw = JSON.stringify([{ location: 'f.ts' }, { title: 'real', explanation: 'e' }])
    expect(parseFindings(raw)).toEqual([{ title: 'real', location: '', explanation: 'e' }])
  })

  test('a non-array / malformed reply is no answer, not an empty one', () => {
    expect(parseFindings('not json at all')).toBeUndefined()
    expect(parseFindings('{"title":"single object not array"}')).toBeUndefined()
    expect(parseFindings('[unbalanced')).toBeUndefined()
  })
})

describe('parseVerdict', () => {
  test('confirmed:true → true', () => {
    expect(parseVerdict('{"confirmed": true, "reason": "real bug"}')).toBe(true)
  })

  test('confirmed:false → false', () => {
    expect(parseVerdict('{"confirmed": false, "reason": "false positive"}')).toBe(false)
  })

  test('anything unparseable/ambiguous refutes (false), never inflates the count', () => {
    expect(parseVerdict('no json')).toBe(false)
    expect(parseVerdict('{"confirmed": "yes"}')).toBe(false)
    expect(parseVerdict('{}')).toBe(false)
    expect(parseVerdict('{broken')).toBe(false)
  })

  test('tolerates code fences', () => {
    expect(parseVerdict('```json\n{"confirmed": true}\n```')).toBe(true)
  })
})

describe('dedupeFindings', () => {
  test('collapses duplicates by normalized (title, location), order-stable', () => {
    const findings: ReviewFinding[] = [
      { title: 'Off  by One', location: 'X.ts', explanation: 'a' },
      { title: 'off by one', location: 'x.ts ', explanation: 'b (dup, different casing/spacing)' },
      { title: 'null deref', location: 'y.ts', explanation: 'c' },
    ]
    const out = dedupeFindings(findings)
    expect(out).toHaveLength(2)
    expect(out.map((f) => f.title)).toEqual(['Off  by One', 'null deref'])
  })
})

describe('hasReviewableDiff', () => {
  test('false with no code change: no persisted diff, an empty one, or only whitespace', () => {
    expect(hasReviewableDiff(undefined)).toBe(false)
    expect(hasReviewableDiff('')).toBe(false)
    expect(hasReviewableDiff('  \n')).toBe(false)
  })

  test('true for a diff with content', () => {
    expect(hasReviewableDiff(LEAKY_DIFF)).toBe(true)
  })
})

describe('reviewDiff (mocked runner)', () => {
  test('an empty diff is refused, not scored clean, without calling the runner', async () => {
    let calls = 0
    const runner: ReviewRunner = async () => {
      calls += 1
      return '[]'
    }
    await expect(reviewDiff({ diff: '   \n  ', taskPrompt: 'task', runner })).rejects.toThrow(
      /nothing to review/,
    )
    expect(calls).toBe(0)
  })

  test('runs K reviewers, dedupes, then a verifier per unique finding; counts confirmed only', async () => {
    const reviewerPrompts: string[] = []
    const verifierPrompts: string[] = []
    const runner: ReviewRunner = async (prompt) => {
      if (prompt.includes('Reported bug')) {
        verifierPrompts.push(prompt)
        // Confirm the off-by-one, refute the "maybe" finding.
        return prompt.includes('off-by-one')
          ? '{"confirmed": true}'
          : '{"confirmed": false, "reason": "not actually a bug"}'
      }
      reviewerPrompts.push(prompt)
      // Both reviewers raise the same off-by-one (deduped to one); reviewer 2
      // additionally raises a speculative finding.
      return reviewerPrompts.length === 1
        ? '[{"title":"off-by-one","location":"a.ts","explanation":"loops past end"}]'
        : '[{"title":"off-by-one","location":"a.ts","explanation":"dup"},{"title":"maybe race","location":"b.ts","explanation":"speculative"}]'
    }
    const result = await reviewDiff({
      diff: 'diff --git a/a.ts b/a.ts\n+for (let i=0;i<=n;i++){}',
      taskPrompt: 'iterate the array',
      runner,
      reviewers: 2,
    })
    expect(reviewerPrompts).toHaveLength(2)
    // Two unique findings after dedup → two verifier runs.
    expect(verifierPrompts).toHaveLength(2)
    expect(result.found).toBe(2)
    expect(result.confirmed).toBe(1)
  })

  test('every prompt the runner sees is arm-blind, even when the diff/task name a tool', async () => {
    const seen: string[] = []
    const runner: ReviewRunner = async (prompt) => {
      seen.push(prompt)
      return prompt.includes('Reported bug')
        ? '{"confirmed": true}'
        : '[{"title":"bug","location":"x.ts","explanation":"e"}]'
    }
    await reviewDiff({ diff: LEAKY_DIFF, taskPrompt: LEAKY_TASK, runner, reviewers: 2 })
    expect(seen.length).toBeGreaterThan(0)
    for (const prompt of seen) expect(containsArmIdentifier(prompt)).toBe(false)
  })

  test('a reviewer or verifier that fails, or a reply with no array, fails the review', async () => {
    const finding = '[{"title":"bug","location":"x.ts","explanation":"wrong"}]'
    const limit = (): Promise<string> => Promise.reject(new Error('usage limit'))
    const review = (runner: ReviewRunner) =>
      reviewDiff({ diff: '+a', taskPrompt: 'task', runner, reviewers: 1 })
    await expect(review(limit)).rejects.toThrow('usage limit')
    await expect(
      review((prompt) => (prompt.includes('REFUTE') ? limit() : Promise.resolve(finding))),
    ).rejects.toThrow('usage limit')
    await expect(review(() => Promise.resolve('No bugs.'))).rejects.toThrow('no findings array')
    expect(await review(() => Promise.resolve('[]'))).toEqual({ found: 0, confirmed: 0 })
  })

  test('a verifier that refutes every finding yields confirmed=0 (found>0)', async () => {
    const result = await reviewDiff({
      diff: 'diff x',
      taskPrompt: 't',
      reviewers: 1,
      runner: async (prompt) =>
        prompt.includes('Reported bug')
          ? '{"confirmed": false}'
          : '[{"title":"bug","location":"x.ts","explanation":"e"}]',
    })
    expect(result.found).toBe(1)
    expect(result.confirmed).toBe(0)
  })
})

describe('reviewReply', () => {
  const reply = (fields: Record<string, unknown>) =>
    reviewReply({ type: 'result', is_error: false, ...fields } as unknown as ClaudeResult)

  test('returns the text of a successful run', () => {
    expect(reply({ subtype: 'success', result: '[]' })).toBe('[]')
  })

  test.each([
    // An API error (a usage limit, a login) can arrive as a "success" whose text is the error.
    { subtype: 'success', is_error: true, result: 'limit reached' },
    { subtype: 'success', result: ' ' },
    { subtype: 'error_during_execution', is_error: true },
    { subtype: 'error_max_turns', is_error: true },
    { subtype: 'error_max_budget_usd', is_error: true },
  ])('throws for $subtype with is_error=$is_error, so the cell is not counted as clean', (end) => {
    expect(() => reply(end)).toThrow(`the reviewer gave no usable reply (${end.subtype})`)
  })

  test('throws when the run ended without a result', () => {
    expect(() => reviewReply(undefined)).toThrow('the reviewer gave no result')
  })
})

describe('reviewArgs', () => {
  test('limits the reviewer to read-only tools and keeps the operator out', () => {
    expect(reviewArgs()).toEqual([
      '--print',
      '--output-format',
      'stream-json',
      '--verbose',
      '--model',
      'claude-haiku-5-5',
      '--effort',
      'high',
      '--permission-mode',
      'bypassPermissions',
      '--max-turns',
      '15',
      '--max-budget-usd',
      '1',
      '--setting-sources',
      'project,local',
      '--strict-mcp-config',
      '--settings',
      '{"permissions":{"deny":["ListAgents","SendMessage(recipient_kind:name)",' +
        '"SendMessage(recipient_kind:session)","SavePlugin","PublishPlugin",' +
        '"ShareOnboardingGuide","PushNotification","RemoteTrigger","Skill(skill:schedule)",' +
        '"Agent(isolation:remote)","Skill(args:ultra*)","Skill(args:--* ultra*)"]},' +
        '"crossSessionInbound":"refuse"}',
      '--tools',
      'Read,Grep,Glob',
      '--no-session-persistence',
    ])
  })
})

describe('defaultReviewRunner', () => {
  const FIXTURE = join(import.meta.dir, '../fixtures/claude-stream.jsonl')
  const NAMES = ['PATH', 'CLAUDE_CONFIG_DIR', 'DEEPSEEK_MODEL_ID'] as const
  const saved = NAMES.map((name) => [name, process.env[name]] as const)
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'bench-review-'))
    mkdirSync(join(root, 'stub'))
    process.env['PATH'] = [join(root, 'stub'), process.env['PATH']].join(delimiter)
    process.env['CLAUDE_CONFIG_DIR'] = join(root, 'account')
    process.env['DEEPSEEK_MODEL_ID'] = 'judge'
  })
  afterEach(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(root, { recursive: true, force: true })
  })

  function stub(script: string): void {
    writeFileSync(join(root, 'stub/claude'), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
  }

  test("sends the prompt on stdin, returns the reply, and withholds the judge's variables", async () => {
    stub(`cat > '${root}/prompt'; env > '${root}/env'; ls -A > '${root}/ls'; cat '${FIXTURE}'`)
    // Longer than any one argument may be.
    const prompt = 'x'.repeat(2_000_000)
    expect(await defaultReviewRunner(prompt)).toBe('MESSAGE TEXT')
    expect(readFileSync(join(root, 'prompt'), 'utf8') === prompt).toBe(true)
    expect(readFileSync(join(root, 'env'), 'utf8')).not.toContain('DEEPSEEK_')
    expect(readFileSync(join(root, 'ls'), 'utf8')).toBe('')
  })

  test('throws when the run ends without a result', async () => {
    stub(`head -1 '${FIXTURE}'; exit 1`)
    await expect(defaultReviewRunner('review')).rejects.toThrow('the reviewer gave no result')
  })

  test("throws when the operator's configuration reached the reviewer", async () => {
    mkdirSync(join(root, 'account/skills/doctor'), { recursive: true })
    stub(`cat '${FIXTURE}'`)
    await expect(defaultReviewRunner('review')).rejects.toThrow("the operator's own configuration")
  })
})
