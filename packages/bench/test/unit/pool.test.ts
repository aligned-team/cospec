import { describe, expect, test } from 'bun:test'

import type { InfraFailure } from '../../src/agent.ts'
import { type AgentHarness, type Cell, cellKey, MODEL_HARNESS } from '../../src/matrix.ts'
import { formatCellStatus, groupByHarness, runHarnessPools } from '../../src/pool.ts'
import type { CellResult } from '../../src/report.ts'

const claude = (repeat: number): Cell => ({
  scenarioId: 'ci',
  arm: 'cospec',
  model: 'claude-haiku-5-5',
  repeat,
})
const codex = (repeat: number): Cell => ({ ...claude(repeat), model: 'gpt-6-luna' })

function ran(cell: Cell, infraFailure?: InfraFailure): CellResult {
  return {
    cell,
    scenarioId: cell.scenarioId,
    telemetry: { isError: infraFailure !== undefined, resultSubtype: 'success', infraFailure },
    ...(infraFailure === undefined ? {} : { skipped: `infra: ${infraFailure}` }),
  }
}

/** Run the pools over cells that finish only when the test says so. */
function start(cells: readonly Cell[], concurrency: number) {
  const inFlight = new Map<string, (result: CellResult) => void>()
  const started: Cell[] = []
  const recorded: { result: CellResult; index: number }[] = []
  const breaker: { harness: AgentHarness; remaining: number }[] = []
  const done = runHarnessPools({
    cells,
    concurrency,
    harnessCommit: 'c0ffee',
    runOne: (cell) => {
      started.push(cell)
      const { promise, resolve } = Promise.withResolvers<CellResult>()
      inFlight.set(cellKey(cell), resolve)
      return promise
    },
    onResult: async (result, index) => {
      recorded.push({ result, index })
    },
    onBreakerOpen: (harness, remaining) => {
      breaker.push({ harness, remaining })
    },
  })
  return {
    done,
    started,
    recorded,
    breaker,
    running: (harness: AgentHarness): number =>
      started.filter((c) => MODEL_HARNESS[c.model] === harness && inFlight.has(cellKey(c))).length,
    /** Finish one cell, then let the pools react: every queued microtask runs before a macrotask. */
    finish: async (cell: Cell, infraFailure?: InfraFailure): Promise<void> => {
      const resolve = inFlight.get(cellKey(cell))
      if (resolve === undefined) throw new Error(`${cellKey(cell)} is not in flight`)
      inFlight.delete(cellKey(cell))
      resolve(ran(cell, infraFailure))
      await new Promise<void>((r) => setImmediate(r))
    },
  }
}

describe('groupByHarness', () => {
  test('splits by harness, keeping order and the original index', () => {
    const queues = groupByHarness([codex(1), claude(1), codex(2)])
    expect(queues.get('codex')).toEqual([
      { cell: codex(1), index: 0 },
      { cell: codex(2), index: 2 },
    ])
    expect(queues.get('claude')).toEqual([{ cell: claude(1), index: 1 }])
  })
})

describe('runHarnessPools', () => {
  test('runs N cells per harness, both harnesses at once, and never more', async () => {
    const run = start(
      [1, 2, 3, 4].flatMap((n) => [claude(n), codex(n)]),
      2,
    )
    expect([run.running('claude'), run.running('codex')]).toEqual([2, 2])

    // One harness draining its queue takes no slot from, and gives none to, the other.
    for (const n of [1, 2, 3, 4]) {
      await run.finish(codex(n))
      expect(run.running('codex')).toBe(Math.min(2, 4 - n))
      expect(run.running('claude')).toBe(2)
    }
    for (const n of [1, 2, 3, 4]) {
      await run.finish(claude(n))
      expect(run.running('claude')).toBe(Math.min(2, 4 - n))
    }
    await run.done
    expect(run.breaker).toEqual([])
  })

  test('returns results in matrix order while reporting them in completion order', async () => {
    const cells = [claude(1), codex(1), claude(2)]
    const run = start(cells, 2)
    await run.finish(claude(2))
    await run.finish(codex(1))
    await run.finish(claude(1))
    expect((await run.done).map((r) => r.cell)).toEqual(cells)
    expect(run.recorded.map((r) => r.index)).toEqual([2, 1, 0])
  })

  test('a usage limit stops only its harness and lets the cells in flight finish', async () => {
    const cells = [codex(1), codex(2), codex(3), codex(4), claude(1), claude(2), claude(3)]
    const run = start(cells, 2)
    await run.finish(codex(1), 'usage_limit')
    expect(run.breaker).toEqual([{ harness: 'codex', remaining: 2 }])
    expect(run.running('codex')).toBe(1)

    await run.finish(codex(2))
    for (const n of [1, 2, 3]) await run.finish(claude(n))
    const results = await run.done

    expect(run.started).toEqual([codex(1), codex(2), claude(1), claude(2), claude(3)])
    expect(results.map((r) => r.skipped)).toEqual([
      'infra: usage_limit',
      undefined,
      'not attempted: codex usage limit',
      'not attempted: codex usage limit',
      undefined,
      undefined,
      undefined,
    ])
    // Every cell is recorded once, attempted or not, so the JSONL has a row for each.
    expect(run.recorded.map((r) => r.index).toSorted((a, b) => a - b)).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ])
  })

  test('records the harness commit on every row, attempted or not', async () => {
    const run = start([claude(1), claude(2)], 1)
    await run.finish(claude(1), 'usage_limit')
    const results = await run.done
    expect(results.map((r) => r.harnessCommit)).toEqual(['c0ffee', 'c0ffee'])
    expect(run.recorded.map((r) => r.result.harnessCommit)).toEqual(['c0ffee', 'c0ffee'])
  })

  test('a second usage limit from a cell in flight does not open the breaker again', async () => {
    const run = start([claude(1), claude(2), claude(3)], 2)
    await run.finish(claude(1), 'usage_limit')
    await run.finish(claude(2), 'usage_limit')
    await run.done
    expect(run.breaker).toEqual([{ harness: 'claude', remaining: 1 }])
  })

  test('any other infrastructure failure keeps the harness running', async () => {
    const run = start([codex(1), codex(2)], 1)
    await run.finish(codex(1), 'rate_limit')
    expect(run.running('codex')).toBe(1)
    await run.finish(codex(2))
    await run.done
    expect(run.breaker).toEqual([])
  })

  test('no cells is an empty result', async () => {
    expect(await start([], 2).done).toEqual([])
  })
})

describe('formatCellStatus', () => {
  test('names the harness, the cell and the outcome', () => {
    expect(formatCellStatus(ran(codex(1)))).toBe(
      'codex ci__cospec__gpt-6-luna__r1 — done (success)',
    )
  })

  test('gives the reason for a skip', () => {
    expect(formatCellStatus(ran(claude(1), 'usage_limit'))).toBe(
      'claude ci__cospec__claude-haiku-5-5__r1 — SKIP (infra: usage_limit)',
    )
  })
})
