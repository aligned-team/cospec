import { describe, expect, test } from 'bun:test'

import { verificationRules } from '../../../src/core/rules/verification.ts'
import { cospecSchema, makeChange, rules } from './helpers.ts'

const strict = { strict: true, projectLayers: { layers: [] } }
const lax = { strict: false, projectLayers: { layers: [] } }

/** A proposal.md whose ## Surfaces block checks the given flags. */
function proposalWithSurfaces(...flags: string[]): string {
  const lines = [
    '## Why',
    'because',
    '',
    '## Surfaces',
    '',
    ...['interactive', 'deploy', 'integration', 'agent-behavior'].map(
      (f) => `- [${flags.includes(f) ? 'x' : ' '}] ${f} — desc`,
    ),
  ]
  return lines.join('\n')
}

describe('verification/missing', () => {
  test('fires when the file is absent for a type that gates on it', () => {
    const issues = verificationRules(makeChange(), cospecSchema('feat'), strict)
    expect(rules(issues)).toContain('verification/missing')
  })

  test('does not fire for an optional (soft-promotable) type with no file', () => {
    const issues = verificationRules(makeChange(), cospecSchema('build'), strict)
    expect(rules(issues)).not.toContain('verification/missing')
  })
})

describe('verification/structure', () => {
  test('fires when there are no groups', () => {
    const issues = verificationRules(
      makeChange({ verificationText: 'no groups here' }),
      cospecSchema('feat'),
      lax,
    )
    expect(rules(issues)).toContain('verification/structure')
  })

  test('fires when a group has no rows', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. Behavior\n\n## 2. Other\n- [ ] 2.1 @e2e go -> ok' }),
      cospecSchema('feat'),
      lax,
    )
    expect(rules(issues)).toContain('verification/structure')
  })
})

describe('grammar and vocabulary rules', () => {
  const feat = cospecSchema('feat')

  test('verification/row-grammar for a malformed row', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. G\n- [ ] 1.1 @e2e no arrow here' }),
      feat,
      lax,
    )
    expect(rules(issues)).toContain('verification/row-grammar')
  })

  test('verification/layer-unknown for an out-of-vocabulary layer', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. G [critical]\n- [ ] 1.1 @smoke run -> pass' }),
      feat,
      lax,
    )
    expect(rules(issues)).toContain('verification/layer-unknown')
  })

  test('a project-extended layer is accepted', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. G [critical]\n- [ ] 1.1 @smoke run -> pass' }),
      feat,
      { strict: false, projectLayers: { layers: ['smoke'] } },
    )
    expect(rules(issues)).not.toContain('verification/layer-unknown')
  })

  test('an unreadable config fails the ledger once on the real cause, never layer-unknown', () => {
    const unreadable = 'openspec/config.yaml (EISDIR: illegal operation on a directory, read)'
    const issues = verificationRules(
      makeChange({
        verificationText:
          '## 1. G [critical]\n- [ ] 1.1 @smoke run -> pass\n- [ ] 1.2 @unit run -> pass',
      }),
      feat,
      { strict: false, projectLayers: { layers: [], unreadable } },
    )
    expect(rules(issues)).not.toContain('verification/layer-unknown')
    const found = issues.filter((i) => i.rule === 'verification/config-unreadable')
    expect(found).toHaveLength(1)
    expect(found[0]?.level).toBe('ERROR')
    expect(found[0]?.message).toBe(
      `the project's verification.layers are unknown: ${unreadable} could not be read or parsed`,
    )
  })

  // A core layer needs no config, and the binary's archive (which has no ledger) carries on under
  // a broken one, so a ledger of core-layer rows is judged without it.
  test('an unreadable config fails a ledger only where a row is outside the core layers', () => {
    const unreadable = 'openspec/config.yaml (EISDIR: illegal operation on a directory, read)'
    const projectLayers = { layers: [], unreadable }
    const core = verificationRules(
      makeChange({
        verificationText:
          '## 1. G [critical]\n- [x] 1.1 @integration run -> pass\n- [ ] 1.2 @manual look -> seen',
      }),
      feat,
      { strict: false, projectLayers },
    )
    expect(rules(core)).toEqual([])
    const mixed = verificationRules(
      makeChange({
        verificationText:
          '## 1. G [critical]\n- [x] 1.1 @integration run -> pass\n- [x] 1.2 @uat try -> ok',
      }),
      feat,
      { strict: false, projectLayers },
    )
    expect(rules(mixed)).toEqual(['verification/config-unreadable'])
  })

  test('a readable config raises no config-unreadable', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. G [critical]\n- [ ] 1.1 @unit run -> pass' }),
      feat,
      lax,
    )
    expect(rules(issues)).not.toContain('verification/config-unreadable')
  })

  test('the layer-unknown hint names the declared layers, and is unchanged with none', () => {
    const change = makeChange({
      verificationText: '## 1. G [critical]\n- [ ] 1.1 @smoke run -> pass',
    })
    const hintOf = (layers: readonly string[]): string | undefined =>
      verificationRules(change, feat, { strict: false, projectLayers: { layers } }).find(
        (i) => i.rule === 'verification/layer-unknown',
      )?.hint
    expect(hintOf([])).toBe(
      'core layers: @unit @integration @e2e @manual @runtime @regression @equivalence @benchmark @eval — extend via openspec/config.yaml verification.layers',
    )
    expect(hintOf(['uat', 'staging'])).toBe(
      'core layers: @unit @integration @e2e @manual @runtime @regression @equivalence @benchmark @eval; project layers: @uat @staging — extend via openspec/config.yaml verification.layers',
    )
  })

  test('verification/owner-unknown for a bad owner token', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. G [critical]\n- [ ] 1.1 @e2e (bot) run -> pass' }),
      feat,
      lax,
    )
    expect(rules(issues)).toContain('verification/owner-unknown')
  })

  test('verification/evidence-required for a checked row with an empty result', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. G [critical]\n- [x] 1.1 @e2e run -> ' }),
      feat,
      lax,
    )
    expect(rules(issues)).toContain('verification/evidence-required')
  })

  test('verification/deferred-reason for a deferred row with no reason', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. G [critical]\n- [~] 1.1 @e2e run -> ok but no defer' }),
      feat,
      lax,
    )
    expect(rules(issues)).toContain('verification/deferred-reason')
  })

  test('a deferred row with a reason passes', () => {
    const issues = verificationRules(
      makeChange({
        verificationText:
          '## 1. G [critical]\n- [~] 1.1 @e2e run -> defer: superseded by upstream fix',
      }),
      feat,
      lax,
    )
    expect(rules(issues)).not.toContain('verification/deferred-reason')
  })
})

describe('per-type required-row facts', () => {
  test('feat: a [critical] group with only @unit fires critical-real-layer', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. Core [critical]\n- [ ] 1.1 @unit run -> pass' }),
      cospecSchema('feat'),
      lax,
    )
    expect(rules(issues)).toContain('verification/critical-real-layer')
  })

  test('feat: a [critical] group with an @e2e row passes', () => {
    const issues = verificationRules(
      makeChange({
        verificationText:
          '## 1. Core [critical]\n- [ ] 1.1 @unit run -> pass\n- [ ] 1.2 @e2e drive -> ok',
      }),
      cospecSchema('feat'),
      lax,
    )
    expect(rules(issues)).not.toContain('verification/critical-real-layer')
  })

  test('fix: no @regression row fires reproduces-bug', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. G\n- [ ] 1.1 @unit run -> pass' }),
      cospecSchema('fix'),
      lax,
    )
    expect(rules(issues)).toContain('verification/reproduces-bug')
  })

  test('fix: a @regression row satisfies reproduces-bug', () => {
    const issues = verificationRules(
      makeChange({
        verificationText: '## 1. G\n- [ ] 1.1 @regression fails before, passes after -> green',
      }),
      cospecSchema('fix'),
      lax,
    )
    expect(rules(issues)).not.toContain('verification/reproduces-bug')
  })

  test('perf: a ledger without an @equivalence row fires equivalence', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. G\n- [ ] 1.1 @benchmark measure -> 2x faster' }),
      cospecSchema('perf'),
      lax,
    )
    expect(rules(issues)).toContain('verification/equivalence')
  })

  test('perf: an @equivalence row alone satisfies the rule, no @benchmark row needed', () => {
    const issues = verificationRules(
      makeChange({
        verificationText: '## 1. G\n- [ ] 1.1 @equivalence suite -> unchanged',
      }),
      cospecSchema('perf'),
      strict,
    )
    expect(rules(issues)).not.toContain('verification/equivalence')
  })

  test('perf: an @equivalence row alongside a @benchmark row still passes', () => {
    const issues = verificationRules(
      makeChange({
        verificationText:
          '## 1. G\n- [ ] 1.1 @benchmark measure -> 2x\n- [ ] 1.2 @equivalence suite -> unchanged',
      }),
      cospecSchema('perf'),
      strict,
    )
    expect(rules(issues)).not.toContain('verification/equivalence')
  })

  test('refactor: no @equivalence row fires invariant', () => {
    const issues = verificationRules(
      makeChange({ verificationText: '## 1. G\n- [ ] 1.1 @unit run -> pass' }),
      cospecSchema('refactor'),
      lax,
    )
    expect(rules(issues)).toContain('verification/invariant')
  })
})

describe('surface-driven rules', () => {
  test('interactive flag without a @manual/@e2e row fires interactive-required', () => {
    const issues = verificationRules(
      makeChange({
        proposalText: proposalWithSurfaces('interactive'),
        verificationText: '## 1. G [critical]\n- [ ] 1.1 @integration run -> ok',
      }),
      cospecSchema('feat'),
      lax,
    )
    expect(rules(issues)).toContain('verification/interactive-required')
  })

  test('interactive flag with an @manual row passes', () => {
    const issues = verificationRules(
      makeChange({
        proposalText: proposalWithSurfaces('interactive'),
        verificationText: '## 1. G [critical]\n- [ ] 1.1 @manual click -> toggles',
      }),
      cospecSchema('feat'),
      lax,
    )
    expect(rules(issues)).not.toContain('verification/interactive-required')
  })

  test('agent-behavior flag without an @eval row raises no verification issue', () => {
    const issues = verificationRules(
      makeChange({
        proposalText: proposalWithSurfaces('agent-behavior'),
        verificationText: '## 1. G [critical]\n- [ ] 1.1 @e2e run -> ok',
      }),
      cospecSchema('feat'),
      strict,
    )
    expect(rules(issues).filter((id) => id.startsWith('verification/'))).toEqual([])
  })

  test('an @eval row is still a recognised layer', () => {
    const issues = verificationRules(
      makeChange({
        proposalText: proposalWithSurfaces('agent-behavior'),
        verificationText:
          '## 1. G [critical]\n- [ ] 1.1 @e2e run -> ok\n- [x] 1.2 @eval (agent) score the prompt -> pass',
      }),
      cospecSchema('feat'),
      strict,
    )
    expect(rules(issues)).toEqual([])
  })

  test('integration flag without an @integration row fires integration-check', () => {
    const issues = verificationRules(
      makeChange({
        proposalText: proposalWithSurfaces('integration'),
        verificationText: '## 1. G [critical]\n- [ ] 1.1 @e2e run -> ok',
      }),
      cospecSchema('feat'),
      lax,
    )
    expect(rules(issues)).toContain('verification/integration-check')
  })

  test('no surface flags demand no surface rows', () => {
    const issues = verificationRules(
      makeChange({
        proposalText: proposalWithSurfaces(),
        verificationText: '## 1. G [critical]\n- [ ] 1.1 @e2e run -> ok',
      }),
      cospecSchema('feat'),
      lax,
    )
    const fired = rules(issues)
    expect(fired).not.toContain('verification/interactive-required')
    expect(fired).not.toContain('verification/integration-check')
  })

  test('build: deploy flag without a @runtime row fires deploy-real-layer', () => {
    const issues = verificationRules(
      makeChange({
        proposalText: proposalWithSurfaces('deploy'),
        verificationText: '## 1. G\n- [ ] 1.1 @unit run -> pass',
      }),
      cospecSchema('build'),
      lax,
    )
    expect(rules(issues)).toContain('verification/deploy-real-layer')
  })

  test('build: deploy flag with a @runtime row passes', () => {
    const issues = verificationRules(
      makeChange({
        proposalText: proposalWithSurfaces('deploy'),
        verificationText: '## 1. G\n- [ ] 1.1 @runtime deploy and hit it -> serves 200',
      }),
      cospecSchema('build'),
      lax,
    )
    expect(rules(issues)).not.toContain('verification/deploy-real-layer')
  })

  test('surface rules escalate to ERROR under --strict', () => {
    const issues = verificationRules(
      makeChange({
        proposalText: proposalWithSurfaces('interactive'),
        verificationText: '## 1. G [critical]\n- [ ] 1.1 @integration run -> ok',
      }),
      cospecSchema('feat'),
      strict,
    )
    const interactive = issues.find((i) => i.rule === 'verification/interactive-required')
    expect(interactive?.level).toBe('ERROR')
  })
})
