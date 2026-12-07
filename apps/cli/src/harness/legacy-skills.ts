// Non-destructive migration of cospec's Codex skills out of the legacy
// `.codex/skills/` root and into the vendor-neutral `.agents/skills/` root that
// OpenSpec 1.11.0 and every AGENTS.md-aware assistant read.
//
// This is a separate step, not something `removeOrphanMarkdown` can do: that
// scan only visits skill bases derived from the CURRENT render, so `.codex/skills`
// dropped out of its scope the moment the codex path template changed.
//
// Safety rules, in order of importance:
//   - only files at exactly `<legacy root>/cospec-*/SKILL.md` are ever deleted;
//     the roots are compile-time constants, never manifest keys;
//   - a file is deleted only when it still hashes to its own stamped
//     `contentHash` (i.e. the user never edited it) or `--force` was passed;
//   - a file cospec did not author is left alone and not even reported;
//   - a legacy skill with no freshly rendered replacement is never deleted;
//   - directories go away via `rmdir`-if-empty, never a recursive remove, so a
//     stray user file in `.codex/skills/` keeps the whole tree alive.

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  type Stats,
  statSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { IsolatedFailure } from '../core/errno.ts'
import {
  computeContentHash,
  MANAGED_AUTHOR,
  splitFrontmatter,
  type WriteResult,
} from '../core/managed-files.ts'
import {
  listManaged,
  readEvidence,
  type ReadFailures,
  readManagedBytes,
  statEvidence,
} from '../core/managed-read.ts'
import { realPathByName } from '../core/real-path.ts'
import { HARNESS_TABLE, type HarnessAdapter, SKILL_FILE } from './adapters.ts'
import { removalProof } from './leftover-classify.ts'
import { dropLegacyCopy } from './leftover-remove.ts'
import { legacyMoveFiles } from './legacy-move-files.ts'
import { isRedundantCopy } from './released-output.ts'
import {
  assertInsideProject,
  loopSentence,
  type Placement,
  placementOf,
  probeRemove,
  probeWrite,
  resolvesInsideProject as withinProject,
} from './scan-walk.ts'

/** Where cospec's Codex skills used to be written (cospec <= 0.6.0). */
export const LEGACY_CODEX_SKILL_ROOT = '.codex/skills'

/** Where they live now — shared with the `agents` target, byte for byte. */
export const SHARED_SKILL_ROOT = '.agents/skills'

/**
 * Where a removal or move that could not be made goes: it records a permission or path-type
 * failure against the repo-relative path (and rethrows anything else). Absent, the error propagates.
 */
export type OnFailure = (relpath: string, error: unknown) => void

export interface MigrateOptions {
  dryRun: boolean
  force: boolean
  /** With `dryRun`, ask the file system whether each removal would be allowed. */
  probe?: boolean
  /** A file that cannot be removed stays and is handed here; the rest still migrate. */
  onFailure?: OnFailure
  /**
   * A copy or directory that cannot be read stays, is recorded here (a read that only decides
   * whether one file is removed blocks nothing), and is never reported as moved, removed or
   * preserved, also when the migration is held back. Absent, the error propagates. A copy a
   * directory nothing may search hides is not measured (design D13): it is noted here as such,
   * never a failure, and nothing is removed because of it.
   */
  reads?: ReadFailures
  /**
   * The replacements that are on disk and current after this run. A copy whose replacement was
   * rendered but is not among them (a held file, whose text depends on a workflow the run could not
   * measure, is never written) stays, as a copy with no replacement does. Absent: every rendered one.
   */
  current?: ReadonlySet<string>
}

/**
 * Run `op` against `relpath`, handing its failure to `onFailure` (without one, it propagates).
 * True when `op` completed.
 */
function tryFile(relpath: string, onFailure: OnFailure | undefined, op: () => void): boolean {
  try {
    op()
    return true
  } catch (error) {
    if (onFailure === undefined) throw error
    onFailure(relpath, error)
    return false
  }
}

/**
 * Move cospec's legacy `.codex/skills/cospec-*` install to `.agents/skills`.
 * Runs AFTER generation, and only when this run actually rendered shared-root
 * skills — a fresh canonical copy always exists before anything legacy is
 * touched, so the "move" is a delete of a now-redundant duplicate.
 *
 * `emitted` is the set of repo-relative markdown paths this run rendered.
 */
export function migrateLegacySkills(
  cwd: string,
  emitted: ReadonlySet<string>,
  opts: MigrateOptions,
): WriteResult[] {
  const legacyRoot = join(cwd, LEGACY_CODEX_SKILL_ROOT)
  if (!renderedSharedSkills(emitted)) return []
  // The gate was `existsSync`, which answered a hidden root with "not there": nothing to migrate,
  // and nothing measured either (design D13).
  const root = statEvidence(cwd, legacyRoot)
  if (root.state === 'unmeasured') {
    opts.reads?.addUnmeasured(root.dir, root.error)
    return []
  }
  if (root.state === 'absent') return []

  const out: WriteResult[] = []
  const listing = listManaged(legacyRoot)
  if (listing.state === 'absent') return []
  if (listing.state === 'unreadable') {
    if (opts.reads === undefined) throw listing.cause
    opts.reads.add(LEGACY_CODEX_SKILL_ROOT, listing.error, false)
    return []
  }
  const entries = listing.entries.toSorted((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('cospec-')) continue
    const relpath = `${LEGACY_CODEX_SKILL_ROOT}/${entry.name}/${SKILL_FILE}`
    const abspath = join(cwd, relpath)
    const replacement = `${SHARED_SKILL_ROOT}/${entry.name}/${SKILL_FILE}`
    // The copy is its replacement under another name (a link at the skill's folder or its
    // `SKILL.md`, on either side, or a hard link): removing it would remove the skill this run
    // wrote. It is no legacy copy, so it is neither removed nor reported.
    if (sameFile(abspath, join(cwd, replacement))) continue
    // The gate was `existsSync`, which answered every failure with "not there". A copy its own
    // folder (or `.codex/skills`) hides is neither there nor absent: it is not measured, removes
    // nothing and fails nothing (design D13). A copy that is there and cannot be read stays and is
    // listed, blocking nothing (D4).
    const read = readEvidence(cwd, abspath, relpath, opts.reads, { blocks: false })
    if (read.state === 'absent') continue
    if (read.state === 'unmeasured') {
      opts.reads?.addUnmeasured(read.dir, read.error)
      continue
    }
    if (read.state === 'unreadable') {
      if (opts.reads === undefined) throw read.cause
      continue
    }
    const text = read.text
    const meta = readManagedMeta(text)
    // Foreign: not ours to move, not ours to report.
    if (meta.author !== MANAGED_AUTHOR || meta.contentHash === undefined) continue

    // No replacement was rendered for this skill (a workflow this version
    // dropped). Never delete without a replacement; report it so the user is
    // told the file is still sitting in a legacy location.
    // The same when the replacement was rendered but is not on disk and current after this run.
    if (!emitted.has(replacement) || !(opts.current?.has(replacement) ?? true)) {
      out.push({ path: relpath, outcome: 'preserved-modified', noReplacement: true })
      continue
    }

    const { body } = splitFrontmatter(text)
    if (opts.force || computeContentHash(body) === meta.contentHash) {
      // A plan with nowhere to record a failure (one that only says what a held-back run would
      // have removed) attempts nothing, so checks nothing.
      const planOnly = opts.dryRun && opts.onFailure === undefined
      const removed = tryFile(relpath, opts.onFailure, () => {
        // Checked right before the delete, also in a plan: a file that resolves outside the
        // project (through a linked `.codex/skills`, say), or loops, is refused, never deleted.
        if (!planOnly) assertInsideProject(cwd, abspath)
        if (!opts.dryRun) rmSync(abspath)
        else if (opts.probe) probeRemove(abspath)
      })
      // A plan still says the file would go; its failure is recorded beside it.
      if (!removed && !opts.dryRun) continue
      if (!opts.dryRun) {
        const dir = join(legacyRoot, entry.name)
        tryFile(`${LEGACY_CODEX_SKILL_ROOT}/${entry.name}`, opts.onFailure, () => rmdirIfEmpty(dir))
      }
      out.push({ path: relpath, outcome: 'removed' })
      continue
    }
    out.push({ path: relpath, outcome: 'preserved-modified' })
  }

  // `.codex/skills` only — never `.codex/` itself, which still holds
  // `.codex/rules/cospec.rules`.
  // A root that resolves outside the project is not this run's folder to remove.
  if (!opts.dryRun && withinProject(cwd, legacyRoot)) {
    tryFile(LEGACY_CODEX_SKILL_ROOT, opts.onFailure, () => rmdirIfEmpty(legacyRoot))
  }
  return out
}

function renderedSharedSkills(emitted: ReadonlySet<string>): boolean {
  for (const path of emitted) {
    if (path.startsWith(`${SHARED_SKILL_ROOT}/cospec-`)) return true
  }
  return false
}

/**
 * Removes the folder at `abspath` when it is empty. A link is no folder to remove, wherever it
 * leads: it stays, and so does what it leads to.
 */
function rmdirIfEmpty(abspath: string): void {
  if (!existsSync(abspath)) return
  if (readdirSync(abspath).length > 0) return
  if (lstatSync(abspath).isSymbolicLink()) return
  rmdirSync(abspath)
}

interface ManagedMeta {
  author?: string
  contentHash?: string
}

function readManagedMeta(text: string): ManagedMeta {
  const { frontmatter } = splitFrontmatter(text)
  const meta = frontmatter?.metadata
  if (meta === null || typeof meta !== 'object') return {}
  const record = meta as Record<string, unknown>
  return {
    author: typeof record.author === 'string' ? record.author : undefined,
    contentHash: typeof record.contentHash === 'string' ? record.contentHash : undefined,
  }
}

// --- legacy tool roots (upstream `LEGACY_TOOL_ROOTS`, design decision 9) ------------
//
// A port of the pinned binary's `migrateLegacyToolDirs`: OpenSpec-managed files a renamed
// tool left under its former root (`.kimi`, `.windsurf`, `.codex`, `.agent`) move to the
// row's current `skillsDir`. Only upstream's own file names move — `openspec-<skill>/SKILL.md`
// and `opsx-<command>` at the row's command path with the root segment swapped — so a user's
// file under the old root stays. The files moved are OpenSpec's, not cospec's: the leftover
// scan reports them at their new location afterwards, and `--remove-opsx` removes them.

export type LegacyMoveTiming = 'before-generation' | 'after-generation'

/** One file a legacy-root move handled, repo-relative. */
export interface LegacyMoveEntry {
  path: string
  /**
   * `moved` to `to`; `removed` because `to` already held the same file; `preserved-modified`
   * because `to` holds a different one (both kept); `preserved-linked` because `to` holds the
   * same bytes but is a link, or the same file through a hard link (both kept: the binary drops
   * the copy there); `declined` when `update`'s question was answered no.
   */
  outcome: 'moved' | 'removed' | 'preserved-modified' | 'preserved-linked' | 'declined'
  to: string
}

/** What one row's legacy root move did (or, in a dry run, would do). Upstream's record. */
export interface LegacyToolMove {
  toolId: string
  from: string
  to: string
  needsConsent: boolean
  consentNotice?: string
  /** Skill files moved or dropped. */
  skillDirs: number
  /** Command files moved or dropped. */
  commandFiles: number
  /** OpenSpec files left under the legacy root because the destination differs. */
  keptInPlace: number
  /** OpenSpec files left under the legacy root because the destination is a link (cospec's own). */
  linkedInPlace: number
  /**
   * The files counted in `keptInPlace` that are, read this run, unedited output of an OpenSpec
   * release at a path a release wrote. Only those the leftover classification also lists as
   * removable ({@link withRemovableReleased}) are what `cospec init --remove-opsx` deletes. Not in
   * `--json`.
   */
  released: string[]
  declined: boolean
  entries: LegacyMoveEntry[]
}

export interface LegacyMoveOptions {
  timing: LegacyMoveTiming
  /** Restrict to these rows. Absent: every row, and when applying only roots needing no consent. */
  toolIds?: readonly string[]
  /**
   * Only the roots that need consent: the ones an applying call without `toolIds` skips. A run
   * that made that call first passes it, so no root is handled, or reported, twice.
   */
  consentOnly?: boolean
  /**
   * With `dryRun`, plan only the roots the same call applying would handle (without `toolIds`,
   * the roots needing no consent): a run that holds its moves plans what it would have moved.
   */
  asApplied?: boolean
  dryRun: boolean
  /**
   * After generation: the repo-relative paths this run rendered. A legacy file moves only once
   * cospec's replacement for its workflow is among them, as upstream moves only once its own
   * replacement is on disk; otherwise the move would resurrect a workflow the tool no longer has.
   */
  emitted?: ReadonlySet<string>
  /** Test seam for rows the shipped table does not carry. */
  table?: readonly HarnessAdapter[]
  /** With `dryRun`, ask the file system whether each move would be allowed. */
  probe?: boolean
  /**
   * A file that cannot be moved stays where it is and is handed here, and the other files still
   * move, as the binary catches each move and leaves the file. Absent, the error propagates.
   */
  onFailure?: OnFailure
  /**
   * Where a legacy file a directory nothing may search hides is noted as not measured (design
   * D13): the floor's `existsSync` saw nothing to move there, so nothing moves and nothing fails.
   */
  reads?: ReadFailures
}

/** Move (or, dry, report) OpenSpec-managed files out of each row's legacy tool roots. */
export function moveLegacyToolRoots(cwd: string, opts: LegacyMoveOptions): LegacyToolMove[] {
  const moves: LegacyToolMove[] = []
  const table: readonly HarnessAdapter[] = opts.table ?? HARNESS_TABLE
  for (const row of table) {
    if (row.skillsDir === undefined) continue
    if (opts.toolIds !== undefined && !opts.toolIds.includes(row.id)) continue
    for (const legacy of row.legacyToolRoots ?? []) {
      if ((legacy.timing ?? 'before-generation') !== opts.timing) continue
      if (legacy.root === row.skillsDir) continue
      const applying = !opts.dryRun || opts.asApplied === true
      if (applying && opts.toolIds === undefined && legacy.needsConsent) continue
      if (opts.consentOnly === true && !legacy.needsConsent) continue
      const legacyAbs = join(cwd, legacy.root)
      const rootStat = statEvidence(cwd, legacyAbs)
      if (rootStat.state === 'unmeasured') {
        opts.reads?.addUnmeasured(rootStat.dir, rootStat.error)
        continue
      }
      if (rootStat.state === 'absent') continue
      const skipped = skipReason(
        cwd,
        [legacy.root, row.skillsDir],
        'the directory resolves outside this project',
      )
      if (skipped !== undefined) {
        process.stderr.write(
          `cospec: skipping legacy ${legacy.root}/ migration because ${skipped}\n`,
        )
        continue
      }
      const move: LegacyToolMove = {
        toolId: row.id,
        from: legacy.root,
        to: row.skillsDir,
        needsConsent: legacy.needsConsent,
        ...(legacy.consentNotice === undefined ? {} : { consentNotice: legacy.consentNotice }),
        skillDirs: 0,
        commandFiles: 0,
        keptInPlace: 0,
        linkedInPlace: 0,
        released: [],
        declined: false,
        entries: [],
      }
      const after = opts.timing === 'after-generation'
      for (const file of legacyMoveFiles(row, legacy.root)) {
        if (after && !(opts.emitted?.has(file.replacement) ?? false)) continue
        const moved = moveOne(cwd, {
          from: file.from,
          to: file.to,
          dryRun: opts.dryRun,
          probe: opts.probe,
          onFailure: opts.onFailure,
          reads: opts.reads,
        })
        if (moved === undefined) continue
        const { entry } = moved
        move.entries.push(entry)
        if (moved.released) move.released.push(entry.path)
        if (entry.outcome === 'preserved-modified') move.keptInPlace++
        else if (entry.outcome === 'preserved-linked') move.linkedInPlace++
        else if (file.kind === 'skill') move.skillDirs++
        else move.commandFiles++
      }
      if (!opts.dryRun) {
        for (const dir of [`${legacy.root}/skills`, `${legacy.root}/workflows`, legacy.root]) {
          tryFile(dir, opts.onFailure, () => rmdirIfEmpty(join(cwd, dir)))
        }
      }
      // A kept-only record is reported too: dropping it would leave two divergent copies
      // the user never hears about.
      if (move.entries.length > 0) moves.push(move)
    }
  }
  return moves
}

/** Whether `update` may ask its consent question: a terminal on both ends, no --json, no --force. */
export function canAskLegacyConsent(t: {
  stdinIsTTY: boolean
  stdoutIsTTY: boolean
  json: boolean
  force: boolean
}): boolean {
  return t.stdinIsTTY && t.stdoutIsTTY && !t.json && !t.force
}

/**
 * `update`'s consent-gated moves (`.windsurf`): asked when `interactive`, moved otherwise, as
 * upstream's `offerConsentedLegacyMoves` does. A "no" records the move as declined and leaves
 * every file in place. `ask` receives the question and upstream's notice explaining it.
 */
export function consentLegacyMoves(
  cwd: string,
  opts: {
    interactive: boolean
    ask: (question: string, notice: string) => boolean
    table?: readonly HarnessAdapter[]
    onFailure?: OnFailure
    reads?: ReadFailures
  },
): LegacyToolMove[] {
  const out: LegacyToolMove[] = []
  // The discovery pass reads every legacy root's files again, so a file it cannot read is handed to
  // the same recorder as the move itself: the caller records each path once.
  const pending = moveLegacyToolRoots(cwd, {
    timing: 'before-generation',
    dryRun: true,
    table: opts.table,
    onFailure: opts.onFailure,
    reads: opts.reads,
  }).filter((m) => m.needsConsent)
  for (const found of pending) {
    if (!hasMovableContent(found)) {
      out.push(found)
      continue
    }
    if (opts.interactive) {
      const question = `Move ${describeMove(found)} from ${found.from}/ to ${found.to}/?`
      if (!opts.ask(question, consentNotice(found))) {
        out.push({
          ...found,
          declined: true,
          entries: found.entries.map((e) => (isKeptInPlace(e) ? e : { ...e, outcome: 'declined' })),
        })
        continue
      }
    }
    out.push(
      ...moveLegacyToolRoots(cwd, {
        timing: 'before-generation',
        toolIds: [found.toolId],
        dryRun: false,
        table: opts.table,
        onFailure: opts.onFailure,
        reads: opts.reads,
      }),
    )
  }
  return out
}

/** The receipt lines for legacy-root moves, in upstream's wording. */
export function legacyMoveLines(moves: readonly LegacyToolMove[], check: boolean): string[] {
  const lines: string[] = []
  for (const m of moves) {
    if (m.declined) {
      lines.push(
        `Left in place: ${describeMove(m)} in ${m.from}/ stays where it is until you move it. ` +
          'You will be asked again next run.',
      )
    } else if (hasMovableContent(m)) {
      lines.push(`${check ? 'Would migrate' : 'Migrated'} ${describeMove(m)}: ${m.from} → ${m.to}`)
    }
    if (m.keptInPlace > 0) {
      const n = m.keptInPlace
      const left =
        `Left ${n} file${n === 1 ? '' : 's'} in ${m.from}/ that differ${n === 1 ? 's' : ''} ` +
        `from the copy in ${m.to}/.`
      // Release output, every one: nothing of the user's is in them to compare or keep.
      lines.push(
        m.released.length === n
          ? `${left} ${n === 1 ? 'It is an unedited file' : 'They are unedited files'} from an ` +
              `older OpenSpec release: cospec init --remove-opsx deletes ${n === 1 ? 'it' : 'them'}.`
          : `${left} Nothing was overwritten — compare the two and delete ` +
              `the ${m.from}/ copy once you have kept anything you customized.`,
      )
    }
    if (m.linkedInPlace > 0) {
      const n = m.linkedInPlace
      lines.push(
        n === 1
          ? `Left 1 file in ${m.from}/ whose copy in ${m.to}/ is a link, so it was not deleted. ` +
              `Check where the link leads, then delete the ${m.from}/ copy by hand.`
          : `Left ${n} files in ${m.from}/ whose copies in ${m.to}/ are links, so they were not ` +
              `deleted. Check where each link leads, then delete the ${m.from}/ copies by hand.`,
      )
    }
  }
  return lines
}

/**
 * `moves` with each `released` list cut to the paths in `removable`: the project files the
 * leftover classification lets `cospec init --remove-opsx` delete ({@link removableProjectFiles}
 * in `leftover-classify.ts`). A kept copy the scan does not list as removable, one reached through
 * a link say, keeps the compare line, since `--remove-opsx` never deletes it.
 */
export function withRemovableReleased(
  moves: readonly LegacyToolMove[],
  removable: ReadonlySet<string>,
): LegacyToolMove[] {
  return moves.map((m) => ({ ...m, released: m.released.filter((path) => removable.has(path)) }))
}

/** Whether a move left the legacy copy where it was, beside a copy that differs or is a link. */
export function isKeptInPlace(e: LegacyMoveEntry): boolean {
  return e.outcome === 'preserved-modified' || e.outcome === 'preserved-linked'
}

/** The `--json` `migration` entries for legacy-root moves. */
export function legacyMoveEntries(moves: readonly LegacyToolMove[]): LegacyMoveEntry[] {
  return moves.flatMap((m) => m.entries)
}

/** Whether a move relocated (or would relocate) any file, as opposed to only keeping some. */
export function hasMovableContent(m: LegacyToolMove): boolean {
  return m.skillDirs > 0 || m.commandFiles > 0
}

function describeMove(m: LegacyToolMove): string {
  const parts: string[] = []
  if (m.skillDirs > 0) parts.push(`${m.skillDirs} skill${m.skillDirs === 1 ? '' : 's'}`)
  if (m.commandFiles > 0) {
    parts.push(`${m.commandFiles} command${m.commandFiles === 1 ? '' : 's'}`)
  }
  return parts.join(' and ')
}

/** Upstream's `legacyMigrationNotice`: the root's own notice, else the generic sentence. */
function consentNotice(m: LegacyToolMove): string {
  return m.consentNotice ?? `${m.from}/ is the former location for this tool; ${m.to}/ is current.`
}

/**
 * What one file's move did, and, for a copy kept because it differs, whether that copy is unedited
 * release output at a path a release wrote (the deleter's own proof, {@link removalProof}).
 */
interface MoveResult {
  entry: LegacyMoveEntry
  released: boolean
}

function moveOne(
  cwd: string,
  file: {
    from: string
    to: string
    dryRun: boolean
    probe?: boolean
    onFailure?: OnFailure
    reads?: ReadFailures
  },
): MoveResult | undefined {
  const source = join(cwd, file.from)
  // The gate was `existsSync`: a source a directory nothing may search hides was "not there", so
  // nothing moved. It still moves nothing, and is told as not measured (design D13).
  const sourceStat = statEvidence(cwd, source)
  if (sourceStat.state === 'unmeasured') {
    file.reads?.addUnmeasured(sourceStat.dir, sourceStat.error)
    return undefined
  }
  if (sourceStat.state === 'absent') return undefined
  const destination = join(cwd, file.to)
  const skipped = skipReason(cwd, [file.from, file.to], 'it resolves outside this project')
  if (skipped !== undefined) {
    process.stderr.write(`cospec: skipping legacy ${file.from} migration because ${skipped}\n`)
    return undefined
  }
  // One file under two names (a link at `to` that leads back to the copy) moves nothing, as before:
  // asked first, whether or not the file can be read, and the same on every platform.
  if (samePath(source, destination)) return undefined
  // Both files are read only when the destination exists, as the binary does to tell the same
  // file from a different one. One that cannot be read stays and is listed against its own
  // path, never moved or dropped on a guess.
  // A destination a directory nothing may search hides is where the move writes, so the move is
  // attempted and fails per file, as the floor's did (design D13 of unreadable-managed-files: a
  // write to a hidden path is the failure it always was).
  const destinationExists = statEvidence(cwd, destination).state === 'stat'
  let outcome: LegacyMoveEntry['outcome'] = 'moved'
  let sourceBytes: Uint8Array | undefined
  if (destinationExists) {
    const sourceRead = readManagedBytes(source)
    const destinationRead = readManagedBytes(destination)
    for (const [path, read] of [
      [file.from, sourceRead],
      [file.to, destinationRead],
    ] as const) {
      if (read.state !== 'unreadable') continue
      if (file.onFailure === undefined) throw read.cause
      file.onFailure(path, read.cause)
      return undefined
    }
    if (sourceRead.state !== 'bytes') return undefined
    sourceBytes = sourceRead.bytes
    // The same bytes behind a link at `to`, or `to` the same file through a hard link: the deleter
    // never drops a copy then (design R2), so a plan says the copy stays, as the run will.
    outcome =
      destinationRead.state !== 'bytes' ||
      !isRedundantCopy(source, sourceRead.bytes, destination, destinationRead.bytes)
        ? 'preserved-modified'
        : linkedReplacement(source, destination)
          ? 'preserved-linked'
          : 'removed'
  }
  const result = (entry: LegacyMoveEntry, released = false): MoveResult => ({ entry, released })
  if (outcome === 'preserved-linked') return result({ path: file.from, outcome, to: file.to })
  if (outcome === 'preserved-modified' && sourceBytes !== undefined) {
    const copy = { scope: 'project', path: file.from, kind: 'file', rule: 'released-file' } as const
    const released = removalProof(copy, sourceBytes, { emitted: new Set() })
    return result({ path: file.from, outcome, to: file.to }, released)
  }
  if (outcome !== 'preserved-modified') {
    if (!file.dryRun && outcome === 'removed') {
      // OpenSpec's copy, redundant beside the one at `to`: the one deleter of another tool's files
      // re-reads and re-proves both right before it deletes, so a copy edited since is kept.
      const dropped = dropLegacyCopy(cwd, file.from, file.to)
      // Gone since the check: nothing was moved or dropped, so there is nothing to report.
      if (dropped.outcome === 'gone') return undefined
      if (dropped.outcome === 'kept') {
        const kept = linkedReplacement(source, destination)
          ? 'preserved-linked'
          : 'preserved-modified'
        return result({ path: file.from, outcome: kept, to: file.to })
      }
      if (dropped.outcome === 'failed') {
        const failure = new IsolatedFailure(dropped.error)
        if (file.onFailure === undefined) throw failure
        file.onFailure(file.from, failure)
        return undefined
      }
    } else {
      const done = tryFile(file.from, file.onFailure, () => {
        if (file.dryRun) {
          if (!file.probe) return
          probeRemove(source)
          if (outcome === 'moved') probeWrite(destination)
          return
        }
        // The file moves, never the directory around it: a user's file beside it stays.
        mkdirSync(dirname(destination), { recursive: true })
        renameSync(source, destination)
      })
      // A plan still says the file would move; its failure is recorded beside it.
      if (!done && !file.dryRun) return undefined
    }
    if (!file.dryRun) {
      const dir = dirname(file.from)
      tryFile(dir, file.onFailure, () => rmdirIfEmpty(dirname(source)))
    }
  }
  return result({ path: file.from, outcome, to: file.to })
}

/**
 * Whether the copy at `destination` is a link, or `source` itself under another name (a hard link):
 * either way `dropLegacyCopy` keeps `source`. A destination that is gone is neither.
 */
function linkedReplacement(source: string, destination: string): boolean {
  let to: Stats
  try {
    to = lstatSync(destination)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw error
  }
  if (to.isSymbolicLink()) return true
  const from = lstatSync(source)
  return from.dev === to.dev && from.ino === to.ino
}

/**
 * Why a move of `relpaths` (project-relative, asked in order, as the floor asked whether each
 * resolves inside the project) is skipped: the note's reason for the first that does not resolve
 * inside, or undefined when all do. A loop is named as one; anything else keeps `outside`.
 */
function skipReason(cwd: string, relpaths: readonly string[], outside: string): string | undefined {
  for (const relpath of relpaths) {
    const placed: Placement = placementOf(cwd, join(cwd, relpath))
    if (placed === 'loop') return loopSentence(relpath)
    if (placed === 'outside') return outside
  }
  return undefined
}

/**
 * Whether `a` and `b` name one file: the same real path once links resolve ({@link samePath}), or
 * one file under two names through a hard link.
 */
export function sameFile(a: string, b: string): boolean {
  if (samePath(a, b)) return true
  const id = fileIdentity(a)
  return id !== undefined && id === fileIdentity(b)
}

/**
 * The device and inode `abs` resolves to, links followed: two paths with the same identity are one
 * file. Undefined when the system cannot say (any errno: not there, below a file, a loop, a
 * permission, a name too long): nothing is then known to be the same file as it, and the caller
 * goes on to the read it always made, which decides the errno as before. Only a failure that is
 * not an errno propagates.
 */
export function fileIdentity(abs: string): string | undefined {
  try {
    const stats = statSync(abs, { bigint: true })
    return `${stats.dev}:${stats.ino}`
  } catch (error) {
    if (typeof (error as NodeJS.ErrnoException).code === 'string') return undefined
    throw error
  }
}

/** Two paths naming one file once symlinks resolve (`ln -s .devin .windsurf`). */
function samePath(a: string, b: string): boolean {
  if (!existsSync(a) || !existsSync(b)) return false
  return realPathOf(a) === realPathOf(b)
}

/**
 * `realpath` of an existing file. On macOS the real path of a file this process may not read (mode
 * 000) cannot be taken, where Linux takes it; then it is the real path of its folder joined with its
 * name, a link at the leaf followed by hand, which needs no permission on the file itself. So the
 * answer is the same on both platforms (design D12 of unreadable-managed-files).
 */
function realPathOf(abs: string, hops = 0): string {
  try {
    return realPathByName.native(abs)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if ((code !== 'EACCES' && code !== 'EPERM') || hops > 40) throw error
  }
  if (lstatSync(abs).isSymbolicLink()) {
    return realPathOf(resolve(dirname(abs), readlinkSync(abs)), hops + 1)
  }
  return join(realpathSync.native(dirname(abs)), basename(abs))
}
