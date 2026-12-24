// Headless Codex CLI driver: one `codex exec --json` process per cell.
//
// The operator's `codex` is spawned from PATH, on the account CODEX_HOME names
// (as CLAUDE_CONFIG_DIR does for Claude cells). That directory holds the login,
// so it is used in place and never copied; everything else it would add to a
// cell (config, hooks, rules, plugins, bundled skills) is switched off on the
// command line. Telemetry is read from the JSONL event stream and keeps
// structure only: no message, command, output or error text leaves this file.

import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import type { AgentRunConfig, AgentTelemetry, InfraFailure } from './agent.ts'
import {
  type AgentEnv,
  baseAgentEnv,
  DEFAULT_CELL_TIMEOUT_MS,
  descendantsOf,
  installedSkills,
  killIfAlive,
  killProcessesIn,
  processTable,
  SKILLS_DIR,
  workflowSystemPrompt,
} from './driver.ts'
import { type BenchModel, MODEL_EFFORT, MODEL_HARNESS } from './matrix.ts'
import { type CodexModel, type CodexUsage, listPriceCostUsd } from './pricing.ts'

/**
 * Features off for every cell: what the operator's account adds (hooks, plugins,
 * connectors), tools with no counterpart on a Claude cell (browser, images,
 * goals), and `shell_snapshot`, which replays the operator's shell startup files
 * and so reorders PATH.
 */
const DISABLED_FEATURES = [
  'hooks',
  'plugins',
  'remote_plugin',
  'apps',
  'goals',
  'memories',
  'browser_use',
  'browser_use_external',
  'computer_use',
  'image_generation',
  'in_app_browser',
  'tool_suggest',
  'shell_snapshot',
  'skill_mcp_dependency_install',
  'fast_mode',
]

/**
 * `web_search` is explicit because full access would otherwise default it to
 * live; `allow_login_shell=false` keeps /etc/zprofile's path_helper from
 * reordering PATH; the context window is the top of the token tier
 * `pricing.ts` prices.
 */
const CONFIG_OVERRIDES = [
  'agents.enabled=false',
  'web_search="disabled"',
  'skills.bundled.enabled=false',
  'allow_login_shell=false',
  'history.persistence="none"',
  'check_for_update_on_startup=false',
  'service_tier="default"',
  'model_context_window=272000',
  'shell_environment_policy.ignore_default_excludes=false',
]

export interface CodexPacing {
  /** How long Codex gets to stop its own running command after SIGINT. */
  interruptGraceMs: number
  /** Wait before the one retry of a cell that failed on auth before doing anything. */
  authRetryDelayMs: number
}

const PACING: CodexPacing = { interruptGraceMs: 10_000, authRetryDelayMs: 5_000 }

/** Arguments after `codex`. `--strict-config` makes a renamed key fail the cell, not lapse. */
export function codexArgs(
  config: Pick<AgentRunConfig, 'sandboxDir' | 'model' | 'prompt'>,
): string[] {
  return [
    'exec',
    '--json',
    '--strict-config',
    '--ephemeral',
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    '--dangerously-bypass-approvals-and-sandbox',
    '--color',
    'never',
    '-C',
    config.sandboxDir,
    '-m',
    config.model,
    ...DISABLED_FEATURES.flatMap((feature) => ['--disable', feature]),
    ...CONFIG_OVERRIDES.flatMap((override) => ['-c', override]),
    '-c',
    `model_reasoning_effort=${JSON.stringify(MODEL_EFFORT[config.model])}`,
    '-c',
    `developer_instructions=${JSON.stringify(workflowSystemPrompt('codex'))}`,
    '--',
    config.prompt,
  ]
}

/**
 * The Codex child's environment. HOME is the cell's empty directory, which is
 * what keeps `~/.agents/skills` out without naming any skill. mise keeps its
 * record of trusted config files under HOME, and its shims (python3, jq, …)
 * refuse to run without it, so that one directory still points at the
 * operator's; Claude cells, whose HOME is untouched, have it already.
 */
export function buildCodexEnv(
  parent: AgentEnv,
  dirs: { binDir?: string; homeDir: string },
  realHome: string = homedir(),
): AgentEnv {
  const env = baseAgentEnv(parent, dirs)
  for (const key of Object.keys(env)) {
    if (key.startsWith('CLAUDE_') || key.startsWith('ANTHROPIC_')) delete env[key]
  }
  env['HOME'] = dirs.homeDir
  env['MISE_STATE_DIR'] ??= join(
    parent['XDG_STATE_HOME'] ?? join(realHome, '.local', 'state'),
    'mise',
  )
  return env
}

/** Why this machine or sandbox cannot run a hermetic Codex cell, or undefined when it can. */
export function codexRefusal(
  codexHome: string | undefined,
  config: Pick<AgentRunConfig, 'sandboxDir' | 'homeDir'>,
): string | undefined {
  if (codexHome === undefined || codexHome === '') {
    return 'CODEX_HOME is not set: it names the account the cell runs on'
  }
  // Codex loads all of these into every session whatever the flags say.
  for (const name of ['AGENTS.md', 'AGENTS.override.md']) {
    if (existsSync(join(codexHome, name))) {
      return `CODEX_HOME holds ${name}, which would be loaded into every cell`
    }
  }
  const userSkills = join(codexHome, 'skills')
  if (existsSync(userSkills) && readdirSync(userSkills).some((name) => !name.startsWith('.'))) {
    return 'CODEX_HOME holds user skills, which would be offered in every cell'
  }
  if (config.homeDir === undefined) return 'no homeDir was given to stand in for HOME'
  if (installedSkills(config.sandboxDir, 'codex').length === 0) {
    return `the sandbox has no skills under ${SKILLS_DIR.codex}`
  }
  return undefined
}

/** What the event stream has said so far; structure only. */
export interface CodexStreamState {
  threadStarted: boolean
  turn?: 'completed' | 'failed'
  /** Kind of the failure `turn.failed` reported, when it is not the model's doing. */
  failure?: InfraFailure
  rerouted: boolean
  toolCalls: number
  usage?: CodexUsage
  /** Lines that were not JSON events; `--json` promises none. */
  malformedLines: number
}

export function newCodexStreamState(): CodexStreamState {
  return { threadStarted: false, rerouted: false, toolCalls: 0, malformedLines: 0 }
}

const TOOL_ITEMS: ReadonlySet<unknown> = new Set([
  'command_execution',
  'file_change',
  'mcp_tool_call',
])

/**
 * Sort a `turn.failed` message. `--json` carries no error code, so this matches
 * the sentences of codex-rs/protocol/src/error.rs and login/src/auth/manager.rs
 * (0.172.0). Undefined means the failure stands as the cell's own result: a full
 * context window, a refused prompt, an exhausted budget.
 */
export function classifyFailure(message: string): InfraFailure | undefined {
  if (
    /usage limit|out of credits|spend (?:cap|limit)|quota exceeded|upgrade to plus/i.test(message)
  ) {
    return 'usage_limit'
  }
  if (
    /status:? 401\b|unauthorized|refresh token|could not be refreshed|sign in again/i.test(message)
  ) {
    return 'auth'
  }
  if (/status:? 429\b|rate limit/i.test(message)) return 'rate_limit'
  if (/incomplete response returned|context window|context_length/i.test(message)) return undefined
  if (
    /at capacity|high demand|status:? 5\d\d\b|stream disconnected|request timed out|error sending request/i.test(
      message,
    )
  ) {
    return 'overloaded'
  }
  if (/not supported|invalid_request_error|unknown model|model.*not found/i.test(message)) {
    return 'config'
  }
  return undefined
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function readUsage(value: unknown): CodexUsage | undefined {
  const raw = asRecord(value)
  const input = raw['input_tokens']
  const output = raw['output_tokens']
  if (typeof input !== 'number' || typeof output !== 'number') return undefined
  const cached = raw['cached_input_tokens']
  const written = raw['cache_write_input_tokens']
  return {
    inputTokens: input,
    cachedInputTokens: typeof cached === 'number' ? cached : 0,
    cacheWriteInputTokens: typeof written === 'number' ? written : 0,
    outputTokens: output,
  }
}

/**
 * Fold one stdout line into the state. A top-level `error` event is a retry
 * notice and an `error` item a warning; neither ends the turn, so only
 * `turn.completed` and `turn.failed` decide the outcome.
 */
export function reduceCodexLine(state: CodexStreamState, line: string): void {
  if (line.trim() === '') return
  let event: Record<string, unknown>
  try {
    event = asRecord(JSON.parse(line))
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
    state.malformedLines += 1
    return
  }
  switch (event['type']) {
    case 'thread.started':
      state.threadStarted = true
      return
    case 'item.completed': {
      const item = asRecord(event['item'])
      if (TOOL_ITEMS.has(item['type'])) state.toolCalls += 1
      else if (item['type'] === 'error' && asText(item['message']).startsWith('model rerouted:')) {
        state.rerouted = true
      }
      return
    }
    case 'turn.completed':
      state.turn = 'completed'
      state.usage = readUsage(event['usage'])
      return
    case 'turn.failed':
      state.turn = 'failed'
      state.failure = classifyFailure(asText(asRecord(event['error'])['message']))
      return
    default:
  }
}

type Outcome = Pick<AgentTelemetry, 'isError' | 'resultSubtype' | 'infraFailure' | 'crashed'>

export function classifyCodexOutcome(
  state: CodexStreamState,
  exitCode: number,
  timedOut: boolean,
): Outcome {
  // The server moved the cell to another model: whatever it did is not this model's result.
  if (state.rerouted) {
    return { isError: true, resultSubtype: 'error_rerouted', infraFailure: 'rerouted' }
  }
  if (state.turn === 'completed' && exitCode === 0) {
    return { isError: false, resultSubtype: 'success' }
  }
  if (timedOut) return { isError: true, resultSubtype: 'error_timeout' }
  if (state.turn === 'failed') {
    return {
      isError: true,
      resultSubtype: 'error_during_execution',
      ...(state.failure === undefined ? {} : { infraFailure: state.failure }),
    }
  }
  if (!state.threadStarted) {
    return {
      isError: true,
      crashed: `codex exited ${exitCode} before starting a thread (a rejected option or config key)`,
      infraFailure: 'config',
    }
  }
  return {
    isError: true,
    crashed: `codex exited ${exitCode} with no turn result (${state.malformedLines} unreadable lines)`,
  }
}

const versions = new Map<string, Promise<string>>()

/** `codex --version`, asked once per process and binary. */
function codexVersion(binary: string, env: AgentEnv): Promise<string> {
  const known = versions.get(binary)
  if (known !== undefined) return known
  const child = Bun.spawn([binary, '--version'], {
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
  })
  const asked = new Response(child.stdout).text().then((text) => text.trim())
  versions.set(binary, asked)
  return asked
}

const live = new Set<Bun.Subprocess>()
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

/**
 * A harness stopped mid-run takes its Codex children along; Node's default would
 * leave them spending. SIGINT is the signal on which Codex also stops the
 * command it is running. The signal is then raised again for its usual effect.
 */
function stopLiveCells(signal: NodeJS.Signals): void {
  for (const child of live) child.kill('SIGINT')
  for (const name of STOP_SIGNALS) process.off(name, stopLiveCells)
  process.kill(process.pid, signal)
}

function track(child: Bun.Subprocess): void {
  if (live.size === 0) for (const name of STOP_SIGNALS) process.on(name, stopLiveCells)
  live.add(child)
}

function untrack(child: Bun.Subprocess): void {
  live.delete(child)
  if (live.size === 0) for (const name of STOP_SIGNALS) process.off(name, stopLiveCells)
}

/**
 * End a running cell. Codex runs each command in its own process group, so a
 * signal to Codex's group never reaches one, and SIGTERM would orphan it: SIGINT
 * first, then SIGKILL for whatever of the tree outlives the grace period.
 */
async function stopCodex(child: Bun.Subprocess, graceMs: number): Promise<void> {
  const before = descendantsOf(child.pid, await processTable())
  child.kill('SIGINT')
  await Promise.race([child.exited, Bun.sleep(graceMs)])
  const table = await processTable()
  const seen = new Set(before.map((row) => `${row.pid} ${row.started}`))
  const survivors = table.filter((row) => seen.has(`${row.pid} ${row.started}`))
  for (const row of [...descendantsOf(child.pid, table), ...survivors]) killIfAlive(row.pid)
  child.kill('SIGKILL')
}

async function readLines(
  stdout: ReadableStream<Uint8Array>,
  onLine: (line: string) => void,
): Promise<void> {
  const decoder = new TextDecoder()
  let pending = ''
  for await (const chunk of stdout) {
    pending += decoder.decode(chunk, { stream: true })
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) onLine(line)
  }
  onLine(pending + decoder.decode())
}

async function runOnce(
  binary: string,
  model: CodexModel,
  config: AgentRunConfig,
  env: AgentEnv,
  pacing: CodexPacing,
): Promise<AgentTelemetry> {
  const startedAt = performance.now()
  const child = Bun.spawn([binary, ...codexArgs(config)], {
    cwd: config.sandboxDir,
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    // Discarded: it can echo prompt text and must never reach a report.
    stderr: 'ignore',
  })
  track(child)

  const state = newCodexStreamState()
  let timedOut = false
  let stopping: Promise<void> | undefined
  const timer = setTimeout(() => {
    timedOut = true
    stopping ??= stopCodex(child, pacing.interruptGraceMs)
  }, config.timeoutMs ?? DEFAULT_CELL_TIMEOUT_MS)
  try {
    const reading = readLines(child.stdout, (line) => {
      reduceCodexLine(state, line)
      if (state.rerouted) stopping ??= stopCodex(child, pacing.interruptGraceMs)
    })
    const exitCode = await child.exited
    clearTimeout(timer)
    const durationMs = performance.now() - startedAt
    await stopping
    // Only once nothing of the cell is left can the pipe be relied on to close.
    await killProcessesIn(config.sandboxDir)
    await reading

    const cost = listPriceCostUsd(model, state.usage)
    return {
      ...classifyCodexOutcome(state, exitCode, timedOut),
      harness: 'codex',
      resolvedModel: model,
      durationMs: Math.round(durationMs),
      toolCalls: state.toolCalls,
      ...(state.usage === undefined
        ? {}
        : {
            usage: {
              inputTokens:
                state.usage.inputTokens -
                state.usage.cachedInputTokens -
                state.usage.cacheWriteInputTokens,
              outputTokens: state.usage.outputTokens,
              cacheReadInputTokens: state.usage.cachedInputTokens,
              cacheCreationInputTokens: state.usage.cacheWriteInputTokens,
            },
          }),
      ...(cost === undefined ? {} : { totalCostUsd: cost, costSource: 'price-table' as const }),
    }
  } finally {
    clearTimeout(timer)
    untrack(child)
  }
}

function isCodexModel(model: BenchModel): model is CodexModel {
  return MODEL_HARNESS[model] === 'codex'
}

function refuse(reason: string): AgentTelemetry {
  return { harness: 'codex', isError: true, crashed: reason, infraFailure: 'config' }
}

/**
 * Drive one Codex cell to completion and return structural telemetry. A cell
 * that could not run hermetically is refused as `crashed` before any spend.
 */
export async function runCodexAgent(
  config: AgentRunConfig,
  pacing: CodexPacing = PACING,
): Promise<AgentTelemetry> {
  const { model, homeDir } = config
  if (!isCodexModel(model)) return refuse(`${model} is not a Codex model`)
  const refusal = codexRefusal(process.env['CODEX_HOME'], config)
  if (refusal !== undefined || homeDir === undefined) return refuse(refusal ?? 'no homeDir')
  const binary = Bun.which('codex', { PATH: process.env['PATH'] ?? '' })
  if (binary === null) return refuse('no codex on PATH')

  const env = buildCodexEnv(process.env, { binDir: config.binDir, homeDir })
  const version = await codexVersion(binary, env)
  let telemetry = await runOnce(binary, model, config, env, pacing)
  // Two cells refreshing the shared login at once can fail one of them. Only a
  // cell that has not touched its sandbox may start over in it.
  if (telemetry.infraFailure === 'auth' && telemetry.toolCalls === 0) {
    await Bun.sleep(pacing.authRetryDelayMs)
    telemetry = await runOnce(binary, model, config, env, pacing)
  }
  return { ...telemetry, codexVersion: version }
}
