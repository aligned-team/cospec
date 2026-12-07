import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { errnoMessage } from '../core/errno.ts'
import { assertPathWithin } from '../core/glob.ts'
import {
  nearestUnsearchable,
  type ReadFailures,
  readManaged,
  statManaged,
} from '../core/managed-read.ts'
import {
  HARNESS_TABLE,
  type HarnessAdapter,
  legacySkillsRoots,
  SKILL_FILE,
  skillsRoot,
} from './adapters.ts'
import { hasHomeSkillEvidence } from './home-root.ts'
import { readWorkflowManifest } from './render.ts'

// One skills root can hold one rendered variant of each skill. When several rows resolve to
// the same project skills root (`amp`, `antigravity`, `codex`, `gsd`, `zed` and `agents` all
// use `.agents/skills`), exactly one of them writes it. This is a port of the pinned binary's
// `core/shared-skill-target.js`, with two deliberate differences: the marker is
// `.cospec-target` (upstream's `.openspec-target` names the owner of OpenSpec's own
// `openspec-*` skills, never cospec's), and content inference is replaced by cospec's
// pre-marker evidence, because cospec's shared bodies always spell both `$cospec-` and
// `/cospec-`, so a body cannot tell codex from agents.

/** The ownership marker's file name, inside the shared skills root. */
export const SHARED_TARGET_MARKER = '.cospec-target'

/** The vendor-neutral row an unmarked shared root keeps, as upstream's arbiter does. */
const NEUTRAL_ID = 'agents'
/** Upstream's preferred fresh owner: its skills spell both the Codex and the generic form. */
const DUAL_SPELLING_ID = 'codex'

/**
 * The rows that share `.agents/skills`, in the pinned binary's `AI_TOOLS` order (amp,
 * antigravity, codex, gsd, zed, agents). Upstream sorts each shared root's group by that order
 * before its arbiter reads `group[0]` or finds the first row with legacy skills, so cospec's
 * table order (agents ahead of zed) would pick a different writer. A row not listed sorts after, in table
 * order. The contract test `harness-matrix.test.ts` holds this list to the pinned dist.
 */
export const SHARED_ROOT_UPSTREAM_ORDER: readonly string[] = [
  'amp',
  'antigravity',
  'codex',
  'gsd',
  'zed',
  'agents',
]

function skillNames(): string[] {
  return readWorkflowManifest().workflows.map((w) => w.skill)
}

function errnoCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('code' in err)) return undefined
  const { code } = err as { code: unknown }
  return typeof code === 'string' ? code : undefined
}

/**
 * Whether `relpath` stays inside `cwd`, symlinks included. A path that leaves it is no
 * ownership signal (upstream's `assertProjectArtifactPath`), and neither is one that is, or runs
 * through, a link loop (`ELOOP`), which upstream's reads treat as no signal too: the generated
 * write that follows refuses it as a loop. A path this process may not resolve for a permission
 * (`EACCES`, `EPERM`) is neither inside nor outside: `unreadable` carries the error, and the
 * marker's reader lists it. Any other errno failure while proving it is not a containment answer
 * and propagates.
 */
function projectPath(cwd: string, relpath: string): boolean | { unreadable: unknown } {
  try {
    assertPathWithin(cwd, join(cwd, relpath))
    return true
  } catch (err) {
    const code = errnoCode(err)
    if (code === 'EACCES' || code === 'EPERM') return { unreadable: err }
    if (code !== undefined && code !== 'ELOOP') throw err
    return false
  }
}

function isProjectPath(cwd: string, relpath: string): boolean {
  return projectPath(cwd, relpath) === true
}

function projectFileExists(cwd: string, relpath: string): boolean {
  if (!isProjectPath(cwd, relpath)) return false
  const stat = statManaged(join(cwd, relpath), { existenceTest: true })
  return stat.state === 'stat'
}

/** The answer for a marker that exists but cannot be read: the root's writer is not known. */
export const UNKNOWN_WRITER: unique symbol = Symbol('unknown shared-root writer')

/**
 * The marker naming a shared root's writer, trimmed; a missing or blank one is no signal. A
 * marker that cannot be read for a permission, or sits below a directory nothing may search,
 * leaves the writer unknown, not absent: it is listed in `reads` (the directory, when that is
 * what cannot be searched) and the answer is {@link UNKNOWN_WRITER}, so no row is guessed for the
 * root. A directory, a path under a file and a loop stay no signal: the marker is also a
 * generated file, which the run's own write then reports.
 */
export function readSharedSkillTarget(
  cwd: string,
  root: string,
  reads?: ReadFailures,
): string | typeof UNKNOWN_WRITER | undefined {
  const relpath = `${root}/${SHARED_TARGET_MARKER}`
  const contained = projectPath(cwd, relpath)
  if (contained === false) return undefined
  if (contained !== true) {
    // The directory nothing may search is the failed file when that is what cannot be resolved.
    reads?.add(
      nearestUnsearchable(cwd, join(cwd, relpath)) ?? relpath,
      errnoMessage(contained.unreadable) ?? String(contained.unreadable),
    )
    return UNKNOWN_WRITER
  }
  const read = readManaged(join(cwd, relpath))
  if (read.state === 'absent') return undefined
  if (read.state === 'text') return read.text.trim() || undefined
  if (errnoCode(read.cause) === 'EISDIR') return undefined
  // The marker is tracked, so a directory above it nothing may search is the failed file.
  reads?.add(nearestUnsearchable(cwd, join(cwd, relpath)) ?? relpath, read.error)
  return UNKNOWN_WRITER
}

/** Whether `root` already holds one of cospec's skills (upstream's `hasCurrentSkills`). */
function hasCurrentSkills(cwd: string, root: string): boolean {
  return skillNames().some((skill) => projectFileExists(cwd, `${root}/${skill}/${SKILL_FILE}`))
}

/** Whether the row still has a cospec skill under one of its legacy roots. */
function hasLegacySkills(cwd: string, row: HarnessAdapter): boolean {
  return legacySkillsRoots(row).some((root) => hasCurrentSkills(cwd, root))
}

/**
 * cospec's pre-marker evidence, standing where upstream infers the owner from skill bodies:
 * the Codex row's rules file, or a cospec skill left in its legacy `.codex/skills` tree,
 * means `codex`. Nothing on disk can mean `agents`.
 */
function preMarkerOwner(cwd: string, table: readonly HarnessAdapter[]): string | undefined {
  const codex = table.find((r) => r.id === DUAL_SPELLING_ID)
  if (codex === undefined) return undefined
  const rules = codex.rulesPath !== undefined && projectFileExists(cwd, codex.rulesPath)
  return rules || hasLegacySkills(cwd, codex) ? codex.id : undefined
}

function tableIndex(table: readonly HarnessAdapter[], id: string): number {
  const index = table.findIndex((r) => r.id === id)
  if (index === -1) throw new Error(`internal: no harness adapter row for '${id}'`)
  return index
}

/**
 * The given rows grouped by project skills root, each group in upstream's `AI_TOOLS` order
 * (`SHARED_ROOT_UPSTREAM_ORDER`, then table order). A home-scoped row has no project root to
 * share and is returned alone under its own key.
 */
function groupByRoot(
  ids: readonly string[],
  table: readonly HarnessAdapter[],
): Map<string, HarnessAdapter[]> {
  const rank = (r: HarnessAdapter): number => {
    const at = SHARED_ROOT_UPSTREAM_ORDER.indexOf(r.id)
    return at === -1 ? SHARED_ROOT_UPSTREAM_ORDER.length : at
  }
  const rows = [...new Set(ids)]
    .toSorted((a, b) => tableIndex(table, a) - tableIndex(table, b))
    .map((id) => table[tableIndex(table, id)]!)
  const groups = new Map<string, HarnessAdapter[]>()
  for (const r of rows) {
    const { root, scope } = skillsRoot(r)
    const key = scope === 'project' ? root : `home:${r.id}`
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  // `toSorted` is stable, so rows of equal rank keep table order.
  return new Map(
    [...groups].map(([key, group]) => [key, group.toSorted((a, b) => rank(a) - rank(b))]),
  )
}

/**
 * The one selected row that renders each skills root (upstream's `resolveSharedSkillWriters`).
 * A row alone on its root is its own writer. Otherwise the preferred pool is the selected
 * rows with no command surface when any is selected, else all of them, and the writer is
 * the first of: the marker's row, the pre-marker evidence's row, `agents` when the root
 * already holds a cospec skill, `codex`, the pool's first row in upstream's `AI_TOOLS` order.
 */
export function resolveSharedSkillWriters(
  cwd: string,
  ids: readonly string[],
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  reads?: ReadFailures,
): Set<string> {
  const writers = new Set<string>()
  for (const [root, group] of groupByRoot(ids, table)) {
    if (group.length === 1) {
      writers.add(group[0]!.id)
      continue
    }
    const marker = readSharedSkillTarget(cwd, root, reads)
    // A marker that cannot be read leaves the root with no writer for this run: guessing one
    // could rewrite every skill in it for another row (design D6).
    if (marker === UNKNOWN_WRITER) continue
    const skillsNative = group.filter((r) => r.commands === undefined)
    const pool = skillsNative.length > 0 ? skillsNative : group
    const pick = (id: string | undefined) => pool.find((r) => r.id === id)
    const owner =
      pick(marker) ??
      pick(preMarkerOwner(cwd, table)) ??
      (hasCurrentSkills(cwd, root) ? pick(NEUTRAL_ID) : undefined) ??
      pick(DUAL_SPELLING_ID) ??
      pool[0]!
    writers.add(owner.id)
  }
  return writers
}

/**
 * The row each group of `ids` that shares a skills root was last written for (upstream's
 * `reconcileSharedSkillTargets`), in table order across roots: the marker's row, the pre-marker
 * evidence's row, `agents` when the root holds a cospec skill, a row whose legacy root still
 * holds one, else `agents`. With `agents` absent from the group, its first row in upstream's order stands in.
 */
export function reconcileSharedSkillTargets(
  cwd: string,
  ids: readonly string[],
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  reads?: ReadFailures,
): string[] {
  const reconciled: string[] = []
  for (const [root, group] of groupByRoot(ids, table)) {
    if (group.length === 1) {
      reconciled.push(group[0]!.id)
      continue
    }
    const marker = readSharedSkillTarget(cwd, root, reads)
    // Whose root this is cannot be told from a marker that cannot be read: no row is named.
    if (marker === UNKNOWN_WRITER) continue
    const pick = (id: string | undefined) => group.find((r) => r.id === id)
    const neutral = pick(NEUTRAL_ID) ?? group[0]!
    const owner =
      pick(marker) ??
      pick(preMarkerOwner(cwd, table)) ??
      (hasCurrentSkills(cwd, root) ? neutral : undefined) ??
      group.find((r) => hasLegacySkills(cwd, r)) ??
      neutral
    reconciled.push(owner.id)
  }
  return reconciled.toSorted((a, b) => tableIndex(table, a) - tableIndex(table, b))
}

/** The table's rows on `row`'s project skills root, `row` included. */
function rowsSharingRoot(row: HarnessAdapter, table: readonly HarnessAdapter[]): HarnessAdapter[] {
  if (row.skillsDir === undefined) return [row]
  return table.filter((r) => r.skillsDir === row.skillsDir)
}

/**
 * Whether `id` is the writer of its skills root here (upstream's `isSharedSkillTargetActive`):
 * always, for a root no other table row shares; otherwise when reconciling every row of the
 * table on that root resolves to it. `update` and `doctor` ask this before reading a shared
 * root's skills as evidence for a row.
 */
export function isSharedSkillTargetActive(
  cwd: string,
  id: string,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  reads?: ReadFailures,
): boolean {
  const row = table[tableIndex(table, id)]!
  const sharing = rowsSharingRoot(row, table)
  if (sharing.length < 2) return true
  return reconcileSharedSkillTargets(
    cwd,
    sharing.map((r) => r.id),
    table,
    reads,
  ).includes(id)
}

/**
 * The row that already owns `id`'s shared skills root, when a DIFFERENT one does (upstream's
 * `sharedSkillRootOwner`): only a root that already carries an ownership signal, a marker or a
 * cospec skill, has an owner, so a first run on an empty root claims nothing.
 */
export function sharedSkillRootOwner(
  cwd: string,
  id: string,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  reads?: ReadFailures,
): string | undefined {
  const row = table[tableIndex(table, id)]!
  const sharing = rowsSharingRoot(row, table)
  if (sharing.length < 2) return undefined
  const { root } = skillsRoot(row)
  const marker = readSharedSkillTarget(cwd, root, reads)
  if (marker === UNKNOWN_WRITER) return undefined
  const signal = marker !== undefined || hasCurrentSkills(cwd, root)
  if (!signal) return undefined
  const owner = reconcileSharedSkillTargets(
    cwd,
    sharing.map((r) => r.id),
    table,
    reads,
  )[0]
  return owner !== undefined && owner !== id ? owner : undefined
}

/**
 * `ids` plus, for each selected row but `codex` (which consolidates its own legacy tree), the
 * configured row that already owns its shared skills root, so the arbiter sees the owner and
 * keeps its marker instead of flipping it to a row selected beside it (upstream's
 * `validateTools`). `configured` is the rows already set up in `cwd`. The result keeps `ids`
 * first, in order.
 */
export function withSharedRootOwners(
  cwd: string,
  ids: readonly string[],
  configured: ReadonlySet<string>,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  reads?: ReadFailures,
): string[] {
  const out = [...ids]
  for (const id of ids) {
    if (id === DUAL_SPELLING_ID) continue
    const owner = sharedSkillRootOwner(cwd, id, table, reads)
    if (owner !== undefined && configured.has(owner) && !out.includes(owner)) out.push(owner)
  }
  return out
}

export interface SharedTargetMarker {
  relpath: string
  content: string
}

/**
 * The marker each writer stamps on its root: whenever a writer's project skills root is one
 * the table shares, even when it was selected alone (as upstream's `writeSharedSkillTarget`),
 * so a later run's arbiter and detection read the same answer.
 */
export function sharedTargetMarkers(
  writers: ReadonlySet<string>,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
): SharedTargetMarker[] {
  const markers: SharedTargetMarker[] = []
  for (const r of table) {
    if (!writers.has(r.id) || rowsSharingRoot(r, table).length < 2) continue
    markers.push({ relpath: `${skillsRoot(r).root}/${SHARED_TARGET_MARKER}`, content: `${r.id}\n` })
  }
  return markers
}

/**
 * The rows init auto-selects in `cwd`, in table order (upstream's `getAvailableTools`). A row
 * is available when one of its `detectionPaths` exists. A path ending in `/skills` is a shared
 * skills root, not an independent signal, so a row available only through one is kept only
 * when reconciling the available rows on that root resolves to it: an `.agents/skills` tree
 * selects its writer, not every row that reads it.
 */
export function availableHarnesses(
  cwd: string,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  reads?: ReadFailures,
): string[] {
  // An existence probe: a path behind a directory nothing may search is not told from a missing one.
  const exists = (relpath: string): boolean => existsSync(join(cwd, relpath))
  // A home-scoped row is available when its home skills directory holds a skill cospec or
  // OpenSpec wrote, so it is selected in every project on the machine, as upstream's is.
  const available = table.filter(
    (r) => r.detectionPaths.some(exists) || hasHomeSkillEvidence(r, ['cospec', 'openspec'], reads),
  )
  const active = new Set(
    reconcileSharedSkillTargets(
      cwd,
      available.filter((r) => r.skillsDir !== undefined).map((r) => r.id),
      table,
      reads,
    ),
  )
  const independent = (r: HarnessAdapter): boolean =>
    r.detectionPaths.some((p) => !p.endsWith('/skills') && exists(p))
  return available
    .filter((r) => r.skillsDir === undefined || independent(r) || active.has(r.id))
    .map((r) => r.id)
}
