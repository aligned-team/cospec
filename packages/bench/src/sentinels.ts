// Redaction-sentinel construction, shared by the live matrix runner (run.ts)
// and the standalone report tools (--review-report, --publish-from) that
// operate on a PAST run's persisted aggregate.json without re-running any
// agent. Split out of run.ts (which has a top-level `process.exit(...)` side
// effect on import) so both call sites can import it safely.

import { ALL_SCENARIOS } from '../scenarios/index.ts'
import type { Sentinels } from './redact.ts'

/** Fixture-unique refs embedded in scenario prompts, scrubbed from any report. */
export function scenarioSentinels(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const s of ALL_SCENARIOS) {
    for (const ref of s.prompt.match(/BENCH-[A-Z0-9-]+/g) ?? []) {
      out[`ref:${s.id}:${ref}`] = ref
    }
  }
  return out
}

/** Every credential a run may hold in its environment, by the name its redaction mark carries. */
const KEY_VARIABLES = {
  deepseekKey: 'DEEPSEEK_API_KEY',
  anthropicKey: 'ANTHROPIC_API_KEY',
  claudeOauthToken: 'CLAUDE_CODE_OAUTH_TOKEN',
  openaiKey: 'OPENAI_API_KEY',
  codexKey: 'CODEX_API_KEY',
  codexAccessToken: 'CODEX_ACCESS_TOKEN',
} as const

/** Sentinels for the redaction guard: fixture refs plus any API keys in the env. */
export function buildSentinels(): Sentinels {
  const out: Record<string, string> = scenarioSentinels()
  for (const [name, variable] of Object.entries(KEY_VARIABLES)) {
    const value = process.env[variable]
    if (value !== undefined && value.length > 0) out[name] = value
  }
  return out
}
