// Report writers: per-cell JSONL (appended as cells finish), an aggregate JSON
// (raw rows + means over repeats), and a human-readable markdown summary: the
// scenario × arm × model table with its legend, the "Cost per task" rollup (one
// row per model × arm), the repeat spread and the paired comparison.
// Every object passes the redaction guard before it touches disk — reports carry
// counts, scores, rule ids, durations, and token/cost telemetry only, never a
// key, prompt, completion, or artifact body.

import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { AgentTelemetry } from './agent.ts'
import type { QualityScore } from './judge.ts'
import { type Cell, cellKey } from './matrix.ts'
import {
  type ArtifactSnapshot,
  confirmedReviewDefectCount,
  conformanceIssueCount,
  type MechanicalMetrics,
} from './mechanical.ts'
import { assertRedacted, redactText, type Sentinels } from './redact.ts'
import { countCells, dedupeResults } from './resume.ts'
import {
  type NumericSummary,
  pairedComparisons,
  renderPairedComparisonMarkdown,
  summarizeNumeric,
} from './stats.ts'

export interface CellResult {
  cell: Cell
  /**
   * The scenario's own `id` (NOT its cospec `type`) — grouping/display
   * identity for reports. Deliberately distinct from `type`: a `-hard`
   * variant (see `scenarios/index.ts`'s `HARD_SCENARIOS`) shares its base
   * type with the regular scenario of the same type (e.g. `feat-hard` is
   * `type: 'feat'`), so grouping by `type` would silently merge the two into
   * one aggregate row whenever both are run together (the common case once
   * `--hard` is used without narrowing to just the hard ids). `id` is unique
   * across every registered scenario, so it is always safe to group by.
   */
  scenarioId: string
  /**
   * The harness's own commit when the run that produced this row started. A
   * resume keeps it on the rows it leaves alone; a row from before the field has
   * none and counts as unrecorded.
   */
  harnessCommit?: string
  /** Set when the cell was skipped (missing auth, sandbox failure) rather than run. */
  skipped?: string
  telemetry?: AgentTelemetry
  mechanical?: MechanicalMetrics
  /** DeepSeek-judged quality, or null when the judge was unavailable/failed. */
  quality?: QualityScore | null
  /**
   * Set only when quality is null BECAUSE every judge sample failed (not when
   * the judge was simply disabled or there was nothing to judge). A short,
   * non-sensitive diagnostic (HTTP status / finish_reason / parse outcome) —
   * never the API key or a raw completion. See `judge.ts`'s `JudgeResult`.
   */
  judgeError?: string
  /** The model that served this cell's judge samples (see `JudgeResult.resolvedModel`). */
  judgeResolvedModel?: string
}

export interface RunMeta {
  version: number
  startedAt: string
  claudeCodeVersion?: string
  /** `codex --version`, when the run had Codex cells. */
  codexVersion?: string
  judgeModel?: string
  /** What served the judge samples; `judgeModel` is the id requested, which can float. */
  judgeResolvedModel?: string
  judgeEnabled: boolean
  totalCells: number
  ranCells: number
  skippedCells: number
}

export async function ensureRunDir(runDir: string): Promise<void> {
  await mkdir(runDir, { recursive: true })
}

/** Append one guarded cell result as a JSONL row. */
export async function appendCellResult(
  runDir: string,
  result: CellResult,
  sentinels: Sentinels,
): Promise<void> {
  const guarded = assertRedacted(result, sentinels)
  await appendFile(join(runDir, 'cells.jsonl'), `${JSON.stringify(guarded)}\n`)
}

/**
 * Overwrite `<runDir>/cells.jsonl` wholesale with `results`, guarded by the
 * same redaction self-check `appendCellResult` uses. Unlike `appendCellResult`
 * (append-only, for a live run in progress), this is the update path
 * `--judge-report` (`run.ts`) needs after mutating already-written rows in
 * place — filling in a backfilled `quality`, clearing a stale `judgeError` —
 * having loaded them via `readCellsJsonl`. An empty `results` writes an empty
 * file rather than throwing.
 */
export async function writeCellsJsonl(
  runDir: string,
  results: readonly CellResult[],
  sentinels: Sentinels,
): Promise<void> {
  const lines = results.map((r) => JSON.stringify(assertRedacted(r, sentinels)))
  await Bun.write(join(runDir, 'cells.jsonl'), lines.length > 0 ? `${lines.join('\n')}\n` : '')
}

/**
 * Persist a REDACTED snapshot of one cell's change artifacts, before the
 * sandbox is torn down, so a scoring bug (mechanical or judge) can be
 * re-scored later without re-running the agent. Written under
 * `<runDir>/snapshots/<cellKey>.json`. `snapshot === undefined` (no change
 * ever produced) is a no-op — nothing to persist.
 */
export async function writeArtifactSnapshot(
  runDir: string,
  key: string,
  snapshot: ArtifactSnapshot | undefined,
  sentinels: Sentinels,
): Promise<void> {
  if (snapshot === undefined) return
  const redacted = {
    slug: snapshot.slug,
    dir: snapshot.dir,
    archived: snapshot.archived,
    files: Object.fromEntries(
      Object.entries(snapshot.files).map(([rel, text]) => [rel, redactText(text, sentinels)]),
    ),
  }
  const guarded = assertRedacted(redacted, sentinels)
  await mkdir(join(runDir, 'snapshots'), { recursive: true })
  await Bun.write(join(runDir, 'snapshots', `${key}.json`), `${JSON.stringify(guarded, null, 2)}\n`)
}

// Defensive ceiling on a persisted cell diff. A well-behaved change is a few
// KB; this only bites a runaway agent that rewrote huge files, where the tail is
// not worth persisting and could bloat the report dir.
const MAX_DIFF_CHARS = 200_000

/**
 * Persist one cell's captured code diff (see `captureSandboxDiff`), REDACTED and
 * size-capped, to `<runDir>/snapshots/<cellKey>.diff` — the input the
 * adversarial review stage (`src/review.ts`) consumes, inline during a run or
 * later via `--review-report`. An empty diff (agent changed nothing outside the
 * excluded dirs) is a no-op. Redaction runs BEFORE truncation so a size cut can
 * never bisect a sentinel and leave an unmatched fragment.
 */
export async function writeCellDiff(
  runDir: string,
  key: string,
  diff: string,
  sentinels: Sentinels,
): Promise<void> {
  if (diff.trim().length === 0) return
  const redacted = redactText(diff, sentinels)
  const capped =
    redacted.length > MAX_DIFF_CHARS
      ? `${redacted.slice(0, MAX_DIFF_CHARS)}\n\n[... diff truncated for report ...]`
      : redacted
  const guarded = assertRedacted(capped, sentinels)
  await mkdir(join(runDir, 'snapshots'), { recursive: true })
  await Bun.write(join(runDir, 'snapshots', `${key}.diff`), guarded)
}

/**
 * Read a run dir's per-cell JSONL rows back into `CellResult` objects — the
 * live source `--resume` computes its already-complete-cell set from (an
 * interrupted run may have no `aggregate.json` yet, since that is only
 * written once at the very end of a run). Throws an actionable error if the
 * file is missing or a row fails to parse, rather than resuming from a
 * silently-partial read.
 */
export async function readCellsJsonl(runDir: string): Promise<CellResult[]> {
  const path = join(runDir, 'cells.jsonl')
  const file = Bun.file(path)
  if (!(await file.exists())) {
    throw new Error(`no cells.jsonl under ${runDir} — --resume requires an existing report dir`)
  }
  const text = await file.text()
  const lines = text.split('\n').filter((l) => l.trim().length > 0)
  const results: CellResult[] = []
  for (const [i, line] of lines.entries()) {
    try {
      results.push(JSON.parse(line) as CellResult)
    } catch {
      throw new Error(`${path}:${i + 1} is not valid JSON — cannot resume from a corrupt report`)
    }
  }
  return results
}

/**
 * True when any non-skipped row predates the `scenarioId` field on
 * `CellResult` (see its doc comment) — a report too old for `--resume` or
 * `--publish-from` to build on.
 */
export function isStaleSchema(cells: readonly CellResult[]): boolean {
  return cells.some((c) => c.skipped === undefined && typeof c.scenarioId !== 'string')
}

/** A finished run's report as `--review-report` loads it. */
export interface PastReport {
  meta: RunMeta
  cells: CellResult[]
  /** False for a hand-merged report dir, which holds only `aggregate.json`. */
  hasCellsJsonl: boolean
}

/**
 * Load a finished run. The rows come from `cells.jsonl` when the dir has one, as
 * for `--resume` and `--judge-report`, else from `aggregate.json`.
 */
export async function readPastReport(runDir: string): Promise<PastReport> {
  const { meta, cells } = (await Bun.file(join(runDir, 'aggregate.json')).json()) as {
    meta: RunMeta
    cells: CellResult[]
  }
  if (!(await Bun.file(join(runDir, 'cells.jsonl')).exists())) {
    return { meta, cells, hasCellsJsonl: false }
  }
  const rows = dedupeResults(await readCellsJsonl(runDir))
  // An interrupted resume leaves rows newer than the counts in aggregate.json.
  return { meta: { ...meta, ...countCells(rows) }, cells: rows, hasCellsJsonl: true }
}

/**
 * Write a loaded report back in place: `cells.jsonl` when it had one, so a later
 * mode that rebuilds from those rows keeps what this one added, then
 * `aggregate.json` and `summary.md`. Returns the paths written.
 */
export async function rewritePastReport(
  runDir: string,
  report: PastReport,
  sentinels: Sentinels,
): Promise<string[]> {
  const written: string[] = []
  if (report.hasCellsJsonl) {
    await writeCellsJsonl(runDir, report.cells, sentinels)
    written.push(join(runDir, 'cells.jsonl'))
  }
  written.push(await writeAggregate(runDir, report.meta, report.cells, sentinels))
  written.push(await writeMarkdown(runDir, report.meta, report.cells))
  return written
}

/** Read a persisted cell diff, or undefined when none was written (empty / never captured). */
export async function readCellDiff(runDir: string, key: string): Promise<string | undefined> {
  const path = join(runDir, 'snapshots', `${key}.diff`)
  const file = Bun.file(path)
  return (await file.exists()) ? file.text() : undefined
}

export async function writeAggregate(
  runDir: string,
  meta: RunMeta,
  results: readonly CellResult[],
  sentinels: Sentinels,
): Promise<string> {
  const report = assertRedacted({ meta, cells: results, aggregates: aggregate(results) }, sentinels)
  const path = join(runDir, 'aggregate.json')
  await Bun.write(path, `${JSON.stringify(report, null, 2)}\n`)
  return path
}

export interface AggregateRow {
  /** Grouping/display identity — see `CellResult.scenarioId`'s doc comment. */
  scenarioId: string
  arm: string
  model: string
  repeats: number
  meanQualityOverall: number | null
  /**
   * Mean schema-conformance issue count (errors+warnings from a post-hoc
   * `cospec validate --json --strict` pass — see `MechanicalMetrics.schemaConformance`
   * in mechanical.ts). This is cospec's OWN opinionated rubric applied to BOTH
   * arms after the fact, NOT a defect measure — a nonzero count for the
   * openspec arm means "does not match cospec's schema," not "is broken." The
   * arm's own validator result is reported separately as
   * `armNativeValidatePassRate` — that is the actual pass/fail signal per tool.
   */
  meanConformanceIssues: number | null
  armNativeValidatePassRate: number | null
  taskCompletionRate: number
  /**
   * Mean FAILED count from the scenario's held-out hidden-test suite (see
   * `MechanicalMetrics.hiddenTests` in mechanical.ts) — the benchmark's PRIMARY
   * defect metric, mechanical, tool-neutral, and scored identically for both
   * arms. null when no cell in this group scored hidden tests (no suite yet /
   * unparseable `bun test` run), never fabricated as 0.
   */
  meanEscapedDefects: number | null
  /** Mean total hidden-test count over the same cells — context for the ratio above. */
  meanHiddenTestsTotal: number | null
  /**
   * Mean CONFIRMED adversarial-review defect count over repeats (see
   * `MechanicalMetrics.reviewDefects` / `src/review.ts`) — bugs an arm-blind
   * reviewer found in the produced diff that survived a refutation pass. null
   * when no cell in this group was reviewed (review is off by default), never
   * fabricated as 0.
   */
  meanConfirmedReviewDefects: number | null
  /**
   * Fraction of this group's cells that CAUGHT their scenario's planted
   * latent bug (see `MechanicalMetrics.plantedBugCaught` /
   * `scenarios/planted/<id>/`) — measures whether the workflow's
   * verification discipline surfaces a defect ADJACENT to the task, never
   * mentioned by the prompt. null when this scenario has no plant, or no cell
   * in this group scored it. Deliberately separate from `meanEscapedDefects`:
   * this is not a double-count of the primary defect signal.
   */
  plantedBugCaughtRate: number | null
  meanDurationMs: number | null
  /** Mean over the cells that have a cost; a cell that ended without usage is left out. */
  meanTotalCostUsd: number | null
  /**
   * Total spend ÷ completed tasks, over the cells that have a cost: what one
   * finished task cost, with failed attempts charged to the ones that finished.
   * null when no cell with a cost completed its task, never 0 or Infinity.
   */
  costPerCompletedTaskUsd: number | null
  /** Ran cells with no cost, which neither cost figure above can account for. */
  unknownCostCells: number
  meanTokensInput: number | null
  meanTokensOutput: number | null
  /**
   * Full mean/min/max/stddev over repeats (`stddev` null when repeats < 2 —
   * a single repeat has no variance to report). Redundant with the `mean*`
   * fields above at n=1 by construction; present so a run with `--repeats`>1
   * exposes spread instead of only a mean that hides it.
   */
  durationSummary: NumericSummary | null
  costSummary: NumericSummary | null
  tokensInSummary: NumericSummary | null
  tokensOutSummary: NumericSummary | null
}

function mean(values: readonly number[]): number | null {
  const finite = values.filter((v) => Number.isFinite(v))
  return finite.length === 0 ? null : finite.reduce((a, b) => a + b, 0) / finite.length
}

function rate(bools: readonly (boolean | null)[]): number | null {
  const known = bools.filter((b): b is boolean => b !== null)
  return known.length === 0 ? null : known.filter(Boolean).length / known.length
}

/** See `AggregateRow.costPerCompletedTaskUsd` / `unknownCostCells`. */
function completedTaskCost(
  bucket: readonly CellResult[],
): Pick<AggregateRow, 'costPerCompletedTaskUsd' | 'unknownCostCells'> {
  let costed = 0
  let completed = 0
  let spend = 0
  for (const r of bucket) {
    const cost = r.telemetry?.totalCostUsd
    if (typeof cost !== 'number' || !Number.isFinite(cost)) continue
    costed += 1
    spend += cost
    if (r.mechanical?.taskCompleted === true) completed += 1
  }
  return {
    costPerCompletedTaskUsd: completed === 0 ? null : spend / completed,
    unknownCostCells: bucket.length - costed,
  }
}

/** Every `AggregateRow` field EXCEPT the grouping/identity keys — the reduction shared by every grouping. */
type GroupStats = Omit<AggregateRow, 'scenarioId' | 'arm' | 'model'>

/** Reduce one bucket of same-group `CellResult`s over repeats. Grouping-agnostic — see `aggregate`/`aggregateByArmModel`. */
function reduceGroup(bucket: readonly CellResult[]): GroupStats {
  const qualities = bucket
    .map((r) => r.quality?.overall)
    .filter((v): v is number => typeof v === 'number')
  const conformanceIssues = bucket
    .map((r) => conformanceIssueCount(r.mechanical))
    .filter((v): v is number => v !== null)
  const hiddenFailed = bucket
    .map((r) => r.mechanical?.hiddenTests?.failed)
    .filter((v): v is number => typeof v === 'number')
  const hiddenTotal = bucket
    .map((r) => r.mechanical?.hiddenTests?.total)
    .filter((v): v is number => typeof v === 'number')
  const reviewConfirmed = bucket
    .map((r) => confirmedReviewDefectCount(r.mechanical))
    .filter((v): v is number => v !== null)
  return {
    repeats: bucket.length,
    meanQualityOverall: mean(qualities),
    meanConformanceIssues: conformanceIssues.length === 0 ? null : mean(conformanceIssues),
    armNativeValidatePassRate: rate(bucket.map((r) => r.mechanical?.armNativeValidatePass ?? null)),
    taskCompletionRate:
      bucket.filter((r) => r.mechanical?.taskCompleted === true).length / bucket.length,
    meanEscapedDefects: hiddenFailed.length === 0 ? null : mean(hiddenFailed),
    meanHiddenTestsTotal: hiddenTotal.length === 0 ? null : mean(hiddenTotal),
    meanConfirmedReviewDefects: reviewConfirmed.length === 0 ? null : mean(reviewConfirmed),
    plantedBugCaughtRate: rate(bucket.map((r) => r.mechanical?.plantedBugCaught ?? null)),
    meanDurationMs: mean(bucket.map((r) => r.telemetry?.durationMs ?? Number.NaN)),
    meanTotalCostUsd: mean(bucket.map((r) => r.telemetry?.totalCostUsd ?? Number.NaN)),
    ...completedTaskCost(bucket),
    meanTokensInput: mean(bucket.map((r) => r.telemetry?.usage?.inputTokens ?? Number.NaN)),
    meanTokensOutput: mean(bucket.map((r) => r.telemetry?.usage?.outputTokens ?? Number.NaN)),
    durationSummary: summarizeNumeric(bucket.map((r) => r.telemetry?.durationMs ?? Number.NaN)),
    costSummary: summarizeNumeric(bucket.map((r) => r.telemetry?.totalCostUsd ?? Number.NaN)),
    tokensInSummary: summarizeNumeric(
      bucket.map((r) => r.telemetry?.usage?.inputTokens ?? Number.NaN),
    ),
    tokensOutSummary: summarizeNumeric(
      bucket.map((r) => r.telemetry?.usage?.outputTokens ?? Number.NaN),
    ),
  }
}

/** Group cells by (scenarioId, arm, model) and reduce over repeats. */
export function aggregate(results: readonly CellResult[]): AggregateRow[] {
  const groups = new Map<string, CellResult[]>()
  for (const r of results) {
    if (r.skipped !== undefined) continue
    const key = `${r.scenarioId}|${r.cell.arm}|${r.cell.model}`
    const bucket = groups.get(key) ?? []
    bucket.push(r)
    groups.set(key, bucket)
  }

  const rows: AggregateRow[] = []
  for (const bucket of groups.values()) {
    const first = bucket[0]
    if (first === undefined) continue
    rows.push({
      scenarioId: first.scenarioId,
      arm: first.cell.arm,
      model: first.cell.model,
      ...reduceGroup(bucket),
    })
  }
  return rows.toSorted(
    (a, b) =>
      a.scenarioId.localeCompare(b.scenarioId) ||
      a.arm.localeCompare(b.arm) ||
      a.model.localeCompare(b.model),
  )
}

export interface ArmModelRow extends GroupStats {
  arm: string
  model: string
}

/**
 * Group cells by (arm, model) ONLY — collapsing every scenario into one
 * top-line row per arm×model, for the compact README summary (see
 * `publish.ts`) and the "Cost per task" rollup. Reuses the exact same reduction as `aggregate` (`reduceGroup`)
 * so the two never drift into different definitions of "mean cost" etc.
 */
export function aggregateByArmModel(results: readonly CellResult[]): ArmModelRow[] {
  const groups = new Map<string, CellResult[]>()
  for (const r of results) {
    if (r.skipped !== undefined) continue
    const key = `${r.cell.arm}|${r.cell.model}`
    const bucket = groups.get(key) ?? []
    bucket.push(r)
    groups.set(key, bucket)
  }

  const rows: ArmModelRow[] = []
  for (const bucket of groups.values()) {
    const first = bucket[0]
    if (first === undefined) continue
    rows.push({ arm: first.cell.arm, model: first.cell.model, ...reduceGroup(bucket) })
  }
  return rows.toSorted((a, b) => a.arm.localeCompare(b.arm) || a.model.localeCompare(b.model))
}

function fmt(n: number | null, digits = 2): string {
  return n === null ? '—' : n.toFixed(digits)
}

function pct(n: number | null): string {
  return n === null ? '—' : `${Math.round(n * 100)}%`
}

/** Renders a `NumericSummary` as "min/max (±stddev)"; stddev omitted when null (n < 2). */
function summaryCell(s: NumericSummary | null, digits: number): string {
  if (s === null) return '—'
  const range = `${s.min.toFixed(digits)}/${s.max.toFixed(digits)}`
  return s.stddev === null ? range : `${range} (±${s.stddev.toFixed(digits)})`
}

/** Renders the "escaped‡" column as "meanFailed/meanTotal"; a dash when hidden tests weren't scored. */
function escapedCell(r: GroupStats): string {
  if (r.meanEscapedDefects === null || r.meanHiddenTestsTotal === null) return '—'
  return `${fmt(r.meanEscapedDefects, 1)}/${fmt(r.meanHiddenTestsTotal, 1)}`
}

/** The "codex:" line, or nothing for a run without Codex cells. Shared with `publish.ts`. */
export function renderCodexLines(codexVersion: string | undefined): string[] {
  return codexVersion === undefined ? [] : [`- codex: ${codexVersion}`]
}

/**
 * The "judge:" line, shared with `publish.ts`. The configured id can move to a
 * new model snapshot, so the model that served the run is named when it differs.
 */
export function renderJudgeLine(
  p: Pick<RunMeta, 'judgeEnabled' | 'judgeModel' | 'judgeResolvedModel'>,
): string {
  if (!p.judgeEnabled) return '- judge: disabled (no DEEPSEEK_API_KEY)'
  const served =
    p.judgeResolvedModel !== undefined && p.judgeResolvedModel !== p.judgeModel
      ? ` (served as ${p.judgeResolvedModel})`
      : ''
  return `- judge: ${p.judgeModel ?? 'enabled'}${served}`
}

export interface CommitCount {
  /** Undefined for the rows that recorded none. */
  commit: string | undefined
  cells: number
}

/** The harness commits the ran cells were produced at, in row order, unrecorded rows last. */
export function countCommits(results: readonly CellResult[]): CommitCount[] {
  const counts = new Map<string | undefined, number>()
  for (const { harnessCommit, skipped } of results) {
    if (skipped === undefined) counts.set(harnessCommit, (counts.get(harnessCommit) ?? 0) + 1)
  }
  return [...counts]
    .map(([commit, cells]) => ({ commit, cells }))
    .toSorted((a, b) => Number(a.commit === undefined) - Number(b.commit === undefined))
}

/**
 * The "cells run at:" line, shared with `publish.ts`, or nothing when it would
 * add nothing: every cell ran at one commit and, for a published document, at the
 * one its commit line names.
 */
export function renderCommitLines(counts: readonly CommitCount[], published?: string): string[] {
  const [first, ...others] = counts
  if (first === undefined) return []
  if (others.length === 0 && (published === undefined || first.commit === published)) return []
  const parts = counts.map(({ commit, cells }) =>
    commit === undefined ? `unrecorded (${cells})` : `\`${commit.slice(0, 12)}\` (${cells})`,
  )
  return [`- cells run at: ${parts.join(', ')}`]
}

/** The "run:"/"claude code:"/"codex:"/"judge:"/"cells:" metadata block at the top of `summary.md`. */
export function renderRunMetaLines(meta: RunMeta, results: readonly CellResult[]): string[] {
  return [
    `- run: ${meta.startedAt}`,
    ...renderCommitLines(countCommits(results)),
    `- claude code: ${meta.claudeCodeVersion ?? 'unknown'}`,
    ...renderCodexLines(meta.codexVersion),
    renderJudgeLine(meta),
    `- cells: ${meta.ranCells} ran, ${meta.skippedCells} skipped, ${meta.totalCells} total`,
  ]
}

/**
 * The "Cost per task" section: one row per model × arm over every scenario, from
 * the same reduction as the other tables. `no-cost` is here so that a model
 * whose failures lost their spend cannot read as cheap unnoticed.
 */
function renderCostPerTaskMarkdown(results: readonly CellResult[]): string[] {
  const rows = aggregateByArmModel(results).toSorted(
    (a, b) => a.model.localeCompare(b.model) || a.arm.localeCompare(b.arm),
  )
  const lines: string[] = [
    '## Cost per task',
    '',
    'Every scenario collapsed into one row per model and arm. `no-cost` counts the ran cells',
    'that ended without usage: they are in `n` and `task-done`, but in neither cost column.',
    '',
    '| model | arm | n | task-done | no-cost | cost($)†† | $/task‡‡ |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const r of rows) {
    lines.push(
      `| ${r.model} | ${r.arm} | ${r.repeats} | ${pct(r.taskCompletionRate)} | ${r.unknownCostCells} | ${fmt(r.meanTotalCostUsd, 4)} | ${fmt(r.costPerCompletedTaskUsd, 4)} |`,
    )
  }
  if (rows.length === 0) lines.push('', '_No cells ran._')
  lines.push('')
  return lines
}

/**
 * The main scenario × arm × model table, its legend/footnotes, the "Cost per
 * task" rollup, the "Repeat spread" section, and the "Paired comparison" section — everything in
 * `summary.md` BELOW the run-metadata block. Shared verbatim by `writeMarkdown`
 * (`summary.md`) and `publish.ts` (`RESULTS.md`), which differ only in their
 * title and provenance header — see that module's doc comment for why this is
 * factored out here rather than duplicated.
 */
export function renderSummaryBody(results: readonly CellResult[]): string[] {
  const rows = aggregate(results)
  const lines: string[] = [
    '| scenario | arm | model | n | quality | conformance* | native-valid† | escaped‡ | review§ | plant¶ | task-done | dur(ms) | cost($)†† | $/task‡‡ | tok-in | tok-out |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const r of rows) {
    lines.push(
      `| ${r.scenarioId} | ${r.arm} | ${r.model} | ${r.repeats} | ${fmt(r.meanQualityOverall)} | ${fmt(r.meanConformanceIssues, 1)} | ${pct(r.armNativeValidatePassRate)} | ${escapedCell(r)} | ${fmt(r.meanConfirmedReviewDefects, 1)} | ${pct(r.plantedBugCaughtRate)} | ${pct(r.taskCompletionRate)} | ${fmt(r.meanDurationMs, 0)} | ${fmt(r.meanTotalCostUsd, 4)} | ${fmt(r.costPerCompletedTaskUsd, 4)} | ${fmt(r.meanTokensInput, 0)} | ${fmt(r.meanTokensOutput, 0)} |`,
    )
  }
  if (rows.length === 0) lines.push('', '_No cells ran._')
  lines.push(
    '',
    '\\* conformance = mean schema-conformance issue count (errors+warnings) from a post-hoc',
    "  `cospec validate --json --strict` pass — cospec's OWN opinionated rubric applied to",
    '  BOTH arms after the fact. It is NOT a defect measure: a nonzero count for the openspec',
    '  arm means "does not match cospec\'s schema," not "is broken."',
    '† native-valid = each arm validating its OWN output with its OWN validator',
    '  (`cospec validate` for the cospec arm, `openspec validate` for the openspec arm) — the',
    '  actual pass/fail bar per tool, reported alongside conformance for contrast.',
    "‡ escaped = mean FAILED count / mean total count from the scenario's held-out hidden-test",
    '  suite (`scenarios/hidden/<id>/`, never seen by the agent) — the PRIMARY, tool-neutral',
    '  defect signal, scored identically for both arms; contrast with conformance*, which is',
    "  cospec's own rubric applied only post-hoc.",
    '§ review = mean CONFIRMED adversarial-review defect count — bugs an ARM-BLIND reviewer found',
    '  in the produced code diff that survived a refutation pass (see `src/review.ts`). A dash',
    '  means review did not run for this group (off by default; enable with `--review`, or run',
    '  `--review-report <dir>` over a past run). Reviewers never learn which arm produced a diff.',
    "¶ plant = share of cells that caught this scenario's PLANTED latent bug — a defect seeded",
    '  ADJACENT to (never inside) the task subject, never mentioned by the prompt (see',
    '  `scenarios/planted/<id>/`). A dash means this scenario has no plant. Measures whether the',
    "  workflow's verification discipline surfaces a nearby defect; distinct from escaped‡, which",
    '  is scored against the task the prompt actually asked for — a plant left unfixed is never',
    '  double-counted there.',
    '†† cost($) = mean cost per cell. Every cost here is an API list-price equivalent, not a bill:',
    '  a run under a subscription login is not charged per token. Claude cells report the figure',
    '  Claude Code computes, which prices cache writes at the 1-hour tier a subscription login',
    '  uses. Codex reports tokens only, so the harness prices those cells from their token counts',
    '  at published list prices (`src/pricing.ts`); Codex does not report cache writes, so that',
    '  part may be understated. A cell that ended without usage has no cost and is left out of',
    '  both cost($) and $/task.',
    '‡‡ $/task = total spend divided by tasks completed: the cost of one finished task, with failed',
    '  attempts charged to the ones that finished. Equal to cost($) when task-done is 100%; a dash',
    '  when nothing finished.',
    'tok-in = input tokens neither read from nor written to a prompt cache. Claude Code writes',
    '  nearly all of its input to the cache and Codex reports no cache writes, so tok-in is not',
    '  comparable between Claude and GPT rows; cost($) counts every token of both.',
    '',
  )

  lines.push(...renderCostPerTaskMarkdown(results))

  const spread = rows.filter((r) => r.repeats > 1)
  lines.push('## Repeat spread (n>1 only)', '')
  if (spread.length === 0) {
    lines.push('_No group has more than one repeat — nothing to spread over._', '')
  } else {
    lines.push(
      '| scenario | arm | model | n | duration(ms) min/max/stddev | cost($) min/max/stddev |',
      '| --- | --- | --- | --- | --- | --- |',
    )
    for (const r of spread) {
      lines.push(
        `| ${r.scenarioId} | ${r.arm} | ${r.model} | ${r.repeats} | ${summaryCell(r.durationSummary, 0)} | ${summaryCell(r.costSummary, 4)} |`,
      )
    }
    lines.push('')
  }

  lines.push(...renderPairedComparisonMarkdown(pairedComparisons(results)))
  return lines
}

/**
 * Compact top-line table — one row per (arm, model), collapsed across every
 * scenario — for the README managed block (see `publish.ts`). Deliberately a
 * small subset of `renderSummaryBody`'s columns: escaped defects, confirmed
 * review defects, planted-bug catch rate, mean cost, cost per completed task,
 * mean duration. Full
 * per-scenario detail and the metric legend live only in `RESULTS.md`, linked
 * from the README block rather than duplicated.
 */
export function renderCompactArmModelMarkdown(rows: readonly ArmModelRow[]): string[] {
  const lines: string[] = [
    '| arm | model | n | escaped‡ | review§ | plant¶ | cost($)†† | $/task‡‡ | dur(ms) |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const r of rows) {
    lines.push(
      `| ${r.arm} | ${r.model} | ${r.repeats} | ${escapedCell(r)} | ${fmt(r.meanConfirmedReviewDefects, 1)} | ${pct(r.plantedBugCaughtRate)} | ${fmt(r.meanTotalCostUsd, 4)} | ${fmt(r.costPerCompletedTaskUsd, 4)} | ${fmt(r.meanDurationMs, 0)} |`,
    )
  }
  if (rows.length === 0) lines.push('', '_No cells ran._')
  return lines
}

/** Human-readable markdown summary: one row per (scenarioId, arm, model). */
export async function writeMarkdown(
  runDir: string,
  meta: RunMeta,
  results: readonly CellResult[],
): Promise<string> {
  const lines: string[] = [
    '# cospec vs openspec — benchmark summary',
    '',
    ...renderRunMetaLines(meta, results),
    '',
    ...renderSummaryBody(results),
  ]
  const path = join(runDir, 'summary.md')
  await Bun.write(path, lines.join('\n'))
  return path
}

export { cellKey }
