// Scheduling for a matrix run: one worker pool per agent harness, and the
// breaker that stops a harness once its account hits a usage limit. Kept out of
// `run.ts` for the reason `resume.ts` gives: importing `run.ts` runs the bench.

import { type AgentHarness, type Cell, cellKey, MODEL_HARNESS } from './matrix.ts'
import type { CellResult } from './report.ts'

export interface IndexedCell {
  cell: Cell
  /** Position in the list handed to `runHarnessPools`, which is also its slot in the results. */
  index: number
}

/** Split cells into one queue per harness, each keeping the original order. */
export function groupByHarness(cells: readonly Cell[]): Map<AgentHarness, IndexedCell[]> {
  const queues = new Map<AgentHarness, IndexedCell[]>()
  for (const [index, cell] of cells.entries()) {
    const harness = MODEL_HARNESS[cell.model]
    const queue = queues.get(harness)
    if (queue === undefined) queues.set(harness, [{ cell, index }])
    else queue.push({ cell, index })
  }
  return queues
}

/** The row recorded for a cell the breaker kept from starting. */
export function notAttemptedResult(cell: Cell): CellResult {
  return {
    cell,
    scenarioId: cell.scenarioId,
    skipped: `not attempted: ${MODEL_HARNESS[cell.model]} usage limit`,
  }
}

export interface HarnessPoolOptions {
  cells: readonly Cell[]
  /** Workers per harness, not in total: the harnesses bill separate accounts with separate limits. */
  concurrency: number
  /** Recorded on every result: the harness commit this run is at. */
  harnessCommit: string
  runOne: (cell: Cell) => Promise<CellResult>
  /** Called once per cell as its result arrives (completion order), attempted or not. */
  onResult: (result: CellResult, index: number) => Promise<void>
  /** Called once per harness, when its first usage limit stops `remaining` queued cells. */
  onBreakerOpen: (harness: AgentHarness, remaining: number) => void
}

/**
 * Run every cell, each harness in its own pool, all pools at once. After a cell
 * reports a usage limit its harness starts no more cells: cells already in
 * flight finish, and the queued ones are recorded as not attempted. Results come
 * back in the order of `cells`.
 */
export async function runHarnessPools(options: HarnessPoolOptions): Promise<CellResult[]> {
  const { cells, concurrency, harnessCommit, runOne, onResult, onBreakerOpen } = options
  const results: CellResult[] = Array.from({ length: cells.length })

  const runQueue = async (harness: AgentHarness, queue: readonly IndexedCell[]): Promise<void> => {
    let next = 0
    let open = false
    const worker = async (): Promise<void> => {
      for (;;) {
        const item = queue[next]
        if (item === undefined) return
        next += 1
        const outcome = open ? notAttemptedResult(item.cell) : await runOne(item.cell)
        const result = { ...outcome, harnessCommit }
        if (!open && result.telemetry?.infraFailure === 'usage_limit') {
          open = true
          onBreakerOpen(harness, queue.length - next)
        }
        results[item.index] = result
        await onResult(result, item.index)
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()))
  }

  await Promise.all([...groupByHarness(cells)].map(([harness, queue]) => runQueue(harness, queue)))
  return results
}

/** One cell's log text: its harness, its key, and how it ended (with the reason for a skip). */
export function formatCellStatus(result: CellResult): string {
  const status =
    result.skipped !== undefined
      ? `SKIP (${result.skipped})`
      : `done (${result.telemetry?.resultSubtype ?? 'no-result'})`
  return `${MODEL_HARNESS[result.cell.model]} ${cellKey(result.cell)} — ${status}`
}
