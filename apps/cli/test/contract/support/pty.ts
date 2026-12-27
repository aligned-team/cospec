// A run on a pseudo-terminal, through the pinned Bun's own PTY (`Bun.spawn`'s
// `terminal` option, POSIX-only: the macOS and Linux CI runners alike), with
// no helper process between the driver and the child: the child's stdin,
// stdout and stderr are the terminal, and a key is the byte a user's keyboard
// sends. Used to compare a terminal-handover leaf with the pinned binary on a
// terminal, where a piped run takes another branch.
//
// A key is written only once its prompt has been drawn, never typed ahead: an
// inquirer prompt puts the terminal in raw mode before it draws, where Ctrl-C
// (0x03) and Ctrl-D (0x04) reach it as keypresses; typed ahead, the line
// discipline would still be canonical and answer them itself (SIGINT, EOF).

/** What one pseudo-terminal run observed: the terminal's text and how the child ended. */
export interface PtyRun {
  exitCode: number
  /** The signal that ended the child; null when it exited, with 128 plus a number or otherwise. */
  signalCode: Bun.Subprocess['signalCode']
  /** Everything the child wrote to the terminal. */
  output: string
}

/** The byte a user's Ctrl-C sends. */
export const CTRL_C = String.fromCharCode(0x03)

/** The byte a user's Ctrl-D sends. */
export const CTRL_D = String.fromCharCode(0x04)

/**
 * A key pressed at a prompt, once the terminal shows `after`: `send`, the bytes
 * it types (`CTRL_C`, `CTRL_D`), or `signal`, sent instead to the child, or with
 * `group` to the child's process group, which it leads.
 */
export type PtyKey = { after: string } & (
  | { send: string; signal?: never; group?: never }
  | { signal: NodeJS.Signals; group?: boolean; send?: never }
)

/** How long a run may take, unless its caller says, before the driver kills it and fails. */
const DEADLINE_MS = 20_000

/** How long the driver waits after the prompt's text, so the whole prompt is drawn. */
const SETTLE_MS = 250

/**
 * Runs `cmd` on a pseudo-terminal in `cwd` under exactly `env`, pressing
 * `key` (if any) at its prompt, or each key of a list at its own, searched for
 * after the previous key's prompt; resolves once the child has exited and the
 * terminal has delivered everything it wrote. Throws, with the terminal's
 * text so far, when the run outlives the deadline or the prompt never shows.
 */
export async function ptyRun(
  cmd: readonly string[],
  opts: {
    cwd: string
    env: Record<string, string>
    key?: PtyKey | readonly PtyKey[]
    deadlineMs?: number
  },
): Promise<PtyRun> {
  const deadlineMs = opts.deadlineMs ?? DEADLINE_MS
  const chunks: Uint8Array[] = []
  const decoder = new TextDecoder()
  let seen = ''
  let onData = (): void => {}
  /** Resolves with the end of the first `after` at or past `from`, once drawn. */
  const shownAfter = (after: string, from: number): Promise<number> =>
    new Promise((resolve) => {
      onData = () => {
        const at = seen.indexOf(after, from)
        if (at !== -1) resolve(at + after.length)
      }
      onData()
    })
  let drained = (): void => {}
  const eof = new Promise<void>((resolve) => (drained = resolve))
  const proc = Bun.spawn([...cmd], {
    cwd: opts.cwd,
    env: opts.env,
    terminal: {
      cols: 80,
      rows: 24,
      data(_terminal, data) {
        chunks.push(data.slice())
        seen += decoder.decode(data, { stream: true })
        onData()
      },
      // The terminal's end of output (on Linux an EIO once the child's side
      // closes, status 1): everything the child wrote has been delivered.
      exit() {
        drained()
      },
    },
  })
  const terminal = proc.terminal!
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    proc.kill('SIGKILL')
  }, deadlineMs)
  const text = (): string => new TextDecoder().decode(Buffer.concat(chunks))
  try {
    let from = 0
    for (const key of opts.key === undefined ? [] : [opts.key].flat()) {
      const end = await Promise.race([
        shownAfter(key.after, from),
        proc.exited.then(() => undefined),
      ])
      if (end === undefined) break
      from = end
      await Bun.sleep(SETTLE_MS)
      if (key.signal === undefined) terminal.write(key.send)
      else if (key.group === true) process.kill(-proc.pid, key.signal)
      else proc.kill(key.signal)
    }
    const exitCode = await proc.exited
    await Promise.race([eof, Bun.sleep(2_000)])
    if (timedOut)
      throw new Error(
        `pty: ${cmd.join(' ')} outlived ${deadlineMs}ms; terminal: ${JSON.stringify(text())}`,
      )
    return { exitCode, signalCode: proc.signalCode, output: text() }
  } finally {
    clearTimeout(timer)
    if (!terminal.closed) terminal.close()
  }
}

/** CSI escapes: color, cursor moves and cursor visibility. */
const CSI = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;?]*[A-Za-z]`, 'g')

/**
 * A terminal's text without its control sequences: CSI escapes and carriage
 * returns dropped. What is left is the words a user reads.
 */
export function terminalText(output: string): string {
  return output.replace(CSI, '').replaceAll('\r', '')
}
