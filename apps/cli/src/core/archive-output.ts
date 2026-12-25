// What `cospec archive` and `cospec sync-specs` answer (design D5, D6): the
// failure document every refusal prints under `--json`, each diagnostic in the
// binary's own code and message (`dist/core/archive.js`, 1.13.1) wherever the
// binary refuses the same input, and the reader of the binary's fixed
// human-mode lines a successful wrapped archive printed.

import { describeScenarioBalance, type ScenarioDrop } from './deltas.ts'
import { respellRemedies } from './remedies.ts'
import type { ResolvedRoot } from './root.ts'
import { ARTIFACT_GENERATES, type ArtifactId } from './rules/type-facts.ts'
import { rootOutput } from './upstream-keys.ts'

/** One `status[]` entry, as the binary's `ArchiveBlockedError` carries it. */
export interface ArchiveDiagnostic {
  severity: 'error'
  code: string
  message: string
  fix?: string
}

/**
 * Why cospec refused, in its own vocabulary (the document's `reason`). The
 * first two predate the binary's keys; every other value names one refusal.
 */
export const ARCHIVE_REFUSAL_REASONS = [
  'aborted',
  'half-state',
  'spec-verification-failed',
  'unknown-change',
  'invalid-name',
  'namespace-folder',
  'validation',
  'missing-artifacts',
  'tasks-incomplete',
  'archive/verification-incomplete',
  'slot-exists',
  'archive/scenario-preservation',
  'archive-unreadable',
  'scratch-run',
  'specs-changed',
  'symlink-escape',
  'retirement-cleanup-failed',
] as const

export type ArchiveRefusalReason = (typeof ARCHIVE_REFUSAL_REASONS)[number]

function diagnostic(code: string, message: string, fix?: string): ArchiveDiagnostic {
  return { severity: 'error', code, message, ...(fix === undefined ? {} : { fix }) }
}

/** upstream's `withStoreFlag`: ` --store <id>` for a store-selected root. */
function storeFlag(root: ResolvedRoot | undefined): string {
  return root?.store === undefined ? '' : ` --store ${root.store}`
}

/** The command that starts on a missing artifact, in the store that holds the change. */
export function instructionsCommand(
  name: string,
  id: ArtifactId,
  root: ResolvedRoot | undefined,
): string {
  return `cospec instructions ${id} --change ${name}${storeFlag(root)}`
}

/**
 * upstream's `folderStyleNameProblem(name, 'Change name')`: the names archive
 * refuses before it looks for the change.
 */
export function changeNameProblem(name: string): string | undefined {
  if (name.length === 0) return 'Change name must not be empty'
  if (name === '.' || name === '..') return `Change name must not be '${name}'`
  if (/[\\/]/u.test(name)) return 'Change name must not contain path separators'
  return undefined
}

export const diagnostics = {
  invalidName: (problem: string): ArchiveDiagnostic =>
    diagnostic('archive_change_name_invalid', problem),
  notFound: (name: string, available: readonly string[]): ArchiveDiagnostic =>
    diagnostic(
      'archive_change_not_found',
      available.length > 0
        ? `Change '${name}' not found. Available changes: ${available.join(', ')}`
        : `Change '${name}' not found. No active changes exist in this root.`,
    ),
  /** `verb` is `archive` or `sync`; the binary's is `archive`. */
  namespaceFolder: (
    name: string,
    explanation: string,
    firstNested: string,
    verb: 'archive' | 'sync',
  ): ArchiveDiagnostic =>
    diagnostic(
      'archive_change_is_namespace_folder',
      `Cannot ${verb} '${name}': ${explanation}`,
      `Rename openspec/changes/${firstNested}/ to a flat change directory, then ${verb} it.`,
    ),
  validationFailed: (name: string, root: ResolvedRoot | undefined): ArchiveDiagnostic =>
    diagnostic(
      'archive_validation_failed',
      `Validation failed for change '${name}'.`,
      `Run openspec validate ${name}${storeFlag(root)} for details, fix the errors, or rerun with --no-validate.`,
    ),
  /** `sync-specs` has no `--no-validate`, so the binary's fix would name a flag it refuses. */
  syncValidationFailed: (name: string, root: ResolvedRoot | undefined): ArchiveDiagnostic =>
    diagnostic(
      'archive_validation_failed',
      `Validation failed for change '${name}'.`,
      `Run cospec validate ${name}${storeFlag(root)} for details, then fix the errors.`,
    ),
  /** cospec-only: the binary archives such a change. `missing` is never empty. */
  artifactsMissing: (
    name: string,
    missing: readonly ArtifactId[],
    root: ResolvedRoot | undefined,
    ledgerRefuses: boolean,
  ): ArchiveDiagnostic => {
    const files = missing.map((id) => ARTIFACT_GENERATES[id]).join(', ')
    const next = instructionsCommand(name, missing[0]!, root)
    return diagnostic(
      'archive_artifacts_missing',
      `${missing.length} required artifact(s) were never written for change '${name}': ${files}.`,
      ledgerRefuses
        ? `Write them, starting with ${next}. --force-incomplete does not lift verification.md.`
        : `Write them, starting with ${next}, or rerun with --force-incomplete.`,
    )
  },
  /**
   * cospec's own fix: `--yes` does not lift cospec's stricter gate, and
   * `--force-incomplete` is not offered while the ledger gate would still refuse.
   */
  tasksIncomplete: (name: string, count: number, ledgerRefuses: boolean): ArchiveDiagnostic =>
    diagnostic(
      'archive_tasks_incomplete',
      `${count} incomplete task(s) found for change '${name}'.`,
      ledgerRefuses
        ? 'Complete the tasks. --force-incomplete does not lift verification.md.'
        : 'Complete the tasks or rerun with --force-incomplete.',
    ),
  /** cospec-only: the binary archives such a change. */
  verificationIncomplete: (name: string): ArchiveDiagnostic =>
    diagnostic(
      'archive_verification_incomplete',
      `verification.md is not fully resolved for change '${name}'.`,
      'Resolve each row as `[x] … -> <evidence>`, or defer it as `[~] … -> defer: <reason>`.',
    ),
  targetExists: (slot: string): ArchiveDiagnostic =>
    diagnostic('archive_target_exists', `Archive '${slot}' already exists.`),
  /**
   * The binary's merge refusal for the first drop it would abort on: its merge
   * visits capabilities in path order and a delta's MODIFIED blocks in order.
   * A count-arm-only drop (every living name kept, a header left bodyless) is
   * one the binary's merge performs, so it has no sentence of its own to relay:
   * cospec words the refusal, under the same code and fix.
   */
  scenarioDropped: (drops: readonly ScenarioDrop[]): ArchiveDiagnostic => {
    const first = drops.toSorted((a, b) => (a.capability < b.capability ? -1 : 1))[0]!
    const fix = 'Fix the change delta specs and rerun. No files were changed.'
    if (first.missingNames.length === 0)
      return diagnostic(
        'archive_spec_update_failed',
        `${first.capability} MODIFIED failed for header "### Requirement: ${first.name}" - the modified block has ${first.deltaCount} scenario(s) with a body; the current spec has ${first.livingCount}. A scenario header with no body counts as dropped. ${describeScenarioBalance(first)} Give each scenario a body before archiving to avoid dropping scenarios.`,
        fix,
      )
    const names = first.missingNames.map((n) => `"${n}"`).join(', ')
    return diagnostic(
      'archive_spec_update_failed',
      `${first.capability} MODIFIED failed for header "### Requirement: ${first.name}" - current spec contains scenario(s) not present in the modified block: ${names}. ${describeScenarioBalance(first)} Refresh the change spec before archiving to avoid dropping scenarios.`,
      fix,
    )
  },
  /**
   * The binary's `archive_spec_update_failed` for a merge it refuses before it
   * writes anything (`buildUpdatedSpec` throws, `--json` carries the sentence).
   * Its human output is that sentence and the closing `Aborted.` line, which is
   * all a wrapped, human-mode archive can relay.
   */
  specUpdateFailed: (message: string): ArchiveDiagnostic =>
    diagnostic(
      'archive_spec_update_failed',
      message,
      'Fix the change delta specs and rerun. No files were changed.',
    ),
  pathOutsideRoot: (dir: string): ArchiveDiagnostic =>
    diagnostic(
      'archive_path_outside_root',
      `Refusing to archive through a path outside the OpenSpec root: ${dir}`,
    ),
  /**
   * The binary's `RetirementCleanupError` diagnostic: the change moved, but a
   * retirement backup was not finalized. `message` is the binary's own.
   */
  retirementCleanupFailed: (message: string): ArchiveDiagnostic =>
    diagnostic(
      'archive_retirement_cleanup_failed',
      message,
      'Inspect the archived change and all recovery paths in this diagnostic; preserve any needed content before cleanup.',
    ),
  /** The binary's code for a failure it does not classify. */
  error: (message: string): ArchiveDiagnostic => diagnostic('archive_error', message),
}

/** `diag` with each allowlisted upstream remedy in it spelled through cospec. */
export function respellDiagnostic(diag: ArchiveDiagnostic): ArchiveDiagnostic {
  return {
    ...diag,
    message: respellRemedies(diag.message),
    ...(diag.fix === undefined ? {} : { fix: respellRemedies(diag.fix) }),
  }
}

export interface FailureDocument {
  /** The change as named on the command line. */
  change: string
  /** The change's schema, once the change resolved. */
  type?: string
  reason: ArchiveRefusalReason
  diagnostic: ArchiveDiagnostic
  /** The resolved root; absent only when none resolved, as in the binary. */
  root?: ResolvedRoot
  /** `archive` (the default) reports `archived: false`; `sync-specs` reports `synced: false`. */
  outcome?: 'archived' | 'synced'
  /** Keys a refusal carries beyond these (the revalidation report's). */
  extra?: Readonly<Record<string, unknown>>
  /** `archived: true` for a refusal after the change already moved. */
  moved?: boolean
}

/**
 * The one `--json` document of a refusal: cospec's `change`/`type`/`archived`
 * (or `synced`)/`reason`, then the binary's `archive: null`, `root` and
 * `status`, the diagnostic respelled.
 */
export function failureDocument(doc: FailureDocument): string {
  const outcome = doc.outcome ?? 'archived'
  const body: Record<string, unknown> = {
    ...doc.extra,
    change: doc.change,
    ...(doc.type === undefined ? {} : { type: doc.type }),
    [outcome]: doc.moved === true,
    reason: doc.reason,
    ...(outcome === 'archived' ? { archive: null } : {}),
    ...(doc.root === undefined ? {} : { root: rootOutput(doc.root) }),
    status: [respellDiagnostic(doc.diagnostic)],
  }
  return `${JSON.stringify(body, null, 2)}\n`
}

/** The binary's own closing line of an aborted merge (`dist/core/archive.js`). */
const ABORTED_LINE = 'Aborted. No files were changed.'

/** The line before which the binary lists a rebuilt spec's own validation errors. */
const REBUILT_INVALID_RE = /Validation errors in rebuilt spec for /

/**
 * Whether a failed wrapped archive's output is the binary's spec-update
 * refusal: its closing `Aborted.` line, with no rebuilt-spec validation report
 * above it (that one is a different code, `archive_spec_validation_failed`,
 * which `--no-validate` skips and cospec's own validation precedes).
 */
export function isSpecUpdateRefusal(output: string): boolean {
  return (
    output.split('\n').some((l) => l.trim() === ABORTED_LINE) && !REBUILT_INVALID_RE.test(output)
  )
}

/** `failWithError`'s line for an error it was thrown (`✖ Error: <message>`). */
const ERROR_LINE_RE = /^(?:✖ )?Error: (.+)$/

/**
 * The reason a failed wrapped archive gave: its last non-blank line, skipping
 * its fixed `Aborted. No files were changed.` closer; when that line is the
 * CLI's `Error: <message>`, the message, as the binary's `--json` document
 * carries it.
 */
export function relayedReason(output: string): string {
  const lines = output
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && l !== ABORTED_LINE)
  const last = lines.at(-1)
  if (last === undefined) return 'the wrapped OpenSpec archive gave no reason'
  return ERROR_LINE_RE.exec(last)?.[1] ?? last
}

/** The binary's per-operation totals (`writeTotals`). */
export interface ArchiveTotals {
  added: number
  modified: number
  removed: number
  renamed: number
}

/** What the binary's human-mode archive output says it applied. */
export interface ArchiveSummary {
  /** Its `Totals:` line; absent when it printed none (no spec sync ran). */
  totals?: ArchiveTotals
  /**
   * `true` after `Specs updated successfully.`, `false` after
   * `Specs already in sync; no files changed.`, absent when it printed neither.
   */
  specsUpdated?: boolean
  /** The spec-merge warnings its `--json` document would carry (`archive.warnings`). */
  warnings: string[]
}

// Fixed lines only the binary writes (`dist/core/archive.js`,
// `dist/core/specs-apply.js`, 1.13.1), matched whole.
const TOTALS_RE = /^Totals: \+ (\d+), ~ (\d+), - (\d+), → (\d+)$/
const UPDATED_LINE = 'Specs updated successfully.'
const IN_SYNC_LINE = 'Specs already in sync; no files changed.'
const SPEC_WARNING_RE = /^⚠️ {2}Warning: (.+)$/
const RETIRING_RE = /^Retiring (.+): all requirements removed\.$/
const RECOVERY_RE = /^ {3}(\S.*)$/

/**
 * Read the binary's own summary of a successful human-mode archive.
 * `capabilities` are the change's delta capabilities, which name the one each
 * `Retiring <path>` line retired; its JSON note is rebuilt from that line and
 * the recovery line under it.
 */
export function readArchiveSummary(
  stdout: string,
  capabilities: readonly string[] = [],
): ArchiveSummary {
  const summary: ArchiveSummary = { warnings: [] }
  const lines = stdout.split('\n').map((l) => l.replace(/\r$/, ''))
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const totals = TOTALS_RE.exec(line)
    if (totals !== null) {
      summary.totals = {
        added: Number(totals[1]),
        modified: Number(totals[2]),
        removed: Number(totals[3]),
        renamed: Number(totals[4]),
      }
      continue
    }
    if (line === UPDATED_LINE) summary.specsUpdated = true
    else if (line === IN_SYNC_LINE) summary.specsUpdated = false
    const warning = SPEC_WARNING_RE.exec(line)
    if (warning !== null) {
      summary.warnings.push(warning[1]!)
      continue
    }
    const retiring = RETIRING_RE.exec(line)
    const recovery = RECOVERY_RE.exec(lines[i + 1] ?? '')
    if (retiring === null || recovery === null) continue
    const path = retiring[1]!
    const id = capabilities.find(
      (c) =>
        path === `openspec/specs/${c}/spec.md` || path.endsWith(`/openspec/specs/${c}/spec.md`),
    )
    if (id === undefined) continue
    summary.warnings.push(
      `${id} - capability retired; deleted the main spec (all requirements removed, declared by retire_capabilities) at ${path}. Its section(s) went with it: Purpose. ${recovery[1]!}`,
    )
    i++
  }
  return summary
}
