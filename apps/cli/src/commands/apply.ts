// `cospec apply <change>` — the deterministic implementation gate (DESIGN §5.1).
// Validates (fast), checks required artifacts are present, self-heals stale
// blocker checkboxes against the archive, then enforces the hard/soft blocker
// gate with exit codes an agent cannot rationalize past (2 = blocked, 3 =
// soft-blocked). On a clear gate it merges `openspec instructions apply --json`
// into a single machine-readable payload — routing every remedy the wrapped
// binary writes into that payload back through `cospec` first (relay guard).
//
// Also the home of the shared gate primitives (`computeGate`) and change-name
// suggestion (`closest`) used by status/list/archive/new — those command tracks
// are single-owner, so cross-importing here keeps one implementation.

import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { CommandContext } from '../cli.ts'
import { parseBlockers, type ParsedBlockers, syncBlockers } from '../core/blockers.ts'
import { withCospecMetadataWarning } from '../core/change-metadata.ts'
import {
  type Change,
  listChanges,
  openspecDir,
  projectVerificationLayers,
  readArchiveIndex,
  resolveChange,
  resolveSchema,
} from '../core/change.ts'
import { colorEnabled } from '../core/color.ts'
import { hasFlag } from '../core/command-table.ts'
import { answeringErrno } from '../core/errno.ts'
import { EXIT } from '../core/exit.ts'
import { relayTextFailure } from '../core/forward-relay.ts'
import { respellInstructionsDocument } from '../core/instructions-render.ts'
import {
  type ApplyInstructionsJson,
  openspecApplyInstructions,
  OpenspecCallError,
  OpenspecTextFailure,
  type Root,
  type StatusDiagnostic,
} from '../core/openspec.ts'
import { renderOperationInputs, renderReferencesSection } from '../core/operation-inputs.ts'
import { respellRemedies } from '../core/remedies.ts'
import { type ItemReport, renderHuman, toJson } from '../core/report.ts'
import { surfaceUnmetConsequences } from '../core/rules/meta.ts'
import {
  ARTIFACT_FILES,
  type ArtifactId,
  type CospecType,
  enforcedApplyRequires,
} from '../core/rules/type-facts.ts'
import { resolveRootOrDocument } from '../core/upstream-keys.ts'
import { readVerificationVerdict } from '../core/verification-verdict.ts'
import type { VerificationVerdict } from '../core/verification.ts'
import type { ArchiveWarning } from './status.ts'
import { readValidateContext, validateChange } from './validate.ts'

// --- shared primitives (exported for status/list/archive/new) --------------

/** Atomic write via a sibling temp file + rename. */
export function atomicWrite(path: string, content: string): void {
  const tmp = `${path}.cospec-tmp`
  writeFileSync(tmp, content)
  renameSync(tmp, path)
}

function levenshtein(a: string, b: string): number {
  const cols = b.length + 1
  const prev = Array.from({ length: cols }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!
    prev[0] = i
    for (let j = 1; j < cols; j++) {
      const tmp = prev[j]!
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + cost)
      diag = tmp
    }
  }
  return prev[cols - 1]!
}

/** The nearest candidate within an edit distance of 3, or undefined. */
export function closest(input: string, candidates: string[]): string | undefined {
  let best: string | undefined
  let bestDist = Infinity
  for (const c of candidates) {
    const d = levenshtein(input, c)
    if (d < bestDist) {
      bestDist = d
      best = c
    }
  }
  return best !== undefined && bestDist <= 3 ? best : undefined
}

/** slug → archived date map (latest date per slug). */
export function archiveMap(base: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const [slug, entry] of readArchiveIndex(base).bySlug) map.set(slug, entry.date)
  return map
}

export interface GateEntry {
  slug: string
  description?: string
  /** whether the blocker slug is itself an active change. */
  active: boolean
}

export interface Gate {
  state: 'clear' | 'soft-blocked' | 'blocked'
  /** unchecked Blocked-by entries whose target is not archived. */
  hard: GateEntry[]
  /** unchecked Soft-blocked-by entries whose target is not archived. */
  soft: GateEntry[]
}

/**
 * Deterministic gate over parsed blocking-changes (DESIGN §5.1 steps 4d/4e).
 * Read-only: entries whose slug is already archived are treated as satisfied
 * (self-heal handles the checkbox rewrite separately). `active` marks whether a
 * blocker names an active change so callers can suggest implementation order.
 */
export function computeGate(
  parsed: ParsedBlockers,
  archived: Map<string, string>,
  active: Set<string>,
): Gate {
  const collect = (entries: ParsedBlockers['blocked']['entries']): GateEntry[] =>
    entries
      .filter((e) => !e.checked && !archived.has(e.slug))
      .map((e) => ({ slug: e.slug, description: e.description, active: active.has(e.slug) }))
  const hard = collect(parsed.blocked.entries)
  const soft = collect(parsed.soft.entries)
  const state = hard.length > 0 ? 'blocked' : soft.length > 0 ? 'soft-blocked' : 'clear'
  return { state, hard, soft }
}

function specDirHasMd(dir: string): boolean {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const child = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (specDirHasMd(child)) return true
    } else if (entry.isFile() && entry.name.endsWith('.md')) return true
  }
  return false
}

/** Does the specs artifact exist for a change (any spec delta file under specs/)? */
export function hasSpecFiles(changeDir: string): boolean {
  const root = join(changeDir, 'specs')
  return existsSync(root) && specDirHasMd(root)
}

/**
 * Whether `cospec archive` has nothing left to refuse on that a status view can
 * know: every enforced artifact exists, every task is checked, the blocker gate
 * is clear, and the verification verdict (the archive gate's own computation
 * plus every `verification/*` error archive's validation raises on the ledger)
 * names no blocking reason. The one definition `status` and `list` share.
 * `archive/scenario-preservation` and validation errors outside `verification.md`
 * (delta specs, proposal, design) are not modelled.
 *
 * `requiredDone` comes from `missingRequiredArtifacts`, the set archive refuses
 * on. Archive holds only a stamped change to it, so an unstamped change can read
 * not ready here and still archive.
 */
export function isArchiveReady(input: {
  requiredDone: boolean
  tasks: { total: number; complete: number }
  gate: Gate
  verdict: VerificationVerdict
}): boolean {
  const { requiredDone, tasks, gate, verdict } = input
  return (
    requiredDone &&
    tasks.total > 0 &&
    tasks.complete === tasks.total &&
    gate.state === 'clear' &&
    verdict.blockedReasons.length === 0
  )
}

/**
 * The verify workflow, as an agent invokes it. The CLI cannot tell which
 * harness is reading, so the Claude Code spelling stands as the example.
 */
export const VERIFY_WORKFLOW = 'the verify workflow (/cospec:verify in Claude Code)'

/** The next command once every tracked task is checked: strict validation, then verify. */
export function tasksCompleteNext(changeId: string): string {
  return `cospec validate ${changeId} --strict`
}

/**
 * What `apply` and `status` say once every tracked task is checked (OpenSpec
 * 1.15.0 parity): the tasks are complete and verification comes next. It
 * names archive only once `archiveReady` — never while the ledger still
 * refuses.
 */
export function tasksCompleteGuidance(changeId: string, archiveReady: boolean): string {
  const lead =
    `All tracked tasks are complete. Next: run ${VERIFY_WORKFLOW} and ` +
    `\`${tasksCompleteNext(changeId)}\`.`
  return archiveReady
    ? `${lead} Once verification passes, archive with \`cospec archive ${changeId}\`.`
    : `${lead} The change is not ready to archive yet: \`cospec archive\` refuses until the ` +
        'verification ledger and every other archive gate pass.'
}

/** Whether an artifact's generated file exists (mirrors openspec detectCompleted). */
export function artifactDone(changeDir: string, id: string): boolean {
  if (id === 'specs') return hasSpecFiles(changeDir)
  const file = ARTIFACT_FILES[id as Exclude<ArtifactId, 'specs'>]
  return file !== undefined && existsSync(join(changeDir, file))
}

/**
 * apply.requires ids whose artifact file(s) do not yet exist.
 *
 * `skipSpecs`, when true, satisfies the `specs` requirement regardless of
 * `hasSpecFiles` — the durable (`skip_specs:` in `.openspec.yaml`) or one-shot
 * (`--skip-specs`) escape hatch for a spec-bearing type that legitimately has
 * no deltas (DESIGN §5, OpenSpec 1.7 parity). It never affects any other
 * artifact id.
 */
export function missingArtifacts<Id extends string>(
  changeDir: string,
  applyRequires: readonly Id[],
  skipSpecs = false,
): Id[] {
  return applyRequires.filter((id) => {
    if (id === 'specs' && skipSpecs) return false
    return !artifactDone(changeDir, id)
  })
}

/**
 * The artifacts a cospec-typed change still owes: its type's `apply.requires` at
 * the stamped version (1 when there is none), with `specs` satisfied by
 * `skip_specs: true` or by `skipSpecs`. `apply`, `archive`, `status` and `list`
 * all read this one set. The caller has established that the schema is a cospec
 * type.
 */
export function missingRequiredArtifacts(
  change: Pick<Change, 'dir' | 'schema' | 'schemaVersion' | 'skipSpecs'>,
  skipSpecs = false,
): ArtifactId[] {
  const required = enforcedApplyRequires(change.schema as CospecType, change.schemaVersion ?? 1)
  return missingArtifacts(change.dir, required, skipSpecs || change.skipSpecs === true)
}

// --- command ----------------------------------------------------------------

const BLOCKERS_FILE = 'blocking-changes.md'

// Surface-driven soft rules the fast validation surfaces as WARNINGs and that
// apply folds into `gate.soft` (DESIGN §3.4). These own the present-file gaps:
// `design/*` the missing design sections, `verification/*` the missing per-row
// layers on feat/fix/perf/refactor. The absent-verification.md case on an
// O(trig) type is owned separately by `meta/surface-unmet` (aggregated below via
// `surfaceUnmetConsequences`), so these two paths never double-report a row.
const SURFACE_SOFT_RULES = new Set<string>([
  'design/operational-surface',
  'design/integration-contract',
  'design/seam-ownership',
  'verification/interactive-required',
  'verification/integration-check',
  'verification/deploy-real-layer',
])

// --- bare-`openspec` relay guard -------------------------------------------

// Every agent-facing OpenSpec access routes through `cospec` (CLAUDE.md), but
// the wrapped binary writes its own remedies into the `instruction` and
// `warnings` strings cospec relays: `describeArtifactRemedy`'s
// `Create it with \`openspec instructions …\` (\`openspec status …\` shows what
// is left).` and `collectApplyWarnings`' `openspec validate`/`instructions`
// sentences. Each is one of upstream's exact sentences in the remedy allowlist
// (`core/remedies.ts`), respelled only where it stands verbatim, so the
// change's own names and paths (the no-delta-specs warning's absolute
// `…/.openspec.yaml`) and a schema's own instruction text pass through as
// written.

/** `text` with each of upstream's own remedy sentences spelled through cospec. */
export function relayThroughCospec(text: string): string {
  return respellRemedies(text)
}

// The canon gate prose (`canon/apply-instruction.yaml`) is schema text, served
// before any change exists, so it names the change as a placeholder (#48).
const APPLY_PLACEHOLDER = 'cospec apply "<change>"'

/**
 * The wrapped apply payload with every relayed remedy routed through cospec,
 * and the canon gate prose's `cospec apply "<change>"` naming `changeId`, the
 * change this run already resolved — never a placeholder for a named change.
 *
 * Applied once, at the call site, so both the human transcript and the `--json`
 * spread carry the same guarded strings — the JSON path is the one agents read.
 * Absent `warnings` stays absent (a change cospec correctly skips must not gain
 * an empty array that reads as "checked, none found").
 */
export function relayApplyInstructions(
  instr: ApplyInstructionsJson,
  changeId: string,
): ApplyInstructionsJson {
  return {
    // Only the references' command fields are spelled here (`fetch` and `status[].fix`, each
    // only when the whole value is an allowlisted remedy): `context` and `operationGuidance`
    // are the user's own text and pass byte for byte, an entry that starts `openspec ` included.
    ...respellInstructionsDocument(instr),
    instruction: relayThroughCospec(instr.instruction).replaceAll(
      APPLY_PLACEHOLDER,
      `cospec apply "${changeId}"`,
    ),
    ...(instr.warnings !== undefined ? { warnings: instr.warnings.map(relayThroughCospec) } : {}),
  }
}

/**
 * The apply instruction and the project's inputs, as the human transcript prints them: the
 * references section before the instruction, the context and guidance sections after it, each
 * only when the project configures it. `lead` is what precedes the block (a blank line on the
 * clear-gate path).
 */
function printInstruction(instr: ApplyInstructionsJson, lead: string): void {
  process.stdout.write(`${lead}${renderReferencesSection(instr)}${instr.instruction}\n`)
  const inputs = renderOperationInputs(instr)
  if (inputs !== '') process.stdout.write(`\n${inputs.trimEnd()}\n`)
}

/** One `Warning:` line per relayed upstream warning, for the human transcript. */
function printWarnings(instr: ApplyInstructionsJson): void {
  for (const w of instr.warnings ?? []) process.stdout.write(`Warning: ${w}\n`)
}

/** The document's `warnings`, when there are any to carry. */
function warningsKey(warnings: readonly ArchiveWarning[]): { warnings?: ArchiveWarning[] } {
  return warnings.length === 0 ? {} : { warnings: [...warnings] }
}

function printReport(
  report: ItemReport,
  ctx: CommandContext,
  warnings: readonly ArchiveWarning[],
): void {
  const out = ctx.flags.json
    ? `${JSON.stringify({ ...toJson([report]), ...warningsKey(warnings) }, null, 2)}\n`
    : renderHuman([report], {
        color: colorEnabled(ctx.flags.noColor, process.stdout),
        title: 'cospec apply',
      })
  process.stdout.write(out)
}

/**
 * An early exit (design D10): `prose` on stderr, or under `--json` one
 * `{status: [{severity, code: "change_error", message, fix?}]}` document on
 * stdout — the code the binary's `instructions apply` reports for the same
 * lookups — so a `--json` caller always gets one document. Exit 1.
 */
function earlyExit(
  ctx: CommandContext,
  prose: string,
  message: string,
  fix?: string,
  warnings: readonly ArchiveWarning[] = [],
): number {
  if (ctx.flags.json) {
    const status = [
      { severity: 'error', code: 'change_error', message, ...(fix === undefined ? {} : { fix }) },
    ]
    process.stdout.write(`${JSON.stringify({ status, ...warningsKey(warnings) }, null, 2)}\n`)
  } else process.stderr.write(prose)
  return EXIT.failure
}

/**
 * The binary's refusal of `instructions apply`, relayed as the answer: its
 * failure document under `--json`, each message and fix spelled through the
 * remedy allowlist, or `cospec apply: <message>` and its `Fix:` line in text.
 * Exit 1.
 */
function relayRefusal(
  ctx: CommandContext,
  refused: { status: StatusDiagnostic[] } & Record<string, unknown>,
  warnings: readonly ArchiveWarning[] = [],
): number {
  const status = refused.status.map((d) => ({
    ...d,
    message: respellRemedies(d.message),
    ...(d.fix === undefined ? {} : { fix: respellRemedies(d.fix) }),
  }))
  if (ctx.flags.json)
    process.stdout.write(
      `${JSON.stringify({ ...refused, status, ...warningsKey(warnings) }, null, 2)}\n`,
    )
  else
    for (const d of status)
      process.stderr.write(
        `cospec apply: ${d.message}\n${d.fix === undefined ? '' : `Fix: ${d.fix}\n`}`,
      )
  return EXIT.failure
}

/**
 * The apply payload the binary gives for `change`, relayed through cospec; or
 * the exit code of the answer already printed when it refused the change or
 * broke the call's contract. `asked` is that call when it has already been made.
 */
async function applyInstructions(
  ctx: CommandContext,
  root: Root,
  change: Change,
  warnings: readonly ArchiveWarning[] = [],
  asked = openspecApplyInstructions(root, change.id),
): Promise<ApplyInstructionsJson | number> {
  let answer
  try {
    answer = await asked
  } catch (err) {
    // A failure the binary answered in text is its answer, relayed as it printed it.
    if (err instanceof OpenspecTextFailure) return relayTextFailure(err.result)
    const msg = err instanceof OpenspecCallError ? err.message : (err as Error).message
    return earlyExit(ctx, `cospec apply: ${msg}\n`, msg, undefined, warnings)
  }
  // The binary's own config warnings (a malformed `operations` block, say) stay on stderr, as
  // `cospec archive` relays them, so `--json` stdout remains the one document.
  if (answer.stderr.length > 0) process.stderr.write(answer.stderr)
  if ('refused' in answer) return relayRefusal(ctx, answer.refused, warnings)
  return withMetadataWarning(relayApplyInstructions(answer.instructions, change.id), change)
}

/**
 * The payload with the binary's unknown-metadata-key warning replaced by
 * cospec's (`withCospecMetadataWarning`), `warnings` last.
 */
function withMetadataWarning(instr: ApplyInstructionsJson, change: Change): ApplyInstructionsJson {
  const all = withCospecMetadataWarning(instr.warnings ?? [], change.dir)
  const { warnings: _warnings, ...rest } = instr
  return all.length === 0 ? rest : { ...rest, warnings: all }
}

/** Legacy schema: no cospec gate — delegate to openspec and exit per its state. */
async function applyLegacy(change: Change, ctx: CommandContext, root: Root): Promise<number> {
  const instr = await applyInstructions(ctx, root, change)
  if (typeof instr === 'number') return instr
  if (ctx.flags.json) {
    process.stdout.write(
      `${JSON.stringify({ change: change.id, type: change.schema, legacy: true, apply: instr }, null, 2)}\n`,
    )
  } else {
    process.stdout.write(
      `note: '${change.schema}' is a legacy schema — cospec's blocker gate is not enforced; delegating to openspec.\n`,
    )
    printWarnings(instr)
    printInstruction(instr, '')
  }
  return instr.state === 'blocked' ? EXIT.blocked : EXIT.success
}

/**
 * `cospec apply`: an errno failure it lets escape (an unreadable
 * `openspec/changes/`) is one `change_error` document under `--json`, the
 * code the binary's `instructions apply` reports.
 */
export function run(ctx: CommandContext): Promise<number> {
  return answeringErrno(ctx.flags.json, { code: 'change_error' }, () => apply(ctx))
}

async function apply(ctx: CommandContext): Promise<number> {
  const { flags } = ctx
  const parsedArgs = ctx.parsed!
  const root = await resolveRootOrDocument(ctx, 'change_error')
  if (root === undefined) return EXIT.failure
  const base = root.base
  const allowSoft = hasFlag(parsedArgs, '--allow-soft')
  // `skip_specs` precedence (DESIGN §5, OpenSpec 1.7 parity): the one-shot CLI
  // flag overrides a persisted `.openspec.yaml` marker, which overrides the
  // structural default (spec-bearing types must show deltas). The conflict
  // case — a marker declared alongside actual files under `specs/` — is a
  // validate-time ERROR owned by the validate rule family; Step 2 below runs
  // fast validation first, so that ERROR blocks the gate before this flag
  // ever gets a chance to paper over it.
  const cliSkipSpecs = hasFlag(parsedArgs, '--skip-specs')
  // Required in the table: the parser has refused a missing one.
  const name = parsedArgs.positionals[0]!

  if (!existsSync(openspecDir(base))) {
    const message = `no openspec/ directory at ${base} — run 'cospec init' first`
    return earlyExit(ctx, `cospec: ${message}\n`, message)
  }

  const change = resolveChange(base, name)
  if (change === undefined) {
    const suggestion = closest(
      name,
      listChanges(base).map((c) => c.id),
    )
    const didYouMean = suggestion === undefined ? '' : `Did you mean '${suggestion}'?`
    return earlyExit(
      ctx,
      `cospec apply: unknown change '${name}'\n${didYouMean === '' ? '' : `${didYouMean}\n`}`,
      `unknown change '${name}'${didYouMean === '' ? '' : `. ${didYouMean}`}`,
    )
  }

  // Step 1: legacy schemas bypass the cospec gate entirely.
  const resolution = resolveSchema(base, change.schema)
  if (resolution.kind === 'legacy') return applyLegacy(change, ctx, root)

  // Step 2: fast validation. Errors block the gate outright.
  // An unreadable archive is read as empty (`readValidateContext`): the gate
  // can only err toward blocked, and the warning says why.
  const { ctx: vctx, warning } = readValidateContext(base)
  const warnings = warning === undefined ? [] : [warning]
  if (!flags.json) for (const w of warnings) process.stderr.write(`Warning: ${w.message}\n`)
  // The second OpenSpec call takes nothing from the first's answer, so the two overlap.
  let early: ReturnType<typeof openspecApplyInstructions> | undefined
  const report = await validateChange(root, change, vctx, {
    strict: false,
    fast: true,
    whileDelegated: (issues) => {
      if (issues.some((i) => i.level === 'ERROR')) return
      early = openspecApplyInstructions(root, change.id)
      // A failure counts only where the answer is read, at step 5.
      early.catch(() => {})
    },
  })
  if (!report.valid) {
    printReport(report, ctx, warnings)
    return EXIT.failure
  }

  // Step 3: required-artifact presence (done == file exists), over the
  // schemaVersion-filtered set (DESIGN §5): a change stamped/defaulted to v1 is
  // grandfathered out of the v2-introduced artifacts (verification for
  // feat/fix/perf/refactor) rather than hard-blocked by the retrofit.
  const missing = missingRequiredArtifacts(change, cliSkipSpecs)
  if (missing.length > 0) {
    if (flags.json) {
      process.stdout.write(
        `${JSON.stringify(
          {
            change: change.id,
            type: change.schema,
            ...warningsKey(warnings),
            gate: { state: 'blocked', reason: 'missing-artifacts', missingArtifacts: missing },
          },
          null,
          2,
        )}\n`,
      )
    } else {
      process.stdout.write(`blocked: missing artifacts: ${missing.join(', ')}\n`)
      const first = missing[0]!
      process.stdout.write(`next: cospec instructions ${first} --change ${change.id}\n`)
    }
    return EXIT.blocked
  }

  // Step 4: blocker gate. Self-heal against the archive first (§5.1 step 4c).
  const blockersPath = join(change.dir, BLOCKERS_FILE)
  const archived = warning === undefined ? archiveMap(base) : new Map<string, string>()
  const active = new Set(listChanges(base).map((c) => c.id))
  const original = readFileSync(blockersPath, 'utf8')
  const heal = syncBlockers(original, archived, active, { fix: true })
  if (heal.changed) atomicWrite(blockersPath, heal.output)
  const parsed = parseBlockers(heal.output)
  const gate = computeGate(parsed, archived, active)

  if (gate.hard.length > 0) {
    if (flags.json) {
      process.stdout.write(
        `${JSON.stringify(
          {
            change: change.id,
            type: change.schema,
            ...warningsKey(warnings),
            gate: {
              state: 'blocked',
              reason: 'hard-blockers',
              hardBlockers: gate.hard,
              synced: heal.synced,
            },
          },
          null,
          2,
        )}\n`,
      )
    } else {
      process.stdout.write(`blocked: ${gate.hard.length} unchecked hard blocker(s):\n`)
      for (const b of gate.hard) {
        const where = b.active
          ? 'active change — implement and archive it first'
          : 'not an active change'
        process.stdout.write(
          `  \`${b.slug}\`${b.description !== undefined ? ` — ${b.description}` : ''} (${where})\n`,
        )
      }
    }
    return EXIT.blocked
  }

  // Step 4b: surface soft-blockers (DESIGN §3.3 step 2, §3.4). Every
  // surface-driven consequence is folded into the same `gate.soft` list the
  // blocking-changes gate already uses — one exit-3 mechanism, one
  // `--allow-soft` acknowledgment, no new exit-code contract. Two sources,
  // covering all types uniformly:
  //   1. `meta/surface-unmet` — an O(trig) type (revert/build/ci) whose
  //      verification.md is absent, so there is no row to inspect.
  //   2. the `design/*` section gaps and `verification/*` per-row gaps the fast
  //      validation (step 2) already reported as WARNINGs against a present
  //      file — the case that previously only warned and never blocked apply.
  const proposalPath = join(change.dir, 'proposal.md')
  const proposalText = existsSync(proposalPath) ? readFileSync(proposalPath, 'utf8') : undefined
  const verificationExists = artifactDone(change.dir, 'verification')
  for (const c of surfaceUnmetConsequences(
    change.schema as CospecType,
    proposalText,
    verificationExists,
  )) {
    gate.soft.push({
      slug: `surface:${c.flag}`,
      description: `the '${c.flag}' surface flag is checked but verification.md does not exist yet`,
      active: false,
    })
  }
  for (const issue of report.issues) {
    if (!SURFACE_SOFT_RULES.has(issue.rule)) continue
    gate.soft.push({ slug: `surface:${issue.rule}`, description: issue.message, active: false })
  }

  if (gate.soft.length > 0 && !allowSoft) {
    if (flags.json) {
      process.stdout.write(
        `${JSON.stringify(
          {
            change: change.id,
            type: change.schema,
            ...warningsKey(warnings),
            gate: { state: 'soft-blocked', softBlockers: gate.soft, synced: heal.synced },
          },
          null,
          2,
        )}\n`,
      )
    } else {
      process.stdout.write(`soft-blocked: ${gate.soft.length} unconfirmed soft blocker(s):\n`)
      for (const b of gate.soft)
        process.stdout.write(
          `  \`${b.slug}\`${b.description !== undefined ? ` — ${b.description}` : ''}\n`,
        )
      process.stdout.write('re-run with --allow-soft after confirming with the user.\n')
    }
    return EXIT.softBlocked
  }

  const softAcknowledged = allowSoft ? gate.soft.map((s) => s.slug) : []

  // Step 5: fetch the apply payload from openspec; its refusal is the answer.
  // An answer asked for before blocking-changes.md was rewritten is not used.
  const fetched = await applyInstructions(
    ctx,
    root,
    change,
    warnings,
    heal.changed ? undefined : early,
  )
  if (typeof fetched === 'number') return fetched

  // Every tracked task checked: verification is next, and archive is named only
  // once its gates would pass.
  const tasksDone = fetched.state === 'all_done'
  const archiveReady =
    tasksDone &&
    isArchiveReady({
      requiredDone: true,
      tasks: { total: fetched.progress.total, complete: fetched.progress.complete },
      gate,
      verdict: readVerificationVerdict(
        change.dir,
        { id: change.id, schema: change.schema },
        enforcedApplyRequires(change.schema as CospecType, change.schemaVersion ?? 1),
        projectVerificationLayers(base),
      ),
    })
  const instr = tasksDone
    ? { ...fetched, instruction: tasksCompleteGuidance(change.id, archiveReady) }
    : fetched

  // Step 6: merged clear-gate output.
  if (flags.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          change: change.id,
          type: change.schema,
          ...warningsKey(warnings),
          gate: { state: 'clear', hardBlockers: [], softAcknowledged, synced: heal.synced },
          ...(tasksDone ? { next: tasksCompleteNext(change.id), archiveReady } : {}),
          apply: instr,
        },
        null,
        2,
      )}\n`,
    )
  } else {
    process.stdout.write(`apply gate: clear — ${change.id} (${change.schema})\n`)
    if (heal.synced.length > 0)
      process.stdout.write(
        `auto-checked blocker(s): ${heal.synced.map((s) => `\`${s}\``).join(', ')}\n`,
      )
    if (softAcknowledged.length > 0)
      process.stdout.write(
        `soft blocker(s) acknowledged: ${softAcknowledged.map((s) => `\`${s}\``).join(', ')}\n`,
      )
    process.stdout.write(
      `${instr.progress.remaining} of ${instr.progress.total} task(s) remaining.\n`,
    )
    printWarnings(instr)
    printInstruction(instr, '\n')
  }
  return EXIT.success
}
