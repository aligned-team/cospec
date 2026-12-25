import { OPENSPEC_ENTRY } from '../../src/core/openspec-child.ts'

/**
 * A wrapped spawn's argv from the hidden entry word on: `[OPENSPEC_ENTRY, ...args]`, without the
 * executable and, from source, its runtime flags and the entry. For `Bun.spawn` stubs that read
 * the wrapped argv by position. A spawn that is no wrapped call is refused.
 */
export function fromBinPath(cmd: readonly string[]): string[] {
  const at = cmd.indexOf(OPENSPEC_ENTRY)
  if (at === -1) throw new Error(`not a wrapped spawn: ${cmd.join(' ')}`)
  return cmd.slice(at)
}
