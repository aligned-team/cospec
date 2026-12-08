import {
  accessSync,
  constants,
  type Dirent,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { isolatedWriteFailure } from '../core/errno.ts'
import { errnoCodeOf, nearestUnsearchable } from '../core/managed-read.ts'
import { isNestedWorktreeRoot } from '../core/nested-checkout.ts'
import { realPathByName } from '../core/real-path.ts'

/**
 * True when `abs` does NOT resolve (symlinks followed) to somewhere inside `cwdReal`
 * (`cwd`'s own real path). A scan root (`.claude`, `.agents`, `.agents/skills`, `openspec`)
 * is handed straight to the walk without first passing through a parent `readdirSync` — the
 * per-child `Dirent.isDirectory()` check that already skips a *nested* symlinked directory
 * never runs for the root segment itself, so a project whose `.claude` or
 * `.agents/skills` is a symlink into another project's (or a shared) directory would
 * otherwise have the scan read, list and delete files living entirely outside this project.
 * Checked by realpath containment rather than `lstatSync` so a symlink that happens to
 * resolve back inside the project (harmless) is not needlessly skipped, and so a
 * multi-segment path (`.agents/skills`) is caught regardless of which segment is the link.
 *
 * A path that does not exist, sits below a file, or loops does not resolve and is not inside. A
 * path this process may not resolve for a permission (`EACCES`, `EPERM`: a mode-000 file or
 * directory fails `realpath` on macOS and not on Linux) is not "outside" either: the error
 * propagates so each caller reports the path as unreadable, the same on both platforms
 * ({@link containmentOf}).
 */
export function isOutsideProject(cwdReal: string, abs: string): boolean {
  let real: string
  try {
    real = realPathByName(abs)
  } catch (error) {
    const code = errnoCodeOf(error)
    if (code === 'EACCES' || code === 'EPERM') throw error
    return true
  }
  return escapesProject(cwdReal, real)
}

/** What {@link isOutsideProject} says, with a permission failure answered instead of thrown. */
export type Containment = 'inside' | 'outside' | { unreadable: unknown }

/**
 * {@link isOutsideProject} for a caller that records what it cannot read: `unreadable` carries
 * the permission error when the path cannot be resolved, and every other failure still propagates.
 */
export function containmentOf(cwdReal: string, abs: string): Containment {
  try {
    return isOutsideProject(cwdReal, abs) ? 'outside' : 'inside'
  } catch (error) {
    const code = errnoCodeOf(error)
    if (code === 'EACCES' || code === 'EPERM') return { unreadable: error }
    throw error
  }
}

/** Whether the real path `real` is not at or under `cwdReal`: the one comparison every containment check makes. */
function escapesProject(cwdReal: string, real: string): boolean {
  const rel = relative(cwdReal, real)
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)
}

const errnoCode = (error: unknown): unknown => (error as NodeJS.ErrnoException).code

/** Why a path could not be judged to stay inside the project. */
type Refusal = 'unprovable' | 'loop'

/**
 * The real path `abs` would have once created: the real path of its nearest existing ancestor
 * (the path itself when it exists) with the missing rest appended. The walk goes up only past a
 * path that is missing (`ENOENT`, `ENOTDIR`), sits below a directory this process may not search
 * (`EACCES`, `EPERM`), or is itself a directory or file this process may not resolve: the write
 * that follows fails with its own error, not one invented here. A *link* that exists but cannot
 * be resolved (to a directory this process may not read, or dangling) is never walked past: what
 * it points at cannot be proven confined, so it is refused, as the pinned binary's
 * `canonicalizePotentialPath` refuses a dangling link. A link loop is refused under its own
 * reason; any other error propagates.
 */
function resolveTarget(abs: string): { real: string } | { refused: Refusal } {
  const missing: string[] = []
  for (let at = abs; ;) {
    let isLink: boolean | undefined
    try {
      isLink = lstatSync(at).isSymbolicLink()
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ELOOP') return { refused: 'loop' }
      if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'EACCES' && code !== 'EPERM') {
        throw error
      }
    }
    if (isLink !== undefined) {
      try {
        return { real: resolve(realPathByName.native(at), ...missing) }
      } catch (error) {
        const code = errnoCode(error)
        if (code === 'ELOOP') return { refused: 'loop' }
        const unreadable = code === 'EACCES' || code === 'EPERM'
        // Not a link: its own parent decides, and the write reports the permission error.
        if (!isLink && unreadable) {
          // falls through to the walk up
        } else if (code === 'ENOENT' || code === 'ENOTDIR' || unreadable) {
          return { refused: 'unprovable' }
        } else {
          throw error
        }
      }
    }
    const up = dirname(at)
    if (up === at) return { refused: 'unprovable' }
    missing.unshift(basename(at))
    at = up
  }
}

/** Where a path resolves against the project: inside, outside, or nowhere, as a link loop. */
export type Placement = 'inside' | 'outside' | 'loop'

/**
 * Where `abs` resolves, symlinks followed and the not-yet-existing tail kept, against `cwd`: a link
 * loop on the way is `loop`, and a path that cannot be proven confined (a dangling link) is
 * `outside`, as {@link assertInsideProject} refuses each.
 */
export function placementOf(cwd: string, abs: string): Placement {
  const target = resolveTarget(abs)
  if ('refused' in target) return target.refused === 'loop' ? 'loop' : 'outside'
  return escapesProject(realpathSync.native(cwd), target.real) ? 'outside' : 'inside'
}

/**
 * True when `abs` resolves, symlinks followed and the not-yet-existing tail kept, to somewhere
 * inside `cwd`. A target that does not exist yet is judged by its nearest existing ancestor.
 * The write-side counterpart of {@link isOutsideProject}, over the same comparison.
 */
export function resolvesInsideProject(cwd: string, abs: string): boolean {
  return placementOf(cwd, abs) === 'inside'
}

/** The start of every refusal message, which `doctor` and the receipts recognise a refused path by. */
export const REFUSAL_PREFIX = 'refused: '

/** Whether `message` is a {@link OutsideProjectError} message, as recorded in a `failed` entry. */
export const isRefusal = (message: string): boolean => message.startsWith(REFUSAL_PREFIX)

/** How a {@link LinkLoopError} message ends, after the path it names. */
const LOOP_REASON = 'is, or runs through, a link loop'

/** Whether `message` is a {@link LinkLoopError} message, as recorded in a `failed` entry. */
export const isLoopRefusal = (message: string): boolean =>
  isRefusal(message) && message.endsWith(` ${LOOP_REASON}`)

/** `<path> is, or runs through, a link loop`: the {@link LinkLoopError} sentence, for a note. */
export const loopSentence = (path: string): string => `${path} ${LOOP_REASON}`

/** A generated write or removal refused because its path resolves outside the project. */
export class OutsideProjectError extends Error {
  constructor(
    readonly relpath: string,
    reason = 'resolves outside the project',
  ) {
    super(`${REFUSAL_PREFIX}${relpath} ${reason}`)
    this.name = 'OutsideProjectError'
  }
}

/** A refused path that is, or runs through, a link loop: inside the project, but never resolvable. */
export class LinkLoopError extends OutsideProjectError {
  constructor(relpath: string) {
    super(relpath, LOOP_REASON)
    this.name = 'LinkLoopError'
  }
}

/** A path a scan could not read, with the message a failure list or a kept entry shows. */
export interface UnreadablePath {
  path: string
  error: string
}

/**
 * What one leftover scan could not read (edit-aware-leftover-cleanup design, decision U), sorted by
 * what the scan before edit-aware cleanup (cospec 0.12.1) did with the same read, so no outcome is
 * worse than it was: `failed` holds the reads it made too, each listed as a failure; `stopped` says
 * one of them is a read it ended the run on, so nothing it never reached is removed; `unread` holds
 * the leftover candidates it never read, or found by name only, each kept and listed. With
 * `propagate`, a read that would be `failed` throws instead, as it did without a list.
 */
export interface ScanReads {
  readonly propagate: boolean
  readonly failed: UnreadablePath[]
  readonly unread: UnreadablePath[]
  stopped: boolean
}

export const scanReads = (propagate: boolean): ScanReads => ({
  propagate,
  failed: [],
  unread: [],
  stopped: false,
})

/**
 * How a failed read counts: `fails` and `stops`, a read the earlier scan made (it listed it, or
 * ended the run on it); `kept`, a leftover candidate it never read or found by name only; `skip`,
 * anything else it never read.
 */
export type ReadOutcome = 'fails' | 'stops' | 'kept' | 'skip'

/**
 * The message a failed read of `path` is listed under: a permission or path-type errno's, or the
 * loop refusal for a link loop; undefined for any other error, which the caller rethrows.
 */
export function readFailure(path: string, error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ELOOP'
    ? new LinkLoopError(path).message
    : isolatedWriteFailure(error)
}

/**
 * Records a failed read of `path` in `reads` by `outcome`, under {@link readFailure}'s message.
 * Any other error propagates, whatever the outcome.
 */
export function recordRead(
  reads: ScanReads,
  outcome: ReadOutcome,
  path: string,
  error: unknown,
): void {
  const message = readFailure(path, error)
  if (message === undefined) throw error
  if (outcome === 'skip') return
  // The walk ranges overlap (`.agents` holds `.agents/skills`), so a path is listed once however
  // many times it is reached (unreadable-managed-files design D3).
  const listed = (list: UnreadablePath[]): boolean => list.some((u) => u.path === path)
  if (outcome === 'kept') {
    if (!listed(reads.unread)) reads.unread.push({ path, error: message })
    return
  }
  if (reads.propagate) throw error
  if (!listed(reads.failed)) reads.failed.push({ path, error: message })
  if (outcome === 'stops') reads.stopped = true
}

/**
 * For a file the earlier scan skipped as outside the project only because its real path could not
 * be taken (Bun answers `EACCES` for a mode 000 file on macOS): one that cannot be read is kept as
 * unread under `path`; one that can is skipped, as before.
 */
export function keepIfUnreadable(reads: ScanReads, path: string, abs: string): void {
  try {
    readFileSync(abs)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') recordRead(reads, 'kept', path, error)
  }
}

/**
 * Throws {@link OutsideProjectError} unless `abs` resolves inside `cwd` ({@link LinkLoopError}
 * for a link loop). Every generated write and every removal calls it immediately before touching
 * the file system, never once per run: a link can appear between planning and writing.
 */
export function assertInsideProject(cwd: string, abs: string): void {
  const target = resolveTarget(abs)
  const relpath = relative(cwd, abs).split(sep).join('/')
  if ('refused' in target) {
    throw target.refused === 'loop' ? new LinkLoopError(relpath) : new OutsideProjectError(relpath)
  }
  if (escapesProject(realpathSync.native(cwd), target.real)) throw new OutsideProjectError(relpath)
}

/**
 * Throws {@link LinkLoopError}, naming `shown`, when `abs` is, or runs through, a link loop. The
 * check a path outside the project by design (a home-scoped skill) gets in place of
 * {@link assertInsideProject}: where it resolves is not judged, but a loop is refused the same way
 * in a plan and in a run, never left to the write's own errno (`EEXIST` from `mkdir` on a looping
 * folder, `ELOOP` below one, and `ELOOP` from a plan's probe).
 */
export function assertNoLinkLoop(abs: string, shown: string): void {
  const target = resolveTarget(abs)
  if ('refused' in target && target.refused === 'loop') throw new LinkLoopError(shown)
}

/**
 * What replacing or unlinking the entry already at `abspath` would meet that its directory's
 * permissions do not show: a directory where the file belongs (`EISDIR`, for a replacement), or
 * a file the system refuses to change whatever its mode, as an immutable flag makes it (`access`
 * answers `EPERM`, where a mode that only forbids writing answers `EACCES` and a rename over the
 * file still succeeds). A missing entry and a link (the link itself is replaced) pass. A refusal
 * `access` cannot see, such as an ACL that denies delete, is not foreseen.
 */
function probeExisting(abspath: string, replace: boolean): void {
  let isDirectory: boolean
  try {
    const stats = lstatSync(abspath)
    if (stats.isSymbolicLink()) return
    isDirectory = stats.isDirectory()
  } catch (error) {
    const code = errnoCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES') return
    throw error
  }
  if (isDirectory) {
    if (!replace) return
    throw Object.assign(
      new Error(`EISDIR: illegal operation on a directory, rename '${abspath}'`),
      {
        code: 'EISDIR',
        syscall: 'rename',
        path: abspath,
      },
    )
  }
  try {
    accessSync(abspath, constants.W_OK)
  } catch (error) {
    if (errnoCode(error) === 'EPERM') throw error
  }
}

/**
 * What a write at `abspath` needs, asked without writing: the nearest existing ancestor of its
 * directory must be a directory the process may create in (a write makes the directory, then a
 * staging file beside the target), and an entry already at `abspath` must be one a rename can
 * replace ({@link probeExisting}). Throws the errno failure a real write would.
 */
export function probeWrite(abspath: string): void {
  let dir = dirname(abspath)
  const parentExists = existsSync(dir)
  for (;;) {
    let isDirectory: boolean
    try {
      isDirectory = statSync(dir).isDirectory()
    } catch (error) {
      // A path that is not there yet is made by the write; look at what would hold it.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        dir = dirname(dir)
        continue
      }
      throw error
    }
    if (!isDirectory) {
      throw Object.assign(new Error(`ENOTDIR: not a directory, mkdir '${dir}'`), {
        code: 'ENOTDIR',
        syscall: 'mkdir',
        path: dir,
      })
    }
    accessSync(dir, constants.W_OK | constants.X_OK)
    if (parentExists) probeExisting(abspath, true)
    return
  }
}

/**
 * What a removal (or a rename away) of `abspath` needs, asked without removing: a writable
 * directory, and a file the system does not refuse to change ({@link probeExisting}).
 */
export function probeRemove(abspath: string): void {
  accessSync(dirname(abspath), constants.W_OK | constants.X_OK)
  probeExisting(abspath, false)
}

/**
 * Whether `relpath` is reached from `cwd` without crossing a symbolic link at any component, the
 * pinned binary's `reachesWithoutLink`: every path component is `lstat`ed (the project root
 * itself by its real path) and one that is a link refuses it, even a link that resolves back
 * inside the project. A component that does not exist ends the walk with `true`: there is
 * nothing to follow, and the caller's own read of the path reports the absence. Any other
 * error propagates.
 */
export function reachesWithoutLink(cwd: string, relpath: string): boolean {
  let current = realpathSync.native(cwd)
  for (const segment of relpath.split(/[\\/]+/).filter(Boolean)) {
    if (segment === '..' || segment === '.') return false
    current = join(current, segment)
    try {
      if (lstatSync(current).isSymbolicLink()) return false
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') return true
      throw error
    }
  }
  return true
}

/**
 * True when `abs` sits at or under a nested git working tree inside the project, reached
 * either by its own path or through a symlink: some directory from `abs` up to (excluding)
 * the project root holds a `.git` entry, checked along the lexical path under `cwd` AND
 * along the real path `abs` resolves to under `cwdReal`. The child-level prune in the walk
 * never runs for a scan root (or a path handed to removal), so a root that is itself an
 * embedded clone, or a symlink resolving into a worktree checkout under the project, is
 * refused here instead. An `abs` that does not resolve is not reported (existence and
 * containment are `isOutsideProject`'s job).
 */
export function isInsideNestedCheckout(cwd: string, cwdReal: string, abs: string): boolean {
  const chainHasCheckout = (start: string, top: string): boolean => {
    for (let dir = start; dir !== top && dir !== dirname(dir); dir = dirname(dir)) {
      if (isNestedWorktreeRoot(dir)) return true
    }
    return false
  }
  if (chainHasCheckout(resolve(abs), resolve(cwd))) return true
  let real: string
  try {
    real = realPathByName(abs)
  } catch {
    return false
  }
  return chainHasCheckout(real, cwdReal)
}

/**
 * The one bounded walk every project scan (opsx leftovers, doctor's harness-markdown read,
 * doctor's stale-sidecar check) descends with, so none can drift from the boundary:
 *
 * - a root that does not exist is skipped; a root that does not resolve inside the project
 *   (a symlinked `.claude` pointing elsewhere) is never read;
 * - a directory that is a nested git working tree (a worktree checkout under
 *   `.claude/worktrees/<name>/`, or any embedded clone) is never descended into — it is a
 *   distinct project. The same holds for a root that is itself such a directory, sits inside
 *   one, or resolves (symlinks followed) into one;
 * - `skipDir` prunes further directories by name.
 *
 * `visit` is called for each regular file with its `/`-joined path relative to `cwd`.
 * A directory whose listing fails, and a root or directory this process may not resolve or
 * search, is handed to `onUnreadable` with its relative path and the error, and the walk goes
 * on; the callback rethrows what it does not recognise. Without a callback the error
 * propagates. A root that is a regular file holds nothing and is skipped like an absent one.
 */
export function walkProjectFiles(
  cwd: string,
  roots: readonly string[],
  visit: (relpath: string) => void,
  skipDir: (name: string) => boolean = () => false,
  onUnreadable?: (relpath: string, error: unknown) => void,
): void {
  const cwdReal = realpathSync(cwd)
  const unreadable = (rel: string, error: unknown): void => {
    if (onUnreadable === undefined) throw error
    onUnreadable(rel, error)
  }
  const walk = (rel: string, isRoot: boolean): void => {
    const abs = join(cwd, rel)
    if (isRoot) {
      let isDirectory: boolean
      try {
        isDirectory = statSync(abs).isDirectory()
      } catch (error) {
        // The gate was `existsSync`: every failure but a permission one is "not there".
        const code = errnoCodeOf(error)
        if (code !== 'EACCES' && code !== 'EPERM') return
        // Below a directory nothing may search: that directory is what is reported, once.
        return unreadable(nearestUnsearchable(cwd, abs) ?? rel, error)
      }
      // A root that is a regular file holds nothing.
      if (!isDirectory) return
    }
    const contained = containmentOf(cwdReal, abs)
    if (contained === 'outside') return
    if (contained !== 'inside') return unreadable(rel, contained.unreadable)
    if (isRoot && isInsideNestedCheckout(cwd, cwdReal, abs)) return
    let entries: Dirent[]
    try {
      entries = readdirSync(abs, { withFileTypes: true })
    } catch (error) {
      if (errnoCodeOf(error) === 'ENOENT' || errnoCodeOf(error) === 'ENOTDIR') return
      return unreadable(rel, error)
    }
    for (const entry of entries) {
      const childRel = `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        if (skipDir(entry.name) || isNestedWorktreeRoot(join(cwd, childRel))) continue
        walk(childRel, false)
      } else if (entry.isFile()) visit(childRel)
    }
  }
  for (const root of roots) walk(root, true)
}
