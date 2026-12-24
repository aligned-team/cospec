// The installed `claude` CLI, run headless: what a benchmark cell and the
// adversarial reviewer share.
//
// The CLI is found on PATH and signed in to the account CLAUDE_CONFIG_DIR names.
// It runs as it ships; only what the operator configured is kept out, and the
// init event is read back to prove it. Flags, event fields and signal behaviour
// were taken from Claude Code 2.1.354 itself.

import { readdirSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

import {
  type AgentEnv,
  baseAgentEnv,
  killProcessesIn,
  readLines,
  stopTree,
  trackChild,
  untrackChild,
} from './driver.ts'

/**
 * What keeps a run and the operator's other sessions apart. Claude Code lets a
 * session list and message every other one of its account home, a headless one
 * included, and with permissions bypassed a cell can write to a live session of
 * the operator's unasked. That was seen with 2.1.354 against a throwaway session,
 * as was each effect below.
 *
 * `SendMessage` is also how an agent goes on with a sub-agent it started, so it
 * stays, and only the recipients outside the cell are denied. Claude Code sorts a
 * recipient by the form of its address: `agent` (the id a spawned sub-agent has),
 * `main` (a sub-agent's own main conversation), `name`, and `session` (`uds:`,
 * `bridge:` and `did:` addresses). A sub-agent has no name, so a name can only be
 * another session's.
 *
 * `ListAgents` returns the cell's sub-agents and the operator's sessions in one
 * list that no parameter divides, so it goes whole. That costs a cell only the
 * list: starting a sub-agent already returns its id.
 *
 * `crossSessionInbound` is the other direction. Another session of the account
 * sees a cell in its own list and could write to it.
 */
export const SESSION_ISOLATION = {
  permissions: {
    deny: ['ListAgents', 'SendMessage(recipient_kind:name)', 'SendMessage(recipient_kind:session)'],
  },
  crossSessionInbound: 'refuse',
}

/**
 * Shipped tools, and single values of a tool's parameters, whose effect lands on
 * the operator's account, organization, devices or cloud. A person can see and
 * refuse such a call; a cell runs unattended with permissions bypassed. Whatever
 * works on the sandbox, the cell's own session, its local sub-agents or the open
 * web stays, and so does a tool whose effect is in doubt.
 *
 * The effects are taken from the tools' own descriptions in 2.1.354 and were
 * never tried. That a rule on a parameter holds under bypass, for a sub-agent's
 * calls too, was seen with harmless values: `isolation:worktree` for `Agent`,
 * and another skill and review level for `Skill`.
 */
export const ACCOUNT_ACTIONS: readonly string[] = [
  // Upload a plugin to the account, and submit one to the organization. Both say
  // they refuse when nobody can be asked, which no cell should put to the test.
  'SavePlugin',
  'PublishPlugin',
  // Uploads ONBOARDING.md for the organization and returns a share link.
  'ShareOnboardingGuide',
  // Notifies the operator's desktop, and their phone through Remote Control.
  'PushNotification',
  // Creates, changes and runs scheduled cloud agents.
  'RemoteTrigger',
  // The skill for that tool. Loading it is enough to create a cloud environment
  // on an account that has none.
  'Skill(skill:schedule)',
  // Starts the sub-agent in a cloud session. Local and worktree ones stay.
  'Agent(isolation:remote)',
  // `/code-review ultra`, a cloud review billed to the account; the level comes
  // first or after flags. The local levels stay.
  'Skill(args:ultra*)',
  'Skill(args:--* ultra*)',
]

const DENIED: readonly string[] = [...SESSION_ISOLATION.permissions.deny, ...ACCOUNT_ACTIONS]

/** The denied rules that name a whole tool, which Claude Code then does not offer. */
const WITHHELD_TOOLS = DENIED.filter((rule) => !rule.includes('('))

/**
 * What keeps the operator out of a run, each flag removing nothing that ships
 * but what `SESSION_ISOLATION` and `ACCOUNT_ACTIONS` name.
 *
 * `--setting-sources` without `user` drops the account home's settings, CLAUDE.md,
 * rules, hooks, skills, commands, agents, output style and plugins, those the
 * organization syncs included. The sandbox's own files load as `project` and
 * `local`. It also stops Claude Code's transcript clean-up, which would otherwise
 * apply the 30-day default to the operator's transcripts: pass no
 * `cleanupPeriodDays`, which would start it again.
 *
 * `--strict-mcp-config` drops the account's connectors, which no setting source
 * covers.
 *
 * Not `--bare` or `--safe-mode`: the first also drops memory, the second the
 * sandbox's skills. Not `--no-session-persistence` either: Claude Code continues
 * a finished sub-agent from its transcript, so without one a cell could not.
 * `removeAccountTraces` deletes the transcripts with the rest.
 */
export const ISOLATION_FLAGS: readonly string[] = [
  '--setting-sources',
  'project,local',
  '--strict-mcp-config',
  '--settings',
  JSON.stringify({ ...SESSION_ISOLATION, permissions: { deny: DENIED } }),
]

export interface ClaudeArgs {
  model: string
  effort: string
  maxTurns: number
  budgetUsd: number
  /** Added after Claude Code's own system prompt. */
  appendSystemPrompt?: string
  /** The only built-in tools to offer; the CLI's default set when absent. */
  tools?: readonly string[]
  /** Left out when the prompt goes in on stdin. */
  prompt?: string
}

/** Arguments after `claude`. */
export function claudeArgs(args: ClaudeArgs): string[] {
  return [
    '--print',
    '--output-format',
    'stream-json',
    // `--print` refuses stream-json without it.
    '--verbose',
    '--model',
    args.model,
    '--effort',
    args.effort,
    '--permission-mode',
    'bypassPermissions',
    '--max-turns',
    String(args.maxTurns),
    '--max-budget-usd',
    String(args.budgetUsd),
    ...ISOLATION_FLAGS,
    ...(args.appendSystemPrompt === undefined
      ? []
      : ['--append-system-prompt', args.appendSystemPrompt]),
    ...(args.tools === undefined ? [] : ['--tools', args.tools.join(',')]),
    ...(args.prompt === undefined ? [] : ['--', args.prompt]),
  ]
}

/** The account: where its home is, and a login given as a token in place of a stored one. */
const ACCOUNT_KEYS: ReadonlySet<string> = new Set(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN'])

/**
 * Claude Code reads its configuration from the environment as well as from
 * settings files: API keys that would replace the account's login, model and
 * effort overrides, and hundreds of switches.
 */
const CLAUDE_CONFIG_KEYS =
  /^(?:CLAUDE_|ANTHROPIC_|DISABLE_|ENABLE_|MCP_|BASH_(?:DEFAULT|MAX)_|MAX_(?:THINKING_TOKENS|MCP_OUTPUT_TOKENS|STRUCTURED_OUTPUT_RETRIES)$)/

/**
 * The CLI's environment: the invoking one without the operator's Claude Code
 * configuration. HOME stays, because the login may be in the keychain. ZDOTDIR is
 * the cell's empty directory, since Claude Code replays the zsh startup files in
 * every Bash call. The updater is off so that no cell changes the version the
 * next one runs.
 */
export function buildClaudeEnv(
  parent: AgentEnv,
  dirs: { binDir?: string; homeDir?: string } = {},
): AgentEnv {
  const env = baseAgentEnv(parent, dirs)
  for (const key of Object.keys(env)) {
    if (CLAUDE_CONFIG_KEYS.test(key) && !ACCOUNT_KEYS.has(key)) delete env[key]
  }
  env['DISABLE_AUTOUPDATER'] = '1'
  return env
}

export interface ClaudeInit {
  type: 'system'
  subtype: 'init'
  session_id: string
  claude_code_version: string
  model: string
  tools: string[]
  skills: string[]
  agents: string[]
  slash_commands: string[]
  mcp_servers: unknown[]
  plugins: { source: string }[]
}

export interface ClaudeModelUsage {
  inputTokens: number
  outputTokens: number
  cacheReadInputTokens: number
  cacheCreationInputTokens: number
  costUSD: number
  costBasis?: 'list' | 'managed' | 'unknown'
}

export interface ClaudeResult {
  type: 'result'
  subtype: string
  is_error: boolean
  /** `duration_ms` and `num_turns` cover the turn since the previous result, the rest the whole run. */
  duration_ms: number
  num_turns: number
  duration_api_ms: number
  total_cost_usd: number
  modelUsage: Record<string, ClaudeModelUsage>
  stop_reason?: string | null
  terminal_reason?: string
  errors?: string[]
  /** The final reply; read by the reviewer only. */
  result?: string
}

/** The events the harness reads, with the fields it reads; every other event is ignored. */
export type ClaudeMessage =
  | ClaudeInit
  | ClaudeResult
  | { type: 'assistant'; error?: string; parent_tool_use_id?: string | null }
  | {
      type: 'rate_limit_event'
      rate_limit_info: { status: string; isUsingOverage?: boolean; overageInUse?: boolean }
    }
  | { type: 'system'; subtype: 'api_retry'; error: string; usage_limit?: unknown }
  | { type: 'system'; subtype: 'model_refusal_fallback' }

/** One line of the stream, or undefined when it is not a JSON event. */
export function parseClaudeLine(line: string): ClaudeMessage | undefined {
  try {
    const value: unknown = JSON.parse(line)
    return typeof value === 'object' && value !== null ? (value as ClaudeMessage) : undefined
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
    return undefined
  }
}

/** The account home Claude Code uses in an environment. */
export function claudeConfigDir(env: AgentEnv): string {
  const named = env['CLAUDE_CONFIG_DIR']
  return named === undefined || named === '' ? join(homedir(), '.claude') : named
}

function namesIn(dir: string, recursive: boolean): string[] {
  try {
    return readdirSync(dir, { recursive, encoding: 'utf8' })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
}

/** Names of the skills, agents and commands a `.claude`-shaped directory defines. */
export function definedNames(claudeDir: string): Set<string> {
  const markdown = [
    ...namesIn(join(claudeDir, 'commands'), true).map((path) => path.replaceAll('/', ':')),
    ...namesIn(join(claudeDir, 'agents'), true).map((path) => basename(path)),
  ].filter((name) => name.endsWith('.md'))
  const skills = namesIn(join(claudeDir, 'skills'), false)
  return new Set([...skills, ...markdown.map((name) => name.slice(0, -'.md'.length))])
}

const INIT_LISTS = [
  'tools',
  'skills',
  'agents',
  'slash_commands',
  'mcp_servers',
  'plugins',
] as const

/**
 * Why a run's init event disproves its isolation, or undefined when it holds. The
 * reason gives kinds and counts, never the operator's names.
 *
 * What ships varies by version and account, so nothing is compared with a fixed
 * list: a plugin that ships says `@builtin`, a plugin's or synced skill has a
 * `plugin:` prefix, and the operator's own are found by name in the account home.
 * One named like something that ships is refused too, as the event cannot tell
 * them apart. The event says nothing of instructions, rules or hooks; those rest
 * on the flags alone. Of the deny rules it shows those that withhold a whole
 * tool, whose absence proves that the settings were read; a rule on a parameter
 * leaves no trace in it.
 */
export function isolationRefusal(
  init: ClaudeInit,
  dirs: { configDir: string; projectDir: string },
): string | undefined {
  const missing = INIT_LISTS.filter((key) => !Array.isArray(init[key]))
  if (missing.length > 0) return `the init event has no ${missing.join(', ')}`

  const offered = WITHHELD_TOOLS.filter((name) => init.tools.includes(name))
  if (offered.length > 0) {
    return `the operator's account or other sessions are in reach: ${offered.join(', ')} offered`
  }

  const own = definedNames(join(dirs.projectDir, '.claude'))
  const operators = definedNames(dirs.configDir)
  const foreign = (name: string): boolean => operators.has(name) && !own.has(name)
  const counts = {
    'MCP server': init.mcp_servers.length,
    'MCP tool': init.tools.filter((name) => name.startsWith('mcp__')).length,
    plugin: init.plugins.filter(({ source }) => !source.endsWith('@builtin')).length,
    skill: init.skills.filter((name) => foreign(name) || name.includes(':')).length,
    agent: init.agents.filter((name) => foreign(name) || name.includes(':')).length,
    command: init.slash_commands.filter((name) => foreign(name) && !init.skills.includes(name))
      .length,
  }
  const found = Object.entries(counts).filter(([, count]) => count > 0)
  if (found.length === 0) return undefined
  const list = found.map(([kind, count]) => `${count} ${kind}${count === 1 ? '' : 's'}`)
  return `the operator's own configuration reached the run: ${list.join(', ')}`
}

/** The `claude` this process would run, or null. */
export function findClaude(parent: AgentEnv): string | null {
  return Bun.which('claude', { PATH: parent['PATH'] ?? '' })
}

/** How long Claude Code gets after SIGINT to stop its commands and report the cost so far. */
const INTERRUPT_GRACE_MS = 10_000

export interface ClaudeRun {
  binary: string
  args: string[]
  cwd: string
  env: AgentEnv
  /** Closed at once when absent. */
  stdin?: string
  timeoutMs: number
  graceMs?: number
  /** Called for every event, in order. `stop` ends the run; events may still follow. */
  onMessage: (message: ClaudeMessage, stop: () => void) => void
  /** Called when the ceiling is reached, before the run is stopped. */
  onTimeout: () => void
}

export interface ClaudeExit {
  exitCode: number
  /** Lines that were not JSON events; the output format promises none. */
  malformedLines: number
}

/**
 * Run the CLI to its end and clear up after it: every process it left in `cwd`,
 * and what it wrote into the account home for `cwd` alone.
 */
export async function runClaudeCli(run: ClaudeRun): Promise<ClaudeExit> {
  const child = Bun.spawn([run.binary, ...run.args], {
    cwd: run.cwd,
    env: run.env,
    stdin: run.stdin === undefined ? 'ignore' : new Blob([run.stdin]),
    stdout: 'pipe',
    // Discarded: it can echo prompt text and must never reach a report.
    stderr: 'ignore',
  })
  trackChild(child)
  const sessions = new Set<string>()
  let malformedLines = 0
  let stopping: Promise<void> | undefined
  const stop = (): void => {
    stopping ??= stopTree(child, run.graceMs ?? INTERRUPT_GRACE_MS)
  }
  const timer = setTimeout(() => {
    run.onTimeout()
    stop()
  }, run.timeoutMs)
  try {
    const reading = readLines(child.stdout, (line) => {
      if (line.trim() === '') return
      const message = parseClaudeLine(line)
      if (message === undefined) {
        malformedLines += 1
        return
      }
      if (message.type === 'system' && message.subtype === 'init') sessions.add(message.session_id)
      run.onMessage(message, stop)
    })
    const exitCode = await child.exited
    clearTimeout(timer)
    await stopping
    // Only once nothing of the run is left can the pipe be relied on to close.
    await killProcessesIn(run.cwd)
    await reading
    return { exitCode, malformedLines }
  } finally {
    clearTimeout(timer)
    untrackChild(child)
    await removeAccountTraces(claudeConfigDir(run.env), run.cwd, sessions)
  }
}

const SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/**
 * Remove what a run left in the account home under names only it can have: the
 * project directory (its transcripts and memory) and the per-session directories. The project's
 * name is its path with every other character than a letter or digit turned into
 * `-`, which is unique because the path holds a `mkdtemp` name.
 */
export async function removeAccountTraces(
  configDir: string,
  cwd: string,
  sessions: Iterable<string>,
): Promise<void> {
  const project = realpathSync(cwd).replaceAll(/[^a-zA-Z0-9]/g, '-')
  const paths = [join(configDir, 'projects', project)]
  for (const id of sessions) {
    if (!SESSION_ID.test(id)) continue
    for (const kind of ['session-env', 'file-history', 'tasks']) {
      paths.push(join(configDir, kind, id))
    }
  }
  for (const path of paths) await rm(path, { recursive: true, force: true })
}
