import { afterEach, describe, expect, test } from 'bun:test'

import { buildSentinels } from '../../src/sentinels.ts'

const VARIABLES = {
  DEEPSEEK_API_KEY: 'deepseekKey',
  ANTHROPIC_API_KEY: 'anthropicKey',
  OPENAI_API_KEY: 'openaiKey',
  CODEX_API_KEY: 'codexKey',
  CODEX_ACCESS_TOKEN: 'codexAccessToken',
} as const

const before = Object.keys(VARIABLES).map((name) => [name, process.env[name]] as const)

afterEach(() => {
  for (const [name, value] of before) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

describe('buildSentinels', () => {
  test.each(Object.entries(VARIABLES))('redacts the value of %s', (variable, label) => {
    process.env[variable] = `value-of-${variable}`
    expect(buildSentinels()[label]).toBe(`value-of-${variable}`)
  })

  test('an unset or empty key is no sentinel', () => {
    delete process.env['OPENAI_API_KEY']
    process.env['CODEX_API_KEY'] = ''
    expect(buildSentinels()).not.toHaveProperty('openaiKey')
    expect(buildSentinels()).not.toHaveProperty('codexKey')
  })
})
