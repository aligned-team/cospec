// The one module that removes another tool's (OpenSpec's) files: a leftover file, the OpenSpec
// block of a root config file, a legacy copy a move found redundant, and the folders they leave
// empty. A caller hands over a target and the rule that proves it removable, never a verdict:
// right before each delete the target is re-located, re-read from a handle that does not follow a
// link, re-proved from those bytes (`removalProof`), and re-checked for containment and identity,
// so neither a wrong classification nor a change since the scan can delete what is not release
// output.
//
// Outcomes: `deleted`; `kept` (`changed-during-run`) when the target is no longer what the proof
// needs or no longer the file that was read; `gone` when it vanished; `failed` with the message
// `update`'s `failureRecorder` would record, for a containment refusal or a permission or
// path-type errno. Anything else propagates.

import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'

import { isolatedWriteFailure } from '../core/errno.ts'
import { realPathByName } from '../core/real-path.ts'
import { HARNESS_TABLE, type HarnessAdapter, legacyCommandDirs, SKILL_FILE } from './adapters.ts'
import { rowGlobalPromptDir } from './global-prompts.ts'
import { homeSkillsDir } from './home-root.ts'
import {
  type Leftover,
  linkLeadingHere,
  removalProof,
  SHARED_ROOT_MARKER,
} from './leftover-classify.ts'
import {
  type ConfigFileNames,
  configFileNames,
  LEGACY_CONFIG_FILES,
  removeMarkerBlock,
} from './legacy-config-blocks.ts'
import { decodeGenerated, isRedundantCopy, isReleasedPath } from './released-output.ts'
import {
  assertInsideProject,
  assertNoLinkLoop,
  isInsideNestedCheckout,
  LinkLoopError,
  OutsideProjectError,
  reachesWithoutLink,
  resolvesInsideProject,
} from './scan-walk.ts'

export type RemovalOutcome =
  | { outcome: 'deleted' }
  | { outcome: 'kept'; reason: 'changed-during-run' }
  | { outcome: 'gone' }
  | { outcome: 'failed'; error: string }

/** Test seams: run between the checks, where another process could change the file. */
export interface RemovalSeams {
  beforeRead?: (abs: string) => void
  beforeUnlink?: (abs: string) => void
  beforeRmdir?: (abs: string) => void
}

export interface RemovalContext {
  /** What this run wrote: repo-relative project paths and absolute home paths. */
  emitted: ReadonlySet<string>
  /** Where a row's global prompts resolve (`CODEX_HOME`); `process.env` when absent. */
  env?: NodeJS.ProcessEnv
  /** Test seam for rows the shipped table does not carry. */
  table?: readonly HarnessAdapter[]
  seams?: RemovalSeams
}

const DELETED: RemovalOutcome = { outcome: 'deleted' }
const CHANGED: RemovalOutcome = { outcome: 'kept', reason: 'changed-during-run' }
const GONE: RemovalOutcome = { outcome: 'gone' }
const failed = (error: string): RemovalOutcome => ({ outcome: 'failed', error })

// `O_NOFOLLOW` makes opening a link fail with `ELOOP` (Windows has none; the leaf `lstat` that
// precedes every open refuses a link there). `O_NONBLOCK` keeps opening a FIFO from waiting for a
// writer; the `fstat` that follows refuses anything but a regular file.
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0
const NON_BLOCK = constants.O_NONBLOCK ?? 0
const READ_NO_FOLLOW = constants.O_RDONLY | NO_FOLLOW | NON_BLOCK
const READ_FOLLOW = constants.O_RDONLY | NON_BLOCK
const READ_WRITE_FOLLOW = constants.O_RDWR | NON_BLOCK

/** Where in a removal an error arose; it decides what the error means. */
export type RemovalStage = 'locate' | 'open' | 'read' | 'recheck' | 'unlink' | 'write'

/** The decided outcome, thrown past the remaining steps. */
class Settled extends Error {
  constructor(readonly result: RemovalOutcome) {
    super(result.outcome)
  }
}

const keep = (): never => {
  throw new Settled(CHANGED)
}

const errnoCode = (error: unknown): unknown => (error as NodeJS.ErrnoException | undefined)?.code

/**
 * What an error at `stage` of removing `shown` means, the one table every removal goes by:
 *
 * - a containment refusal (`OutsideProjectError`, `LinkLoopError`) is `failed`, as PR 6's
 *   `failureRecorder` records it;
 * - `ENOENT` is `gone`;
 * - `ELOOP` while locating is the link-loop refusal; later it means the leaf or a folder became a
 *   link after it was checked: `kept`;
 * - `ENXIO`/`EOPNOTSUPP` when opening means the leaf became a socket or device, which is not a
 *   regular file: `kept`;
 * - any other errno `isolatedWriteFailure` classifies (`EACCES`, `EPERM`, `EROFS`, `EISDIR`,
 *   `ENOTDIR`) is `failed` with its message;
 * - anything else is thrown.
 */
export function removalErrorOutcome(
  stage: RemovalStage,
  error: unknown,
  shown: string,
): RemovalOutcome {
  if (error instanceof Settled) return error.result
  if (error instanceof OutsideProjectError) return failed(error.message)
  const code = errnoCode(error)
  if (code === 'ENOENT') return GONE
  if (code === 'ELOOP')
    return stage === 'locate' ? failed(new LinkLoopError(shown).message) : CHANGED
  if ((code === 'ENXIO' || code === 'EOPNOTSUPP') && stage === 'open') return CHANGED
  const message = isolatedWriteFailure(error)
  if (message !== undefined) return failed(message)
  throw error
}

/** Run one step, turning what it throws into the outcome {@link removalErrorOutcome} decides. */
function at<T>(stage: RemovalStage, shown: string, op: () => T): T {
  try {
    return op()
  } catch (error) {
    if (error instanceof Settled) throw error
    throw new Settled(removalErrorOutcome(stage, error, shown))
  }
}

function settle(run: () => RemovalOutcome): RemovalOutcome {
  try {
    return run()
  } catch (error) {
    if (error instanceof Settled) return error.result
    throw error
  }
}

/** The same file, unchanged since `before` was taken: identity, size and both change times. */
function unchanged(before: BigIntStats, now: BigIntStats): boolean {
  return (
    now.isFile() &&
    now.dev === before.dev &&
    now.ino === before.ino &&
    now.size === before.size &&
    now.mtimeNs === before.mtimeNs &&
    now.ctimeNs === before.ctimeNs
  )
}

interface Read {
  bytes: Uint8Array
  stat: BigIntStats
}

/** The bytes of the regular file at `abs`, read from one handle, and that handle's `fstat`. */
function readHandle(abs: string, shown: string, flags: number): Read {
  const fd = at('open', shown, () => openSync(abs, flags))
  try {
    const stat = at('read', shown, () => fstatSync(fd, { bigint: true }))
    if (!stat.isFile()) keep()
    return { bytes: at('read', shown, () => readFileSync(fd)), stat }
  } finally {
    closeSync(fd)
  }
}

/** A project-relative path that stays below the project by its spelling alone. */
function wellFormedRelpath(relpath: string): boolean {
  return (
    relpath !== '' &&
    !isAbsolute(relpath) &&
    !relpath.includes('\\') &&
    relpath.split('/').every((s) => s !== '' && s !== '.' && s !== '..')
  )
}

/** Throws a refusal unless `abs` resolves inside the project; keeps it when in a nested checkout. */
function containProject(cwd: string, abs: string): void {
  assertInsideProject(cwd, abs)
  if (isInsideNestedCheckout(cwd, realpathSync(cwd), abs)) keep()
}

/** Whether an `openspec-*` skill is still under `.agents/skills`, by what is on disk now. */
function sharedSkillsLeft(cwd: string): boolean {
  const root = join(cwd, dirname(SHARED_ROOT_MARKER))
  /** Whether `probe` finds something; a missing path is nothing, any other error is thrown. */
  const found = (probe: () => unknown): boolean => {
    try {
      probe()
      return true
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') return false
      throw error
    }
  }
  let names: string[] = []
  if (!found(() => (names = readdirSync(root)))) return false
  // Anything at `<skill>/SKILL.md`, a link or a folder included, keeps the marker: a skill whose
  // shape cannot be judged is not proof that none is left.
  return names.some(
    (name) => name.startsWith('openspec-') && found(() => lstatSync(join(root, name, SKILL_FILE))),
  )
}

interface Located {
  abs: string
  shown: string
  /** Throws a refusal, or keeps the target, when it no longer sits where its rule allows. */
  contain: () => void
}

const PROJECT_RULES = new Set<Leftover['rule']>([
  'released-file',
  'openspec-agents',
  'shared-root-marker',
  'config-block',
])

/** Where `target` may be removed from, or the refusal when its path or scope does not fit. */
function locate(cwd: string, target: Leftover, ctx: RemovalContext): Located | RemovalOutcome {
  const table: readonly HarnessAdapter[] = ctx.table ?? HARNESS_TABLE
  if (PROJECT_RULES.has(target.rule)) {
    if (target.scope !== 'project' || !wellFormedRelpath(target.path)) {
      return failed(new OutsideProjectError(target.path).message)
    }
    const abs = join(cwd, target.path)
    return {
      abs,
      shown: target.path,
      contain: () => {
        containProject(cwd, abs)
        // The binary removes this one file of `openspec/` only when no link is on the way.
        if (target.rule === 'openspec-agents' && !reachesWithoutLink(cwd, target.path)) keep()
      },
    }
  }
  const abs = resolve(target.path)
  const row = table.find((r) => r.id === target.row)
  let fits: boolean
  if (target.scope !== 'home' || !isAbsolute(target.path) || row === undefined) fits = false
  else if (target.rule === 'home-skill') {
    const dir = homeSkillsDir(row)
    fits =
      dir !== undefined &&
      basename(abs) === SKILL_FILE &&
      basename(dirname(abs)).startsWith('openspec-') &&
      dirname(dirname(abs)) === resolve(dir)
  } else {
    const dir = rowGlobalPromptDir(row, ctx.env ?? process.env)
    const name = basename(abs)
    fits = dir !== undefined && dirname(abs) === dir && /^opsx-.+\.md$/.test(name)
  }
  if (!fits) {
    return failed(
      new OutsideProjectError(
        target.path,
        'is not an OpenSpec file cospec removes outside this project',
      ).message,
    )
  }
  // Outside the project by design: where it resolves is not judged, but a loop is refused.
  return { abs, shown: target.path, contain: () => assertNoLinkLoop(abs, target.path) }
}

/**
 * Removes one leftover file (or strips one root config file's block) when, read right now, it is
 * still exactly what its rule proves removable, inside its allowed location, and the same file at
 * the moment of the delete.
 */
export function removeLeftover(cwd: string, target: Leftover, ctx: RemovalContext): RemovalOutcome {
  if (target.rule === 'config-block') {
    return target.scope === 'project'
      ? stripReleasedBlock(cwd, target.path, ctx.seams)
      : failed(new OutsideProjectError(target.path).message)
  }
  const where = locate(cwd, target, ctx)
  if ('outcome' in where) return where
  const { abs, shown, contain } = where
  const seams = ctx.seams ?? {}
  return settle(() => {
    // The scan lists only regular files: a link here, wherever it points, is a change.
    if (!at('locate', shown, () => lstatSync(abs)).isFile()) keep()
    at('locate', shown, contain)
    seams.beforeRead?.(abs)
    const read = readHandle(abs, shown, READ_NO_FOLLOW)
    const skillsLeft =
      target.rule === 'shared-root-marker'
        ? at('read', shown, () => sharedSkillsLeft(cwd))
        : undefined
    const proven = removalProof(target, read.bytes, {
      emitted: ctx.emitted,
      sharedSkillsLeft: skillsLeft,
      table: ctx.table,
    })
    if (!proven) keep()
    seams.beforeUnlink?.(abs)
    at('recheck', shown, contain)
    // A link on the path of the file's legacy-move destination that leads to it (the classifier's
    // own question, under either name): deleting the file would take what the link leads to. A
    // loop or a folder that cannot be looked into on that path throws, and the table decides.
    if (
      target.rule === 'released-file' &&
      at('recheck', shown, () => linkLeadingHere(cwd, target.path, ctx.table)) !== undefined
    ) {
      keep()
    }
    const now = at('recheck', shown, () => lstatSync(abs, { bigint: true }))
    if (!unchanged(read.stat, now)) keep()
    at('unlink', shown, () => unlinkSync(abs))
    return DELETED
  })
}

/** How the refusal of a root config file with a hard link cospec was not handed ends. */
const OTHER_LINK_REASON = 'has another hard link, which may be outside the project'

/**
 * Writes `relpath` (one of the root config files) back without its OpenSpec block when the block
 * is, read right now, one a release wrote. A link to a file inside the project is followed, as
 * the binary's cleanup follows it; the file is never deleted, and it is written in place through
 * the handle it was proved unchanged on, so a file that vanished is not recreated. Written in
 * place, the file changes under every hard link it has, so one with more hard links than the
 * `links` names of it the caller strips together (another may sit outside the project, where the
 * real path of this one cannot show it) is refused, as a link out of the project is; the binary
 * writes through it.
 */
export function stripReleasedBlock(
  cwd: string,
  relpath: string,
  seams: RemovalSeams = {},
  links = 1,
): RemovalOutcome {
  if (!wellFormedRelpath(relpath)) return failed(new OutsideProjectError(relpath).message)
  if (!LEGACY_CONFIG_FILES.includes(relpath)) return CHANGED
  const abs = join(cwd, relpath)
  const target: Leftover = { scope: 'project', path: relpath, kind: 'block', rule: 'config-block' }
  return settle(() => {
    if (!at('locate', relpath, () => statSync(abs)).isFile()) keep()
    at('locate', relpath, () => containProject(cwd, abs))
    seams.beforeRead?.(abs)
    const read = readHandle(abs, relpath, READ_FOLLOW)
    if (read.stat.nlink > BigInt(links)) {
      throw new Settled(failed(new OutsideProjectError(relpath, OTHER_LINK_REASON).message))
    }
    if (!removalProof(target, read.bytes, { emitted: new Set() })) keep()
    const text = decodeGenerated(read.bytes)!
    const stripped = removeMarkerBlock(text)
    if (stripped === text) keep()
    seams.beforeUnlink?.(abs)
    at('recheck', relpath, () => containProject(cwd, abs))
    const fd = at('write', relpath, () => openSync(abs, READ_WRITE_FOLLOW))
    try {
      const now = at('write', relpath, () => fstatSync(fd, { bigint: true }))
      if (!unchanged(read.stat, now)) keep()
      const out = Buffer.from(stripped, 'utf8')
      at('write', relpath, () => {
        for (let done = 0; done < out.length;) {
          done += writeSync(fd, out, done, out.length - done, done)
        }
        ftruncateSync(fd, out.length)
      })
    } finally {
      closeSync(fd)
    }
    return DELETED
  })
}

/**
 * {@link stripReleasedBlock} for each root config file in `relpaths`, once per file: the names of
 * one file (`CLAUDE.md -> AGENTS.md`, or two hard links in the project) share one strip, made
 * through the first of them, and every name gets that one outcome. A second strip would find the
 * block already gone and call the file changed during the run.
 */
export function stripReleasedBlocks(
  cwd: string,
  relpaths: readonly string[],
  seams: RemovalSeams = {},
): Map<string, RemovalOutcome> {
  const groups: ConfigFileNames[] = [
    ...configFileNames(cwd, relpaths.filter(wellFormedRelpath)),
    ...relpaths
      .filter((relpath) => !wellFormedRelpath(relpath))
      .map((relpath) => ({ names: [relpath], links: 1, nlink: undefined })),
  ]
  const out = new Map<string, RemovalOutcome>()
  for (const { names, links } of groups) {
    // A name an errno kept from being looked at stands alone: its strip meets the same error and
    // reports it, or throws what it does not recognise.
    const outcome = stripReleasedBlock(cwd, names[0]!, seams, links)
    for (const name of names) out.set(name, outcome)
  }
  return out
}

/**
 * Deletes the legacy copy `from` (a released path) when, read right now, it is byte for byte, or
 * as the same generated skill, the copy at `to`, and the two are distinct files: the redundant
 * half of a legacy-root move. Both paths are project-relative.
 */
export function dropLegacyCopy(
  cwd: string,
  from: string,
  to: string,
  seams: RemovalSeams = {},
): RemovalOutcome {
  for (const relpath of [from, to]) {
    if (!wellFormedRelpath(relpath)) return failed(new OutsideProjectError(relpath).message)
  }
  if (!isReleasedPath(from)) return CHANGED
  const fromAbs = join(cwd, from)
  const toAbs = join(cwd, to)
  // A step on the copy that stays: when it is missing, or a link stands where it was, `from` is no
  // longer redundant and is kept, never reported gone.
  const replacement = <T>(stage: RemovalStage, op: () => T): T => {
    try {
      return op()
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') keep()
      const result = removalErrorOutcome(stage, error, to)
      throw new Settled(result.outcome === 'gone' ? CHANGED : result)
    }
  }
  const containBoth = (stage: RemovalStage): void => {
    at(stage, from, () => containProject(cwd, fromAbs))
    replacement(stage, () => containProject(cwd, toAbs))
  }
  return settle(() => {
    if (!at('locate', from, () => lstatSync(fromAbs)).isFile()) keep()
    containBoth('locate')
    seams.beforeRead?.(fromAbs)
    const source = readHandle(fromAbs, from, READ_NO_FOLLOW)
    const kept = replacement('open', () => readHandle(toAbs, to, READ_NO_FOLLOW))
    if (source.stat.dev === kept.stat.dev && source.stat.ino === kept.stat.ino) keep()
    if (!isRedundantCopy(from, source.bytes, to, kept.bytes)) keep()
    seams.beforeUnlink?.(fromAbs)
    containBoth('recheck')
    const keptNow = replacement('recheck', () => lstatSync(toAbs, { bigint: true }))
    if (!unchanged(kept.stat, keptNow)) keep()
    const sourceNow = at('recheck', from, () => lstatSync(fromAbs, { bigint: true }))
    if (!unchanged(source.stat, sourceNow)) keep()
    at('unlink', from, () => unlinkSync(fromAbs))
    return DELETED
  })
}

export interface PruneOptions {
  table?: readonly HarnessAdapter[]
  seams?: RemovalSeams
  /**
   * Also prune each row's legacy command folder once empty (default true). A caller that removed
   * nothing in the project passes false, so a folder it never touched is not pruned for it.
   */
  commandDirs?: boolean
  /**
   * The project paths of the copies this run's legacy-root moves kept in place. A legacy tool root
   * (its `skills/`, `workflows/` and the root) is pruned only for a deleted file among them, as the
   * move itself prunes it; deleting any other file under it prunes only that file's own folder.
   */
  legacyCopies?: ReadonlySet<string>
  /**
   * The project paths of the links kept leftovers are reached through (`link-target`): a folder
   * one of them resolves to, or that holds what one resolves to, is never removed, so the link
   * never dangles.
   */
  keptLinks?: readonly string[]
}

/**
 * Removes the folders the deleted leftovers leave empty, with `rmdir` alone, so a folder that is
 * not empty, a file having appeared in it included, stays: the immediate folder of each deleted
 * project file (never `openspec/`, never the project root, never a link, never one outside the
 * project or in a nested checkout), each row's legacy command folder, and for a copy a legacy-root
 * move kept and this run deleted, that root's `skills/`, `workflows/` and the root itself (the
 * pinned binary's own cleanup leaves an emptied `.windsurf/` in place); outside the project
 * only the `openspec-*` folder of a deleted home skill. A project folder a kept link
 * (`keptLinks`) resolves to, or that holds what one resolves to, stays. A folder that cannot be removed for a
 * permission is returned as a failure; any other unexpected error propagates.
 */
export function pruneLeftoverDirs(
  cwd: string,
  removed: readonly Pick<Leftover, 'scope' | 'path'>[],
  opts: PruneOptions = {},
): { path: string; error: string }[] {
  const table: readonly HarnessAdapter[] = opts.table ?? HARNESS_TABLE
  const failures: { path: string; error: string }[] = []
  const cwdReal = realpathSync(cwd)
  // Where each kept link leads now; one that leads nowhere, or nowhere that can be told, guards
  // nothing.
  const linkTargets = (opts.keptLinks ?? []).flatMap((link) => {
    try {
      return [realPathByName(join(cwd, link))]
    } catch (error) {
      if (['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM'].includes(String(errnoCode(error)))) {
        return []
      }
      throw error
    }
  })
  const holdsLinkTarget = (abs: string): boolean => {
    if (linkTargets.length === 0) return false
    let real: string
    try {
      real = realpathSync(abs)
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') return false
      // Where it resolves cannot be told: it may be what a kept link leads to, so it stays.
      if (code === 'ELOOP' || code === 'EACCES' || code === 'EPERM') return true
      throw error
    }
    return linkTargets.some((t) => t === real || t.startsWith(`${real}${sep}`))
  }
  const tryRmdir = (abs: string, shown: string, project: boolean): void => {
    let isDirectory: boolean
    try {
      isDirectory = lstatSync(abs).isDirectory()
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') return
      const message = isolatedWriteFailure(error)
      if (message === undefined) throw error
      failures.push({ path: shown, error: message })
      return
    }
    if (!isDirectory) return
    if (
      project &&
      (!resolvesInsideProject(cwd, abs) ||
        isInsideNestedCheckout(cwd, cwdReal, abs) ||
        holdsLinkTarget(abs))
    ) {
      return
    }
    opts.seams?.beforeRmdir?.(abs)
    try {
      rmdirSync(abs)
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOTEMPTY' || code === 'EEXIST' || code === 'ENOENT' || code === 'ENOTDIR') {
        return
      }
      const message = isolatedWriteFailure(error)
      if (message === undefined) throw error
      failures.push({ path: shown, error: message })
    }
  }

  const projectFiles = removed
    .filter((r) => r.scope === 'project' && wellFormedRelpath(r.path))
    .map((r) => r.path)
  const parents = [...new Set(projectFiles.map((p) => dirname(p)))]
    .filter((dir) => dir !== '.' && dir !== 'openspec')
    // Deepest first, so a folder emptied by pruning its child is pruned after it.
    .toSorted((a, b) => b.split('/').length - a.split('/').length || a.localeCompare(b))
  for (const dir of parents) tryRmdir(join(cwd, dir), dir, true)
  if (opts.commandDirs ?? true) {
    for (const dir of legacyCommandDirs(table)) tryRmdir(join(cwd, dir), dir, true)
  }
  const legacyCopies = opts.legacyCopies ?? new Set<string>()
  for (const row of table) {
    for (const legacy of row.legacyToolRoots ?? []) {
      if (legacy.root === row.skillsDir) continue
      if (!projectFiles.some((p) => p.startsWith(`${legacy.root}/`) && legacyCopies.has(p)))
        continue
      for (const dir of [`${legacy.root}/skills`, `${legacy.root}/workflows`, legacy.root]) {
        tryRmdir(join(cwd, dir), dir, true)
      }
    }
  }

  const homeSkillRoots = new Set(
    table.flatMap((row) => {
      const dir = homeSkillsDir(row)
      return dir === undefined ? [] : [resolve(dir)]
    }),
  )
  for (const r of removed) {
    if (r.scope !== 'home' || !isAbsolute(r.path) || basename(r.path) !== SKILL_FILE) continue
    const dir = dirname(resolve(r.path))
    if (basename(dir).startsWith('openspec-') && homeSkillRoots.has(dirname(dir))) {
      tryRmdir(dir, dir, false)
    }
  }
  return failures
}
