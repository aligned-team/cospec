import { describe, expect, test } from 'bun:test'

import { colorEnabled } from '../../../src/core/color.ts'

// Every input is injected: the result never depends on the runner's terminal or environment.
const envs = [
  ['NO_COLOR unset', {}],
  ["NO_COLOR=''", { NO_COLOR: '' }],
  ["NO_COLOR='1'", { NO_COLOR: '1' }],
] as const
const streams = [
  ['a terminal', { isTTY: true }],
  ['isTTY false', { isTTY: false }],
  ['isTTY undefined', {}],
] as const

describe('colorEnabled', () => {
  for (const noColor of [false, true])
    for (const [envName, env] of envs)
      for (const [streamName, stream] of streams) {
        const expected = !noColor && envName !== "NO_COLOR='1'" && streamName === 'a terminal'
        test(`--no-color ${noColor}, ${envName}, ${streamName} -> ${expected}`, () => {
          expect(colorEnabled(noColor, stream, env)).toBe(expected)
        })
      }
})
