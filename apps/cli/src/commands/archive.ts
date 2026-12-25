// `cospec archive <change>` — validate → required artifacts → tasks gate →
// `openspec archive` → filesystem verification → post-merge spot-check →
// blocker fan-out (DESIGN §5.2). The numbered steps below are the core product
// promise: an openspec below 1.7.0 can exit 0 while silently aborting an
// archive (probe §5.5) — and cospec accepts >=1.0.0 <2.0.0 — so cospec never
// trusts the exit code. It verifies the move on disk (date-agnostically, MF2),
// spot-checks the spec merge, relays the wrapped binary's non-blocking
// warnings, then fans blocker check-offs out across sibling changes and prints
// the flywheel summary.

import { createHash } from 'node:crypto'
import {
  type Dirent,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { join, relative, sep } from 'node:path'

import type { CommandContext } from '../cli.ts'
import {
  type ArchiveDiagnostic,
  type ArchiveRefusalReason,
  changeNameProblem,
  diagnostics,
  failureDocument,
  instructionsCommand,
  isSpecUpdateRefusal,
  readArchiveSummary,
  relayedReason,
} from '../core/archive-output.ts'
import { parseBlockers, syncBlockers } from '../core/blockers.ts'
import {
  readUnknownChangeMetadataKeys,
  unknownMetadataKeysMessage,
} from '../core/change-metadata.ts'
import {
  archiveDir,
  type Change,
  changesDir,
  describeNestedChange,
  findNestedChangesIn,
  isCospecType,
  listChangeDirs,
  listChanges,
  openspecDir,
  projectConfigPath,
  resolveChange,
  resolveSchema,
  trackedTaskFiles,
} from '../core/change.ts'
import { hasFlag } from '../core/command-table.ts'
import { type DeltaOp, parseLivingSpec } from '../core/deltas.ts'
import { EXIT } from '../core/exit.ts'
import { archiveManagedDirOutsideRoot } from '../core/glob.ts'
import { printOwnStderrLineOnce, spawnOpenspec, threadedArgv } from '../core/openspec.ts'
import { renderOperationInputs } from '../core/operation-inputs.ts'
import { readConfigOperationInputs } from '../core/project-config-read.ts'
import { respellRemedies } from '../core/remedies.ts'
import { renderHuman, renderJson } from '../core/report.ts'
import { type ResolvedRoot, resolveRoot } from '../core/root.ts'
import {
  ARTIFACT_GENERATES,
  type ArtifactId,
  type CospecType,
  enforcedApplyRequires,
  mayDeclareSpecs,
} from '../core/rules/type-facts.ts'
import {
  type CapabilityDeltas,
  changeDeltaOps,
  scenarioGate,
  scenarioRefusal,
} from '../core/scenario-gate.ts'
import { parseTasks } from '../core/tasks.ts'
import { rootOutput } from '../core/upstream-keys.ts'
import { computeVerificationVerdict, parseVerification } from '../core/verification.ts'
import { archiveMap, atomicWrite, closest, computeGate, missingRequiredArtifacts } from './apply.ts'
import { readValidateContext, refusesBeforeMerge, validateChange } from './validate.ts'

const ABORTED_RE = /\bAborted\b/
const CANCELLED_RE = /\bArchive cancelled\b/

/** U+26A0 WARNING SIGN, optionally with the U+FE0F emoji variation selector. */
const WARN_GLYPH = '[\\u26A0\\uFE0F]'
/** `⚠️  Warning: <msg>` — spec-merge warnings (openspec `specs-apply.ts`). */
const WARNING_LINE_RE = new RegExp(`^\\s*(?:${WARN_GLYPH}\\s*)*Warning:\\s*(\\S.*?)\\s*$`)
/** `  ⚠ <msg>` — the bullets under "Proposal warnings in proposal.md". */
const WARNING_BULLET_RE = new RegExp(`^\\s*${WARN_GLYPH}+\\s*(\\S.*?)\\s*$`)
/** `Retiring openspec/specs/<cap>/spec.md: all requirements removed.` (1.8.0). */
const RETIRING_LINE_RE = /^\s*(Retiring\s+\S.*?)\s*$/

/**
 * Non-blocking warnings the wrapped `openspec archive` printed on its way to a
 * SUCCESSFUL archive.
 *
 * cospec only ever showed the wrapped output when the archive failed, so every
 * warning on the success path was swallowed: a delta Purpose silently ignored,
 * a REMOVED requirement that was already gone, authored prose that travelled
 * with a requirement it sat inside — and, since 1.8.0, `Retiring
 * openspec/specs/<cap>/spec.md`, i.e. cospec staying silent while a spec file
 * was deleted.
 *
 * Parsed from stdout rather than re-running with `--json`: the human-mode
 * `-y` invocation is the one the filesystem-verification design is built on,
 * and adding `--json` would change what step 9 verifies.
 */
export function collectArchiveWarnings(stdout: string): string[] {
  const warnings: string[] = []
  const seen = new Set<string>()
  let inProposalWarnings = false
  let retiringIndex = -1
  for (const raw of stdout.split('\n')) {
    if (/^\s*Proposal warnings in .*\(non-blocking\):\s*$/.test(raw)) {
      inProposalWarnings = true
      retiringIndex = -1
      continue
    }
    const direct = raw.match(WARNING_LINE_RE)
    const bullet = inProposalWarnings ? raw.match(WARNING_BULLET_RE) : null
    const retiring = raw.match(RETIRING_LINE_RE)
    const message = direct?.[1] ?? bullet?.[1] ?? retiring?.[1]
    if (message === undefined) {
      // A retirement's recovery hint is indented under its own line; it names
      // the git command that gets the deleted spec back, so it travels with it.
      if (retiringIndex !== -1 && /^\s+\S/.test(raw)) {
        warnings[retiringIndex] = `${warnings[retiringIndex]!} ${raw.trim()}`
        continue
      }
      // The proposal-warning block ends at the first line that is not one of
      // its bullets; a blank line inside it is just spacing.
      if (raw.trim() !== '') inProposalWarnings = false
      retiringIndex = -1
      continue
    }
    retiringIndex = -1
    if (seen.has(message)) continue
    seen.add(message)
    warnings.push(message)
    if (retiring !== null && direct === null && bullet === null) retiringIndex = warnings.length - 1
  }
  return warnings
}

/**
 * Today's date in the process's local time zone, matching openspec's own
 * `formatLocalDate` (`src/utils/date.ts`). `toISOString()` is UTC, so from any
 * zone ahead of UTC the archive slot cospec computed and the one openspec
 * actually created disagreed for part of every day — the collision pre-check
 * looked at the wrong slot and step 9's verification failed a *successful*
 * archive, reporting a HALF-STATE that never existed.
 */
export function formatLocalDate(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** A change id that already carries an archive date prefix. */
const DATE_PREFIXED_RE = /^\d{4}-\d{2}-\d{2}-/

/**
 * Does `dirName` name the archive directory `openspec archive <changeId>` would
 * create? Date-agnostic on purpose (MF2): the archive can cross midnight
 * between the spawn and the check.
 *
 * Both accepted forms are real binary behaviour inside cospec's `>=1.0.0
 * <2.0.0` range: from 1.7.0 a change whose id already carries a date prefix
 * archives under that id verbatim (#1309), while older binaries re-prefix it.
 * `cospec new` (`CHANGE_ID_RE`) never creates a date-prefixed id and
 * `meta/name-kebab` fails one before archive moves anything, so the verbatim
 * arm is defence for a change created outside cospec, not a path
 * `cospec archive` can reach on its own.
 */
export function isArchiveTargetFor(changeId: string, dirName: string): boolean {
  if (DATE_PREFIXED_RE.test(changeId) && dirName === changeId) return true
  return new RegExp(`^\\d{4}-\\d{2}-\\d{2}-${escapeRegExp(changeId)}$`).test(dirName)
}

/**
 * The directories under `dir`. A directory that cannot be read lists nothing:
 * the slot check has already answered for one the binary could not use, and
 * an unreadable one it could use is reported by step 9 as what it saw.
 */
function basenames(dir: string): string[] {
  let entries: Dirent[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if (isErrno(error)) return []
    throw error
  }
  return entries.filter((e) => e.isDirectory()).map((e) => e.name)
}

/** Whether `path` exists (`lstat`), or the errno message when it cannot be told. */
function slotTaken(path: string): boolean | string {
  try {
    lstatSync(path)
    return true
  } catch (error) {
    if (!isErrno(error)) throw error
    return error.code === 'ENOENT' ? false : error.message
  }
}

function isErrno(error: unknown): error is NodeJS.ErrnoException {
  return typeof (error as NodeJS.ErrnoException | undefined)?.code === 'string'
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const NO_VALIDATE_BANNER =
  "cospec archive: --no-validate skips revalidation, cospec's and the binary's; still running: " +
  'the namespace-folder check, the required-artifacts gate, the tasks gate, ' +
  'archive/verification-incomplete, the archive-slot check, archive/scenario-preservation and the ' +
  'on-disk verification.\n'

/** Why no spec sync ran (`specsSkipReason`). */
type SpecsSkipReason = 'flag' | 'schema' | 'no-deltas'

const SKIP_LINES: Record<SpecsSkipReason, (schema: string) => string> = {
  flag: () => 'skipped (--skip-specs)',
  schema: (schema) => `none (the ${schema} schema has no specs artifact)`,
  'no-deltas': () => 'none (no delta specs, so no spec sync)',
}

/**
 * sha256 of each living `spec.md` the merge can write or delete — one per
 * delta capability, by path — or `absent`. Nothing else under `specs/` is
 * read, as the binary's archive reads nothing else: an unrelated spec no one
 * can read must not fail an archive the binary completes. One this command
 * cannot read is fingerprinted by its metadata, so the binary gives the
 * answer it gives for it.
 */
function specFingerprint(base: string, caps: readonly CapabilityDeltas[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const { capability } of caps) {
    const path = join(openspecDir(base), 'specs', ...capability.split('/'), 'spec.md')
    out.set(path, fileFingerprint(path))
  }
  return out
}

function fileFingerprint(path: string): string {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    if (code === 'ENOENT') return 'absent'
    if (code !== 'EACCES' && code !== 'EPERM') throw error
    const stat = statSync(path)
    return `unreadable:${stat.mode}:${stat.size}:${stat.mtimeMs}`
  }
}

function sameFingerprint(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  return a.size === b.size && [...a].every(([path, hash]) => b.get(path) === hash)
}

interface OpCounts {
  added: number
  modified: number
  removed: number
  renamed: number
}

function countOps(caps: CapabilityDeltas[]): OpCounts {
  const c: OpCounts = { added: 0, modified: 0, removed: 0, renamed: 0 }
  for (const { ops } of caps)
    for (const op of ops) {
      if (op.operation === 'ADDED') c.added++
      else if (op.operation === 'MODIFIED') c.modified++
      else if (op.operation === 'REMOVED') c.removed++
      else c.renamed++
    }
  return c
}

/** Said in place of the `--force-incomplete` offer while the ledger gate would still refuse. */
const LEDGER_NOT_LIFTED =
  '--force-incomplete does not lift verification.md; the ledger has to exist and be resolved.'

/** The ledger's text, or `undefined` when there is none. */
function readLedger(changeDir: string): string | undefined {
  const path = join(changeDir, 'verification.md')
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}

/**
 * Whether the ledger gate would refuse an enforced ledger. One that cannot be
 * read counts: the gate fails on it too, and the gate asking here keeps its
 * own refusal.
 */
function ledgerGateRefuses(changeDir: string): boolean {
  try {
    return computeVerificationVerdict(true, readLedger(changeDir)).blockedReasons.length > 0
  } catch (error) {
    if (typeof (error as NodeJS.ErrnoException).code !== 'string') throw error
    return true
  }
}

/** What the required-artifacts gate prints: each file, the first command and what lifts it. */
function missingArtifactsRefusal(
  changeId: string,
  missing: readonly ArtifactId[],
  root: ResolvedRoot,
  ledgerRefuses: boolean,
): string {
  const lines = [
    `cospec archive: ${missing.length} required artifact(s) were never written — refusing to archive:`,
    ...missing.map((id) => `  - ${ARTIFACT_GENERATES[id]}`),
    `next: ${instructionsCommand(changeId, missing[0]!, root)}`,
    ...(missing.includes('specs')
      ? ['if this change should not touch specs, re-run with --skip-specs.']
      : []),
    ledgerRefuses ? LEDGER_NOT_LIFTED : 'or re-run with --force-incomplete to archive anyway.',
  ]
  return `${lines.join('\n')}\n`
}

/**
 * The `--json` payload a root-selection failure prints ahead of `status`, as
 * the binary's `printJsonFailure(undefined, …)` does.
 */
export const jsonFailurePayload = { archive: null } as const

/**
 * What the capability's other operations do to a name, which is what makes the
 * spot-check below safe to run op by op. A delta applies as a sequence, so one
 * op's effect is legitimately undone by another: a swap renames `A` to `B` and
 * then `C` to `A`, and openspec applies it. Judging each op alone against the
 * end state called that an invariant breach — the same stale-view mistake the
 * pre-flight fold arms made (`core/rules/archive.ts`).
 */
interface CapNetEffect {
  /** names some operation writes into the merged spec (ADDED, RENAMED target). */
  restored: Set<string>
  /** names some operation takes out of it (REMOVED, RENAMED source). */
  vacated: Set<string>
}

function netEffect(ops: readonly DeltaOp[]): CapNetEffect {
  const restored = new Set<string>()
  const vacated = new Set<string>()
  for (const op of ops) {
    if (op.operation === 'ADDED' && op.name !== undefined) restored.add(op.name)
    if (op.operation === 'REMOVED' && op.name !== undefined) vacated.add(op.name)
    if (op.operation === 'RENAMED') {
      if (op.toName !== undefined) restored.add(op.toName)
      if (op.fromName !== undefined) vacated.add(op.fromName)
    }
  }
  return { restored, vacated }
}

/** Verify a single delta op landed in the (post-merge) living spec. */
function spotCheckMiss(
  op: DeltaOp,
  requirementNames: Set<string>,
  net: CapNetEffect,
): string | undefined {
  // A name another op in the same delta takes away is absent on purpose; one
  // another op writes is present on purpose. Neither is a breach.
  const missing = (name: string): boolean => !requirementNames.has(name) && !net.vacated.has(name)
  const survives = (name: string): boolean => requirementNames.has(name) && !net.restored.has(name)
  if (op.operation === 'ADDED' && op.name !== undefined && missing(op.name))
    return `ADDED '${op.name}' missing from living spec`
  if (op.operation === 'MODIFIED' && op.name !== undefined && missing(op.name))
    return `MODIFIED '${op.name}' missing from living spec`
  if (op.operation === 'REMOVED' && op.name !== undefined && survives(op.name))
    return `REMOVED '${op.name}' still present in living spec`
  if (op.operation === 'RENAMED') {
    if (op.toName !== undefined && missing(op.toName))
      return `RENAMED to '${op.toName}' missing from living spec`
    if (op.fromName !== undefined && survives(op.fromName))
      return `RENAMED from '${op.fromName}' still present in living spec`
  }
  return undefined
}

/** The project's own inputs to this archive: the config's `context` and archive guidance. */
interface ArchiveInputs {
  context?: string
  operationGuidance?: string[]
}

/**
 * The archive inputs the project config (`config.yaml`, else `config.yml`) gives, read as the
 * pinned binary's `loadOperationInputs(readProjectConfig(root), 'archive')` does, and with the
 * warnings it prints on the way. Read from the config rather than through a wrapped `instructions archive` call: a
 * refusal that comes before the delegated archive spawns nothing, and the change is gone from
 * `openspec/changes/` once the delegated archive has run.
 */
function archiveInputs(base: string): ArchiveInputs {
  // Once per invocation: the layer read after it (`readValidateContext`) prints the same
  // could-not-parse line for a broken config.
  return readConfigOperationInputs(projectConfigPath(base), 'archive', printOwnStderrLineOnce)
}

/** The inputs' sections for the human transcript, after a blank line; nothing when none are set. */
function printArchiveInputs(inputs: ArchiveInputs): void {
  const text = renderOperationInputs(inputs)
  if (text !== '') process.stdout.write(`\n${text.trimEnd()}\n`)
}

export async function run(ctx: CommandContext): Promise<number> {
  const { flags } = ctx
  const root = await resolveRoot(ctx)
  const base = root.base
  const parsed = ctx.parsed!
  const userSkipSpecs = hasFlag(parsed, '--skip-specs')
  const forceIncomplete = hasFlag(parsed, '--force-incomplete')
  const noValidate = hasFlag(parsed, '--no-validate')
  // Required in the table: the parser has refused a missing one.
  const name = parsed.positionals[0]!

  // Every refusal below answers `--json` with exactly one document; text mode
  // keeps the prose each path writes to stderr.
  let type: string | undefined
  let inputs: ArchiveInputs = {}
  const refuse = (
    reason: ArchiveRefusalReason,
    diagnostic: ArchiveDiagnostic,
    extra?: Readonly<Record<string, unknown>>,
    moved = false,
  ): number => {
    if (flags.json)
      process.stdout.write(
        failureDocument({
          change: name,
          ...(type === undefined ? {} : { type }),
          reason,
          diagnostic,
          root,
          moved,
          ...(extra === undefined ? {} : { extra }),
        }),
      )
    else printArchiveInputs(inputs)
    return EXIT.failure
  }

  // stderr, so `--json`'s stdout stays the one document.
  if (noValidate) process.stderr.write(NO_VALIDATE_BANNER)

  // Step 0: the binary's root confinement, before anything is read.
  const outside = archiveManagedDirOutsideRoot({
    projectRoot: base,
    changesDir: changesDir(base),
    archiveDir: archiveDir(base),
    specsDir: join(openspecDir(base), 'specs'),
  })
  if (outside !== undefined) {
    const diag = diagnostics.pathOutsideRoot(outside)
    process.stderr.write(`cospec archive: ${diag.message}\n`)
    return refuse('archive-unreadable', diag)
  }

  // Step 1: resolve change + schema (legacy still archives; step 2 delegates).
  const nameProblem = changeNameProblem(name)
  if (nameProblem !== undefined) {
    process.stderr.write(`cospec archive: ${nameProblem}\n`)
    return refuse('invalid-name', diagnostics.invalidName(nameProblem))
  }
  const change = resolveChange(base, name)
  if (change === undefined) {
    process.stderr.write(`cospec archive: unknown change '${name}'\n`)
    const suggestion = closest(
      name,
      listChanges(base).map((c) => c.id),
    )
    if (suggestion !== undefined) process.stderr.write(`Did you mean '${suggestion}'?\n`)
    return refuse(
      'unknown-change',
      diagnostics.notFound(
        name,
        listChangeDirs(base).map((c) => c.id),
      ),
    )
  }
  type = change.schema

  // A namespace folder is refused before anything reads it as a change, as
  // the binary refuses it: archiving it would move the nested changes away
  // unapplied.
  const nested = findNestedChangesIn(changesDir(base), change.id)
  if (nested !== undefined) {
    const diag = diagnostics.namespaceFolder(
      change.id,
      describeNestedChange(nested),
      nested.nested[0]!,
      'archive',
    )
    process.stderr.write(`cospec archive: ${diag.message}\n${diag.fix!}\n`)
    return refuse('namespace-folder', diag)
  }

  // `change/unknown-metadata-key`: named before anything runs, as the binary
  // warns, and carried by the success document. Never a refusal.
  const unknownKeys = readUnknownChangeMetadataKeys(change.dir)
  const metadataWarning =
    unknownKeys.length === 0 ? undefined : unknownMetadataKeysMessage(unknownKeys)
  if (metadataWarning !== undefined && !flags.json)
    process.stderr.write(`Warning: ${metadataWarning}\n`)

  // The project's own inputs, read once the change is a change: printed with the summary, or with
  // the refusal, in text mode and carried by the success document under `--json`.
  inputs = archiveInputs(base)

  const resolution = resolveSchema(base, change.schema)

  // Step 6 (decided early — needed for validation scope + snapshot): skip specs
  // when the user asked, the schema declares no specs, or no delta files exist.
  const declaresSpecs = mayDeclareSpecs(change.schema)
  const preOps = changeDeltaOps(change.dir)
  const skipReason: SpecsSkipReason | undefined = userSkipSpecs
    ? 'flag'
    : !declaresSpecs
      ? 'schema'
      : preOps.length === 0
        ? 'no-deltas'
        : undefined
  const skipSpecs = skipReason !== undefined

  // Step 2: full validation (archive-precondition family unless skipping specs),
  // unless `--no-validate` asked to skip it — it is forwarded below, so the
  // binary skips its own as an `openspec` user asked.
  // An archive directory that cannot be read is read as empty, with a
  // warning: the slot check below answers for it as the binary does.
  const { ctx: vctx, warning } = readValidateContext(base)
  if (warning !== undefined) process.stderr.write(`Warning: ${warning.message}\n`)
  const report = noValidate
    ? undefined
    : await validateChange(root, change, vctx, { strict: false, fast: skipSpecs })
  if (report !== undefined && refusesBeforeMerge(report)) {
    if (!flags.json)
      process.stdout.write(
        renderHuman([report], { noColor: flags.noColor, title: 'cospec archive' }),
      )
    // Under --json the report keeps every key it carried; the refusal's join it.
    const reportDoc = flags.json
      ? (JSON.parse(renderJson([report])) as Record<string, unknown>)
      : undefined
    return refuse('validation', diagnostics.validationFailed(change.id, root), reportDoc)
  }

  // The ledger gate (step 3b) takes no force, so no earlier gate may offer
  // `--force-incomplete` as the way through while it would still refuse.
  const ledgerEnforced =
    resolution.kind === 'cospec' &&
    isCospecType(change.schema) &&
    enforcedApplyRequires(change.schema as CospecType, change.schemaVersion ?? 1).includes(
      'verification',
    )
  const ledgerRefuses = (): boolean => ledgerEnforced && ledgerGateRefuses(change.dir)

  // Step 2b: the artifacts the type requires and nobody wrote, the set `apply`
  // computes. It holds only a change cospec stamped, on a cospec type. It comes
  // after revalidation, as in `apply`, and before the tasks gate, which counts
  // an absent `tasks.md` as zero tasks. A missing ledger alone is left to step
  // 3b, which no flag lifts.
  if (resolution.kind === 'cospec' && change.schemaVersion !== undefined && !forceIncomplete) {
    const missing = missingRequiredArtifacts(change, userSkipSpecs)
    if (missing.some((id) => id !== 'verification')) {
      const blocked = ledgerRefuses()
      process.stderr.write(missingArtifactsRefusal(change.id, missing, root, blocked))
      return refuse(
        'missing-artifacts',
        diagnostics.artifactsMissing(change.id, missing, root, blocked),
      )
    }
  }

  // Step 3: tasks gate (stricter than openspec — -y alone does not waive),
  // over every file the schema's `apply.tracks` resolves, as the binary counts.
  const incomplete = incompleteTrackedTasks(base, change)
  if (incomplete.length > 0 && !forceIncomplete) {
    process.stderr.write(
      `cospec archive: ${incomplete.length} incomplete task(s) — refusing to archive:\n`,
    )
    for (const t of incomplete)
      process.stderr.write(`  - [ ] ${t.text}${t.file === 'tasks.md' ? '' : ` (${t.file})`}\n`)
    const blocked = ledgerRefuses()
    process.stderr.write(
      `${blocked ? LEDGER_NOT_LIFTED : 're-run with --force-incomplete to archive anyway.'}\n`,
    )
    return refuse(
      'tasks-incomplete',
      diagnostics.tasksIncomplete(change.id, incomplete.length, blocked),
    )
  }

  // Step 3b: verification-incomplete gate (DESIGN §3.5 step 1). Runs whenever
  // verification is enforced for this change's type/schemaVersion — independent
  // of specs, so it fires for a specs-less fix too. There is no --force: a bare
  // `[ ]` row must be resolved as `[x] … -> <evidence>` or deferred as
  // `[~] … -> defer: <reason>` before archive proceeds.
  if (ledgerEnforced) {
    const verificationText = readLedger(change.dir)
    // Shares its pass/fail computation with `status --json`'s read-only verdict
    // (DESIGN §3.6) — the row-level listing below is archive's own presentation.
    const verdict = computeVerificationVerdict(true, verificationText)
    if (verdict.blockedReasons.length > 0) {
      process.stderr.write(
        `cospec archive: verification.md is not fully resolved — refusing to archive:\n`,
      )
      if (verificationText === undefined) {
        process.stderr.write('  verification.md does not exist yet\n')
      } else {
        const unresolved = parseVerification(verificationText).rows.filter(
          (r) => r.state === 'planned',
        )
        for (const row of unresolved) process.stderr.write(`  ${row.raw}\n`)
      }
      process.stderr.write(
        'resolve each row as `[x] … -> <evidence>`, or defer it as `[~] … -> defer: <reason>`.\n',
      )
      return refuse(
        'archive/verification-incomplete',
        diagnostics.verificationIncomplete(change.id),
      )
    }
  }

  // Step 4: self-blocker sanity (warning only — aborted/superseded work archives too).
  const ownBlockersPath = join(change.dir, 'blocking-changes.md')
  if (existsSync(ownBlockersPath)) {
    const ownGate = computeGate(
      parseBlockers(readFileSync(ownBlockersPath, 'utf8')),
      warning === undefined ? archiveMap(base) : new Map(),
      new Set(listChanges(base).map((c) => c.id)),
    )
    if (ownGate.hard.length > 0)
      process.stderr.write(
        `warning: archiving '${change.id}' with ${ownGate.hard.length} unchecked hard blocker(s) — it was never unblocked.\n`,
      )
  }

  // Step 5: collision pre-check for today's slot (openspec archives as
  // YYYY-MM-DD-<name>, stamped in the LOCAL zone — see formatLocalDate).
  const slot = DATE_PREFIXED_RE.test(change.id) ? change.id : `${formatLocalDate()}-${change.id}`
  // `lstat`, as the binary's `assertArchiveDestinationAvailable`: any errno
  // but ENOENT is its `archive_error`, in the runtime's own words.
  const taken = slotTaken(join(archiveDir(base), slot))
  if (typeof taken === 'string') {
    process.stderr.write(`cospec archive: ${taken}\n`)
    return refuse('archive-unreadable', diagnostics.error(taken))
  }
  if (taken) {
    process.stderr.write(
      `cospec archive: archive slot '${slot}' already exists — rename or remove it first.\n`,
    )
    return refuse('slot-exists', diagnostics.targetExists(slot))
  }

  // Step 7: snapshot — the archive's entries, and the bytes of each living spec
  // the merge can write, which say whether it changed anything when the binary
  // does not.
  const preArchiveDirs = new Set(basenames(archiveDir(base)))
  const preSpecs = skipSpecs ? undefined : specFingerprint(base, preOps)

  // Step 7b: scenario-preservation gate (DESIGN §3.5 step 2) — before delegating
  // to `openspec archive`, specs-bearing changes only. Below openspec 1.8.0 the
  // binary has no notion of scenario thinning and merges a MODIFIED delta that
  // drops scenarios at exit 0 (the atlas regression); 1.8.0+ refuses the merge
  // itself. cospec refuses first either way, with its own message.
  //
  // `livingCaps` doubles as step 10's record of which capabilities had a living
  // spec BEFORE the merge, so a spec that disappears can be told apart from one
  // that never existed.
  let livingCaps = new Set<string>()
  if (!skipSpecs && preOps.length > 0) {
    const gate = scenarioGate(base, preOps)
    livingCaps = gate.livingCaps
    if (gate.drops.length > 0) {
      process.stderr.write(scenarioRefusal('archive', gate.drops))
      return refuse('archive/scenario-preservation', diagnostics.scenarioDropped(gate.drops))
    }
  }

  // Step 8: execute.
  const archiveArgs = [change.id, '-y']
  if (skipSpecs) archiveArgs.push('--skip-specs')
  if (noValidate) archiveArgs.push('--no-validate')
  const res = await spawnOpenspec(threadedArgv(['archive'], root.storeArgs, archiveArgs), root.cwd)

  // Step 9: verify (date-agnostic — survives midnight rollover).
  const newDirs = basenames(archiveDir(base)).filter((d) => !preArchiveDirs.has(d))
  const targets = newDirs.filter((d) => isArchiveTargetFor(change.id, d))
  const target = targets.length === 1 ? targets[0] : undefined
  const moved = !existsSync(change.dir)
  const targetHasYaml =
    target !== undefined && existsSync(join(archiveDir(base), target, '.openspec.yaml'))
  const abortedOutput = ABORTED_RE.test(res.stdout) || CANCELLED_RE.test(res.stdout)
  const success = res.exitCode === 0 && !abortedOutput && moved && targetHasYaml

  // The binary moved the change but could not finalize a capability
  // retirement's backup: archived, with cleanup left to the user. Its own
  // words say so; the move is what the disk shows.
  if (
    !success &&
    target !== undefined &&
    isRetirementCleanupFailure(`${res.stdout}\n${res.stderr}`, { moved, targetHasYaml })
  ) {
    const reason = relayedReason(`${res.stdout}\n${res.stderr}`)
    const fanned = fanOutBlockers(base)
    if (!flags.json) {
      process.stderr.write(
        `cospec archive: '${change.id}' was archived to openspec/changes/archive/${target}/, ` +
          'but capability-retirement cleanup did not complete:\n',
      )
      process.stderr.write(`    ${respellRemedies(reason)}\n`)
      process.stderr.write(
        'Inspect the archived change and every recovery path above; preserve any needed content before cleanup.\n',
      )
      printBlockerFanOut(fanned)
    }
    return refuse(
      'retirement-cleanup-failed',
      diagnostics.retirementCleanupFailed(reason),
      { target, blockers: fanned, openspecExit: res.exitCode },
      true,
    )
  }

  if (!success) {
    const aborted = reportArchiveFailure(change, res, {
      moved,
      newDirs,
      target,
      targetHasYaml,
      abortedOutput,
    })
    return refuse(
      aborted ? 'aborted' : 'half-state',
      refusalDiagnostic(`${res.stdout}\n${res.stderr}`),
      { openspecExit: res.exitCode },
      moved,
    )
  }

  // Step 10: post-merge spot-check (skipped when no specs merged).
  //
  // A capability whose living spec is GONE was retired by the merge: since
  // 1.8.0 openspec deletes the file when a REMOVED takes the last requirement,
  // but only when the change declares `retire_capabilities: true`. Undeclared,
  // a spec that vanished is a real invariant breach, so the two cases are told
  // apart rather than both reading as an empty requirement set.
  const retired: string[] = []
  if (!skipSpecs && preOps.length > 0) {
    const misses: string[] = []
    for (const { capability, ops } of preOps) {
      const livingPath = join(openspecDir(base), 'specs', capability, 'spec.md')
      if (!existsSync(livingPath) && livingCaps.has(capability)) {
        if (change.retireCapabilities === true) {
          retired.push(capability)
          continue
        }
        misses.push(
          `${capability}: living spec was deleted by the merge, but the change does not declare \`retire_capabilities: true\``,
        )
        continue
      }
      const names = existsSync(livingPath)
        ? parseLivingSpec(readFileSync(livingPath, 'utf8')).requirementNames
        : new Set<string>()
      const net = netEffect(ops)
      for (const op of ops) {
        const miss = spotCheckMiss(op, names, net)
        if (miss !== undefined) misses.push(`${capability}: ${miss}`)
      }
    }
    if (misses.length > 0) {
      const breach = `change was archived but spec merge verification failed for: ${misses.join('; ')} — this is a cospec/openspec invariant breach; please file a bug.`
      process.stderr.write(`cospec archive: ${breach}\n`)
      return refuse('spec-verification-failed', diagnostics.error(breach), undefined, true)
    }
  }

  // Step 11: blocker fan-out across the remaining active changes.
  const { checkedOff, nowUnblocked } = fanOutBlockers(base)

  // Step 12: flywheel summary. What the binary applied comes from its own
  // `Totals:` and in-sync lines; a binary in range that prints neither leaves
  // `totals` out and `specsUpdated` to what the disk shows.
  const counts = countOps(preOps)
  const summary = readArchiveSummary(
    res.stdout,
    preOps.map((c) => c.capability),
  )
  const specsUpdated = skipSpecs
    ? false
    : (summary.specsUpdated ??
      !sameFingerprint(preSpecs ?? new Map(), specFingerprint(base, preOps)))
  const specsLine =
    skipReason !== undefined
      ? SKIP_LINES[skipReason](change.schema)
      : summary.specsUpdated === false
        ? 'already in sync'
        : `+${counts.added} ~${counts.modified} -${counts.removed} →${counts.renamed} applied and verified`

  // Relayed, so each allowlisted upstream remedy in them is spelled cospec.
  const warnings = collectArchiveWarnings(res.stdout).map(respellRemedies)
  const archiveWarnings = summary.warnings.map(respellRemedies)

  if (flags.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          change: change.id,
          type: change.schema,
          archived: true,
          target,
          specs: skipSpecs ? 'skipped' : counts,
          ...(skipReason === undefined ? {} : { specsSkipReason: skipReason }),
          retired,
          // Text mode printed the metadata warning before delegating.
          warnings: metadataWarning === undefined ? warnings : [metadataWarning, ...warnings],
          blockers: { checkedOff, nowUnblocked },
          ...inputs,
          archive: {
            change: change.id,
            archivedAs: target,
            path: realpathSync(join(archiveDir(base), target!)),
            specsUpdated,
            ...(skipSpecs || summary.totals === undefined ? {} : { totals: summary.totals }),
            ...(archiveWarnings.length > 0 ? { warnings: archiveWarnings } : {}),
          },
          root: rootOutput(root),
        },
        null,
        2,
      )}\n`,
    )
    return EXIT.success
  }

  const lines = [
    `Archived: ${change.id} (${change.schema}) → openspec/changes/archive/${target}/`,
    `Specs:    ${specsLine}`,
  ]
  if (retired.length > 0) lines.push(`Retired:  ${retired.join(', ')} (spec files deleted)`)
  for (const w of warnings) lines.push(`Warning:  ${w}`)
  lines.push(...blockerFanOutLines({ checkedOff, nowUnblocked }))
  process.stdout.write(`${lines.join('\n')}\n`)
  printArchiveInputs(inputs)
  return EXIT.success
}

/** The binary's closing sentence of a `RetirementCleanupError` (`dist/core/archive.js`, 1.15.0). */
const RETIREMENT_CLEANUP_RE = /The change was archived, but retirement cleanup did not complete\./

/**
 * Whether a failed delegated archive is the binary's retirement-cleanup
 * failure: it said the change was archived but cleanup did not complete, and
 * the disk agrees the change moved with its metadata. Its words alone never
 * count — a move the disk does not show is still a half-state.
 */
export function isRetirementCleanupFailure(
  output: string,
  disk: { moved: boolean; targetHasYaml: boolean },
): boolean {
  return disk.moved && disk.targetHasYaml && RETIREMENT_CLEANUP_RE.test(output)
}

interface BlockerFanOut {
  checkedOff: string[]
  nowUnblocked: string[]
}

/** Check archived blockers off across every remaining active change (step 11). */
function fanOutBlockers(base: string): BlockerFanOut {
  const archivedAfter = archiveMap(base)
  const remaining = listChanges(base)
  const activeAfter = new Set(remaining.map((c) => c.id))
  const checkedOff: string[] = []
  const nowUnblocked: string[] = []
  for (const other of remaining) {
    const p = join(other.dir, 'blocking-changes.md')
    if (!existsSync(p)) continue
    const sync = syncBlockers(readFileSync(p, 'utf8'), archivedAfter, activeAfter, { fix: true })
    if (sync.changed) atomicWrite(p, sync.output)
    if (sync.synced.length > 0) {
      checkedOff.push(other.id)
      if (sync.fullyUnblocked) nowUnblocked.push(other.id)
    }
  }
  return { checkedOff, nowUnblocked }
}

function blockerFanOutLines({ checkedOff, nowUnblocked }: BlockerFanOut): string[] {
  const lines: string[] = []
  if (checkedOff.length > 0)
    lines.push(
      `Blockers: checked off in ${checkedOff.length} change(s): ${checkedOff.map((s) => `\`${s}\``).join(', ')}`,
    )
  for (const slug of nowUnblocked) lines.push(`Now unblocked: ${slug} → next: cospec apply ${slug}`)
  return lines
}

function printBlockerFanOut(fanned: BlockerFanOut): void {
  const lines = blockerFanOutLines(fanned)
  if (lines.length > 0) process.stdout.write(`${lines.join('\n')}\n`)
}

/** An unchecked tracked task and the change-relative file it sits in. */
interface IncompleteTask {
  text: string
  file: string
}

/**
 * Every unchecked task across the files `trackedTaskFiles` resolves, in file
 * order. A tracked file that vanished is no tasks, as the binary's
 * `countTaskFile` reads it.
 */
function incompleteTrackedTasks(base: string, change: Change): IncompleteTask[] {
  const canonicalDir = realpathSync(change.dir)
  const out: IncompleteTask[] = []
  for (const path of trackedTaskFiles(base, change)) {
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') continue
      throw error
    }
    const rel = path.startsWith(change.dir)
      ? relative(change.dir, path)
      : relative(canonicalDir, path)
    const file = rel.split(sep).join('/')
    for (const t of parseTasks(text).items) if (!t.checked) out.push({ text: t.text, file })
  }
  return out
}

interface VerifyState {
  moved: boolean
  newDirs: string[]
  target: string | undefined
  targetHasYaml: boolean
  abortedOutput: boolean
}

/**
 * Step 9 failure branch: clean abort vs. loud half-state, on stderr. True for
 * a clean abort (nothing moved), false for a half-state.
 */
/**
 * The `--json` diagnostic of a failed wrapped archive: the binary's own
 * `archive_spec_update_failed` (with its fix) when it refused the spec merge,
 * its generic `archive_error` otherwise.
 */
function refusalDiagnostic(output: string): ArchiveDiagnostic {
  const reason = relayedReason(output)
  return isSpecUpdateRefusal(output)
    ? diagnostics.specUpdateFailed(reason)
    : diagnostics.error(reason)
}

function reportArchiveFailure(
  change: Change,
  res: { stdout: string; stderr: string; exitCode: number },
  state: VerifyState,
): boolean {
  const captured = respellRemedies(`${res.stdout}${res.stderr}`)
    .split('\n')
    .map((l) => `    ${l}`)
    .join('\n')

  const aborted = !state.moved && state.newDirs.length === 0
  if (aborted) {
    process.stderr.write(
      'The wrapped OpenSpec archive did not archive the change (it exited 0 but aborted).\n',
    )
    process.stderr.write(`${captured}\n`)
    process.stderr.write(
      'Fix the errors above, or re-run with --skip-specs if this change should not touch specs.\n',
    )
  } else {
    process.stderr.write(`cospec archive: HALF-STATE detected archiving '${change.id}':\n`)
    process.stderr.write(`  openspec exit code:      ${res.exitCode}\n`)
    process.stderr.write(`  stdout aborted/cancelled: ${state.abortedOutput}\n`)
    process.stderr.write(`  change dir moved:        ${state.moved}\n`)
    process.stderr.write(
      `  archive target present:  ${state.target !== undefined} (with .openspec.yaml: ${state.targetHasYaml})\n`,
    )
    process.stderr.write(`  new archive dirs:        ${state.newDirs.join(', ') || '(none)'}\n`)
    process.stderr.write(`${captured}\n`)
    process.stderr.write('Manual inspection required — the archive is in an inconsistent state.\n')
  }
  return aborted
}
