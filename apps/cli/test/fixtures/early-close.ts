// A child whose stdout (and optionally stderr) reader closes before the child
// writes — the `| head -0` case. Cancelling the pipe at once is the
// deterministic variant: reading a first line and then closing races, because a
// report smaller than the pipe buffer, or a synchronous burst of writes, can be
// fully buffered before the reader acts, so the child would never see EPIPE.

export interface ClosedReaderResult {
  exitCode: number
  /** What the child wrote to stderr; empty when `close` is `both`, which never reads it. */
  stderr: string
}

export async function spawnClosedReader(
  cmd: string[],
  opts: { cwd: string; env?: Record<string, string>; close: 'stdout' | 'both' },
): Promise<ClosedReaderResult> {
  const proc = Bun.spawn(cmd, {
    cwd: opts.cwd,
    env: opts.env === undefined ? undefined : { ...process.env, ...opts.env },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  await proc.stdout.cancel()
  if (opts.close === 'both') {
    await proc.stderr.cancel()
    return { exitCode: await proc.exited, stderr: '' }
  }
  const [stderr, exitCode] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
  return { exitCode, stderr }
}
