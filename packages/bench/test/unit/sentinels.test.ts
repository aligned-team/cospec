import { afterEach, describe, expect, test } from 'bun:test'

import { assertRedacted } from '../../src/redact.ts'
import { buildSentinels } from '../../src/sentinels.ts'

const VARIABLES = {
  DEEPSEEK_API_KEY: 'deepseekKey',
  ANTHROPIC_API_KEY: 'anthropicKey',
  CLAUDE_CODE_OAUTH_TOKEN: 'claudeOauthToken',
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

  test.each(Object.entries(VARIABLES))(
    'refuses a report holding the value of %s',
    (variable, label) => {
      process.env[variable] = `value-of-${variable}`
      const report = { cells: [{ telemetry: { crashed: `rejected value-of-${variable}` } }] }
      expect(() => assertRedacted(report, buildSentinels())).toThrow(`report leaks: ${label}`)
    },
  )

  test('an unset or empty key is no sentinel', () => {
    delete process.env['OPENAI_API_KEY']
    process.env['CODEX_API_KEY'] = ''
    expect(buildSentinels()).not.toHaveProperty('openaiKey')
    expect(buildSentinels()).not.toHaveProperty('codexKey')
  })
})
