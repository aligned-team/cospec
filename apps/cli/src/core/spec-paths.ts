/**
 * Shared spec-path discovery, ported from openspec's `src/utils/spec-discovery.ts`
 * (1.6.0 #1353) and kept synchronous to match the rest of cospec's core.
 *
 * Two layouts are in play: the flat `specs/<capability>/spec.md` and the nested
 * `specs/<area>/<capability>/spec.md` openspec grew in 1.6.0. Anything that
 * derives a capability from the *first* path segment mis-buckets the nested
 * layout under the area, which silently turns both hard archive gates
 * (verification-incomplete, scenario-preservation) into no-ops for those specs.
 */
import { lstatSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { realPathByName } from './real-path.ts'

export interface DiscoveredSpec {
  /**
   * Spec id relative to the specs root, always forward-slash separated
   * (e.g. `web` or `platform/session-layout`).
   */
  id: string
  /** Path to the `spec.md` file; absolute when the specs root is absolute. */
  specFile: string
  /**
   * The errno code that kept a regular `spec.md` from being resolved, set only
   * under `reportUnreadable` (Bun's `realpath` opens the file, so a mode-000
   * spec fails confinement before it is ever read).
   */
  unreadable?: string
}

function errorCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | undefined)?.code
}

function isPathWithin(allowedDirectory: string, targetPath: string): boolean {
  const rel = relative(allowedDirectory, targetPath)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/**
 * Absolute canonical form of a path whose tail may not exist yet: realpath the
 * nearest existing ancestor and re-append the missing segments. A *dangling*
 * symlink cannot be proven confined, so it fails loudly rather than resolving
 * to its own literal path.
 */
function canonicalize(targetPath: string): string {
  let existing = resolve(targetPath)
  const missing: string[] = []
  for (;;) {
    try {
      // lstat first: it distinguishes a missing path from a dangling symlink,
      // which realpath reports as ENOENT either way.
      lstatSync(existing)
      return resolve(realPathByName(existing), ...missing)
    } catch (err) {
      if (errorCode(err) !== 'ENOENT') throw err
      let dangling = false
      try {
        dangling = lstatSync(existing).isSymbolicLink()
      } catch (lstatErr) {
        if (errorCode(lstatErr) !== 'ENOENT') throw lstatErr
      }
      if (dangling)
        throw new Error(`Cannot verify dangling symbolic link: ${existing}`, { cause: err })
      const parent = dirname(existing)
      if (parent === existing)
        throw new Error(`Cannot resolve an existing parent for ${targetPath}`, { cause: err })
      missing.unshift(basename(existing))
      existing = parent
    }
  }
}

/**
 * Refuse a target that leaves `allowedDirectory`, including through a symlink
 * in the target itself or in any of its parents.
 */
export function assertPathWithin(allowedDirectory: string, targetPath: string): void {
  const resolvedDir = resolve(allowedDirectory)
  const resolvedTarget = resolve(targetPath)
  if (!isPathWithin(resolvedDir, resolvedTarget))
    throw new Error(`Path is outside the allowed directory: ${targetPath}`)
  if (!isPathWithin(canonicalize(resolvedDir), canonicalize(resolvedTarget)))
    throw new Error(`Path is outside the allowed directory: ${targetPath}`)
}

/**
 * The binary's `findProjectRoot` (`utils/spec-path-containment.js`): the project a
 * specs root belongs to — the parent of the `openspec` directory whose child on the
 * way down is `specs` or `changes` — or `null` when it cannot be named (a store
 * given by path), where containment stays at the specs root.
 */
function findProjectRoot(specsRoot: string): string | null {
  let current = resolve(specsRoot)
  let below: string | null = null
  for (;;) {
    const parent = dirname(current)
    if (parent === current) return null
    if (basename(current) === 'openspec' && (below === 'specs' || below === 'changes'))
      return parent
    below = basename(current)
    current = parent
  }
}

/** Path-segment containment on the paths as written, without resolving links. */
function isLexicallyWithin(allowedDirectory: string, targetPath: string): boolean {
  return isPathWithin(resolve(allowedDirectory), resolve(targetPath))
}

/**
 * The binary's `assertLinkedSpecFileInProject`: a `spec.md` that is itself a link
 * may point anywhere inside the project (beside the docs it belongs to), never
 * outside it. `outsideError` is rethrown for a file that is not a link at all.
 */
function assertLinkedSpecFileInProject(
  root: string,
  specFile: string,
  outsideError: unknown,
): void {
  const projectRoot = findProjectRoot(root)
  if (projectRoot === null) throw outsideError
  const resolvedFile = resolve(specFile)
  let isLink = false
  try {
    isLink = lstatSync(resolvedFile).isSymbolicLink()
  } catch {
    // The binary's bare `catch`: an unreadable entry is not a link.
    isLink = false
  }
  if (!isLink) throw outsideError
  // Only where the link points is the project's choice; the directory holding it
  // must still be reached from inside the root.
  assertPathWithin(root, dirname(resolvedFile))
  // Canonicalizes through the link: a target outside the project is refused, and
  // a dangling link, which cannot be proven contained, fails loudly.
  assertPathWithin(projectRoot, resolvedFile)
}

/**
 * The binary's `assertSpecFileWithin`: a `spec.md` under a trust root already
 * established for it — inside the root, or a link out of it that stays inside the
 * project. Used to recheck a path right before it is read or written, so a
 * capability directory swapped for a link since discovery is refused.
 */
export function assertSpecFileWithin(root: string, specFile: string): void {
  try {
    assertPathWithin(root, specFile)
  } catch (err) {
    assertLinkedSpecFileInProject(root, specFile, err)
  }
}

/**
 * The binary's `assertDiscoveredSpecFile`: containment for a `spec.md` as it is
 * discovered, where the capability directory may deliberately be a link into
 * another repository and is then the file's own trust root.
 */
export function assertDiscoveredSpecFile(specsRoot: string, specFile: string): void {
  const capabilityDir = dirname(resolve(specFile))
  try {
    assertPathWithin(specsRoot, specFile)
    return
  } catch (err) {
    // The capability directory is the file's own trust root only while it is
    // addressed from inside the specs root: a `..` out of the root is not.
    if (isLexicallyWithin(specsRoot, capabilityDir)) {
      try {
        assertPathWithin(capabilityDir, specFile)
        return
      } catch {
        // Not a file of its own capability either; the link rule decides.
      }
    }
    assertLinkedSpecFileInProject(specsRoot, specFile, err)
  }
}

/**
 * Every `spec.md` under a specs root, flat and nested layouts alike, sorted by id.
 *
 * - Dot-directories are skipped and symlinked *directories* are not followed.
 * - A symlinked `spec.md` IS resolved — the artifact graph's globs count it as
 *   content, so dropping it here would lose the delta on archive. It may point
 *   anywhere inside the project (`assertDiscoveredSpecFile`); one resolving
 *   outside the project is refused, and a dangling link is skipped.
 * - A `spec.md` sitting directly in the root is ignored: specs live in a
 *   capability folder, and openspec 1.7.0 blocks the root-level form outright.
 * - A missing root (ENOENT) yields an empty list, but any other read failure
 *   (EACCES, EIO, …) is thrown rather than swallowed: this feeds the archive
 *   merge path, where silently dropping an unreadable capability would recreate
 *   the data-loss class #1353 closed.
 * - `reportUnreadable` (validate only) lists a regular `spec.md` whose
 *   resolution fails with an errno as `unreadable`, never dropped: it is a
 *   real file in a walked (never linked) directory, so it is still confined,
 *   and the caller reports it without reading it.
 */
export function discoverSpecFiles(
  specsRoot: string,
  opts: { reportUnreadable?: boolean } = {},
): DiscoveredSpec[] {
  const results: DiscoveredSpec[] = []
  const walk = (dir: string, segments: string[]): void => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return
      throw err
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      if (entry.isDirectory()) {
        walk(join(dir, entry.name), [...segments, entry.name])
        continue
      }
      if (entry.name !== 'spec.md' || segments.length === 0) continue
      const specFile = join(dir, entry.name)
      if (entry.isFile()) {
        try {
          assertDiscoveredSpecFile(specsRoot, specFile)
        } catch (err) {
          const code = errorCode(err)
          if (opts.reportUnreadable !== true || code === undefined || code === 'ENOENT') throw err
          results.push({ id: segments.join('/'), specFile, unreadable: code })
          continue
        }
        results.push({ id: segments.join('/'), specFile })
      } else if (entry.isSymbolicLink()) {
        let target
        try {
          target = statSync(specFile)
        } catch (err) {
          // A dangling link is not content; anything else fails loudly.
          if (errorCode(err) !== 'ENOENT') throw err
          continue
        }
        if (!target.isFile()) continue
        assertDiscoveredSpecFile(specsRoot, specFile)
        results.push({ id: segments.join('/'), specFile })
      }
    }
  }
  walk(specsRoot, [])
  // Plain code-point comparison, not localeCompare: the latter follows the
  // process's ICU locale, so ordering would vary by OS/CI.
  return results.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * Is this path a change-side delta file at all?
 *
 * Both openspec's change-side delta parser and cospec's own living-side
 * `discoverSpecFiles` above only ever read files literally named `spec.md`. Any
 * other markdown an author keeps beside a delta (a `README.md`, `notes.md`, a
 * `spec-old.md` backup) is invisible to `openspec validate` and to
 * `openspec archive`'s merge, so cospec must not parse it as delta content
 * either: doing so fed phantom ops into both hard archive gates, which could
 * refuse — or falsely report an invariant breach on — an archive openspec would
 * have completed cleanly.
 *
 * `relPath` may be a full relative path or a bare file name; either separator
 * is accepted, matching `capabilityForDeltaFile` below.
 */
export function isDeltaSpecFile(relPath: string): boolean {
  const segments = relPath.split(/[\\/]/).filter((s) => s !== '' && s !== '.')
  return segments.at(-1) === 'spec.md'
}

/**
 * The `spec.md` the merge path reads instead of `relPath` — openspec's
 * `findUnreadDeltaFiles` `expected` field (`src/utils/spec-discovery.ts`,
 * 1.13.1), prefixed with `specs/` the way cospec reports change-relative paths.
 *
 * A file inside a capability folder points at that folder's `spec.md`
 * (`specs/widgets/notes.md` → `specs/widgets/spec.md`); a file directly under
 * `specs/` names the capability after itself (`specs/user-auth.md` →
 * `specs/user-auth/spec.md`), because that is the capability its author meant.
 *
 * `relPath` is relative to the change directory (either separator accepted).
 */
export function unreadDeltaExpectation(relPath: string): string {
  const segments = relPath.split(/[\\/]/).filter((s) => s !== '' && s !== '.')
  const dirs = segments.slice(1, -1)
  if (dirs.length > 0) return `specs/${dirs.join('/')}/spec.md`
  const file = segments.at(-1) ?? ''
  return `specs/${file.replace(/\.md$/i, '')}/spec.md`
}

/**
 * Capability path a change-side delta file belongs to — the directory chain
 * between `specs/` and the file, joined with `/`.
 *
 * `specs/web/spec.md` is `web`; `specs/platform/session-layout/spec.md` is
 * `platform/session-layout`, **not** `platform` (the first-segment bug this
 * replaces) and **not** `session-layout`. The full path is the capability's
 * identity everywhere it matters: it is the id openspec's own
 * `discoverSpecFiles`/change parser use, and it is where archive merges the
 * delta — `openspec/specs/platform/session-layout/spec.md`. A leaf-only name
 * would point every living-spec lookup and both hard archive gates at a path
 * that does not exist.
 *
 * `relPath` is relative to the change directory (either separator accepted).
 * Returns `undefined` when the path is not under `specs/` or sits directly in
 * `specs/` (a root-level `specs/spec.md` has no capability at all — callers
 * raise the error rather than inventing one).
 */
export function capabilityForDeltaFile(relPath: string): string | undefined {
  const segments = relPath.split(/[\\/]/).filter((s) => s !== '' && s !== '.')
  if (segments.length < 3 || segments[0] !== 'specs') return undefined
  // A traversal segment makes the capability path meaningless; refuse rather
  // than derive one from a path that escapes the change's specs tree.
  if (segments.includes('..')) return undefined
  return segments.slice(1, -1).join('/')
}
