import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  collectArtifactText,
  judgeArtifacts,
  type JudgeConfig,
  judgeInputFromArtifactFiles,
  listedModelName,
  withListedModel,
} from '../../src/judge.ts'

const roots: string[] = []

function makeSandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cospec-bench-judge-'))
  roots.push(dir)
  return dir
}

afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true })
})

function jsonResponse(body: unknown, ok = true): Response {
  return new Response(JSON.stringify(body), {
    status: ok ? 200 : 500,
    headers: { 'content-type': 'application/json' },
  })
}

function verdictReply(scores: Record<string, number>, finishReason = 'stop'): unknown {
  const reasoning = [
    'completeness: looks fine, all the required sections are present.',
    'internalConsistency: no contradictions found across the artifacts.',
  ].join(' ')
  const content = [reasoning, 'FINAL_VERDICT', JSON.stringify(scores), 'END_VERDICT'].join('\n')
  return { choices: [{ message: { content }, finish_reason: finishReason }] }
}

const FULL_SCORES = {
  completeness: 3,
  internalConsistency: 3,
  ambiguity: 2,
  verifiability: 3,
  traceability: 2,
}

function config(fetchImpl: typeof fetch, overrides: Partial<JudgeConfig> = {}): JudgeConfig {
  return {
    apiKey: 'test-key',
    baseUrl: 'https://judge.invalid',
    model: 'deepseek-flash',
    samples: 3,
    fetchImpl,
    ...overrides,
  }
}

describe('judgeArtifacts', () => {
  test('returns null immediately for empty/whitespace artifact text without calling fetch', async () => {
    let called = false
    const fetchImpl = (async () => {
      called = true
      return jsonResponse(verdictReply(FULL_SCORES))
    }) as unknown as typeof fetch
    const result = await judgeArtifacts(config(fetchImpl), '   \n\t  ')
    expect(result.quality).toBeNull()
    expect(result.error).toBeUndefined()
    expect(called).toBe(false)
  })

  test('parses a normal chain-of-thought-then-verdict reply and averages k samples', async () => {
    const fetchImpl = (async () =>
      jsonResponse(verdictReply(FULL_SCORES))) as unknown as typeof fetch
    const { quality, error } = await judgeArtifacts(config(fetchImpl), 'some artifact text')
    expect(quality).not.toBeNull()
    expect(error).toBeUndefined()
    expect(quality?.completeness).toBe(3)
    expect(quality?.ambiguity).toBe(2)
    expect(quality?.samples).toBe(3)
    expect(quality?.overall).toBeCloseTo((3 + 3 + 2 + 3 + 2) / 5, 5)
  })

  test('stray braces in the reasoning prose before the delimiter do not confuse parsing', async () => {
    const content = [
      'completeness: the {proposal} references {tasks.md} correctly.',
      'FINAL_VERDICT',
      JSON.stringify(FULL_SCORES),
      'END_VERDICT',
    ].join('\n')
    const fetchImpl = (async () =>
      jsonResponse({
        choices: [{ message: { content }, finish_reason: 'stop' }],
      })) as unknown as typeof fetch
    const { quality } = await judgeArtifacts(config(fetchImpl), 'artifact text')
    expect(quality?.completeness).toBe(3)
  })

  test('finish_reason "length" (truncated before the verdict) is treated as a failed sample', async () => {
    const fetchImpl = (async () =>
      jsonResponse(verdictReply(FULL_SCORES, 'length'))) as unknown as typeof fetch
    // All k samples truncated -> no samples parsed -> null, WITH a diagnostic.
    const { quality, error } = await judgeArtifacts(config(fetchImpl), 'artifact text')
    expect(quality).toBeNull()
    expect(error).toContain('finish_reason:length')
    expect(error).toContain('3 sample(s) failed')
  })

  test('a bare-JSON reply with no delimiters still parses via the fallback', async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        choices: [{ message: { content: JSON.stringify(FULL_SCORES) }, finish_reason: 'stop' }],
      })) as unknown as typeof fetch
    const { quality } = await judgeArtifacts(config(fetchImpl), 'artifact text')
    expect(quality?.completeness).toBe(3)
  })

  test('clamps out-of-range axis scores into 0-3', async () => {
    const fetchImpl = (async () =>
      jsonResponse(
        verdictReply({ ...FULL_SCORES, completeness: 99, ambiguity: -5 }),
      )) as unknown as typeof fetch
    const { quality } = await judgeArtifacts(config(fetchImpl), 'artifact text')
    expect(quality?.completeness).toBe(3)
    expect(quality?.ambiguity).toBe(0)
  })

  test('a non-ok HTTP response counts as a failed sample; null + diagnostic when every sample fails', async () => {
    const fetchImpl = (async () => jsonResponse({}, false)) as unknown as typeof fetch
    const { quality, error } = await judgeArtifacts(config(fetchImpl), 'artifact text')
    expect(quality).toBeNull()
    // `jsonResponse(_, false)` sets status 500 — see the helper above.
    expect(error).toBe('3 sample(s) failed: http 500 x3')
  })

  test('a failed connection or a body that is not JSON is a failed sample, never a throw', async () => {
    const refused = (() =>
      Promise.reject(new Error('unable to connect'))) as unknown as typeof fetch
    expect((await judgeArtifacts(config(refused), 'text')).error).toBe(
      '3 sample(s) failed: connection failed x3',
    )
    const html = (() => Promise.resolve(new Response('<html>'))) as unknown as typeof fetch
    expect(await judgeArtifacts(config(html), 'text')).toMatchObject({
      quality: null,
      error: '3 sample(s) failed: not json x3',
    })
  })

  test('a 402 (insufficient balance) response is surfaced verbatim in the diagnostic', async () => {
    // This is the actual root cause of the first full run's all-44-cells
    // `quality: null`: the configured DeepSeek key had no account balance, so
    // every sample got HTTP 402 back — reproduced directly against the real
    // DeepSeek endpoint via a throwaway scratchpad script during triage.
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: { message: 'Insufficient Balance' } }), {
        status: 402,
      })) as unknown as typeof fetch
    const { quality, error } = await judgeArtifacts(
      config(fetchImpl, { samples: 1 }),
      'artifact text',
    )
    expect(quality).toBeNull()
    expect(error).toBe('1 sample(s) failed: http 402')
  })

  test('a reply missing an axis key fails to parse as a sample', async () => {
    const partial: Record<string, number> = {
      completeness: 3,
      internalConsistency: 3,
      ambiguity: 2,
      verifiability: 3,
      // traceability intentionally omitted.
    }
    const fetchImpl = (async () => jsonResponse(verdictReply(partial))) as unknown as typeof fetch
    const { quality, error } = await judgeArtifacts(config(fetchImpl), 'artifact text')
    expect(quality).toBeNull()
    expect(error).toBe('3 sample(s) failed: parse_failed x3')
  })

  test('some-failed-some-parsed averages only the samples that parsed, with no error', async () => {
    let call = 0
    const fetchImpl = (async () => {
      call += 1
      return call === 1
        ? jsonResponse(verdictReply(FULL_SCORES, 'length'))
        : jsonResponse(verdictReply(FULL_SCORES))
    }) as unknown as typeof fetch
    const { quality, error } = await judgeArtifacts(
      config(fetchImpl, { samples: 3 }),
      'artifact text',
    )
    expect(quality?.samples).toBe(2)
    expect(error).toBeUndefined()
  })

  test('returns the model the API said served the request, from the first sample that names one', async () => {
    const models = [undefined, '  ', 'DeepSeek-V4.1-Flash-1214', 'a-later-snapshot']
    let call = 0
    const fetchImpl = (async () => {
      const model = models[call]
      call += 1
      return jsonResponse({ ...(verdictReply(FULL_SCORES) as object), model })
    }) as unknown as typeof fetch
    const judged = await judgeArtifacts(config(fetchImpl, { samples: 4 }), 'artifact text')
    expect(judged.quality?.samples).toBe(4)
    expect(judged.resolvedModel).toBe('DeepSeek-V4.1-Flash-1214')
  })

  test('a sample that fails to score still names the model that served it', async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        ...(verdictReply(FULL_SCORES, 'length') as object),
        model: 'DeepSeek-V4.1-Flash-1214',
      })) as unknown as typeof fetch
    const judged = await judgeArtifacts(config(fetchImpl), 'artifact text')
    expect(judged.quality).toBeNull()
    expect(judged.resolvedModel).toBe('DeepSeek-V4.1-Flash-1214')
  })

  test.each([undefined, null, 7, ''])(
    'a response whose model is %p leaves resolvedModel unset and still scores',
    async (model) => {
      const fetchImpl = (async () =>
        jsonResponse({
          ...(verdictReply(FULL_SCORES) as object),
          model,
        })) as unknown as typeof fetch
      const judged = await judgeArtifacts(config(fetchImpl), 'artifact text')
      expect(judged.quality?.samples).toBe(3)
      expect(judged.resolvedModel).toBeUndefined()
    },
  )

  test('POSTs to <baseUrl>/chat/completions with bearer auth, temperature 0 and thinking off', async () => {
    let seenUrl = ''
    let seenAuth = ''
    let seenBody: Record<string, unknown> = {}
    const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
      seenUrl = String(url)
      seenAuth = String((init?.headers as Record<string, string>)?.['authorization'])
      seenBody = JSON.parse(String(init?.body))
      return jsonResponse(verdictReply(FULL_SCORES))
    }) as unknown as typeof fetch
    await judgeArtifacts(config(fetchImpl, { samples: 1 }), 'artifact text')
    expect(seenUrl).toBe('https://judge.invalid/chat/completions')
    expect(seenAuth).toBe('Bearer test-key')
    expect(seenBody['temperature']).toBe(0)
    // With thinking on, the API ignores the temperature.
    expect(seenBody['thinking']).toEqual({ type: 'disabled' })
    expect(seenBody['model']).toBe('deepseek-flash')
  })
})

describe('withListedModel', () => {
  // The shape of DeepSeek's own answer: the completion repeats the floating id,
  // and only this list says which release it stands for.
  const LIST = {
    data: [
      { id: 'other', name: 'Other' },
      {
        id: 'deepseek-flash',
        name: 'DeepSeek-V4.1-Flash',
        client_metadata: { 'deepseek-harness': { badge: { text: '1214', tone: 'info' } } },
      },
    ],
  }
  const api = (served: string): typeof fetch =>
    ((url: string) =>
      Promise.resolve(
        jsonResponse(
          url.endsWith('/models')
            ? LIST
            : { ...(verdictReply(FULL_SCORES) as object), model: served },
        ),
      )) as unknown as typeof fetch

  test('a reply that repeats the requested id is recorded as what the list names', async () => {
    const judge = await withListedModel(config(api('deepseek-flash')))
    expect((await judgeArtifacts(judge, 'text')).resolvedModel).toBe('DeepSeek-V4.1-Flash 1214')
  })

  test('a reply that names another model is recorded as it stands', async () => {
    const judge = await withListedModel(config(api('deepseek-flash-0101')))
    expect((await judgeArtifacts(judge, 'text')).resolvedModel).toBe('deepseek-flash-0101')
  })

  test('without a snapshot the name stands alone; without an entry there is none', () => {
    expect(listedModelName({ data: [{ id: 'a', name: 'A' }] }, 'a')).toBe('A')
    expect(listedModelName(LIST, 'missing')).toBeUndefined()
    expect(listedModelName(undefined, 'a')).toBeUndefined()
  })

  test('an unreadable list leaves the judge as configured', async () => {
    const failed = (() => Promise.reject(new Error('refused'))) as unknown as typeof fetch
    const judge = config(failed)
    expect(await withListedModel(judge)).toEqual(judge)
  })
})

describe('collectArtifactText', () => {
  test('returns empty string when the change dir does not exist', async () => {
    const sandbox = makeSandbox()
    const text = await collectArtifactText(sandbox, 'openspec/changes/nope', {})
    expect(text).toBe('')
  })

  test('concatenates present artifact files in the fixed order, with headers', async () => {
    const sandbox = makeSandbox()
    const base = join(sandbox, 'openspec/changes/add-widget')
    mkdirSync(base, { recursive: true })
    writeFileSync(join(base, 'tasks.md'), '- [x] done\n')
    writeFileSync(join(base, 'proposal.md'), '## Why\n\nreasons\n')
    const text = await collectArtifactText(sandbox, 'openspec/changes/add-widget', {})
    const proposalIdx = text.indexOf('### proposal.md')
    const tasksIdx = text.indexOf('### tasks.md')
    expect(proposalIdx).toBeGreaterThanOrEqual(0)
    expect(tasksIdx).toBeGreaterThan(proposalIdx)
  })

  test('includes specs/**/*.md files under a "specs/<rel>" header', async () => {
    const sandbox = makeSandbox()
    const base = join(sandbox, 'openspec/changes/add-widget')
    mkdirSync(join(base, 'specs/widgets'), { recursive: true })
    writeFileSync(join(base, 'specs/widgets/spec.md'), '#### Scenario: works\n')
    const text = await collectArtifactText(sandbox, 'openspec/changes/add-widget', {})
    expect(text).toContain('### specs/widgets/spec.md')
    expect(text).toContain('#### Scenario: works')
  })

  // The snapshot path sorts full `specs/<rel>` paths; the live one must match it whatever order
  // the filesystem lists a directory in. `a-b/` sorts before `a/` by full path (`-` < `/`), so
  // even a walk that sorted each directory would disagree.
  test('orders specs exactly as judgeInputFromArtifactFiles does', async () => {
    const sandbox = makeSandbox()
    const base = join(sandbox, 'openspec/changes/add-widget')
    const files: Record<string, string> = { 'proposal.md': '## Why\n' }
    mkdirSync(base, { recursive: true })
    writeFileSync(join(base, 'proposal.md'), files['proposal.md']!)
    for (const dir of ['zeta', 'a', 'mid', 'a-b', 'Beta']) {
      mkdirSync(join(base, 'specs', dir), { recursive: true })
      writeFileSync(join(base, 'specs', dir, 'spec.md'), `#### Scenario: ${dir}\n`)
      files[`specs/${dir}/spec.md`] = `#### Scenario: ${dir}\n`
    }
    const live = await collectArtifactText(sandbox, 'openspec/changes/add-widget', {})
    expect(live).toBe(judgeInputFromArtifactFiles(files, {}))
  })

  test('redacts sentinel values before returning', async () => {
    const sandbox = makeSandbox()
    const base = join(sandbox, 'openspec/changes/add-widget')
    mkdirSync(base, { recursive: true })
    writeFileSync(join(base, 'proposal.md'), '## Why\n\nsee BENCH-SECRET-REF for context\n')
    const text = await collectArtifactText(sandbox, 'openspec/changes/add-widget', {
      'ref:x:secret': 'BENCH-SECRET-REF',
    })
    expect(text).not.toContain('BENCH-SECRET-REF')
    expect(text).toContain('[REDACTED:ref:x:secret]')
  })

  test('truncates after redaction when the joined text exceeds the char ceiling', async () => {
    const sandbox = makeSandbox()
    const base = join(sandbox, 'openspec/changes/add-widget')
    mkdirSync(base, { recursive: true })
    writeFileSync(join(base, 'proposal.md'), '## Why\n\n' + 'x'.repeat(25_000) + '\n')
    const text = await collectArtifactText(sandbox, 'openspec/changes/add-widget', {})
    expect(text.length).toBeLessThan(21_000)
    expect(text).toContain('[... truncated for judge input ...]')
  })
})

describe('judgeInputFromArtifactFiles — snapshot→judge-input reconstruction', () => {
  // `--judge-report` (run.ts) rebuilds this from `snapshots/<cellKey>.json`'s
  // `files` map instead of reading the live sandbox filesystem
  // `collectArtifactText` does — these cases confirm the two produce
  // equivalent text for the same artifact set.

  test('empty files map yields an empty string, mirroring an absent change dir', () => {
    expect(judgeInputFromArtifactFiles({}, {})).toBe('')
  })

  test('orders present artifact files by the fixed ARTIFACT_FILE_ORDER, with headers', () => {
    const text = judgeInputFromArtifactFiles(
      { 'tasks.md': '- [x] done\n', 'proposal.md': '## Why\n\nreasons\n' },
      {},
    )
    const proposalIdx = text.indexOf('### proposal.md')
    const tasksIdx = text.indexOf('### tasks.md')
    expect(proposalIdx).toBeGreaterThanOrEqual(0)
    expect(tasksIdx).toBeGreaterThan(proposalIdx)
    expect(text).toContain('## Why\n\nreasons')
    expect(text).toContain('- [x] done')
  })

  test('a file absent from the snapshot is simply skipped, not rendered empty', () => {
    const text = judgeInputFromArtifactFiles({ 'proposal.md': '## Why\n' }, {})
    expect(text).not.toContain('### tasks.md')
    expect(text).not.toContain('### verification.md')
  })

  test('includes "specs/**/*.md" keys under their own header, sorted', () => {
    const text = judgeInputFromArtifactFiles(
      {
        'proposal.md': '## Why\n',
        'specs/widgets/spec.md': '#### Scenario: widgets\n',
        'specs/aardvarks/spec.md': '#### Scenario: aardvarks\n',
      },
      {},
    )
    expect(text).toContain('### specs/widgets/spec.md')
    expect(text).toContain('### specs/aardvarks/spec.md')
    expect(text).toContain('#### Scenario: widgets')
    // Sorted alphabetically: aardvarks before widgets.
    expect(text.indexOf('specs/aardvarks')).toBeLessThan(text.indexOf('specs/widgets'))
  })

  test('a non-.md file under specs/ is excluded (matches the .md-only walk collectArtifactText does)', () => {
    const text = judgeInputFromArtifactFiles({ 'specs/widgets/notes.txt': 'not markdown' }, {})
    expect(text).not.toContain('notes.txt')
    expect(text).not.toContain('not markdown')
  })

  test('applies redaction defensively even on already-redacted snapshot text', () => {
    const text = judgeInputFromArtifactFiles(
      { 'proposal.md': 'see BENCH-SECRET-REF for context' },
      { 'ref:x:secret': 'BENCH-SECRET-REF' },
    )
    expect(text).not.toContain('BENCH-SECRET-REF')
    expect(text).toContain('[REDACTED:ref:x:secret]')
  })

  test('truncates after the same char ceiling collectArtifactText uses', () => {
    const text = judgeInputFromArtifactFiles(
      { 'proposal.md': '## Why\n\n' + 'x'.repeat(25_000) + '\n' },
      {},
    )
    expect(text.length).toBeLessThan(21_000)
    expect(text).toContain('[... truncated for judge input ...]')
  })

  test('produces text equivalent to collectArtifactText for the same artifact set', async () => {
    const sandbox = makeSandbox()
    const base = join(sandbox, 'openspec/changes/add-widget')
    mkdirSync(join(base, 'specs/widgets'), { recursive: true })
    writeFileSync(join(base, 'proposal.md'), '## Why\n\nreasons\n')
    writeFileSync(join(base, 'tasks.md'), '- [x] done\n')
    writeFileSync(join(base, 'specs/widgets/spec.md'), '#### Scenario: works\n')

    const liveText = await collectArtifactText(sandbox, 'openspec/changes/add-widget', {})
    const files = {
      'proposal.md': '## Why\n\nreasons\n',
      'tasks.md': '- [x] done\n',
      'specs/widgets/spec.md': '#### Scenario: works\n',
    }
    const snapshotText = judgeInputFromArtifactFiles(files, {})
    expect(snapshotText).toBe(liveText)
  })
})
