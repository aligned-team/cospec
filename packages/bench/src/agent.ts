// The agent driver: `runAgent` picks the harness a cell's model runs on. The
// Claude Code driver (via the Claude Agent SDK's query()) lives here, the Codex
// CLI one in `codex.ts`; what both share is in `driver.ts`.
//
// Each Claude cell spawns one real headless agent against its sandbox with
// hermetic options (the sandbox's own settings only, no MCP, no session
// persistence) and a fixed tool set. Telemetry is read from the SDK's own
// messages — the init system message (claude_code_version, resolved model) and
// the terminal result message (cost, durations, turns, token usage, terminal
// reason). Field names are taken verbatim from @anthropic-ai/claude-agent-sdk's
// sdk.d.ts (SDKSystemMessage, SDKResultMessage, ModelUsage), not guessed.

import { query } from '@anthropic-ai/claude-agent-sdk'
import type { Options, SDKMessage, SDKResultMessage } from '@anthropic-ai/claude-agent-sdk'

import { runCodexAgent } from './codex.ts'
import {
  type AgentEnv,
  baseAgentEnv,
  DEFAULT_CELL_TIMEOUT_MS,
  installedSkills,
  killProcessesIn,
  SKILLS_DIR,
  workflowSystemPrompt,
} from './driver.ts'
import type { AgentHarness, Arm, BenchModel } from './matrix.ts'
import { MODEL_EFFORT, MODEL_HARNESS } from './matrix.ts'

// Tools the agent may use in-sandbox. Intentionally the code-editing minimum —
// no WebFetch/WebSearch/Task — so cells are comparable and offline-hermetic.
const ALLOWED_TOOLS = ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep']

// Hard per-cell spend ceiling; the SDK aborts with subtype 'error_max_budget_usd'.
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
  /** Set when the SDK threw before producing a result message (e.g. auth failure). */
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
 * Environment for the spawned SDK query — the harness's account-routing
 * mechanism. The Agent SDK forwards `Options.env` verbatim to the child Claude
 * Code process's environment (`env?: { [k: string]: string | undefined }` in the
 * installed `sdk.d.ts`). It is the invoking environment, so `CLAUDE_CONFIG_DIR`
 * (this repo's multi-account switch) routes that cell's agent auth to the chosen
 * account exactly like an interactive session would, minus what `baseAgentEnv`
 * drops: the judge's keys, Codex's, and the identity of a Claude Code session the
 * harness itself was started from. The arm's `binDir` comes first on PATH and
 * ZDOTDIR points at the cell's empty directory, because Claude Code snapshots the
 * operator's zsh startup files into every Bash call. HOME stays: the login may
 * need the keychain. `CLAUDE_CODE_EFFORT_LEVEL` is set last so it always wins.
 */
export function buildAgentEnv(
  effort: string,
  dirs: { binDir?: string; homeDir?: string } = {},
): AgentEnv {
  return { ...baseAgentEnv(process.env, dirs), CLAUDE_CODE_EFFORT_LEVEL: effort }
}

/**
 * Build the hermetic query options for a cell.
 *
 * `skills` is the fairness pivot of the whole benchmark. Each tool ships its
 * entire agent-facing guidance AS skills under `.claude/skills/<tool>-*`; neither
 * writes a root CLAUDE.md/AGENTS.md. Claude Code discovers project skills only
 * through the 'project' setting source: with `settingSources: []`, even
 * `skills: 'all'` offers the agent none of them (observed on SDK 0.3.357 in the
 * init message, and re-checked there for every cell). 'user' stays out, which
 * keeps the operator's own skills, plugins, hooks and CLAUDE.md away. The list is
 * explicit because 'all' would also offer the slash commands and what Claude Code
 * bundles; it names exactly the skills the arm's tool installed. The one other
 * thing 'project' loads is the sandbox's `.claude/settings.json`, where cospec's
 * init allows `Bash(cospec *)`: no effect under bypassPermissions.
 *
 * `tools` is what limits the tool set; `allowedTools` only pre-approves.
 *
 * `systemPrompt` uses the `preset: 'claude_code'` + `append` form, which keeps
 * Claude Code's own default system prompt and adds the workflow sentence after
 * it. The append is identical for both arms.
 */
export function buildOptions(
  config: AgentRunConfig,
  skills: string[],
  abortController: AbortController,
): Options {
  const effort = MODEL_EFFORT[config.model]
  return {
    abortController,
    cwd: config.sandboxDir,
    model: config.model,
    tools: [...ALLOWED_TOOLS, 'Skill'],
    allowedTools: ALLOWED_TOOLS,
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
    mcpServers: {},
    strictMcpConfig: true,
    settingSources: ['project'],
    settings: { disableBundledSkills: true, autoMemoryEnabled: false },
    skills,
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      append: workflowSystemPrompt('claude'),
    },
    persistSession: false,
    maxTurns: config.maxTurns,
    maxBudgetUsd: config.budgetUsd ?? DEFAULT_BUDGET_USD,
    executable: 'bun',
    env: buildAgentEnv(effort, { binDir: config.binDir, homeDir: config.homeDir }),
    // stderr from the child subprocess is discarded — it can echo prompt text
    // and must never reach a report or the console.
    stderr: () => {},
  }
}

function toTokenUsage(usage: {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}): TokenUsage {
  return {
    inputTokens: usage.input_tokens ?? 0,
    outputTokens: usage.output_tokens ?? 0,
    cacheReadInputTokens: usage.cache_read_input_tokens ?? 0,
    cacheCreationInputTokens: usage.cache_creation_input_tokens ?? 0,
  }
}

/** Why the harness ended a Claude cell itself. */
export type StopReason = 'timeout' | InfraFailure

export interface ClaudeStreamState {
  telemetry: AgentTelemetry
  /** The account's window is used up, by the last rate-limit event. */
  limitRejected: boolean
  /** Kind of the latest API error no later answer has superseded. */
  pendingFailure?: InfraFailure
}

export function newClaudeStreamState(): ClaudeStreamState {
  return { telemetry: { harness: 'claude', isError: true }, limitRejected: false }
}

type AssistantError = NonNullable<Extract<SDKMessage, { type: 'assistant' }>['error']>

/** The infra kinds among the SDK's API error kinds; one absent here is the cell's own outcome. */
const API_ERROR_FAILURE: Partial<Record<AssistantError, InfraFailure>> = {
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

function applyResult(state: ClaudeStreamState, message: SDKResultMessage): void {
  const { telemetry } = state
  telemetry.resultSubtype = message.subtype
  telemetry.isError = message.is_error
  telemetry.durationMs = message.duration_ms
  telemetry.durationApiMs = message.duration_api_ms
  telemetry.numTurns = message.num_turns
  telemetry.totalCostUsd = message.total_cost_usd
  telemetry.costSource = 'agent-cli'
  telemetry.stopReason = message.stop_reason
  telemetry.terminalReason = message.terminal_reason
  telemetry.usage = toTokenUsage(message.usage)
  telemetry.modelUsage = Object.fromEntries(
    Object.entries(message.modelUsage).map(([id, m]) => [
      id,
      {
        inputTokens: m.inputTokens,
        outputTokens: m.outputTokens,
        cacheReadInputTokens: m.cacheReadInputTokens,
        cacheCreationInputTokens: m.cacheCreationInputTokens,
        costUSD: m.costUSD,
        ...(m.costBasis === undefined ? {} : { costBasis: m.costBasis }),
      },
    ]),
  )
  if (message.subtype !== 'success') telemetry.errors = message.errors
}

/**
 * Fold one SDK message into the state, returning a reason to stop the cell now.
 *
 * API errors are only noted here, since the CLI retries most of them and a retry
 * that succeeds is no failure; `finishClaude` reads what is left at the end. The
 * exceptions stop the cell at once: a wait for the account's limit to reset
 * (which the CLI would sit out for hours), and a refusal answered by another
 * model, after which the cell no longer measures the one it names.
 */
export function applyClaudeMessage(
  state: ClaudeStreamState,
  message: SDKMessage,
  skills: readonly string[],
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
    state.pendingFailure =
      message.error === undefined ? undefined : API_ERROR_FAILURE[message.error]
    return undefined
  }
  if (message.type !== 'system') return undefined
  if (message.subtype === 'init') {
    state.telemetry.claudeCodeVersion = message.claude_code_version
    state.telemetry.resolvedModel = message.model
    return skills.every((name) => message.skills.includes(name)) ? undefined : 'config'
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
 * Settle a cell once its stream has ended. `stopped` is why the harness ended it,
 * if it did; `thrown` the SDK's error, if any (an abort raises one too).
 *
 * `terminal_reason: 'blocking_limit'` is not a usage limit: it is a context
 * window too full to go on, which is the cell's own outcome.
 */
export function finishClaude(
  state: ClaudeStreamState,
  stopped: StopReason | undefined,
  thrown: unknown,
  elapsedMs: number,
): AgentTelemetry {
  const { telemetry } = state
  telemetry.durationMs ??= Math.round(elapsedMs)
  if (telemetry.resultSubtype === 'success' && !telemetry.isError && stopped === undefined) {
    return telemetry
  }
  if (stopped === 'timeout') {
    telemetry.isError = true
    telemetry.resultSubtype = 'error_timeout'
    return telemetry
  }
  if (stopped !== undefined) {
    telemetry.isError = true
    telemetry.infraFailure = stopped
    telemetry.resultSubtype ??= stopped === 'rerouted' ? 'error_rerouted' : undefined
    if (telemetry.resultSubtype === undefined)
      telemetry.crashed = `stopped by the harness: ${stopped}`
    return telemetry
  }
  if (thrown !== undefined) {
    telemetry.crashed = thrown instanceof Error ? thrown.message : String(thrown)
  }
  if (OWN_LIMITS.has(telemetry.resultSubtype)) return telemetry
  const limited = state.limitRejected || telemetry.terminalReason === 'five_hour_line_reached'
  const failure = limited ? 'usage_limit' : state.pendingFailure
  if (failure !== undefined) telemetry.infraFailure = failure
  return telemetry
}

async function runClaudeAgent(config: AgentRunConfig): Promise<AgentTelemetry> {
  const skills = installedSkills(config.sandboxDir, 'claude')
  if (skills.length === 0) {
    return {
      harness: 'claude',
      isError: true,
      crashed: `the sandbox has no skills under ${SKILLS_DIR.claude}`,
      infraFailure: 'config',
    }
  }
  const state = newClaudeStreamState()
  const startedAt = performance.now()
  const abort = new AbortController()
  let stopped: StopReason | undefined
  let thrown: unknown
  const stop = (reason: StopReason): void => {
    stopped ??= reason
    abort.abort()
  }
  const timer = setTimeout(() => stop('timeout'), config.timeoutMs ?? DEFAULT_CELL_TIMEOUT_MS)
  try {
    const options = buildOptions(config, skills, abort)
    for await (const message of query({ prompt: config.prompt, options })) {
      const reason = applyClaudeMessage(state, message, skills)
      if (reason !== undefined) stop(reason)
      // The result is in: a timer that fires during shutdown must not relabel it.
      if (message.type === 'result') clearTimeout(timer)
    }
  } catch (err) {
    thrown = err
  } finally {
    clearTimeout(timer)
  }
  const telemetry = finishClaude(state, stopped, thrown, performance.now() - startedAt)
  await killProcessesIn(config.sandboxDir)
  return telemetry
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
