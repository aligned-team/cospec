/**
 * A wrapped spawn's argv from the bin path on: `cmd` without the executable, every leading
 * `--preload <file>` — the readdir preload every wrapped call runs behind, and a handover's own —
 * and the `--no-env-file --config=<bunfig> --no-install --tsconfig-override=<tsconfig>` run that
 * keeps the working directory's `.env` files, `bunfig.toml`, `.npmrc` and `tsconfig.json` from
 * configuring Bun. For `Bun.spawn` stubs that read the wrapped argv by position.
 */
export function fromBinPath(cmd: readonly string[]): string[] {
  let at = 1
  while (cmd[at] === '--preload') at += 2
  if (isolationFlagsAt(cmd, at)) at += 4
  return cmd.slice(at)
}

/** Whether the four isolation flags (`bunIsolationFlags`) stand in `cmd` from `at`. */
export function isolationFlagsAt(cmd: readonly string[], at: number): boolean {
  return (
    cmd[at] === '--no-env-file' &&
    (cmd[at + 1] ?? '').startsWith('--config=') &&
    cmd[at + 2] === '--no-install' &&
    (cmd[at + 3] ?? '').startsWith('--tsconfig-override=')
  )
}
