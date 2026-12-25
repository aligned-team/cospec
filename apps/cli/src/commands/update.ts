// `cospec update` (DESIGN §2.2) plus the shared managed-file generation engine
// (§6.5) that `init` reuses. `update` re-composes every managed file — the 11
// schemas from canon and the harness files for every harness dir that already
// contains cospec-generated files (detection is by a `cospec-*` skill with
// `author: cospec` frontmatter; no config file). `--check` writes nothing and
// exits 1 on any drift (this is `generate:check` for the self-repo). `--force`
// clobbers user-modified managed files. `openspec/config.yaml`, changes, and
// specs are never touched.
//
// `--dry-run [--json]` (OpenSpec 1.15.0's `update --dry-run`) runs the same
// engine writing nothing and reports the plan: upstream's document
// (`changes[]` of `{path, action, tool}`, `notes`, `failures`, and `status` on
// an early failure, which exits 1), each change adding cospec's harness `row`
// and the `reason` it would change. Unlike `--check`, a pending change is not a
// failure: the dry run exits 0.
//
// Without a `path`, the installation is the nearest qualifying root at or above the
// working directory (`findInstallations`, shared with `doctor`): two or more get a
// numbered prompt on a terminal, else the nearest is acted on and the others are named on
// stderr. An explicit `path` is used as given and never walked up from. Every run names
// the installation and its settings source on two `Installation:`/`Settings:` lines, and
// `--json` carries them as an appended `installation` key (core/installation.ts).

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import type { CommandContext } from '../cli.ts'
import { openspecDir } from '../core/change.ts'
import { hasFlag } from '../core/command-table.ts'
import { isolatedWriteFailure } from '../core/errno.ts'
import { readGlobalSettings } from '../core/global-profile.ts'
import {
  canPromptInstallation,
  chooseInstallation,
  type InstallationChoice,
  installationDocument,
  installationLines,
  type InstallationSettings,
  othersNotice,
} from '../core/installation.ts'
import { isInteractive } from '../core/interactive.ts'
import {
  type AlsoAt,
  classifyManagedMarkdown,
  computeContentHash,
  CURRENT_GENERATED_BY,
  isKeptEdited,
  MANAGED_AUTHOR,
  type Manifest,
  MANIFEST_RELPATH,
  manifestPath,
  manifestUpToDate,
  normalizeEquivalent,
  readManifest,
  renderManaged,
  resolveContainedPath,
  splitFrontmatter,
  writeManifest,
  type WriteResult,
} from '../core/managed-files.ts'
import {
  errnoCodeOf,
  readEvidence,
  ReadFailures,
  readManaged,
  statEvidence,
  statManaged,
  type Unmeasured,
} from '../core/managed-read.ts'
import {
  assertInvocationDirectory,
  findInstallations,
  initSkipsProjectFiles,
  RootSelectionError,
} from '../core/root.ts'
import { composeAllTypes, TYPE_TABLE } from '../core/schema-compose.ts'
import {
  adapterFor,
  carriesFrontmatter,
  commandPath,
  HARNESS_TABLE,
  type HarnessAdapter,
  type HarnessName,
  legacySkillsRoots,
  removalRoots,
  SKILL_FILE,
  skillsRoot,
} from '../harness/adapters.ts'
import {
  assertCopilotCloudPaths,
  assertCopilotCloudRemovalPaths,
  classifyCloudFile,
  classifyCopilotAgentReconciliation,
  type CloudFileState,
  COPILOT_CLOUD_FILES,
  copilotAgentFrontmatter,
  type CopilotCloudDirective,
  CopilotCloudError,
  type CopilotCloudReport,
  copilotCloudUpdateLines,
  copilotHarnessId,
  copilotSelected,
  copilotSetupStepsContent,
  earlierSetupStepsHashes,
  emptyCopilotCloudReport,
  expectedCloudFailure,
  implicitCopilotCloudDirective,
  isCopilotCloudPath,
} from '../harness/copilot-cloud.ts'
import { type Delivery, ideRestartLine, zeroArtifactLine } from '../harness/delivery.ts'
import { hasHomeSkillEvidence, resolveHomeDir } from '../harness/home-root.ts'
import { classifyLeftovers, removableProjectFiles } from '../harness/leftover-classify.ts'
import {
  canAskLegacyConsent,
  consentLegacyMoves,
  fileIdentity,
  LEGACY_CODEX_SKILL_ROOT,
  legacyMoveEntries,
  legacyMoveLines,
  type LegacyMoveOptions,
  type LegacyToolMove,
  migrateLegacySkills,
  moveLegacyToolRoots,
  SHARED_SKILL_ROOT,
  withRemovableReleased,
} from '../harness/legacy-skills.ts'
import {
  assertWorkflowConditionalsResolved,
  commandWriteReason,
  skillWriteReason,
} from '../harness/optional-workflow.ts'
import { OPENSPEC_SKILL_DIRS } from '../harness/released-output.ts'
import { readWorkflowManifest, renderHarnessFiles } from '../harness/render.ts'
import {
  assertInsideProject,
  assertNoLinkLoop,
  isLoopRefusal,
  OutsideProjectError,
  probeRemove,
  probeWrite,
} from '../harness/scan-walk.ts'
import {
  isSharedSkillTargetActive,
  resolveSharedSkillWriters,
  sharedTargetMarkers,
} from '../harness/shared-root.ts'
import { selectWorkflows, workflowsLine } from '../harness/workflow-set.ts'

// --- harness detection -----------------------------------------------------

// Every root and marker below is read from the harness's HARNESS_TABLE row. Rows that share
// a skills root (`.agents/skills`) write it from one chosen writer (`harness/shared-root.ts`),
// so that tree is evidence only for its writer.

/**
 * Directories cospec owns and is therefore allowed to delete manifest-tracked
 * files from: the `openspec/` tree (schemas + templates) and every top-level dir
 * a harness row writes under (skills, commands, rules file and legacy skills
 * roots — e.g. `.codex`, which holds the codex rules file). Manifest keys are
 * untrusted (see `resolveContainedPath`); any key that does not resolve inside
 * one of these is ignored rather than joined onto cwd and deleted.
 */
const MANAGED_REMOVAL_ROOTS: readonly string[] = removalRoots()

function isCospecManagedMarkdown(text: string): boolean {
  const meta = readManagedMeta(text)
  return meta?.author === MANAGED_AUTHOR && typeof meta.contentHash === 'string'
}

interface ManagedMeta {
  author?: string
  generatedBy?: string
  contentHash?: string
}

function readManagedMeta(text: string): ManagedMeta | undefined {
  const { frontmatter } = splitFrontmatter(text)
  const meta = frontmatter?.metadata
  if (meta === null || typeof meta !== 'object') return undefined
  const record = meta as Record<string, unknown>
  return {
    author: typeof record.author === 'string' ? record.author : undefined,
    generatedBy: typeof record.generatedBy === 'string' ? record.generatedBy : undefined,
    contentHash: typeof record.contentHash === 'string' ? record.contentHash : undefined,
  }
}

/**
 * The path a report names `abspath` by: project-relative (`/`-joined) under `cwd`, absolute
 * otherwise (a home-scoped file, listed by its absolute path).
 */
export function shownPath(cwd: string, abspath: string): string {
  const rel = relative(cwd, abspath)
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? abspath : rel.split(sep).join('/')
}

/**
 * What the file system says of one path whose presence is evidence (design D13): `present` (a
 * markdown file cospec wrote, read by this run), `unreadable` (a file stands at that path and this
 * process cannot read it: it is there, at a path only cospec's generate writes, and is recorded in
 * `reads` in the role `blocks` says, design D2), `absent`, or {@link Unmeasured} (a directory
 * above it that nothing may search hides it, so it cannot be told from a missing one: nothing is
 * recorded, and the caller decides whether it is told).
 */
type Presence = 'present' | 'unreadable' | 'absent' | Unmeasured

function managedPresence(
  cwd: string,
  root: string,
  abspath: string,
  reads: ReadFailures | undefined,
  blocks = true,
): Presence {
  const read = readEvidence(root, abspath, shownPath(cwd, abspath), reads, {
    blocks,
    show: (dir) => shownPath(cwd, dir),
  })
  if (read.state === 'unmeasured' || read.state === 'unreadable') {
    return read.state === 'unreadable' ? 'unreadable' : read
  }
  return read.state === 'text' && isCospecManagedMarkdown(read.text) ? 'present' : 'absent'
}

/** Whether a presence says cospec's file stands there: read, or there and unreadable. */
const standsThere = (p: Presence): boolean => p === 'present' || p === 'unreadable'

/**
 * Whether a cospec-managed skill of any workflow sits under `root` (a project-relative base). A
 * legacy root's skill is what a migration removes, so an unreadable one blocks nothing. A skill
 * that cannot be measured is not evidence that one sits there.
 */
function hasManagedSkill(
  cwd: string,
  root: string,
  base: string,
  reads: ReadFailures | undefined,
  blocks = true,
): boolean {
  return readWorkflowManifest().workflows.some((w) =>
    standsThere(managedPresence(cwd, root, join(root, base, w.skill, SKILL_FILE), reads, blocks)),
  )
}

/**
 * Whether the command file at `relpath` is cospec's, as {@link managedPresence} answers: a
 * markdown command by its frontmatter provenance, a frontmatter-less one by its manifest entry
 * (only `stat`ed, as `existsSync` asked it).
 */
function commandPresence(
  cwd: string,
  row: HarnessAdapter,
  relpath: string,
  tracked: Readonly<Record<string, string>>,
  reads?: ReadFailures,
): Presence {
  const abspath = join(cwd, relpath)
  if (!carriesFrontmatter(row.commands!.serializer)) {
    if (tracked[relpath] === undefined) return 'absent'
    const stat = statEvidence(cwd, abspath)
    if (stat.state === 'unmeasured') return stat
    return stat.state === 'stat' ? 'present' : 'absent'
  }
  const read = readEvidence(cwd, abspath, relpath, reads)
  if (read.state === 'unmeasured' || read.state === 'unreadable') {
    return read.state === 'unreadable' ? 'unreadable' : read
  }
  return read.state === 'text' && isCospecManagedMarkdown(read.text) ? 'present' : 'absent'
}

/**
 * Whether the row's command surface holds cospec's command for any workflow. A file the manifest
 * names that a directory nothing may search hides is no evidence, and is told as not measured: it
 * is a managed file the run knows of and cannot look at.
 */
function hasManagedCommand(
  cwd: string,
  row: HarnessAdapter,
  tracked: Readonly<Record<string, string>>,
  reads?: ReadFailures,
): boolean {
  return readWorkflowManifest().workflows.some((w) => {
    const relpath = commandPath(row, w.command)
    if (relpath === undefined) return false
    const found = commandPresence(cwd, row, relpath, tracked, reads)
    if (typeof found === 'object' && tracked[relpath] !== undefined) {
      reads?.addUnmeasured(found.dir, found.error)
    }
    return standsThere(found)
  })
}

/** The workflows of one row by what the file system says of them (design D13). */
export interface WorkflowPresence {
  /** A cospec skill (in the skills root, or a legacy root not yet moved out of) or command this run read. */
  installed: Set<string>
  /**
   * No surface was read and at least one could not be: a cospec file stands there unreadable (a
   * failure already recorded), or a directory nothing may search hides one. Never installed and
   * never absent: nothing is rendered, written, created or removed on a guess about it, and it is
   * neither "outside the profile" nor a workflow `update` "would install". Each id maps to the
   * directories that hide it (none for an unreadable file).
   */
  unknown: Map<string, Unmeasured[]>
  /** The {@link unknown} ids of which a cospec file stands there unreadable: they are there. */
  unreadable: Set<string>
}

/**
 * The workflow ids `row` has in `cwd`, by presence: every one whose cospec-managed skill (in the
 * row's skills root, or a legacy root it has not been moved out of) or command this run read is
 * `installed`. Both surfaces count, whatever the delivery, so a workflow whose surface a delivery
 * switch dropped stays installed and returns when the switch is undone. A file that cannot be
 * read is recorded in `reads`, and it and a file a directory nothing may search hides make the
 * workflow `unknown`, not installed and not absent.
 */
export function workflowPresence(
  cwd: string,
  row: HarnessAdapter,
  tracked: Readonly<Record<string, string>>,
  home: string = resolveHomeDir(),
  reads?: ReadFailures,
): WorkflowPresence {
  const skills = skillsRoot(row)
  const skillBases: { root: string; base: string; legacy: boolean }[] = [
    { root: skills.scope === 'home' ? home : cwd, base: skills.root, legacy: false },
    ...legacySkillsRoots(row).map((base) => ({ root: cwd, base, legacy: true })),
  ]
  const installed = new Set<string>()
  const unknown = new Map<string, Unmeasured[]>()
  const unreadable = new Set<string>()
  for (const w of readWorkflowManifest().workflows) {
    const command = commandPath(row, w.command)
    // In the floor's order (each skills base, then the command), stopping at the first surface
    // read as cospec's: the floor's `some(…) || …` never read a later surface, so a later surface
    // that cannot be read is neither read nor recorded here (design D13).
    const probes: (() => Presence)[] = [
      ...skillBases.map(
        ({ root, base, legacy }) =>
          () =>
            managedPresence(cwd, root, join(root, base, w.skill, SKILL_FILE), reads, !legacy),
      ),
      ...(command === undefined ? [] : [() => commandPresence(cwd, row, command, tracked, reads)]),
    ]
    const found: Presence[] = []
    for (const probe of probes) {
      found.push(probe())
      if (found.at(-1) === 'present') break
    }
    if (found.includes('present')) installed.add(w.id)
    else if (found.some((p) => p !== 'absent')) {
      if (found.includes('unreadable')) unreadable.add(w.id)
      unknown.set(
        w.id,
        found.filter((p): p is Unmeasured => typeof p === 'object'),
      )
    }
  }
  return { installed, unknown, unreadable }
}

/**
 * The workflow ids `row` already has installed in `cwd` ({@link workflowPresence}'s `installed`).
 * `update` renders these beside the profile's set: it never removes an installed workflow
 * (design D4).
 */
export function installedWorkflowIds(
  cwd: string,
  row: HarnessAdapter,
  tracked: Readonly<Record<string, string>>,
  home: string = resolveHomeDir(),
  reads?: ReadFailures,
): Set<string> {
  return workflowPresence(cwd, row, tracked, home, reads).installed
}

/**
 * Evidence that this harness was configured in `cwd`: a cospec skill of any workflow in its
 * legacy root; or in its skills root when it is that root's writer (for a home-scoped row, a
 * cospec skill in the home skills directory); or a cospec command of any workflow; or its
 * rules file. Any workflow counts, so a profile that leaves out `propose`, or a delivery that
 * writes no skills, does not hide an installed harness. A file that cannot be read counts as
 * evidence and is recorded in `reads`; a path a directory nothing may search hides is no
 * evidence (design D13), and is told as not measured when the manifest names it.
 */
function hasHarnessEvidence(
  cwd: string,
  row: HarnessAdapter,
  table: readonly HarnessAdapter[],
  tracked: Readonly<Record<string, string>>,
  reads?: ReadFailures,
): boolean {
  // A pre-migration install is detected by its LEGACY base alone — without that,
  // a `.codex/skills` tree would stop being regenerated and never be cleaned up.
  if (legacySkillsRoots(row).some((base) => hasManagedSkill(cwd, cwd, base, reads, false))) {
    return true
  }
  const skills = skillsRoot(row)
  if (
    skills.scope === 'project' &&
    hasManagedSkill(cwd, cwd, skills.root, reads) &&
    isSharedSkillTargetActive(cwd, row.id, table, reads)
  ) {
    return true
  }
  // A home-scoped row has no project skills; its evidence is a cospec skill in the home root.
  if (skills.scope === 'home' && hasHomeSkillEvidence(row, ['cospec'], reads)) return true
  if (hasManagedCommand(cwd, row, tracked, reads)) return true
  if (row.rulesPath === undefined) return false
  const rules = statEvidence(cwd, join(cwd, row.rulesPath))
  if (rules.state === 'unmeasured') {
    if (tracked[row.rulesPath] !== undefined) reads?.addUnmeasured(rules.dir, rules.error)
    return false
  }
  return rules.state === 'stat'
}

/**
 * The harnesses configured in `cwd`, in table order. A shared skills root is evidence only
 * for the row that writes it, so a repo whose `.agents/skills` was written for codex does not
 * report agents or zed as well; a row on that root is still reported through a surface of
 * its own (a rules file, a command directory). A harness the last run could not write is
 * reported too, so the next `update` retries it. `table` is a test seam. A file that cannot be
 * read counts as evidence and is recorded in `reads`.
 */
export function detectHarnesses(
  cwd: string,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  reads?: ReadFailures,
): HarnessName[] {
  const manifest = readManifest(cwd, reads)
  const tracked = manifest?.files ?? {}
  const retry = new Set(manifest?.retry ?? [])
  return table
    .filter((row) => retry.has(row.id) || hasHarnessEvidence(cwd, row, table, tracked, reads))
    .map((row) => row.id as HarnessName)
}

// --- atomic write ----------------------------------------------------------

function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.cospec-tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, content)
  try {
    renameSync(tmp, path)
  } catch (error) {
    // A target that is a directory fails the rename; do not leave the staged copy behind.
    rmSync(tmp, { force: true })
    throw error
  }
}

// --- managed writes (dry-run aware) ----------------------------------------

/**
 * Whether a managed file is on disk, as `existsSync` answers it, except that a permission that
 * hides the path (a directory above it nothing may search) is the file's own failure when `strict`:
 * it is thrown for the caller's `attempt` to list, because such a file is neither there nor
 * missing, so a write is never planned as `created` and a removal is never skipped as "nothing to
 * remove" (design D13). A plan that asks nothing of the file system keeps `existsSync`'s answer.
 */
function presentOnDisk(abspath: string, strict = true): boolean {
  const stat = statManaged(abspath, { existenceTest: true })
  if (stat.state === 'unreadable' && strict) throw stat.cause
  return stat.state === 'stat'
}

interface WriteOpts {
  dryRun: boolean
  force: boolean
  /**
   * The project root every write and removal must resolve inside, checked right before each
   * one. Absent for a home-scoped file, which lives outside the project by design.
   */
  contain?: string
  /**
   * A home-scoped file, checked in place of `contain` for a link loop only: where it resolves is
   * not judged, but a loop is refused in a plan and a run alike.
   */
  refuseLoops?: boolean
  /**
   * A plan (`dryRun`) that also asks the file system whether the write or delete would be
   * allowed, so it reports the permission or path-type failure a real run would meet.
   */
  probe?: boolean
  /**
   * The run asks the file system about the file (a real run, or a plan that probes): a path it
   * cannot look at is the file's failure, and is never planned as `created`. A plan that does not
   * probe (`doctor`'s) takes the absence it always did, which `doctor` tells as the directory.
   */
  measure?: boolean
}

/** Refuse a path a write or removal may not take: outside `contain`, or a link loop. */
function assertPlace(abspath: string, opts: WriteOpts): void {
  if (opts.contain !== undefined) assertInsideProject(opts.contain, abspath)
  else if (opts.refuseLoops) assertNoLinkLoop(abspath, abspath)
}

/**
 * Stage `content` at `abspath`, after re-checking containment, also in a dry run: a plan names
 * the paths a run would refuse, and, with `probe`, those the file system would (a permission, a
 * file where a directory belongs, a directory or an immutable file where the file belongs). A run
 * in which a write fails withholds every removal it would have made
 * (`GenerateResult.cleanupBlocked`), and so does the plan.
 */
function put(abspath: string, content: string, opts: WriteOpts): void {
  assertPlace(abspath, opts)
  if (!opts.dryRun) atomicWrite(abspath, content)
  else if (opts.probe) probeWrite(abspath)
}

/** Delete `abspath`, after re-checking containment, also in a dry run (see {@link put}). */
function drop(abspath: string, opts: WriteOpts): void {
  assertPlace(abspath, opts)
  if (!opts.dryRun) rmSync(abspath)
  else if (opts.probe) probeRemove(abspath)
}

// --- the other names of one file --------------------------------------------

/**
 * Every path cospec writes a generated command or skill to, for every tool: a link may lead into
 * the folder of a tool this run does not generate.
 */
function generatedPlaces(cwd: string, home: string): { path: string; abspath: string }[] {
  const places = new Map<string, string>()
  const { workflows } = readWorkflowManifest()
  for (const row of HARNESS_TABLE) {
    const skills = skillsRoot(row)
    for (const w of workflows) {
      const command = commandPath(row, w.command)
      if (command !== undefined) places.set(command, join(cwd, command))
      const skill = join(skills.scope === 'home' ? home : cwd, skills.root, w.skill, SKILL_FILE)
      places.set(shownPath(cwd, skill), skill)
    }
  }
  return [...places].map(([path, abspath]) => ({ path, abspath }))
}

/** What the other names of one file add to the questions asked about it. */
interface SameFile {
  alsoAt: AlsoAt
  /** The hashes a text with no header is cospec's by at `path`. */
  hashesAt: (path: string) => readonly (string | undefined)[]
}

/**
 * {@link SameFile} for each file of one run. The names are asked about only for a file its own path
 * does not explain, and the file system only about the paths that would explain it.
 */
function sameFiles(
  cwd: string,
  home: string,
  hashesAt: SameFile['hashesAt'],
): (abspath: string) => SameFile {
  let places: ReturnType<typeof generatedPlaces> | undefined
  return (abspath) => ({
    hashesAt,
    alsoAt: (wrote) => {
      const id = fileIdentity(abspath)
      if (id === undefined) return false
      places ??= generatedPlaces(cwd, home)
      return places.some(
        (p) => p.abspath !== abspath && wrote(p.path) && fileIdentity(p.abspath) === id,
      )
    },
  })
}

/**
 * Whether the side file of `relpath` holds text cospec wrote, under any name of that file: a
 * generated file proves itself, and a text with no header is known by its hash.
 */
function isOwnSideText(text: string, relpath: string, content: string, same: SameFile): boolean {
  if (classifyManagedMarkdown(text, relpath, content, same.alsoAt) === 'managed') return true
  const hash = computeContentHash(text)
  const known = (path: string): boolean => same.hashesAt(path).includes(hash)
  return hash === computeContentHash(content) || known(relpath) || same.alsoAt(known)
}

/**
 * Write the new text of the file at `abspath` beside it, as `<abspath>.cospec-new`, unless what
 * stands there is not known to be cospec's: `own` decides from its text, never from its name, and
 * a file that cannot be read for a permission cannot be told, so it stays too. A directory there
 * holds no text: the write is tried and fails.
 */
function putBeside(
  abspath: string,
  content: string,
  opts: WriteOpts,
  own: (text: string) => boolean,
  result: WriteResult,
): WriteResult {
  const side = `${abspath}.cospec-new`
  assertPlace(side, opts)
  const read = readManaged(side, { existenceTest: true })
  if (
    (read.state === 'text' && !own(read.text)) ||
    (read.state === 'unreadable' && errnoCodeOf(read.cause) !== 'EISDIR')
  ) {
    return { ...result, sidecarKept: true }
  }
  put(side, content, opts)
  return result
}

/** Managed write for a frontmatter-less file (schema.yaml, template, codex rules). */
function writeFrontmatterless(
  abspath: string,
  relpath: string,
  content: string,
  priorHash: string | undefined,
  opts: WriteOpts,
  same: SameFile,
): WriteResult {
  const sidecar = `${relpath}.cospec-new`
  if (!presentOnDisk(abspath, opts.measure === true)) {
    put(abspath, content, opts)
    return { path: relpath, outcome: 'created' }
  }
  const existing = readFileSync(abspath, 'utf8')
  // The last side file holds the text to write now, or the one the manifest recorded for the path.
  const own = (text: string): boolean => isOwnSideText(text, relpath, content, same)
  const beside = (outcome: WriteResult['outcome']): WriteResult =>
    putBeside(abspath, content, opts, own, { path: relpath, outcome, sidecar })
  if (priorHash === undefined) return beside('preserved-foreign')
  if (computeContentHash(existing) === priorHash) {
    if (normalizeEquivalent(existing) === content) return { path: relpath, outcome: 'unchanged' }
    put(abspath, content, opts)
    return { path: relpath, outcome: 'updated' }
  }
  if (opts.force) {
    put(abspath, content, opts)
    return { path: relpath, outcome: 'forced' }
  }
  return beside('preserved-modified')
}

/**
 * Managed write for a markdown-with-frontmatter file (skill/command). The file
 * is self-describing: a user edit of its body or header is detected without a
 * manifest entry (`classifyManagedMarkdown`).
 */
function writeMarkdown(
  abspath: string,
  relpath: string,
  content: string,
  opts: WriteOpts,
  same: SameFile,
): WriteResult {
  const sidecar = `${relpath}.cospec-new`
  if (!presentOnDisk(abspath, opts.measure === true)) {
    put(abspath, content, opts)
    return { path: relpath, outcome: 'created' }
  }
  const existing = readFileSync(abspath, 'utf8')
  const state = classifyManagedMarkdown(existing, relpath, content, same.alsoAt)
  const own = (text: string): boolean => isOwnSideText(text, relpath, content, same)
  const beside = (outcome: WriteResult['outcome']): WriteResult =>
    putBeside(abspath, content, opts, own, { path: relpath, outcome, sidecar })
  if (state === 'foreign') return beside('preserved-foreign')
  if (state === 'managed') {
    if (normalizeEquivalent(existing) === content) return { path: relpath, outcome: 'unchanged' }
    put(abspath, content, opts)
    return { path: relpath, outcome: 'updated' }
  }
  if (opts.force) {
    put(abspath, content, opts)
    return { path: relpath, outcome: 'forced' }
  }
  return beside('preserved-modified')
}

/** Delete a managed frontmatter-less file if unmodified (else preserve + report). */
function removeFrontmatterless(
  abspath: string,
  relpath: string,
  priorHash: string | undefined,
  opts: WriteOpts,
): WriteResult | undefined {
  if (!presentOnDisk(abspath)) return undefined
  const existing = readFileSync(abspath, 'utf8')
  if (opts.force || (priorHash !== undefined && computeContentHash(existing) === priorHash)) {
    drop(abspath, opts)
    return { path: relpath, outcome: 'removed' }
  }
  return { path: relpath, outcome: 'preserved-modified' }
}

/** Delete a managed markdown file if unmodified (else preserve + report). */
function removeMarkdown(
  abspath: string,
  relpath: string,
  opts: WriteOpts,
  same: SameFile,
): WriteResult | undefined {
  if (!presentOnDisk(abspath)) return undefined
  const existing = readFileSync(abspath, 'utf8')
  const state = classifyManagedMarkdown(existing, relpath, undefined, same.alsoAt)
  if (state === 'foreign') return undefined
  if (opts.force || state === 'managed') {
    drop(abspath, opts)
    return { path: relpath, outcome: 'removed' }
  }
  return { path: relpath, outcome: 'preserved-modified' }
}

// --- the generation engine -------------------------------------------------

export interface GenerateOptions {
  harnesses: HarnessName[]
  force?: boolean
  /** `--check`: compute outcomes without writing anything. */
  dryRun?: boolean
  /** Override the generatedBy stamp (tests). Defaults to the current version. */
  version?: string
  /** Override the tool rows (tests), forwarded to `renderHarnessFiles`. */
  adapters?: readonly HarnessAdapter[]
  /**
   * What to do with the Copilot cloud files (`github-copilot`'s two opt-in files). `init`
   * passes its decision's outcome; absent, `generate()` resolves it from `cwd` (the persisted
   * boolean, then a managed file on disk), as `update` and `doctor` need.
   */
  cloud?: CopilotCloudDirective
  /**
   * The workflow ids to install and the surfaces to write them to, forwarded to
   * `renderHarnessFiles`. Absent, every workflow and both surfaces, as before a profile existed.
   */
  workflows?: ReadonlySet<string>
  delivery?: Delivery
  /**
   * The files of `init`'s own setup (a scaffold folder, a gate file, the Claude
   * settings) it wrote before this call and could not: the run removes nothing, as for a failed
   * file here. `harness` names the tool a file belongs to (the Claude settings are claude's), so
   * only that tool's legacy copies stay; a file of no tool keeps every tool's in place.
   */
  setupFailures?: readonly { path: string; harness?: string }[]
  /**
   * A refused Copilot cloud file is a failed GitHub Copilot setup, as it is for the binary's
   * `init`. Absent (`update`, as for the binary's `update`), it is a warning that blocks nothing.
   */
  cloudFailureBlocks?: boolean
  /** With `dryRun`, a plan that foresees the permission and path-type failures a run would meet. */
  probeWrites?: boolean
  /**
   * The files the caller could not read while it decided what to generate (detection, the
   * installed set, the shared-root marker, the manifest, the Copilot decision). They are listed
   * with the files `generate()` meets itself, deduped by path, and a read that decides what a run
   * writes or keeps counts as a failed write for the cleanup decision (design D4).
   */
  readFailures?: ReadFailures
  /**
   * With `dryRun`, count a manifest that would be refused or fail its probe as a failed write, as
   * a run always does. Absent, a plan sets that failure aside (`uncountedManifestFailure`): it
   * changes what the run does only when a removal, the `.codex/skills` migration or a legacy move
   * is pending ({@link manifestHoldsBack}), which the caller decides before planning again.
   */
  countManifestFailure?: boolean
  /**
   * Where the opt-in read's warnings go (`could not parse … ignoring it`). Absent, stderr. A caller
   * that runs the generation only to ask a question (`setupReadsBlocked`) silences it, so the run
   * that follows is the one that warns, once.
   */
  warn?: (line: string) => void
}

/** One generated file `generate()` could not write, sidecar or remove (design decision 10). */
export interface FailedWrite {
  path: string
  /** The errno failure's own message (`EACCES: permission denied, mkdir '…'`). */
  error: string
}

export interface GenerateResult {
  results: WriteResult[]
  /** Files left as they were because of a permission or path-type error. */
  failed: FailedWrite[]
  /**
   * A file failed to write, so this run removed nothing: no orphan, no tracked file, no cloud
   * file, and nothing for `init` to remove as an OpenSpec leftover. A legacy copy moves per
   * tool instead (`failedTools`), as the binary moves it.
   */
  cleanupBlocked: boolean
  /**
   * {@link cleanupBlocked}, or the manifest's own write failed after generation's removals (its
   * probe before them passed): a removal still to come, such as `init`'s OpenSpec leftovers, the
   * `.codex/skills` migration or a legacy move, is skipped.
   */
  writeFailed: boolean
  /**
   * A write failed that belongs to no tool (a schema, a file of `init`'s setup that is no tool's,
   * or the manifest, refused, failing its probe or failing to write): no tool's legacy copies move
   * either, since no failed tool names the cause.
   */
  setupBlocked: boolean
  /**
   * A read that decides what a run writes or keeps failed (detection, the installed set, the
   * manifest, the marker, the Copilot decision, a caller's own): it belongs to no tool, so
   * {@link setupBlocked} holds every tool's legacy copies, and so must the legacy tool-root moves
   * that run before generation (design D4).
   */
  readsBlocked: boolean
  /** What a blocked run would have removed and kept in place instead; empty when not blocked. */
  withheld: WriteResult[]
  /**
   * The harness rows with a file that failed to write: the binary moves a tool's legacy copies
   * only once that tool set up, so `afterGenerationMoves` leaves these rows' alone.
   */
  failedTools: ReadonlySet<string>
  /** Legacy-layout outcomes from the `.codex/skills` -> `.agents/skills` move. */
  migration: WriteResult[]
  /** The manifest that was (or would be) written. */
  manifest: Manifest
  /** The rows that wrote (or would write) each skills root; one per shared root. */
  skillWriters: ReadonlySet<string>
  /** The Copilot cloud files after the run; absent when the run left them alone. */
  cloud?: CopilotCloudReport
  /** What the run did with the cloud files: the option `init` passed, else the resolved one. */
  cloudDirective: CopilotCloudDirective
  /** The harness row that rendered each emitted path (home paths absolute). */
  harnessOfPath: ReadonlyMap<string, string>
  /**
   * The paths a plan could not measure: a file it could not read, so what the run would do to it
   * is not known and nothing is planned for it. A real run lists them like any failed file; a plan
   * never calls one current, even a Copilot cloud file, which a real run only warns about.
   */
  unmeasured: ReadonlySet<string>
  /**
   * A plan's manifest failure it did not count (`countManifestFailure` absent): the plan is the
   * one `main` made, with no manifest failure in it. Absent from every real run, which counts it.
   */
  uncountedManifestFailure?: FailedWrite
  /**
   * The files whose text depends on a workflow the run could not measure and that would have
   * changed (design D13): measured, never written, created or rewritten. Each outcome is what a
   * run that guessed the workflow absent would have done, so `--check` still fails where that run
   * would have found drift.
   */
  held: WriteResult[]
  /**
   * What the run could not measure, once each: a directory nothing may search that hides what the
   * run would have read (unless a listed failure names it), and each {@link held} file with why.
   * Its own outcome: never a failure, never absent and never current, and it blocks nothing.
   */
  notMeasured: FailedWrite[]
}

/**
 * The most unknown workflows one held file's text may depend on for `generate()` to render every
 * text the file could have been given (2^n - 1 renders). The canon body that names the most
 * workflows names six; a file over the bound stays held, which reports less, never a guess.
 */
const MAX_HELD_CANDIDATE_WORKFLOWS = 6

/** The cache key of a render with `extra` workflows added to row `id`'s set. */
const variantKey = (id: HarnessName, extra: readonly string[]): string =>
  `${id}\0${[...extra].toSorted().join('\0')}`

/** Why a held file was left as it is: the workflows its text depends on. */
function heldReason(workflows: ReadonlySet<string>): string {
  return `left as it is: its text depends on workflows that could not be measured (${[...workflows].join(', ')})`
}

/**
 * A recorder for the failures a run isolates (design decision 10): a path refused for leaving the
 * project, or a permission or path-type errno, is listed in `into` against `path`; anything else
 * is not the run's to hide and is rethrown.
 */
export function failureRecorder(
  into: FailedWrite[],
  /** Record each path once: a pass that reads a file again does not list it again. */
  unique = false,
): (path: string, error: unknown) => void {
  return (path, error) => {
    const message =
      error instanceof OutsideProjectError ? error.message : isolatedWriteFailure(error)
    if (message === undefined) throw error
    if (unique && into.some((f) => f.path === path)) return
    into.push({ path, error: message })
  }
}

/** Whether a cloud path guard failed for lack of permission to look: nothing is known of the file. */
const isUnreadableGuard = (error: unknown): boolean =>
  error instanceof CopilotCloudError && error.unreadable

/** The failures with a path listed once: the first reason wins. */
function uniqueByPath(failures: readonly FailedWrite[]): FailedWrite[] {
  const seen = new Set<string>()
  return failures.filter((f) => !seen.has(f.path) && seen.add(f.path))
}

/**
 * A failed file `update` reports as the binary's one cloud-sync warning rather than a failure: a
 * Copilot cloud file, unless its path is a link loop, where `main` ended the run.
 */
const cloudWarning = (f: FailedWrite): boolean =>
  isCopilotCloudPath(f.path) && !isLoopRefusal(f.error)

/** Run one file operation, recording an isolated write failure against `path` instead of throwing. */
type Attempt = <T>(path: string, op: () => T) => T | undefined

/**
 * Run one write or removal under the given options as {@link Attempt} does (`done`); in a plan
 * whose attempt failed, also what the operation would do (`planned`).
 */
type PlannedAttempt = <T>(
  path: string,
  o: WriteOpts,
  op: (o: WriteOpts) => T,
) => { done?: T; planned?: T }

interface FlatFile {
  relpath: string
  abspath: string
  content: string
}

/**
 * Re-compose and write every managed file for the selected harnesses (DESIGN
 * §6.5). Schemas, templates, and the codex rules file are frontmatter-less and
 * tracked in `openspec/.cospec-manifest.json`; skill/command files are
 * self-describing markdown. Files the current version no longer emits are
 * removed when unmodified. Idempotent: a second call returns `unchanged` for
 * every file. `dryRun` computes outcomes without touching disk.
 */
export function generate(cwd: string, opts: GenerateOptions): GenerateResult {
  const writeOpts: WriteOpts = {
    dryRun: opts.dryRun ?? false,
    force: opts.force ?? false,
    contain: cwd,
    probe: opts.probeWrites ?? false,
    measure: !(opts.dryRun ?? false) || (opts.probeWrites ?? false),
  }
  const version = opts.version ?? CURRENT_GENERATED_BY
  // Every read outside the per-file isolation below lands here (design D1): the caller's own,
  // then those of the manifest, the marker, the installed set and the Copilot decision.
  const reads = new ReadFailures()
  if (opts.readFailures !== undefined) reads.merge(opts.readFailures)
  const prev = readManifest(cwd, reads)
  // An unreadable manifest is not an absent one: the files it tracks are not told from files
  // cospec never wrote, so none of them is measured and the manifest is left as it is (D5).
  const manifestUnreadable = reads.has(MANIFEST_RELPATH)
  const prevFiles = prev?.files ?? {}

  const flat: FlatFile[] = []
  const md: { relpath: string; abspath: string; content: string; scope?: 'home' }[] = []

  // Schemas + templates (frontmatter-less).
  for (const composed of composeAllTypes()) {
    const base = `openspec/schemas/${composed.type}`
    flat.push({
      relpath: `${base}/schema.yaml`,
      abspath: join(cwd, base, 'schema.yaml'),
      content: composed.schemaYaml,
    })
    for (const [name, body] of Object.entries(composed.templates)) {
      flat.push({
        relpath: `${base}/templates/${name}`,
        abspath: join(cwd, base, 'templates', name),
        content: body,
      })
    }
  }

  // Harness files. A shared skills root is rendered from its one writer, read from disk
  // (marker, then evidence) before anything is written.
  const table = opts.adapters ?? HARNESS_TABLE
  const skillWriters = resolveSharedSkillWriters(cwd, opts.harnesses, table, reads)
  // A home-scoped file (a row with `globalSkillsDir`) lives under the resolved home directory
  // and is reported by its absolute path, which no project path can equal. Skills are
  // self-describing markdown, so no home path is ever a manifest key.
  const home = resolveHomeDir()
  // A profile selects what a row gets by default; it never takes away what the row already
  // has (design D4). Each row renders the profile's set plus the workflows this run read as
  // installed. A workflow it could not read (an unreadable file, or one a directory nothing may
  // search hides) is neither (design D13): it is not rendered, so nothing of it is written in any
  // surface, and a file whose text depends on whether it is installed is held (below).
  const unknownByHarness = new Map<HarnessName, Set<string>>()
  const workflowsByHarness =
    opts.workflows === undefined
      ? undefined
      : new Map(
          opts.harnesses.map((id) => {
            const presence = workflowPresence(cwd, adapterFor(id, table), prevFiles, home, reads)
            const base = new Set([...opts.workflows!, ...presence.installed])
            const unknown = new Set<string>()
            for (const [workflow, hidden] of presence.unknown) {
              // A workflow the profile renders anyway is the same whatever the file system says:
              // its writes below a hidden directory fail per file, as they always did.
              if (base.has(workflow)) continue
              unknown.add(workflow)
              for (const h of hidden) reads.addUnmeasured(h.dir, h.error)
            }
            if (unknown.size > 0) unknownByHarness.set(id, unknown)
            return [id, base] as const
          }),
        )
  const renderWith = (
    byHarness: typeof workflowsByHarness,
  ): ReturnType<typeof renderHarnessFiles> =>
    renderHarnessFiles({
      harnesses: opts.harnesses,
      typeTable: TYPE_TABLE,
      version,
      adapters: opts.adapters,
      skillWriters,
      workflowsByHarness: byHarness,
      delivery: opts.delivery,
    })
  const rendered = renderWith(workflowsByHarness)
  const renderedPath = (f: (typeof rendered)[number]): string =>
    f.scope === 'home' ? join(home, f.path) : f.path
  // The files whose text depends on a workflow this run could not measure: rendered once more with
  // each such workflow installed, a file that reads differently names it. Every conditional names
  // one workflow and blocks never nest, so toggling one workflow at a time finds every file that
  // depends on any of them. Such a file is held: measured, never written, created or rewritten,
  // since whichever text it got would rest on a guess (design D13).
  const held = new Map<string, Set<string>>()
  // The row whose unknown workflows each held file's text depends on (one row renders a path).
  const heldRow = new Map<string, HarnessName | null>()
  // Every render with some of a row's unknown workflows installed, by row and sorted ids: the
  // candidate texts a held file could have been given (design D13).
  const variantTexts = new Map<string, Map<string, string>>()
  const renderVariant = (id: HarnessName, extra: readonly string[]): Map<string, string> => {
    const key = variantKey(id, extra)
    const cached = variantTexts.get(key)
    if (cached !== undefined) return cached
    const variant = new Map(workflowsByHarness)
    variant.set(id, new Set([...workflowsByHarness!.get(id)!, ...extra]))
    const texts = new Map(renderWith(variant).map((f) => [renderedPath(f), f.content]))
    variantTexts.set(key, texts)
    return texts
  }
  if (workflowsByHarness !== undefined && unknownByHarness.size > 0) {
    const baseText = new Map(rendered.map((f) => [renderedPath(f), f.content]))
    for (const [id, unknown] of unknownByHarness) {
      for (const workflow of unknown) {
        for (const [path, content] of renderVariant(id, [workflow])) {
          const text = baseText.get(path)
          if (text === undefined || text === content) continue
          const by = held.get(path) ?? new Set<string>()
          by.add(workflow)
          held.set(path, by)
          const row = heldRow.get(path)
          heldRow.set(path, row === undefined || row === id ? id : null)
        }
      }
    }
  }
  /**
   * The texts a held file could have been given other than the base render: one per non-empty set
   * of the workflows its text depends on. Each conditional names one workflow and blocks never
   * nest, so these are all of them. Undefined when they cannot be told (more than
   * {@link MAX_HELD_CANDIDATE_WORKFLOWS} workflows, or two rows), and the file then stays held.
   */
  const heldCandidates = (path: string): string[] | undefined => {
    const id = heldRow.get(path)
    const depends = [...(held.get(path) ?? [])]
    if (id === undefined || id === null || depends.length > MAX_HELD_CANDIDATE_WORKFLOWS) {
      return undefined
    }
    const out: string[] = []
    for (let mask = 1; mask < 1 << depends.length; mask++) {
      const extra = depends.filter((_, i) => (mask & (1 << i)) !== 0)
      const text = renderVariant(id, extra).get(path)
      if (text !== undefined) out.push(text)
    }
    return out
  }
  // Checked over the whole rendered set before anything is written, so a body that skipped
  // conditional resolution never reaches disk (design D6).
  for (const file of rendered) {
    if (file.kind === 'skill') {
      assertWorkflowConditionalsResolved(file.body, skillWriteReason(basename(dirname(file.path))))
    } else if (file.kind === 'command' && file.workflow !== null) {
      assertWorkflowConditionalsResolved(file.body, commandWriteReason(file.workflow))
    }
  }
  for (const file of rendered) {
    const isHome = file.scope === 'home'
    const abspath = isHome ? join(home, file.path) : join(cwd, file.path)
    // Files with no frontmatter (the codex rules file, a TOML command) carry no
    // self-describing provenance, so the manifest tracks them.
    if (file.frontmatter === null) {
      if (isHome) {
        throw new Error(
          `internal: ${file.harness} rendered ${file.path} under the home directory with no frontmatter, which no manifest can track`,
        )
      }
      flat.push({ relpath: file.path, abspath, content: file.content })
    } else {
      md.push({
        relpath: isHome ? abspath : file.path,
        abspath,
        content: file.content,
        ...(isHome ? { scope: 'home' as const } : {}),
      })
    }
  }
  // The writer's id on each shared root it writes, manifest-tracked like any frontmatter-less file.
  // A root the delivery generates no skills into (`commands` with only `agents` selected) gets
  // no marker either, so `init` and a later `update` agree that nothing is written there.
  for (const marker of sharedTargetMarkers(skillWriters, table)) {
    const root = marker.relpath.slice(0, marker.relpath.lastIndexOf('/') + 1)
    if (!rendered.some((f) => f.path.startsWith(root))) continue
    flat.push({
      relpath: marker.relpath,
      abspath: join(cwd, marker.relpath),
      content: marker.content,
    })
  }

  const results: WriteResult[] = []
  const failed: FailedWrite[] = []
  const newManifest: Manifest = { cospecVersion: version, files: {} }

  // The Copilot cloud files (design decisions 7 and 8): emitted while the directive is `write`,
  // taken away while it is `remove`, left alone (record and all) otherwise. A profile conflict
  // or a path guard costs the cloud files only; the rest of the run still writes.
  const cloudDirective =
    opts.cloud ?? implicitCopilotCloudDirective(cwd, opts.harnesses, prev, opts.warn, reads)
  let cloudActive = cloudDirective !== 'leave'
  let removeManagedAgent = false
  // Set once removal's guards passed: only then is a cloud file's manifest record settled.
  let removalRan = false
  // What a removal found each cloud file to be, asked before cleanup is decided and the reads are
  // folded in: a file it could not read is listed (the binary's one warning for `update`, a failed
  // GitHub Copilot setup for `init`), keeps its manifest record and is removed on no guess.
  const cloudStates = new Map<string, CloudFileState>()
  const unmeasured = new Set<string>()
  // A refused removal guard is a removal that could not be made, not a failed write: it is listed
  // once cleanup has been decided, and neither blocks cleanup nor names a failed tool.
  const removalGuardFailures: FailedWrite[] = []
  if (cloudDirective === 'remove') {
    try {
      assertCopilotCloudRemovalPaths(cwd)
      removalRan = true
      for (const relpath of [COPILOT_CLOUD_FILES.setupSteps, COPILOT_CLOUD_FILES.agent]) {
        cloudStates.set(relpath, classifyCloudFile(cwd, relpath, prev, reads, true, true))
      }
    } catch (error) {
      const failure = expectedCloudFailure(error, COPILOT_CLOUD_FILES.agent)
      if (failure === undefined) throw error
      removalGuardFailures.push(failure)
      if (isUnreadableGuard(error)) unmeasured.add(failure.path)
    }
  } else if (cloudDirective === 'write') {
    try {
      assertCopilotCloudPaths(cwd)
      const reconciliation = classifyCopilotAgentReconciliation(cwd, prev, reads)
      flat.push({
        relpath: COPILOT_CLOUD_FILES.setupSteps,
        abspath: join(cwd, COPILOT_CLOUD_FILES.setupSteps),
        content: copilotSetupStepsContent(),
      })
      if (reconciliation === 'reconcile') {
        md.push({
          relpath: COPILOT_CLOUD_FILES.agent,
          abspath: join(cwd, COPILOT_CLOUD_FILES.agent),
          content: renderManaged(copilotAgentFrontmatter(), version),
        })
      } else if (reconciliation === 'remove-managed') {
        removeManagedAgent = true
      }
    } catch (error) {
      const failure = expectedCloudFailure(error, COPILOT_CLOUD_FILES.agent)
      if (failure === undefined) throw error
      failed.push(failure)
      if (isUnreadableGuard(error)) unmeasured.add(failure.path)
      cloudActive = false
    }
  }
  // A cloud file the decision or the removal could not read is not measured: nothing is planned
  // for it, so a plan cannot call it current.
  for (const r of reads.entries()) if (isCopilotCloudPath(r.path)) unmeasured.add(r.path)
  // A permission or path-type error costs only its own file (design decision 10); any other
  // error is not this run's to hide and propagates.
  const isolate = failureRecorder(failed)
  const attempt: Attempt = (path, op) => {
    try {
      return op()
    } catch (error) {
      isolate(path, error)
      return undefined
    }
  }
  // Every write and removal below goes through this one path (design: "A plan foresees the
  // write a permission refuses"). A run records a refused or failed operation and reports only
  // the failure. A plan records the failure too, and also what the operation would do: the same
  // operation with no containment check and no probe, which touches nothing. So `--check` still
  // counts the drift `main` counted and `--dry-run` lists the change, beside the failure.
  const attemptPlanned: PlannedAttempt = (path, o, op) => {
    const before = failed.length
    const done = attempt(path, () => op(o))
    if (failed.length === before || !o.dryRun) return { done }
    try {
      return { planned: op({ ...o, contain: undefined, refuseLoops: false, probe: false }) }
    } catch (error) {
      // A read that fails here failed in the attempt too, and is recorded against this path.
      if (isolatedWriteFailure(error) === undefined) throw error
      unmeasured.add(path)
      return {}
    }
  }
  // A held file (above) is measured as a plan that probes measures it, and nothing is written: a
  // failure is listed as the write's would be, an unchanged file is unchanged, and a change is
  // held and told as not measured, never created, updated or written beside (design D13). Only the
  // outcome that depends on the unknown workflow is held: where the file system gives the same
  // answer for every text the file could have been given (it is absent, edited since cospec wrote
  // it, foreign, or different from every candidate), a plan and `doctor` report that outcome with
  // its own label, as the floor did; where the candidates disagree (the file is one of them), what
  // the run would do to it is not known, and nothing is reported but the hold.
  const heldChanges: WriteResult[] = []
  const measureHeld = (
    path: string,
    content: string,
    o: WriteOpts,
    op: (content: string, o: WriteOpts) => WriteResult,
    scope?: 'home',
  ): WriteResult | undefined => {
    const before = failed.length
    const measured = attempt(path, () =>
      op(content, { ...o, dryRun: true, probe: o.probe || !o.dryRun }),
    )
    if (measured === undefined || failed.length !== before) return undefined
    const result = scope === undefined ? measured : { ...measured, scope }
    if (result.outcome === 'unchanged') return result
    heldChanges.push(result)
    if (o.dryRun) {
      const candidates = heldCandidates(path)
      // Read only: the file was just measured, so these ask nothing the file system can refuse.
      const readOnly: WriteOpts = { ...o, dryRun: true, probe: false, contain: undefined }
      const agree =
        candidates !== undefined &&
        candidates.every((text) => op(text, readOnly).outcome === measured.outcome)
      if (agree) results.push(result)
    }
    return undefined
  }

  const flatHashes = new Map(flat.map((f) => [f.relpath, computeContentHash(f.content)]))
  const sameFileAs = sameFiles(cwd, home, (path) => [
    prevFiles[path],
    flatHashes.get(path),
    ...earlierSetupStepsHashes(path, prev?.cospecVersion),
  ])

  for (const f of flat) {
    // Measured against a manifest that cannot be read, a file could only be called foreign: it is
    // left alone, neither given an outcome nor a sidecar (the manifest is the one failed file).
    if (manifestUnreadable) continue
    if (held.has(f.relpath)) {
      const same = measureHeld(f.relpath, f.content, writeOpts, (content, o) =>
        writeFrontmatterless(
          f.abspath,
          f.relpath,
          content,
          prevFiles[f.relpath],
          o,
          sameFileAs(f.abspath),
        ),
      )
      if (same !== undefined) {
        results.push(same)
        newManifest.files[f.relpath] = computeContentHash(f.content)
      } else if (prevFiles[f.relpath] !== undefined) {
        newManifest.files[f.relpath] = prevFiles[f.relpath]!
      }
      continue
    }
    const { done: written, planned } = attemptPlanned(f.relpath, writeOpts, (o) =>
      writeFrontmatterless(
        f.abspath,
        f.relpath,
        f.content,
        prevFiles[f.relpath],
        o,
        sameFileAs(f.abspath),
      ),
    )
    if (written !== undefined) {
      results.push(written)
      // A workflow that was already there and is not ours was never written by cospec: recording
      // its hash as ours would later report it as "edited since cospec wrote it".
      const neverOurs = isCopilotCloudPath(f.relpath) && written.outcome === 'preserved-foreign'
      if (!neverOurs) newManifest.files[f.relpath] = computeContentHash(f.content)
      continue
    }
    if (prevFiles[f.relpath] !== undefined) {
      // Still the last content cospec wrote, so the next run can tell it from a user's edit.
      newManifest.files[f.relpath] = prevFiles[f.relpath]!
    }
    if (planned !== undefined) results.push(planned)
  }
  const mdEmitted = new Set(md.map((f) => f.relpath))
  for (const f of md) {
    // A home-scoped file lives outside the project by design; only a project path is contained,
    // and a home path is refused only when it is, or runs through, a link loop.
    const mdOpts =
      f.scope === 'home' ? { ...writeOpts, contain: undefined, refuseLoops: true } : writeOpts
    if (held.has(f.relpath)) {
      const same = measureHeld(
        f.relpath,
        f.content,
        mdOpts,
        (content, o) => writeMarkdown(f.abspath, f.relpath, content, o, sameFileAs(f.abspath)),
        f.scope,
      )
      if (same !== undefined) results.push(same)
      continue
    }
    const { done, planned } = attemptPlanned(f.relpath, mdOpts, (o) =>
      writeMarkdown(f.abspath, f.relpath, f.content, o, sameFileAs(f.abspath)),
    )
    const written = done ?? planned
    if (written !== undefined)
      results.push(f.scope === 'home' ? { ...written, scope: 'home' } : written)
  }

  // A harness with a file that failed is retried by the next `update`, however little of it exists.
  // Decided from the failed writes alone, so it is known before the manifest below is judged.
  const setupFailures = opts.setupFailures ?? []
  const harnessOfPath = new Map(
    rendered.map((f) => [f.scope === 'home' ? join(home, f.path) : f.path, f.harness as string]),
  )
  const retry = new Set(
    (prev?.retry ?? []).filter((id) => !opts.harnesses.includes(id as HarnessName)),
  )
  const failedTools = new Set<string>()
  // A write failure no tool owns (a schema, the manifest, a file of `init`'s setup that is no
  // tool's) leaves it unknown which replacement is missing, so it keeps every tool's legacy copies
  // in place.
  let unattributed = false
  const attribute = (harness: string | undefined): void => {
    if (harness === undefined) {
      unattributed = true
      return
    }
    retry.add(harness)
    failedTools.add(harness)
  }
  // A link loop on a cloud path is where `main` ended every mode with a bare errno, before any write
  // or removal: for `update` as for `init` it is a failed file rather than a warning, and it holds
  // back every removal and move, as a failure no tool owns does.
  const cloudLoop = [...failed, ...removalGuardFailures].some(
    (f) => isCopilotCloudPath(f.path) && isLoopRefusal(f.error),
  )
  if (cloudLoop) unattributed = true
  for (const f of failed) {
    if (isCopilotCloudPath(f.path)) {
      // The cloud files belong to GitHub Copilot, whose setup fails only for `init`.
      if (opts.cloudFailureBlocks === true) attribute(copilotHarnessId())
      continue
    }
    attribute(harnessOfPath.get(f.path))
  }
  for (const f of setupFailures) attribute(f.harness)
  // A read that decides what this run writes or keeps (detection, the installed set, the marker,
  // the manifest, the Copilot decision) is a failed write for the cleanup decision, and belongs to
  // no tool: it may be the very file a removal would replace, so no tool's legacy copies move
  // either. A cloud file's is the binary's one warning for `update`, as a cloud write's is.
  const deciding = reads
    .entries()
    .filter((r) => r.blocks && (!isCopilotCloudPath(r.path) || opts.cloudFailureBlocks === true))
  if (deciding.length > 0) unattributed = true
  for (const r of reads.entries()) {
    if (!r.blocks || failed.some((f) => f.path === r.path)) continue
    failed.push({ path: r.path, error: r.error })
  }
  if (retry.size > 0) newManifest.retry = [...retry]

  // The manifest is generated output too, and the one write left for after the removals (its
  // content records them). The removals can only drop the record of a path tracked before and no
  // longer emitted (or keep it), and a cloud path's record stays for certain while its removal
  // guards have not passed. With no other such path, the manifest the run ends with is known now:
  // when the file already holds it, nothing is written, so nothing is checked or probed, and an
  // up-to-date read-only checkout is not a failed run. Otherwise whether it can be written is asked
  // here, before cleanup is decided: refused when `openspec/` (or the file) resolves outside the
  // project, and, in a real run and in a plan that probes, failed when the file system would refuse
  // it (the folder, and the file itself when it is there: a directory, an immutable file). A run
  // counts that failure. A plan counts it only when asked to (`countManifestFailure`): the manifest
  // is written after every other write, so its failure changes only what the run removes or moves
  // after it, and a plan with nothing of the kind pending keeps `main`'s verdict.
  const flatEmitted = new Set(flat.map((f) => f.relpath))
  const pendingRecords = Object.keys(prevFiles).filter((relpath) => !flatEmitted.has(relpath))
  const manifestKnown = pendingRecords.every(
    (relpath) => isCopilotCloudPath(relpath) && !removalRan,
  )
  const manifestUnchanged =
    !manifestUnreadable &&
    manifestKnown &&
    manifestUpToDate(cwd, {
      ...newManifest,
      files: {
        ...newManifest.files,
        ...Object.fromEntries(pendingRecords.map((relpath) => [relpath, prevFiles[relpath]!])),
      },
    })
  const manifestFailures: FailedWrite[] = []
  // An unreadable manifest is listed already and is never rewritten: what it records is unknown.
  if (!manifestUnchanged && !manifestUnreadable) {
    try {
      assertInsideProject(cwd, manifestPath(cwd))
      if (!writeOpts.dryRun || writeOpts.probe) probeWrite(manifestPath(cwd))
    } catch (error) {
      failureRecorder(manifestFailures)(MANIFEST_RELPATH, error)
    }
  }
  const manifestFailure = manifestFailures[0]
  const manifestWritable =
    !manifestUnchanged && !manifestUnreadable && manifestFailure === undefined
  const countManifest = !writeOpts.dryRun || opts.countManifestFailure === true
  if (manifestFailure !== undefined && countManifest) {
    failed.push(manifestFailure)
    unattributed = true
  }

  // Decided once, after every write has been tried (including `init`'s own, passed in) and
  // before any removal step: a file that failed may be the replacement for what a removal would
  // take, so no step below removes anything this run (the retry marker above keeps the next run
  // coming back for it). A Copilot cloud failure is a warning for `update`, as it is for the
  // binary, and a failed GitHub Copilot setup for `init` (`cloudFailureBlocks`); a link loop on a
  // cloud path blocks for both (`cloudLoop`).
  const blocksCleanup = (path: string): boolean =>
    opts.cloudFailureBlocks === true || !isCopilotCloudPath(path)
  const cleanupBlocked =
    setupFailures.length > 0 || cloudLoop || failed.some((f) => blocksCleanup(f.path))
  // The failures of writes, all recorded by now. What follows records removals that could not be
  // made, which are listed but name no failed tool: a refused removal blocks nothing.
  const writeFailures = failed.slice()
  failed.push(...removalGuardFailures)
  // A read that only decides whether one file is removed or moved is listed, and blocks nothing.
  for (const r of reads.entries()) {
    if (!r.blocks && !failed.some((f) => f.path === r.path)) {
      failed.push({ path: r.path, error: r.error })
    }
  }
  // What a blocked run would have removed: planned in a dry run so the receipt can say what was
  // kept. Nothing is attempted, so nothing is checked or probed either.
  const removeOpts: WriteOpts = cleanupBlocked
    ? { ...writeOpts, dryRun: true, probe: false, contain: undefined }
    : writeOpts
  const withheld: WriteResult[] = []
  const removals = cleanupBlocked ? withheld : results
  // What a removal below finds at a path this run no longer generates may be a file it did
  // generate, or found current, under another name: a link at a folder on the way, or a hard link.
  // Removing it would remove what the run wrote, so it is no removal's to take. Told by the file
  // each path resolves to, taken once, and only when a removal asks.
  let generatedIds: ReadonlySet<string> | undefined
  const isGenerated = (abspath: string): boolean => {
    const id = fileIdentity(abspath)
    if (id === undefined) return false
    generatedIds ??= new Set(
      [...flat, ...md].flatMap((f) => {
        const own = fileIdentity(f.abspath)
        return own === undefined ? [] : [own]
      }),
    )
    return generatedIds.has(id)
  }

  const cloud = cloudActive ? emptyCopilotCloudReport() : undefined
  if (cloud !== undefined) {
    const removeCloudFile = (relpath: string): void => {
      // A removal asked before cleanup was decided; the reconciliation of an alternate profile
      // (a managed agent to remove) is classified here, its read was made by that decision.
      const state = cloudStates.get(relpath) ?? classifyCloudFile(cwd, relpath, prev, reads, false)
      if (state === 'managed') {
        if (cleanupBlocked) {
          withheld.push({ path: relpath, outcome: 'removed' })
          return
        }
        const { done, planned } = attemptPlanned(relpath, writeOpts, (o) => {
          drop(join(cwd, relpath), o)
          return true
        })
        if (done !== undefined) {
          results.push({ path: relpath, outcome: 'removed' })
          cloud.removed.push(relpath)
        } else if (planned !== undefined) {
          // `update` only warns about the failure; the plan still counts the removal as drift.
          results.push({ path: relpath, outcome: 'removed' })
        }
      } else if (state === 'modified') {
        cloud.leftInPlace.push(relpath)
      }
    }
    if (cloudDirective === 'remove') {
      if (removalRan) {
        removeCloudFile(COPILOT_CLOUD_FILES.setupSteps)
        removeCloudFile(COPILOT_CLOUD_FILES.agent)
      }
    } else {
      if (removeManagedAgent) removeCloudFile(COPILOT_CLOUD_FILES.agent)
      for (const r of results) {
        if (!isCopilotCloudPath(r.path)) continue
        if (r.outcome === 'preserved-foreign' || r.outcome === 'preserved-modified') {
          cloud.collisions.push(r.path)
        } else if (r.outcome !== 'removed') {
          cloud.present.push(r.path)
        }
      }
    }
  }

  // Removals: frontmatter-less files the previous manifest tracked that we no
  // longer emit; and orphaned cospec-managed markdown in the harness dirs.
  for (const relpath of pendingRecords) {
    // The cloud workflow is the directive's to remove (above), never this loop's: an edited one
    // is reported, not drift, and an undecided run keeps its record.
    if (isCopilotCloudPath(relpath)) {
      const settled =
        removalRan &&
        !cleanupBlocked &&
        !cloud?.leftInPlace.includes(relpath) &&
        !failed.some((f) => f.path === relpath)
      if (!settled) newManifest.files[relpath] = prevFiles[relpath]!
      continue
    }
    // The manifest is committed and may be attacker-controlled; contain the key
    // to the dirs cospec owns before turning it into a delete target. A poisoned
    // key like `../victim.txt` resolves outside and is skipped entirely.
    const abspath = resolveContainedPath(cwd, relpath, MANAGED_REMOVAL_ROOTS)
    if (abspath === undefined) continue
    // Behind a directory nothing may search the file is neither there to remove nor gone: it is
    // not measured, keeps its record, and is not a failure, since `existsSync` saw nothing to
    // remove there and the run went on (design D13).
    const hidden = statEvidence(cwd, abspath)
    if (hidden.state === 'unmeasured') {
      reads.addUnmeasured(hidden.dir, hidden.error)
      newManifest.files[relpath] = prevFiles[relpath]!
      continue
    }
    // A file this run generated under another name: not this record's to remove, and no longer a
    // file cospec writes by this name, so the record goes.
    if (isGenerated(abspath)) continue
    const { done: removed, planned } = attemptPlanned(relpath, removeOpts, (o) =>
      removeFrontmatterless(abspath, relpath, prevFiles[relpath], o),
    )
    if (removed === undefined) {
      // Not removed because it could not be: keep tracking it so the next run tries again.
      if (failed.some((f) => f.path === relpath)) newManifest.files[relpath] = prevFiles[relpath]!
      if (planned !== undefined) removals.push(planned)
      continue
    }
    removals.push(removed)
    // Still the last content cospec wrote, so the run that does remove it can tell it from an edit.
    if (cleanupBlocked) newManifest.files[relpath] = prevFiles[relpath]!
  }
  for (const removed of removeOrphanMarkdown(
    cwd,
    home,
    opts.harnesses.map((id) => adapterFor(id, table)),
    mdEmitted,
    removeOpts,
    attempt,
    attemptPlanned,
    (dir, error) => reads.addUnmeasured(dir, error),
    isGenerated,
    sameFileAs,
  )) {
    removals.push(removed)
  }

  // Written before the `.codex/skills` migration, the last removal step, so that a manifest that
  // fails with a permission or path-type errno although its probe passed (an ACL that denies
  // replacing it, a file system that changed since) keeps the migration and every tool's legacy
  // moves back, as any failed write no tool owns does (`setupBlocked`); `init` reads it before
  // removing any OpenSpec leftover. Nothing is written when the file already holds the same bytes.
  let manifestFailed = false
  if (!writeOpts.dryRun && manifestWritable && !manifestUpToDate(cwd, newManifest)) {
    const written = attempt(MANIFEST_RELPATH, () => {
      writeManifest(cwd, newManifest)
      return true
    })
    manifestFailed = written === undefined
    if (manifestFailed) unattributed = true
  }

  // After generation, never before: the fresh copy under `.agents/skills` must already exist
  // before a legacy duplicate is removed, so a failure writing that root keeps the move back.
  // A failure under another tool's own files does not: the tool that wrote the root set up, and
  // the binary moves each such tool's legacy copies whichever other tool failed. But
  // `.codex/skills` is codex's legacy copy: it stays while codex itself failed, or a failure no
  // tool owns leaves it unknown whether the replacement is there.
  const rootFailed = writeFailures.some((f) => f.path.startsWith(`${SHARED_SKILL_ROOT}/`))
  const codexFailed = table.some(
    (row) => failedTools.has(row.id) && legacySkillsRoots(row).includes(LEGACY_CODEX_SKILL_ROOT),
  )
  const holdMigration = rootFailed || codexFailed || unattributed
  // The copies the migration cannot read are listed whether it runs or is held back: held back is
  // about writing, never about reading.
  const migrationReads = new ReadFailures()
  // A legacy copy goes only once its replacement is on disk and current after this run: a held
  // replacement is never written, and a failed one is not there.
  const notCurrent = new Set([...heldChanges.map((r) => r.path), ...failed.map((f) => f.path)])
  const current = new Set([...mdEmitted].filter((path) => !notCurrent.has(path)))
  const migrated = migrateLegacySkills(
    cwd,
    mdEmitted,
    holdMigration
      ? { dryRun: true, force: writeOpts.force, reads: migrationReads, current }
      : {
          dryRun: writeOpts.dryRun,
          force: writeOpts.force,
          probe: writeOpts.probe,
          onFailure: isolate,
          reads: migrationReads,
          current,
        },
  )
  for (const r of migrationReads.entries()) {
    if (!failed.some((f) => f.path === r.path)) failed.push({ path: r.path, error: r.error })
  }
  for (const u of migrationReads.unmeasured()) reads.addUnmeasured(u.path, u.error)
  if (holdMigration) withheld.push(...migrated)
  const migration = holdMigration ? [] : migrated

  // What the run could not measure, told once each (design D13): a directory nothing may search,
  // unless a listed failure already names it or a path below it, and each held file that would
  // have changed.
  const named = (dir: string): boolean =>
    failed.some(
      (f) => f.path === dir || f.path.startsWith(`${dir}/`) || dir.startsWith(`${f.path}/`),
    )
  const notMeasured: FailedWrite[] = [
    ...reads.unmeasured().filter((u) => !named(u.path)),
    ...heldChanges.map((r) => ({ path: r.path, error: heldReason(held.get(r.path)!) })),
  ]

  return {
    held: heldChanges,
    notMeasured,
    results,
    // A path is listed once, however many of the reads and writes above met it (design D3).
    failed: uniqueByPath(failed),
    cleanupBlocked,
    writeFailed: cleanupBlocked || manifestFailed,
    setupBlocked: unattributed,
    readsBlocked: deciding.length > 0,
    withheld,
    failedTools,
    migration,
    manifest: newManifest,
    skillWriters,
    cloud,
    cloudDirective,
    harnessOfPath,
    unmeasured,
    ...(manifestFailure !== undefined && !countManifest
      ? { uncountedManifestFailure: manifestFailure }
      : {}),
  }
}

/**
 * Whether a read that decides what a run writes already fails, asked before the legacy tool-root
 * moves that run ahead of generation: the move of a renamed tool's root (`.kimi` to `.kimi-code`)
 * is a removal a run that cannot read what it needs must not make, as it makes none after a failed
 * write (design D4). It is a plan of the generation, which writes nothing, over the harnesses
 * detected now and the caller's own (`harnesses`), with what the caller could not read (`reads`).
 */
export function setupReadsBlocked(
  cwd: string,
  opts: {
    harnesses?: readonly HarnessName[]
    workflows?: ReadonlySet<string>
    delivery?: Delivery
    reads?: ReadFailures
  } = {},
): boolean {
  const reads = new ReadFailures()
  if (opts.reads !== undefined) reads.merge(opts.reads)
  const harnesses = [
    ...new Set([...detectHarnesses(cwd, undefined, reads), ...(opts.harnesses ?? [])]),
  ]
  return generate(cwd, {
    harnesses,
    dryRun: true,
    workflows: opts.workflows,
    delivery: opts.delivery,
    readFailures: reads,
    warn: () => {},
  }).readsBlocked
}

/**
 * Whether a run would remove or move anything that a manifest it cannot write holds back: a
 * removal generation makes (an orphan, a tracked file, a cloud file, done or planned), the
 * `.codex/skills` migration or a legacy move after generation. A plan with none of these pending
 * leaves the manifest out of its verdict, since then the manifest is the only thing that differs.
 */
export function manifestHoldsBack(
  generated: Pick<GenerateResult, 'results' | 'migration'>,
  moves: readonly LegacyToolMove[],
): boolean {
  return (
    generated.results.some((r) => r.outcome === 'removed') ||
    generated.migration.some((r) => r.outcome === 'removed') ||
    movesAnything(moves)
  )
}

/**
 * Scan the selected rows' skill and command dirs for cospec markdown we no longer emit. The
 * dirs come from the rows, not from the rendered files, so a surface the delivery no longer
 * generates (skills under `commands`, commands under `skills`) is swept too.
 */
function removeOrphanMarkdown(
  cwd: string,
  home: string,
  rows: readonly HarnessAdapter[],
  emitted: Set<string>,
  opts: WriteOpts,
  attempt: Attempt,
  attemptPlanned: PlannedAttempt,
  /** Note a directory nothing may search that hides what the sweep would look at. */
  unmeasured: (dir: string, error: string) => void,
  /** Whether a path is a file this run generated under another name, which no sweep takes. */
  isGenerated: (abspath: string) => boolean,
  sameFileAs: (abspath: string) => SameFile,
): WriteResult[] {
  // A directory nothing may search hides what a sweep would look at: whatever is below it is not
  // measured, so it is told as such, removes nothing and fails nothing, as `existsSync`'s "not
  // there" let the run go on (design D13). `root` is where the search for that directory starts.
  const hidden = (root: string, abs: string, scope: 'project' | 'home'): boolean => {
    const stat = statEvidence(root, abs, {
      show: (dir) => (scope === 'home' ? dir : shownPath(cwd, dir)),
    })
    if (stat.state !== 'unmeasured') return false
    unmeasured(stat.dir, stat.error)
    return true
  }
  const searchable = (root: string, abs: string, scope: 'project' | 'home'): boolean =>
    !hidden(root, abs, scope) && statManaged(abs, { existenceTest: true }).state === 'stat'
  // A removal that could not be made is listed by `attemptPlanned`; a plan still reports it.
  const remove = (
    relpath: string,
    abspath: string,
    o: WriteOpts,
    root: string,
    scope: 'project' | 'home',
  ): WriteResult | undefined => {
    if (hidden(root, abspath, scope)) return undefined
    if (isGenerated(abspath)) return undefined
    const { done, planned } = attemptPlanned(relpath, o, (oo) =>
      removeMarkdown(abspath, relpath, oo, sameFileAs(abspath)),
    )
    return done ?? planned
  }
  const skillBases = new Map<string, 'project' | 'home'>()
  // Command dir -> the extensions its rows render markdown commands with. A
  // frontmatter-less (TOML) command is the manifest's to remove, so its dir is
  // not swept here.
  const commandDirs = new Map<string, Set<string>>()
  for (const row of rows) {
    const skills = skillsRoot(row)
    skillBases.set(skills.root, skills.scope)
    const commands = row.commands
    if (commands === undefined || !carriesFrontmatter(commands.serializer)) continue
    // The directory a command lands in: a namespaced row's `file` pattern carries a subdirectory.
    const dir = dirname(commandPath(row, 'workflow')!)
    const extensions = commandDirs.get(dir) ?? new Set<string>()
    extensions.add(commands.extension)
    commandDirs.set(dir, extensions)
  }
  const out: WriteResult[] = []
  for (const [base, scope] of skillBases) {
    // A home-scoped base is swept at its absolute path; what it removes is contained in it.
    const absBase = scope === 'home' ? join(home, base) : join(cwd, base)
    const shown = scope === 'home' ? absBase : base
    const root = scope === 'home' ? home : cwd
    if (!searchable(root, absBase, scope)) continue
    const entries = attempt(shown, () => readdirSync(absBase, { withFileTypes: true }))
    for (const entry of entries ?? []) {
      if (!entry.isDirectory()) continue
      const relpath = `${shown}/${entry.name}/${SKILL_FILE}`
      if (emitted.has(relpath)) continue
      const abspath = join(absBase, entry.name, SKILL_FILE)
      if (scope === 'home' && resolveContainedPath(cwd, abspath, [], [absBase]) === undefined) {
        continue
      }
      // An OpenSpec skill in a home skills directory is a leftover candidate: one its own folder
      // hides is the home leftover scan's to tell (edit-aware-leftover-cleanup design U), never told
      // here as not measured. It is never cospec's to remove either way.
      if (
        scope === 'home' &&
        (OPENSPEC_SKILL_DIRS as readonly string[]).includes(entry.name) &&
        statEvidence(root, abspath).state === 'unmeasured'
      ) {
        continue
      }
      // A home-scoped orphan lives outside the project by design; only a project path is contained,
      // and a home path is checked for a link loop wherever a project path would be checked.
      const removeOpts =
        scope === 'home'
          ? { ...opts, contain: undefined, refuseLoops: opts.contain !== undefined }
          : opts
      const removed = remove(relpath, abspath, removeOpts, root, scope)
      if (removed) out.push(scope === 'home' ? { ...removed, scope } : removed)
    }
  }
  for (const [dir, extensions] of commandDirs) {
    const abs = join(cwd, dir)
    if (!searchable(cwd, abs, 'project')) continue
    const entries = attempt(dir, () => readdirSync(abs, { withFileTypes: true }))
    for (const entry of entries ?? []) {
      if (!entry.isFile() || ![...extensions].some((ext) => entry.name.endsWith(ext))) continue
      const relpath = `${dir}/${entry.name}`
      if (emitted.has(relpath)) continue
      const removed = remove(relpath, join(cwd, relpath), opts, cwd, 'project')
      if (removed) out.push(removed)
    }
  }
  return out
}

// --- command entrypoint ----------------------------------------------------

/** Outcomes that represent drift (anything other than a byte no-op). */
const DRIFT_OUTCOMES = new Set<WriteResult['outcome']>([
  'created',
  'updated',
  'forced',
  'preserved-foreign',
  'preserved-modified',
  'removed',
])

/** Drift among the files a run wrote or would write: a kept edited file is reported, not drift. */
const isDrift = (r: WriteResult): boolean => DRIFT_OUTCOMES.has(r.outcome) && !isKeptEdited(r)

/**
 * The receipt block for edited files a run kept because cospec no longer generates them (a
 * command file under delivery `skills`, for one); empty when none. Shared with `init`'s receipt.
 */
export function keptLines(results: readonly WriteResult[]): string[] {
  const kept = results.filter(isKeptEdited)
  if (kept.length === 0) return []
  return [
    `Kept ${kept.length} edited file(s) cospec no longer generates (nothing was written beside them):`,
    ...kept.map((r) => `  ${r.path}`),
    'Move anything worth keeping elsewhere, then delete them by hand.',
  ]
}

/**
 * The receipt block for side files left as they were (`sidecarKept`); empty when none. Shared with
 * `init`'s receipt.
 */
export function sidecarKeptLines(results: readonly WriteResult[], check: boolean): string[] {
  const sides = results.flatMap((r) => (r.sidecarKept === true ? [r.sidecar!] : []))
  if (sides.length === 0) return []
  return [
    `${check ? 'Would leave' : 'Left'} ${sides.length} .cospec-new file(s) alone: the text there is ` +
      `not known to be cospec's, so the new version ${check ? 'would not be' : 'was not'} written:`,
    ...sides.map((path) => `  ${path}`),
    'Merge what you want into the file beside each one, then delete it. The next `cospec update` ' +
      'writes a new one if the two still differ.',
  ]
}

/** Whether the directory exists; any other stat failure propagates. */
function invocationDirectoryExists(cwd: string): boolean {
  try {
    assertInvocationDirectory(cwd)
    return true
  } catch (error) {
    if (error instanceof RootSelectionError && error.diagnostic.code === 'directory_not_found')
      return false
    throw error
  }
}

export async function run(ctx: CommandContext): Promise<number> {
  const { flags, parsed } = ctx
  // `update [path]`: the project the path names, as upstream's `update` takes it. Without one,
  // the nearest installation at or above the working directory.
  const explicit = parsed!.positionals[0]
  const dryRun = hasFlag(parsed!, '--dry-run')
  const force = hasFlag(parsed!, '--force')
  if (dryRun && hasFlag(parsed!, '--check')) return dryRunFailure(flags.json, DRY_RUN_WITH_CHECK)
  // Neither mode writes: `--check` is the drift gate, `--dry-run` the plan.
  const check = hasFlag(parsed!, '--check') || dryRun

  let cwd = resolve(ctx.cwd, explicit ?? '.')
  let choice: InstallationChoice = { path: cwd, chosenBy: 'path', found: [] }
  let settings: InstallationSettings | undefined
  if (explicit === undefined && invocationDirectoryExists(cwd)) {
    // A missing directory skips discovery and takes the refusal below: reading the settings
    // spawns the wrapped binary there. Read before the choice: the prompt's global line and the header both need it.
    settings = await readGlobalSettings(cwd, { warn: true })
    const found = findInstallations(cwd)
    choice = chooseInstallation({
      cwd,
      found,
      settings,
      prompt: canPromptInstallation({ json: flags.json, check }),
    })
    if (choice.path !== null) cwd = choice.path
    for (const line of othersNotice(choice, 'cospec update <path>')) {
      process.stderr.write(`${line}\n`)
    }
  }

  if (choice.path === null || !existsSync(openspecDir(cwd))) {
    // Upstream's message, spelled through cospec.
    if (dryRun) {
      // The settings read spawns the binary, so a missing directory reads from where cospec
      // runs; the machine-global config is the same from either.
      const failedSettings =
        settings ??
        (await readGlobalSettings(invocationDirectoryExists(cwd) ? cwd : process.cwd(), {
          warn: true,
        }))
      return dryRunFailure(flags.json, "No OpenSpec directory found. Run 'cospec init' first.", {
        choice: { ...choice, path: null, chosenBy: 'none' },
        settings: failedSettings,
      })
    }
    process.stderr.write(`cospec: no openspec/ directory at ${cwd} — run 'cospec init' first\n`)
    return 1
  }
  settings ??= await readGlobalSettings(cwd, { warn: true })
  const priorManifest = dryRun ? readManifest(cwd) : undefined

  // A legacy file that cannot be moved stays where it is and is listed, as the binary leaves it.
  const moveFailed: FailedWrite[] = []
  const onMoveFailure = failureRecorder(moveFailed, true)
  // A legacy file a directory nothing may search hides moves nothing and is told as not measured.
  const moveReads = new ReadFailures()
  // A profile or delivery applies only when the user set one in the machine-global config;
  // upstream's built-in default is not a choice they made, so a repo that sets nothing keeps
  // every workflow and both surfaces.
  const selection = selectWorkflows(undefined, settings.global)
  // Upstream's order: legacy tool roots move before detection, so a renamed tool's files
  // are where its row looks; the consent-gated ones are asked about (or, unattended, moved). Not
  // while a read that decides what the run writes fails: that belongs to no tool, so every tool's
  // legacy copies stay (design D4), and what would have moved is planned and told as withheld.
  const holdMoves = setupReadsBlocked(cwd, {
    workflows: selection.installed,
    delivery: selection.delivery,
  })
  const moves: LegacyToolMove[] = moveLegacyToolRoots(cwd, {
    timing: 'before-generation',
    dryRun: check || holdMoves,
    probe: check,
    onFailure: onMoveFailure,
    reads: moveReads,
  })
  const heldMoves: LegacyToolMove[] = holdMoves ? moves.splice(0) : []
  if (!check && !holdMoves) {
    const interactive = canAskLegacyConsent({
      stdinIsTTY: process.stdin.isTTY === true,
      stdoutIsTTY: process.stdout.isTTY === true,
      json: flags.json,
      force,
    })
    moves.push(
      ...consentLegacyMoves(cwd, {
        interactive,
        ask: askOnTerminal,
        onFailure: onMoveFailure,
        reads: moveReads,
      }),
    )
  }

  // What detection could not read is listed with the files `generate()` meets.
  const detectReads = new ReadFailures()
  const harnesses = detectHarnesses(cwd, undefined, detectReads)
  const generateOpts: GenerateOptions = {
    harnesses,
    force,
    dryRun: check,
    workflows: selection.installed,
    delivery: selection.delivery,
    // A plan, and `--check`, foresee the write a permission refuses, as the run would meet it.
    probeWrites: check,
    readFailures: detectReads,
  }
  // A legacy copy goes only once its replacement is there, and only for a tool that set up: a
  // failed tool's stay where they are, as for the binary, and the receipt says so.
  const afterFailed: FailedWrite[] = []
  const planAfter = (g: GenerateResult): ReturnType<typeof afterGenerationMoves> => {
    afterFailed.length = 0
    return afterGenerationMoves(cwd, g, harnesses, {
      dryRun: check,
      probe: check,
      onFailure: failureRecorder(afterFailed),
      reads: moveReads,
    })
  }
  let generated = generate(cwd, generateOpts)
  let after = planAfter(generated)
  // A manifest the run could not write fails the plan only where it holds something back; with
  // nothing pending, the manifest is all that differs and the plan keeps `main`'s verdict. A plan
  // writes nothing, so planning again with the failure counted plans the run that would happen.
  if (
    generated.uncountedManifestFailure !== undefined &&
    manifestHoldsBack(generated, after.moves)
  ) {
    generated = generate(cwd, { ...generateOpts, countManifestFailure: true })
    after = planAfter(generated)
  }
  moveFailed.push(...afterFailed)
  const { results, migration } = generated
  // The binary catches a failed cloud sync into one Warning and keeps the exit code; cospec does
  // the same for the failures it expects there (a profile conflict, a path guard, the errno set)
  // and leaves every other failed write a failed run.
  // A plan never warns about a cloud file it could not read: nothing is planned for it, so it is
  // listed as a failure and the plan fails, as it does for every other file it cannot measure.
  const warns = (f: FailedWrite): boolean =>
    cloudWarning(f) && !(check && generated.unmeasured.has(f.path))
  const cloudWarnings = generated.failed.filter(warns)
  moves.push(...after.moves)
  // A path is listed once, however many reads and moves met it (design D3).
  const failed = uniqueByPath([...generated.failed.filter((f) => !warns(f)), ...moveFailed])
  const notMeasured = withUnmeasured(generated.notMeasured, moveReads, [
    ...generated.failed,
    ...moveFailed,
  ])
  // Only a failed write withholds anything; a removal that could not be made is listed, not this.
  // A manifest that failed after generation's removals still holds back the moves that follow.
  const cleanupSkipped =
    generated.writeFailed &&
    (generated.withheld.some((r) => r.outcome === 'removed') ||
      movesAnything(after.withheld) ||
      movesAnything(heldMoves))
  // A remaining legacy layout is drift: `cospec update --check` (and therefore
  // `generate:check` in CI) must fail while `.codex/skills` still holds cospec files,
  // or while a legacy tool root holds OpenSpec files the update would move.
  const drifted = [
    ...results.filter(isDrift),
    ...migration.filter((r) => DRIFT_OUTCOMES.has(r.outcome)),
  ]
  const wouldMove = legacyMoveEntries(moves).some(
    (e) => e.outcome === 'moved' || e.outcome === 'removed',
  )

  // A held file would have changed in a run that guessed: `--check` finds the drift that run would
  // have found, and says nothing else about what it could not measure (design D13).
  const heldDrift = generated.held.length > 0
  // A file that could not be written is a failed run, in every mode.
  const exitCode =
    failed.length > 0 || (check && !dryRun && (drifted.length > 0 || wouldMove || heldDrift))
      ? 1
      : 0

  if (dryRun) {
    const plan = dryRunPlan({
      cwd,
      results,
      migration,
      moves,
      failed: uniqueByPath([...generated.failed, ...moveFailed]),
      harnessOfPath: generated.harnessOfPath,
      harnesses,
      priorManifest,
      cleanupSkipped,
      notMeasured,
    })
    process.stdout.write(
      flags.json
        ? `${JSON.stringify(
            {
              version: 1,
              mode: 'dry-run',
              harnesses,
              ...plan,
              installation: installationDocument(choice, settings),
            },
            null,
            2,
          )}\n`
        : `${installationLines(choice, settings).join('\n')}\n${renderPlan(plan)}`,
    )
    return exitCode
  }

  for (const w of cloudWarnings) {
    process.stderr.write(`Warning: failed to sync Copilot cloud agent files: ${w.error}\n`)
  }

  if (flags.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          version: 1,
          mode: check ? 'check' : force ? 'force' : 'write',
          harnesses,
          profile: selection.profile ?? null,
          delivery: selection.delivery,
          files: results,
          failed,
          ...(notMeasured.length > 0 ? { notMeasured } : {}),
          migration: [...migration, ...legacyMoveEntries(moves)],
          installation: installationDocument(choice, settings),
        },
        null,
        2,
      )}\n`,
    )
    return exitCode
  }

  for (const line of installationLines(choice, settings)) process.stdout.write(`${line}\n`)
  renderHuman(results, {
    check,
    harnesses,
    hadManifest: existsSync(manifestPath(cwd)),
    movesPending: wouldMove,
    failed: failed.length > 0,
    held: heldDrift,
  })
  const workflowsNote = workflowsLine(selection)
  if (workflowsNote !== undefined) process.stdout.write(`${workflowsNote}\n`)
  const noArtifacts = zeroArtifactLine(
    harnesses.map((id) => adapterFor(id)),
    selection.delivery,
  )
  if (noArtifacts !== undefined) process.stdout.write(`${noArtifacts}\n`)
  for (const line of migrationLines(migration, check)) process.stdout.write(`${line}\n`)
  for (const line of legacyMoveLines(releasedAsInitSees(cwd, moves, generated), check)) {
    process.stdout.write(`${line}\n`)
  }
  for (const line of failedLines(failed)) process.stdout.write(`${line}\n`)
  for (const line of notMeasuredLines(notMeasured)) process.stdout.write(`${line}\n`)
  if (cleanupSkipped) process.stdout.write(`${cleanupLine(generated)}\n`)
  const cloudLines = copilotCloudUpdateLines({
    directive: generated.cloudDirective,
    configured: copilotSelected(harnesses),
    report: generated.cloud,
    check,
    json: flags.json,
    interactive: isInteractive(),
  })
  for (const line of cloudLines) process.stdout.write(`${line}\n`)
  // Upstream prints its restart line only when an update touched a tool's files. A side file left
  // alone is drift with nothing written.
  const restart =
    check || drifted.every((r) => r.sidecarKept === true)
      ? undefined
      : updateRestartLine(harnesses, undefined, selection.delivery)
  if (restart !== undefined) process.stdout.write(`${restart}\n`)
  return exitCode
}

/**
 * `moves` with each kept copy marked as unedited release output only where `cospec init
 * --remove-opsx` would delete it: init's own leftover classification lists it as removable, and
 * init scans this project at all. Asked only when a move kept such a copy. A read that fails here
 * only means the copy is not shown as one `--remove-opsx` deletes: init lists that failure itself.
 */
function releasedAsInitSees(
  cwd: string,
  moves: readonly LegacyToolMove[],
  generated: GenerateResult,
): readonly LegacyToolMove[] {
  if (!moves.some((m) => m.released.length > 0)) return moves
  if (initSkipsProjectFiles(cwd)) return withRemovableReleased(moves, new Set())
  const classification = classifyLeftovers(cwd, {
    homeRows: [],
    emitted: emittedPaths(generated.results, generated.held),
    globalPrompts: false,
    unreadable: [],
  })
  return withRemovableReleased(moves, removableProjectFiles(classification))
}

/**
 * The repo-relative paths a `generate()` run wrote or would write (everything but removals), less
 * the held ones (design D13): a held file is never written, so a legacy copy it would replace stays.
 */
export function emittedPaths(
  results: readonly WriteResult[],
  held: readonly WriteResult[] = [],
): Set<string> {
  const notWritten = new Set(held.map((r) => r.path))
  return new Set(
    results.filter((r) => r.outcome !== 'removed' && !notWritten.has(r.path)).map((r) => r.path),
  )
}

/**
 * The legacy tool-root moves that run after generation, as the binary runs them: for each tool
 * that set up, whichever other tool failed, and for none that failed (a failed tool's
 * replacement may be missing). `withheld` is what the failed tools' moves would have done, so a
 * receipt can say cleanup was skipped; it is planned in a dry run and moves nothing.
 */
export function afterGenerationMoves(
  cwd: string,
  generated: Pick<GenerateResult, 'results' | 'failed' | 'failedTools' | 'setupBlocked' | 'held'>,
  harnesses: readonly string[],
  opts: Pick<LegacyMoveOptions, 'dryRun' | 'probe' | 'onFailure' | 'reads'>,
): { moves: LegacyToolMove[]; withheld: LegacyToolMove[] } {
  const emitted = emittedPaths(generated.results, generated.held)
  // A failure no tool owns keeps every tool's legacy copies in place, as a failed tool's own stay.
  const isFailed = (id: string): boolean => generated.setupBlocked || generated.failedTools.has(id)
  const moves = moveLegacyToolRoots(cwd, {
    timing: 'after-generation',
    toolIds: harnesses.filter((id) => !isFailed(id)),
    emitted,
    ...opts,
  })
  const failedIds = harnesses.filter(isFailed)
  if (failedIds.length === 0) return { moves, withheld: [] }
  // What a failed tool would have written is what its legacy copies would have moved for.
  const planned = new Set([...emitted, ...generated.failed.map((f) => f.path)])
  const withheld = moveLegacyToolRoots(cwd, {
    timing: 'after-generation',
    toolIds: failedIds,
    emitted: planned,
    dryRun: true,
  })
  return { moves, withheld }
}

/** Whether any of these planned moves would have moved or removed a file. */
export function movesAnything(moves: readonly LegacyToolMove[]): boolean {
  return legacyMoveEntries(moves).some((e) => e.outcome === 'moved' || e.outcome === 'removed')
}

/**
 * `update`'s yes/no question on a terminal, upstream's default yes. A closed stdin is not
 * consent, and it does not abort the update.
 */
function askOnTerminal(question: string, notice: string): boolean {
  process.stdout.write(`${notice}\n${question} (Y/n) `)
  const buf = Buffer.alloc(256)
  let answer = ''
  while (!answer.includes('\n')) {
    const n = readSync(0, buf, 0, buf.length, null)
    if (n === 0) return false
    answer += buf.toString('utf8', 0, n)
  }
  const a = answer.trim().toLowerCase()
  return a === '' || a === 'y' || a === 'yes'
}

/**
 * The update receipt's IDE restart line for the detected harnesses, or
 * undefined when none of their rows sets `requiresIdeRestart`. `table` is a
 * test seam for rows the shipped table does not carry.
 */
export function updateRestartLine(
  harnesses: readonly string[],
  table?: readonly HarnessAdapter[],
  delivery: Delivery = 'both',
): string | undefined {
  return ideRestartLine(
    harnesses.map((h) => adapterFor(h, table)),
    delivery,
  )
}

/**
 * Human report for the `.codex/skills` -> `.agents/skills` move. Exported so
 * `init`'s receipt prints exactly the same wording.
 */
export function migrationLines(migration: WriteResult[], check: boolean): string[] {
  const removed = migration.filter((r) => r.outcome === 'removed')
  const kept = migration.filter((r) => r.outcome === 'preserved-modified' && !r.noReplacement)
  // A copy kept with no current copy in `.agents/skills` this run differs from nothing.
  const unreplaced = migration.filter(
    (r) => r.outcome === 'preserved-modified' && r.noReplacement === true,
  )
  const lines: string[] = []
  if (removed.length > 0) {
    lines.push(
      check
        ? `Would migrate ${removed.length} skill file(s): ${LEGACY_CODEX_SKILL_ROOT} -> .agents/skills`
        : `Migrated ${removed.length} skill file(s): ${LEGACY_CODEX_SKILL_ROOT} -> .agents/skills`,
    )
  }
  if (kept.length > 0) {
    lines.push(
      `Left ${kept.length} file(s) in ${LEGACY_CODEX_SKILL_ROOT} that differ from the copy in ` +
        '.agents/skills — nothing was overwritten. Compare them and delete the .codex/ copy ' +
        'once you have kept anything you customised (or re-run with --force).',
    )
    for (const r of kept) lines.push(`  ${r.path}`)
  }
  if (unreplaced.length > 0) {
    lines.push(
      `Left ${unreplaced.length} file(s) in ${LEGACY_CODEX_SKILL_ROOT} that have no current copy ` +
        'in .agents/skills this run — nothing was removed. Each stays until a run writes its copy ' +
        'there; delete it by hand if you no longer use that skill.',
    )
    for (const r of unreplaced) lines.push(`  ${r.path}`)
  }
  return lines
}

/** What a run that removed or moved nothing because a file failed to write tells the reader. */
export const CLEANUP_SKIPPED_LINE =
  'Cleanup skipped: a file failed to write, so removals, and the legacy moves of the failed tool, were skipped. Fix the failure and run again.'

/**
 * What a run tells the reader when the manifest failed to write although its probe passed: the
 * removals before it were made, and every removal and move after it was skipped.
 */
export const CLEANUP_STOPPED_LINE =
  'Cleanup stopped: the manifest failed to write after the run removed the files it no longer generates, so the removals and legacy moves still to come were skipped. Fix the failure and run again.'

/** The receipt line for a run whose cleanup a failed write held back (`writeFailed`). */
export function cleanupLine(generated: Pick<GenerateResult, 'cleanupBlocked'>): string {
  return generated.cleanupBlocked ? CLEANUP_SKIPPED_LINE : CLEANUP_STOPPED_LINE
}

/** The receipt's `Failed:` block, one line per file `generate()` could not write; empty when none. */
export function failedLines(failed: readonly FailedWrite[]): string[] {
  if (failed.length === 0) return []
  return ['Failed:', ...failed.map((f) => `  ${f.path}  ${f.error}`)]
}

/**
 * `notMeasured` with what a step outside `generate()` could not measure (a legacy move's source)
 * added, once each, unless a listed failure names the path or one below it (design D13).
 */
export function withUnmeasured(
  notMeasured: readonly FailedWrite[],
  extra: ReadFailures,
  failed: readonly FailedWrite[],
): FailedWrite[] {
  const named = (dir: string): boolean =>
    failed.some(
      (f) => f.path === dir || f.path.startsWith(`${dir}/`) || dir.startsWith(`${f.path}/`),
    )
  return uniqueByPath([...notMeasured, ...extra.unmeasured().filter((u) => !named(u.path))])
}

/**
 * The receipt's block for what a run could not measure (design D13), one line per directory
 * nothing may search and per held file; empty when none. Shared with `init`'s receipt.
 */
export function notMeasuredLines(notMeasured: readonly FailedWrite[]): string[] {
  if (notMeasured.length === 0) return []
  return ['Not measured (left as they are):', ...notMeasured.map((f) => `  ${f.path}  ${f.error}`)]
}

function renderHuman(
  results: WriteResult[],
  opts: {
    check: boolean
    harnesses: HarnessName[]
    hadManifest: boolean
    movesPending: boolean
    failed: boolean
    /** A held file would have changed, so `--check` cannot say there is no drift. */
    held: boolean
  },
): void {
  const changed = results.filter(isDrift)
  const kept = keptLines(results)
  if (changed.length === 0) {
    // The legacy-root, `Failed:` and `Not measured` lines that follow say what changed (or would,
    // or could not, or was left as it is).
    if (!opts.movesPending && !opts.failed && !opts.held) {
      process.stdout.write(
        opts.check ? 'cospec update --check: no drift\n' : 'cospec update: everything up to date\n',
      )
    }
    if (kept.length > 0) process.stdout.write(`${kept.join('\n')}\n`)
    return
  }

  const lines: string[] = []
  lines.push(
    opts.check
      ? `cospec update --check — ${changed.length} file(s) would change:`
      : `cospec update — ${changed.length} file(s) changed:`,
  )
  const width = Math.max(...changed.map((r) => r.outcome.length))
  for (const r of changed) {
    lines.push(`  ${r.outcome.padEnd(width)}  ${r.path}`)
  }
  const preserved = changed.filter(
    (r) =>
      (r.outcome === 'preserved-modified' || r.outcome === 'preserved-foreign') &&
      r.sidecarKept !== true,
  )
  if (preserved.length > 0 && !opts.check) {
    lines.push('')
    lines.push(
      `${preserved.length} file(s) preserved (your edits kept; new version written to .cospec-new).`,
    )
    lines.push('Reconcile the .cospec-new sidecars, or re-run with --force to overwrite.')
  }
  const sidesKept = sidecarKeptLines(changed, opts.check)
  if (sidesKept.length > 0) lines.push('', ...sidesKept)
  if (kept.length > 0) lines.push('', ...kept)
  process.stdout.write(`${lines.join('\n')}\n`)
}

// --- the dry run (OpenSpec 1.15.0 `update --dry-run`) ---------------------------------------

const DRY_RUN_WITH_CHECK =
  '--check and --dry-run cannot be combined: --check is the drift gate (exit 1 on drift), --dry-run reports the plan'

export type PlanAction = 'add' | 'update' | 'delete'

/**
 * Why a managed file would change: `missing` (not on disk), `stale-stamp` (written by another
 * cospec version), `canon-drift` (same version, different content), `user-modified` /
 * `foreign-file` (kept; the new version goes to a `.cospec-new` sidecar), `forced` (`--force`
 * overwrites an edit), `no-longer-generated` (a removed workflow or harness file),
 * `legacy-layout` (a file in a former location moves or goes).
 */
export type PlanReason =
  | 'missing'
  | 'stale-stamp'
  | 'canon-drift'
  | 'user-modified'
  | 'foreign-file'
  | 'forced'
  | 'no-longer-generated'
  | 'legacy-layout'

/** Upstream's `{path, action, tool}`, plus cospec's harness `row` and `reason`. */
export interface PlanChange {
  path: string
  action: PlanAction
  /** The harness row id, or `openspec` for the `openspec/` tree (upstream's word for its own files). */
  tool: string
  row: string | null
  reason: PlanReason
}

export interface UpdatePlan {
  changes: PlanChange[]
  notes: { code: string; message: string }[]
  failures: { tool: string; error: string; path: string; row: string | null }[]
  /** What the plan could not measure (design D13); present only when there is any. */
  notMeasured?: { path: string; error: string }[]
}

/**
 * The early-failure document (`status`, exit 1), or its message on stderr outside `--json`.
 * `installation` is passed once discovery has run, so a consumer can tell no installation from
 * a selected target.
 */
function dryRunFailure(
  json: boolean,
  message: string,
  installation?: { choice: InstallationChoice; settings: InstallationSettings },
): number {
  if (json) {
    const doc = {
      version: 1,
      mode: 'dry-run',
      changes: [],
      notes: [],
      failures: [],
      status: [{ severity: 'error', code: 'update_error', message }],
      ...(installation === undefined
        ? {}
        : { installation: installationDocument(installation.choice, installation.settings) }),
    }
    process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`)
  } else process.stderr.write(`cospec update: ${message}\n`)
  return 1
}

/** The detected row whose skills root or command directory holds `path`. */
function rowByPrefix(path: string, harnesses: readonly HarnessName[], home: string): string | null {
  for (const id of harnesses) {
    const row = adapterFor(id)
    const skills = skillsRoot(row)
    const base = skills.scope === 'home' ? join(home, skills.root) : skills.root
    if (path.startsWith(`${base}/`)) return id
    const command = commandPath(row, 'workflow')
    if (command !== undefined && path.startsWith(`${dirname(command)}/`)) return id
  }
  return null
}

function updateReason(
  cwd: string,
  r: WriteResult,
  priorManifest: Manifest | undefined,
): PlanReason {
  const abspath = r.scope === 'home' ? r.path : join(cwd, r.path)
  // A file that cannot be read has no stamp to compare: it is the plan's failure, listed by
  // `generate()`, and the reason falls back to the manifest's.
  const read = readManaged(abspath, { existenceTest: true })
  if (read.state === 'text') {
    const meta = readManagedMeta(read.text)
    if (meta?.generatedBy !== undefined)
      return meta.generatedBy === CURRENT_GENERATED_BY ? 'canon-drift' : 'stale-stamp'
  }
  if (priorManifest !== undefined && priorManifest.cospecVersion !== CURRENT_GENERATED_BY)
    return 'stale-stamp'
  return 'canon-drift'
}

/** A planned path's `tool`: its row, else `openspec` for the `openspec/` tree, else `cospec`. */
function toolOf(path: string, row: string | null): string {
  return row ?? (path.startsWith('openspec/') ? 'openspec' : 'cospec')
}

/** The dry run's plan from one `generate()` run that wrote nothing (pure over its inputs). */
export function dryRunPlan(input: {
  cwd: string
  results: readonly WriteResult[]
  migration: readonly WriteResult[]
  moves: readonly LegacyToolMove[]
  failed: readonly FailedWrite[]
  harnessOfPath: ReadonlyMap<string, string>
  harnesses: readonly HarnessName[]
  priorManifest: Manifest | undefined
  /** The run would remove or move nothing because a file would fail to write. */
  cleanupSkipped?: boolean
  /** What the plan could not measure (design D13), listed beside the failures. */
  notMeasured?: readonly FailedWrite[]
  home?: string
}): UpdatePlan {
  const home = input.home ?? resolveHomeDir()
  const rowOf = (path: string): string | null =>
    input.harnessOfPath.get(path) ?? rowByPrefix(path, input.harnesses, home)
  const changes = new Map<string, PlanChange>()
  const add = (path: string, action: PlanAction, reason: PlanReason, rowPath = path): void => {
    const row = rowOf(rowPath)
    changes.set(path, { path, action, tool: toolOf(rowPath, row), row, reason })
  }
  let sidecars = 0
  const sidesKept: string[] = []
  let kept = 0
  for (const r of input.results) {
    switch (r.outcome) {
      case 'created':
        add(r.path, 'add', 'missing')
        break
      case 'updated':
        add(r.path, 'update', updateReason(input.cwd, r, input.priorManifest))
        break
      case 'forced':
        add(r.path, 'update', 'forced')
        break
      case 'removed':
        add(r.path, 'delete', 'no-longer-generated')
        break
      case 'preserved-modified':
      case 'preserved-foreign': {
        // The edit stays; the new version would be written beside it.
        if (r.sidecar === undefined) {
          if (isKeptEdited(r)) kept++
          break
        }
        if (r.sidecarKept === true) {
          sidesKept.push(r.sidecar)
          break
        }
        sidecars++
        const sidecarAbs = r.scope === 'home' ? r.sidecar : join(input.cwd, r.sidecar)
        add(
          r.sidecar,
          existsSync(sidecarAbs) ? 'update' : 'add',
          r.outcome === 'preserved-modified' ? 'user-modified' : 'foreign-file',
          r.path,
        )
        break
      }
      case 'unchanged':
        break
    }
  }
  for (const r of input.migration)
    if (r.outcome === 'removed') add(r.path, 'delete', 'legacy-layout')
  for (const e of legacyMoveEntries(input.moves)) {
    if (e.outcome === 'moved') {
      add(e.path, 'delete', 'legacy-layout')
      add(e.to, 'add', 'legacy-layout')
    } else if (e.outcome === 'removed') add(e.path, 'delete', 'legacy-layout')
  }
  const notes: UpdatePlan['notes'] = []
  if (sidecars > 0) {
    notes.push({
      code: 'cospec_sidecars',
      message: `${sidecars} file(s) carry edits cospec keeps: the update would write each new version beside it as .cospec-new (or rerun with --force to overwrite)`,
    })
  }
  if (sidesKept.length > 0) {
    notes.push({
      code: 'cospec_sidecar_kept',
      message: `${sidesKept.length} .cospec-new file(s) would be left alone, since the text there is not known to be cospec's: ${sidesKept.join(', ')}`,
    })
  }
  if (kept > 0) {
    notes.push({
      code: 'cospec_kept',
      message: `${kept} edited file(s) cospec no longer generates would be kept as they are (nothing is written beside them)`,
    })
  }
  if (input.cleanupSkipped === true) {
    notes.push({
      code: 'cospec_cleanup_skipped',
      message:
        "Cleanup skipped: a file would fail to write, so a run would remove nothing and would keep the failed tool's legacy copies in place. Fix the failure first.",
    })
  }
  const failures = input.failed.map((f) => {
    const row = rowOf(f.path)
    return { tool: toolOf(f.path, row), error: f.error, path: f.path, row }
  })
  const notMeasured = input.notMeasured ?? []
  return {
    changes: [...changes.values()].toSorted((a, b) => a.path.localeCompare(b.path)),
    notes,
    failures,
    ...(notMeasured.length > 0
      ? { notMeasured: notMeasured.map((f) => ({ path: f.path, error: f.error })) }
      : {}),
  }
}

/** The dry run's text form: upstream's `formatUpdatePlan` lines, each with its row and reason. */
export function renderPlan(plan: UpdatePlan): string {
  const lines: string[] = []
  // A file the plan could not measure is not up to date: say only that nothing else would change.
  const notMeasured = plan.notMeasured ?? []
  if (plan.changes.length === 0) {
    lines.push(
      plan.failures.length > 0
        ? 'No changes planned beyond the failures below.'
        : notMeasured.length > 0
          ? 'No changes planned beyond what could not be measured below.'
          : // An edited file whose side file is left alone is not up to date.
            plan.notes.some((n) => n.code === 'cospec_sidecar_kept')
            ? 'No changes planned. See the note below.'
            : 'No changes: managed files are up to date.',
    )
  } else {
    lines.push(`${plan.changes.length} file(s) would change:`)
    const width = Math.max(...plan.changes.map((c) => c.action.length))
    for (const c of plan.changes)
      lines.push(`  ${c.action.padEnd(width)}  ${c.path}  (${c.row ?? c.tool}: ${c.reason})`)
  }
  for (const note of plan.notes) lines.push(`Note: ${note.message}`)
  if (plan.failures.length > 0) {
    lines.push('Failures:')
    for (const f of plan.failures) lines.push(`  ${f.path}  ${f.error}`)
  }
  lines.push(...notMeasuredLines(notMeasured))
  return `${lines.join('\n')}\n`
}
