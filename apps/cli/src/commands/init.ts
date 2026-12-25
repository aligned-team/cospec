// `cospec init [path]` (DESIGN §2.1). Detects the repo state (A fresh / B
// existing-no-openspec / C existing-openspec), scaffolds `openspec/`, composes
// and writes the 11 schemas + harness files through the shared managed-file
// engine (update.ts / §6.5), writes `config.yaml` only when no config file exists, optionally
// scaffolds the commit gate (§7), additively merges Claude permissions (§6.4),
// detects/removes leftover opsx files (§6.6), and prints the receipt. Every
// write is idempotent: a second `init` returns `unchanged` for every file and
// leaves the tree clean.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { canonFile } from '../canon/embedded.ts'
import type { CommandContext } from '../cli.ts'
import { openspecDir } from '../core/change.ts'
import {
  flagSpelling,
  flagValue,
  hasFlag,
  lastFlagOf,
  type ParsedArgs,
} from '../core/command-table.ts'
import { isolatedWriteFailure } from '../core/errno.ts'
import { readGlobalProfile } from '../core/global-profile.ts'
import { languageDirective, languageRefusal, normalizeLanguage } from '../core/init-language.ts'
import { askLine, isInteractive } from '../core/interactive.ts'
import { isKeptEdited, type WriteResult } from '../core/managed-files.ts'
import { ReadFailures, readManaged } from '../core/managed-read.ts'
import { initPointerCheck, RootSelectionError } from '../core/root.ts'
import {
  adapterFor,
  HARNESS_NAMES,
  HARNESS_TABLE,
  type HarnessAdapter,
  type HarnessName,
  isHarnessName,
  resolveHarnessIdAlias,
  respellInvocationHint,
  skillsRoot,
  universalHarnessHint,
} from '../harness/adapters.ts'
import {
  COPILOT_CLOUD_IGNORED_FLAG,
  copilotCloudDirective,
  copilotCloudReceiptLines,
  copilotSelected,
  copilotSucceeded,
  decideCopilotCloud,
  emptyCopilotCloudReport,
  persistCopilotCloudOptIn,
  resolveConfigFilePath,
} from '../harness/copilot-cloud.ts'
import {
  type Delivery,
  generatesSurface,
  hintSpelling,
  ideRestartLine,
  shouldGenerateCommands,
  shouldGenerateSkills,
  skillsRootGenerated,
  zeroArtifactLine,
} from '../harness/delivery.ts'
import {
  classifyLeftovers,
  homeSkillLeftovers,
  isLeftoverCandidate,
  isOpsxLeftover,
  type KeptLeftover,
  type KeptReason,
  type Leftover,
  leftoverScanFiles,
  OPENSPEC_AGENTS_FILE as OPSX_AGENTS_FILE,
  OPSX_SHARED_SKILL_ROOT,
  opsxLeftoverFiles,
  removableProjectFiles,
  SHARED_ROOT_MARKER as OPSX_TARGET_MARKER,
} from '../harness/leftover-classify.ts'
import {
  pruneLeftoverDirs,
  type RemovalOutcome,
  removeLeftover,
  stripReleasedBlocks,
} from '../harness/leftover-remove.ts'
import {
  isKeptInPlace,
  legacyMoveEntries,
  type LegacyMoveEntry,
  legacyMoveLines,
  type LegacyToolMove,
  moveLegacyToolRoots,
} from '../harness/legacy-skills.ts'
import { mergeMiseToml, type MiseMergeResult } from '../harness/mise-merge.ts'
import { RECOGNIZED_RANGE } from '../harness/released-output.ts'
import { readWorkflowManifest, skillByWorkflowId } from '../harness/render.ts'
import { assertInsideProject, isLoopRefusal, OutsideProjectError } from '../harness/scan-walk.ts'
import {
  COSPEC_PERMISSION,
  mergeClaudeSettings,
  type SettingsMergeResult,
} from '../harness/settings-merge.ts'
import { availableHarnesses, withSharedRootOwners } from '../harness/shared-root.ts'
import {
  isProfile,
  type Profile,
  selectWorkflows,
  type WorkflowSelection,
  workflowsLine,
} from '../harness/workflow-set.ts'
import {
  afterGenerationMoves,
  cleanupLine,
  detectHarnesses,
  emittedPaths,
  failedLines,
  type FailedWrite,
  failureRecorder,
  generate,
  keptLines,
  migrationLines,
  movesAnything,
  notMeasuredLines,
  setupReadsBlocked,
  sidecarKeptLines,
  withUnmeasured,
} from './update.ts'

// --- repo state -------------------------------------------------------------

type RepoState = 'A' | 'B' | 'C'

function detectState(cwd: string): RepoState {
  if (existsSync(openspecDir(cwd))) return 'C'
  if (existsSync(join(cwd, 'package.json'))) return 'B'
  return 'A'
}

/**
 * True iff `cwd` has a `mise.toml` whose `[tasks]` table already carries a
 * `"cospec:*"` entry — i.e. the gate was adopted previously. Re-init should
 * keep an adopted gate synced without requiring `--gate` on every call; a repo
 * that never adopted the gate must stay opt-in (never auto-enabled on re-init).
 */
function gateAlreadyPresent(cwd: string, reads?: ReadFailures): boolean {
  // The one read that decides whether an adopted gate is kept in sync: a `mise.toml` that cannot
  // be read (a permission, a directory) is a failed setup file, never a silent "not adopted".
  // TOML that does not parse stays not adopted.
  const read = readManaged(join(cwd, 'mise.toml'), { existenceTest: true })
  if (read.state === 'absent') return false
  if (read.state === 'unreadable') {
    reads?.add('mise.toml', read.error)
    return false
  }
  let parsed: object
  try {
    parsed = Bun.TOML.parse(read.text)
  } catch {
    return false
  }
  const tasks = (parsed as Record<string, unknown>).tasks
  if (typeof tasks !== 'object' || tasks === null || Array.isArray(tasks)) return false
  return Object.keys(tasks).some((k) => k.startsWith('cospec:'))
}

// --- harness selection ------------------------------------------------------

interface HarnessSelection {
  harnesses: HarnessName[]
  /** Non-null when the default was auto-applied (printed as a note). */
  note?: string
  /** Set when selection is impossible; caller exits 1. */
  error?: string
}

/**
 * The harnesses a `--harness`/`--tools` list selects, read as upstream's
 * `resolveToolsArg` reads `--tools`: the value trimmed, `all`/`none` and each
 * comma-separated name matched case-insensitively, a retired id resolved first. An empty list
 * is refused with upstream's own sentence (naming the `spelling` the user typed), an unknown
 * name with cospec's list of the valid ones and upstream's pointer at `agents`.
 */
function parseHarnessArg(
  value: string,
  spelling: string,
): { harnesses: HarnessName[] } | { error: string } {
  const raw = value.trim()
  if (raw.length === 0)
    return {
      error: `The ${spelling} option requires a value. Use "all", "none", or a comma-separated list of tool IDs.`,
    }
  const lower = raw.toLowerCase()
  if (lower === 'all') return { harnesses: [...HARNESS_NAMES] }
  if (lower === 'none') return { harnesses: [] }
  const names = lower
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  if (names.length === 0)
    return {
      error: `The ${spelling} option requires at least one tool ID when not using "all" or "none".`,
    }
  const out: HarnessName[] = []
  for (const name of names) {
    // A retired id resolves to its current tool before it is checked, as upstream's
    // `resolveToolIdAlias` does, so a rebrand does not break a scripted `--harness windsurf`.
    const resolved = resolveHarnessIdAlias(name)
    if (!isHarnessName(resolved)) {
      const hint = universalHarnessHint(spelling)
      return {
        error: `invalid ${spelling} '${value}'; ${VALID_HARNESS_MSG}${hint === undefined ? '' : `\n${hint}`}`,
      }
    }
    if (!out.includes(resolved)) out.push(resolved)
  }
  return { harnesses: out }
}

const VALID_HARNESS_MSG = `valid values: ${[...HARNESS_NAMES, 'all', 'none'].join(', ')} (comma-separate for multiple, e.g. --harness ${HARNESS_NAMES.slice(0, 2).join(',')})`

/**
 * `spelling` is the flag the user typed the list with (`--harness`, or
 * upstream's `--tools`), so a refusal names what they wrote.
 */
function selectHarnesses(
  cwd: string,
  state: RepoState,
  arg: string | undefined,
  spelling: string,
  reads?: ReadFailures,
): HarnessSelection {
  if (arg !== undefined) {
    const parsed = parseHarnessArg(arg, spelling)
    return 'error' in parsed ? { harnesses: [], error: parsed.error } : parsed
  }
  // A bare `.agents/` proves nothing (it commonly holds only an `AGENTS.md` source), and a
  // shared `.agents/skills` tree selects only the row it was written for.
  const detected = availableHarnesses(cwd, undefined, reads) as HarnessName[]
  if (detected.length > 0) return { harnesses: detected }
  if (state === 'A') {
    return { harnesses: ['claude'], note: 'No harness detected; defaulting to claude.' }
  }
  return {
    harnesses: [],
    error: `no harness detected and no --harness given; ${VALID_HARNESS_MSG}`,
  }
}

// --- config.yaml ------------------------------------------------------------

const CONFIG_HEAD = `# openspec project config — owned by you, never regenerated by cospec.
# 'schema' is the default change type. Change types are conventional-commit types;
# create a change with 'cospec new <type> <slug>'.
schema: feat

`

// `--language` writes the directive as the context, as the binary's own scaffold does.
const CONFIG_CONTEXT_EXAMPLE = `# context: injected into every artifact's authoring instructions.
# Add only constraints an agent cannot infer by reading the code; keep general
# project documentation and discoverable codebase facts out.
# context: |
#   Designs and tasks must cover Windows, macOS, and Linux

`

const CONFIG_TAIL = `# rules: extra per-artifact constraints, keyed by artifact id (repo-wide, not per-type).
# rules:
#   proposal:
#     - Keep the proposal focused on a single capability.

# Per-operation guidance (optional)
# Add advisory guidance for how apply and archive work should be conducted.
# This is separate from artifact rules above.
# Example:
#   operations:
#     apply:
#       guidance:
#         - Keep test summaries concise
#     archive:
#       guidance:
#         - Summarize the archive outcome before finishing

# store: the registered store that holds this repo's planning, as one store id.
# Register one with 'cospec store setup' or 'cospec store register'.
# Example:
#   store: team-plans

# references: other stores this project reads, each a store id or an {id, remote} map
# ('remote' is where to clone the store from).
# Example:
#   references:
#     - shared-specs
#     - id: platform-plans
#       remote: https://github.com/example/platform-plans.git
`

/** The new project's `config.yaml`; `directive` (from `--language`) becomes its `context`. */
function configYaml(directive?: string): string {
  const context =
    directive === undefined
      ? CONFIG_CONTEXT_EXAMPLE
      : `context: |\n${directive
          .split('\n')
          .map((line) => `  ${line}`)
          .join('\n')}\n\n`
  return CONFIG_HEAD + context + CONFIG_TAIL
}

// --- gate scaffolding (§7) --------------------------------------------------

interface GateTarget {
  file: string
  tpl: string
}

// Whole-file configs with no additive-merge story: write if absent, else print
// the paste-ready snippet. mise.toml is handled separately — it is additively
// merged into an existing file (see mise-merge.ts).
const GATE_TARGETS: GateTarget[] = [
  { file: 'commitlint.config.mjs', tpl: 'commitlint.config.mjs.tpl' },
  { file: 'hk.pkl', tpl: 'hk.pkl.tpl' },
]

interface GateResult {
  /** Files created fresh (incl. mise.toml when it was absent). */
  written: string[]
  /** hk.pkl / commitlint (whole-file) → paste-ready snippet when already present. */
  snippets: { file: string; content: string }[]
  /** The mise.toml merge outcome, present only when a mise.toml already existed. */
  mise?: MiseMergeResult
}

function scaffoldGate(cwd: string, failed: FailedWrite[]): GateResult {
  const written: string[] = []
  const snippets: { file: string; content: string }[] = []
  for (const target of GATE_TARGETS) {
    // Resolve through the embedded registry, not join(import.meta.dir, ...):
    // the compiled standalone binary has no canon/ dir on disk, so a path-based
    // read ENOENTs there (the exact bug the embedded registry exists to fix).
    const content = readFileSync(canonFile(`gate/${target.tpl}`), 'utf8')
    const dest = join(cwd, target.file)
    if (existsSync(dest)) {
      snippets.push({ file: target.file, content })
    } else if (containedWrite(cwd, dest, failed, () => writeFileSync(dest, content))) {
      written.push(target.file)
    }
  }

  // mise.toml: additively merge the template into an existing file. The
  // documented install flow ("add cospec to mise.toml, then cospec init") means
  // a mise.toml almost always exists, so write-if-absent alone left the gate
  // useless. Only write when the merge produced new content.
  const template = readFileSync(canonFile('gate/mise.toml.tpl'), 'utf8')
  const misePath = join(cwd, 'mise.toml')
  let mise: MiseMergeResult | undefined
  if (existsSync(misePath)) {
    // A mise.toml that cannot be read (a directory, no permission) is a failed gate file, as a
    // refused write is: no merge is reported for it.
    const existing = isolatedRead(cwd, misePath, failed)
    const merged = existing === undefined ? undefined : mergeMiseToml(existing, template)
    const content = merged?.content
    // A refused write is not a merge: the receipt reports the failure, not a result.
    const wrote =
      content === undefined ||
      containedWrite(cwd, misePath, failed, () => writeFileSync(misePath, content))
    if (merged !== undefined && wrote) {
      mise = merged
      // An existing-but-empty mise.toml merges as 'created' (the whole template is
      // written): that is a real write and must be reported like any other, not
      // silently absorbed into the mise-only `gate.mise` sub-report.
      if (merged.status === 'created') written.push('mise.toml')
    }
  } else if (containedWrite(cwd, misePath, failed, () => writeFileSync(misePath, template))) {
    written.push('mise.toml')
  }

  return { written, snippets, mise }
}

/**
 * The text of one of init's own setup files, or undefined when it cannot be read for a permission
 * or a path type (a directory where the file belongs), which is recorded in `failed` against it;
 * any other error propagates. A read changes nothing, so no containment check precedes it.
 */
function isolatedRead(target: string, abs: string, failed: FailedWrite[]): string | undefined {
  try {
    return readFileSync(abs, 'utf8')
  } catch (error) {
    const message = isolatedWriteFailure(error)
    if (message === undefined) throw error
    failed.push({ path: relative(target, abs), error: message })
    return undefined
  }
}

/**
 * Run one generated write (`op`) after re-checking that `abs` resolves inside the project. A
 * refused path, and a write that fails for a permission or a path type (a file where a directory
 * belongs), is recorded in `failed` instead of written; any other error propagates.
 */
function containedWrite(
  target: string,
  abs: string,
  failed: FailedWrite[],
  op: () => void,
): boolean {
  try {
    assertInsideProject(target, abs)
    op()
  } catch (error) {
    if (error instanceof OutsideProjectError) {
      failed.push({ path: error.relpath, error: error.message })
      return false
    }
    const message = isolatedWriteFailure(error)
    if (message === undefined) throw error
    failed.push({ path: relative(target, abs), error: message })
    return false
  }
  return true
}

// --- opsx detection / removal (§6.6) ----------------------------------------

/**
 * Where a leftover stands once the run's removals are done: `removable` and not removed (no consent,
 * or a failed setup blocked it), `deleted` or stripped, `failed` (listed under `Failed:`), `gone`
 * (vanished since the scan), or `kept` for a reason.
 */
export type LeftoverStatus =
  | { state: 'removable' | 'deleted' | 'failed' | 'gone' }
  | { state: 'kept'; reason: KeptReason }
type LeftoverState = LeftoverStatus['state']

// The scan and provenance live with the classification (`harness/leftover-classify.ts`), which
// `init` and `doctor` both read; their names stay exported from here.
export {
  homeSkillLeftovers,
  isLeftoverCandidate,
  isOpsxLeftover,
  leftoverScanFiles,
  opsxLeftoverFiles,
  OPSX_AGENTS_FILE,
  OPSX_SHARED_SKILL_ROOT,
  OPSX_TARGET_MARKER,
}

/** A leftover openspec-generated ("opsx") file — never something cospec authored. */
export interface OpsxFile {
  relpath: string
}

/** `table` is a test seam for rows the shipped table does not carry. */
export function findOpsxFiles(
  cwd: string,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
): OpsxFile[] {
  // cospec writes its own `cospec-*` skills to `.agents/skills` too; the two prefixes
  // cannot collide, and `isOpsxLeftover` excludes anything cospec authored.
  return opsxLeftoverFiles(leftoverScanFiles(cwd, table), table)
    .map(({ relpath }) => ({ relpath }))
    .toSorted((a, b) => a.relpath.localeCompare(b.relpath))
}

// --- receipt ----------------------------------------------------------------

/**
 * The receipt's closing block: each selected row's `setupNote` in selection order, then
 * upstream's single IDE restart line when a selected row needs one. A note is dropped when
 * `delivery` writes none of the surface it is about for that row (a commands note under
 * delivery `skills`, a skills note when no row on its root gets skills), and the restart line
 * follows the same rule. `table` is a test seam for rows the shipped table does not carry.
 */
export function setupNoteLines(
  harnesses: readonly string[],
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  delivery: Delivery = 'both',
): string[] {
  const rows = harnesses.map((h) => adapterFor(h, table))
  const applies = (row: HarnessAdapter): boolean => {
    if (row.setupNoteSurface === 'commands') return shouldGenerateCommands(row, delivery)
    // Rows sharing a skills root share one tree, so a sibling that gets skills writes it.
    const root = skillsRoot(row)
    return rows.some((other) => {
      const at = skillsRoot(other)
      return (
        at.root === root.root && at.scope === root.scope && shouldGenerateSkills(other, delivery)
      )
    })
  }
  const lines = rows.flatMap((row) =>
    row.setupNote !== undefined && applies(row) ? [row.setupNote] : [],
  )
  const restart = ideRestartLine(rows, delivery)
  if (restart !== undefined) lines.push(restart)
  return lines
}

/**
 * One receipt line per skills root that two or more rows resolve to, printed
 * when any selected row writes there. It names every row on that root, in table
 * order, whether selected or not, and the one row the tree was written for
 * (`writers`, the arbiter's answer that `generate` returns; a configured owner kept beside
 * the selection counts). A root the `delivery` writes no skills into gets no line. `table` is
 * a test seam.
 */
export function sharedSkillsRootLines(
  harnesses: readonly string[],
  writers: ReadonlySet<string>,
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  delivery: Delivery = 'both',
): string[] {
  const byRoot = new Map<string, { root: string; ids: string[] }>()
  for (const row of table) {
    const { root, scope } = skillsRoot(row)
    const shown = scope === 'home' ? `~/${root}` : root
    const group = byRoot.get(shown) ?? { root: shown, ids: [] }
    group.ids.push(row.id)
    byRoot.set(shown, group)
  }
  return [...byRoot.values()]
    .filter(({ ids }) => ids.length > 1 && ids.some((id) => harnesses.includes(id)))
    .filter(({ ids }) =>
      skillsRootGenerated(
        ids
          .filter((id) => harnesses.includes(id) || writers.has(id))
          .map((id) => adapterFor(id, table)),
        delivery,
      ),
    )
    .map(({ root, ids }) => {
      // The writer may be a configured owner kept beside the selection, so it need not be
      // selected itself.
      const writer = ids.find((id) => writers.has(id))
      if (writer === undefined) throw new Error(`internal: no writer for the ${root} root`)
      return `         skills for ${ids.join('/')} share the ${root} root (one tree, written for ${writer})`
    })
}

/**
 * The receipt's closing hint lines, spelled the way the first selected row that generates
 * something invokes the workflow they name: through that row's body dialect and invocation
 * prefix, the respelling its generated bodies get (`hintSpelling` picks the surface the
 * delivery leaves it). The first selected row is the first id of an explicit list as typed,
 * else the first in table order; with none selected the canonical spelling stays. When rows
 * are selected but the delivery generates nothing for any of them, there is no start hint:
 * the zero-artifact line is the whole story, as in upstream.
 *
 * They name `propose` when the installed set holds it, else `new`, else the raw gated
 * command `cospec new feat <slug>` and a pointer at `config profile` (`workflows`: absent
 * means every workflow). `table` is a test seam for rows the shipped table does not carry.
 */
export function receiptHintLines(
  harnesses: readonly string[],
  table: readonly HarnessAdapter[] = HARNESS_TABLE,
  workflows?: ReadonlySet<string>,
  delivery: Delivery = 'both',
): string[] {
  const rows = harnesses.map((h) => adapterFor(h, table))
  const row = rows.find((r) => generatesSurface(r, delivery))
  if (rows.length > 0 && row === undefined) return []
  const has = (id: string): boolean => workflows === undefined || workflows.has(id)
  const lines = has('propose')
    ? [
        'Try: /cospec:propose "feat: <what you want to build>"',
        'Lightweight change? /cospec:propose "ci: fix release workflow" — 3 short artifacts.',
      ]
    : has('new')
      ? ['Try: /cospec:new "feat: <what you want to build>"']
      : [
          'Try: cospec new feat <slug>',
          "Done. Run 'cospec config profile' to configure your workflows.",
        ]
  if (row === undefined || lines.every((line) => !line.includes('/cospec:'))) return lines
  const skillById = skillByWorkflowId(readWorkflowManifest())
  const spelling = hintSpelling(row, delivery)
  return lines.map((line) => respellInvocationHint(line, row, skillById, spelling))
}

/** A leftover as `--json` reports it: where it is, and whether it is a file or a block. */
const leftoverEntry = (l: Leftover): { path: string; scope: string; kind: string } => ({
  path: l.path,
  scope: l.scope,
  kind: l.kind,
})

// --- command entrypoint -----------------------------------------------------

export async function run(ctx: CommandContext): Promise<number> {
  const parsed = ctx.parsed!
  const resolved = resolveTarget(ctx.cwd, parsed)
  if (!resolved.ok) {
    process.stderr.write(`${resolved.error}\n`)
    return 1
  }
  const target = resolved.target
  const flags = ctx.flags
  const yes = hasFlag(parsed, '--yes')
  const force = hasFlag(parsed, '--force')
  const removeOpsx = hasFlag(parsed, '--remove-opsx')
  const harnessArg = flagValue(parsed, '--harness')

  // Refused before any write, in the binary's order: the language value, the store pointer
  // (a config-only `openspec/` dir that declares, or malforms, a `store:` is not a root to
  // extend), the language against the target, then the profile. The profile is explicit only when a flag or the global
  // file's own key says so.
  const languageArg = flagValue(parsed, '--language')
  let directive: string | undefined
  if (languageArg !== undefined) {
    const value = normalizeLanguage(languageArg)
    if (!value.ok) {
      process.stderr.write(`cospec: ${value.message}\n`)
      return 1
    }
    directive = languageDirective(value.language)
  }
  let pointer
  try {
    pointer = await initPointerCheck(target)
  } catch (error) {
    // The declared store must resolve before integrations go in, as the binary requires.
    if (!(error instanceof RootSelectionError)) throw error
    process.stderr.write(`cospec: ${error.message}\n`)
    return 1
  }
  if (pointer.refusal !== undefined) {
    process.stderr.write(`cospec: ${pointer.refusal}\n`)
    return 1
  }
  // A store-only repo root: harness integrations only. Its pointer config and
  // the store's planning tree stay untouched, and no local planning root grows.
  const integrationsOnly = pointer.integrationsOnly
  if (integrationsOnly && directive !== undefined) {
    process.stderr.write(
      'cospec: --language cannot update an external store through a pointer repo. ' +
        'Run init in the store root, or edit the store config directly.\n',
    )
    return 1
  }
  if (directive !== undefined) {
    const refusal = languageRefusal(target, directive)
    if (refusal !== undefined) {
      process.stderr.write(`cospec: ${refusal}\n`)
      return 1
    }
  }
  const profileArg = flagValue(parsed, '--profile')
  if (profileArg !== undefined && !isProfile(profileArg)) {
    process.stderr.write(
      `cospec: Invalid profile "${profileArg}". Available profiles: core, custom\n`,
    )
    return 1
  }
  const workflowSel = selectWorkflows(
    profileArg as Profile | undefined,
    await readGlobalProfile(ctx.cwd, { warn: true }),
  )

  const state = detectState(target)
  // The files this run could not read while it decided what to write (the gate adoption, the
  // detection, the shared-root marker, the Copilot decision): listed with the files `generate()`
  // meets, and a read that decides what a run writes keeps it from removing anything.
  const preReads = new ReadFailures()
  // A state-A (fresh) repo defaults the gate on; otherwise re-init resyncs an
  // already-adopted gate by default and stays opt-in when none was adopted —
  // see gateAlreadyPresent().
  const gateEnabled = hasFlag(parsed, '--gate')
    ? true
    : hasFlag(parsed, '--no-gate')
      ? false
      : state === 'A'
        ? true
        : gateAlreadyPresent(target, preReads)

  const notGitTree = !existsSync(join(target, '.git'))

  // A legacy file that cannot be moved stays where it is and is listed, as the binary leaves it;
  // like any removal that could not be made, it blocks nothing.
  const moveFailed: FailedWrite[] = []
  const onMoveFailure = failureRecorder(moveFailed, true)
  // What a legacy move or the home leftover scan could not measure (design D13): a file a directory
  // nothing may search hides moves nothing, is no leftover, and is told once as not measured.
  const unmeasuredReads = new ReadFailures()
  // Upstream's order: roots needing no consent move first, whichever tools are selected,
  // so a renamed tool's files sit where detection and generation look.
  // Not while a read that decides what the run writes fails (design D4): that belongs to no tool,
  // so every tool's legacy copies stay, and what would have moved is planned and told as withheld.
  const holdEarlyMoves = setupReadsBlocked(target, {
    workflows: workflowSel.installed,
    delivery: workflowSel.delivery,
    reads: preReads,
  })
  // Held, the plan covers only these roots too: a consent-gated root moves (and is read) only
  // for a selected tool, below.
  const moves: LegacyToolMove[] = moveLegacyToolRoots(target, {
    timing: 'before-generation',
    dryRun: holdEarlyMoves,
    asApplied: true,
    onFailure: onMoveFailure,
    reads: unmeasuredReads,
  })
  const heldMoves: LegacyToolMove[] = holdEarlyMoves ? moves.splice(0) : []

  const selection = selectHarnesses(
    target,
    state,
    harnessArg,
    flagSpelling(parsed, '--harness'),
    preReads,
  )
  if (selection.error !== undefined) {
    process.stderr.write(`cospec: ${selection.error}\n`)
    return 1
  }
  const { harnesses } = selection

  // Whether to write GitHub Copilot's cloud files is decided before anything is written, as
  // upstream does, so the prompt and the ignored-flag notice come first.
  const cloudDecision = decideCopilotCloud({
    cwd: target,
    selected: copilotSelected(harnesses),
    flag: lastFlagOf(parsed, '--copilot-cloud', '--no-copilot-cloud'),
    harnessGiven: harnessArg !== undefined,
    json: flags.json,
    terminal: { interactive: isInteractive(), ask: (q) => askLine(`${q} (y/N)`) },
    reads: preReads,
  })
  if (cloudDecision.ignoredFlag) {
    // `--json` keeps stdout one document; the notice goes to stderr with it.
    const notice = `${COPILOT_CLOUD_IGNORED_FLAG}\n`
    if (flags.json) process.stderr.write(notice)
    else process.stdout.write(notice)
  }

  // Scaffold the tree. A write outside `generate()` that is refused is a failed setup like any
  // other: it joins `failed` and, with it, keeps this run from removing anything.
  const setupFailed: FailedWrite[] = []
  if (!integrationsOnly) {
    for (const dir of [join('openspec', 'specs'), join('openspec', 'changes', 'archive')]) {
      containedWrite(target, join(target, dir), setupFailed, () =>
        mkdirSync(join(target, dir), { recursive: true }),
      )
    }
  }

  // Selecting a renamed tool is consent to leave its former root (`.windsurf`), unless a read that
  // decides what the run writes fails, now that the selection and the Copilot decision are read.
  // The roots needing no consent were handled above, so each kept copy is reported once.
  const holdSelectedMoves =
    holdEarlyMoves ||
    setupReadsBlocked(target, {
      harnesses,
      workflows: workflowSel.installed,
      delivery: workflowSel.delivery,
      reads: preReads,
    })
  const selectedMoves = moveLegacyToolRoots(target, {
    timing: 'before-generation',
    toolIds: harnesses,
    consentOnly: true,
    dryRun: holdSelectedMoves,
    onFailure: onMoveFailure,
    reads: unmeasuredReads,
  })
  if (holdSelectedMoves) heldMoves.push(...selectedMoves)
  else moves.push(...selectedMoves)

  // The files of init's own setup are written before generation, so that a refusal of any of
  // them is known when generation decides whether it may remove anything: a run that failed to
  // write a file removes nothing, for that file may be the replacement for what a removal takes.
  // config.yaml — only if neither config file exists (never modified once present). A
  // config.yml-only repo already has its config; a config.yaml beside it would shadow it.
  let configWritten = false
  let configSkipped: string | undefined
  if (!integrationsOnly && resolveConfigFilePath(target) === undefined) {
    const configPath = join(target, 'openspec', 'config.yaml')
    const configFailed: FailedWrite[] = []
    configWritten = containedWrite(target, configPath, configFailed, () =>
      writeFileSync(configPath, configYaml(directive)),
    )
    // As the binary's `createConfig`: a config that cannot be written is skipped, and the run goes
    // on as if it were not asked for, unless `--language` needs it (its writability was checked
    // before any write, so this is a file system that changed since): then it is a failed file.
    if (directive !== undefined) setupFailed.push(...configFailed)
    else configSkipped = configFailed[0]?.error
  }

  // Gate.
  const gate = gateEnabled ? scaffoldGate(target, setupFailed) : undefined

  // Claude settings merge. A refused write reports no merge: only what was written is told.
  let settings: SettingsMergeResult | undefined
  const claudeFailures = new Set<FailedWrite>()
  if (harnesses.includes('claude')) {
    const settingsPath = join(target, '.claude', 'settings.json')
    const before = setupFailed.length
    // Settings that cannot be read (a directory, no permission) fail like a refused write.
    const existing = existsSync(settingsPath)
      ? isolatedRead(target, settingsPath, setupFailed)
      : null
    if (existing !== undefined) {
      const merge = mergeClaudeSettings(existing)
      settings = merge
      if (merge.content !== undefined && merge.status !== 'unchanged') {
        const content = merge.content
        const written = containedWrite(target, settingsPath, setupFailed, () => {
          mkdirSync(join(target, '.claude'), { recursive: true })
          writeFileSync(settingsPath, content)
        })
        if (!written) settings = undefined
      }
    }
    // The settings are claude's own file: only claude's legacy copies stay in place for them.
    for (const f of setupFailed.slice(before)) claudeFailures.add(f)
  }

  // Schemas + harness files + manifest.
  // A selected row may share its skills root with a configured owner; the owner joins the
  // generation so the arbiter keeps its marker (design decision 6). Read before anything is
  // written, as `generate` reads the marker itself.
  const generated = withSharedRootOwners(
    target,
    harnesses,
    new Set(detectHarnesses(target, undefined, preReads)),
    undefined,
    preReads,
  )
  const generation = generate(target, {
    harnesses: generated as HarnessName[],
    force,
    cloud: copilotCloudDirective(cloudDecision),
    workflows: workflowSel.installed,
    delivery: workflowSel.delivery,
    // Decided inside generation, before it removes anything: a refused file of the setup above
    // counts, and a refused Copilot cloud file is a failed GitHub Copilot setup, as for the binary.
    setupFailures: setupFailed.map((f) => ({
      path: f.path,
      ...(claudeFailures.has(f) ? { harness: 'claude' } : {}),
    })),
    cloudFailureBlocks: true,
    readFailures: preReads,
  })
  const { results, failed, migration, skillWriters, cloud } = generation
  failed.push(...setupFailed)
  const emitted = emittedPaths(results, generation.held)
  // After generation, so cospec's replacement exists before a legacy file moves, and for each
  // tool that set up, as the binary does it: a failed tool's stay where they are.
  const after = afterGenerationMoves(target, generation, harnesses, {
    dryRun: false,
    onFailure: onMoveFailure,
    reads: unmeasuredReads,
  })
  moves.push(...after.moves)
  failed.push(...moveFailed.filter((m) => !failed.some((f) => f.path === m.path)))

  // Only a decision made this run is remembered (a flag or an answered confirm), and only once
  // config.yaml exists, so a later `update`, which never asks, honors it.
  const cloudPersisted =
    !integrationsOnly &&
    cloudDecision.persist !== undefined &&
    persistCopilotCloudOptIn(target, cloudDecision.persist)
      ? cloudDecision.persist
      : null
  const cloudReport = cloud ?? emptyCopilotCloudReport()
  const copilotOk = copilotSucceeded(
    harnesses,
    failed.map((f) => f.path),
  )

  // Decided once inside generation (a failed tool, or a refused file of the setup above, removes
  // nothing), with the manifest's own write, which follows generation's removals, counted too:
  // the removals below come after it. A removal generation could not make blocks nothing.
  const cleanupBlocked = generation.writeFailed

  // Opsx detection / removal.
  // A directory or file the scan cannot read is reported with the failed writes, unless a failed
  // write already names it or a path under it.
  const unreadable: FailedWrite[] = []
  // Every leftover this run knows of, in the order found, classified once: removable (release
  // output at a path a release wrote) or kept, with the reason. A pointer repo keeps its local
  // files untouched: the binary skips its legacy cleanup there. `emitted` is what this run wrote,
  // so cospec's own output is never a leftover and a home file is removable only once the cospec
  // file that replaces it exists.
  const found: Leftover[] = []
  const classification = classifyLeftovers(target, {
    homeRows: harnesses,
    emitted,
    project: !integrationsOnly,
    unreadable,
    found,
  })
  failed.push(
    ...unreadable.filter(
      (u) => !failed.some((f) => f.path === u.path || f.path.startsWith(`${u.path}/`)),
    ),
  )
  const opsxWanted = found.some((l) => l.scope === 'project') && (removeOpsx || yes)
  // A read the scan before edit-aware cleanup ended the run on stops what that run never reached:
  // a project one every removal, a home one the home files' (design U).
  const { stopped } = classification
  const opsxRemoved = opsxWanted && !cleanupBlocked && !stopped.project
  const status = new Map<Leftover, LeftoverStatus>()
  for (const l of classification.removable) status.set(l, { state: 'removable' })
  for (const l of classification.kept) status.set(l, { state: 'kept', reason: l.reason })
  // Every removal goes through the one deleter, which re-reads and re-proves each target right
  // before it deletes. A leftover it keeps (changed since the scan) or finds gone is not deleted;
  // one that fails (a refusal, a permission or path type) is listed and the rest still go, as the
  // binary's cleanup collects each error and carries on. A removal that is not asked for, or that
  // a failed setup blocks, never reaches it.
  // A path is listed once, however many steps fail on it (unreadable-managed-files design D3).
  const recordFailure = (path: string, error: string): void => {
    if (!failed.some((f) => f.path === path)) failed.push({ path, error })
  }
  const apply = (leftover: Leftover, result: RemovalOutcome): void => {
    if (result.outcome === 'failed') recordFailure(leftover.path, result.error)
    status.set(
      leftover,
      result.outcome === 'kept'
        ? { state: 'kept', reason: result.reason }
        : { state: result.outcome === 'deleted' ? 'deleted' : result.outcome },
    )
  }
  const settled = (scope: Leftover['scope'], kind: Leftover['kind']): Leftover[] =>
    found.filter((x) => {
      const at = status.get(x)?.state
      return x.scope === scope && x.kind === kind && (at === 'deleted' || at === 'gone')
    })
  // The copies the legacy-root moves kept in place: deleting one prunes its legacy root once empty.
  const legacyCopies = new Set(
    legacyMoveEntries(moves)
      .filter(isKeptInPlace)
      .map((e) => e.path),
  )
  // The links kept legacy copies are reached through: no folder they lead to is pruned.
  const keptLinks = classification.kept.flatMap((l) => (l.link === undefined ? [] : [l.link]))
  const prune = (removed: readonly Leftover[], opts?: { commandDirs: boolean }): void => {
    for (const dir of pruneLeftoverDirs(target, removed, { ...opts, legacyCopies, keptLinks })) {
      recordFailure(dir.path, dir.error)
    }
  }
  if (opsxRemoved) {
    // The ownership marker goes last: whether it is still needed depends on the skills removed
    // before it, which the deleter reads from disk.
    const removable = classification.removable.filter((x) => x.scope === 'project')
    const files = removable.filter((x) => x.kind === 'file')
    for (const l of [
      ...files.filter((x) => x.path !== OPSX_TARGET_MARKER),
      ...files.filter((x) => x.path === OPSX_TARGET_MARKER),
    ]) {
      apply(l, removeLeftover(target, l, { emitted }))
    }
    // Two names of one file (`CLAUDE.md -> AGENTS.md`) share one strip and its outcome.
    const blocks = removable.filter((x) => x.kind === 'block')
    const stripped = stripReleasedBlocks(
      target,
      blocks.map((l) => l.path),
    )
    for (const l of blocks) apply(l, stripped.get(l.path)!)
    prune(settled('project', 'file'))
  }
  // Outside the project: only the explicit flag removes them, and only once this run wrote the
  // skill that replaces each one (a file whose replacement is missing is kept, not removable).
  if (removeOpsx && !cleanupBlocked && !stopped.home) {
    for (const l of classification.removable.filter((x) => x.scope === 'home')) {
      apply(l, removeLeftover(target, l, { emitted }))
    }
    // Each emptied `openspec-*` skill folder under the home skills dir goes too, never any other.
    prune(settled('home', 'file'), { commandDirs: false })
  }
  const stateOf = (l: Leftover): LeftoverState | undefined => status.get(l)?.state
  const deletedLeftovers = found.filter((l) => stateOf(l) === 'deleted')
  // The receipt says so when a failed tool kept this run from removing something it would have.
  const cleanupSkipped =
    cleanupBlocked &&
    (found.some(
      (l) => stateOf(l) === 'removable' && (l.scope === 'project' ? opsxWanted : removeOpsx),
    ) ||
      generation.withheld.some((r) => r.outcome === 'removed') ||
      movesAnything(after.withheld) ||
      movesAnything(heldMoves))
  // The receipt says so when an unreadable path kept this run from removing what it would have.
  const scanSkipped =
    !cleanupBlocked &&
    found.some(
      (l) =>
        stateOf(l) === 'removable' &&
        (l.scope === 'project' ? opsxWanted && stopped.project : removeOpsx && stopped.home),
    )
  // A copy a legacy move kept beside its replacement is a leftover too; once this run deleted it
  // it is no longer "left in place", so the move's line counts only what is still on disk. The
  // `migration` entries keep reporting what the moves did.
  const goneCopies = new Set(
    found
      .filter((l) => l.scope === 'project' && ['deleted', 'gone'].includes(stateOf(l) ?? ''))
      .map((l) => l.path),
  )
  const stillThere = (outcome: LegacyMoveEntry['outcome'], m: LegacyToolMove): number =>
    m.entries.filter((e) => e.outcome === outcome && !goneCopies.has(e.path)).length
  const removableFiles = removableProjectFiles(classification)
  const receiptMoves = moves.map((m) => ({
    ...m,
    keptInPlace: stillThere('preserved-modified', m),
    linkedInPlace: stillThere('preserved-linked', m),
    // With consent this run already handed each unedited release copy to the deleter: one still on
    // disk was not deleted, so the line that says `--remove-opsx` deletes it would be wrong. Without
    // it, only a copy this classification lists as removable is one `--remove-opsx` deletes.
    released: opsxWanted
      ? []
      : m.released.filter((path) => !goneCopies.has(path) && removableFiles.has(path)),
  }))

  // What generation could not measure (design D13), unless a failure listed since names it.
  const notMeasured = withUnmeasured(
    generation.notMeasured.filter(
      (u) =>
        !failed.some(
          (f) =>
            f.path === u.path || f.path.startsWith(`${u.path}/`) || u.path.startsWith(`${f.path}/`),
        ),
    ),
    unmeasuredReads,
    failed,
  )

  if (flags.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          version: 1,
          path: target,
          state,
          harnesses,
          profile: workflowSel.profile ?? null,
          delivery: workflowSel.delivery,
          gate: gate
            ? {
                written: gate.written,
                snippets: gate.snippets.map((s) => s.file),
                mise: gate.mise
                  ? {
                      status: gate.mise.status,
                      added: gate.mise.added,
                      conflicts: gate.mise.conflicts,
                    }
                  : null,
              }
            : null,
          config: {
            written: configWritten,
            ...(configSkipped === undefined ? {} : { skipped: configSkipped }),
          },
          copilotCloud: {
            tier: cloudDecision.tier,
            enabled: cloudDecision.write,
            persisted: cloudPersisted,
            ignoredFlag: cloudDecision.ignoredFlag,
            present: cloudDecision.write && copilotOk ? cloudReport.present : [],
            collisions: cloudDecision.write && copilotOk ? cloudReport.collisions : [],
            removed: cloudReport.removed,
            leftInPlace: cloudReport.leftInPlace,
          },
          settings: settings ? { status: settings.status, added: settings.added } : null,
          opsx: {
            found: found.map((l) =>
              l.scope === 'home'
                ? { path: l.path, scope: 'home', removed: stateOf(l) === 'deleted' }
                : l.path,
            ),
            removed: opsxRemoved,
            removable: found
              .filter((l) => ['removable', 'deleted', 'failed'].includes(stateOf(l) ?? ''))
              .map(leftoverEntry),
            kept: found.flatMap((l) => {
              const s = status.get(l)
              if (s?.state !== 'kept') return []
              const { error, link } = l as KeptLeftover
              return [
                {
                  ...leftoverEntry(l),
                  reason: s.reason,
                  ...(error === undefined ? {} : { error }),
                  ...(link === undefined ? {} : { link }),
                },
              ]
            }),
            deleted: deletedLeftovers.map(leftoverEntry),
          },
          notGitTree,
          files: results,
          failed,
          ...(notMeasured.length > 0 ? { notMeasured } : {}),
          migration: [...migration, ...legacyMoveEntries(moves)],
        },
        null,
        2,
      )}\n`,
    )
    return failed.length > 0 ? 1 : 0
  }

  printReceipt(target, {
    state,
    harnesses,
    skillWriters,
    results,
    failed,
    notMeasured,
    migration,
    moves: receiptMoves,
    configWritten,
    configSkipped,
    gate,
    settings,
    found,
    status,
    opsxRemoved,
    opsxWanted,
    cleanupSkipped,
    cleanupNote: cleanupLine(generation),
    scanSkipped,
    removeOpsx,
    projectMd: existsSync(join(target, 'openspec', 'project.md')),
    notGitTree,
    autoNote: selection.note,
    workflows: workflowSel,
    cloudLines: copilotCloudReceiptLines(cloudDecision, cloudReport, copilotOk),
  })
  return failed.length > 0 ? 1 : 0
}

type TargetResolution = { ok: true; target: string } | { ok: false; error: string }

/**
 * The positional [path], already isolated from every flag by the shared
 * parser. A bare `help` positional is rejected outright — `cospec init help`
 * is almost always a typo for `cospec init --help`, and silently scaffolding a
 * directory literally named `help` would be a surprising, hard-to-notice
 * mutation. Anyone who really wants that directory can pass `./help`.
 */
function resolveTarget(cwd: string, parsed: ParsedArgs): TargetResolution {
  const pathArg = parsed.positionals[0]
  if (pathArg === 'help') {
    return {
      ok: false,
      error:
        "cospec: 'help' is not a path — did you mean 'cospec init --help'? " +
        "To scaffold into a directory literally named 'help', pass './help'.",
    }
  }
  return { ok: true, target: pathArg !== undefined ? resolve(cwd, pathArg) : cwd }
}

/** OpenSpec 1.14.0's `formatProjectMdMigrationHint`, without its colour. */
const PROJECT_MD_MIGRATION_HINT = [
  'Needs your attention',
  '  • openspec/project.md',
  "    We won't delete this file. It may contain useful project context.",
  '',
  '    Ask your AI assistant:',
  '',
  '    Review openspec/project.md and migrate its useful content to',
  '    openspec/config.yaml. Keep context concise: include only project-wide',
  '    facts needed during artifact creation, apply, and archive. Move',
  '    artifact-specific guidance into rules for the matching artifacts.',
  '    Move guidance for apply or archive into the matching operations entry.',
  '    Leave out generic, outdated, or verbose material. Do not delete project.md.',
  '',
  '    Review config.yaml, then delete project.md when ready.',
]

interface ReceiptData {
  state: RepoState
  harnesses: HarnessName[]
  skillWriters: ReadonlySet<string>
  results: WriteResult[]
  failed: FailedWrite[]
  /** What generation could not measure (design D13), listed under its own heading. */
  notMeasured: FailedWrite[]
  migration: WriteResult[]
  moves: LegacyToolMove[]
  configWritten: boolean
  /** Why `config.yaml` was not written although none existed (the binary's `skipped`). */
  configSkipped?: string
  gate?: GateResult
  settings?: SettingsMergeResult
  /** Every leftover found, in the order found, and where each stands once the removals are done. */
  found: readonly Leftover[]
  status: ReadonlyMap<Leftover, LeftoverStatus>
  opsxRemoved: boolean
  /** The run was asked to remove the project leftovers it found (`--remove-opsx` or `--yes`). */
  opsxWanted: boolean
  /** A tool failed to set up, so a removal this run would have made was not (`generate`'s `writeFailed`). */
  cleanupSkipped: boolean
  /** The receipt line saying so: skipped before any removal, or stopped by a late manifest failure. */
  cleanupNote: string
  /** A path the leftover scan could not read stopped a removal this run would have made (design U). */
  scanSkipped: boolean
  /** `--remove-opsx` was given: the only consent that covers files outside the project. */
  removeOpsx: boolean
  /** A legacy `openspec/project.md` still awaits migration into `config.yaml`. */
  projectMd: boolean
  notGitTree: boolean
  autoNote?: string
  workflows: WorkflowSelection
  /** The Copilot cloud files' outcome (`copilotCloudReceiptLines`); empty for any other tool. */
  cloudLines: string[]
}

function printReceipt(target: string, d: ReceiptData): void {
  const lines: string[] = []
  const created = d.results.filter((r) => r.outcome === 'created').length
  // Files whose new version was written beside them; a side file left alone is told apart.
  const preserved = d.results.filter(
    (r) =>
      ((r.outcome === 'preserved-modified' && !isKeptEdited(r)) ||
        r.outcome === 'preserved-foreign') &&
      r.sidecarKept !== true,
  )

  lines.push(`cospec initialized in ${target}  (state ${d.state})`)
  if (d.notGitTree) lines.push('  note: not a git work tree — hooks and drift gating assume git.')
  if (d.autoNote !== undefined) lines.push(`  ${d.autoNote}`)
  lines.push('')

  // Only when every schema file was written: a refused or failed one is told under `Failed:`.
  if (!d.failed.some((f) => f.path.startsWith('openspec/schemas/'))) {
    lines.push(`Schemas: 11 types in openspec/schemas/`)
  }
  if (d.configWritten) lines.push('Config:  openspec/config.yaml (schema: feat)')
  else if (d.configSkipped !== undefined) lines.push(`Config:  skipped (${d.configSkipped})`)
  if (created > 0) lines.push(`Files:   ${created} created`)
  if (preserved.length > 0) {
    lines.push(`Preserved: ${preserved.length} edited file(s) — new versions in .cospec-new`)
  }
  lines.push(...sidecarKeptLines(d.results, false))
  lines.push(...keptLines(d.results))

  const workflowsNote = workflowsLine(d.workflows)
  if (workflowsNote !== undefined) lines.push(workflowsNote)

  if (d.harnesses.length > 0) {
    lines.push(`Harness: ${d.harnesses.join(', ')}`)
    lines.push(
      ...sharedSkillsRootLines(d.harnesses, d.skillWriters, HARNESS_TABLE, d.workflows.delivery),
    )
  } else {
    lines.push('Harness: none (schemas only)')
  }

  if (d.settings !== undefined) {
    if (d.settings.status === 'unparseable') {
      lines.push('')
      lines.push('.claude/settings.json is not valid JSON — add this permission yourself:')
      lines.push(indent(d.settings.snippet))
    } else if (d.settings.added.length > 0) {
      lines.push(`Permissions: merged ${COSPEC_PERMISSION} into .claude/settings.json`)
    }
  }

  if (d.gate !== undefined) {
    if (d.gate.written.length > 0) lines.push(`Gate:    wrote ${d.gate.written.join(', ')}`)
    // hk.pkl / commitlint are whole-file configs: absent → written above,
    // present → paste-ready snippet (there is no additive-merge story for them).
    for (const snippet of d.gate.snippets) {
      lines.push('')
      lines.push(`Gate: ${snippet.file} already exists — paste-ready snippet:`)
      lines.push(indent(snippet.content))
    }
    // mise.toml is additively merged; report the outcome.
    const mise = d.gate.mise
    if (mise !== undefined) {
      if (mise.status === 'merged') {
        lines.push(
          `Gate:    merged ${mise.added.length} addition(s) into mise.toml (${mise.added.join(', ')})`,
        )
      } else if (mise.status === 'conflict') {
        lines.push('')
        lines.push(
          `Gate: mise.toml — merged ${mise.added.length} addition(s); ${mise.conflicts.length} key(s) differ from the gate and were left as-is:`,
        )
        for (const c of mise.conflicts) {
          lines.push(`  ${c.path}: yours=${c.existing} gate=${c.template}`)
        }
        lines.push(indent(mise.snippet))
      } else if (mise.status === 'unparseable') {
        lines.push('')
        lines.push('Gate: mise.toml is not valid TOML — add this yourself:')
        lines.push(indent(mise.snippet))
      }
      // 'unchanged' / 'created' (already in `written`) print nothing extra.
    }
  } else if (d.state !== 'A' && existsSync(join(target, 'mise.toml'))) {
    // The gate is off and this isn't a fresh scaffold — never let that go
    // unmentioned when a mise.toml is already there to merge into.
    lines.push(
      "Gate: no commit gate configured. Run 'cospec init --gate' to add it (merges into your mise.toml).",
    )
  }

  const migrationReport = [
    ...migrationLines(d.migration, false),
    ...legacyMoveLines(d.moves, false),
  ]
  if (migrationReport.length > 0) {
    lines.push('')
    lines.push(...migrationReport)
  }
  if (d.failed.length > 0) {
    lines.push('')
    lines.push(...failedLines(d.failed))
  }
  if (d.notMeasured.length > 0) {
    lines.push('')
    lines.push(...notMeasuredLines(d.notMeasured))
  }
  if (d.cleanupSkipped) {
    lines.push('')
    lines.push(d.cleanupNote)
  }
  if (d.scanSkipped) {
    lines.push('')
    lines.push(SCAN_SKIPPED_LINE)
  }

  lines.push(...projectFileLines(d))

  if (d.projectMd) {
    lines.push('')
    lines.push(...PROJECT_MD_MIGRATION_HINT)
  }

  lines.push(...blockLines(d))
  lines.push(...homeLines(d))

  if (d.cloudLines.length > 0) {
    lines.push('')
    lines.push(...d.cloudLines)
  }

  const noArtifacts = zeroArtifactLine(
    d.harnesses.map((h) => adapterFor(h)),
    d.workflows.delivery,
  )
  if (noArtifacts !== undefined) {
    lines.push('')
    lines.push(noArtifacts)
  }

  const setup = setupNoteLines(d.harnesses, HARNESS_TABLE, d.workflows.delivery)
  if (setup.length > 0) {
    lines.push('')
    lines.push(...setup)
  }

  const hints = receiptHintLines(
    d.harnesses,
    HARNESS_TABLE,
    d.workflows.installed,
    d.workflows.delivery,
  )
  if (hints.length > 0) {
    lines.push('')
    lines.push(...hints)
  }

  process.stdout.write(`${lines.join('\n')}\n`)
}

/** Why a root config file's block is kept: stripped in place, it would change under that link too. */
const HARD_LINKED = 'it has another hard link, which may be outside the project'

const SCAN_SKIPPED_LINE =
  'Leftover cleanup skipped: a path listed under Failed: could not be read. Fix it, then run cospec init --remove-opsx again.'

/**
 * One listed leftover: its path, then why it could not be read, or the link that leads to it, when
 * that is why it was kept.
 */
const leftoverLine = (l: Leftover): string => {
  const { error, link } = l as KeptLeftover
  if (error !== undefined) return `  ${l.path}  ${error}`
  return link === undefined ? `  ${l.path}` : `  ${l.path}  (the link ${link} leads to it)`
}

/** What the re-run line promises: removal is never of an edited file. */
const ONLY_RELEASE_OUTPUT = '(only files exactly as an OpenSpec release wrote them)'

const stateIn = (d: ReceiptData, l: Leftover): LeftoverState | undefined => d.status.get(l)?.state

const keptReason = (d: ReceiptData, l: Leftover): KeptReason | undefined => {
  const s = d.status.get(l)
  return s?.state === 'kept' ? s.reason : undefined
}

/** One blank line, then the group, when the group has any line. */
const group = (...lines: string[]): string[] => (lines.length === 0 ? [] : ['', ...lines])

/**
 * Whether a project file was kept because a path its removal checks (the link on its legacy-move
 * destination's path) is a link loop. A looping root config file is a listed failure instead, and
 * the scan lists no looping file outside the project.
 */
const loops = (l: Leftover): boolean => {
  const { error } = l as KeptLeftover
  return error !== undefined && isLoopRefusal(error)
}

/** The closing line of a group of leftovers kept for a link loop, which no permission fixes. */
const LOOP_CLOSING = 'Replace the looping link, then run cospec init again to check them.'

/** The closing line of a group of leftovers kept because they cannot be read. */
const PERMISSIONS_CLOSING = 'Fix their permissions, then run cospec init again to check them.'

/**
 * The project files: the removable ones as found (no consent) or as removed (a count), then each
 * reason a file was kept, which says why it stays and how to finish by hand. Kept files are listed
 * whatever the consent; their header says whether `--remove-opsx` would have kept them too.
 */
function projectFileLines(d: ReceiptData): string[] {
  const files = d.found.filter((l) => l.scope === 'project' && l.kind === 'file')
  const lines: string[] = []
  if (d.opsxRemoved) {
    const deleted = files.filter((l) => stateIn(d, l) === 'deleted').length
    if (deleted > 0) lines.push(...group(`Removed ${deleted} leftover openspec (opsx) file(s).`))
  } else {
    const removable = files.filter((l) => stateIn(d, l) === 'removable')
    if (removable.length > 0) {
      lines.push(
        ...group(
          `Found ${removable.length} leftover openspec (opsx) file(s) — two propose commands confuse agents:`,
          ...removable.map((l) => `  ${l.path}`),
          ...(d.opsxWanted
            ? []
            : [`Re-run with --remove-opsx to delete them ${ONLY_RELEASE_OUTPUT}.`]),
        ),
      )
    }
  }
  // A leftover kept as unreadable because of a link loop is listed apart (`loop`), with what to do.
  const keptWith = (reason: KeptReason, loop: boolean): Leftover[] =>
    files.filter((l) => keptReason(d, l) === reason && loops(l) === loop)
  const kept = (
    reason: KeptReason,
    what: string,
    closing: string,
    // Without consent the header says the flag would keep them; with it they are simply kept.
    always = false,
    loop = false,
  ): void => {
    const paths = keptWith(reason, loop)
    if (paths.length === 0) return
    const header =
      d.opsxWanted || always
        ? `Kept ${paths.length} openspec (opsx) file(s) ${what}:`
        : `Found ${paths.length} openspec (opsx) file(s) ${what}; --remove-opsx keeps them:`
    lines.push(...group(header, ...paths.map(leftoverLine), closing))
  }
  kept(
    'edited',
    `that differ from every file OpenSpec ${RECOGNIZED_RANGE} generated (likely edited)`,
    'Move anything worth keeping into the matching cospec skill or command, then delete them by hand.',
  )
  kept(
    'unrecognized-path',
    'that match OpenSpec output at a path no OpenSpec release wrote (likely a copy)',
    'Delete them by hand if you no longer need the copies.',
  )
  kept(
    'skills-kept',
    'that describe OpenSpec skills kept above',
    'They go once those skills are gone.',
  )
  kept(
    'changed-during-run',
    'that changed while cospec init ran',
    'Run cospec init --remove-opsx again to re-check them.',
    true,
  )
  kept('unreadable', 'that cannot be read', PERMISSIONS_CLOSING)
  kept('unreadable', 'that run through a link loop', LOOP_CLOSING, false, true)
  kept(
    'link-target',
    'that a link on their new path leads to',
    'The tool reads them through that link, so deleting them would break it: replace the link with a copy of what it leads to first, then delete them by hand.',
  )
  return lines
}

/**
 * The OpenSpec block in each root config file: stripped, or left byte-identical with the reason
 * (the markers share a line with other text, the block differs from every block a release wrote,
 * or the file changed during the run). Without a removal in this run, each block is listed, an
 * edited one with the note that `--remove-opsx` keeps it.
 */
function blockLines(d: ReceiptData): string[] {
  const unread = d.found.filter((l) => l.kind === 'block' && keptReason(d, l) === 'unreadable')
  const unreadLines = group(
    ...(unread.length === 0
      ? []
      : [
          d.opsxWanted
            ? `Left ${unread.length} project config file(s) unchanged that cannot be read to look for an OpenSpec block:`
            : `Found ${unread.length} project config file(s) that cannot be read to look for an OpenSpec block; --remove-opsx leaves them unchanged:`,
          ...unread.map(leftoverLine),
          PERMISSIONS_CLOSING,
        ]),
  )
  const blocks = d.found.filter(
    (l) =>
      l.kind === 'block' &&
      stateIn(d, l) !== 'gone' &&
      stateIn(d, l) !== 'failed' &&
      keptReason(d, l) !== 'unreadable',
  )
  if (blocks.length === 0) return unreadLines
  return [...blockGroup(d, blocks), ...unreadLines]
}

function blockGroup(d: ReceiptData, blocks: readonly Leftover[]): string[] {
  if (d.opsxRemoved) {
    return group(
      ...blocks.flatMap((l) => {
        const reason = keptReason(d, l)
        if (reason === undefined) return [`Removed OpenSpec markers from ${l.path}`]
        if (reason === 'edited') {
          return [
            `Left ${l.path} unchanged: its OpenSpec block differs from every block OpenSpec ` +
              `${RECOGNIZED_RANGE} wrote (likely edited). Remove the block by hand.`,
          ]
        }
        if (reason === 'changed-during-run') {
          return [
            `Left ${l.path} unchanged: it changed while cospec init ran. ` +
              'Run cospec init --remove-opsx again to re-check it.',
          ]
        }
        if (reason === 'hard-linked') {
          return [`Left ${l.path} unchanged: ${HARD_LINKED}. Remove the block by hand.`]
        }
        return [`Left ${l.path} unchanged: its OpenSpec markers share a line with other text.`]
      }),
    )
  }
  return group(
    `Found an OpenSpec block in ${blocks.length} project config file(s) — its instructions are superseded:`,
    ...blocks.map((l) =>
      keptReason(d, l) === 'edited'
        ? `  ${l.path}  (its block differs from every block OpenSpec ${RECOGNIZED_RANGE} wrote, likely edited: --remove-opsx keeps it)`
        : keptReason(d, l) === 'hard-linked'
          ? `  ${l.path}  (${HARD_LINKED}: --remove-opsx keeps it)`
          : `  ${l.path}`,
    ),
    ...(d.opsxWanted
      ? []
      : [
          'Re-run with --remove-opsx to strip each block (the rest of the file is kept, and no file is deleted).',
        ]),
  )
}

/**
 * The files outside the project (Codex's global prompts and a home-scoped row's skills): removed,
 * found and removable once `--remove-opsx` is given and a cospec file replaces them, kept for lack
 * of that replacement, or kept as edited, copied or changed during the run. Other projects may
 * still use them, so a kept one is for the user to delete.
 */
function homeLines(d: ReceiptData): string[] {
  const home = d.found.filter((l) => l.scope === 'home')
  const lines: string[] = []
  const list = (header: string, paths: readonly Leftover[], closing?: string): void => {
    if (paths.length === 0) return
    lines.push(
      ...group(header, ...paths.map(leftoverLine), ...(closing === undefined ? [] : [closing])),
    )
  }
  const removed = home.filter((l) => stateIn(d, l) === 'deleted')
  list(`Removed ${removed.length} openspec file(s) outside this project:`, removed)
  const removable = home.filter((l) => stateIn(d, l) === 'removable')
  list(
    `Found ${removable.length} openspec file(s) outside this project:`,
    removable,
    !d.removeOpsx
      ? `Re-run with --remove-opsx to delete them ${ONLY_RELEASE_OUTPUT}.`
      : d.scanSkipped && !d.cleanupSkipped
        ? 'Kept: a path listed under Failed: could not be read, so cleanup was skipped.'
        : 'Kept: a file failed to write, so cleanup was skipped.',
  )
  const keptWith = (reason: KeptReason): Leftover[] =>
    home.filter((l) => keptReason(d, l) === reason)
  const notReplaced = keptWith('not-replaced')
  list(
    `Found ${notReplaced.length} openspec file(s) outside this project:`,
    notReplaced,
    'Kept: this run wrote no cospec skill to replace them.',
  )
  const edited = keptWith('edited')
  list(
    d.removeOpsx
      ? `Kept ${edited.length} openspec file(s) outside this project that differ from every file OpenSpec ${RECOGNIZED_RANGE} generated (likely edited):`
      : `Found ${edited.length} openspec file(s) outside this project that differ from every file OpenSpec ${RECOGNIZED_RANGE} generated (likely edited); --remove-opsx keeps them:`,
    edited,
    'Other projects may still use them; delete them by hand once none does.',
  )
  const copies = keptWith('unrecognized-path')
  list(
    d.removeOpsx
      ? `Kept ${copies.length} openspec file(s) outside this project that match OpenSpec output under a name no OpenSpec release wrote (likely a copy):`
      : `Found ${copies.length} openspec file(s) outside this project that match OpenSpec output under a name no OpenSpec release wrote (likely a copy); --remove-opsx keeps them:`,
    copies,
    'Other projects may still use them; delete them by hand once none does.',
  )
  const changed = keptWith('changed-during-run')
  list(
    `Kept ${changed.length} openspec file(s) outside this project that changed while cospec init ran:`,
    changed,
    'Run cospec init --remove-opsx again to re-check them.',
  )
  const unread = keptWith('unreadable')
  list(
    d.removeOpsx
      ? `Kept ${unread.length} openspec file(s) outside this project that cannot be read:`
      : `Found ${unread.length} openspec file(s) outside this project that cannot be read; --remove-opsx keeps them:`,
    unread,
    PERMISSIONS_CLOSING,
  )
  return lines
}

function indent(text: string): string {
  return text
    .replace(/\n$/, '')
    .split('\n')
    .map((l) => (l === '' ? '' : `    ${l}`))
    .join('\n')
}
