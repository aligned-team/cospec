// Verification 7.3: the reader of the pinned binary's human-mode archive
// summary, on stdout captured from `openspec archive c1 -y` (1.13.1).

import { describe, expect, test } from 'bun:test'

import {
  diagnostics,
  isSpecUpdateRefusal,
  readArchiveSummary,
  relayedReason,
} from '../../../src/core/archive-output.ts'
import type { ScenarioDrop } from '../../../src/core/deltas.ts'
import type { ResolvedRoot } from '../../../src/core/root.ts'

const APPLIED = `Task status: ✓ Complete
Specs to update:
  widgets: create
⚠️  Warning: widgets - 1 REMOVED requirement(s) ignored for new spec (nothing to remove).
Applying changes to openspec/specs/widgets/spec.md:
  + 1 added
Totals: + 1, ~ 0, - 0, → 0
Specs updated successfully.
Change 'c1' archived as '2026-10-05-c1'.
`

const IN_SYNC = `Task status: ✓ Complete
Specs to update:
  widgets: create
⚠️  Warning: widgets - 1 REMOVED requirement(s) ignored for new spec (nothing to remove).
Totals: + 0, ~ 0, - 0, → 0
Specs already in sync; no files changed.
Change 'c1' archived as '2026-10-05-c1'.
`

const SKIPPED = `Task status: ✓ Complete
Skipping spec updates (--skip-specs flag provided).
Change 'c1' archived as '2026-10-05-c1'.
`

const RETIRED = `Task status: ✓ Complete
Specs to update:
  widgets: update
Retiring openspec/specs/widgets/spec.md: all requirements removed.
   If it was committed, restore it with: git checkout HEAD -- ":(top)openspec/specs/widgets/spec.md"
Totals: + 0, ~ 0, - 1, → 0
Specs updated successfully.
Change 'c1' archived as '2026-10-05-c1'.
`

describe('readArchiveSummary', () => {
  test('an applied merge: totals, specsUpdated true and the merge warning', () => {
    expect(readArchiveSummary(APPLIED, ['widgets'])).toEqual({
      totals: { added: 1, modified: 0, removed: 0, renamed: 0 },
      specsUpdated: true,
      warnings: ['widgets - 1 REMOVED requirement(s) ignored for new spec (nothing to remove).'],
    })
  })

  test('an in-sync merge: zero totals, specsUpdated false', () => {
    const summary = readArchiveSummary(IN_SYNC, ['widgets'])
    expect(summary.totals).toEqual({ added: 0, modified: 0, removed: 0, renamed: 0 })
    expect(summary.specsUpdated).toBe(false)
  })

  test('--skip-specs: no totals and no specsUpdated, left to the caller', () => {
    expect(readArchiveSummary(SKIPPED, ['widgets'])).toEqual({ warnings: [] })
  })

  test('a stdout with no Totals line has no totals', () => {
    expect(readArchiveSummary("Change 'c1' archived as '2026-10-05-c1'.\n").totals).toBeUndefined()
  })

  test("a retirement becomes the binary's JSON note", () => {
    expect(readArchiveSummary(RETIRED, ['widgets']).warnings).toEqual([
      'widgets - capability retired; deleted the main spec (all requirements removed, declared by retire_capabilities) at openspec/specs/widgets/spec.md. Its section(s) went with it: Purpose. If it was committed, restore it with: git checkout HEAD -- ":(top)openspec/specs/widgets/spec.md"',
    ])
  })

  test('a line that only resembles one is not read', () => {
    expect(
      readArchiveSummary('  Totals: + 1, ~ 0, - 0, → 0\nSpecs updated successfully!\n'),
    ).toEqual({
      warnings: [],
    })
  })
})

describe('relayedReason', () => {
  test("the line before the binary's Aborted closer", () => {
    expect(
      relayedReason('Specs to update:\nwidgets MODIFIED failed\nAborted. No files were changed.\n'),
    ).toBe('widgets MODIFIED failed')
  })

  test("the CLI's Error line, its message", () => {
    expect(
      relayedReason(
        "Task status: ✓ Complete\n✖ Error: Spec updates for 'a' and 'b' resolve to the same target x.\n",
      ),
    ).toBe("Spec updates for 'a' and 'b' resolve to the same target x.")
  })
})

describe('isSpecUpdateRefusal', () => {
  test("the binary's merge refusal: a sentence, then its Aborted closer", () => {
    expect(
      isSpecUpdateRefusal(
        'Specs to update:\nwidgets validation failed - requirement "X" (line 3) is under "## DEPRECATED Requirements"\nAborted. No files were changed.\n',
      ),
    ).toBe(true)
  })

  test('not the rebuilt-spec validation report (another code), nor an Error line with no closer', () => {
    expect(
      isSpecUpdateRefusal(
        '\nValidation errors in rebuilt spec for widgets (will not write changes):\n  ✗ boom\nAborted. No files were changed.\n',
      ),
    ).toBe(false)
    expect(isSpecUpdateRefusal('✖ Error: Spec updates for a and b resolve to one target.\n')).toBe(
      false,
    )
  })

  test('relays its code and fix', () => {
    expect(diagnostics.specUpdateFailed('widgets validation failed - x')).toMatchObject({
      code: 'archive_spec_update_failed',
      fix: 'Fix the change delta specs and rerun. No files were changed.',
    })
  })
})

describe('diagnostics.scenarioDropped', () => {
  const drop = (over: Partial<ScenarioDrop>): ScenarioDrop => ({
    capability: 'widgets',
    name: 'Widget rendering',
    deltaCount: 1,
    livingCount: 2,
    missingNames: [],
    introducedNames: [],
    deltaNameCount: 2,
    livingNameCount: 2,
    noted: false,
    ...over,
  })

  test("a dropped name is the binary's own sentence", () => {
    const d = diagnostics.scenarioDropped([drop({ missingNames: ['Render twice'] })])
    expect(d.code).toBe('archive_spec_update_failed')
    expect(d.message).toContain('not present in the modified block: "Render twice"')
  })

  test('a count-arm-only drop is cospec worded, never the binary sentence over an empty list', () => {
    const d = diagnostics.scenarioDropped([drop({})])
    expect(d.code).toBe('archive_spec_update_failed')
    expect(d.message).not.toContain('not present in the modified block')
    expect(d.message).toContain('has 1 scenario(s) with a body; the current spec has 2')
    expect(d.fix).toBe('Fix the change delta specs and rerun. No files were changed.')
  })
})

describe('diagnostics.syncValidationFailed', () => {
  const root = { store: 'team' } as ResolvedRoot

  test('keeps the archive code and message, with a fix that sync-specs can follow', () => {
    const archive = diagnostics.validationFailed('c1', undefined)
    const sync = diagnostics.syncValidationFailed('c1', undefined)
    expect([sync.code, sync.message]).toEqual([archive.code, archive.message])
    expect(sync.fix).toBe('Run cospec validate c1 for details, then fix the errors.')
  })

  test('carries --store and never names --no-validate', () => {
    const fix = diagnostics.syncValidationFailed('c1', root).fix
    expect(fix).toBe('Run cospec validate c1 --store team for details, then fix the errors.')
    expect(fix).not.toContain('--no-validate')
  })
})
