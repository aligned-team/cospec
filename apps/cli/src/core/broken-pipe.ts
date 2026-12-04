// A reader that closes early (`cospec update --check | head -2`, a pager that
// quits) turns the next write to cospec's stdout or stderr into an EPIPE
// `error` event. With no listener that is an uncaught error: a stack trace and
// exit 1 whatever the command's outcome was. A reader going away is not a
// cospec failure, so the listener swallows EPIPE and nothing else — every other
// stream error is rethrown, as it is with no listener.
//
// The listener does not exit. The command's pending exit code is unknown when
// EPIPE fires (`process.exitCode` is assigned only after `run()` returns) and
// `update` writes its files before it reports, so the command runs to its end
// with later output discarded and exits with the code an open reader would get.

/** Whether `error` is the broken pipe of a write to a reader that has gone. */
export function isBrokenPipe(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'EPIPE'
}

/** Swallow EPIPE on `streams` (cospec's own stdout and stderr by default). */
export function ignoreBrokenPipe(
  streams: readonly NodeJS.EventEmitter[] = [process.stdout, process.stderr],
): void {
  for (const stream of streams) {
    stream.on('error', (error: unknown) => {
      if (!isBrokenPipe(error)) throw error
    })
  }
}
