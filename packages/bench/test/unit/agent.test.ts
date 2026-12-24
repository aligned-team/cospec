import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'

import {
  type AgentRunConfig,
  applyClaudeMessage,
  buildAgentEnv,
  buildOptions,
  finishClaude,
  newClaudeStreamState,
  runAgent,
  type StopReason,
} from '../../src/agent.ts'
import { workflowSystemPrompt } from '../../src/driver.ts'

const CONFIG: AgentRunConfig = {
  sandboxDir: '/cell/project',
  arm: 'cospec',
  model: 'claude-opus-5-6',
  prompt: 'task',
  maxTurns: 70,
  binDir: '/cell/bin',
  homeDir: '/cell/home',
}

// Regression coverage for the harness's account-routing mechanism: the spawned
// SDK query() must inherit the parent process env — in particular
// CLAUDE_CONFIG_DIR, this repo's multi-account switch — so
// `CLAUDE_CONFIG_DIR=... mise run bench -- ...` actually routes agent auth to
// the chosen account. See agent.ts's buildAgentEnv doc comment.
describe('buildAgentEnv', () => {
  const NAMES = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_EFFORT_LEVEL', 'DEEPSEEK_API_KEY'] as const
  const saved = NAMES.map((name) => [name, process.env[name]] as const)

  afterEach(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })

  test('forwards CLAUDE_CONFIG_DIR and unrelated variables from the parent process env', () => {
    process.env['CLAUDE_CONFIG_DIR'] = '/Users/imogen/.claude-accounts/aligned'
    const env = buildAgentEnv('high')
    expect(env['CLAUDE_CONFIG_DIR']).toBe('/Users/imogen/.claude-accounts/aligned')
    expect(env['PATH']).toBe(process.env['PATH'])
    expect(env['HOME']).toBe(process.env['HOME'])
  })

  test("does not hand the judge's key to the agent", () => {
    process.env['DEEPSEEK_API_KEY'] = 'judge-key'
    expect(buildAgentEnv('high')).not.toHaveProperty('DEEPSEEK_API_KEY')
  })

  test("puts the arm's tool first on PATH and the operator's zsh startup files out of reach", () => {
    const env = buildAgentEnv('high', { binDir: '/cell/bin', homeDir: '/cell/home' })
    expect(env['PATH']).toBe(`/cell/bin:${process.env['PATH']}`)
    expect(env['ZDOTDIR']).toBe('/cell/home')
    expect(env['HOME']).toBe(process.env['HOME'])
  })

  test('CLAUDE_CODE_EFFORT_LEVEL always wins even if the parent process happened to set it', () => {
    process.env['CLAUDE_CODE_EFFORT_LEVEL'] = 'stale-value-from-parent-shell'
    expect(buildAgentEnv('high')['CLAUDE_CODE_EFFORT_LEVEL']).toBe('high')
  })
})

describe('buildOptions', () => {
  const options = buildOptions(CONFIG, ['cospec-propose'], new AbortController())

  // With no setting source Claude Code finds no project skill at all; with 'user'
  // it finds the operator's. Either makes the arms measure something else.
  test("offers the agent the sandbox's skills and no others", () => {
    expect(options.settingSources).toEqual(['project'])
    expect(options.skills).toEqual(['cospec-propose'])
    expect(options.settings).toMatchObject({ disableBundledSkills: true })
  })

  test('limits the tools themselves, not only their pre-approval', () => {
    expect(options.tools).toEqual(['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Skill'])
  })

  test('appends the same sentence for both arms', () => {
    const other = buildOptions({ ...CONFIG, arm: 'openspec' }, [], new AbortController())
    expect(other.systemPrompt).toEqual(options.systemPrompt)
    expect(options.systemPrompt).toMatchObject({ append: workflowSystemPrompt('claude') })
  })
})

const result = (extra: object = {}): object => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  duration_ms: 900,
  duration_api_ms: 800,
  num_turns: 4,
  total_cost_usd: 0.25,
  stop_reason: 'end_turn',
  terminal_reason: 'completed',
  usage: { input_tokens: 1, output_tokens: 2 },
  modelUsage: {
    'claude-opus-5-6': {
      inputTokens: 1,
      outputTokens: 2,
      cacheReadInputTokens: 3,
      cacheCreationInputTokens: 4,
      costUSD: 0.25,
      costBasis: 'unknown',
    },
  },
  ...extra,
})
const FAILED = { is_error: true, terminal_reason: 'api_error' }
const init = (skills: string[]) => ({
  type: 'system',
  subtype: 'init',
  claude_code_version: '2.1.357',
  model: 'claude-opus-5-6',
  skills,
})
const assistant = (error?: string) => ({ type: 'assistant', message: {}, error })
const retry = (extra: object) => ({ type: 'system', subtype: 'api_retry', attempt: 1, ...extra })
const limitEvent = (info: object) => ({ type: 'rate_limit_event', rate_limit_info: info })

/** Drives the reducer as runClaudeAgent does: the first reason to stop ends the stream. */
function drive(messages: object[], skills: string[] = []) {
  const state = newClaudeStreamState()
  let stopped: StopReason | undefined
  for (const message of messages) {
    stopped = applyClaudeMessage(state, message as SDKMessage, skills)
    if (stopped !== undefined) break
  }
  return finishClaude(state, stopped, undefined, 1234)
}

describe('Claude cell outcomes', () => {
  test('success carries the CLI cost, its source and its per-model basis', () => {
    const telemetry = drive([init([]), assistant(), result()])
    expect(telemetry).toMatchObject({
      harness: 'claude',
      claudeCodeVersion: '2.1.357',
      resolvedModel: 'claude-opus-5-6',
      isError: false,
      resultSubtype: 'success',
      totalCostUsd: 0.25,
      costSource: 'agent-cli',
      durationMs: 900,
    })
    expect(telemetry.modelUsage?.['claude-opus-5-6']?.costBasis).toBe('unknown')
    expect(telemetry.infraFailure).toBeUndefined()
  })

  test('retries and a rejected window followed by success are no failure', () => {
    const telemetry = drive([
      retry({ error: 'overloaded' }),
      limitEvent({ status: 'rejected' }),
      assistant('rate_limit'),
      assistant(),
      result(),
    ])
    expect(telemetry).toMatchObject({ isError: false, resultSubtype: 'success' })
    expect(telemetry.infraFailure).toBeUndefined()
  })

  test.each([
    ['authentication_failed', 'auth'],
    ['billing_error', 'usage_limit'],
    ['rate_limit', 'rate_limit'],
    ['overloaded', 'overloaded'],
    ['server_error', 'overloaded'],
    ['model_not_found', 'config'],
  ] as const)('a cell that ends on %s is %s', (error, kind) => {
    expect(drive([assistant(error), result(FAILED)]).infraFailure).toBe(kind)
  })

  test('an API error the agent recovered from does not explain a later failure', () => {
    const telemetry = drive([retry({ error: 'overloaded' }), assistant(), result(FAILED)])
    expect(telemetry.isError).toBe(true)
    expect(telemetry.infraFailure).toBeUndefined()
  })

  test("the account's limit: a rejected window, or the CLI's own five-hour stop", () => {
    const rejected = limitEvent({ status: 'rejected' })
    expect(drive([rejected, assistant('rate_limit'), result(FAILED)]).infraFailure).toBe(
      'usage_limit',
    )
    const stop = result({ is_error: true, terminal_reason: 'five_hour_line_reached' })
    expect(drive([stop]).infraFailure).toBe('usage_limit')
    const overage = limitEvent({ status: 'rejected', isUsingOverage: true })
    expect(drive([overage, result(FAILED)]).infraFailure).toBeUndefined()
  })

  test('a wait for the limit to reset stops the cell instead of sitting it out', () => {
    const telemetry = drive([
      retry({ error: 'rate_limit', usage_limit: { resets_at: 1 } }),
      result(),
    ])
    expect(telemetry).toMatchObject({ isError: true, infraFailure: 'usage_limit' })
    expect(telemetry.crashed).toContain('usage_limit')
    expect(telemetry.totalCostUsd).toBeUndefined()
  })

  test('a refusal answered by another model invalidates the cell', () => {
    const fallback = { type: 'system', subtype: 'model_refusal_fallback' }
    expect(drive([fallback, result()])).toMatchObject({
      isError: true,
      resultSubtype: 'error_rerouted',
      infraFailure: 'rerouted',
    })
  })

  test('a full context window and the turn and budget limits are results of the cell', () => {
    const full = result({ is_error: true, terminal_reason: 'blocking_limit' })
    expect(drive([assistant('invalid_request'), full]).infraFailure).toBeUndefined()
    for (const subtype of ['error_max_turns', 'error_max_budget_usd']) {
      const capped = result({ subtype, is_error: true, errors: [] })
      const telemetry = drive([retry({ error: 'overloaded' }), capped])
      expect(telemetry.resultSubtype).toBe(subtype)
      expect(telemetry.infraFailure).toBeUndefined()
    }
  })

  test('stops a cell whose agent was not offered the installed skills', () => {
    expect(drive([init(['cospec-apply']), result()], ['cospec-propose'])).toMatchObject({
      isError: true,
      infraFailure: 'config',
    })
    expect(drive([init(['cospec-propose', 'doctor']), result()], ['cospec-propose']).isError).toBe(
      false,
    )
  })

  test('a timeout is a result with no cost, whatever the abort raised', () => {
    const aborted = new Error('Claude Code process aborted by user')
    const telemetry = finishClaude(newClaudeStreamState(), 'timeout', aborted, 1234.4)
    expect(telemetry).toEqual({
      harness: 'claude',
      isError: true,
      resultSubtype: 'error_timeout',
      durationMs: 1234,
    })
  })

  test('an SDK error with no result is a crash', () => {
    const telemetry = finishClaude(newClaudeStreamState(), undefined, new Error('spawn failed'), 5)
    expect(telemetry).toMatchObject({ isError: true, crashed: 'spawn failed' })
  })
})

describe('runAgent', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bench-agent-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('sends a claude model to Claude Code, and refuses a sandbox with no skills', async () => {
    expect(await runAgent({ ...CONFIG, sandboxDir: dir })).toEqual({
      harness: 'claude',
      isError: true,
      crashed: 'the sandbox has no skills under .claude/skills',
      infraFailure: 'config',
    })
  })
})
