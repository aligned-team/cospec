// Leftovers: the files and blocks another tool (OpenSpec) left in a project or under the home
// directory, the scan that finds them, and the proof that one is unedited release output. Nothing
// here writes or deletes a file: the scan reads bytes, `judge` decides from them, and the one
// module that removes another tool's file (`leftover-remove.ts`) re-reads the bytes itself and asks
// `removalProof` again right before it deletes, so a classification can never stand in for the
// proof. `judge` answers "removable" only through that same `removalProof`.

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { MANAGED_AUTHOR, normalizeEquivalent, splitFrontmatter } from '../core/managed-files.ts'
import { realPathByName } from '../core/real-path.ts'
import {
  HARNESS_TABLE,
  type HarnessAdapter,
  isLegacyCommandPath,
  legacyCommandRoots,
  legacySkillsRoots,
  scanRoots,
  SKILL_EXTENSION,
  SKILL_FILE,
  skillsRoot,
} from './adapters.ts'
import { findGlobalPromptLeftovers, globalPromptReplacement } from './global-prompts.ts'
import { homeSkillsDir } from './home-root.ts'
import {
  configFileNames,
  findLegacyConfigBlocks,
  hasOpenSpecMarkers,
  LEGACY_CONFIG_FILES,
  removeMarkerBlock,
} from './legacy-config-blocks.ts'
import { legacyMoveDestinations, legacyMoveSources } from './legacy-move-files.ts'
import { isOpenCodeOpsxCommand, OPENCODE_COMMANDS_PREFIX } from './opencode-opsx.ts'
import { PINNED_SUPPLEMENT_PATHS } from './released-fingerprints-pinned.ts'
import { RELEASED_GENERATED_PATHS } from './released-fingerprints.ts'
import {
  decodeGenerated,
  hasReleasedOpenSpecBlock,
  isReleasedContent,
  isReleasedPath,
  isSharedRootMarker,
  OPENSPEC_SKILL_DIRS,
} from './released-output.ts'
import {
  containmentOf,
  isInsideNestedCheckout,
  keepIfUnreadable,
  reachesWithoutLink,
  readFailure,
  recordRead,
  resolvesInsideProject,
  type ScanReads,
  scanReads,
  type UnreadablePath,
  walkProjectFiles,
} from './scan-walk.ts'

export type { UnreadablePath } from './scan-walk.ts'

export type LeftoverScope = 'project' | 'home'
export type LeftoverKind = 'file' | 'block'

/** Which proof a leftover is removed by (design C3). */
export type LeftoverRule =
  | 'released-file'
  | 'openspec-agents'
  | 'shared-root-marker'
  | 'home-skill'
  | 'codex-prompt'
  | 'config-block'

export type KeptReason =
  | 'edited'
  | 'unrecognized-path'
  | 'markers-share-line'
  | 'not-replaced'
  | 'changed-during-run'
  | 'skills-kept'
  | 'unreadable'
  | 'hard-linked'
  | 'link-target'

/** A leftover: a project-relative, forward-slashed path, or an absolute one outside the project. */
export interface Leftover {
  scope: LeftoverScope
  path: string
  kind: LeftoverKind
  rule: LeftoverRule
  /** Home rows: the harness id whose run removes it. */
  row?: string
  /** Home rows: the cospec file that must be emitted first. */
  replacement?: string
}

export interface KeptLeftover extends Leftover {
  reason: KeptReason
  /**
   * `unreadable` only: why it could not be read, or why the link on its legacy-move destination's
   * path could not be resolved.
   */
  error?: string
  /**
   * `link-target` only: the symbolic link on the path of the file's legacy-move destination (that
   * destination itself, a folder above it, or its tool root) through which it is reached.
   */
  link?: string
}

export interface Classification {
  removable: Leftover[]
  kept: KeptLeftover[]
  /**
   * Whether a failed read stops the removals in a scope (design U): one the scan before edit-aware
   * cleanup ended the run on, so it never removed anything after it. A project read stops both
   * scopes, as that run never reached the home files; a home read stops the home files only.
   */
  stopped: { project: boolean; home: boolean }
}

/** Shared skills root openspec ≥1.8.0 writes Codex (and agents/zed/antigravity) skills into. */
export const OPSX_SHARED_SKILL_ROOT = '.agents/skills'

/**
 * The pre-opsx project instructions file, deleted whole when it is release output. It is not
 * under a scan root (`openspec/` also holds the user's specs and changes), so the scan probes
 * this one path directly, and the released template's own opening is its provenance.
 */
export const OPENSPEC_AGENTS_FILE = 'openspec/AGENTS.md'

/**
 * The ownership marker the pinned binary writes in a shared skills root: the id of the tool its
 * own `openspec-*` skills were written for. cospec's marker is `.cospec-target`; this one is the
 * binary's and means nothing once its skills are gone.
 */
export const SHARED_ROOT_MARKER = `${OPSX_SHARED_SKILL_ROOT}/.openspec-target`

/**
 * How every release from 0.2.0 to 0.23.0 opens the `agentsTemplate` it wrote whole to
 * `openspec/AGENTS.md` (no marker pair: those wrap the root-level config files, not this file):
 * the title, the one-line purpose and the first heading, which no release ever changed.
 * Compared after {@link normalizeEquivalent}, so a CRLF checkout or a BOM still matches.
 */
const OPSX_AGENTS_OPENING =
  '# OpenSpec Instructions\n\nInstructions for AI coding assistants using OpenSpec for spec-driven development.\n\n## TL;DR Quick Checklist\n'

// Every command and skill the pinned binary writes carries its project-root guard, which names
// this command whatever the wrapper: YAML, a Markdown header, TOML or none.
const ROOT_GUARD_REFERENCE = '`openspec list --json`'

/** The shape today's scan gives the marker: one token; anything else in that file is not the binary's. */
export const TARGET_MARKER_CONTENT = /^[a-z0-9][a-z0-9-]*\s*$/

/**
 * Provenance ("Prov"): a file is opsx only when its own content proves openspec wrote it (DESIGN
 * §2.1/§6.6, "user-authored files never touched"). It decides only whether a file that is not
 * removable is listed as kept; removal needs the released path and bytes (`removalProof`). A
 * plain `.opencode/commands/opsx/notes.md` or `opsx-helper.md` a user wrote by hand carries no
 * proof and is never listed. The proof is one of:
 * - a skill's or command's frontmatter: `metadata.author: openspec` with a bare-semver
 *   `generatedBy`, or `name: "OPSX: …"`;
 * - for a file that is not a skill, the root guard `openspec list --json` (a command with no
 *   frontmatter, or one whose frontmatter carries no `name`), except under OpenCode's
 *   `.opencode/commands/`, where only the adapter's exact shape counts (`isOpenCodeOpsxCommand`:
 *   one of the 12 ids, description-only frontmatter, the guard's lead sentence);
 * - for a path a row's `legacyCommandPaths` names, the pre-opsx `<!-- OPENSPEC:START -->` /
 *   `<!-- OPENSPEC:END -->` pair. Upstream's `isGeneratedLegacyCommand` checks the pair only for
 *   `directory` entries and its forced cleanup removes a `files` match by name; cospec requires
 *   the pair at every such path, and to remove one, unedited release bytes as well.
 * cospec's own files carry `author: cospec` and never any of the three.
 * `table` is a test seam for rows the shipped table does not carry.
 */
export function isOpsxLeftover(
  relpath: string,
  text: string,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
): boolean {
  const { frontmatter } = splitFrontmatter(text)
  const meta = frontmatter?.metadata
  if (meta !== null && typeof meta === 'object') {
    const record = meta as Record<string, unknown>
    if (record.author === 'cospec') return false
    const gen = typeof record.generatedBy === 'string' ? record.generatedBy : ''
    // Skill files (SKILL.md) carry `metadata.author: openspec` + a bare-semver
    // `generatedBy` (e.g. 1.3.1, 1.5.0). cospec stamps its own files with
    // `author: cospec` (handled above) and a `cospec@x.y.z` tag, never a bare
    // semver, so any bare semver under an openspec author is a leftover opsx
    // file — matched by shape, not by a specific version.
    if (record.author === 'openspec' && /^\d+\.\d+\.\d+/.test(gen)) return true
  }
  // Command files (e.g. `.claude/commands/opsx/*.md`) carry `name: 'OPSX: …'`.
  const name = frontmatter?.name
  if (typeof name === 'string' && /^"?OPSX:/.test(name)) return true
  if (relpath.split('/').at(-1) === SKILL_FILE) return false
  // The binary deletes a file at this path whatever it holds; cospec only one that opens as the
  // released template does, so a user's own file there survives.
  if (relpath === OPENSPEC_AGENTS_FILE) return opensAsReleasedAgents(text)
  // OpenCode's current command directory is decided by the adapter's own output shape alone: a
  // bare root-guard reference there is as likely a user's command as the binary's.
  if (relpath.startsWith(OPENCODE_COMMANDS_PREFIX)) {
    return isOpenCodeOpsxCommand(relpath, text)
  }
  if (text.includes(ROOT_GUARD_REFERENCE)) return true
  return isLegacyCommandPath(relpath, table) && hasOpenSpecMarkers(text)
}

/** Whether `text` opens as every release's `openspec/AGENTS.md` does. */
function opensAsReleasedAgents(text: string): boolean {
  return normalizeEquivalent(text).startsWith(OPSX_AGENTS_OPENING)
}

let releasedRoots: readonly string[] | undefined

/**
 * The top-level folders of every released path (`.kimi`, `.windsurf`, …): walked too, so a path
 * a release wrote is a candidate even where no row's roots reach it now.
 */
function releasedPathRoots(): readonly string[] {
  releasedRoots ??= [
    ...new Set(
      [...RELEASED_GENERATED_PATHS, ...PINNED_SUPPLEMENT_PATHS].map((p) => p.split('/')[0]!),
    ),
  ]
  return releasedRoots
}

/**
 * Which files the opsx leftover scan reads. Wider than `isHarnessDocument`, because what
 * openspec wrote sits at its own paths (`.claude/commands/opsx/<id>.md`,
 * `.opencode/commands/opsx-<id>.md` in the pinned dist's command adapters): every path a release
 * wrote a generated file at (`isReleasedPath`), every `SKILL_EXTENSION` file under a top-level dir
 * holding a row's project or legacy skills root, each row's files with its own
 * `commands.extension` under its `commands.dir` whatever its serializer (the `.toml`, `.prompt`
 * and `.prompt.md` commands included), every `SKILL_EXTENSION` file under the shared
 * `.agents/skills` root, and every path a row's `legacyCommandPaths` names. The classification,
 * never this path set, decides what is a leftover.
 */
export function isLeftoverCandidate(
  relpath: string,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
): boolean {
  return isReleasedPath(relpath) || isScannedBefore(relpath, table)
}

/**
 * The candidates the scan before edit-aware cleanup read (class A of design C3): every path
 * {@link isLeftoverCandidate} accepts but the released paths outside it (class H). Which class a
 * candidate it cannot read is in decides how that is reported (design U).
 */
function isScannedBefore(relpath: string, table: readonly HarnessAdapter[]): boolean {
  if (relpath === SHARED_ROOT_MARKER || relpath === OPENSPEC_AGENTS_FILE) return true
  if (relpath.startsWith(`${OPSX_SHARED_SKILL_ROOT}/`) && relpath.endsWith(SKILL_EXTENSION)) {
    return true
  }
  if (isLegacyCommandPath(relpath, table)) return true
  const top = relpath.split('/')[0]!
  return table.some((row) => {
    const skills = skillsRoot(row)
    const skillRoots = legacySkillsRoots(row)
    if (skills.scope === 'project') skillRoots.push(skills.root)
    if (
      relpath.endsWith(SKILL_EXTENSION) &&
      skillRoots.some((root) => root.split('/')[0] === top)
    ) {
      return true
    }
    const c = row.commands
    return c !== undefined && relpath.startsWith(`${c.dir}/`) && relpath.endsWith(c.extension)
  })
}

/** One scanned candidate: its bytes, and the lenient text today's provenance reads. */
export interface ScannedFile {
  relpath: string
  text: string
  bytes: Uint8Array
}

/** `readFileSync(…, 'utf8')`'s text of `bytes`: invalid sequences become U+FFFD, every BOM stays. */
function lenientText(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8')
}

function scanned(relpath: string, abs: string): ScannedFile {
  const bytes = readFileSync(abs)
  return { relpath, bytes, text: lenientText(bytes) }
}

/** Whether `error` says the path is not there (any more): nothing to read, nothing hidden. */
const isAbsent = (error: unknown): boolean => {
  const code = errnoCode(error)
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/**
 * The opsx leftover scan behind `init --remove-opsx`, `init --json`'s `opsx` keys and doctor's
 * leftover checks: every scan root, the legacy command roots and the shared `.agents/skills` root
 * openspec ≥1.8.0 writes its Codex (and agents/zed/antigravity) skills to whichever rows the table
 * carries, then the top-level folder of every released path no such root covers. `table` is a
 * test seam for rows the shipped table does not carry. Each candidate comes with its bytes (what
 * decides removal) and the lenient text provenance reads.
 *
 * The walk never descends into a nested git working tree (a worktree checkout under, say,
 * `.claude/worktrees/<name>/`, or any other embedded clone): such a directory is a distinct
 * project with its own `cospec init --remove-opsx` to run, and a copy of a genuinely
 * openspec-authored file living inside it must never be listed or removed by the outer
 * scan. Only the directory boundary is pruned — the scan's acceptance (`isLeftoverCandidate`)
 * is unchanged.
 *
 * Nor does it ever follow a scan root (or the explicit `.agents/skills` walk) out of the
 * project: containment is checked before `walk()` reads a directory, so a symlinked `.claude`,
 * `.agents`, or `.agents/skills` pointing elsewhere is never read.
 *
 * What cannot be read goes to `reads` by what the scan before edit-aware cleanup did with it
 * (design U): a folder listing under a root it walked is a listed failure, as it was; a candidate
 * it read (class A) is one it ended the run on; a candidate it never read (class H, or anything
 * under a root it never walked) is kept as unread, and a folder listing under such a root is
 * skipped. A candidate that vanished since the listing is skipped. Without `reads`, a listed
 * failure propagates.
 */
export function leftoverScanFiles(
  cwd: string,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  reads: ScanReads = scanReads(true),
): ScannedFile[] {
  // Keyed by relpath: `.agents` (a harness dir) strictly contains `.agents/skills`, so
  // the two walk ranges overlap and an unguarded scan would list every file there twice.
  const out = new Map<string, ScannedFile>()
  const visit = (relpath: string, walkedBefore: boolean): void => {
    if (out.has(relpath) || !isLeftoverCandidate(relpath, table)) return
    try {
      out.set(relpath, scanned(relpath, join(cwd, relpath)))
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') return
      const before = walkedBefore && isScannedBefore(relpath, table)
      recordRead(reads, before ? 'stops' : 'kept', relpath, error)
    }
  }
  // The legacy command roots (`.windsurf`, `.qwen`, ...) and the released paths' roots (`.kimi`)
  // are not scan roots: `scanRoots` also feeds removal and sidecar walks, which must not reach a
  // tool root cospec never wrote.
  const roots = [
    ...new Set([...scanRoots(table), ...legacyCommandRoots(table)]),
    OPSX_SHARED_SKILL_ROOT,
  ]
  walkProjectFiles(
    cwd,
    roots,
    (relpath) => visit(relpath, true),
    undefined,
    (relpath, error) => recordRead(reads, 'fails', relpath, error),
  )
  walkProjectFiles(
    cwd,
    releasedPathRoots().filter((root) => !roots.includes(root)),
    (relpath) => visit(relpath, false),
    undefined,
    (relpath, error) => recordRead(reads, 'skip', relpath, error),
  )
  probeAgentsFile(cwd, out, reads)
  return [...out.values()]
}

/**
 * Adds `openspec/AGENTS.md` to the scan when it is a regular file reached without a link at any
 * component (`openspec` included), as the binary's `reachesWithoutLink` requires: a symlinked
 * file, a linked `openspec/` (even one resolving back inside the project), or a file under a
 * nested checkout is never read. Only this one path of `openspec/` is looked at. One that cannot
 * be looked at or read is a listed failure, as it was; one the earlier scan skipped as outside
 * only because its real path could not be taken (mode 000 on macOS) is kept as unread.
 */
function probeAgentsFile(cwd: string, out: Map<string, ScannedFile>, reads: ScanReads): void {
  const abs = join(cwd, OPENSPEC_AGENTS_FILE)
  let isFile: boolean
  try {
    if (!reachesWithoutLink(cwd, OPENSPEC_AGENTS_FILE)) return
    isFile = lstatSync(abs).isFile()
  } catch (error) {
    if (!isAbsent(error)) recordRead(reads, 'fails', OPENSPEC_AGENTS_FILE, error)
    return
  }
  if (!isFile) return
  const cwdReal = realpathSync(cwd)
  if (isInsideNestedCheckout(cwd, cwdReal, abs)) return
  // `containmentOf`'s `unreadable` is the real path a permission keeps from being taken (mode 000
  // on macOS), which the earlier scan read as outside: kept as unread, as that case is.
  if (containmentOf(cwdReal, abs) !== 'inside') {
    if (resolvesInsideProject(cwd, abs)) keepIfUnreadable(reads, OPENSPEC_AGENTS_FILE, abs)
    return
  }
  try {
    out.set(OPENSPEC_AGENTS_FILE, scanned(OPENSPEC_AGENTS_FILE, abs))
  } catch (error) {
    recordRead(reads, 'fails', OPENSPEC_AGENTS_FILE, error)
  }
}

/** A home skill file a home-scoped row's skills dir holds, with the cospec skill that replaces it. */
type HomeSkillFile = { row: string; path: string; replacement: string } & (
  | { bytes: Uint8Array; text: string }
  /** One of upstream's skill names that cannot be looked at: why. */
  | { unread: string }
)

/**
 * Every `<dir>/<name>/SKILL.md` regular file under the home skills dir of each row in `rows`, in
 * table order, then by name. A row with no home skills dir, or whose dir does not exist,
 * contributes nothing.
 *
 * What cannot be read goes to `reads` by what the scan before edit-aware cleanup did with it
 * (design U): a skills dir it could not list, or a skill file it could not read, whatever its
 * name, is one it ended the run on. A skill it could not look at (its folder cannot be searched,
 * or is a link loop) it passed over: one at one of upstream's skill names is returned as unread,
 * to be kept and listed; any other, cospec's own included, is skipped. Without `reads`, a listed
 * failure propagates.
 */
function homeSkillFiles(
  rows: readonly string[],
  table: readonly HarnessAdapter[],
  reads: ScanReads,
): HomeSkillFile[] {
  const out: HomeSkillFile[] = []
  for (const row of table) {
    const dir = homeSkillsDir(row)
    if (dir === undefined || !rows.includes(row.id) || !existsSync(dir)) continue
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch (error) {
      recordRead(reads, 'stops', dir, error)
      continue
    }
    for (const name of names.toSorted()) {
      const file = join(dir, name, SKILL_FILE)
      const replacement = join(dir, name.replace(/^openspec-/, 'cospec-'), SKILL_FILE)
      let isFile: boolean
      try {
        isFile = lstatSync(file).isFile()
      } catch (error) {
        if (isAbsent(error)) continue
        if (!(OPENSPEC_SKILL_DIRS as readonly string[]).includes(name)) {
          recordRead(reads, 'skip', file, error)
          continue
        }
        const unread = readFailure(file, error)
        if (unread === undefined) throw error
        out.push({ row: row.id, path: file, replacement, unread })
        continue
      }
      if (!isFile) continue
      let bytes: Uint8Array
      try {
        bytes = readFileSync(file)
      } catch (error) {
        if (errnoCode(error) !== 'ENOENT') recordRead(reads, 'stops', file, error)
        continue
      }
      out.push({ row: row.id, path: file, replacement, bytes, text: lenientText(bytes) })
    }
  }
  return out
}

const errnoCode = (error: unknown): unknown => (error as NodeJS.ErrnoException | undefined)?.code

/**
 * How a legacy copy and its legacy-move destination relate through a symbolic link: `link`, the
 * first link on the destination's path (its tool root, a folder below it, or the file itself)
 * when the destination resolves to the copy; or `unresolved`, the destination, when where it
 * leads cannot be told (a link loop, or a folder on the way that cannot be looked into), with
 * the error that said so.
 */
export type LegacyLink = { link: string } | { unresolved: string; error: unknown }

/** Errnos that leave where a path leads unknown: a loop, or a folder that cannot be searched. */
const UNRESOLVABLE = new Set(['ELOOP', 'EACCES', 'EPERM'])

/**
 * Whether the project file `relpath` is a legacy copy (`.kimi/…`) a link on its legacy-move
 * destination's path (`.kimi-code/…`) leads to, or that destination itself reached through such
 * a link: either way both names are one file, and the tool reads it through the link, so deleting
 * it under either name would take the file the link leads to (and leave a file link dangling).
 * The link may be the destination's tool root, any folder below it, or the file. A destination
 * that is missing, holds a file of its own, or passes through a link that leads nowhere (dangling)
 * is no such link. A link loop, or a folder that cannot be looked into, on the destination's path
 * is `unresolved`, never "no link". Undefined for every other file.
 */
export function legacyLink(
  cwd: string,
  relpath: string,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
): LegacyLink | undefined {
  const pairs = [
    ...legacyMoveDestinations(relpath, table).map((to) => ({ copy: relpath, to })),
    ...legacyMoveSources(relpath, table).map((from) => ({ copy: from, to: relpath })),
  ]
  for (const { copy, to } of pairs) {
    try {
      const link = firstLinkOn(cwd, to)
      if (link === undefined) continue
      const there = resolvedOrMissing(join(cwd, to))
      if (there !== undefined && there === resolvedOrMissing(join(cwd, copy))) return { link }
    } catch (error) {
      if (UNRESOLVABLE.has(String(errnoCode(error)))) return { unresolved: to, error }
      throw error
    }
  }
  return undefined
}

/**
 * {@link legacyLink}'s link, for the deleter's re-check right before it deletes: a loop or a
 * folder that cannot be looked into throws its error, which the deleter's one table decides.
 */
export function linkLeadingHere(
  cwd: string,
  relpath: string,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
): string | undefined {
  const found = legacyLink(cwd, relpath, table)
  if (found === undefined) return undefined
  if ('unresolved' in found) throw found.error
  return found.link
}

/**
 * The first symbolic link on the project path `relpath`, from its first segment (a tool root)
 * down to the file; undefined when there is none, or when a segment is missing before one is met.
 */
function firstLinkOn(cwd: string, relpath: string): string | undefined {
  const segments = relpath.split('/')
  for (let i = 1; i <= segments.length; i++) {
    const at = segments.slice(0, i).join('/')
    let isLink: boolean
    try {
      isLink = lstatSync(join(cwd, at)).isSymbolicLink()
    } catch (error) {
      if (isAbsent(error)) return undefined
      throw error
    }
    if (isLink) return at
  }
  return undefined
}

/** Where `abs` resolves; undefined when it, or what a link on its way leads to, is not there. */
function resolvedOrMissing(abs: string): string | undefined {
  try {
    return realPathByName(abs)
  } catch (error) {
    if (isAbsent(error)) return undefined
    throw error
  }
}

/**
 * The openspec skills a home-scoped row left under its home skills dir, each with the absolute
 * cospec skill that replaces it, by today's provenance (`isOpsxLeftover`). `rows` are the ids to
 * read. The classification (`classifyLeftovers`) reads the same files, and records what cannot be
 * read in `reads` as it does; without `reads`, a listed failure propagates.
 */
export function homeSkillLeftovers(
  rows: readonly string[],
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  reads: ScanReads = scanReads(true),
): { row: string; path: string; replacement: string }[] {
  return homeSkillFiles(rows, table, reads).flatMap((f) =>
    'text' in f && isOpsxLeftover(`${basename(dirname(f.path))}/${SKILL_FILE}`, f.text)
      ? [{ row: f.row, path: f.path, replacement: f.replacement }]
      : [],
  )
}

/**
 * The scanned files that are openspec leftovers by today's provenance. `isOpsxLeftover` decides
 * each file alone; the `.openspec-target` marker is the one file whose provenance is its path and
 * shape, and it names the owner of the binary's `openspec-*` skills, so it is listed only once
 * none of those skills is left under the root for it to describe (one the user wrote stays, and
 * keeps it). Whether a listed file is removable is the deleter's proof, not this list's.
 */
export function opsxLeftoverFiles(
  files: readonly { relpath: string; text: string }[],
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
): { relpath: string; text: string }[] {
  const hits = files.filter(
    (f) => f.relpath !== SHARED_ROOT_MARKER && isOpsxLeftover(f.relpath, f.text, table),
  )
  const marker = files.find((f) => f.relpath === SHARED_ROOT_MARKER)
  if (marker === undefined || !TARGET_MARKER_CONTENT.test(marker.text)) return hits
  const removed = new Set(hits.map((f) => f.relpath))
  const skillsLeft = files.some(
    (f) =>
      f.relpath.startsWith(`${OPSX_SHARED_SKILL_ROOT}/openspec-`) &&
      f.relpath.split('/').at(-1) === SKILL_FILE &&
      !removed.has(f.relpath),
  )
  return skillsLeft ? hits : [...hits, marker]
}

const directoryEntriesOnly = new WeakMap<readonly HarnessAdapter[], readonly HarnessAdapter[]>()

/**
 * Whether `relpath` is where a pre-opsx release wrote a slash command: a row's
 * `legacyCommandPaths` names it, and it is an `openspec-*` file or a `directory` entry's managed
 * name. At such a path cospec also requires both OpenSpec markers; the pinned binary checks them
 * only for `directory` entries and removes a `files` match by name.
 */
export function isPreOpsxCommandPath(
  relpath: string,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
): boolean {
  if (!isLegacyCommandPath(relpath, table)) return false
  if (basename(relpath).startsWith('openspec-')) return true
  let directories = directoryEntriesOnly.get(table)
  if (directories === undefined) {
    directories = table.map((row) => ({
      ...row,
      legacyCommandPaths: (row.legacyCommandPaths ?? []).filter((e) => e.type === 'directory'),
    }))
    directoryEntriesOnly.set(table, directories)
  }
  return isLegacyCommandPath(relpath, directories)
}

/** Whether the text's frontmatter says cospec wrote it. */
function cospecAuthored(text: string): boolean {
  const meta = splitFrontmatter(text).frontmatter?.metadata
  return (
    meta !== null &&
    typeof meta === 'object' &&
    (meta as Record<string, unknown>).author === MANAGED_AUTHOR
  )
}

export interface RemovalProofContext {
  /** What this run wrote: repo-relative project paths and absolute home paths. */
  emitted: ReadonlySet<string>
  /** `shared-root-marker` only: whether an `openspec-*` skill is still under `.agents/skills`. */
  sharedSkillsLeft?: boolean
  /** Test seam for rows the shipped table does not carry. */
  table?: readonly HarnessAdapter[]
}

/**
 * Whether `bytes` prove `target` removable under its rule (design C3): the "removable" answer of
 * the classification, and the only question the deleter asks before it deletes. Whole files need
 * valid UTF-8 and are vetoed when cospec wrote them (its frontmatter, or this run's output).
 *
 * - `released-file`: a released path other than the marker's, released bytes, and both OpenSpec
 *   markers at a pre-opsx command path;
 * - `openspec-agents`: the literal `openspec/AGENTS.md`, opening as every release's did, released
 *   bytes;
 * - `shared-root-marker`: the literal marker path, one shared-root id and a newline, and no
 *   `openspec-*` skill left beside it;
 * - `home-skill`: `<dir>/openspec-<skill>/SKILL.md` for one of upstream's skill names, released
 *   bytes, and this run emitted `<dir>/cospec-<skill>/SKILL.md`;
 * - `codex-prompt`: one of the row's twelve `opsx-<workflow>.md` names, released bytes, and this
 *   run emitted the cospec skill that replaces it;
 * - `config-block`: one of the root config files, holding an own-line block a release wrote (the
 *   file is the user's; only the block is judged).
 *
 * Where the target sits on disk (containment, the home location, links) is the deleter's check.
 */
export function removalProof(
  target: Leftover,
  bytes: Uint8Array,
  ctx: RemovalProofContext,
): boolean {
  const text = decodeGenerated(bytes)
  if (text === undefined) return false
  const table: readonly HarnessAdapter[] = ctx.table ?? HARNESS_TABLE
  const { path } = target
  const project = target.scope === 'project'
  const vetoed = ctx.emitted.has(path) || cospecAuthored(text)
  switch (target.rule) {
    case 'released-file':
      // The marker is a released path holding released bytes too, but it goes only by its own
      // rule, once no skill is left for it to describe.
      return (
        project &&
        !vetoed &&
        path !== SHARED_ROOT_MARKER &&
        isReleasedPath(path) &&
        isReleasedContent(text) &&
        (!isPreOpsxCommandPath(path, table) || hasOpenSpecMarkers(text))
      )
    case 'openspec-agents':
      return (
        project &&
        !vetoed &&
        path === OPENSPEC_AGENTS_FILE &&
        opensAsReleasedAgents(text) &&
        isReleasedContent(text)
      )
    case 'shared-root-marker':
      return (
        project &&
        path === SHARED_ROOT_MARKER &&
        isSharedRootMarker(text) &&
        ctx.sharedSkillsLeft === false
      )
    case 'home-skill': {
      const name = basename(dirname(path))
      const replacement = join(
        dirname(dirname(path)),
        name.replace(/^openspec-/, 'cospec-'),
        SKILL_FILE,
      )
      return (
        !project &&
        !vetoed &&
        basename(path) === SKILL_FILE &&
        (OPENSPEC_SKILL_DIRS as readonly string[]).includes(name) &&
        isReleasedContent(text) &&
        ctx.emitted.has(replacement)
      )
    }
    case 'codex-prompt': {
      const row = table.find((r) => r.id === target.row)
      const replacement =
        row === undefined ? undefined : globalPromptReplacement(row, basename(path))
      return (
        !project &&
        !vetoed &&
        replacement !== undefined &&
        isReleasedContent(text) &&
        ctx.emitted.has(replacement)
      )
    }
    case 'config-block':
      return project && LEGACY_CONFIG_FILES.includes(path) && hasReleasedOpenSpecBlock(text)
  }
}

/** What a leftover is: not one, removable, or kept for a reason. */
export type Verdict =
  | { leftover: false }
  | { leftover: true; removable: true }
  | { leftover: true; removable: false; reason: KeptReason }

/**
 * What is left at `.agents/skills/openspec-*` once this run's removals are done: nothing; only
 * leftover skills that are kept, or entries the scan could not judge (a link, a folder, an
 * unreadable one); or a skill that is not a leftover at all.
 */
export type SharedSkillsLeft = 'none' | 'kept' | 'other'

export interface JudgeContext {
  /** What this run wrote: repo-relative project paths and absolute home paths. */
  emitted: ReadonlySet<string>
  /** `shared-root-marker` only. Absent, a skill is assumed kept: the marker is listed, not removed. */
  sharedSkills?: SharedSkillsLeft
  /** Test seam for rows the shipped table does not carry. */
  table?: readonly HarnessAdapter[]
}

const NOT_A_LEFTOVER: Verdict = { leftover: false }
const REMOVABLE: Verdict = { leftover: true, removable: true }
const kept = (reason: KeptReason): Verdict => ({ leftover: true, removable: false, reason })

/**
 * The verdict for one candidate, from its bytes alone (design C1, C3). "Removable" is
 * `removalProof`'s answer and nothing else, so the deleter, which asks `removalProof` again on the
 * bytes it reads itself, can never delete what this would not call removable. The rest decides
 * only how a file that stays is listed, and never lists less than today's scan listed:
 *
 * - whole files (`released-file`, `openspec-agents`, `home-skill`): cospec's own output is not a
 *   leftover; otherwise removable by proof; otherwise a file today's provenance accepts is kept,
 *   `edited` when its bytes are not release output, else `unrecognized-path` (release output, but
 *   not where a release wrote that file), or for a home skill whose bytes are released and name
 *   is upstream's, `not-replaced`; any other file is the user's and not a leftover, an edited
 *   release file whose edit took away what provenance reads included (design non-goal);
 * - `codex-prompt` (listed by name, as today): removable by proof, else `edited` unless its bytes
 *   are released, then `not-replaced`;
 * - `shared-root-marker`: not a leftover unless it has today's one-token shape and no skill that
 *   is not a leftover remains; `skills-kept` while kept leftover skills remain; then removable by
 *   proof, else `edited`;
 * - `config-block`: not a leftover without both markers; `markers-share-line` when no block stands
 *   on its own lines; removable by proof, else `edited`.
 */
export function judge(target: Leftover, bytes: Uint8Array, ctx: JudgeContext): Verdict {
  const table: readonly HarnessAdapter[] = ctx.table ?? HARNESS_TABLE
  const proof = (sharedSkillsLeft?: boolean): boolean =>
    removalProof(target, bytes, { emitted: ctx.emitted, table, sharedSkillsLeft })
  const released = (): boolean => {
    const decoded = decodeGenerated(bytes)
    return decoded !== undefined && isReleasedContent(decoded)
  }
  const text = lenientText(bytes)
  switch (target.rule) {
    case 'released-file':
    case 'openspec-agents':
    case 'home-skill': {
      if (ctx.emitted.has(target.path) || cospecAuthored(text)) return NOT_A_LEFTOVER
      if (proof()) return REMOVABLE
      const home = target.rule === 'home-skill'
      const name = basename(dirname(target.path))
      if (!isOpsxLeftover(home ? `${name}/${SKILL_FILE}` : target.path, text, table)) {
        return NOT_A_LEFTOVER
      }
      if (!released()) return kept('edited')
      if (home && (OPENSPEC_SKILL_DIRS as readonly string[]).includes(name)) {
        return kept('not-replaced')
      }
      return kept('unrecognized-path')
    }
    case 'codex-prompt':
      if (proof()) return REMOVABLE
      return kept(released() ? 'not-replaced' : 'edited')
    case 'shared-root-marker': {
      if (!TARGET_MARKER_CONTENT.test(text)) return NOT_A_LEFTOVER
      const left = ctx.sharedSkills ?? 'kept'
      if (left === 'other') return NOT_A_LEFTOVER
      if (left === 'kept') return kept('skills-kept')
      return proof(false) ? REMOVABLE : kept('edited')
    }
    case 'config-block':
      if (!hasOpenSpecMarkers(text)) return NOT_A_LEFTOVER
      if (removeMarkerBlock(text) === text) return kept('markers-share-line')
      return proof() ? REMOVABLE : kept('edited')
  }
}

export interface ClassifyOptions {
  /** The rows whose home leftovers are read: `init`'s selected harnesses, `doctor`'s home rows. */
  homeRows: readonly string[]
  /** What this run wrote: repo-relative project paths and absolute home paths. */
  emitted?: ReadonlySet<string>
  /** False: the project is not scanned (a pointer repo keeps its local files). Default true. */
  project?: boolean
  /**
   * The reads that fail (design U) are recorded here, project ones first; without it, such a
   * failure propagates. A leftover candidate the scan before edit-aware cleanup never read is not
   * one: it is kept, as `unreadable`, either way.
   */
  unreadable?: UnreadablePath[]
  /** Where a row's global prompts resolve (`CODEX_HOME`); `process.env` when absent. */
  env?: NodeJS.ProcessEnv
  /** False: global prompts are neither read nor listed (`doctor` never reports them). Default true. */
  globalPrompts?: boolean
  /** Test seam for rows the shipped table does not carry. */
  table?: readonly HarnessAdapter[]
  /**
   * Receives every leftover, removable or kept (the same objects the two lists hold), in the order
   * it was found (project files by path, root config blocks in the binary's order, then home
   * files), which the two lists alone cannot give back.
   */
  found?: Leftover[]
}

/**
 * Every leftover cospec knows of, classified (design C3): project files (sorted by path, the
 * marker among them), root config blocks (in the binary's order), then home files (global prompts,
 * then home skills). A candidate that cannot be read where the scan before edit-aware cleanup
 * never read it, or found it by name only, is kept as `unreadable` and never judged (design U).
 * `init` and `doctor` both read this one answer; it writes nothing.
 */
export function classifyLeftovers(cwd: string, opts: ClassifyOptions): Classification {
  const table: readonly HarnessAdapter[] = opts.table ?? HARNESS_TABLE
  const emitted = opts.emitted ?? new Set<string>()
  const ctx: JudgeContext = { emitted, table }
  const propagate = opts.unreadable === undefined
  const fileReads = scanReads(propagate)
  const blockReads = scanReads(propagate)
  const homeReads = scanReads(propagate)
  const out: Classification = { removable: [], kept: [], stopped: { project: false, home: false } }
  const take = (
    target: Leftover,
    verdict: Verdict,
    note: { link?: string; error?: string } = {},
  ): void => {
    if (!verdict.leftover) return
    // One object per leftover in `found` and in the list it lands in, so a caller can key on it.
    if (verdict.removable) {
      opts.found?.push(target)
      out.removable.push(target)
      return
    }
    const entry: KeptLeftover = {
      ...target,
      reason: verdict.reason,
      ...(note.error === undefined ? {} : { error: note.error }),
      ...(note.link === undefined ? {} : { link: note.link }),
    }
    opts.found?.push(entry)
    out.kept.push(entry)
  }
  const keepUnread = (target: Leftover, error: string): void => {
    const entry: KeptLeftover = { ...target, reason: 'unreadable', error }
    opts.found?.push(entry)
    out.kept.push(entry)
  }
  const fileRule = (relpath: string): LeftoverRule =>
    relpath === SHARED_ROOT_MARKER
      ? 'shared-root-marker'
      : relpath === OPENSPEC_AGENTS_FILE
        ? 'openspec-agents'
        : 'released-file'

  if (opts.project ?? true) {
    const files = leftoverScanFiles(cwd, table, fileReads)
    const verdicts = new Map<string, Verdict>()
    // A legacy copy a link on its new path leads to, under either name, is kept whatever its
    // bytes: deleting it would take the file the link leads to. One whose link cannot be resolved
    // is kept as unread, with the error that said so.
    const notes = new Map<string, { link?: string; error?: string }>()
    for (const f of files) {
      if (f.relpath === SHARED_ROOT_MARKER) continue
      const verdict = judge(projectFile(fileRule(f.relpath), f.relpath), f.bytes, ctx)
      const via = verdict.leftover ? legacyLink(cwd, f.relpath, table) : undefined
      if (via === undefined) verdicts.set(f.relpath, verdict)
      else if ('link' in via) {
        notes.set(f.relpath, { link: via.link })
        verdicts.set(f.relpath, kept('link-target'))
      } else {
        const error = readFailure(via.unresolved, via.error)
        if (error === undefined) throw via.error
        notes.set(f.relpath, { error })
        verdicts.set(f.relpath, kept('unreadable'))
      }
    }
    const marker = files.find((f) => f.relpath === SHARED_ROOT_MARKER)
    if (marker !== undefined) {
      const sharedSkills = sharedSkillsAfterRemoval(cwd, files, verdicts)
      verdicts.set(
        marker.relpath,
        judge(projectFile('shared-root-marker', marker.relpath), marker.bytes, {
          ...ctx,
          sharedSkills,
        }),
      )
    }
    // Read and unread files in one path order, as `found` lists the project's files.
    for (const entry of [...files, ...fileReads.unread].toSorted((a, b) =>
      pathOf(a).localeCompare(pathOf(b)),
    )) {
      if ('relpath' in entry) {
        take(
          projectFile(fileRule(entry.relpath), entry.relpath),
          verdicts.get(entry.relpath)!,
          notes.get(entry.relpath),
        )
      } else keepUnread(projectFile(fileRule(entry.path), entry.path), entry.error)
    }
    const blocks = findLegacyConfigBlocks(cwd, blockReads)
    // Stripped in place, a file changes under every hard link it has: one with a hard link none
    // of these names is may change outside the project, so its block is kept, not stripped.
    const hardLinked = new Set(
      configFileNames(
        cwd,
        blocks.map((b) => b.relpath),
      ).flatMap((g) => (g.nlink !== undefined && g.nlink > BigInt(g.links) ? g.names : [])),
    )
    for (const relpath of LEGACY_CONFIG_FILES) {
      const target: Leftover = {
        scope: 'project',
        path: relpath,
        kind: 'block',
        rule: 'config-block',
      }
      const block = blocks.find((b) => b.relpath === relpath)
      if (block !== undefined) {
        const verdict = judge(target, block.bytes, ctx)
        take(
          target,
          verdict.leftover && verdict.removable && hardLinked.has(relpath)
            ? kept('hard-linked')
            : verdict,
        )
      }
      const unread = blockReads.unread.find((u) => u.path === relpath)
      if (unread !== undefined) keepUnread(target, unread.error)
    }
  }

  const prompts = opts.globalPrompts ?? true
  for (const prompt of prompts
    ? findGlobalPromptLeftovers(opts.homeRows, { env: opts.env, table })
    : []) {
    const target: Leftover = {
      scope: 'home',
      path: prompt.path,
      kind: 'file',
      rule: 'codex-prompt',
      row: prompt.row,
      replacement: prompt.replacement,
    }
    // Read now: the scan before edit-aware cleanup listed a prompt by name without reading it, so
    // one that cannot be read is still listed, kept as unread, and never judged.
    let bytes: Uint8Array
    try {
      bytes = readFileSync(prompt.path)
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') continue
      const unread = readFailure(prompt.path, error)
      if (unread === undefined) throw error
      keepUnread(target, unread)
      continue
    }
    take(target, judge(target, bytes, ctx))
  }
  for (const skill of homeSkillFiles(opts.homeRows, table, homeReads)) {
    const target: Leftover = {
      scope: 'home',
      path: skill.path,
      kind: 'file',
      rule: 'home-skill',
      row: skill.row,
      replacement: skill.replacement,
    }
    if ('unread' in skill) keepUnread(target, skill.unread)
    else take(target, judge(target, skill.bytes, ctx))
  }
  opts.unreadable?.push(...fileReads.failed, ...blockReads.failed, ...homeReads.failed)
  const projectStopped = fileReads.stopped || blockReads.stopped
  out.stopped = { project: projectStopped, home: projectStopped || homeReads.stopped }
  return out
}

/**
 * The project files a classification lets `cospec init --remove-opsx` delete: its removable
 * project files, none while a failed read stops the project's removals. A file the scan never
 * lists (one reached through a link) is not among them.
 */
export function removableProjectFiles(c: Classification): Set<string> {
  if (c.stopped.project) return new Set()
  return new Set(
    c.removable.filter((l) => l.scope === 'project' && l.kind === 'file').map((l) => l.path),
  )
}

const pathOf = (entry: ScannedFile | UnreadablePath): string =>
  'relpath' in entry ? entry.relpath : entry.path

function projectFile(rule: LeftoverRule, path: string): Leftover {
  return { scope: 'project', path, kind: 'file', rule }
}

/**
 * What stays at `.agents/skills/openspec-*` once the removable leftovers are gone: every scanned
 * skill file under that prefix, and anything at `<openspec-*>/SKILL.md` on disk the scan did not
 * list (a link, a folder, one in a nested checkout or an unreadable folder), which counts as a
 * kept skill the marker still describes, as the deleter counts it before removing the marker.
 */
function sharedSkillsAfterRemoval(
  cwd: string,
  files: readonly ScannedFile[],
  verdicts: ReadonlyMap<string, Verdict>,
): SharedSkillsLeft {
  const prefix = `${OPSX_SHARED_SKILL_ROOT}/openspec-`
  const entries = new Set(
    files
      .filter((f) => f.relpath.startsWith(prefix) && basename(f.relpath) === SKILL_FILE)
      .map((f) => f.relpath),
  )
  for (const relpath of sharedSkillEntriesOnDisk(cwd)) entries.add(relpath)
  let left: SharedSkillsLeft = 'none'
  for (const relpath of entries) {
    const verdict = verdicts.get(relpath)
    if (verdict === undefined) left = 'kept'
    else if (!verdict.leftover) return 'other'
    else if (!verdict.removable) left = 'kept'
  }
  return left
}

/** `.agents/skills/<openspec-*>/SKILL.md` for each such entry on disk, whatever it is. */
function sharedSkillEntriesOnDisk(cwd: string): string[] {
  let names: string[]
  try {
    names = readdirSync(join(cwd, OPSX_SHARED_SKILL_ROOT))
  } catch (error) {
    const code = errnoCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return []
    throw error
  }
  return names
    .filter((name) => name.startsWith('openspec-'))
    .map((name) => `${OPSX_SHARED_SKILL_ROOT}/${name}/${SKILL_FILE}`)
    .filter((relpath) => {
      try {
        lstatSync(join(cwd, relpath))
        return true
      } catch (error) {
        const code = errnoCode(error)
        if (code === 'ENOENT' || code === 'ENOTDIR') return false
        // A skill folder that cannot be looked into, or a link loop, is not proof that no skill is
        // left: the marker stays with it.
        if (code === 'EACCES' || code === 'EPERM' || code === 'ELOOP') return true
        throw error
      }
    })
}
