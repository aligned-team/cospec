// What the OpenSpec run loads ahead of OpenSpec wherever it may prompt: every terminal handover,
// and `config reset --all` run piped. Importing it does nothing; `answerClosedInput` and
// `spellConsole` act.
//
// Under Node, the binary's inquirer prompts answer a closed input (Ctrl-D on a terminal, an ended
// pipe) through signal-exit: readline closes, the event loop empties, Node emits `exit` through
// `process.emit` (which signal-exit has patched) and the listener signal-exit fires rejects the
// pending prompt with `ExitPromptError`; the binary's catch then prints its cancellation line and
// sets exit 130 in a microtask Node drains before it exits. Under Bun, which runs every wrapped
// call (no node, no peer binary), readline closes the same way, but Bun dispatches
// `beforeExit`/`exit` natively, never through the patched `process.emit`, and drains no microtask
// an `exit` listener queues: the prompt is never rejected and the process exits 0 having printed
// only the prompt. This closes that gap at the one hook where work may still be scheduled,
// `beforeExit`, which both runtimes fire once the loop is empty: it emits signal-exit's own `exit`
// on its process-wide emitter, as Node's patched emit would a moment later, once. Bun drains no
// microtask a `beforeExit` listener queues either, unless the loop turns again, so it schedules one
// empty immediate: the rejected prompt's handlers run, and the process exits as the binary then
// leaves it.
//
// Bun's console also writes past `process.stdout`'s queue, straight to the fd. inquirer draws its
// prompt through `process.stdout`, once per answer it reads (a `yes` feeder makes thousands of
// redraws); once that output has backlogged a pipe, the stream queues and flushes it before exit,
// but a line the binary then prints with `console.log` (its answer) is lost (on Linux), so the
// piped `config reset --all` reset the config and relayed no answer line. Node's console writes
// through the process streams; every console method the binary calls (`CONSOLE_ROUTES`) is routed
// through them the same way, to the stream Node's console writes it to, formatted by `node:util`
// `format` as Node's console formats them. A method left on Bun's console would still write past
// the queue: a line lost from the middle of the output, or printed ahead of an earlier one.
//
// A write to a stream whose reader has gone (`… | head -0`, a closed pipe on stdout or stderr)
// fails with EPIPE, delivered on both runtimes as the stream's `error` event, never thrown, so no
// `catch` can see it, and with no listener it crashes the process. Node's console (`ignoreErrors`,
// its default) swallows it with a no-op `error` listener held for the write, re-armed from the
// write's callback when the failure is reported before the event; Bun's native console ignores it
// too. These writes do the same, so a handover whose output reader has exited carries on and exits
// as the binary leaves it.

import { format } from 'node:util'

import { respellRemedies } from './remedies.ts'

/**
 * Every console method the pinned binary calls, and the process stream Node's
 * console writes it to. A contract row fails a pin whose dist calls another.
 */
export const CONSOLE_ROUTES = {
  log: 'stdout',
  info: 'stdout',
  debug: 'stdout',
  warn: 'stderr',
  error: 'stderr',
} as const

/** A process stream, with the state Node's own console reads to tell whether `error` has fired. */
type Stream = NodeJS.WriteStream & { _writableState?: { errorEmitted?: boolean } }

const ignore = (): void => {}

function write(stream: Stream, args: unknown[]): void {
  try {
    if (stream.listenerCount('error') === 0) stream.once('error', ignore)
    stream.write(`${format(...args)}\n`, (error) => {
      if (
        error != null &&
        // oxlint-disable-next-line no-underscore-dangle -- Node's name for it
        !stream._writableState?.errorEmitted &&
        stream.listenerCount('error') === 0
      )
        stream.once('error', ignore)
    })
  } finally {
    stream.removeListener('error', ignore)
  }
}

/** Routes the console through the process streams and answers a prompt whose input has closed. */
export function answerClosedInput(): void {
  for (const method of Object.keys(CONSOLE_ROUTES) as (keyof typeof CONSOLE_ROUTES)[]) {
    const stream = CONSOLE_ROUTES[method]
    console[method] = (...args: unknown[]) => write(process[stream], args)
  }
  let emitted = false
  process.on('beforeExit', (code) => {
    const emitter = (globalThis as Record<symbol, unknown>)[Symbol.for('signal-exit emitter')] as
      | { emit: (event: 'exit', code: unknown, signal: null) => void }
      | undefined
    if (emitted || emitter === undefined) return
    emitted = true
    emitter.emit('exit', process.exitCode ?? code, null)
    setImmediate(() => {})
  })
}

/**
 * For a run whose output nobody relays: spells the remedies in what OpenSpec prints to stderr
 * through cospec, and fails a run that ends without printing anything. Only the console is wrapped,
 * so what a program OpenSpec starts writes to the inherited streams is never read. Call it after
 * `answerClosedInput`, whose writers it wraps.
 */
export function spellConsole(): void {
  let said = false
  for (const method of Object.keys(CONSOLE_ROUTES) as (keyof typeof CONSOLE_ROUTES)[]) {
    const print = console[method]
    console[method] = (...args: unknown[]) => {
      said = true
      // `%s`, so a `%` in a respelled path is not read as a format.
      if (CONSOLE_ROUTES[method] === 'stderr') print('%s', respellRemedies(format(...args)))
      else print(...args)
    }
  }
  process.on('exit', (code) => {
    if (said) return
    write(process.stderr, [`cospec: the OpenSpec run exited ${code} without saying what it did`])
    if (code === 0) process.exitCode = 1
  })
}
