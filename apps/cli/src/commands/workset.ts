// `cospec workset <sub>` — disciplined passthrough of `openspec workset
// create|list|remove` plus a terminal-handover exec for `workset open` (WI-4).
// Worksets are purely local/personal working views (added in openspec 1.5.0) — unlike
// `store`/`context`, the wrapped `openspec workset` subcommands take no
// `--store` flag at all (verified against the pinned binary: `--store` is an
// "unknown option" here), so this command never threads `root.storeArgs` the
// way `passthrough-command.ts` does for root-scoped commands. `cospec` adds no
// gate of its own — every non-zero wrapped exit is relayed, its remedies
// spelled through cospec. `workset open` relays nothing: the handed-over run
// gives its own exit code, and with no terminal spells its own lines.

import { statSync } from 'node:fs'

import type { CommandContext } from '../cli.ts'
import { commandRow, flagValue, parseSubcommandArgs } from '../core/command-table.ts'
import { EXIT } from '../core/exit.ts'
import {
  firstStatusCode,
  forwardCall,
  isParseRejection,
  prevalidateHandover,
  relayGroupRefusal,
  relayRespelled,
  subcommandOf,
} from '../core/forward-relay.ts'
import { isInteractive } from '../core/interactive.ts'
import { isTextFailure, openspecHandover, passthroughOpenspec } from '../core/openspec.ts'
import { respellLines } from '../core/remedies.ts'
import { assertInvocationDirectory } from '../core/root.ts'
import { stdinReadError } from '../core/stdin.ts'

const SUBCOMMANDS = ['create', 'list', 'ls', 'remove'] as const
type PassthroughSub = (typeof SUBCOMMANDS)[number]

function isPassthroughSub(sub: string): sub is PassthroughSub {
  return (SUBCOMMANDS as readonly string[]).includes(sub)
}

/**
 * The binary's next-step lines on a successful `workset create` and an empty
 * `workset list`: its only guidance there, with no document to respell
 * structurally, so each is spelled through cospec as a whole line (design D5).
 */
const NEXT_STEP_LINES = ['workset/open-any-time', 'workset/none-saved'] as const

/**
 * Run `create`/`list`/`ls`/`remove` through `passthroughOpenspec`, threading
 * only `--json`/`--no-color` (never `--store` — see module header). A failed
 * answer is relayed with its remedies spelled through cospec; a successful
 * one as the binary wrote it, but for its whole next-step lines. Mirrors `passthrough-command.ts`'s `runPassthrough`
 * but is reimplemented locally because that helper always threads
 * `root.storeArgs`, which `openspec workset` rejects outright.
 */
async function runWorksetPassthrough(
  ctx: CommandContext,
  sub: PassthroughSub,
  rest: string[],
): Promise<number> {
  const threaded = [
    ...(ctx.flags.json ? ['--json'] : []),
    ...(ctx.flags.noColor ? ['--no-color'] : []),
  ]
  const result = await forwardCall(() =>
    passthroughOpenspec({ command: ['workset', sub], threaded, args: rest }, { cwd: ctx.cwd }),
  )
  if (result.exitCode !== 0) return relayRespelled(result, ctx.flags.json)
  if (result.stdout.length > 0)
    process.stdout.write(
      ctx.flags.json ? result.stdout : respellLines(result.stdout, NEXT_STEP_LINES),
    )
  if (result.stderr.length > 0) process.stderr.write(result.stderr)
  return EXIT.success
}

/** What `workset open` reads from the terminal it may hand over. */
export interface WorksetTerminal {
  /** Whether the binary would prompt: its own `isInteractive()`, ported. */
  readonly interactive: boolean
}

/** The binary's `isInteractive()`, as the handed-over child would compute it (`core/interactive.ts`). */
export const isWorksetOpenInteractive = isInteractive

interface SavedWorkset {
  name: string
  tool?: string
  members: { name: string; path: string }[]
}

interface WorksetList {
  worksets: SavedWorkset[]
  status?: unknown
}

/** A list document's diagnostics (`status[]`), none when it carries no array. */
function statusOf(doc: Partial<WorksetList>): { severity?: unknown }[] {
  return Array.isArray(doc.status) ? (doc.status as { severity?: unknown }[]) : []
}

/**
 * The read-only pre-flight (design D8): the saved workset `name`, or
 * `undefined` when the binary would refuse to open it before launching
 * anything, read from `workset list --json` — the list itself refused (exit 1,
 * or an error in its `status[]`: an unreadable worksets file, say), the name
 * not saved, or none of its member folders on this machine. A refusal is
 * answered by the piped `workset open`, which relays the binary's own words
 * for it.
 */
async function openableWorkset(
  ctx: CommandContext,
  name: string,
): Promise<SavedWorkset | undefined> {
  const result = await passthroughOpenspec(
    { command: ['workset', 'list'], threaded: ['--json'] },
    {
      cwd: ctx.cwd,
      expect: {
        exitCodes: [0, 1],
        postCondition: (res) => {
          let doc: Partial<WorksetList> | null
          try {
            doc = JSON.parse(res.stdout) as Partial<WorksetList> | null
          } catch (err) {
            if (err instanceof SyntaxError) return 'did not emit parseable JSON'
            throw err
          }
          if (!Array.isArray(doc?.worksets)) return 'did not list a worksets[] array'
          return (
            res.exitCode === 0 ||
            statusOf(doc).length > 0 ||
            'exited 1 without a diagnostic in status[]'
          )
        },
      },
    },
  )
  // A list the binary answered in text has no document: the piped `workset open` relays its words.
  if (isTextFailure(result)) return undefined
  const list = JSON.parse(result.stdout) as WorksetList
  if (result.exitCode !== 0 || statusOf(list).some((d) => d.severity === 'error')) return undefined
  const workset = list.worksets.find((w) => w.name === name)
  return workset?.members.some((member) => isDirectory(member.path)) === true ? workset : undefined
}

/**
 * The binary's `pathIsDirectory` (`core/file-state.js`): a member folder is
 * one `stat` reads as a directory, and every way `stat` can fail on the path
 * means it is not one — gone, a file on the way, a symlink loop, no search
 * permission, a name too long, or a path `stat` refuses outright (a NUL
 * byte), each of which the binary answers as a missing member folder.
 */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch (err) {
    if (STAT_REFUSALS.has((err as NodeJS.ErrnoException).code ?? '')) return false
    throw err
  }
}

/** The `stat` failures a member path can raise; each is the binary's "no such folder". */
const STAT_REFUSALS: ReadonlySet<string> = new Set([
  'ENOENT',
  'ENOTDIR',
  'ELOOP',
  'EACCES',
  'EPERM',
  'ENAMETOOLONG',
  'ERR_INVALID_ARG_VALUE',
])

/**
 * `workset open` run piped, on a terminal only: for a workset the binary
 * refuses before launching anything, and for a tool picker whose stdin cannot
 * be read. No tool is started, so what comes back is the binary's refusal,
 * relayed with its remedies spelled through cospec.
 */
async function openPiped(ctx: CommandContext, rest: string[]): Promise<number> {
  const result = await forwardCall(() =>
    passthroughOpenspec(
      { command: ['workset', 'open'], args: rest },
      {
        cwd: ctx.cwd,
        expect: {
          exitCodes: [0, 1],
          postCondition: (res) =>
            (res.exitCode === 0 ? res.stdout.length > 0 : res.stderr.length > 0) ||
            `exited ${res.exitCode} without saying what it did`,
        },
      },
    ),
  )
  return relayRespelled(result, false)
}

/** The signals the binary ignores while a tool runs, and dies of before one does. */
const WAITED_SIGNALS = ['SIGINT', 'SIGTERM'] as const

/**
 * The handover exec: inherit stdio, `shell: false` (array argv, no shell
 * interpolation), and end as the child ends. cospec listens to the waited
 * signals, so it lives until the child has ended and keeps its code. A child dies of
 * one only when it is not waiting for a tool: cospec then dies of it too, since a
 * shell stops its script on Ctrl-C only when its command was killed by the signal,
 * not on 130.
 *
 * Only SIGTERM is passed on: a `kill` of cospec alone must end a run that waits
 * at the tool picker. SIGINT is not. A terminal's Ctrl-C reaches the whole
 * process group, the child included, and the binary ignores it only while the
 * tool runs, so a second one that lands after the tool ended would kill the
 * child and lose the tool's code.
 */
async function handOver(
  ctx: CommandContext,
  rest: string[],
  { spelled = false }: { spelled?: boolean } = {},
): Promise<number> {
  const handover = openspecHandover(['workset', 'open', ...rest], {}, { spelled })
  let child: Bun.Subprocess | undefined
  // On Windows `kill` ends a process: only listen there.
  const onSignal = (signal: NodeJS.Signals): void => {
    if (signal === 'SIGTERM' && process.platform !== 'win32') child?.kill(signal)
  }
  // Before the spawn: a SIGTERM that lands during it is passed on after it returns.
  for (const signal of WAITED_SIGNALS) process.on(signal, onSignal)
  let code: number
  try {
    child = Bun.spawn(handover.cmd, {
      cwd: ctx.cwd,
      stdin: 'inherit',
      stdout: 'inherit',
      stderr: 'inherit',
      env: handover.env,
    })
    code = await child.exited
  } finally {
    for (const signal of WAITED_SIGNALS) process.off(signal, onSignal)
  }
  // With no listener left the signal has its default action again. The code stands on Windows.
  const ending = WAITED_SIGNALS.find((signal) => signal === child.signalCode)
  if (ending !== undefined && process.platform !== 'win32') process.kill(process.pid, ending)
  return code
}

/**
 * `workset open` gives the chosen tool (editor window / agent session) cospec's
 * own streams — a handover exec, not a gated or JSON-checked call. Nothing the
 * child prints there can be relayed. With no terminal to prompt on it is handed
 * over at once, the OpenSpec run spelling its own lines. On a terminal it is
 * reached only once nothing the binary would refuse is left (design D8). The
 * checks run in commander's order: the argv's parse refusal (the table parser's,
 * text on stderr even under `--json`, `--store-path`'s redirect included);
 * `--json`, which the binary refuses (`refuseOpenJson`); no terminal to
 * prompt on; the read-only pre-flight, where a workset the binary would refuse
 * is answered piped; and a tool picker whose stdin cannot be read, piped too.
 */
export async function runWorksetOpen(
  ctx: CommandContext,
  rest: string[],
  terminal: WorksetTerminal = { interactive: isWorksetOpenInteractive() },
): Promise<number> {
  const row = commandRow('workset')
  const open = row?.subcommands?.find((s) => s.name === 'open')
  if (row === undefined || open === undefined) throw new Error("cospec workset: no 'open' row")
  const refusal = prevalidateHandover(row, 'open', rest)
  if (refusal !== undefined) {
    process.stderr.write(refusal.message)
    return EXIT.failure
  }
  if (ctx.flags.json) return refuseOpenJson(ctx, rest)
  if (!terminal.interactive) return handOver(ctx, rest, { spelled: true })
  const parsed = parseSubcommandArgs(row, open, rest)
  const name = parsed.ok ? parsed.parsed.positionals[0] : undefined
  if (!parsed.ok || name === undefined)
    throw new Error('cospec workset open: a parsed argv named no workset')
  const saved = await openableWorkset(ctx, name)
  if (saved === undefined) return openPiped(ctx, rest)
  // Only the tool picker reads stdin, and on one that cannot be read it waits forever. With a tool
  // given or saved the binary opens it unasked, so the tool keeps the terminal and its exit code.
  const picks = flagValue(parsed.parsed, '--tool') === undefined && saved.tool === undefined
  if (picks && stdinReadError() !== undefined) return openPiped(ctx, rest)
  return handOver(ctx, rest)
}

/**
 * `workset open` under `--json` (design D2): the binary refuses the mode
 * before it reads a workset, so the call runs piped, never handed over, and
 * its one refusal document is relayed — or, first, commander's refusal of the
 * argv (`missing required argument 'name'`), as the binary gives it.
 */
async function refuseOpenJson(ctx: CommandContext, rest: string[]): Promise<number> {
  const result = await forwardCall(() =>
    passthroughOpenspec(
      { command: ['workset', 'open'], threaded: ['--json'], args: rest },
      {
        cwd: ctx.cwd,
        expect: {
          exitCodes: [1],
          postCondition: (res) =>
            isParseRejection(res) ||
            firstStatusCode(res.stdout) === 'workset_open_json_unsupported' ||
            'did not refuse --json with workset_open_json_unsupported',
        },
      },
    ),
  )
  return relayRespelled(result, true)
}

export async function run(ctx: CommandContext): Promise<number> {
  // No wrapped call may spawn in a directory that is not there (design D10).
  assertInvocationDirectory(ctx.cwd)
  const { sub, rest, operand } = subcommandOf(ctx.args)
  if (sub === 'open' && !operand) return runWorksetOpen(ctx, rest)
  if (sub !== undefined && !operand && isPassthroughSub(sub))
    return runWorksetPassthrough(ctx, sub, rest)
  // No subcommand, an unknown one, an option, or a token after `--`: the
  // binary's own refusal (text, or its one document under `--json`).
  return relayGroupRefusal(ctx, 'workset', ctx.args)
}
