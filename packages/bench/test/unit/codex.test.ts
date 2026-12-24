import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type AgentRunConfig, runAgent } from '../../src/agent.ts'
import {
  buildCodexEnv,
  classifyCodexOutcome,
  classifyFailure,
  codexArgs,
  codexRefusal,
  newCodexStreamState,
  reduceCodexLine,
  runCodexAgent,
} from '../../src/codex.ts'
import { workflowSystemPrompt } from '../../src/driver.ts'

function reduce(events: unknown[]) {
  const state = newCodexStreamState()
  for (const event of events) reduceCodexLine(state, JSON.stringify(event))
  return state
}

const STARTED = [{ type: 'thread.started', thread_id: 't' }, { type: 'turn.started' }]
const USAGE = {
  input_tokens: 40_560,
  cached_input_tokens: 38_564,
  cache_write_input_tokens: 96,
  output_tokens: 701,
  reasoning_output_tokens: 12,
}
const COMPLETED = { type: 'turn.completed', usage: USAGE }
const failed = (message: string) => ({ type: 'turn.failed', error: { message } })
const item = (type: string, extra: object = {}) => ({
  type: 'item.completed',
  item: { id: 'i', type, ...extra },
})

describe('codexArgs', () => {
  const args = codexArgs({ sandboxDir: '/cell/project', model: 'gpt-6.3-astra', prompt: '-do it' })
  const overrides = args.filter((_, index) => args[index - 1] === '-c')
  const disabled = args.filter((_, index) => args[index - 1] === '--disable')

  test('names the model, its effort and the sandbox, and ends with the prompt', () => {
    expect(args[args.indexOf('-m') + 1]).toBe('gpt-6.3-astra')
    expect(args[args.indexOf('-C') + 1]).toBe('/cell/project')
    expect(overrides).toContain('model_reasoning_effort="medium"')
    expect(args.slice(-2)).toEqual(['--', '-do it'])
    const luna = codexArgs({ sandboxDir: '/x', model: 'gpt-6-luna', prompt: 'p' })
    expect(luna).toContain('model_reasoning_effort="high"')
  })

  test("keeps the operator's config, rules, hooks, plugins and session history out", () => {
    for (const flag of ['--json', '--strict-config', '--ephemeral', '--ignore-user-config']) {
      expect(args).toContain(flag)
    }
    expect(args).toContain('--ignore-rules')
    for (const feature of ['hooks', 'plugins', 'remote_plugin', 'apps', 'shell_snapshot']) {
      expect(disabled).toContain(feature)
    }
    for (const override of [
      'skills.bundled.enabled=false',
      'agents.enabled=false',
      'web_search="disabled"',
      'allow_login_shell=false',
      'model_context_window=272000',
    ]) {
      expect(overrides).toContain(override)
    }
  })

  test('carries the workflow sentence, which has no input that names the arm', () => {
    const given = overrides.find((override) => override.startsWith('developer_instructions='))
    expect(JSON.parse(given?.slice('developer_instructions='.length) ?? '')).toBe(
      workflowSystemPrompt('codex'),
    )
  })
})

describe('buildCodexEnv', () => {
  const dirs = { binDir: '/cell/bin', homeDir: '/cell/home' }

  test('binDir first on PATH, homeDir as HOME and ZDOTDIR, CODEX_HOME passed through', () => {
    const env = buildCodexEnv(
      { PATH: '/usr/bin', HOME: '/home/op', CODEX_HOME: '/accounts/a' },
      dirs,
      '/home/op',
    )
    expect(env).toEqual({
      PATH: '/cell/bin:/usr/bin',
      HOME: '/cell/home',
      ZDOTDIR: '/cell/home',
      CODEX_HOME: '/accounts/a',
      MISE_STATE_DIR: '/home/op/.local/state/mise',
    })
  })

  test('removes every key and all Claude configuration', () => {
    const env = buildCodexEnv(
      {
        OPENAI_API_KEY: 'x',
        CODEX_API_KEY: 'x',
        CODEX_ACCESS_TOKEN: 'x',
        DEEPSEEK_API_KEY: 'x',
        ANTHROPIC_API_KEY: 'x',
        CLAUDE_CONFIG_DIR: 'x',
        CLAUDE_CODE_OAUTH_TOKEN: 'x',
      },
      dirs,
      '/home/op',
    )
    expect(Object.keys(env).toSorted()).toEqual(['HOME', 'MISE_STATE_DIR', 'PATH', 'ZDOTDIR'])
  })

  test("keeps the operator's own mise state directory", () => {
    expect(buildCodexEnv({ MISE_STATE_DIR: '/m' }, dirs, '/h')['MISE_STATE_DIR']).toBe('/m')
    expect(buildCodexEnv({ XDG_STATE_HOME: '/s' }, dirs, '/h')['MISE_STATE_DIR']).toBe('/s/mise')
  })
})

describe('reduceCodexLine', () => {
  test('counts completed tool items and reads usage, keeping no text', () => {
    const state = reduce([
      ...STARTED,
      { type: 'item.started', item: { type: 'command_execution', command: 'SECRET-COMMAND' } },
      item('command_execution', { command: 'SECRET-COMMAND', aggregated_output: 'SECRET-OUTPUT' }),
      item('file_change', { changes: [{ path: 'SECRET-PATH' }] }),
      item('mcp_tool_call'),
      item('reasoning', { text: 'SECRET-THOUGHT' }),
      item('agent_message', { text: 'SECRET-MESSAGE' }),
      item('error', { message: 'SECRET-WARNING' }),
      COMPLETED,
    ])
    expect(state).toEqual({
      threadStarted: true,
      turn: 'completed',
      rerouted: false,
      toolCalls: 3,
      malformedLines: 0,
      usage: {
        inputTokens: 40_560,
        cachedInputTokens: 38_564,
        cacheWriteInputTokens: 96,
        outputTokens: 701,
      },
    })
    expect(JSON.stringify(state)).not.toContain('SECRET')
  })

  test('a failure keeps its kind, never its message', () => {
    const state = reduce([...STARTED, failed('unexpected status 401 Unauthorized: SECRET')])
    expect(state).toMatchObject({ turn: 'failed', failure: 'auth' })
    expect(JSON.stringify(state)).not.toContain('SECRET')
  })

  test('counts a line that is no JSON instead of failing the cell', () => {
    const state = newCodexStreamState()
    reduceCodexLine(state, 'not json')
    reduceCodexLine(state, '')
    expect(state.malformedLines).toBe(1)
  })
})

describe('classifyFailure', () => {
  // Messages from codex-rs/protocol/src/error.rs and login/src/auth/manager.rs at
  // 0.172.0, and from live runs of an unknown model and a missing login.
  test.each([
    ['You’ve hit your usage limit. Try again in 3 hours.', 'usage_limit'],
    ['Your workspace is out of credits. Add credits to continue.', 'usage_limit'],
    ['Quota exceeded. Check your plan and billing details.', 'usage_limit'],
    ['unexpected status 401 Unauthorized: Missing bearer', 'auth'],
    [
      'Your access token could not be refreshed because your refresh token was already used.',
      'auth',
    ],
    ['exceeded retry limit, last status: 429 Too Many Requests', 'rate_limit'],
    ['Selected model is at capacity. Please try a different model.', 'overloaded'],
    ['exceeded retry limit, last status: 503 Service Unavailable', 'overloaded'],
    ['stream disconnected before completion: connection reset', 'overloaded'],
    ["The 'gpt-9' model is not supported when using Codex with a ChatGPT account.", 'config'],
    ['{"error":{"type":"invalid_request_error","code":"invalid_enum_value"}}', 'config'],
  ] as const)('%s -> %s', (message, kind) => {
    expect(classifyFailure(message)).toBe(kind)
  })

  test.each([
    "Codex ran out of room in the model's context window. Start a new thread.",
    'stream disconnected before completion: Incomplete response returned, reason: max_output_tokens',
    '{"error":{"type":"invalid_request_error","code":"context_length_exceeded"}}',
    'budget reached',
  ])("is the cell's own result: %s", (message) => {
    expect(classifyFailure(message)).toBeUndefined()
  })
})

describe('classifyCodexOutcome', () => {
  test('success, also after retry notices and warnings', () => {
    const state = reduce([
      ...STARTED,
      { type: 'error', message: 'Reconnecting... 1/5 (unexpected status 401 Unauthorized)' },
      item('error', { message: 'You’ve hit your usage limit soon' }),
      COMPLETED,
    ])
    expect(classifyCodexOutcome(state, 0, false)).toEqual({
      isError: false,
      resultSubtype: 'success',
    })
  })

  test('a failed turn carries its infrastructure kind, or none', () => {
    const limit = reduce([...STARTED, failed('You’ve hit your usage limit.')])
    expect(classifyCodexOutcome(limit, 1, false)).toEqual({
      isError: true,
      resultSubtype: 'error_during_execution',
      infraFailure: 'usage_limit',
    })
    const own = reduce([...STARTED, failed('budget reached')])
    expect(classifyCodexOutcome(own, 1, false)).toEqual({
      isError: true,
      resultSubtype: 'error_during_execution',
    })
  })

  test('a timeout is a result, not an infrastructure failure', () => {
    expect(classifyCodexOutcome(reduce(STARTED), 1, true)).toEqual({
      isError: true,
      resultSubtype: 'error_timeout',
    })
  })

  test('a reroute invalidates even a completed turn', () => {
    const state = reduce([
      ...STARTED,
      item('error', { message: 'model rerouted: gpt-6.3-astra -> gpt-6.2-sol (Other)' }),
      COMPLETED,
    ])
    expect(classifyCodexOutcome(state, 0, false)).toEqual({
      isError: true,
      resultSubtype: 'error_rerouted',
      infraFailure: 'rerouted',
    })
  })

  test('no turn result is a crash; no thread at all is a rejected command line', () => {
    const crash = classifyCodexOutcome(reduce(STARTED), 101, false)
    expect(crash.crashed).toContain('101')
    expect(crash.infraFailure).toBeUndefined()
    expect(crash.resultSubtype).toBeUndefined()
    expect(classifyCodexOutcome(reduce([]), 1, false)).toMatchObject({ infraFailure: 'config' })
  })
})

/** Shell lines that print events as `codex exec --json` does. */
const print = (...events: unknown[]) =>
  events.map((event) => `printf '%s\\n' '${JSON.stringify(event)}'`).join('\n')

/** A killed process stays listed until its parent, or launchd/init, reaps it. */
async function isGone(pid: number): Promise<boolean> {
  const deadline = performance.now() + 5_000
  while (performance.now() < deadline) {
    try {
      process.kill(pid, 0)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') return true
      throw err
    }
    await Bun.sleep(20)
  }
  return false
}

// The rows below run the real driver against a stand-in `codex` on PATH.
describe('runCodexAgent', () => {
  let root: string
  let config: AgentRunConfig
  const saved = { PATH: process.env['PATH'], CODEX_HOME: process.env['CODEX_HOME'] }

  function stubCodex(body: string): void {
    const path = join(root, 'path', 'codex')
    writeFileSync(
      path,
      `#!/bin/sh\nif [ "$1" = --version ]; then echo codex-cli 9.9.9; exit; fi\n${body}\n`,
    )
    chmodSync(path, 0o755)
  }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'bench-codex-'))
    for (const dir of ['path', 'bin', 'home', 'account', 'project/.agents/skills/a-skill']) {
      mkdirSync(join(root, dir), { recursive: true })
    }
    process.env['PATH'] = `${join(root, 'path')}:${saved.PATH}`
    process.env['CODEX_HOME'] = join(root, 'account')
    config = {
      sandboxDir: join(root, 'project'),
      arm: 'cospec',
      model: 'gpt-6-luna',
      prompt: 'task',
      maxTurns: 1,
      binDir: join(root, 'bin'),
      homeDir: join(root, 'home'),
      timeoutMs: 20_000,
    }
  })
  afterEach(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(root, { recursive: true, force: true })
  })

  test('runAgent sends a gpt model here and returns its telemetry', async () => {
    stubCodex(
      [
        'command -v cospec > which.txt',
        'printf %s "$HOME" > home.txt',
        print(...STARTED, item('command_execution', { command: 'SECRET' }), COMPLETED),
      ].join('\n'),
    )
    writeFileSync(join(root, 'bin', 'cospec'), '#!/bin/sh\n')
    chmodSync(join(root, 'bin', 'cospec'), 0o755)

    const telemetry = await runAgent(config)
    const { durationMs, ...rest } = telemetry
    expect(durationMs).toBeGreaterThan(0)
    expect(rest).toEqual({
      harness: 'codex',
      codexVersion: 'codex-cli 9.9.9',
      resolvedModel: 'gpt-6-luna',
      isError: false,
      resultSubtype: 'success',
      toolCalls: 1,
      usage: {
        inputTokens: 1_900,
        cacheReadInputTokens: 38_564,
        cacheCreationInputTokens: 96,
        outputTokens: 701,
      },
      // 1,900 at 0.10, 38,564 at 0.01, 96 at 0.125 and 701 at 0.50, per million.
      totalCostUsd: expect.closeTo(0.00093814, 12),
      costSource: 'price-table',
    })
    expect(readFileSync(join(root, 'project/which.txt'), 'utf8').trim()).toBe(
      join(root, 'bin', 'cospec'),
    )
    expect(readFileSync(join(root, 'project/home.txt'), 'utf8')).toBe(join(root, 'home'))
  })

  test('a timed-out cell has no cost and leaves no process, not even a detached one', async () => {
    // The detached sleep outlives its parent; the second one ignores SIGINT.
    stubCodex(
      [
        print(...STARTED),
        '(nohup sleep 71 >/dev/null 2>&1 & echo $! > detached.pid)',
        '(trap "" INT; exec sleep 72) & echo $! > stubborn.pid',
        'trap "" INT',
        'wait',
      ].join('\n'),
    )
    const telemetry = await runCodexAgent(
      { ...config, timeoutMs: 700 },
      { interruptGraceMs: 300, authRetryDelayMs: 0 },
    )
    expect(telemetry).toMatchObject({ isError: true, resultSubtype: 'error_timeout' })
    expect(telemetry.infraFailure).toBeUndefined()
    expect(telemetry.crashed).toBeUndefined()
    expect(telemetry.usage).toBeUndefined()
    expect(telemetry).not.toHaveProperty('totalCostUsd')
    expect(telemetry).not.toHaveProperty('costSource')
    for (const name of ['detached.pid', 'stubborn.pid']) {
      const pid = Number(readFileSync(join(root, 'project', name), 'utf8'))
      expect(await isGone(pid)).toBe(true)
    }
  })

  test('an auth failure before any work is tried once more', async () => {
    const auth = failed('unexpected status 401 Unauthorized')
    stubCodex(
      `if [ -e tried ]; then ${print(...STARTED, COMPLETED)}\nelse touch tried\n${print(...STARTED, auth)}\nexit 1; fi`,
    )
    const telemetry = await runCodexAgent(config, { interruptGraceMs: 300, authRetryDelayMs: 1 })
    expect(telemetry).toMatchObject({ isError: false, resultSubtype: 'success' })
  })

  test('an auth failure after work was done is not, and neither is a second one', async () => {
    const auth = failed('unexpected status 401 Unauthorized')
    const pacing = { interruptGraceMs: 300, authRetryDelayMs: 1 }
    stubCodex(`echo x >> runs\n${print(...STARTED, item('file_change'), auth)}\nexit 1`)
    expect(await runCodexAgent(config, pacing)).toMatchObject({ infraFailure: 'auth' })
    expect(readFileSync(join(root, 'project/runs'), 'utf8')).toBe('x\n')
    stubCodex(`echo x >> again\n${print(...STARTED, auth)}\nexit 1`)
    expect(await runCodexAgent(config, pacing)).toMatchObject({ infraFailure: 'auth' })
    expect(readFileSync(join(root, 'project/again'), 'utf8')).toBe('x\nx\n')
  })

  test('refuses a cell it could not run hermetically, without starting it', async () => {
    stubCodex(`touch started\n${print(...STARTED, COMPLETED)}`)
    delete process.env['CODEX_HOME']
    const refused = await runAgent(config)
    expect(refused).toMatchObject({ harness: 'codex', isError: true, infraFailure: 'config' })
    expect(refused.crashed).toContain('CODEX_HOME is not set')
    expect(existsSync(join(root, 'project/started'))).toBe(false)
  })

  test('codexRefusal names each reason, and none for a clean setup', () => {
    const account = join(root, 'account')
    mkdirSync(join(account, 'skills/.system'), { recursive: true })
    expect(codexRefusal(account, config)).toBeUndefined()
    expect(codexRefusal('', config)).toContain('CODEX_HOME is not set')
    expect(codexRefusal(account, { sandboxDir: config.sandboxDir })).toContain('homeDir')
    expect(codexRefusal(account, { ...config, sandboxDir: root })).toContain('no skills')
    mkdirSync(join(account, 'skills/mine'))
    expect(codexRefusal(account, config)).toContain('user skills')
    writeFileSync(join(account, 'AGENTS.md'), '')
    expect(codexRefusal(account, config)).toContain('AGENTS.md')
  })
})
