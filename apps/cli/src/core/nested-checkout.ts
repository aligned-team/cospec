import { existsSync } from 'node:fs'
import { join } from 'node:path'

// Shared by root.ts's installation discovery and harness/scan-walk.ts's descent rule, in a module
// of its own so root.ts (loaded on every Tab press) pulls in no harness module.

/**
 * True when `abs` is the root of a nested git working tree distinct from the project's
 * own: a worktree checkout (`git worktree add` writes `.git` there as a *file* pointing at
 * the real gitdir) or an embedded clone (`.git` as a directory). Checked by existence only,
 * never `isDirectory()`, so the worktree-file case is caught too.
 */
export function isNestedWorktreeRoot(abs: string): boolean {
  return existsSync(join(abs, '.git'))
}
