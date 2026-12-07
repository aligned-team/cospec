import {
  accessSync,
  constants,
  type Dirent,
  readdirSync,
  readFileSync,
  type Stats,
  statSync,
} from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

import { errnoMessage } from './errno.ts'

// The one definition of a read of a managed file that fails for an expected reason (design D1 of
// unreadable-managed-files). A file cospec cannot read is one file's failure, never a run that
// ends on a bare errno: every read of a managed or measured file goes through `readManaged`
// (or `statManaged` for a probe that needs only existence or a type), so a new read cannot
// answer an errno of its own.

/** The errnos that mean "nothing is there": the file, a parent directory, or a link loop (PR 6 refuses a loop where a write meets it). */
const ABSENT_ERRNOS: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR', 'ELOOP'])

/** The errnos that mean "something is there that cannot be read": a permission, a directory where the file belongs. */
const UNREADABLE_ERRNOS: ReadonlySet<string> = new Set(['EACCES', 'EPERM', 'EISDIR'])

/** An unreadable path: the errno's message, and the error itself for a caller that hands it to a recorder. */
interface Unreadable {
  state: 'unreadable'
  error: string
  cause: unknown
}

export type ManagedRead = { state: 'absent' } | { state: 'text'; text: string } | Unreadable

export type ManagedBytes = { state: 'absent' } | { state: 'bytes'; bytes: Buffer } | Unreadable

export type ManagedStat = { state: 'absent' } | { state: 'stat'; stats: Stats } | Unreadable

export type ManagedList = { state: 'absent' } | { state: 'entries'; entries: Dirent[] } | Unreadable

/** The errno code of a thrown error, when it carries one. */
export const errnoCodeOf = (error: unknown): string | undefined => {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' ? code : undefined
}

/**
 * How a read treats an errno outside the expected set. Strict (the default) rethrows it, as the
 * unguarded read it replaced did. An `existenceTest` read stands in for an `existsSync` gate,
 * which answered `false` to every failure, `ENAMETOOLONG` and `EIO` included: while looking for
 * the file such an errno means it is not there, so a run that answered then still does. A
 * permission failure is the one answer `existsSync` hid that is reported, and once the file is
 * there the read's own errors are strict again.
 */
export interface ReadOptions {
  existenceTest?: boolean
}

/** `existsSync`'s answer to everything but a permission failure, which the read goes on to report. */
function passesExistenceTest(abspath: string): boolean {
  try {
    statSync(abspath)
    return true
  } catch (error) {
    const code = errnoCodeOf(error)
    return code === 'EACCES' || code === 'EPERM'
  }
}

/**
 * The failure of a read as `absent` or `unreadable`, or a rethrow: only the errnos above are
 * expected, so an `ENAMETOOLONG`, an `EIO` or a non-errno error propagates as it always did.
 */
export function classify(error: unknown): { state: 'absent' } | Unreadable {
  const code = errnoCodeOf(error)
  if (code !== undefined && ABSENT_ERRNOS.has(code)) return { state: 'absent' }
  const message = errnoMessage(error)
  if (code !== undefined && UNREADABLE_ERRNOS.has(code) && message !== undefined) {
    return { state: 'unreadable', error: message, cause: error }
  }
  throw error
}

/**
 * Read `abspath` as UTF-8 text: `absent` for `ENOENT`, `ENOTDIR` and `ELOOP`, `unreadable` (with
 * the errno's message) for `EACCES`, `EPERM` and `EISDIR`, and every other failure rethrown.
 */
export function readManaged(abspath: string, options: ReadOptions = {}): ManagedRead {
  if (options.existenceTest === true && !passesExistenceTest(abspath)) return { state: 'absent' }
  try {
    return { state: 'text', text: readFileSync(abspath, 'utf8') }
  } catch (error) {
    return classify(error)
  }
}

/**
 * {@link readManaged} for a caller that decides from the bytes, not their lenient UTF-8 reading
 * (a legacy copy measured against its replacement, edit-aware-leftover-cleanup design R2).
 */
export function readManagedBytes(abspath: string, options: ReadOptions = {}): ManagedBytes {
  if (options.existenceTest === true && !passesExistenceTest(abspath)) return { state: 'absent' }
  try {
    return { state: 'bytes', bytes: readFileSync(abspath) }
  } catch (error) {
    return classify(error)
  }
}

/** `statSync` (links followed) answered as {@link readManaged} answers a read. */
export function statManaged(abspath: string, options: ReadOptions = {}): ManagedStat {
  try {
    return { state: 'stat', stats: statSync(abspath) }
  } catch (error) {
    if (options.existenceTest === true) {
      const code = errnoCodeOf(error)
      if (code !== 'EACCES' && code !== 'EPERM') return { state: 'absent' }
    }
    return classify(error)
  }
}

/** A directory's entries, answered as {@link readManaged} answers a read (`EISDIR` cannot happen; `ENOTDIR` is absence). */
export function listManaged(abspath: string): ManagedList {
  try {
    return { state: 'entries', entries: readdirSync(abspath, { withFileTypes: true }) }
  } catch (error) {
    return classify(error)
  }
}

/**
 * One file a run could not read. `blocks` says what the read was for: a read that decides what
 * a run writes or keeps (detection, the installed set, the marker, the manifest, the file being
 * measured) blocks cleanup as a failed write does; a read that only decides whether one file is
 * removed or moved is listed and blocks nothing (design D4).
 */
export interface ReadFailure {
  path: string
  error: string
  blocks: boolean
}

/**
 * The unreadable files of one run, deduped by path: the first reason wins, and a path read in
 * both roles counts in the stricter one. Collected by reads made outside `generate()`'s own
 * per-file isolation, then folded into the lists the receipts print.
 */
export class ReadFailures {
  private readonly byPath = new Map<string, ReadFailure>()
  private readonly unmeasuredByPath = new Map<string, string>()

  add(path: string, error: string, blocks = true): void {
    const prior = this.byPath.get(path)
    if (prior === undefined) this.byPath.set(path, { path, error, blocks })
    else if (blocks && !prior.blocks) prior.blocks = true
  }

  has(path: string): boolean {
    return this.byPath.has(path)
  }

  entries(): ReadFailure[] {
    return [...this.byPath.values()]
  }

  /**
   * Note a path the run could not measure (design D13): a directory nothing may search hides what
   * the run would have read below it. Not a failure: it blocks nothing and fails nothing, and is
   * told once as its own outcome. The first reason wins.
   */
  addUnmeasured(path: string, error: string): void {
    if (!this.unmeasuredByPath.has(path)) this.unmeasuredByPath.set(path, error)
  }

  unmeasured(): { path: string; error: string }[] {
    return [...this.unmeasuredByPath].map(([path, error]) => ({ path, error }))
  }

  /** Fold every entry of `other` in. */
  merge(other: ReadFailures): void {
    for (const f of other.entries()) this.add(f.path, f.error, f.blocks)
    for (const u of other.unmeasured()) this.addUnmeasured(u.path, u.error)
  }
}

/**
 * The text of `abspath`, or `undefined` when it is absent or cannot be read; an unreadable file
 * is recorded in `reads` against `shown` (the path a report names), in the role `blocks` says.
 */
export function readManagedText(
  abspath: string,
  shown: string,
  reads: ReadFailures | undefined,
  blocks: boolean,
): string | undefined {
  const read = readManaged(abspath)
  if (read.state === 'text') return read.text
  if (read.state === 'unreadable') reads?.add(shown, read.error, blocks)
  return undefined
}

/**
 * The nearest directory on the way from `root` down to `abspath` this process may not search
 * (`root`-relative, `/`-joined), or undefined when every one can be. A file below it cannot be
 * told from a missing one; it is reported only where a manifest entry names a file below it.
 */
export function nearestUnsearchable(root: string, abspath: string): string | undefined {
  const rel = relative(root, abspath)
  if (rel === '' || rel.startsWith('..')) return undefined
  const dirs: string[] = []
  for (let dir = dirname(abspath); dir !== root && dir !== dirname(dir); dir = dirname(dir)) {
    dirs.unshift(dir)
  }
  for (const dir of [root, ...dirs]) {
    try {
      // Only a directory can be unsearchable: a regular file in the way has no search bit to lack.
      if (!statSync(dir).isDirectory()) return undefined
      accessSync(dir, constants.X_OK)
    } catch (error) {
      const code = errnoCodeOf(error)
      if (code === 'EACCES' || code === 'EPERM') {
        return relative(root, dir).split(sep).join('/') || '.'
      }
      // Nothing there to search: an absence, not an unsearchable directory.
      if (code !== undefined && ABSENT_ERRNOS.has(code)) return undefined
      throw error
    }
  }
  return undefined
}

/**
 * The directory above `abspath` that nothing may search, with the errno a stat of the file gets
 * through it, or undefined when every directory from `root` down can be searched. For a check
 * that compares what is on disk with what canon names (`doctor`): a file canon names that sits
 * below such a directory is neither missing nor current, so it is told as the directory that
 * cannot be read. The path is absolute, so a caller shows it as its report names paths.
 */
export function unsearchableFailure(
  root: string,
  abspath: string,
): { path: string; error: string } | undefined {
  // Asked about a file nothing has failed to read, so a path whose directories cannot even be
  // examined (an over-long link) is, as for an existence test, not there.
  let above: string | undefined
  try {
    above = nearestUnsearchable(root, abspath)
  } catch (error) {
    if (errnoCodeOf(error) === undefined) throw error
    return undefined
  }
  if (above === undefined) return undefined
  const stat = statManaged(abspath, { existenceTest: true })
  return stat.state === 'unreadable' ? { path: join(root, above), error: stat.error } : undefined
}

/**
 * A path a directory above it hides: nothing may search that directory, so the path cannot be told
 * from a missing one, and it is neither "there" nor "absent" (design D13). `dir` is the directory as
 * the caller shows paths, `error` the errno a stat of the path got through it.
 */
export interface Unmeasured {
  state: 'unmeasured'
  dir: string
  error: string
}

/** What an evidence read answers: a {@link ManagedRead}, or that the file could not be measured. */
export type EvidenceRead = ManagedRead | Unmeasured

/**
 * The {@link Unmeasured} answer for `abspath`, which a stat failed for lack of permission: the
 * nearest directory from `root` down that nothing may search, or, when none can be named (an ACL
 * that denies the stat some other way), the path itself.
 */
function unmeasuredAt(
  root: string,
  abspath: string,
  error: string,
  show: ((abspath: string) => string) | undefined,
): Unmeasured {
  const above = nearestUnsearchable(root, abspath)
  const dir = above === undefined ? abspath : join(root, above)
  return {
    state: 'unmeasured',
    dir: show?.(dir) ?? relative(root, dir).split(sep).join('/'),
    error,
  }
}

/**
 * Read a file whose presence is evidence (a skill, a command): as {@link readManaged}, except that
 * a failure caused by a directory above the file that nothing may search is not the file's. Such a
 * file answers `unmeasured`, never `absent` and never there, whatever the directory is called: a
 * directory proves nothing about what is below it, since nothing written from that guess could be
 * checked (design D13). The caller decides whether to tell it. An unreadable file itself is there
 * (it exists at a path only cospec's generate writes) and is recorded in `reads` against `shown`.
 * `show` names the directory of an `unmeasured` answer as the caller names paths (default:
 * `root`-relative).
 */
export function readEvidence(
  root: string,
  abspath: string,
  shown: string,
  reads: ReadFailures | undefined,
  options: { blocks?: boolean; show?: (abspath: string) => string } = {},
): EvidenceRead {
  const read = readManaged(abspath, { existenceTest: true })
  if (read.state !== 'unreadable') return read
  if (nearestUnsearchable(root, abspath) === undefined) {
    reads?.add(shown, read.error, options.blocks ?? true)
    return read
  }
  return unmeasuredAt(root, abspath, read.error, options.show)
}

/**
 * {@link statManaged} for a path whose existence is evidence (a tracked command, a rules file),
 * answered as {@link readEvidence} answers a read: a stat that fails for a permission is
 * `unmeasured`, and nothing is recorded.
 */
export function statEvidence(
  root: string,
  abspath: string,
  options: { show?: (abspath: string) => string } = {},
): ManagedStat | Unmeasured {
  const stat = statManaged(abspath, { existenceTest: true })
  if (stat.state !== 'unreadable') return stat
  return unmeasuredAt(root, abspath, stat.error, options.show)
}
