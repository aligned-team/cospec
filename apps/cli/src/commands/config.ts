// `cospec config <sub>` — the machine-global OpenSpec configuration surface
// (`~/.config/openspec/config.json`). cospec adds no gate and no config file of
// its own: it never reads or writes that file directly, and never re-implements
// upstream's key validation, value coercion, or its prototype-pollution guard —
// every such error relays from the wrapped binary, its remedies spelled through cospec.
//
// This command does NOT use `core/passthrough-command.ts`, for three verified
// reasons (the `workset.ts` precedent):
//   1. `openspec config` has no `--store` — it has `--scope`, and it is
//      machine-global, so `resolveRoot`/`root.storeArgs` never apply.
//   2. `--json` exists on `config list` only — upstream rejects it outright on
//      `config path`/`get`/`set`/`unset`/`reset` (probed at
//      1.11.0: `openspec config path --json` -> `error: unknown option
//      '--json'`, exit 1). cospec still owes a `--json` caller exactly one JSON
//      document, so the other subcommands get a cospec-owned envelope built
//      from the text run.
//   3. `--no-color` is declared on the openspec *program*, not on the `config`
//      leaf. Commander does resolve it from the parent, so a trailing
//      `--no-color` is in fact ACCEPTED on 1.11.0's config leaves — it is
//      simply redundant, because `core/openspec.ts` already prefixes
//      `--no-color` before the subcommand on every wrapped spawn. This module
//      therefore never appends it: not to dodge an error, but so the built argv
//      carries nothing the wrapped call did not need.
//
// Two call classes:
//   A. piped + disciplined (`passthroughOpenspec`): path, list, get, set,
//      unset, `reset --all -y`, `profile <preset>`. Exit 1 is an ordinary
//      negative result here (unset key, invalid key, invalid config), not a
//      wrapped-call violation.
//   B. terminal handover (inherited stdio, exit code propagated verbatim,
//      the `workset open` pattern): `edit` (spawns
//      $EDITOR), `profile` with no preset (inquirer menus behind an isTTY
//      check), and `reset --all` without `-y` (inquirer confirm) with a
//      terminal on stdin — with none, it runs piped. A prompt whose stdin
//      cannot be read is cancelled and says why (`core/stdin.ts`). cospec's
//      piped spawn uses `stdin: 'ignore'`, so all three would hang or
//      mis-report. Class B propagates 130 (prompt cancellation) unchanged and
//      enforces no `RunExpectation` — the documented handover exception —
//      but first refuses what the binary would refuse (`runHandover`).
//      `profile` with no TTY on stdout runs piped instead. The interactive
//      `profile` picker starts in an empty private directory, never the
//      project (`inEmptyDirectory`).

import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

import type { CommandContext } from '../cli.ts'
import { commandRow } from '../core/command-table.ts'
import { EXIT } from '../core/exit.ts'
import { cacheRoot } from '../core/extraction-root.ts'
import {
  forwardCall,
  isOptionToken,
  isParseRejection,
  prevalidateHandover,
  relayCommandLevel,
  relayRespelled,
  relayStorePathRefusal,
  subcommandOf,
} from '../core/forward-relay.ts'
import { commandHelpText } from '../core/help-text.ts'
import {
  openspecHandover,
  type OpenspecResult,
  passthroughOpenspec,
  type RunExpectation,
  threadedArgv,
  type WrappedCall,
} from '../core/openspec.ts'
import { REMEDIES, respellLines, respellRemedies } from '../core/remedies.ts'
import { assertInvocationDirectory, findInstallations } from '../core/root.ts'
import {
  EXIT_CANCELLED,
  reportUnreadableStdin,
  stdinReadError,
  stdinStream,
} from '../core/stdin.ts'

/** The eight subcommands upstream's `config` command defines. */
export const CONFIG_SUBCOMMANDS = [
  'path',
  'list',
  'get',
  'set',
  'unset',
  'reset',
  'edit',
  'profile',
] as const

export type ConfigSub = (typeof CONFIG_SUBCOMMANDS)[number]

function isConfigSub(name: string): name is ConfigSub {
  return (CONFIG_SUBCOMMANDS as readonly string[]).includes(name)
}

/** A planned wrapped call: piped+disciplined (A) or terminal handover (B). */
export interface ConfigCall {
  kind: 'pass' | 'handover'
  sub: ConfigSub
  /** The wrapped call: `config [--scope <s>] <sub>`, threaded `--json`, `subArgs`. */
  wrapped: WrappedCall
  /** Full argv for the wrapped binary, `config` first (`threadedArgv` of `wrapped`). */
  argv: string[]
  /** The subcommand's own args, with `--scope` already removed. */
  subArgs: string[]
}

export interface ConfigPlanError {
  kind: 'error'
  message: string
}

/**
 * An option where the subcommand belongs (`config --bogus path`), or a
 * subcommand the binary does not define (`config bogus`, `config -- --json`):
 * the binary refuses it at the `config` level, so the call is relayed as-is.
 */
export interface ConfigCommandLevel {
  kind: 'command-level'
  /** `config` plus the lifted `--scope <s>`. */
  command: string[]
  args: string[]
}

/**
 * No subcommand and no `--json`: the binary prints its own `config` help on
 * stderr and exits 1, and that help names bare `openspec`, so cospec prints
 * its own (design D7).
 */
export interface ConfigHelp {
  kind: 'help'
}

export type ConfigPlan = ConfigCall | ConfigCommandLevel | ConfigHelp | ConfigPlanError

/** First non-flag token, i.e. the subcommand's first positional. */
function firstPositional(args: string[]): string | undefined {
  return args.find((a) => !a.startsWith('-'))
}

/**
 * Plan the wrapped call for `cospec config …` (pure, unit-testable).
 *
 * Rules: `--scope <v>` is a parent-command option, so it is lifted out of
 * wherever the caller typed it before any `--` and re-emitted in its canonical position,
 * between `config` and the subcommand. (Commander resolves it from the leaf
 * too on 1.11.0, so this is normalization, not a workaround — it keeps one
 * argv shape for every input.) Any value but `global` is upstream's error to
 * print, not cospec's to second-guess. `--json` is threaded only for `list`,
 * right after the subcommand and ahead of the user's argv. `--no-color` and
 * `root.storeArgs` are never threaded (module header).
 */
export function planConfigCall(args: string[], opts: { json: boolean }): ConfigPlan {
  let scope: string | undefined
  const rest: string[] = []
  for (let i = 0; i < args.length; i++) {
    const tok = args[i]!
    // Past a `--` every token is an operand, `--scope` included.
    if (tok === '--') {
      rest.push(...args.slice(i))
      break
    }
    if (tok === '--scope') {
      const value = args[++i]
      if (value === undefined)
        return {
          kind: 'error',
          message: "cospec config: option '--scope <scope>' argument missing",
        }
      scope = value
      continue
    }
    if (tok.startsWith('--scope=')) {
      scope = tok.slice('--scope='.length)
      continue
    }
    rest.push(tok)
  }

  const { sub, rest: subArgs, operand } = subcommandOf(rest)
  const scopeArgs = scope === undefined ? [] : ['--scope', scope]
  // Upstream's `config` level declares no `--json`, so under `--json` the
  // binary's own refusal of it is relayed.
  if (sub === undefined)
    return opts.json
      ? { kind: 'command-level', command: ['config', ...scopeArgs], args: ['--json'] }
      : { kind: 'help' }
  // An option where the subcommand belongs, or a name the binary does not
  // define (after a `--` too): commander refuses it at the `config` level.
  if ((!operand && isOptionToken(sub)) || !isConfigSub(sub))
    return { kind: 'command-level', command: ['config', ...scopeArgs], args: rest }

  const threaded = opts.json && sub === 'list' ? ['--json'] : []
  const wrapped: WrappedCall = { command: ['config', ...scopeArgs, sub], threaded, args: subArgs }
  const argv = threadedArgv(wrapped.command, threaded, subArgs)
  return { kind: isHandoverCall(sub, subArgs) ? 'handover' : 'pass', sub, wrapped, argv, subArgs }
}

/**
 * True when the subcommand takes the terminal over upstream: `edit` execs
 * $EDITOR with inherited stdio; `profile` with no preset runs inquirer menus;
 * `reset --all` without `-y`/`--yes` runs an inquirer confirm. (`reset` with no
 * `--all` is an upstream usage error and stays piped.)
 */
export function isHandoverCall(sub: ConfigSub, subArgs: string[]): boolean {
  if (sub === 'edit') return true
  if (sub === 'profile') return firstPositional(subArgs) === undefined
  if (sub === 'reset')
    return subArgs.includes('--all') && !subArgs.includes('-y') && !subArgs.includes('--yes')
  return false
}

/** cospec-owned `--json` envelope for the subcommands upstream has no `--json` for. */
function jsonEnvelope(body: Record<string, unknown>): string {
  return `${JSON.stringify(body)}\n`
}

/**
 * The two precedence notes (stderr, so a `--json` stdout stays exactly one
 * document). Printed only after a successful mutation.
 */
export function precedenceNotes(sub: ConfigSub, subArgs: string[]): string[] {
  const notes: string[] = []
  const key = sub === 'set' ? firstPositional(subArgs) : undefined
  if (key === 'telemetry.enabled')
    notes.push(
      'note: cospec forces OPENSPEC_TELEMETRY=0 on every wrapped call — this setting affects ' +
        "bare 'openspec' runs only.",
    )
  if (sub === 'profile' || key === 'profile' || key === 'workflows' || key === 'delivery')
    notes.push(
      "note: cospec's harness files are generated from cospec canon — run 'cospec update', not " +
        "'openspec update'.",
    )
  return notes
}

/** The picker's note inside a project, in place of the `profile` note above. */
const PROFILE_IN_PROJECT_NOTE =
  "note: cospec's harness files are generated from cospec canon and the profile is " +
  "machine-global. Run 'cospec update' to apply it to this project, not 'openspec update'."

/**
 * Whether `cospec update` run in `cwd` has a project to act on: a root at or
 * above it, or an `openspec/` in it. Neither test throws on a path it may not
 * read, so a picker that saved never ends in an error here.
 */
export function insideProject(cwd: string): boolean {
  return findInstallations(cwd).length > 0 || existsSync(join(cwd, 'openspec'))
}

/**
 * The declared expectation for every Class A call. `exitCodes` is stated
 * explicitly rather than inherited from `passthroughOpenspec`'s default so the
 * discipline is visible at the call site: upstream exits 1 for an ordinary
 * negative result (unset key, unknown key, invalid stored config), which is a
 * result to relay, not a wrapped-call violation — anything else is.
 *
 * The deny-list guards the two first-run notices openspec can print to STDOUT
 * ahead of real output. `WRAPPED_ENV` suppresses both (`OPENSPEC_TELEMETRY=0`,
 * `OPENSPEC_NO_COMPLETIONS=1`); this makes a regression in that suppression a
 * loud failure instead of a corrupted `config path` or `config get` value.
 */
const CONFIG_EXPECT: RunExpectation = {
  exitCodes: [0, 1],
  denyStdout: [/collects anonymous usage/i, /completion install/i],
}

/** `config profile <preset>`'s one next step: the binary's line, spelled whole. */
const PROFILE_NEXT_STEP = ['config/profile-applied'] as const

/**
 * Class A: piped, disciplined. `exitCodes` is the passthrough default `[0, 1]`;
 * a `--json` caller gets exactly one document either way — upstream's own for
 * `list` (one-doc-enforced by `passthroughOpenspec`), a cospec-owned
 * `version: 1` envelope for the rest, whose `value`/`message` is the raw text
 * upstream printed (upstream renders objects as compact JSON and scalars via
 * `String`, so cospec cannot recover the type without duplicating its merge
 * logic — read `config list --json` for typed values).
 */
async function runPiped(ctx: CommandContext, call: ConfigCall): Promise<number> {
  const result = await forwardCall(() =>
    passthroughOpenspec(call.wrapped, { cwd: ctx.cwd, expect: CONFIG_EXPECT }),
  )
  // Ahead of the cospec-owned envelopes: the binary's `--store-path` refusal
  // is answered with cospec's redirect, and commander's parse rejection
  // relayed as the binary printed it (text, before any output, as commander
  // refuses), never rendered as a `path`, `value` or `message`.
  const refused = relayStorePathRefusal(result, ctx.flags.json)
  if (refused !== undefined) return refused
  if (isParseRejection(result)) {
    process.stderr.write(result.stderr)
    return EXIT.failure
  }
  const ok = result.exitCode === 0
  // A failed answer's remedies are spelled through cospec; a successful one is
  // the binary's (a value the user stored, a path), but for `profile
  // <preset>`'s whole next-step line (design D5).
  const stdout = ok
    ? call.sub === 'profile'
      ? respellLines(result.stdout, PROFILE_NEXT_STEP)
      : result.stdout
    : respellRemedies(result.stdout)
  const stderr = ok ? result.stderr : respellRemedies(result.stderr)
  const out = stdout.trim()

  if (!ctx.flags.json) {
    if (stdout.length > 0) process.stdout.write(stdout)
    if (stderr.length > 0) process.stderr.write(stderr)
  } else if (call.sub === 'list') {
    process.stdout.write(stdout)
    if (stderr.length > 0) process.stderr.write(stderr)
  } else if (call.sub === 'path') {
    process.stdout.write(
      jsonEnvelope(
        ok
          ? { version: 1, command: 'config path', path: out }
          : { version: 1, command: 'config path', ok: false, message: stderr.trim() },
      ),
    )
    if (ok && stderr.length > 0) process.stderr.write(stderr)
  } else if (call.sub === 'get') {
    const key = firstPositional(call.subArgs) ?? null
    const refused = !ok && isRefusal(stderr)
    process.stdout.write(
      jsonEnvelope(
        refused
          ? { version: 1, command: 'config get', key, ok: false, message: stderr.trim() }
          : { version: 1, command: 'config get', key, value: ok ? out : null, found: ok },
      ),
    )
    if (!refused && stderr.length > 0) process.stderr.write(stderr)
  } else {
    const message = out.length > 0 ? out : stderr.trim()
    process.stdout.write(
      jsonEnvelope({
        version: 1,
        command: `config ${call.sub}`,
        ok,
        message: message.length > 0 ? message : null,
      }),
    )
  }

  if (ok)
    for (const note of precedenceNotes(call.sub, call.subArgs)) process.stderr.write(`${note}\n`)
  return ok ? EXIT.success : EXIT.failure
}

/**
 * Whether a failed `config get` was refused rather than finding no value: the
 * binary refuses with an `Error:` line (its `--scope` check, before the
 * action), and answers an unset key with exit 1 and at most the warnings its
 * config read prints (`Warning: Invalid JSON in …, using defaults`).
 */
function isRefusal(stderr: string): boolean {
  return stderr.split('\n').some((line) => line.startsWith('Error: '))
}

/** What a `config` handover leaf reads from the terminal it may hand over. */
export interface ConfigTerminal {
  /** `config profile`'s own interactivity test: its stdout is a TTY. */
  readonly stdoutIsTTY: boolean
  /** Whether `config reset --all`'s confirm reads a terminal (default: cospec's stdin is a TTY). */
  readonly stdinIsTTY?: boolean
  /** The input a piped `config reset --all` forwards to its confirm (default: cospec's stdin). */
  readonly input?: () => ReadableStream<Uint8Array>
}

/** The binary's text for an allowlist entry, as it prints it (no holes). */
function upstreamSentence(id: string): string {
  const remedy = REMEDIES.find((r) => r.id === id)
  if (remedy === undefined) throw new Error(`cospec config: no allowlist entry '${id}'`)
  return remedy.upstream
}

/**
 * Whether a piped `config profile` answered with the binary's
 * interactive-mode-required refusal (stdout is a pipe) — the one answer that
 * means it would prompt on a terminal. Anything else it refuses first (an
 * unreadable global config, `--scope project`) is its refusal to relay.
 */
function wouldPrompt(result: OpenspecResult): boolean {
  return (
    result.stdout.length === 0 &&
    result.stderr.split('\n').includes(upstreamSentence('config/profile-interactive-required'))
  )
}

/**
 * `config profile` with no preset run piped, read-only: with no preset the
 * binary refuses what it cannot configure (an unreadable config, a scope it
 * has not implemented) and, its stdout not a TTY, then refuses to prompt — it
 * writes nothing either way, and says why on stderr.
 */
function profilePiped(ctx: CommandContext, call: ConfigCall): Promise<OpenspecResult> {
  return passthroughOpenspec(call.wrapped, {
    cwd: ctx.cwd,
    expect: {
      exitCodes: [1],
      denyStdout: CONFIG_EXPECT.denyStdout,
      postCondition: (res) => res.stderr.length > 0 || 'refused with nothing on stderr',
    },
  })
}

/**
 * SGR (colour and weight) escapes. The binary's prompts style through
 * `node:util` `styleText`, which under Node checks the stream and emits none on
 * a pipe; Bun's emits them regardless of `NO_COLOR` and `--no-color`. The
 * piped call's stdout is always a pipe, so the binary under Node never prints
 * one there; its cursor controls, which it does print, are kept.
 */
const SGR = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;]*m`, 'g')

/** The lines the binary answers its reset confirm with: reset, or not. */
const RESET_ANSWERS = new Set(['Configuration reset to defaults', 'Reset cancelled.'])

/** CSI escapes: the cursor moves and shows the confirm prints ahead of its answer line. */
const CSI = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;?]*[A-Za-z]`, 'g')

/** A run's last stdout line with its cursor escapes removed (`\e[G\e[?25h` precedes the answer). */
function answerLine(stdout: string): string {
  return (stdout.trimEnd().split('\n').at(-1) ?? '').replace(CSI, '')
}

/**
 * `config reset --all` with no terminal on stdin, run piped, prompts answered,
 * with cospec's stdin forwarded unmodified to the binary's confirm (design
 * D14). The confirm takes an answer that arrives after its prompt is drawn, as
 * under Node, and one already waiting on the pipe (`echo y | …` resets), where
 * Node's answer depends on timing. A closed input cancels as it does under Node
 * (`core/handover-preload.ts`): 130, `Reset cancelled.`, nothing reset. Every
 * answer is relayed with its exit code. The binary always ends its stdout with
 * one of its answer lines, after however many redraws of its prompt the input
 * caused, or prints a failure on stderr.
 *
 * An input that cannot be read ends the child's stdin, so the confirm cancels,
 * and cospec says why in one line (`core/stdin.ts`). A directory keeps the
 * binary's 130 and cancelled prompt. Any other failure is exit 1 with nothing
 * on stdout, where the binary under Node crashes.
 */
async function resetPiped(
  ctx: CommandContext,
  call: ConfigCall,
  input: ReadableStream<Uint8Array>,
): Promise<number> {
  const result = await passthroughOpenspec(call.wrapped, {
    cwd: ctx.cwd,
    prompts: true,
    input,
    expect: {
      exitCodes: [0, 1, 130],
      denyStdout: CONFIG_EXPECT.denyStdout,
      postCondition: (res) =>
        res.exitCode === 1
          ? res.stderr.length > 0 || 'failed with nothing on stderr'
          : RESET_ANSWERS.has(answerLine(res.stdout)) || 'printed no answer line after its prompt',
    },
  })
  // An answer the confirm took before the input failed stands, as does a refusal of its own.
  if (result.inputError !== undefined && result.exitCode === EXIT_CANCELLED) {
    const code = reportUnreadableStdin(result.inputError)
    // The binary takes a directory for an ended input, so its cancelled prompt is relayed too.
    if (code !== EXIT_CANCELLED) return code
  }
  const respell = result.exitCode === 0 ? (text: string) => text : respellRemedies
  const relay = (text: string) => respell(text.replace(SGR, ''))
  if (result.stdout.length > 0) process.stdout.write(relay(result.stdout))
  if (result.stderr.length > 0) process.stderr.write(relay(result.stderr))
  if (result.exitCode === 0)
    for (const note of precedenceNotes(call.sub, call.subArgs)) process.stderr.write(`${note}\n`)
  return result.exitCode
}

/**
 * The variables the binary finds its global config through, where relative. It
 * joins them to its own working directory, so a child started elsewhere gets
 * them resolved against the invocation directory and writes the same file.
 */
function absoluteConfigHome(cwd: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of ['XDG_CONFIG_HOME', 'APPDATA', 'HOME', 'USERPROFILE']) {
    const value = process.env[name]
    if (value !== undefined && value !== '' && !isAbsolute(value)) out[name] = resolve(cwd, value)
  }
  return out
}

/**
 * The signals a terminal or `kill` ends a process with. Each would end cospec
 * before it removed the picker's directory.
 */
const ENDING_SIGNALS: readonly NodeJS.Signals[] = ['SIGINT', 'SIGQUIT', 'SIGTERM', 'SIGHUP']

/** `mkdtemp` failures that mean the temp dir cannot take a new directory. */
const NO_TEMP_DIR: ReadonlySet<string> = new Set([
  'ENOENT',
  'ENOTDIR',
  'ELOOP',
  'ENAMETOOLONG',
  'EACCES',
  'EPERM',
  'EROFS',
  'ENOSPC',
  'EDQUOT',
])

/**
 * A new, empty directory under the temp dir, or in cospec's cache when the temp
 * dir cannot take one: the binary's picker needs no temp dir, so a bad `TMPDIR`
 * must not stop it.
 */
function newEmptyDirectory(): string {
  const prefix = 'cospec-profile-'
  try {
    return resolve(mkdtempSync(join(tmpdir(), prefix)))
  } catch (error) {
    if (!NO_TEMP_DIR.has((error as NodeJS.ErrnoException).code ?? '')) throw error
  }
  const root = cacheRoot()
  mkdirSync(root, { recursive: true })
  return mkdtempSync(join(root, prefix))
}

/**
 * Runs the child `start` spawns in a new, empty directory (`newEmptyDirectory`),
 * and removes the directory however the child ends. Until then an ending
 * signal to cospec is forwarded to the child, which cospec waits for.
 */
async function inEmptyDirectory(
  start: (dir: string) => Pick<Bun.Subprocess, 'exited' | 'kill'>,
): Promise<number> {
  let child: Pick<Bun.Subprocess, 'kill'> | undefined
  const forward = (signal: NodeJS.Signals) => child?.kill(signal)
  for (const signal of ENDING_SIGNALS) process.on(signal, forward)
  try {
    const dir = newEmptyDirectory()
    try {
      const proc = start(dir)
      child = proc
      return await proc.exited
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  } finally {
    for (const signal of ENDING_SIGNALS) process.off(signal, forward)
  }
}

/**
 * Class B: hand the terminal over (array argv, no shell, inherited stdio) and
 * propagate the child's exit code verbatim — including 130 on prompt
 * cancellation. The argv is exactly what the builder produced: no `--no-color`
 * (the `workset open` precedent — a handover renders an editor session or an
 * inquirer menu for a human, where color is wanted, and cospec's own
 * `--no-color` still reaches the child through the inherited `NO_COLOR=1` the
 * dispatcher sets). `OPENSPEC_NO_COMPLETIONS=1` is added over that precedent so
 * upstream's first-run completions tip can never surface from a cospec run.
 *
 * Nothing the child prints on the terminal can be relayed, so the leaf first
 * answers everything the binary would refuse (design D8), in commander's
 * order: the argv's parse refusal (the table parser's, text on stderr ahead
 * of any `--json` envelope, `--store-path`'s redirect included); `--json`
 * (cospec's envelope — the leaf is interactive); and for `config profile`,
 * whose own test is a TTY on stdout, the piped call when there is none, or
 * else its read-only pre-flight, which relays any refusal but the
 * interactive-mode one and hands over only once the binary would prompt;
 * `config reset --all` hands over only with a terminal on stdin that can be
 * read, and runs piped otherwise (`resetPiped`). `config edit` always hands
 * over. Every handover answers a closed prompt input
 * (`core/handover-preload.ts`). A `profile` picker whose stdin cannot be read
 * is given none, so it cancels, and cospec then says why.
 *
 * After saving, the binary's `config profile` picker looks for `openspec/` in
 * its own working directory (no parents), and there asks to apply and runs its
 * own `update`. So it starts in an empty private directory, with `PWD` naming
 * it: the profile is the only thing it changes, and `cospec update` applies
 * it. `edit` and `reset` stay in the invocation directory.
 */
export async function runHandover(
  ctx: CommandContext,
  call: ConfigCall,
  terminal: ConfigTerminal = { stdoutIsTTY: process.stdout.isTTY === true },
): Promise<number> {
  const row = commandRow('config')
  if (row === undefined) throw new Error("cospec config: no 'config' row")
  const refusal = prevalidateHandover(row, call.sub, call.subArgs)
  if (refusal !== undefined) {
    process.stderr.write(refusal.message)
    return EXIT.failure
  }
  if (ctx.flags.json) {
    process.stdout.write(
      jsonEnvelope({
        version: 1,
        command: `config ${call.sub}`,
        ok: false,
        message: `cospec config ${call.sub} is interactive and cannot emit JSON`,
      }),
    )
    return EXIT.failure
  }
  if (call.sub === 'profile') {
    const result = await profilePiped(ctx, call)
    if (!terminal.stdoutIsTTY || !wouldPrompt(result)) return relayRespelled(result, false)
  }
  // `edit` gives stdin to the editor; the two prompts read it, and an ended one cancels them.
  const unreadable = call.sub === 'edit' ? undefined : stdinReadError()
  const stdinIsTTY = terminal.stdinIsTTY ?? process.stdin.isTTY === true
  if (call.sub === 'reset' && (!stdinIsTTY || unreadable !== undefined))
    return resetPiped(ctx, call, terminal.input?.() ?? stdinStream(unreadable))
  const start = (cwd: string, env: Record<string, string>) => {
    const handover = openspecHandover(call.argv, env)
    return Bun.spawn(handover.cmd, {
      cwd,
      stdin: unreadable === undefined ? 'inherit' : 'ignore',
      stdout: 'inherit',
      stderr: 'inherit',
      env: handover.env,
    })
  }
  const code =
    call.sub === 'profile'
      ? await inEmptyDirectory((dir) => start(dir, { ...absoluteConfigHome(ctx.cwd), PWD: dir }))
      : await start(ctx.cwd, {}).exited
  if (code === EXIT_CANCELLED && unreadable !== undefined) return reportUnreadableStdin(unreadable)
  if (code !== 0) return code
  const notes =
    call.sub === 'profile' && insideProject(ctx.cwd)
      ? [PROFILE_IN_PROJECT_NOTE]
      : precedenceNotes(call.sub, call.subArgs)
  for (const note of notes) process.stderr.write(`${note}\n`)
  return code
}

export async function run(ctx: CommandContext): Promise<number> {
  // No wrapped call may spawn in a directory that is not there (design D10).
  assertInvocationDirectory(ctx.cwd)
  // `--store` is absorbed as a global flag anywhere after the command name, so
  // silently ignoring it here would be misleading: OpenSpec config is
  // machine-global and has no store dimension at all.
  if (ctx.flags.store !== undefined) {
    process.stderr.write(
      'cospec config: --store does not apply — OpenSpec config is machine-global ' +
        '(use --scope global)\n',
    )
    return EXIT.failure
  }
  const plan = planConfigCall(ctx.args, { json: ctx.flags.json })
  if (plan.kind === 'error') {
    process.stderr.write(`${plan.message}\n`)
    return EXIT.failure
  }
  if (plan.kind === 'help') {
    const row = commandRow('config')
    if (row === undefined) throw new Error("cospec config: no 'config' row")
    process.stderr.write(commandHelpText(row))
    return EXIT.failure
  }
  if (plan.kind === 'command-level') return relayCommandLevel(ctx, plan.command, plan.args)
  return plan.kind === 'handover' ? runHandover(ctx, plan) : runPiped(ctx, plan)
}
