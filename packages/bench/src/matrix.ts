// Matrix cell model + cartesian expansion + CLI argument parsing.
//
// A cell is one (scenario × arm × model × repeat). The full matrix is the
// cartesian product of the registered scenarios, both arms, all seven models,
// and `repeats` copies; CLI filters narrow each axis. `--smoke` collapses to the
// one cheap cell (ci scenario, haiku-5-5, cospec arm, one repeat).

export type Arm = 'cospec' | 'openspec'
/** The coding agent that drives a cell: Claude Code (Agent SDK) or the Codex CLI. */
export type AgentHarness = 'claude' | 'codex'
export type BenchModel =
  | 'claude-opus-5-6'
  | 'claude-sonnet-5-6'
  | 'claude-haiku-5-5'
  | 'gpt-6.3-astra'
  | 'gpt-6.2-sol'
  | 'gpt-6.1-terra'
  | 'gpt-6-luna'

export const ARMS: readonly Arm[] = ['cospec', 'openspec']
export const MODELS: readonly BenchModel[] = [
  'claude-opus-5-6',
  'claude-sonnet-5-6',
  'claude-haiku-5-5',
  'gpt-6.3-astra',
  'gpt-6.2-sol',
  'gpt-6.1-terra',
  'gpt-6-luna',
]

/** Which harness runs each model: `claude-*` through Claude Code, `gpt-*` through Codex. */
export const MODEL_HARNESS: Record<BenchModel, AgentHarness> = {
  'claude-opus-5-6': 'claude',
  'claude-sonnet-5-6': 'claude',
  'claude-haiku-5-5': 'claude',
  'gpt-6.3-astra': 'codex',
  'gpt-6.2-sol': 'codex',
  'gpt-6.1-terra': 'codex',
  'gpt-6-luna': 'codex',
}

/**
 * Per-model reasoning effort. The rule: each vendor's flagship (opus, astra)
 * runs `medium`, every other model runs `high`. It is always passed to the
 * harness explicitly, because a harness's own default differs per model. Keeping
 * effort tied to the model avoids a model×effort grid.
 */
export const MODEL_EFFORT: Record<BenchModel, string> = {
  'claude-opus-5-6': 'medium',
  'claude-sonnet-5-6': 'high',
  'claude-haiku-5-5': 'high',
  'gpt-6.3-astra': 'medium',
  'gpt-6.2-sol': 'high',
  'gpt-6.1-terra': 'high',
  'gpt-6-luna': 'high',
}

export interface Cell {
  scenarioId: string
  arm: Arm
  model: BenchModel
  repeat: number
}

export interface MatrixFilters {
  scenarios?: string[]
  arms?: Arm[]
  models?: BenchModel[]
  repeats: number
  /**
   * Cells run at once PER AGENT HARNESS, not in total: Claude Code and Codex
   * cells run in separate pools of this many workers each, since they bill
   * separate accounts with separate limits. A matrix with both harnesses
   * therefore runs up to twice this number of cells at once.
   */
  concurrency: number
  smoke: boolean
  /**
   * Include the opt-in `-hard` scenario variants (see `scenarios/index.ts`'s
   * `HARD_SCENARIOS`) in the DEFAULT (no `--scenario` filter) expansion. Off
   * by default — these are multi-file, larger-turn-budget fixtures, not part
   * of the standard matrix. An EXPLICIT `--scenario feat-hard` (etc.) always
   * resolves regardless of this flag, since `availableIds` includes every
   * registered id unconditionally — only the default "all ids" set is
   * hard-gated.
   */
  hard: boolean
  /** Run the adversarial review stage inline after scoring each cell (off by default; spawns extra agents). */
  review: boolean
  /**
   * Standalone review mode: review every cell of a PAST run from its persisted
   * diffs, without re-running any benchmark agent. When set, the harness reviews
   * `<reviewReport>` and rewrites its aggregate/summary instead of running the
   * matrix.
   */
  reviewReport?: string
  /**
   * Standalone judge-backfill mode: re-score every cell of a PAST run whose
   * `quality` came back null (judge disabled/failed at run time — see
   * `judge.ts`'s `judgeArtifacts` doc comment) from its persisted artifact
   * snapshot (`snapshots/<cellKey>.json`), without re-running any benchmark
   * agent. When set, the harness judges `<judgeReport>` and rewrites its
   * `cells.jsonl`/aggregate/summary instead of running the matrix. Mutually
   * exclusive with every cell-selecting flag, `--publish`, `--review-report`,
   * `--publish-from`, and `--resume` — its own standalone mode, like those two.
   */
  judgeReport?: string
  /**
   * After a matrix run completes, render the committed publish artifacts
   * (`packages/bench/RESULTS.md`, the README managed block) from the run's own
   * aggregate — see `src/publish.ts`. Off by default (publishing overwrites two
   * tracked repo files); ignored when `--publish-from` selects standalone mode.
   */
  publish: boolean
  /**
   * Standalone publish mode: re-render the committed publish artifacts from an
   * EXISTING report dir's `aggregate.json` (works with the merged-report layout,
   * e.g. `packages/bench/reports/2026-07-16-full-run-merged/`), without running
   * any cell. Mutually exclusive with every cell-selecting flag, `--publish`,
   * and `--review-report` (each is its own standalone mode; only one may run).
   */
  publishFrom?: string
  /**
   * Resume an interrupted run: reuse `<reportDir>` instead of creating a new
   * one, leave alone the cells with a real result in its `cells.jsonl` (matched
   * by `cellKey`, including the repeat index — see `cellKey`), run the missing
   * and the skipped ones, append to the same `cells.jsonl`, and at the end
   * rewrite it with one row per cell and regenerate `aggregate.json`/
   * `summary.md` over the FULL (old + new) set.
   * The caller passes the SAME axis flags (`--scenario`/`--arm`/`--model`/
   * `--repeats`/`--hard`) as the original run, so `expandMatrix` reproduces
   * the identical cell set and skip-matching lines up; `--review`/`--publish`
   * also compose normally (see `run.ts`). Mutually exclusive with the two
   * standalone modes, `--review-report` and `--publish-from` — resume runs
   * the matrix (or backfills review on it), neither of which those modes do.
   */
  resume?: string
}

function isArm(v: string): v is Arm {
  return (ARMS as readonly string[]).includes(v)
}

function isModel(v: string): v is BenchModel {
  return (MODELS as readonly string[]).includes(v)
}

/** Split a flag value on commas so `--arm cospec,openspec` and repeated flags both work. */
function splitValues(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/**
 * Parse `--scenario --arm --model --repeats --concurrency --smoke`. Flags accept
 * `--flag value` and `--flag=value`; multi-valued flags accumulate across
 * repetitions and comma-splits. Unknown flags throw so a typo does not silently
 * run the full (expensive) matrix.
 */
export function parseArgs(argv: readonly string[]): MatrixFilters {
  const scenarios: string[] = []
  const arms: Arm[] = []
  const models: BenchModel[] = []
  let repeats = 1
  let concurrency = 2
  let smoke = false
  let hard = false
  let review = false
  let reviewReport: string | undefined
  let publish = false
  let publishFrom: string | undefined
  let resume: string | undefined
  let judgeReport: string | undefined

  const tokens = [...argv]
  while (tokens.length > 0) {
    const token = tokens.shift()
    if (token === undefined) break
    if (token === '--') continue
    const eq = token.indexOf('=')
    const flag = eq === -1 ? token : token.slice(0, eq)
    const inlineValue = eq === -1 ? undefined : token.slice(eq + 1)
    const takeValue = (): string => {
      if (inlineValue !== undefined) return inlineValue
      const next = tokens.shift()
      if (next === undefined) throw new Error(`missing value for ${flag}`)
      return next
    }

    switch (flag) {
      case '--scenario':
        scenarios.push(...splitValues(takeValue()))
        break
      case '--arm':
        for (const v of splitValues(takeValue())) {
          if (!isArm(v)) throw new Error(`unknown arm: ${v} (expected cospec|openspec)`)
          arms.push(v)
        }
        break
      case '--model':
        for (const v of splitValues(takeValue())) {
          if (!isModel(v)) throw new Error(`unknown model: ${v} (expected ${MODELS.join('|')})`)
          models.push(v)
        }
        break
      case '--repeats':
        repeats = Number.parseInt(takeValue(), 10)
        if (!Number.isInteger(repeats) || repeats < 1) throw new Error('--repeats must be >= 1')
        break
      case '--concurrency':
        concurrency = Number.parseInt(takeValue(), 10)
        if (!Number.isInteger(concurrency) || concurrency < 1) {
          throw new Error('--concurrency must be >= 1')
        }
        break
      case '--smoke':
        smoke = true
        break
      case '--hard':
        hard = true
        break
      case '--review':
        review = true
        break
      case '--review-report':
        reviewReport = takeValue()
        break
      case '--publish':
        publish = true
        break
      case '--publish-from':
        publishFrom = takeValue()
        break
      case '--resume':
        resume = takeValue()
        break
      case '--judge-report':
        judgeReport = takeValue()
        break
      default:
        throw new Error(`unknown flag: ${flag}`)
    }
  }

  if (publishFrom !== undefined) {
    const cellSelecting =
      scenarios.length > 0 ||
      arms.length > 0 ||
      models.length > 0 ||
      smoke ||
      hard ||
      review ||
      resume !== undefined
    if (cellSelecting || publish) {
      throw new Error(
        '--publish-from is standalone: it re-renders a past report and cannot be combined with ' +
          'cell-selecting flags (--scenario/--arm/--model/--smoke/--hard/--review/--resume) or --publish',
      )
    }
    if (reviewReport !== undefined) {
      throw new Error('--publish-from cannot be combined with --review-report — choose one')
    }
    if (judgeReport !== undefined) {
      throw new Error('--publish-from cannot be combined with --judge-report — choose one')
    }
  }

  if (resume !== undefined) {
    if (reviewReport !== undefined) {
      throw new Error('--resume cannot be combined with --review-report — choose one')
    }
    if (publishFrom !== undefined) {
      throw new Error('--resume cannot be combined with --publish-from — choose one')
    }
    if (judgeReport !== undefined) {
      throw new Error('--resume cannot be combined with --judge-report — choose one')
    }
  }

  if (judgeReport !== undefined) {
    const cellSelecting =
      scenarios.length > 0 ||
      arms.length > 0 ||
      models.length > 0 ||
      smoke ||
      hard ||
      review ||
      resume !== undefined
    if (cellSelecting || publish) {
      throw new Error(
        '--judge-report is standalone: it re-judges a past report and cannot be combined with ' +
          'cell-selecting flags (--scenario/--arm/--model/--smoke/--hard/--review/--resume) or --publish',
      )
    }
    if (reviewReport !== undefined) {
      throw new Error('--judge-report cannot be combined with --review-report — choose one')
    }
    if (publishFrom !== undefined) {
      throw new Error('--judge-report cannot be combined with --publish-from — choose one')
    }
  }

  return {
    scenarios: scenarios.length > 0 ? scenarios : undefined,
    arms: arms.length > 0 ? arms : undefined,
    models: models.length > 0 ? models : undefined,
    repeats,
    concurrency,
    smoke,
    hard,
    review,
    reviewReport,
    publish,
    publishFrom,
    resume,
    judgeReport,
  }
}

/**
 * Expand the matrix over the available scenario ids. `--smoke` overrides every
 * axis to the single cheap cell. Otherwise each filter, when present, narrows
 * that axis; absent filters take the full axis — EXCEPT that the default
 * (no `--scenario` filter) axis excludes `-hard`-suffixed ids unless `--hard`
 * is set, so the opt-in hard variants (see `scenarios/index.ts`'s
 * `HARD_SCENARIOS`) never silently join the standard matrix. An EXPLICIT
 * `--scenario feat-hard` (etc.) always resolves regardless of `--hard`, since
 * it is matched directly against `availableIds`. Requested scenarios not in
 * `availableIds` are dropped (the caller reports them).
 */
export function expandMatrix(availableIds: readonly string[], filters: MatrixFilters): Cell[] {
  if (filters.smoke) {
    const scenarioId = availableIds.includes('ci') ? 'ci' : availableIds[0]
    if (scenarioId === undefined) return []
    return [{ scenarioId, arm: 'cospec', model: 'claude-haiku-5-5', repeat: 1 }]
  }

  const defaultIds = filters.hard
    ? availableIds
    : availableIds.filter((id) => !id.endsWith('-hard'))
  const scenarioIds = (filters.scenarios ?? defaultIds).filter((id) => availableIds.includes(id))
  const arms = filters.arms ?? ARMS
  const models = filters.models ?? MODELS

  const cells: Cell[] = []
  for (const scenarioId of scenarioIds) {
    for (const arm of arms) {
      for (const model of models) {
        for (let repeat = 1; repeat <= filters.repeats; repeat += 1) {
          cells.push({ scenarioId, arm, model, repeat })
        }
      }
    }
  }
  return cells
}

/** Stable, filesystem-safe key for a cell (used for JSONL rows and logs). */
export function cellKey(cell: Cell): string {
  return `${cell.scenarioId}__${cell.arm}__${cell.model}__r${cell.repeat}`
}
