// A complete change of any of the eleven types: every artifact the type requires, tasks and
// ledger resolved. It passes `validate --strict` and archives. A test that wants a change with a
// hole deletes keys from the result.

import { type CospecType, TYPE_ARTIFACTS, TYPE_FACTS } from '../../src/core/rules/type-facts.ts'

export interface CompleteChangeOptions {
  /** how the version is stamped: `x-cospec-schema-version`, the legacy key, or not at all. */
  stamp?: 'x' | 'legacy' | 'none'
  /** the stamped version. The files are the same at every version. */
  version?: number
  /** appended to `.openspec.yaml`. */
  yamlExtra?: string
}

const STAMP_KEYS = { x: 'x-cospec-schema-version', legacy: 'schemaVersion' } as const

/** The row each ledger type's rules ask for. */
const LEDGER_LAYERS: Partial<Record<CospecType, string>> = {
  feat: 'integration',
  fix: 'regression',
  perf: 'equivalence',
  refactor: 'equivalence',
}

const BLOCKERS = `# Dependencies

## Blocked by

None.

## Soft-blocked by

None.
`

const TASKS = `## 1. Implementation

- [x] 1.1 Guard the widget parser and verify with its unit test
`

const DESIGN = `# Design

## Context

The parser and the renderer both own the widget state.

## Seam ownership

The parser owns the widget state. The renderer reads it.
`

const DELTA = `## ADDED Requirements

### Requirement: Widget parsing

The system SHALL reject an empty widget.

#### Scenario: An empty widget is rejected

- **WHEN** the parser reads an empty widget
- **THEN** it reports an error
`

function proposal(type: CospecType): string {
  const facts = TYPE_FACTS[type]
  const sections = [
    '# change',
    '## Why\n\nThe widget parser crashes on empty input. Users hit this daily and lose work.',
    '## What Changes\n\n- Guard against empty input in the widget parser.',
  ]
  if (facts.requiresCapabilities === 'always')
    sections.push('## Capabilities\n\n### New Capabilities\n\n- widget-parsing')
  sections.push('## Impact\n\n- The widget parser only.')
  if (facts.requiresBenchmarks)
    sections.push(
      '## Benchmarks\n\n| run | before | after |\n| --- | --- | --- |\n| p95 | 9ms | 4ms |',
    )
  if (facts.requiresRevertCitation) sections.push('## Reverts\n\nReverts commit a01ea4f.')
  if (facts.hasSurfaces)
    sections.push(
      '## Surfaces\n\n- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)',
    )
  return `${sections.join('\n\n')}\n`
}

/** The files of a complete change of `type`, keyed by path relative to the change directory. */
export function completeChange(
  type: CospecType,
  { stamp = 'x', version = 2, yamlExtra = '' }: CompleteChangeOptions = {},
): Record<string, string> {
  const stampLine = stamp === 'none' ? '' : `${STAMP_KEYS[stamp]}: ${version}\n`
  const files: Record<string, string> = {
    '.openspec.yaml': `schema: ${type}\ncreated: 2026-07-06\n${stampLine}${yamlExtra}`,
    'proposal.md': proposal(type),
    'blocking-changes.md': BLOCKERS,
    'tasks.md': TASKS,
  }
  const required = TYPE_ARTIFACTS[type].applyRequires
  if (required.includes('specs')) files['specs/widget-parsing/spec.md'] = DELTA
  if (required.includes('design')) files['design.md'] = DESIGN
  const layer = LEDGER_LAYERS[type]
  if (layer !== undefined)
    files['verification.md'] = `# Verification

## 1. Empty input is rejected

- [x] 1.1 @${layer} (agent) run the parser on empty input -> it reports the error
`
  return files
}
