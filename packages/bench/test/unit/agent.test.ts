import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import {
  type AgentRunConfig,
  applyClaudeMessage,
  claudeCellArgs,
  finishClaude,
  newClaudeStreamState,
  runAgent,
  type StopReason,
} from '../../src/agent.ts'
import { buildClaudeEnv, type ClaudeMessage } from '../../src/claude-cli.ts'
import { DEFAULT_CELL_TIMEOUT_MS, processTable, workflowSystemPrompt } from '../../src/driver.ts'

const CONFIG: AgentRunConfig = {
  sandboxDir: '/cell/project',
  arm: 'cospec',
  model: 'claude-opus-5-6',
  prompt: 'task',
  maxTurns: 70,
  binDir: '/cell/bin',
  homeDir: '/cell/home',
}

const FIXTURE = join(import.meta.dir, '../fixtures/claude-stream.jsonl')

describe('claudeCellArgs', () => {
  const args = claudeCellArgs(CONFIG)

  // The whole argv, so that a flag which strips something Claude Code ships, or
  // lets something of the operator's in, cannot arrive unnoticed.
  test('runs Claude Code as it ships, without the operator, under the harness controls', () => {
    expect(args).toEqual([
      '--print',
      '--output-format',
      'stream-json',
      '--verbose',
      '--model',
      'claude-opus-5-6',
      '--effort',
      'medium',
      '--permission-mode',
      'bypassPermissions',
      '--max-turns',
      '70',
      '--max-budget-usd',
      '10',
      '--setting-sources',
      'project,local',
      '--strict-mcp-config',
      '--settings',
      '{"permissions":{"deny":["ListAgents","SendMessage(recipient_kind:name)",' +
        '"SendMessage(recipient_kind:session)","SavePlugin","PublishPlugin",' +
        '"ShareOnboardingGuide","PushNotification","RemoteTrigger","Skill(skill:schedule)",' +
        '"Agent(isolation:remote)","Skill(args:ultra*)","Skill(args:--* ultra*)"]},' +
        '"crossSessionInbound":"refuse"}',
      '--append-system-prompt',
      workflowSystemPrompt('claude'),
      '--',
      'task',
    ])
  })

  test('both arms get identical bytes', () => {
    expect(claudeCellArgs({ ...CONFIG, arm: 'openspec' } as AgentRunConfig)).toEqual(args)
  })
})

describe('buildClaudeEnv', () => {
  test('passes the account through and keeps the operator out of the shell', () => {
    const parent = {
      PATH: '/usr/bin',
      HOME: '/home/op',
      ZDOTDIR: '/home/op/zsh',
      LANG: 'C',
      CLAUDE_CONFIG_DIR: '/accounts/a',
      CLAUDE_CODE_OAUTH_TOKEN: 'login',
    }
    expect(buildClaudeEnv(parent, { binDir: '/cell/bin', homeDir: '/cell/home' })).toEqual({
      PATH: '/cell/bin:/usr/bin',
      HOME: '/home/op',
      ZDOTDIR: '/cell/home',
      LANG: 'C',
      CLAUDE_CONFIG_DIR: '/accounts/a',
      CLAUDE_CODE_OAUTH_TOKEN: 'login',
      DISABLE_AUTOUPDATER: '1',
    })
  })

  test('drops keys, the enclosing session and Claude Code settings made in the environment', () => {
    const parent = Object.fromEntries(
      [
        'ANTHROPIC_API_KEY',
        'ANTHROPIC_AUTH_TOKEN',
        'ANTHROPIC_MODEL',
        'DEEPSEEK_API_KEY',
        'OPENAI_API_KEY',
        'AI_AGENT',
        'CLAUDECODE',
        'CLAUDE_CODE_SESSION_ID',
        'CLAUDE_CODE_MESSAGING_TOKEN',
        'CLAUDE_CODE_DISABLE_AUTO_MEMORY',
        'CLAUDE_CODE_EFFORT_LEVEL',
        'CLAUDE_CODE_SOME_LATER_VARIABLE',
        'MAX_THINKING_TOKENS',
        'BASH_DEFAULT_TIMEOUT_MS',
        'DISABLE_AUTO_COMPACT',
        'ENABLE_TOOL_SEARCH',
      ].map((name) => [name, 'x']),
    )
    expect(buildClaudeEnv(parent)).toEqual({ DISABLE_AUTOUPDATER: '1' })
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
const init = (skills: string[], extra: object = {}) => ({
  type: 'system',
  subtype: 'init',
  session_id: '00000000-0000-4000-8000-000000000001',
  claude_code_version: '2.1.354',
  model: 'claude-opus-5-6',
  tools: ['Task', 'Bash', 'WebSearch', 'Workflow'],
  skills,
  agents: ['Explore', 'general-purpose'],
  slash_commands: [...skills, 'compact'],
  mcp_servers: [],
  plugins: [{ name: 'cc-plugin-verbs', path: 'builtin', source: 'cc-plugin-verbs@builtin' }],
  ...extra,
})
const assistant = (error?: string, parent: string | null = null) => ({
  type: 'assistant',
  message: {},
  error,
  parent_tool_use_id: parent,
})
const retry = (extra: object) => ({ type: 'system', subtype: 'api_retry', attempt: 1, ...extra })
const limitEvent = (info: object) => ({ type: 'rate_limit_event', rate_limit_info: info })

const DIRS = { configDir: '/no/account', projectDir: '/no/project' }
const EXIT = { exitCode: 1, malformedLines: 0 }

/** Drives the reducer as runClaudeAgent does: the first reason to stop is the one that counts. */
function drive(messages: object[], skills: string[] = []) {
  const state = newClaudeStreamState()
  let stopped: StopReason | undefined
  for (const message of messages) {
    stopped ??= applyClaudeMessage(state, message as ClaudeMessage, skills, DIRS)
  }
  return finishClaude(state, stopped, EXIT, 1234)
}

describe('Claude cell outcomes', () => {
  test('success carries the CLI cost, its source and its per-model basis', () => {
    const telemetry = drive([init([]), assistant(), result()])
    expect(telemetry).toMatchObject({
      harness: 'claude',
      claudeCodeVersion: '2.1.354',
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

  test('counts the tokens of every model used, which the main loop alone would not show', () => {
    const model = {
      inputTokens: 10,
      outputTokens: 20,
      cacheReadInputTokens: 30,
      cacheCreationInputTokens: 40,
      costUSD: 0.1,
    }
    const usage = { input_tokens: 1, output_tokens: 1 }
    expect(drive([result({ usage, modelUsage: { a: model, b: model } })]).usage).toEqual({
      inputTokens: 20,
      outputTokens: 40,
      cacheReadInputTokens: 60,
      cacheCreationInputTokens: 80,
    })
  })

  test('adds up the turns that background work started after the first result', () => {
    const later = result({ num_turns: 1, duration_ms: 100, total_cost_usd: 0.4 })
    expect(drive([init([]), result(), init([]), assistant(), later])).toMatchObject({
      numTurns: 5,
      durationMs: 1000,
      totalCostUsd: 0.4,
      resultSubtype: 'success',
    })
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

  test("a sub-agent's API error does not explain a failure of the main loop", () => {
    const telemetry = drive([assistant('overloaded', 'toolu_1'), result(FAILED)])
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
      result({ subtype: 'error_during_execution', is_error: true }),
    ])
    expect(telemetry).toMatchObject({ isError: true, infraFailure: 'usage_limit' })
    expect(telemetry.crashed).toContain('usage_limit')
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

  test('refuses a cell whose agent was not offered the installed skills', () => {
    expect(drive([init(['cospec-apply'])], ['cospec-propose'])).toMatchObject({
      isError: true,
      infraFailure: 'config',
      crashed: '1 of the skills the arm installed were not offered',
    })
    expect(drive([init(['cospec-propose', 'doctor']), result()], ['cospec-propose']).isError).toBe(
      false,
    )
  })

  test("refuses a cell that was offered something of the operator's", () => {
    const telemetry = drive([init([], { mcp_servers: [{ name: 'mail' }] })])
    expect(telemetry).toMatchObject({ isError: true, infraFailure: 'config' })
    expect(telemetry.crashed).toContain('1 MCP server')
    expect(telemetry.crashed).not.toContain('mail')
  })

  test('a timeout is a result, with the cost when the CLI could still report it', () => {
    const state = newClaudeStreamState()
    expect(finishClaude(state, 'timeout', EXIT, 1234.4)).toEqual({
      harness: 'claude',
      isError: true,
      resultSubtype: 'error_timeout',
      durationMs: 1234,
    })
    const aborted = result({ subtype: 'error_during_execution', is_error: true, errors: [] })
    applyClaudeMessage(state, aborted as ClaudeMessage, [], DIRS)
    const telemetry = finishClaude(state, 'timeout', EXIT, 1234.4)
    expect(telemetry).toMatchObject({ resultSubtype: 'error_timeout', totalCostUsd: 0.25 })
    expect(telemetry.durationMs).toBe(1234)
    expect(telemetry.infraFailure).toBeUndefined()
  })

  test('an exit with no result is a crash, and with no session a setup failure', () => {
    const none = drive([])
    expect(none).toMatchObject({ isError: true, infraFailure: 'config' })
    expect(none.crashed).toContain('claude exited 1 before starting a session')
    const midway = drive([init([])])
    expect(midway.crashed).toBe('claude exited 1 with no result (0 unreadable lines)')
    expect(midway.infraFailure).toBeUndefined()
  })
})

describe('runAgent', () => {
  let root: string
  let config: AgentRunConfig
  let account: string
  const saved = { PATH: process.env['PATH'], account: process.env['CLAUDE_CONFIG_DIR'] }

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'bench-agent-')))
    account = join(root, 'account')
    const sandboxDir = join(root, 'project')
    for (const dir of ['stub', 'home', 'bin', 'account']) mkdirSync(join(root, dir))
    mkdirSync(join(sandboxDir, '.claude/skills/openspec-propose'), { recursive: true })
    config = { ...CONFIG, sandboxDir, binDir: join(root, 'bin'), homeDir: join(root, 'home') }
    process.env['PATH'] = [join(root, 'stub'), saved.PATH].join(delimiter)
    process.env['CLAUDE_CONFIG_DIR'] = account
  })
  afterEach(() => {
    process.env['PATH'] = saved.PATH
    if (saved.account === undefined) delete process.env['CLAUDE_CONFIG_DIR']
    else process.env['CLAUDE_CONFIG_DIR'] = saved.account
    rmSync(root, { recursive: true, force: true })
  })

  /** Puts a `claude` first on PATH that runs `script`. */
  function stub(script: string): void {
    writeFileSync(join(root, 'stub/claude'), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
  }

  test('refuses a sandbox with no skills, and a machine with no claude', async () => {
    expect(await runAgent({ ...config, sandboxDir: root })).toEqual({
      harness: 'claude',
      isError: true,
      crashed: 'the sandbox has no skills under .claude/skills',
      infraFailure: 'config',
    })
    process.env['PATH'] = join(root, 'stub')
    expect(await runAgent(config)).toMatchObject({
      crashed: 'no claude on PATH',
      infraFailure: 'config',
    })
  })

  // The fixture is a live run's stream with every id and text replaced.
  test('turns a recorded stream into structural telemetry and nothing else', async () => {
    stub(`pwd > '${root}/cwd'; echo "$PATH" > '${root}/path'; echo not json; cat '${FIXTURE}'`)
    const telemetry = await runAgent(config)
    expect(telemetry).toMatchObject({
      harness: 'claude',
      isError: false,
      claudeCodeVersion: '2.1.354',
      resolvedModel: 'claude-haiku-5-5',
      resultSubtype: 'success',
      costSource: 'agent-cli',
    })
    expect(telemetry.totalCostUsd).toBeGreaterThan(0)
    expect(telemetry.modelUsage?.['claude-haiku-5-5']?.costBasis).toBe('list')
    expect(readFileSync(FIXTURE, 'utf8')).toContain('MESSAGE TEXT')
    expect(JSON.stringify(telemetry)).not.toContain('MESSAGE TEXT')
    expect(readFileSync(join(root, 'cwd'), 'utf8').trim()).toBe(config.sandboxDir)
    expect(readFileSync(join(root, 'path'), 'utf8')).toStartWith(`${root}/bin:`)
  })

  test('removes what the cell wrote in the account home, and only that', async () => {
    const project = config.sandboxDir.replaceAll(/[^a-zA-Z0-9]/g, '-')
    const session = '00000000-0000-4000-8000-000000000001'
    const own = [`projects/${project}/memory`, `session-env/${session}`]
    const others = [`projects/${project}-2/memory`, 'session-env/other']
    for (const dir of others) mkdirSync(join(account, dir), { recursive: true })
    const made = own.map((dir) => `'${account}/${dir}'`).join(' ')
    stub(`mkdir -p ${made}; touch '${root}/ran'; cat '${FIXTURE}'`)
    expect((await runAgent(config)).isError).toBe(false)
    expect(existsSync(join(root, 'ran'))).toBe(true)
    expect(existsSync(join(account, 'projects', project))).toBe(false)
    expect(existsSync(join(account, 'session-env', session))).toBe(false)
    for (const dir of others) expect(existsSync(join(account, dir))).toBe(true)
  })

  test('a cell past its ceiling is stopped with everything it started', async () => {
    stub(`head -1 '${FIXTURE}'; sleep 61 & echo $! > '${root}/pid'; wait`)
    const telemetry = await runAgent({ ...config, timeoutMs: 500 })
    expect(telemetry).toMatchObject({ isError: true, resultSubtype: 'error_timeout' })
    expect(telemetry.infraFailure).toBeUndefined()
    const pid = Number(readFileSync(join(root, 'pid'), 'utf8'))
    expect(pid).toBeGreaterThan(0)
    expect((await processTable()).some((row) => row.pid === pid)).toBe(false)
  })

  test('a finished cell keeps its result when only background work reaches the ceiling', async () => {
    stub(`cat '${FIXTURE}'; exec sleep 61`)
    const telemetry = await runAgent({ ...config, timeoutMs: 500 })
    expect(telemetry).toMatchObject({ isError: false, resultSubtype: 'success' })
  })

  test('stops a refused cell at its init event', async () => {
    mkdirSync(join(config.sandboxDir, '.claude/skills/not-offered'))
    stub(`head -1 '${FIXTURE}'; exec sleep 61`)
    const telemetry = await runAgent({ ...config, timeoutMs: DEFAULT_CELL_TIMEOUT_MS })
    expect(telemetry).toMatchObject({ isError: true, infraFailure: 'config' })
    expect(telemetry.durationMs).toBeLessThan(60_000)
  })
})
