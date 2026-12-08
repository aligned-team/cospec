/**
 * The one place cospec takes the real path of something that may be a file (change
 * `hard-link-realpath`). On macOS, Bun can answer the real path of a file with more than one hard
 * link with another of its names, the one the kernel cached last: now and then while the machine
 * is busy with file-system work, and every time for a FIFO. Node, Bun on Linux, and the real path
 * of a directory (which has one name) were never seen to do it.
 *
 * So the runtime is asked first, by the call the caller made before, and its answer is kept unless
 * it is shown to be wrong. On any system but macOS, and for a directory or a file of one link, the
 * answer is returned untouched. For a file of several links on macOS, the answer is right when it
 * names, in the folder the path leads into, the entry on disk the path's last name opens. When it
 * does not, the helper returns that folder's real path joined with that entry's name as it is on
 * disk. The entry is found by its name, under JavaScript's case and Unicode folding, or, where
 * the volume folds as JavaScript does not (ß for SS, ﬁ for fi), as the one entry that is the file.
 * No entry is found where the folder cannot be listed, is larger than that search reads, or holds two
 * links of the file. There, when either name is not ASCII, an answer whose name in that folder is
 * this file is kept; any other answer is replaced by the folder joined with the name as the path
 * spells it. The folder is found by following the links at the end of the path by hand. A
 * relative link's text is walked one name at a time from the real path of the folder that holds
 * the link, as the kernel walks it, so no path is built longer than the kernel's own walk; an
 * absolute one is read as it is.
 *
 * Every failure is the runtime's own: the first call's errno is thrown as it was. The check after
 * it is total: whatever it throws, of any shape, the runtime's answer is returned, exactly as the
 * call alone returned it. A step that cannot be done keeps that answer too: the path changed
 * under it, a folder on its way cannot be resolved, or a link on it may not be read (mode 000,
 * which the kernel follows but `readlink` refuses), so the runtime's answer stands, right or
 * wrong, as it did before this helper. The cases the check cannot decide are listed in the
 * change's design (D1).
 */
import {
  type BigIntStats,
  lstatSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'

/** More links than any system follows in one path: macOS stops at 32, Linux at 40. */
const MAX_LINK_HOPS = 40

/**
 * `realpathSync`, and `.native` for its `.native` form, naming a file by the entry that reaches
 * it.
 */
export type RealPath = ((path: string) => string) & { native: (path: string) => string }

/**
 * The helper for `platform`: the runtime's own call anywhere but macOS, and on macOS that call
 * with its answer checked ({@link checked}). {@link realPathByName} is the one for this process;
 * a test builds the macOS one to run the check on any system. Nothing under `apps/cli/src` but
 * this module may call it (the read-site inventory's guard).
 */
export function realPathOn(platform: NodeJS.Platform): RealPath {
  if (platform !== 'darwin') {
    return Object.assign((path: string) => realpathSync(path), {
      native: (path: string) => realpathSync.native(path),
    })
  }
  return Object.assign((path: string) => checked(realpathSync(path), path, true), {
    native: (path: string) => checked(realpathSync.native(path), path, false),
  })
}

export const realPathByName: RealPath = realPathOn(process.platform)

/**
 * `answer`, the runtime's real path of `path`, unless it is shown to name the file `path` reaches
 * by another of its names. `folds`: the form that folds a `..` before it resolves anything.
 */
function checked(answer: string, path: string, folds: boolean): string {
  try {
    // Bun's `realpathSync` folds a `..` in the path it is given before it resolves anything, and
    // its `.native` form does not, so each answer is checked from the path that form resolves.
    return byName(answer, folds ? resolve(path) : path) ?? answer
  } catch {
    // Anything that stops the check, whatever its shape, keeps the runtime's answer: that is what
    // the call alone returned, so the check never adds a failure.
    return answer
  }
}

/**
 * The real path of the file `start` reaches, named by the entry that reaches it, when `answer` is
 * not that; undefined when `answer` is right, or when the path changed under the walk.
 */
function byName(answer: string, start: string): string | undefined {
  const file = statSync(start, { bigint: true })
  // A directory has one name, and a file of one link has no other: the answer is that name.
  if (file.isDirectory() || file.nlink <= 1n) return undefined
  const target = finalTarget(start)
  if (target === undefined || !sameFile(target.stats, file)) return undefined
  const folder = folderRealPath(dirname(target.at))
  if (folder === undefined) return undefined
  const name = basename(target.at)
  const entry = entryOpenedBy(folder, name, file)
  if (!sameFolder(dirname(answer), folder)) return join(folder, entry ?? name)
  // In the right folder, the runtime's spelling of it is kept: it is what the call answered.
  if (entry !== undefined) {
    return basename(answer) === entry ? undefined : join(dirname(answer), entry)
  }
  // No entry was read: the folder cannot be listed or is too large to search, or it holds two
  // links of the file and the path spells neither as JavaScript folds names. A name equal under
  // that folding opens the entry the path opens.
  const said = basename(answer)
  if (fold(said) === fold(name)) return undefined
  // Beyond ASCII, the volume may fold further (ß and SS), so it is asked: an answer whose name in
  // this folder is this file is kept. Two ASCII names that differ under JavaScript's folding are
  // two entries on any volume.
  if (!(isAscii(name) && isAscii(said)) && isFile(join(folder, said), file)) return undefined
  // Otherwise the answer names another entry: the path's own spelling replaces it.
  return join(dirname(answer), name)
}

/** Whether `name` is ASCII alone, which no volume folds further than {@link fold} does. */
function isAscii(name: string): boolean {
  for (let i = 0; i < name.length; i++) if (name.charCodeAt(i) > 0x7f) return false
  return true
}

/**
 * Where the links at the end of `start` lead, followed by hand, and what is there; undefined past
 * {@link MAX_LINK_HOPS}, more links than the runtime itself followed to answer, or where a link's
 * text cannot be walked.
 */
function finalTarget(start: string): { at: string; stats: BigIntStats } | undefined {
  const hops = { left: MAX_LINK_HOPS }
  let at: string | undefined = start
  while (at !== undefined) {
    const stats = lstatSync(at, { bigint: true })
    if (!stats.isSymbolicLink()) return { at, stats }
    if (--hops.left < 0) return undefined
    const target: string = readlinkSync(at)
    if (isAbsolute(target)) {
      at = target
      continue
    }
    const holder = folderRealPath(dirname(at))
    at = holder === undefined ? undefined : walk(holder, target, false, hops)
  }
  return undefined
}

/**
 * Where the link text `target` leads from `folder`, the real path of the folder holding the link,
 * walked one name at a time as the kernel walks it: a `.` is skipped, a `..` is the parent (exact,
 * `folder` having no link in it), a link on the way is followed, and the last name is left as it
 * is unless `followLast`. Undefined past `hops`, or where a name on the way is not a folder.
 */
function walk(
  folder: string,
  target: string,
  followLast: boolean,
  hops: { left: number },
): string | undefined {
  const names = target.split(sep)
  let at = isAbsolute(target) ? sep : folder
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!
    if (name === '' || name === '.') continue
    if (name === '..') {
      at = dirname(at)
      continue
    }
    const next = at === sep ? `${sep}${name}` : `${at}${sep}${name}`
    if (i === names.length - 1 && !followLast) return next
    const stats = lstatSync(next, { bigint: true })
    if (stats.isSymbolicLink()) {
      if (--hops.left < 0) return undefined
      const led = walk(at, readlinkSync(next), true, hops)
      if (led === undefined) return undefined
      at = led
    } else if (stats.isDirectory()) {
      at = next
    } else {
      return undefined
    }
  }
  return at
}

/**
 * The real path of the folder `dir`. The runtime's answer for a directory is never another name,
 * a directory having one. But Bun on macOS opens a folder to take its real path, so it refuses one
 * the process may search but not read (mode 111 or 311), though it resolves the files in it. Such
 * a folder is named as the kernel reaches it: through the link it is, or as the real path of the
 * folder holding it joined with its own entry there. Undefined where a link's text cannot be
 * walked.
 */
function folderRealPath(dir: string, depth = 0): string | undefined {
  try {
    return realpathSync.native(dir)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code
    const permission = code === 'EACCES' || code === 'EPERM'
    if (!permission || depth === MAX_LINK_HOPS || dirname(dir) === dir) throw error
  }
  const holder = dirname(dir)
  const stats = lstatSync(dir, { bigint: true })
  if (stats.isSymbolicLink()) {
    const target = readlinkSync(dir)
    if (isAbsolute(target)) return folderRealPath(target, depth + 1)
    const from = folderRealPath(holder, depth + 1)
    const next = from === undefined ? undefined : walk(from, target, false, { left: MAX_LINK_HOPS })
    return next === undefined ? undefined : folderRealPath(next, depth + 1)
  }
  const held = folderRealPath(holder, depth + 1)
  if (held === undefined) return undefined
  const name = basename(dir)
  // `held` has no link in it, so a `.` or `..` is read from it as the kernel reads it.
  if (name === '.' || name === '..') return join(held, name)
  return join(held, entryOpenedBy(held, name, stats) ?? name)
}

/**
 * The most entries {@link entryOpenedBy} reads one by one, each with an `lstat`. It does so only
 * where no entry equal to the name, exactly or under JavaScript's folding, is the file, which
 * at rest means the volume folded the name as JavaScript does not; the folders cospec resolves
 * files in hold tens of entries. A larger folder keeps the name as the path spells it, as before.
 */
const MAX_SCAN = 1024

/**
 * The entry of `folder` that `name` opens, spelled as it is on disk: `name` when the folder has an
 * entry of exactly that name; else the one entry equal to it under case and Unicode folding that
 * is `file` itself, which a case-insensitive volume opens under any such spelling; else, the
 * volume having folded the name as JavaScript does not (ß and SS), the one entry that is `file`
 * itself. A directory has one entry, so within that bound it is always found; two links of one
 * file in one folder are not told apart. Undefined when the folder cannot be listed (an errno),
 * has more than {@link MAX_SCAN} entries, or no one entry is `file`.
 */
function entryOpenedBy(folder: string, name: string, file: BigIntStats): string | undefined {
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch (error) {
    if (isErrno(error)) return undefined
    throw error
  }
  if (names.includes(name)) return name
  const folded = fold(name)
  let matches = names.filter((n) => fold(n) === folded && isFile(join(folder, n), file))
  if (matches.length === 0 && names.length <= MAX_SCAN) {
    matches = names.filter((n) => isFile(join(folder, n), file))
  }
  return matches.length === 1 ? matches[0] : undefined
}

/** A name as a case-insensitive volume compares it: decomposed, in lower case. */
function fold(name: string): string {
  return name.normalize('NFD').toLowerCase()
}

/**
 * Whether `error` is a failed system call: it carries a string errno `code`, whatever else it
 * has or lacks (Bun's `ENAMETOOLONG` has no `syscall`). A step with an answer of its own for one
 * takes it; anything else goes to {@link checked}, which keeps the runtime's answer.
 */
function isErrno(error: unknown): boolean {
  return typeof (error as { code?: unknown } | null)?.code === 'string'
}

function sameFile(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino
}

/** Whether `path` itself (not where a link there leads) is `file`; false when it cannot be read. */
function isFile(path: string, file: BigIntStats): boolean {
  try {
    return sameFile(lstatSync(path, { bigint: true }), file)
  } catch (error) {
    if (isErrno(error)) return false
    throw error
  }
}

/**
 * Whether `spelled`, the folder of the runtime's answer, is `folder`, a real path: the same string,
 * or as many names, each name that differs being that same folder on disk (device and inode) and
 * not a link to it. A folder has one entry in its parent, so a name the volume opens as that entry,
 * under any folding, is that folder. The runtime never answers through a link, so a folder spelled
 * through one is not its answer. False when a name on the way cannot be read.
 */
function sameFolder(spelled: string, folder: string): boolean {
  if (spelled === folder) return true
  const as = spelled.split(sep)
  const bs = folder.split(sep)
  if (as.length !== bs.length) return false
  for (let i = 1; i < as.length; i++) {
    if (as[i] === bs[i]) continue
    try {
      const a = lstatSync(as.slice(0, i + 1).join(sep), { bigint: true })
      const b = lstatSync(bs.slice(0, i + 1).join(sep), { bigint: true })
      if (a.isSymbolicLink() || !sameFile(a, b)) return false
    } catch (error) {
      if (isErrno(error)) return false
      throw error
    }
  }
  return true
}
