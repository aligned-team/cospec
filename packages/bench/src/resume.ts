// Pure `--resume` support logic (see `run.ts`'s usage and `docs/bench.md`'s
// "Resuming a run" section), plus the analogous skip predicate `--judge-report`
// (`docs/bench.md`'s "Judge backfill" section) reuses. Kept in its own module —
// rather than inline in `run.ts` — because `run.ts` self-executes its `main()`
// on import (`process.exit(await main())` at the bottom), so nothing in it can
// be imported by a unit test without also running the whole harness. Everything
// here is a plain function over `Cell`/`CellResult` values: no filesystem, no
// subprocess, no LLM call — those live in `report.ts` (`readCellsJsonl`,
// `isStaleSchema`, `writeCellsJsonl`) and `review.ts`/`judge.ts` (`reviewDiff`,
// `judgeArtifacts`), which `run.ts` composes with this module's pure
// partitioning/predicate logic.

import type { AgentTelemetry } from './agent.ts'
import { type Cell, cellKey } from './matrix.ts'
import type { CellResult, RunMeta } from './report.ts'

/**
 * Why a cell that ran is not a result, or undefined when the outcome is the
 * model's own (an ordinary failure such as `error_max_turns` is a result and gets
 * scored). `infraFailure` decides first, whatever else the driver recorded: it
 * can stand beside a `resultSubtype` or a `crashed`, whose text then says what
 * went wrong. A crash with neither says nothing about the model either.
 */
export function skipReason(
  telemetry: Pick<AgentTelemetry, 'infraFailure' | 'crashed' | 'resultSubtype'>,
): string | undefined {
  const { infraFailure, crashed, resultSubtype } = telemetry
  if (infraFailure !== undefined) {
    return crashed === undefined ? `infra: ${infraFailure}` : `infra: ${infraFailure} (${crashed})`
  }
  return crashed !== undefined && resultSubtype === undefined
    ? `agent gave no result (${crashed})`
    : undefined
}

/**
 * One row per `cellKey`. `cells.jsonl` is append-only while a run is live, so a
 * resumed run leaves the old skipped row next to the newer one. A real result
 * beats a skipped row wherever either stands; otherwise the later row wins. Each
 * cell keeps the position of its first row.
 */
export function dedupeResults(rows: readonly CellResult[]): CellResult[] {
  const byKey = new Map<string, CellResult>()
  for (const row of rows) {
    const key = cellKey(row.cell)
    const kept = byKey.get(key)
    if (kept !== undefined && kept.skipped === undefined && row.skipped !== undefined) continue
    byKey.set(key, row)
  }
  return [...byKey.values()]
}

/** The cell counts of a report's `meta`, taken from the rows it holds. */
export function countCells(
  results: readonly CellResult[],
): Pick<RunMeta, 'totalCells' | 'ranCells' | 'skippedCells'> {
  const ranCells = results.filter((r) => r.skipped === undefined).length
  return { totalCells: results.length, ranCells, skippedCells: results.length - ranCells }
}

/** The `cellKey`s that already have a real result. A skipped row has none, so its cell runs again. */
export function completedCellKeys(existing: readonly CellResult[]): Set<string> {
  return new Set(existing.filter((r) => r.skipped === undefined).map((r) => cellKey(r.cell)))
}

export interface ResumePlan {
  /** Cells with no real result yet: missing from the loaded report, or skipped in it. */
  toRun: Cell[]
  /** Cells with a real result: left alone (never re-run, never re-scored mechanically). */
  alreadyComplete: Cell[]
}

/**
 * Split the FULL requested matrix (the same `expandMatrix` output a fresh run
 * would produce) into cells to run vs. cells already complete, by `cellKey` — which
 * includes the repeat index (`r1`/`r2`/…, see `matrix.ts`'s `cellKey`), so a
 * `--repeats 3` run resumes per-repeat, not per-scenario: repeat 1 and 2
 * already complete and repeat 3 missing correctly runs only the third.
 */
export function partitionResumeCells(
  cells: readonly Cell[],
  existing: readonly CellResult[],
): ResumePlan {
  const completed = completedCellKeys(existing)
  const toRun: Cell[] = []
  const alreadyComplete: Cell[] = []
  for (const cell of cells) {
    if (completed.has(cellKey(cell))) {
      alreadyComplete.push(cell)
    } else {
      toRun.push(cell)
    }
  }
  return { toRun, alreadyComplete }
}

/**
 * True when an already-complete cell needs the adversarial review stage
 * backfilled onto it: it was scored (not skipped, has `mechanical`) but
 * carries no `reviewDefects` yet — review was off, or failed, on the
 * original invocation. False for a cell that already has `reviewDefects` —
 * `--resume --review` must never re-review an already-reviewed cell.
 */
export function needsReviewBackfill(result: CellResult): boolean {
  return (
    result.skipped === undefined &&
    result.mechanical !== undefined &&
    result.mechanical.reviewDefects === undefined
  )
}

/**
 * True when a PAST run's cell needs its quality judge backfilled from a
 * persisted artifact snapshot: it ran (not skipped) but its `quality` came
 * back exactly `null` — judge disabled, every sample failed (e.g. DeepSeek's
 * HTTP 402 on this benchmark's first full run), or nothing was there to judge
 * at the time. `--judge-report` (`run.ts`) rebuilds the judge input from
 * `snapshots/<cellKey>.json` for exactly this set. False once a cell already
 * carries a real `QualityScore` (`quality` is an object, not `null`) — a cell
 * `--judge-report` must never re-judge — and false for a skipped cell (never
 * had a `quality` field to begin with, so `undefined !== null` excludes it
 * without a separate `skipped` check, but the explicit check documents the
 * intent rather than relying on that coincidence).
 */
export function needsJudgeBackfill(result: CellResult): boolean {
  return result.skipped === undefined && result.quality === null
}
