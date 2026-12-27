// cospec's own stdin, for the commands that prompt on it. A stdin nothing can read (a directory, or
// a file, pipe or terminal opened for writing only) must end a prompt, never leave it waiting. Bun
// waits forever on a write-only pipe and, on Linux, on a write-only terminal, so no handler on the
// stream can tell.

import { fstatSync, readvSync } from 'node:fs'

import { EXIT } from './exit.ts'

/** What a cancelled prompt exits with. */
export const EXIT_CANCELLED = 130

/**
 * The error a read of `fd` (cospec's stdin) fails with, or undefined when it can be read. It takes
 * no input and never waits: the read asks for no bytes, or for one of a directory, which has none
 * to give (Linux lets an empty read of a directory pass). An empty read of a terminal does not stop
 * a background job, as a longer one would. Windows can wait on an empty read of a pipe, so nothing
 * is tested there and only a forwarded read that fails is reported.
 */
export function stdinReadError(fd = 0): Error | undefined {
  if (process.platform === 'win32') return undefined
  try {
    readvSync(fd, [Buffer.alloc(fstatSync(fd).isDirectory() ? 1 : 0)])
    return undefined
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return error
  }
}

/**
 * cospec's stdin, or a stream that fails with `error`, what `stdinReadError` found. It takes the
 * error because a socket reports its pending one to a single read: a second would find an ended
 * input.
 */
export function stdinStream(error: Error | undefined): ReadableStream<Uint8Array> {
  if (error === undefined) return Bun.stdin.stream()
  return new ReadableStream({ start: (controller) => controller.error(error) })
}

export function unreadableStdinMessage(error: Error): string {
  return `cannot read stdin: ${error.message}`
}

/**
 * Says why a prompt was cancelled when stdin could not be read, and returns the exit code. The
 * binary under Node takes a directory for an ended input and cancels (130); any other read failure
 * ends it with 1.
 */
export function reportUnreadableStdin(error: Error): number {
  process.stderr.write(`cospec: ${unreadableStdinMessage(error)}\n`)
  return (error as NodeJS.ErrnoException).code === 'EISDIR' ? EXIT_CANCELLED : EXIT.failure
}
