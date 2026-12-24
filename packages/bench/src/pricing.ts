// Published list prices for the models the Codex CLI drives. `codex exec --json`
// reports tokens and no dollar figure, so these cells are priced here; Claude
// cells keep the Agent SDK's own `total_cost_usd`. Both are API list-price
// equivalents: nobody is billed them under a subscription login.
//
// USD per 1M tokens, Standard tier, requests of at most 272,000 input tokens
// (`codex.ts` caps the context window there, because a larger request is billed
// at a higher tier and the event stream cannot show which requests crossed).
// `cacheWrite` is the 30-minute cache lifetime. As of 2026-12-23, from:
//   https://developers.openai.com/api/docs/pricing.md
//   https://developers.openai.com/api/docs/models/gpt-6.3-astra.md
//   https://developers.openai.com/api/docs/models/gpt-6.2-sol.md
//   https://developers.openai.com/api/docs/models/gpt-6.1-terra.md
//   https://developers.openai.com/api/docs/models/gpt-6-luna.md

import type { BenchModel } from './matrix.ts'

export type CodexModel = Extract<BenchModel, `gpt-${string}`>

export interface ListPrice {
  input: number
  cachedInput: number
  cacheWrite: number
  output: number
}

export const LIST_PRICES_USD_PER_MTOK: Record<CodexModel, ListPrice> = {
  'gpt-6.3-astra': { input: 8, cachedInput: 0.4, cacheWrite: 10, output: 40 },
  'gpt-6.2-sol': { input: 2, cachedInput: 0.1, cacheWrite: 2.5, output: 10 },
  'gpt-6.1-terra': { input: 1, cachedInput: 0.05, cacheWrite: 1.25, output: 5 },
  'gpt-6-luna': { input: 0.1, cachedInput: 0.01, cacheWrite: 0.125, output: 0.5 },
}

/** Codex's own token counts, as its `turn.completed` event reports them. */
export interface CodexUsage {
  /** Every input token, cached and cache-write tokens INCLUDED. */
  inputTokens: number
  cachedInputTokens: number
  cacheWriteInputTokens: number
  /** Reasoning tokens included; they are billed as output. */
  outputTokens: number
}

/** List-price cost of a cell, or undefined (unknown, never 0) when it reported no usage. */
export function listPriceCostUsd(
  model: CodexModel,
  usage: CodexUsage | undefined,
): number | undefined {
  if (usage === undefined) return undefined
  const price = LIST_PRICES_USD_PER_MTOK[model]
  const plainInput = usage.inputTokens - usage.cachedInputTokens - usage.cacheWriteInputTokens
  return (
    (plainInput * price.input +
      usage.cachedInputTokens * price.cachedInput +
      usage.cacheWriteInputTokens * price.cacheWrite +
      usage.outputTokens * price.output) /
    1_000_000
  )
}
