// The agent driver: `runAgent` picks the harness a cell's model runs on. The
// Claude Code driver lives here, over the installed CLI (`claude-cli.ts`); the
// Codex CLI one is in `codex.ts`; what all of them share is in `driver.ts`.
//
// Each Claude cell runs one headless `claude` in its sandbox: Claude Code as it
// ships, plus the skills the arm's tool installed, minus the operator's own
// configuration. Telemetry is read from the event stream (the init event for the
// version and resolved model, the result for cost, durations, turns, token usage
// and terminal reason) and keeps structure only: no message, tool input or output
// leaves this file.

import {
  buildClaudeEnv,
  claudeArgs,
  claudeConfigDir,
  type ClaudeExit,
  type ClaudeMessage,
  type ClaudeResult,
  findClaude,
  isolationRefusal,
  runClaudeCli,
} from './claude-cli.ts'
import { runCodexAgent } from './codex.ts'
import {
  DEFAULT_CELL_TIMEOUT_MS,
  installedSkills,
  SKILLS_DIR,
  workflowSystemPrompt,
} from './driver.ts'
import type { AgentHarness, Arm, BenchModel } from './matrix.ts'
import { MODEL_EFFORT, MODEL_HARNESS } from './matrix.ts'

// Hard per-cell spend ceiling; the CLI ends the run with subtype 'error_max_budget_usd'.
// 10 (not 5) because full-cycle opus cells (feat/fix/perf/refactor/revert, now
// maxTurns 120) can exceed $5 on the propose->author->validate->implement->
// archive cycle; this stays a defensive cap, not a target spend.
export const DEFAULT_BUDGET_USD = 10

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  cacheReadInputTokens: number
  cacheCreationInputTokens: number
}

/** Why a cell failed when the cause is the account, service or setup rather than the model. */
export type InfraFailure =
  | 'usage_limit'
  | 'rate_limit'
  | 'auth'
  | 'rerouted'
  | 'config'
  | 'overloaded'

export interface AgentTelemetry {
  /** The coding agent that ran the cell. */
  harness?: AgentHarness
  claudeCodeVersion?: string
  /** `codex --version`; Codex cells only. */
  codexVersion?: string
  resolvedModel?: string
  /** result message subtype: 'success' | 'error_max_turns' | 'error_max_budget_usd' | … */
  resultSubtype?: string
  isError: boolean
  durationMs?: number
  durationApiMs?: number
  numTurns?: number
  /** Completed command, file-change and MCP items; Codex cells only, which report no turn count. */
  toolCalls?: number
  totalCostUsd?: number
  /** Where `totalCostUsd` came from: the agent's own figure, or list prices applied to token usage. */
  costSource?: 'agent-cli' | 'price-table'
  stopReason?: string | null
  terminalReason?: string
  usage?: TokenUsage
  /** `costBasis` 'unknown' marks a cost the CLI guessed because it has no price for the model. */
  modelUsage?: Record<
    string,
    TokenUsage & { costUSD: number; costBasis?: 'list' | 'managed' | 'unknown' }
  >
  errors?: string[]
  /** Set when the agent could not be started, or ended without a result. */
  crashed?: string
  /** Set when the cell failed for a reason that is not the model's doing. */
  infraFailure?: InfraFailure
}

export interface AgentRunConfig {
  sandboxDir: string
  arm: Arm
  model: BenchModel
  prompt: string
  maxTurns: number
  budgetUsd?: number
  /** Directory holding only this arm's tool, to prepend to the agent's PATH. */
  binDir?: string
  /** Empty directory for the agent's shell startup files: ZDOTDIR for both harnesses, HOME for Codex. */
  homeDir?: string
  /** Wall-clock ceiling for the cell. */
  timeoutMs?: number
}

/**
 * Arguments after `claude` for a cell. The arm changes none of them: what the two
 * arms offer differs in the sandbox's own files alone, where each tool's init
 * wrote its skills. The workflow sentence is added to Claude Code's own system
 * prompt, never in place of it.
 */
export function claudeCellArgs(
  config: Pick<AgentRunConfig, 'model' | 'prompt' | 'maxTurns' | 'budgetUsd'>,
): string[] {
  return claudeArgs({
    model: config.model,
    effort: MODEL_EFFORT[config.model],
    maxTurns: config.maxTurns,
    budgetUsd: config.budgetUsd ?? DEFAULT_BUDGET_USD,
    appendSystemPrompt: workflowSystemPrompt('claude'),
    prompt: config.prompt,
  })
}

/** Why the harness ended a Claude cell itself. */
export type StopReason = 'timeout' | InfraFailure

export interface ClaudeStreamState {
  telemetry: AgentTelemetry
  /** The CLI got as far as its init event. */
  started: boolean
  /** A result is in and no later turn has begun: ending the CLI now loses nothing. */
  settled: boolean
  /** Why the init event ruled the cell out. */
  refusal?: string
  /** The account's window is used up, by the last rate-limit event. */
  limitRejected: boolean
  /** Kind of the latest API error no later answer has superseded. */
  pendingFailure?: InfraFailure
}

export function newClaudeStreamState(): ClaudeStreamState {
  return {
    telemetry: { harness: 'claude', isError: true },
    started: false,
    settled: false,
    limitRejected: false,
  }
}

/** The infra kinds among the CLI's API error kinds; one absent here is the cell's own outcome. */
const API_ERROR_FAILURE: Readonly<Record<string, InfraFailure | undefined>> = {
  authentication_failed: 'auth',
  oauth_org_not_allowed: 'auth',
  account_on_hold: 'auth',
  verification_required: 'auth',
  cloud_credential_error: 'auth',
  billing_error: 'usage_limit',
  rate_limit: 'rate_limit',
  overloaded: 'overloaded',
  server_error: 'overloaded',
  model_not_found: 'config',
}

/**
 * Fold in a result. A cell can have several: work the agent left in the
 * background starts another turn when it ends. Turns and duration cover one turn
 * and are added up; cost and model usage are running totals. The token counts are
 * summed from the model usage, since the result's own `usage` leaves out what
 * sub-agents used.
 */
function applyResult(state: ClaudeStreamState, message: ClaudeResult): void {
  const { telemetry } = state
  state.settled = true
  telemetry.resultSubtype = message.subtype
  telemetry.isError = message.is_error
  telemetry.durationMs = (telemetry.durationMs ?? 0) + message.duration_ms
  telemetry.durationApiMs = message.duration_api_ms
  telemetry.numTurns = (telemetry.numTurns ?? 0) + message.num_turns
  telemetry.totalCostUsd = message.total_cost_usd
  telemetry.costSource = 'agent-cli'
  telemetry.stopReason = message.stop_reason
  telemetry.terminalReason = message.terminal_reason
  const usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
  }
  telemetry.modelUsage = {}
  for (const [id, model] of Object.entries(message.modelUsage)) {
    const tokens = {
      inputTokens: model.inputTokens,
      outputTokens: model.outputTokens,
      cacheReadInputTokens: model.cacheReadInputTokens,
      cacheCreationInputTokens: model.cacheCreationInputTokens,
    }
    telemetry.modelUsage[id] = {
      ...tokens,
      costUSD: model.costUSD,
      ...(model.costBasis === undefined ? {} : { costBasis: model.costBasis }),
    }
    usage.inputTokens += tokens.inputTokens
    usage.outputTokens += tokens.outputTokens
    usage.cacheReadInputTokens += tokens.cacheReadInputTokens
    usage.cacheCreationInputTokens += tokens.cacheCreationInputTokens
  }
  telemetry.usage = usage
  if (message.subtype === 'success') delete telemetry.errors
  else telemetry.errors = message.errors ?? []
}

function missingSkills(
  offered: readonly string[],
  installed: readonly string[],
): string | undefined {
  const missing = installed.filter((name) => !offered.includes(name)).length
  return missing === 0 ? undefined : `${missing} of the skills the arm installed were not offered`
}

export interface CellDirs {
  /** The account home the CLI runs on. */
  configDir: string
  /** The sandbox project, the agent's cwd. */
  projectDir: string
}

/**
 * Fold one event into the state, returning a reason to stop the cell now.
 *
 * API errors are only noted here, since the CLI retries most of them and a retry
 * that succeeds is no failure; `finishClaude` reads what is left at the end. The
 * exceptions stop the cell at once: an init event that shows the operator's own
 * configuration or lacks a skill the arm installed, a wait for the account's limit
 * to reset (which the CLI would sit out for hours), and a refusal answered by
 * another model, after which the cell no longer measures the one it names.
 */
export function applyClaudeMessage(
  state: ClaudeStreamState,
  message: ClaudeMessage,
  skills: readonly string[],
  dirs: CellDirs,
): StopReason | undefined {
  if (message.type === 'result') {
    applyResult(state, message)
    return undefined
  }
  if (message.type === 'rate_limit_event') {
    const info = message.rate_limit_info
    const onOverage = info.isUsingOverage === true || info.overageInUse === true
    state.limitRejected = info.status === 'rejected' && !onOverage
    return undefined
  }
  if (message.type === 'assistant') {
    state.settled = false
    // A sub-agent's errors come back to the agent, which goes on or says why it failed.
    if (message.parent_tool_use_id == null) {
      state.pendingFailure =
        message.error === undefined ? undefined : API_ERROR_FAILURE[message.error]
    }
    return undefined
  }
  if (message.type !== 'system') return undefined
  if (message.subtype === 'init') {
    state.started = true
    state.settled = false
    state.telemetry.claudeCodeVersion = message.claude_code_version
    state.telemetry.resolvedModel = message.model
    state.refusal = isolationRefusal(message, dirs) ?? missingSkills(message.skills, skills)
    return state.refusal === undefined ? undefined : 'config'
  }
  if (message.subtype === 'model_refusal_fallback') return 'rerouted'
  if (message.subtype === 'api_retry') {
    if (message.usage_limit !== undefined) return 'usage_limit'
    state.pendingFailure = API_ERROR_FAILURE[message.error]
  }
  return undefined
}

/** Results that stand whatever errors came before them. */
const OWN_LIMITS: ReadonlySet<string | undefined> = new Set([
  'error_max_turns',
  'error_max_budget_usd',
])

/**
 * Settle a cell once the CLI has ended. `stopped` is why the harness ended it, if
 * it did. Stopping a cell makes the CLI report what it spent, so a cell that
 * reached the wall-clock ceiling usually has a cost.
 *
 * `terminal_reason: 'blocking_limit'` is not a usage limit: it is a context
 * window too full to go on, which is the cell's own outcome.
 */
export function finishClaude(
  state: ClaudeStreamState,
  stopped: StopReason | undefined,
  exit: ClaudeExit,
  elapsedMs: number,
): AgentTelemetry {
  const { telemetry } = state
  if (stopped === 'timeout') {
    telemetry.isError = true
    telemetry.resultSubtype = 'error_timeout'
    telemetry.durationMs = Math.round(elapsedMs)
    return telemetry
  }
  telemetry.durationMs ??= Math.round(elapsedMs)
  if (stopped !== undefined) {
    telemetry.isError = true
    telemetry.infraFailure = stopped
    if (stopped === 'rerouted') telemetry.resultSubtype = 'error_rerouted'
    else telemetry.crashed = state.refusal ?? `stopped by the harness: ${stopped}`
    return telemetry
  }
  if (telemetry.resultSubtype === undefined) {
    telemetry.crashed =
      `claude exited ${exit.exitCode} ` +
      (state.started ? 'with no result' : 'before starting a session (a rejected option?)') +
      ` (${exit.malformedLines} unreadable lines)`
    if (!state.started) telemetry.infraFailure = 'config'
  } else if (!telemetry.isError || OWN_LIMITS.has(telemetry.resultSubtype)) {
    return telemetry
  }
  const limited = state.limitRejected || telemetry.terminalReason === 'five_hour_line_reached'
  const failure = limited ? 'usage_limit' : state.pendingFailure
  if (failure !== undefined) telemetry.infraFailure = failure
  return telemetry
}

function refuse(reason: string): AgentTelemetry {
  return { harness: 'claude', isError: true, crashed: reason, infraFailure: 'config' }
}

async function runClaudeAgent(config: AgentRunConfig): Promise<AgentTelemetry> {
  const skills = installedSkills(config.sandboxDir, 'claude')
  if (skills.length === 0) return refuse(`the sandbox has no skills under ${SKILLS_DIR.claude}`)
  const binary = findClaude(process.env)
  if (binary === null) return refuse('no claude on PATH')

  const env = buildClaudeEnv(process.env, { binDir: config.binDir, homeDir: config.homeDir })
  const dirs = { configDir: claudeConfigDir(env), projectDir: config.sandboxDir }
  const state = newClaudeStreamState()
  const startedAt = performance.now()
  let stopped: StopReason | undefined
  // The ceiling came while the CLI only waited for background work: the result stands.
  let closed = false
  const exit = await runClaudeCli({
    binary,
    args: claudeCellArgs(config),
    cwd: config.sandboxDir,
    env,
    timeoutMs: config.timeoutMs ?? DEFAULT_CELL_TIMEOUT_MS,
    onMessage: (message, stop) => {
      if (closed) return
      const reason = applyClaudeMessage(state, message, skills, dirs)
      if (reason === undefined) return
      stopped ??= reason
      stop()
    },
    onTimeout: () => {
      if (state.settled) closed = true
      else stopped ??= 'timeout'
    },
  })
  return finishClaude(state, stopped, exit, performance.now() - startedAt)
}

/**
 * Drive one cell to completion on its model's harness and return only structural
 * telemetry — never the assistant's text or tool payloads. A cell that could not
 * start (missing/invalid auth, spawn failure) comes back as `crashed` so the
 * caller can skip it instead of failing the whole run; `infraFailure` says when
 * the cause is the account, service or setup rather than the model.
 */
export function runAgent(config: AgentRunConfig): Promise<AgentTelemetry> {
  return MODEL_HARNESS[config.model] === 'codex' ? runCodexAgent(config) : runClaudeAgent(config)
}
