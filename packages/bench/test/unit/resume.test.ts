import { describe, expect, test } from 'bun:test'

import type { AgentTelemetry, InfraFailure } from '../../src/agent.ts'
import { type Cell, expandMatrix, type MatrixFilters } from '../../src/matrix.ts'
import type { MechanicalMetrics } from '../../src/mechanical.ts'
import type { CellResult } from '../../src/report.ts'
import {
  completedCellKeys,
  countCells,
  dedupeResults,
  needsJudgeBackfill,
  needsReviewBackfill,
  partitionResumeCells,
  skipReason,
} from '../../src/resume.ts'

function cell(overrides: Partial<Cell> = {}): Cell {
  return { scenarioId: 'ci', arm: 'cospec', model: 'claude-sonnet-5-6', repeat: 1, ...overrides }
}

function result(overrides: Partial<CellResult> = {}): CellResult {
  return { cell: cell(), scenarioId: 'ci', ...overrides }
}

function telemetry(overrides: Partial<AgentTelemetry> = {}): AgentTelemetry {
  return {
    isError: false,
    durationMs: 1000,
    totalCostUsd: 0.01,
    usage: {
      inputTokens: 100,
      outputTokens: 50,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    },
    ...overrides,
  }
}

function mechanical(overrides: Partial<MechanicalMetrics> = {}): MechanicalMetrics {
  return {
    changeProduced: true,
    changeArchived: false,
    armNativeValidatePass: true,
    schemaConformance: { errors: 0, warnings: 0, byRule: {} },
    artifactFiles: ['proposal.md'],
    forbiddenArtifacts: [],
    missingRequiredArtifacts: [],
    tasksAllChecked: true,
    taskCompleted: true,
    hiddenTests: null,
    plantedBugCaught: null,
    ...overrides,
  }
}

function filters(overrides: Partial<MatrixFilters> = {}): MatrixFilters {
  return {
    repeats: 1,
    concurrency: 2,
    smoke: false,
    hard: false,
    review: false,
    publish: false,
    ...overrides,
  }
}

describe('completedCellKeys', () => {
  test('collects the cellKey of every row with a real result, leaving skipped rows out', () => {
    const keys = completedCellKeys([
      result({ cell: cell({ scenarioId: 'ci' }) }),
      result({ cell: cell({ scenarioId: 'feat' }), skipped: 'agent did not start' }),
    ])
    expect(keys).toEqual(new Set(['ci__cospec__claude-sonnet-5-6__r1']))
  })
})

describe('skipReason', () => {
  const kinds: InfraFailure[] = [
    'usage_limit',
    'rate_limit',
    'auth',
    'rerouted',
    'config',
    'overloaded',
  ]
  test.each(kinds)('%s is a skip that names the kind', (kind) => {
    const failed = telemetry({ isError: true, infraFailure: kind })
    expect(skipReason(failed)).toBe(`infra: ${kind}`)
    // Drivers also set it beside a result, and beside a crash that says more.
    expect(skipReason({ ...failed, resultSubtype: 'success' })).toBe(`infra: ${kind}`)
    expect(skipReason({ ...failed, crashed: 'CODEX_HOME is not set' })).toBe(
      `infra: ${kind} (CODEX_HOME is not set)`,
    )
  })

  test('a crash with no result is a skip; one after a result is not', () => {
    const crashed = telemetry({ isError: true, crashed: 'exited 1' })
    expect(skipReason(crashed)).toBe('agent gave no result (exited 1)')
    expect(skipReason({ ...crashed, resultSubtype: 'error_max_turns' })).toBeUndefined()
  })

  test("the agent's own failure is a result, not a skip", () => {
    expect(
      skipReason(telemetry({ isError: true, resultSubtype: 'error_max_turns' })),
    ).toBeUndefined()
    expect(skipReason(telemetry({ resultSubtype: 'success' }))).toBeUndefined()
  })
})

describe('dedupeResults', () => {
  const feat = cell({ scenarioId: 'feat' })

  test('a real result replaces the skipped row before it, in the same position', () => {
    const real = result({ telemetry: telemetry() })
    const other = result({ cell: feat, scenarioId: 'feat' })
    const rows = dedupeResults([result({ skipped: 'infra: usage_limit' }), other, real])
    expect(rows).toEqual([real, other])
  })

  test('a real result is kept over a skipped row after it', () => {
    const real = result({ telemetry: telemetry() })
    expect(dedupeResults([real, result({ skipped: 'infra: auth' })])).toEqual([real])
  })

  test('between two rows of the same standing the later wins', () => {
    const newer = result({ telemetry: telemetry({ durationMs: 2 }) })
    expect(dedupeResults([result({ telemetry: telemetry({ durationMs: 1 }) }), newer])).toEqual([
      newer,
    ])
    const newerSkip = result({ skipped: 'not attempted: claude usage limit' })
    expect(dedupeResults([result({ skipped: 'infra: usage_limit' }), newerSkip])).toEqual([
      newerSkip,
    ])
  })

  test('repeats, arms and models of one scenario are different cells', () => {
    const rows = [
      result(),
      result({ cell: cell({ repeat: 2 }) }),
      result({ cell: cell({ arm: 'openspec' }) }),
      result({ cell: cell({ model: 'gpt-6-luna' }) }),
    ]
    expect(dedupeResults(rows)).toEqual(rows)
  })
})

describe('countCells', () => {
  test('counts the rows of a deduped set, so ran and skipped always add up to the total', () => {
    const rows = dedupeResults([
      result({ skipped: 'infra: usage_limit' }),
      result({ cell: cell({ repeat: 2 }), skipped: 'infra: usage_limit' }),
      result({ telemetry: telemetry() }),
    ])
    expect(countCells(rows)).toEqual({ totalCells: 2, ranCells: 1, skippedCells: 1 })
  })
})

describe('partitionResumeCells', () => {
  test('skips a fixture cells.jsonl subset and runs only the missing cells', () => {
    // Mirrors the real partial run this task dry-verified against: a full
    // (scenario × arm × model × repeat) matrix where some (scenarioId, arm,
    // model) combinations completed every repeat and others are entirely
    // missing.
    const scenarios = ['build', 'feat', 'fix']
    const cells = expandMatrix(
      scenarios,
      filters({ repeats: 3, arms: ['cospec', 'openspec'], models: ['claude-sonnet-5-6'] }),
    )
    expect(cells).toHaveLength(scenarios.length * 2 * 3)

    // 'build' finished completely; 'feat' and 'fix' never started.
    const existing = expandMatrix(['build'], filters({ repeats: 3, arms: ['cospec', 'openspec'] }))
      .filter((c) => c.model === 'claude-sonnet-5-6')
      .map((c) => result({ cell: c }))

    const { toRun, alreadyComplete } = partitionResumeCells(cells, existing)
    expect(alreadyComplete).toHaveLength(6) // build × 2 arms × 3 repeats
    expect(toRun).toHaveLength(12) // feat + fix × 2 arms × 3 repeats
    expect(new Set(alreadyComplete.map((c) => c.scenarioId))).toEqual(new Set(['build']))
    expect(new Set(toRun.map((c) => c.scenarioId))).toEqual(new Set(['feat', 'fix']))
  })

  test('repeat identity: a partial run of one repeat resumes only the missing repeat, not the whole scenario', () => {
    const cells = expandMatrix(
      ['ci'],
      filters({ repeats: 3, arms: ['cospec'], models: ['claude-sonnet-5-6'] }),
    )
    const existing = [result({ cell: cell({ repeat: 1 }) }), result({ cell: cell({ repeat: 2 }) })]
    const { toRun, alreadyComplete } = partitionResumeCells(cells, existing)
    expect(alreadyComplete.map((c) => c.repeat)).toEqual([1, 2])
    expect(toRun.map((c) => c.repeat)).toEqual([3])
  })

  test('a skipped cell runs again and the merged rows hold one result per cell', () => {
    const cells = expandMatrix(
      ['ci'],
      filters({ repeats: 3, arms: ['cospec'], models: ['claude-sonnet-5-6'] }),
    )
    const finished = result({ telemetry: telemetry({ durationMs: 7 }) })
    const existing = [
      finished,
      result({ cell: cell({ repeat: 2 }), skipped: 'infra: usage_limit' }),
      result({ cell: cell({ repeat: 3 }), skipped: 'not attempted: claude usage limit' }),
    ]
    const { toRun, alreadyComplete } = partitionResumeCells(cells, existing)
    expect(alreadyComplete.map((c) => c.repeat)).toEqual([1])
    expect(toRun.map((c) => c.repeat)).toEqual([2, 3])

    const fresh = toRun.map((c) => result({ cell: c, telemetry: telemetry() }))
    const merged = dedupeResults([...existing, ...fresh])
    expect(merged).toEqual([finished, ...fresh])
  })

  test('a kept row keeps the harness commit it ran at, or its lack of one', () => {
    const cells = expandMatrix(
      ['ci'],
      filters({ repeats: 3, arms: ['cospec'], models: ['claude-sonnet-5-6'] }),
    )
    const existing = [
      result(),
      result({ cell: cell({ repeat: 2 }), harnessCommit: 'old' }),
      result({ cell: cell({ repeat: 3 }), harnessCommit: 'old', skipped: 'infra: auth' }),
    ]
    const { toRun } = partitionResumeCells(cells, existing)
    const fresh = toRun.map((c) => result({ cell: c, harnessCommit: 'new' }))
    const merged = dedupeResults([...existing, ...fresh])
    expect(merged.map((r) => r.harnessCommit)).toEqual([undefined, 'old', 'new'])
  })

  test('an empty existing set runs the full matrix (equivalent to a fresh run)', () => {
    const cells = expandMatrix(['ci', 'feat'], filters())
    const { toRun, alreadyComplete } = partitionResumeCells(cells, [])
    expect(toRun).toEqual(cells)
    expect(alreadyComplete).toEqual([])
  })

  test('every cell already complete runs nothing', () => {
    const cells = expandMatrix(['ci'], filters({ arms: ['cospec'] }))
    const existing = cells.map((c) => result({ cell: c }))
    const { toRun, alreadyComplete } = partitionResumeCells(cells, existing)
    expect(toRun).toEqual([])
    expect(alreadyComplete).toEqual(cells)
  })
})

describe('needsReviewBackfill', () => {
  test('true for a scored cell with no reviewDefects yet', () => {
    expect(needsReviewBackfill(result({ telemetry: telemetry(), mechanical: mechanical() }))).toBe(
      true,
    )
  })

  test('false once reviewDefects is already populated — never re-reviews a reviewed cell', () => {
    const reviewed = result({
      telemetry: telemetry(),
      mechanical: mechanical({ reviewDefects: { found: 1, confirmed: 0 } }),
    })
    expect(needsReviewBackfill(reviewed)).toBe(false)
  })

  test('false for a skipped cell (nothing was scored to review)', () => {
    expect(needsReviewBackfill(result({ skipped: 'agent did not start' }))).toBe(false)
  })

  test('false for a cell with no mechanical metrics at all', () => {
    expect(needsReviewBackfill(result())).toBe(false)
  })
})

describe('needsJudgeBackfill', () => {
  // The `--judge-report` skip-logic predicate: a cell is a backfill candidate
  // exactly when it ran and its quality is exactly `null` (judge disabled,
  // every sample failed, or nothing was there to judge at run time).

  test('true for a ran cell whose quality is exactly null', () => {
    expect(
      needsJudgeBackfill(
        result({ telemetry: telemetry(), mechanical: mechanical(), quality: null }),
      ),
    ).toBe(true)
  })

  test('true even when a judgeError diagnostic accompanies the null quality', () => {
    expect(
      needsJudgeBackfill(
        result({
          telemetry: telemetry(),
          mechanical: mechanical(),
          quality: null,
          judgeError: '3 sample(s) failed: http 402 x3',
        }),
      ),
    ).toBe(true)
  })

  test('false once a cell already carries a real quality score — never re-judges', () => {
    const scored = result({
      telemetry: telemetry(),
      mechanical: mechanical(),
      quality: {
        completeness: 3,
        internalConsistency: 3,
        ambiguity: 3,
        verifiability: 3,
        traceability: 3,
        overall: 3,
        samples: 3,
      },
    })
    expect(needsJudgeBackfill(scored)).toBe(false)
  })

  test('false for a skipped cell (never had a quality field to begin with)', () => {
    expect(needsJudgeBackfill(result({ skipped: 'agent did not start' }))).toBe(false)
  })

  test('false when quality is undefined (the judge was never even attempted for this row)', () => {
    expect(needsJudgeBackfill(result({ telemetry: telemetry(), mechanical: mechanical() }))).toBe(
      false,
    )
  })
})
