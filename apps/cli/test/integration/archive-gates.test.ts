// `cospec archive`'s two new hard gates (DESIGN §3.5): `archive/verification-
// incomplete` (after the tasks gate, independent of specs) and
// `archive/scenario-preservation` (before delegating to `openspec archive`,
// specs-bearing changes only). Authors changes directly at `schemaVersion: 2`
// (group 9's `cospec new` stamping) so the v2 gate applies deterministically.

import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanupAll, cospec, mkTempRepo, writeFiles } from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/archive.ts'
import '../../src/commands/init.ts'
import '../../src/commands/validate.ts'

afterAll(cleanupAll)

const BLOCKERS_EMPTY = `# Dependencies

## Blocked by

None.

## Soft-blocked by

None.
`

const TASKS_DONE = `## 1. Implementation

- [x] 1.1 Implement the capability
`

const FIX_PROPOSAL = `# change

## Why

A mocked handler was returning 200 regardless of input, enshrining the bug
instead of catching it; this fixes the real dependency call so the failure
actually reproduces before the fix and passes after.

## What Changes

- Call the real dependency instead of the mock.

## Impact

- No breaking changes.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
`

function openspecYamlV2(schema: string): string {
  return `schema: ${schema}\ncreated: 2026-07-06\nschemaVersion: 2\n`
}

async function initRepo(): Promise<string> {
  const root = mkTempRepo({ fixture: 'fresh', git: true })
  await cospec(['init', '--harness', 'none', '--no-gate', '--yes'], { cwd: root })
  return root
}

describe('archive/verification-incomplete', () => {
  test('fully resolved (mix of [x] evidence and [~] defer) archives normally', async () => {
    const root = await initRepo()
    const c = 'openspec/changes/fix-oauth'
    writeFiles(root, {
      [`${c}/.openspec.yaml`]: openspecYamlV2('fix'),
      [`${c}/proposal.md`]: FIX_PROPOSAL,
      [`${c}/blocking-changes.md`]: BLOCKERS_EMPTY,
      [`${c}/tasks.md`]: TASKS_DONE,
      [`${c}/verification.md`]: [
        '## 1. OAuth callback works',
        '- [x] 1.1 @regression reran the failing case against the real endpoint -> now returns 200 with a valid session',
        '- [~] 1.2 @manual exploratory click-through -> defer: no browser in CI',
      ].join('\n'),
    })
    const res = await cospec(['archive', 'fix-oauth'], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(root, 'openspec/changes/fix-oauth'))).toBe(false)
  })

  test('a v1 change (no schemaVersion stamp) with no verification.md is grandfathered', async () => {
    const root = await initRepo()
    const c = 'openspec/changes/legacy-fix'
    writeFiles(root, {
      [`${c}/.openspec.yaml`]: 'schema: fix\ncreated: 2026-07-06\n',
      [`${c}/proposal.md`]: FIX_PROPOSAL,
      [`${c}/blocking-changes.md`]: BLOCKERS_EMPTY,
      [`${c}/tasks.md`]: TASKS_DONE,
    })
    const res = await cospec(['archive', 'legacy-fix'], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(root, 'openspec/changes/legacy-fix'))).toBe(false)
  })
})

describe('archive/scenario-preservation', () => {
  const LIVING = `# Widgets Specification

## Purpose

Real purpose text.

## Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered

#### Scenario: Render an empty widget

- **WHEN** a caller requests an empty widget
- **THEN** a placeholder is rendered
`

  const FEAT_PROPOSAL = `# change

## Why

The rendering path is being simplified and a stale scenario is trimmed along
the way; this proposal narrows widget rendering to the one path still in use.

## What Changes

- Simplify widget rendering.

## Capabilities

### Modified Capabilities

- widgets

## Impact

- No breaking changes.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
`

  function buildFeat(root: string, name: string, delta: string): void {
    writeFiles(root, {
      ['openspec/specs/widgets/spec.md']: LIVING,
      [`openspec/changes/${name}/.openspec.yaml`]: openspecYamlV2('feat'),
      [`openspec/changes/${name}/proposal.md`]: FEAT_PROPOSAL,
      [`openspec/changes/${name}/blocking-changes.md`]: BLOCKERS_EMPTY,
      [`openspec/changes/${name}/specs/widgets/spec.md`]: delta,
      [`openspec/changes/${name}/tasks.md`]: TASKS_DONE,
      [`openspec/changes/${name}/verification.md`]: [
        '## 1. Widget rendering still works [critical]',
        '- [x] 1.1 @e2e render a widget end to end -> a widget renders',
      ].join('\n'),
    })
  }

  test('a thinned MODIFIED delta refuses archive before delegation', async () => {
    const root = await initRepo()
    buildFeat(
      root,
      'thin-widget',
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered
`,
    )
    const res = await cospec(['archive', 'thin-widget'], { cwd: root })
    expect(res.exitCode).toBe(1)
    expect(res.stderr).toContain('scenario-preservation')
    expect(res.stderr).toContain(
      'widgets: "Widget rendering" 2 -> 1 scenario(s); missing: "Render an empty widget"',
    )
    // No delegation happened — the change must still be in place.
    expect(existsSync(join(root, 'openspec/changes/thin-widget'))).toBe(true)
  })

  // The count arm alone waved this through: two scenarios in, two scenarios out,
  // but one of them is a different scenario. openspec before 1.8.0 merged it at
  // exit 0, and the living scenario was gone for good.
  test('a same-count scenario NAME swap refuses archive, naming the dropped scenario', async () => {
    const root = await initRepo()
    buildFeat(
      root,
      'swap-widget',
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered

#### Scenario: Render a placeholder widget

- **WHEN** a caller requests an empty widget
- **THEN** a placeholder is rendered
`,
    )
    const res = await cospec(['archive', 'swap-widget'], { cwd: root })
    expect(res.exitCode).toBe(1)
    expect(res.stderr).toContain('scenario-preservation gate refused')
    expect(res.stderr).toContain(
      'widgets: "Widget rendering" 2 -> 2 scenario(s); missing: "Render an empty widget"',
    )
    expect(existsSync(join(root, 'openspec/changes/swap-widget'))).toBe(true)
    // Nothing merged: the living spec still carries the scenario the swap dropped.
    const living = readFileSync(join(root, 'openspec/specs/widgets/spec.md'), 'utf8')
    expect(living).toContain('#### Scenario: Render an empty widget')
  })

  // The negative that keeps the gate honest: renaming the REQUIREMENT (not a
  // scenario) while keeping every scenario name is not a drop, and archives.
  test('reordering and rewording the living scenarios still archives', async () => {
    const root = await initRepo()
    buildFeat(
      root,
      'reorder-widget',
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested, via one rendering path.

#### Scenario: Render an empty widget

- **WHEN** a caller requests an empty widget
- **THEN** a placeholder is rendered promptly

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered promptly
`,
    )
    const res = await cospec(['archive', 'reorder-widget'], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(res.stderr).not.toContain('scenario-preservation')
    expect(existsSync(join(root, 'openspec/changes/reorder-widget'))).toBe(false)
    const living = readFileSync(join(root, 'openspec/specs/widgets/spec.md'), 'utf8')
    expect((living.match(/^####\s+Scenario:/gm) ?? []).length).toBe(2)
  })

  // The `Scenario removed:` escape hatch is retired. openspec 1.8.0 reports any
  // MODIFIED block that omits a living scenario as a validate ERROR and aborts
  // the archive on one, with no notion of cospec's note — so honouring it could
  // only push the refusal one step later and hand the author openspec's message
  // instead of cospec's. cospec refuses at its own gate, before delegating.
  test('a `Scenario removed:` note no longer excuses the drop', async () => {
    const root = await initRepo()
    buildFeat(
      root,
      'thin-widget-ok',
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested.

- Scenario removed: the empty-widget path merged into the primary scenario.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered
`,
    )
    const res = await cospec(['archive', 'thin-widget-ok'], { cwd: root })
    expect(res.exitCode).toBe(1)
    expect(res.stderr).toContain('scenario-preservation')
    expect(res.stderr).toContain('no longer excuses the drop')
    expect(res.stderr).toContain('copy the missing scenario back into the MODIFIED block')
    expect(existsSync(join(root, 'openspec/changes/thin-widget-ok'))).toBe(true)
  })

  // A scenario heading that only survives inside a code fence is
  // documentation, not a preserved scenario, to every reader: it must read as
  // a drop to zero, not as two scenarios kept. Here the shape ERROR and the
  // gate WARNING are reported together by the pre-delegation validation pass,
  // so they land on stdout.
  //
  // Inside an HTML comment it is different. OpenSpec's archive reads comments
  // as written, so it keeps both scenarios and archives the change (probed at
  // 1.13.1), and cospec reads the same verbatim view everywhere a gate reads:
  // `archive/scenario-preservation` sees no drop, `deltas/requirement-shape`
  // sees both scenarios, and the hard gate keeps them. Until round 6 the
  // advisory view behind `deltas/requirement-shape` saw no scenario at all and
  // refused what the binary archives.
  test('scenarios that survive only inside comment markup are kept, as the archive keeps them', async () => {
    const root = await initRepo()
    buildFeat(
      root,
      'masked-comment',
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested.

<!--
#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered

#### Scenario: Render an empty widget

- **WHEN** a caller requests an empty widget
- **THEN** a placeholder is rendered
-->
`,
    )
    const res = await cospec(['archive', 'masked-comment'], { cwd: root })
    expect(res.stdout).not.toContain('archive/scenario-preservation')
    expect(res.stdout).not.toContain('deltas/requirement-shape')
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(root, 'openspec/changes/masked-comment'))).toBe(false)
  })

  for (const [name, masked] of [['masked-fence', '````\n$BODY\n````']] as const) {
    test(`scenarios that survive only inside ${name.slice(7)} markup are not preserved`, async () => {
      const root = await initRepo()
      const body = `#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered

#### Scenario: Render an empty widget

- **WHEN** a caller requests an empty widget
- **THEN** a placeholder is rendered`
      buildFeat(
        root,
        name,
        `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested.

${masked.replace('$BODY', body)}
`,
      )
      const res = await cospec(['archive', name], { cwd: root })
      expect(res.exitCode).toBe(1)
      expect(res.stdout).toContain('archive/scenario-preservation')
      expect(res.stdout).toContain(
        'drops scenario(s) "Render a widget", "Render an empty widget" (living 2 -> delta 0)',
      )
      expect(existsSync(join(root, `openspec/changes/${name}`))).toBe(true)
    })
  }

  test('keeping every living scenario in the MODIFIED block archives normally', async () => {
    const root = await initRepo()
    buildFeat(
      root,
      'keep-widget',
      `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested, quickly.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered

#### Scenario: Render an empty widget

- **WHEN** a caller requests an empty widget
- **THEN** a placeholder is rendered
`,
    )
    const res = await cospec(['archive', 'keep-widget'], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(root, 'openspec/changes/keep-widget'))).toBe(false)
  })
})

// openspec 1.6.0 (#1353) grew the nested `specs/<area>/<capability>/spec.md`
// layout, and merges such a delta to the SAME relative path under the living
// specs root. cospec keyed its delta ops on the outermost directory, so both
// hard archive gates looked for `openspec/specs/<area>/spec.md`, found nothing,
// and silently passed every nested spec.
describe('archive gates under a nested capability path', () => {
  const NESTED_LIVING = `# Session layout Specification

## Purpose

Real purpose text for the nested session-layout capability.

## Requirements

### Requirement: Session layout

The system SHALL lay out the session shell.

#### Scenario: Lay out a session

- **WHEN** a session opens
- **THEN** the shell is laid out

#### Scenario: Lay out an empty session

- **WHEN** a session opens with no panes
- **THEN** a placeholder shell is laid out
`

  const NESTED_PROPOSAL = `# change

## Why

The session shell is being simplified so the layout path has one shape instead
of two; this narrows the nested session-layout capability to that one shape.

## What Changes

- Simplify the session layout.

## Capabilities

### Modified Capabilities

- platform/session-layout

## Impact

- No breaking changes.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
`

  function buildNested(root: string, name: string, delta: string): void {
    writeFiles(root, {
      ['openspec/specs/platform/session-layout/spec.md']: NESTED_LIVING,
      [`openspec/changes/${name}/.openspec.yaml`]: openspecYamlV2('feat'),
      [`openspec/changes/${name}/proposal.md`]: NESTED_PROPOSAL,
      [`openspec/changes/${name}/blocking-changes.md`]: BLOCKERS_EMPTY,
      [`openspec/changes/${name}/specs/platform/session-layout/spec.md`]: delta,
      [`openspec/changes/${name}/tasks.md`]: TASKS_DONE,
      [`openspec/changes/${name}/verification.md`]: [
        '## 1. Session layout still works [critical]',
        '- [x] 1.1 @e2e open a session end to end -> the shell lays out',
      ].join('\n'),
    })
  }

  test('the scenario-preservation gate fires for a nested capability path', async () => {
    const root = await initRepo()
    buildNested(
      root,
      'thin-nested',
      `## MODIFIED Requirements

### Requirement: Session layout

The system SHALL lay out the session shell.

#### Scenario: Lay out a session

- **WHEN** a session opens
- **THEN** the shell is laid out
`,
    )
    const res = await cospec(['archive', 'thin-nested'], { cwd: root })
    expect(res.exitCode).toBe(1)
    expect(res.stderr).toContain('scenario-preservation')
    // Named by its full capability path, not by the area directory.
    expect(res.stderr).toContain('platform/session-layout: "Session layout"')
    expect(existsSync(join(root, 'openspec/changes/thin-nested'))).toBe(true)
  })

  test('a well-formed nested delta archives and passes the post-merge spot-check', async () => {
    const root = await initRepo()
    buildNested(
      root,
      'nested-ok',
      `## MODIFIED Requirements

### Requirement: Session layout

The system SHALL lay out the session shell promptly.

#### Scenario: Lay out a session

- **WHEN** a session opens
- **THEN** the shell is laid out

#### Scenario: Lay out an empty session

- **WHEN** a session opens with no panes
- **THEN** a placeholder shell is laid out
`,
    )
    const res = await cospec(['archive', 'nested-ok'], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(res.stderr).not.toContain('invariant breach')
    const merged = readFileSync(
      join(root, 'openspec/specs/platform/session-layout/spec.md'),
      'utf8',
    )
    expect(merged).toContain('lay out the session shell promptly')
  })
})

// `retire_capabilities: true` (openspec 1.8.0) lets a REMOVED that takes the
// last requirement DELETE the living spec. cospec's step-10 spot-check must
// read that as an intentional retirement, not as a merge that lost a spec.
describe('archive: capability retirement', () => {
  const LIVING_ONE = `# Widgets Specification

## Purpose

Real purpose text for the widgets capability.

## Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered
`

  const RETIRE_PROPOSAL = `# change

## Why

The widget capability is being retired wholesale; nothing depends on it any
more and keeping the spec alive misleads the next reader into building on it.

## What Changes

- Retire the widgets capability.

## Capabilities

### Removed Capabilities

- widgets

## Impact

- No breaking changes.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
`

  function buildRetire(root: string, name: string, marker: boolean): void {
    writeFiles(root, {
      ['openspec/specs/widgets/spec.md']: LIVING_ONE,
      [`openspec/changes/${name}/.openspec.yaml`]: `${openspecYamlV2('feat')}${
        marker ? 'retire_capabilities: true\n' : ''
      }`,
      [`openspec/changes/${name}/proposal.md`]: RETIRE_PROPOSAL,
      [`openspec/changes/${name}/blocking-changes.md`]: BLOCKERS_EMPTY,
      [`openspec/changes/${name}/specs/widgets/spec.md`]:
        '## REMOVED Requirements\n\n- `### Requirement: Widget rendering`\n',
      [`openspec/changes/${name}/tasks.md`]: TASKS_DONE,
      [`openspec/changes/${name}/verification.md`]: [
        '## 1. Nothing references widgets [critical]',
        '- [x] 1.1 @manual grep the tree for widget callers -> no references remain',
      ].join('\n'),
    })
  }

  test('with the marker, archive succeeds and reports the retirement', async () => {
    const root = await initRepo()
    buildRetire(root, 'retire-widgets', true)
    const res = await cospec(['archive', 'retire-widgets'], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(root, 'openspec/specs/widgets/spec.md'))).toBe(false)
    expect(res.stdout).toContain('Retired:  widgets')
    // The deleted spec is a warning the user must see, not silent output.
    expect(res.stdout).toContain('Retiring openspec/specs/widgets/spec.md')
    // A legitimate retirement is never reported as an invariant breach.
    expect(res.stderr).not.toContain('invariant breach')
  })

  test('--json reports the retirement and the relayed warnings', async () => {
    const root = await initRepo()
    buildRetire(root, 'retire-widgets', true)
    const res = await cospec(['archive', 'retire-widgets', '--json'], { cwd: root })
    expect(res.exitCode).toBe(0)
    const body = JSON.parse(res.stdout) as {
      archived: boolean
      retired: string[]
      warnings: string[]
    }
    expect(body.archived).toBe(true)
    expect(body.retired).toEqual(['widgets'])
    expect(body.warnings.some((w) => w.includes('Retiring openspec/specs/widgets/spec.md'))).toBe(
      true,
    )
  })

  // openspec refuses a rebuilt spec with no requirement left; cospec's
  // `archive/rebuilt-spec-invalid` now says so at pre-flight, before delegating,
  // with the same way out.
  test('without the marker cospec refuses before delegating, naming the marker', async () => {
    const root = await initRepo()
    buildRetire(root, 'retire-widgets', false)
    const res = await cospec(['archive', 'retire-widgets'], { cwd: root })
    expect(res.exitCode).toBe(1)
    expect(res.stdout).toContain('archive/rebuilt-spec-invalid')
    expect(res.stdout).toContain('retire_capabilities: true')
    expect(existsSync(join(root, 'openspec/specs/widgets/spec.md'))).toBe(true)
    expect(existsSync(join(root, 'openspec/changes/retire-widgets'))).toBe(true)
  })
})

// openspec 1.13.1 widened its task-line grammar to every CommonMark list
// marker after a tasks.md whose remaining work used an unread marker reported
// "✓ Complete" and archived. cospec carried the same class in its own house
// grammar: an ordered-marker task matched neither `TASK_VALID` nor the
// checkbox-like detector, so `cospec archive` saw no incomplete task at all.
describe('task markers openspec counts', () => {
  test('an unfinished `1. [ ]` task refuses archive, naming the row', async () => {
    const root = await initRepo()
    const c = 'openspec/changes/ordered-marker'
    writeFiles(root, {
      [`${c}/.openspec.yaml`]: openspecYamlV2('ci'),
      [`${c}/proposal.md`]: FIX_PROPOSAL,
      [`${c}/blocking-changes.md`]: BLOCKERS_EMPTY,
      [`${c}/tasks.md`]: '## 1. Implementation\n\n- [x] 1.1 Land the change\n1. [ ] 1.2 Wire CI\n',
    })
    const res = await cospec(['archive', 'ordered-marker'], { cwd: root })
    expect(res.exitCode).toBe(1)
    expect(res.stdout).toContain('tasks/checkbox-grammar')
    expect(res.stdout).toContain('- [ ] 1.2 Wire CI')
    expect(existsSync(join(root, c))).toBe(true)
  })

  test('`validate --strict` reports the same row before archive is ever reached', async () => {
    const root = await initRepo()
    const c = 'openspec/changes/ordered-marker-validate'
    writeFiles(root, {
      [`${c}/.openspec.yaml`]: openspecYamlV2('ci'),
      [`${c}/proposal.md`]: FIX_PROPOSAL,
      [`${c}/blocking-changes.md`]: BLOCKERS_EMPTY,
      [`${c}/tasks.md`]: '## 1. Implementation\n\n- [x] 1.1 Land the change\n1. [ ] 1.2 Wire CI\n',
    })
    const res = await cospec(['validate', 'ordered-marker-validate', '--strict'], { cwd: root })
    expect(res.exitCode).toBe(1)
    expect(res.stdout).toContain('tasks/checkbox-grammar')
    expect(res.stdout).toContain('- [ ] 1.2 Wire CI')
  })

  test('the same change archives once the row uses the canonical marker', async () => {
    const root = await initRepo()
    const c = 'openspec/changes/ordered-marker-fixed'
    writeFiles(root, {
      [`${c}/.openspec.yaml`]: openspecYamlV2('ci'),
      [`${c}/proposal.md`]: FIX_PROPOSAL,
      [`${c}/blocking-changes.md`]: BLOCKERS_EMPTY,
      [`${c}/tasks.md`]: '## 1. Implementation\n\n- [x] 1.1 Land the change\n- [x] 1.2 Wire CI\n',
    })
    const res = await cospec(['archive', 'ordered-marker-fixed'], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(root, c))).toBe(false)
  })
})
