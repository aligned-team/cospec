// A child whose stdout and/or stderr reader closes before the child writes —
// the `| head -0` case. Cancelling the pipe at once is the
// deterministic variant: reading a first line and then closing races, because a
// report smaller than the pipe buffer, or a synchronous burst of writes, can be
// fully buffered before the reader acts, so the child would never see EPIPE.

export interface ClosedReaderResult {
  exitCode: number
  /** What the child wrote to stderr; empty when `close` is `stderr` or `both`, which never read it. */
  stderr: string
}

export async function spawnClosedReader(
  cmd: string[],
  opts: { cwd: string; env?: Record<string, string>; close: 'stdout' | 'stderr' | 'both' },
): Promise<ClosedReaderResult> {
  const proc = Bun.spawn(cmd, {
    cwd: opts.cwd,
    env: opts.env === undefined ? undefined : { ...process.env, ...opts.env },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (opts.close === 'stderr') {
    await proc.stderr.cancel()
    const [, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
    return { exitCode, stderr: '' }
  }
  await proc.stdout.cancel()
  if (opts.close === 'both') {
    await proc.stderr.cancel()
    return { exitCode: await proc.exited, stderr: '' }
  }
  const [stderr, exitCode] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
  return { exitCode, stderr }
}
