// What the agent drivers share: the workflow sentence, the environment rules
// every cell's agent gets, the skills a sandbox installed, reading a CLI's
// output, and stopping a CLI with every process it leaves behind. Kept apart
// from `agent.ts` so the CLI modules can use it without an import cycle.

import { readdirSync, readlinkSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

import type { AgentHarness } from './matrix.ts'

/** Wall-clock ceiling for one cell when the caller gives none. */
export const DEFAULT_CELL_TIMEOUT_MS = 30 * 60 * 1000

/** Where each harness discovers a project's skills; both tools' init writes there. */
export const SKILLS_DIR: Record<AgentHarness, string> = {
  claude: '.claude/skills',
  codex: '.agents/skills',
}

/**
 * Added to the agent's system prompt, byte-identical across both arms. Neither
 * arm's task prompt (`Scenario.prompt`) mentions the spec-driven workflow at
 * all, and without this an agent has no reason not to solve the task directly,
 * which measures nothing about either tool (what the harness's first smoke run
 * showed: `changeProduced: false`). The wording names neither tool, so it cannot
 * bias which arm looks better; it only says a workflow exists and where to find
 * it. Between harnesses it differs in the skills path alone.
 */
export function workflowSystemPrompt(harness: AgentHarness): string {
  return (
    'This repository manages every change through a spec-driven workflow whose ' +
    `skills are installed under ${SKILLS_DIR[harness]}. Before implementing, scaffold or ` +
    'propose a change using that tooling, author its required artifacts, ' +
    'validate it, then implement and complete the change through the workflow.'
  )
}

/**
 * Names of the skills the arm's tool installed in a sandbox. A Codex cell is offered
 * no others; a Claude cell also gets the ones Claude Code bundles.
 */
export function installedSkills(sandboxDir: string, harness: AgentHarness): string[] {
  const root = join(sandboxDir, SKILLS_DIR[harness])
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted()
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
}

/** Keys no agent needs: the judge's, and the ones that would override Codex's login. */
const HARNESS_ONLY_KEYS = /^(?:DEEPSEEK_.*|OPENAI_API_KEY|CODEX_API_KEY|CODEX_ACCESS_TOKEN)$/

/**
 * What Claude Code tells the processes it starts about its own session. A bench
 * run launched from inside such a session must not hand that session's identity
 * (or its messaging token) to the agents it measures.
 */
const ENCLOSING_SESSION_KEYS: ReadonlySet<string> = new Set([
  'AI_AGENT',
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS',
  'CLAUDE_EFFORT',
  'CLAUDE_PID',
])

export type AgentEnv = Record<string, string | undefined>

/**
 * The environment both harnesses start from: the invoking one, so the account
 * switches (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) reach the agent, minus the keys
 * above, with the arm's tool first on PATH and the operator's zsh startup files
 * out of reach (they could put another copy of either tool ahead of it).
 */
export function baseAgentEnv(
  parent: AgentEnv,
  dirs: { binDir?: string; homeDir?: string },
): AgentEnv {
  const env: AgentEnv = {}
  for (const [key, value] of Object.entries(parent)) {
    if (!HARNESS_ONLY_KEYS.test(key) && !ENCLOSING_SESSION_KEYS.has(key)) env[key] = value
  }
  if (dirs.binDir !== undefined) {
    env['PATH'] = [dirs.binDir, parent['PATH']].filter((part) => part !== undefined).join(':')
  }
  if (dirs.homeDir !== undefined) env['ZDOTDIR'] = dirs.homeDir
  return env
}

export interface ProcessRow {
  pid: number
  ppid: number
  /** Start time as `ps` prints it; with the pid it identifies one process across listings. */
  started: string
}

export function parseProcessTable(text: string): ProcessRow[] {
  const rows: ProcessRow[] = []
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S.*?)\s*$/.exec(line)
    if (match === null) continue
    rows.push({ pid: Number(match[1]), ppid: Number(match[2]), started: match[3] ?? '' })
  }
  return rows
}

export async function processTable(): Promise<ProcessRow[]> {
  const ps = Bun.spawn(['ps', '-A', '-o', 'pid=,ppid=,lstart='], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
  })
  return parseProcessTable(await new Response(ps.stdout).text())
}

/** Every process below `root` in a listing, `root` itself excluded. */
export function descendantsOf(root: number, table: readonly ProcessRow[]): ProcessRow[] {
  const found: ProcessRow[] = []
  const queue = [root]
  while (queue.length > 0) {
    const parent = queue.shift()
    for (const row of table) {
      if (row.ppid === parent && row.pid !== root && !found.includes(row)) {
        found.push(row)
        queue.push(row.pid)
      }
    }
  }
  return found
}

/** SIGKILL that accepts a process which has already gone. */
export function killIfAlive(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err
  }
}

/** Pids and working directories in `lsof -Fpn` output. */
export function parseLsofCwds(text: string): { pid: number; cwd: string }[] {
  const out: { pid: number; cwd: string }[] = []
  let pid = 0
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n')) out.push({ pid, cwd: line.slice(1) })
  }
  return out
}

async function workingDirectories(): Promise<{ pid: number; cwd: string }[]> {
  if (process.platform === 'linux') {
    return readdirSync('/proc')
      .filter((name) => /^\d+$/.test(name))
      .flatMap((name) => {
        try {
          return [{ pid: Number(name), cwd: readlinkSync(`/proc/${name}/cwd`) }]
        } catch (err) {
          // Another user's process, or one that ended since the listing.
          const code = (err as NodeJS.ErrnoException).code
          if (code === 'EACCES' || code === 'EPERM' || code === 'ENOENT' || code === 'ESRCH') {
            return []
          }
          throw err
        }
      })
  }
  const lsof = Bun.spawn(
    ['lsof', '-a', '-u', String(process.getuid?.() ?? ''), '-d', 'cwd', '-Fpn'],
    {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'ignore',
    },
  )
  return parseLsofCwds(await new Response(lsof.stdout).text())
}

/**
 * Kill every process whose working directory is inside a sandbox. An agent can
 * start a server in the background and detach it, after which no parent link
 * leads to it; its working directory still does. The sandbox is private to one
 * cell, so nothing else of the operator's runs there.
 */
export async function killProcessesIn(sandboxDir: string): Promise<void> {
  const root = realpathSync(sandboxDir)
  for (const { pid, cwd } of await workingDirectories()) {
    if (pid !== process.pid && (cwd === root || cwd.startsWith(`${root}/`))) killIfAlive(pid)
  }
}

/** Feed a stream to `onLine` line by line, an unterminated last one included. */
export async function readLines(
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

/**
 * End a running CLI. SIGINT first: on it an agent CLI also stops the commands it
 * started, which run in process groups of their own that no signal to the CLI's
 * group reaches. Then SIGKILL for whatever of the tree outlives the grace period.
 */
export async function stopTree(child: Bun.Subprocess, graceMs: number): Promise<void> {
  const before = descendantsOf(child.pid, await processTable())
  child.kill('SIGINT')
  await Promise.race([child.exited, Bun.sleep(graceMs)])
  const table = await processTable()
  const seen = new Set(before.map((row) => `${row.pid} ${row.started}`))
  const survivors = table.filter((row) => seen.has(`${row.pid} ${row.started}`))
  for (const row of [...descendantsOf(child.pid, table), ...survivors]) killIfAlive(row.pid)
  child.kill('SIGKILL')
}

const live = new Set<Bun.Subprocess>()
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

/**
 * A harness stopped mid-run takes its agents along; Node's default would leave
 * them spending. The signal is then raised again for its usual effect.
 */
function stopLiveChildren(signal: NodeJS.Signals): void {
  for (const child of live) child.kill('SIGINT')
  for (const name of STOP_SIGNALS) process.off(name, stopLiveChildren)
  process.kill(process.pid, signal)
}

/** Stop `child` when the harness itself is stopped, until `untrackChild`. */
export function trackChild(child: Bun.Subprocess): void {
  if (live.size === 0) for (const name of STOP_SIGNALS) process.on(name, stopLiveChildren)
  live.add(child)
}

export function untrackChild(child: Bun.Subprocess): void {
  live.delete(child)
  if (live.size === 0) for (const name of STOP_SIGNALS) process.off(name, stopLiveChildren)
}
