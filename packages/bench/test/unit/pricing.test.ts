import { describe, expect, test } from 'bun:test'

import { MODEL_HARNESS, MODELS } from '../../src/matrix.ts'
import { LIST_PRICES_USD_PER_MTOK, listPriceCostUsd } from '../../src/pricing.ts'

// Expected figures are worked out by hand from the published rates, never by
// repeating the formula: one million of each kind of token costs its listed rate.
const ONE_MILLION_OF_EACH = {
  inputTokens: 3_000_000,
  cachedInputTokens: 1_000_000,
  cacheWriteInputTokens: 1_000_000,
  outputTokens: 1_000_000,
}

describe('listPriceCostUsd', () => {
  test.each([
    ['gpt-6.3-astra', 58.4], // 8 + 0.40 + 10 + 40
    ['gpt-6.2-sol', 14.6], // 2 + 0.10 + 2.50 + 10
    ['gpt-6.1-terra', 7.3], // 1 + 0.05 + 1.25 + 5
    ['gpt-6-luna', 0.735], // 0.10 + 0.01 + 0.125 + 0.50
  ] as const)('%s: a million tokens of each kind', (model, expected) => {
    expect(listPriceCostUsd(model, ONE_MILLION_OF_EACH)).toBeCloseTo(expected, 10)
  })

  test('a recorded luna run', () => {
    // 1,996 plain at 0.10, 38,564 cached at 0.01, 701 output at 0.50, per million:
    // 0.0001996 + 0.00038564 + 0.0003505
    const cost = listPriceCostUsd('gpt-6-luna', {
      inputTokens: 40_560,
      cachedInputTokens: 38_564,
      cacheWriteInputTokens: 0,
      outputTokens: 701,
    })
    expect(cost).toBeCloseTo(0.00093574, 12)
  })

  test('cached input is charged at the cached rate only, not twice', () => {
    const cost = listPriceCostUsd('gpt-6.3-astra', {
      inputTokens: 1_000_000,
      cachedInputTokens: 1_000_000,
      cacheWriteInputTokens: 0,
      outputTokens: 0,
    })
    expect(cost).toBeCloseTo(0.4, 12)
  })

  test('zero usage costs 0, missing usage has no cost', () => {
    const zero = {
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteInputTokens: 0,
      outputTokens: 0,
    }
    expect(listPriceCostUsd('gpt-6.2-sol', zero)).toBe(0)
    expect(listPriceCostUsd('gpt-6.2-sol', undefined)).toBeUndefined()
  })

  test('every Codex-driven model has a price', () => {
    expect(Object.keys(LIST_PRICES_USD_PER_MTOK).toSorted()).toEqual(
      MODELS.filter((model) => MODEL_HARNESS[model] === 'codex').toSorted(),
    )
  })
})
