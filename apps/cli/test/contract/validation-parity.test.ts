// validation-parity, probed against the REAL pinned binary (DESIGN §8.2).
//
// Two lanes, two severity policies. A cospec-typed change keeps cospec's own
// rule ids and severities; a legacy (`spec-driven`) change keeps the binary's,
// relayed through the delegation untouched. Every row below builds its fixture
// in a temp repo, runs the pinned `openspec validate --strict --json` on it and
// reads the delegated message from that JSON — no test holds a hand-typed copy
// of a delegated message. The short fragments used to *find* a binary issue
// only locate it; every absence assertion compares against the message the
// binary actually printed.
//
// A row that asserts both a native cospec finding and a suppressed delegated
// twin is two tests, `<row> native` and `<row> twin`, so the track that adds
// the rule and the track that adds the dedupe each flip their own half.

import { afterAll, describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { type MarkerRead, readRetireCapabilitiesMarker } from '../../src/core/change-metadata.ts'
import { parseDeltaSpec } from '../../src/core/deltas.ts'
import { rebuildSpec } from '../../src/core/rebuilt-spec.ts'
import { respellRemedies } from '../../src/core/remedies.ts'
import {
  cleanupAll,
  cospec,
  hashTree,
  mkTempRepo,
  openspec,
  openspecBinPath,
  REPO_ROOT,
  writeFiles,
} from '../fixtures/support.ts'
import { R7_MODIFIED, writeLivingSpec } from './fixtures.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/apply.ts'
import '../../src/commands/archive.ts'
import '../../src/commands/list.ts'
import '../../src/commands/status.ts'
import '../../src/commands/sync-specs.ts'
import '../../src/commands/validate.ts'

// Two hundred and more temp projects: removing them can outlast Bun's 5 s hook default.
afterAll(cleanupAll, { timeout: 60_000 })

/**
 * One row. It builds projects of its own and waits on the two tools, so the rows run side by side.
 * A check over what the rows recorded (38.0, the sweep) is a plain `test`, which runs after them.
 */
function it(name: string, run: () => Promise<void>): void {
  test.concurrent(name, run, 240_000)
}

// --- fixture builders --------------------------------------------------------

const FEAT_PROPOSAL = `# change

## Why

The widget rendering path is being restated so the spec matches the code that
ships today; without the restatement the capability is documented wrongly.

## What Changes

- Restate the widget rendering requirement.

## Capabilities

### Modified Capabilities

- widgets

## Impact

- No breaking changes.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
`

const LEGACY_PROPOSAL = `# change

## Why

The widget rendering path is being restated so the spec matches the code that
ships today; without the restatement the capability is documented wrongly.

## What Changes

- Restate the widget rendering requirement.
`

const BLOCKERS = `# Dependencies

## Blocked by

None.

## Soft-blocked by

None.
`

const TASKS_DONE = `## 1. Implementation

- [x] 1.1 Restate the requirement
`

/** Line 4 sits under group 1 but says 2; line 5 re-declares line 3's id. */
const TASKS_MISNUMBERED = `## 1. Implementation

- [x] 1.1 Restate the requirement
- [x] 2.1 Add a covering test
- [x] 1.1 Update the docs
`

const LIVING = `# Widgets Specification

## Purpose

Real purpose text for the widgets capability.

## Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered

### Requirement: Widget caching

The system SHALL cache a rendered widget.

#### Scenario: Cache a widget

- **WHEN** a caller requests the same widget twice
- **THEN** the second request is served from cache
`

/**
 * Copy this repo's composed `feat` schema into the temp store, as a real cospec
 * repo carries it. The binary reads `tracks:` from it to find the change's task
 * files, and its task-numbering check keys on the schema being its own
 * built-in `spec-driven` — which a `feat` fixture must visibly not be.
 */
function withFeatSchema(root: string): void {
  cpSync(join(REPO_ROOT, 'openspec/schemas/feat'), join(root, 'openspec/schemas/feat'), {
    recursive: true,
  })
}

interface BuildOptions {
  tasks?: string
  /** `false` writes no proposal.md, so the change is never delegated. */
  proposal?: boolean
  /** the living `widgets` spec; `LIVING` when omitted. */
  living?: string
}

/** A `feat` change carrying `specFiles` under its `specs/`, beside the living `widgets` spec. */
function buildFeat(
  root: string,
  name: string,
  specFiles: Record<string, string>,
  opts: BuildOptions = {},
): void {
  writeLivingSpec(root, 'widgets', opts.living ?? LIVING)
  withFeatSchema(root)
  mkdirSync(join(root, 'openspec/changes/archive'), { recursive: true })
  const c = `openspec/changes/${name}`
  const files: Record<string, string> = {
    [`${c}/.openspec.yaml`]: 'schema: feat\ncreated: 2026-07-06\n',
    [`${c}/blocking-changes.md`]: BLOCKERS,
    [`${c}/tasks.md`]: opts.tasks ?? TASKS_DONE,
  }
  if (opts.proposal !== false) files[`${c}/proposal.md`] = FEAT_PROPOSAL
  for (const [rel, body] of Object.entries(specFiles)) files[`${c}/specs/${rel}`] = body
  writeFiles(root, files)
}

/** The same shape under the binary's built-in `spec-driven` schema — cospec's legacy lane. */
function buildSpecDriven(
  root: string,
  name: string,
  specFiles: Record<string, string>,
  tasks = TASKS_DONE,
  living = LIVING,
): void {
  writeLivingSpec(root, 'widgets', living)
  mkdirSync(join(root, 'openspec/changes/archive'), { recursive: true })
  const c = `openspec/changes/${name}`
  const files: Record<string, string> = {
    [`${c}/.openspec.yaml`]: 'schema: spec-driven\ncreated: 2026-07-06\n',
    [`${c}/proposal.md`]: LEGACY_PROPOSAL,
    [`${c}/tasks.md`]: tasks,
  }
  for (const [rel, body] of Object.entries(specFiles)) files[`${c}/specs/${rel}`] = body
  writeFiles(root, files)
}

// --- report readers ------------------------------------------------------------

interface BinaryIssue {
  level: string
  path?: string
  line?: number
  message: string
}

interface ReportIssue {
  level: string
  rule: string
  path: string
  line?: number
  message: string
  hint?: string
}

interface JsonReport {
  items: { issues: ReportIssue[] }[]
  summary: { byRule: Record<string, number> }
}

/** Every binary report this file read, keyed `<root> <name>`, for the sweep (section 19). */
const BINARY = new Map<string, BinaryIssue[]>()

/** Every issue the pinned binary's `validate --strict --json` reports for `name`. */
async function binaryIssues(root: string, name: string): Promise<BinaryIssue[]> {
  const res = await openspec(['validate', name, '--strict', '--json'], root)
  const parsed = JSON.parse(res.stdout) as { items: { id: string; issues: BinaryIssue[] }[] }
  const found = parsed.items.filter((i) => i.id === name).flatMap((i) => i.issues)
  BINARY.set(`${root} ${name}`, found)
  return found
}

/** The binary issues whose message contains `fragment` — a locator, never an assertion. */
function binaryFind(bin: BinaryIssue[], fragment: string): BinaryIssue[] {
  return bin.filter((i) => i.message.includes(fragment))
}

/** The single binary issue whose message contains `fragment`. */
function binaryOne(bin: BinaryIssue[], fragment: string): BinaryIssue {
  const found = binaryFind(bin, fragment)
  expect(found).toHaveLength(1)
  return found[0]!
}

/** Every cospec report this file produced, for the double-report sweep (section 19). */
const REPORTS: { label: string; key: string; report: JsonReport }[] = []

async function cospecValidate(
  root: string,
  name: string,
  extra: string[] = [],
): Promise<{ report: JsonReport; exitCode: number }> {
  const res = await cospec(['validate', name, '--strict', '--json', ...extra], { cwd: root })
  const report = JSON.parse(res.stdout) as JsonReport
  REPORTS.push({ label: [name, ...extra].join(' '), key: `${root} ${name}`, report })
  return { report, exitCode: res.exitCode }
}

function issues(report: JsonReport): ReportIssue[] {
  return report.items.flatMap((i) => i.issues)
}

/** Findings that move the verdict. v1 fixtures also carry `meta/schema-outdated` INFO. */
function problems(report: JsonReport): ReportIssue[] {
  return issues(report).filter((i) => i.level !== 'INFO')
}

function byRule(report: JsonReport, rule: string): ReportIssue[] {
  return issues(report).filter((i) => i.rule === rule)
}

function messages(report: JsonReport): string[] {
  return issues(report).map((i) => i.message)
}

/**
 * The delegated findings cospec relayed. A twin's absence is asserted here
 * where cospec's own finding is worded exactly as the binary's.
 */
function relayedMessages(report: JsonReport): string[] {
  return byRule(report, 'openspec/validate').map((i) => i.message)
}

/** The defined line numbers of `found`, ascending. */
function linesOf(found: { line?: number }[]): number[] {
  return found.flatMap((i) => (i.line === undefined ? [] : [i.line])).toSorted((a, b) => a - b)
}

/** 1-based line of the first line of `text` equal to `line`. */
function lineOf(text: string, line: string): number {
  const index = text.split('\n').indexOf(line)
  expect(index).toBeGreaterThanOrEqual(0)
  return index + 1
}

/** Run the pinned binary's own archive on a second copy of the fixture. */
async function binaryArchive(
  build: (root: string) => void,
  name: string,
): Promise<{ exitCode: number; moved: boolean }> {
  const root = mkTempRepo({ git: true })
  build(root)
  const res = await openspec(['archive', name, '-y'], root)
  return { exitCode: res.exitCode, moved: !existsSync(join(root, 'openspec/changes', name)) }
}

// --- fixtures --------------------------------------------------------------------

/** A requirement whose only SHALL sits in its header. */
const HEADER_ONLY_SHALL = `## ADDED Requirements

### Requirement: The system SHALL frob widgets

The system frobs widgets.

#### Scenario: Frob a widget

- **WHEN** a caller frobs a widget
- **THEN** the widget is frobbed
`

/**
 * Every SHALL/MUST shape the binary grades: header-only (WARNING), an empty
 * body under a keyword header (ERROR), no keyword anywhere (WARNING), and an
 * empty body under a plain header (ERROR, `is missing requirement text`). Each
 * carries a scenario, so the scenario arm of `deltas/requirement-shape` stays
 * quiet and each requirement's one cospec finding is attributable.
 */
const SHALL_SHAPES = `## ADDED Requirements

### Requirement: The system SHALL frob widgets

The system frobs widgets.

#### Scenario: Frob a widget

- **WHEN** a caller frobs a widget
- **THEN** the widget is frobbed

### Requirement: The system MUST be empty

#### Scenario: Stay empty

- **WHEN** a caller looks
- **THEN** nothing is there

### Requirement: Plain thing

The system does a plain thing.

#### Scenario: Do the plain thing

- **WHEN** a caller asks
- **THEN** the plain thing happens

### Requirement: Nothing here

#### Scenario: Find nothing

- **WHEN** a caller looks
- **THEN** nothing is found
`

/** A SHALL only in a scenario step: neither the binary's requirement-text reader nor cospec's counts it. */
const SHALL_IN_SCENARIO_ONLY = `## ADDED Requirements

### Requirement: Widget polishing

The system polishes widgets.

#### Scenario: Polish a widget

- **WHEN** a caller polishes a widget
- **THEN** the system SHALL return a polished widget
`

/** No body text at all; the only SHALL sits in a scenario step. */
const EMPTY_BODY_SHALL_IN_SCENARIO = `## ADDED Requirements

### Requirement: Widget buffing

#### Scenario: Buff a widget

- **WHEN** a caller buffs a widget
- **THEN** the system SHALL return a buffed widget
`

/**
 * The binary's skipped-header shapes: a divider between blocks, a nameless
 * requirement header, a stray `###` inside a block, and a `### Scenario:` one
 * level too shallow. The requirement's own scenario still counts.
 */
const SKIPPED_HEADERS = `## ADDED Requirements

### Documentation Requirements

### Requirement: Widget thing

The system SHALL do a widget thing.

### Notes inside

The notes stay inside the block.

#### Scenario: Works

- **WHEN** a caller asks
- **THEN** the thing is done

### Requirement:

### Scenario: Shallow

- **WHEN** a caller asks
`

/**
 * Two plain skipped headers in one file — each is its own finding. Neither
 * splits a requirement the archive refuses: `Alpha notes` sits above the first
 * requirement, and `Beta notes` follows the block's scenario and carries its
 * own, so the rebuilt spec still gives every `###` a scenario.
 */
const TWO_SKIPPED = `## ADDED Requirements

### Alpha notes

### Requirement: Widget thing

The system SHALL do a widget thing.

#### Scenario: Works

- **WHEN** a caller asks
- **THEN** the thing is done

### Beta notes

The system SHALL keep beta notes.

#### Scenario: Beta

- **WHEN** a caller reads the notes
- **THEN** the notes are there
`

/** A divider above the first requirement and a harmless in-block header. */
const HARMLESS_SKIPPED = `## ADDED Requirements

### Documentation Requirements

### Requirement: Widget thing

The system SHALL do a widget thing.

#### Scenario: Works

- **WHEN** a caller asks
- **THEN** the thing is done

### Notes after

The system SHALL keep notes.

#### Scenario: Notes

- **WHEN** a caller reads the notes
- **THEN** the notes are there
`

/** A nameless requirement header above the first requirement: dropped, never split. */
const NAMELESS_BEFORE_FIRST = `## ADDED Requirements

### Requirement:

### Requirement: Widget thing

The system SHALL do a widget thing.

#### Scenario: Works

- **WHEN** a caller asks
- **THEN** the thing is done
`

/**
 * Headers inside an HTML comment above the first requirement. cospec's
 * advisory reader masks comments, the binary's does not, so cospec is silent
 * here and the delegated INFOs are the only report of them — they must
 * survive. Above the first requirement they belong to no block, so the
 * archive drops them and nothing is split.
 */
const COMMENTED_HEADERS = `## ADDED Requirements

<!--
### Hidden notes
### Scenario: Hidden
-->

### Requirement: Widget thing

The system SHALL do a widget thing.

#### Scenario: Works

- **WHEN** a caller asks
- **THEN** the thing is done
`

const EMPTY_SECTION = `## ADDED Requirements
`

/** REMOVE and re-ADD one living requirement under the exact same header. */
const REMOVED_AND_ADDED = `## REMOVED Requirements

- \`### Requirement: Widget rendering\`

## ADDED Requirements

### Requirement: Widget rendering

The system SHALL render a widget on the new path.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered on the new path
`

/** The same pair, but the ADDED name is a fold variant — the binary archives it. */
const REMOVED_AND_ADDED_FOLD = `## REMOVED Requirements

- \`### Requirement: Widget rendering\`

## ADDED Requirements

### Requirement: WIDGET RENDERING

The system SHALL render a widget on the new path.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered on the new path
`

/** A brand-new capability whose one delta both ADDs and MODIFIES a name. */
const GADGETS_ADDED_AND_MODIFIED = `## ADDED Requirements

### Requirement: Gadget thing

The system SHALL do a gadget thing.

#### Scenario: Do the gadget thing

- **WHEN** a caller asks
- **THEN** the gadget thing is done

## MODIFIED Requirements

### Requirement: Gadget thing

The system SHALL do a gadget thing quickly.

#### Scenario: Do the gadget thing

- **WHEN** a caller asks
- **THEN** the gadget thing is done quickly
`

/**
 * ADDED byte-identical to the living block — the early-sync no-op on its own —
 * plus a MODIFIED of the same name that keeps the living scenario.
 */
const LIVING_ADDED_IDENTICAL_AND_MODIFIED = `## ADDED Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered

## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget promptly when requested.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered
`

const VALID_MODIFIED = `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget promptly when requested.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered
`

/** Every finding the legacy oracle must see, spread over three delta files. */
const ORACLE_SPECS: Record<string, string> = {
  'widgets/spec.md': `## REMOVED Requirements

- \`### Requirement: Widget rendering\`

## ADDED Requirements

### Requirement: Widget rendering

The system SHALL render a widget in the new way.

#### Scenario: Render

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered the new way

### Requirement: Widget caching

The system SHALL cache a widget in the new way.

#### Scenario: Cache

- **WHEN** a caller requests the same widget twice
- **THEN** the second request is served the new way

## MODIFIED Requirements

### Requirement: Widget caching

The system SHALL cache a rendered widget.

#### Scenario: Cache a widget

- **WHEN** a caller requests the same widget twice
- **THEN** the second request is served from cache
`,
  'shapes/spec.md': `## ADDED Requirements

### Documentation Requirements

${SHALL_SHAPES.replace('## ADDED Requirements\n\n', '')}
### Requirement:
`,
  'empties/spec.md': EMPTY_SECTION,
}

const SKIPPED_FRAGMENT = 'is not a "### Requirement:" header'
const NAMELESS_FRAGMENT = 'is missing a requirement name'

// --- 1. each lane keeps its own severities -----------------------------------------

describe('1. each lane keeps its own severities', () => {
  it('1.1 the legacy lane relays every binary finding at the binary level', async () => {
    const root = mkTempRepo({ git: true })
    buildSpecDriven(root, 'legacy-oracle', ORACLE_SPECS, TASKS_MISNUMBERED)
    const bin = await binaryIssues(root, 'legacy-oracle')

    // The fixture really trips every shape the oracle is about.
    for (const fragment of [
      'in the requirement body, not only in the header',
      'should contain SHALL or MUST (RFC 2119',
      'must contain SHALL or MUST in the requirement body',
      'is missing requirement text',
      SKIPPED_FRAGMENT,
      NAMELESS_FRAGMENT,
      'were found, but no requirement entries parsed',
      'Requirement present in both ADDED and REMOVED',
      'Requirement present in both MODIFIED and ADDED',
      'but its leading number points to group',
      'is duplicated; it was first declared',
    ])
      expect(binaryFind(bin, fragment).length).toBeGreaterThan(0)

    const { report } = await cospecValidate(root, 'legacy-oracle')
    const all = issues(report)
    const relayed = all
      .filter((i) => i.rule === 'openspec/validate')
      .map((i) => `${i.level} ${i.message}`)
    // Relayed with each allowlisted remedy spelled through cospec (cli-surface-parity).
    expect(relayed.toSorted()).toEqual(
      bin.map((i) => `${i.level} ${respellRemedies(i.message)}`).toSorted(),
    )
    // cospec adds its classification note and nothing else: no cospec-typed rule
    // family runs on this lane.
    expect(all.filter((i) => i.rule !== 'openspec/validate').map((i) => i.rule)).toEqual([
      'meta/legacy-schema',
    ])
  })

  it('1.2 native: a header-only SHALL/MUST is one ERROR with the move hint', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'header-only', { 'widgets/spec.md': HEADER_ONLY_SHALL })
    const { report } = await cospecValidate(root, 'header-only')
    const shape = byRule(report, 'deltas/requirement-shape')
    expect(shape).toHaveLength(1)
    expect(shape[0]?.level).toBe('ERROR')
    expect(shape[0]?.line).toBe(
      lineOf(HEADER_ONLY_SHALL, '### Requirement: The system SHALL frob widgets'),
    )
    expect(shape[0]?.hint).toBe(
      'move the SHALL/MUST statement to the line immediately after the "### Requirement: ..." header',
    )
  })

  it('1.2 twin: the delegated header-only SHALL/MUST WARNING is not relayed', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'header-only', { 'widgets/spec.md': HEADER_ONLY_SHALL })
    const delegated = binaryOne(
      await binaryIssues(root, 'header-only'),
      'in the requirement body, not only in the header',
    )
    expect(delegated.level).toBe('WARNING')
    const { report } = await cospecValidate(root, 'header-only')
    expect(messages(report)).not.toContain(delegated.message)
    expect(byRule(report, 'deltas/requirement-shape')).toHaveLength(1)
  })
})

// --- 2. task numbering warns --------------------------------------------------------

describe('2. task numbering', () => {
  it('2.1 a cospec-typed change warns on a mismatched and a duplicate task id', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(
      root,
      'misnumbered',
      { 'widgets/spec.md': VALID_MODIFIED },
      { tasks: TASKS_MISNUMBERED },
    )

    // The binary runs its numbering check for its own `spec-driven` schema only,
    // so on this lane there is no delegated twin to dedupe.
    const bin = await binaryIssues(root, 'misnumbered')
    expect(binaryFind(bin, 'but its leading number points to group')).toEqual([])
    expect(binaryFind(bin, 'is duplicated; it was first declared')).toEqual([])

    const { report, exitCode } = await cospecValidate(root, 'misnumbered')
    const found = problems(report).map((i) => ({ rule: i.rule, level: i.level, line: i.line }))
    expect(found).toEqual([
      {
        rule: 'tasks/id-mismatch',
        level: 'WARNING',
        line: lineOf(TASKS_MISNUMBERED, '- [x] 2.1 Add a covering test'),
      },
      {
        rule: 'tasks/id-duplicate',
        level: 'WARNING',
        line: lineOf(TASKS_MISNUMBERED, '- [x] 1.1 Update the docs'),
      },
    ])
    const dup = byRule(report, 'tasks/id-duplicate')[0]
    expect(dup?.message).toContain(
      `line ${lineOf(TASKS_MISNUMBERED, '- [x] 1.1 Restate the requirement')}`,
    )
    expect(exitCode).toBe(1)
  })

  it('2.3 the legacy lane carries the binary numbering WARNINGs and no tasks/id-*', async () => {
    const root = mkTempRepo({ git: true })
    buildSpecDriven(
      root,
      'legacy-misnumbered',
      { 'widgets/spec.md': VALID_MODIFIED },
      TASKS_MISNUMBERED,
    )
    const bin = await binaryIssues(root, 'legacy-misnumbered')
    const mismatch = binaryOne(bin, 'but its leading number points to group')
    const duplicate = binaryOne(bin, 'is duplicated; it was first declared')
    expect(mismatch.level).toBe('WARNING')
    expect(duplicate.level).toBe('WARNING')

    const { report } = await cospecValidate(root, 'legacy-misnumbered')
    const relayed = byRule(report, 'openspec/validate')
    for (const d of [mismatch, duplicate])
      expect(relayed.filter((i) => i.message === d.message && i.level === 'WARNING')).toHaveLength(
        1,
      )
    expect(issues(report).filter((i) => i.rule.startsWith('tasks/id-'))).toEqual([])
  })
})

// --- 3. cross-section conflicts --------------------------------------------------------

const buildRemovedAndAdded = (root: string): void =>
  buildFeat(root, 'remove-and-add', { 'widgets/spec.md': REMOVED_AND_ADDED })
const buildGadgets = (root: string): void =>
  buildFeat(root, 'gadgets-pair', { 'gadgets/spec.md': GADGETS_ADDED_AND_MODIFIED })
const buildLivingPair = (root: string): void =>
  buildFeat(root, 'living-pair', { 'widgets/spec.md': LIVING_ADDED_IDENTICAL_AND_MODIFIED })

describe('3. cross-section conflicts appear in the validate preview', () => {
  it('3.1 native: REMOVED+ADDED of one name is refused, as the binary archive does', async () => {
    const root = mkTempRepo({ git: true })
    buildRemovedAndAdded(root)
    const { report, exitCode } = await cospecValidate(root, 'remove-and-add')
    const found = byRule(report, 'archive/added-exists')
    expect(found).toHaveLength(1)
    expect(found[0]?.level).toBe('ERROR')
    expect(found[0]?.line).toBe(lineOf(REMOVED_AND_ADDED, '### Requirement: Widget rendering'))
    expect(found[0]?.message).toContain('REMOVED')
    expect(exitCode).toBe(1)

    const archived = await binaryArchive(buildRemovedAndAdded, 'remove-and-add')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
  })

  it('3.1 twin: the delegated ADDED/REMOVED conflict is not relayed', async () => {
    const root = mkTempRepo({ git: true })
    buildRemovedAndAdded(root)
    const delegated = binaryOne(
      await binaryIssues(root, 'remove-and-add'),
      'Requirement present in both ADDED and REMOVED',
    )
    const { report } = await cospecValidate(root, 'remove-and-add')
    expect(messages(report)).not.toContain(delegated.message)
  })

  it('3.2 native: a fresh capability both ADDing and MODIFYing a name is refused', async () => {
    const root = mkTempRepo({ git: true })
    buildGadgets(root)
    const { report } = await cospecValidate(root, 'gadgets-pair')
    const added = byRule(report, 'archive/added-exists')
    expect(added).toHaveLength(1)
    expect(added[0]?.line).toBe(lineOf(GADGETS_ADDED_AND_MODIFIED, '### Requirement: Gadget thing'))
    expect(added[0]?.message).toContain('MODIFIED')
    const nonAdded = byRule(report, 'archive/new-spec-non-added')
    expect(nonAdded).toHaveLength(1)
    const modifiedLine =
      GADGETS_ADDED_AND_MODIFIED.split('\n').lastIndexOf('### Requirement: Gadget thing') + 1
    expect(nonAdded[0]?.line).toBe(modifiedLine)

    const archived = await binaryArchive(buildGadgets, 'gadgets-pair')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
  })

  it('3.2 twin: the delegated MODIFIED/ADDED conflict is not relayed', async () => {
    const root = mkTempRepo({ git: true })
    buildGadgets(root)
    const delegated = binaryOne(
      await binaryIssues(root, 'gadgets-pair'),
      'Requirement present in both MODIFIED and ADDED',
    )
    const { report } = await cospecValidate(root, 'gadgets-pair')
    expect(messages(report)).not.toContain(delegated.message)
  })

  it('3.3 native: a living ADDED-identical plus MODIFIED is no longer a false PASS', async () => {
    const root = mkTempRepo({ git: true })
    buildLivingPair(root)
    const { report, exitCode } = await cospecValidate(root, 'living-pair')
    const found = byRule(report, 'archive/added-exists')
    expect(found).toHaveLength(1)
    expect(found[0]?.level).toBe('ERROR')
    expect(found[0]?.line).toBe(
      lineOf(LIVING_ADDED_IDENTICAL_AND_MODIFIED, '### Requirement: Widget rendering'),
    )
    expect(found[0]?.message).toContain('MODIFIED')
    expect(exitCode).toBe(1)

    const archived = await binaryArchive(buildLivingPair, 'living-pair')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
  })

  it('3.3 twin: the delegated MODIFIED/ADDED conflict is not relayed', async () => {
    const root = mkTempRepo({ git: true })
    buildLivingPair(root)
    const delegated = binaryOne(
      await binaryIssues(root, 'living-pair'),
      'Requirement present in both MODIFIED and ADDED',
    )
    const { report } = await cospecValidate(root, 'living-pair')
    expect(messages(report)).not.toContain(delegated.message)
  })

  it('3.4 a fold-variant REMOVED+ADDED is not a conflict, and the binary archives it', async () => {
    const build = (root: string): void =>
      buildFeat(root, 'fold-pair', { 'widgets/spec.md': REMOVED_AND_ADDED_FOLD })
    const root = mkTempRepo({ git: true })
    build(root)
    const bin = await binaryIssues(root, 'fold-pair')
    expect(binaryFind(bin, 'Requirement present in both')).toEqual([])
    const { report } = await cospecValidate(root, 'fold-pair')
    expect(byRule(report, 'archive/added-exists')).toEqual([])
    expect(problems(report)).toEqual([])

    const archived = await binaryArchive(build, 'fold-pair')
    expect(archived.exitCode).toBe(0)
    expect(archived.moved).toBe(true)
  })
})

// --- 4. skipped headers get a rule id ---------------------------------------------------

describe('4. skipped headers', () => {
  it('4.1 native: a divider above the first requirement is an INFO; in-block headers are refused', async () => {
    const build = (root: string): void =>
      buildFeat(root, 'skipped', { 'widgets/spec.md': SKIPPED_HEADERS })
    const root = mkTempRepo({ git: true })
    build(root)
    const archived = await binaryArchive(build, 'skipped')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
    const bin = await binaryIssues(root, 'skipped')
    const skippedLines = [
      ...binaryFind(bin, SKIPPED_FRAGMENT),
      ...binaryFind(bin, NAMELESS_FRAGMENT),
    ].filter((i) => !i.message.includes('"### Scenario:'))
    expect(skippedLines).toHaveLength(3)

    const { report } = await cospecValidate(root, 'skipped')
    const native = byRule(report, 'deltas/skipped-header')
    expect(native.every((i) => i.level === 'INFO')).toBe(true)
    expect(linesOf(native)).toEqual([lineOf(SKIPPED_HEADERS, '### Documentation Requirements')])
    // `### Notes inside` and the nameless header sit inside `Widget thing`'s
    // block, so the archive's rebuilt spec reads each as a requirement of its
    // own and refuses the one left with no scenario.
    const split = byRule(report, 'archive/split-requirement')
    expect(split.every((i) => i.level === 'ERROR')).toBe(true)
    expect(linesOf(split)).toEqual([
      lineOf(SKIPPED_HEADERS, '### Notes inside'),
      lineOf(SKIPPED_HEADERS, '### Requirement:'),
    ])
    // Each line the binary skips gets exactly one of the two cospec findings.
    expect(linesOf([...native, ...split])).toEqual(linesOf(skippedLines))
    const depth = byRule(report, 'deltas/scenario-depth')
    expect(depth).toHaveLength(1)
    expect(depth[0]?.line).toBe(lineOf(SKIPPED_HEADERS, '### Scenario: Shallow'))
  })

  it('4.1 twin: none of the delegated skipped-header INFOs is relayed', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'skipped', { 'widgets/spec.md': SKIPPED_HEADERS })
    const bin = await binaryIssues(root, 'skipped')
    const delegated = [...binaryFind(bin, SKIPPED_FRAGMENT), ...binaryFind(bin, NAMELESS_FRAGMENT)]
    expect(delegated).toHaveLength(4)
    const { report } = await cospecValidate(root, 'skipped')
    for (const d of delegated) expect(messages(report)).not.toContain(d.message)
  })

  it('4.2 a never-delegated change still reports its skipped headers', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'skipped-local', { 'widgets/spec.md': SKIPPED_HEADERS }, { proposal: false })
    const { report } = await cospecValidate(root, 'skipped-local')
    expect(byRule(report, 'openspec/validate')).toEqual([])
    expect(linesOf(byRule(report, 'deltas/skipped-header'))).toEqual([
      lineOf(SKIPPED_HEADERS, '### Documentation Requirements'),
    ])
    expect(linesOf(byRule(report, 'archive/split-requirement'))).toEqual([
      lineOf(SKIPPED_HEADERS, '### Notes inside'),
      lineOf(SKIPPED_HEADERS, '### Requirement:'),
    ])
  })
})

// --- 5. nothing double-reports ------------------------------------------------------------

const buildEmptySection = (root: string): void =>
  buildFeat(root, 'empty-section', { 'widgets/spec.md': EMPTY_SECTION })

describe('5.1 one pinned-message test per DUPLICATE_CLASSES entry', () => {
  it('entry 1: empty delta sections pair with archive/no-ops', async () => {
    const root = mkTempRepo({ git: true })
    buildEmptySection(root)
    const delegated = binaryOne(
      await binaryIssues(root, 'empty-section'),
      'were found, but no requirement entries parsed',
    )
    expect(delegated.level).toBe('ERROR')
    const { report } = await cospecValidate(root, 'empty-section')
    expect(messages(report)).not.toContain(delegated.message)
    expect(byRule(report, 'archive/no-ops')).toHaveLength(1)
  })

  it('entry 2: no deltas at all pairs with archive/no-ops', async () => {
    const root = mkTempRepo({ git: true })
    buildEmptySection(root)
    const delegated = binaryOne(
      await binaryIssues(root, 'empty-section'),
      'Change must have at least one delta',
    )
    expect(delegated.level).toBe('ERROR')
    const { report } = await cospecValidate(root, 'empty-section')
    expect(messages(report)).not.toContain(delegated.message)
    expect(byRule(report, 'archive/no-ops')).toHaveLength(1)
  })

  it('entry 3: a non-requirement header pairs with deltas/skipped-header', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'harmless', { 'widgets/spec.md': HARMLESS_SKIPPED })
    const delegated = binaryFind(await binaryIssues(root, 'harmless'), SKIPPED_FRAGMENT)
    expect(delegated).toHaveLength(2)
    const { report } = await cospecValidate(root, 'harmless')
    const native = byRule(report, 'deltas/skipped-header')
    for (const d of delegated) {
      expect(d.level).toBe('INFO')
      expect(messages(report)).not.toContain(d.message)
      expect(native.filter((n) => n.line === d.line)).toHaveLength(1)
    }
  })

  it('entry 4: a nameless requirement header pairs with deltas/skipped-header', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'nameless', { 'widgets/spec.md': NAMELESS_BEFORE_FIRST })
    const delegated = binaryOne(await binaryIssues(root, 'nameless'), NAMELESS_FRAGMENT)
    expect(delegated.level).toBe('INFO')
    const { report } = await cospecValidate(root, 'nameless')
    expect(messages(report)).not.toContain(delegated.message)
    const native = byRule(report, 'deltas/skipped-header').filter((n) => n.line === delegated.line)
    expect(native).toHaveLength(1)
    expect(native[0]?.message).toContain('is missing a requirement name')
  })

  it('entry 5: a skipped ### Scenario: pairs with deltas/scenario-depth', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'skipped', { 'widgets/spec.md': SKIPPED_HEADERS })
    const delegated = binaryFind(await binaryIssues(root, 'skipped'), SKIPPED_FRAGMENT).filter(
      (i) => i.message.includes('"### Scenario:'),
    )
    expect(delegated).toHaveLength(1)
    expect(delegated[0]?.level).toBe('INFO')
    const { report } = await cospecValidate(root, 'skipped')
    expect(messages(report)).not.toContain(delegated[0]?.message)
    expect(byRule(report, 'deltas/scenario-depth')).toHaveLength(1)
    // Left to scenario-depth: the line never gets a second cospec finding.
    expect(
      byRule(report, 'deltas/skipped-header').filter((n) => n.line === delegated[0]?.line),
    ).toEqual([])
  })

  for (const [shape, fragment, level, name] of [
    [
      'header-only keyword',
      'in the requirement body, not only in the header',
      'WARNING',
      'The system SHALL frob widgets',
    ],
    [
      'empty body under a keyword header',
      'must contain SHALL or MUST in the requirement body',
      'ERROR',
      'The system MUST be empty',
    ],
    ['no keyword anywhere', 'should contain SHALL or MUST (RFC 2119', 'WARNING', 'Plain thing'],
  ] as const)
    it(`entry 6: the ${shape} SHALL/MUST finding pairs with deltas/requirement-shape`, async () => {
      const root = mkTempRepo({ git: true })
      buildFeat(root, 'shall-shapes', { 'widgets/spec.md': SHALL_SHAPES })
      const delegated = binaryFind(await binaryIssues(root, 'shall-shapes'), fragment).filter((i) =>
        i.message.includes(`"${name}"`),
      )
      expect(delegated).toHaveLength(1)
      expect(delegated[0]?.level).toBe(level)
      const { report } = await cospecValidate(root, 'shall-shapes')
      expect(messages(report)).not.toContain(delegated[0]?.message)
      expect(
        byRule(report, 'deltas/requirement-shape').filter((n) => n.message.includes(`"${name}"`)),
      ).toHaveLength(1)
    })

  // Round 6: SHALL/MUST counts only in the body the binary reads, so a SHALL
  // in a scenario step is none — cospec's ERROR pairs with the binary WARNING.
  it('entry 6: a SHALL only in a scenario step pairs with deltas/requirement-shape', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'shall-in-scenario', { 'widgets/spec.md': SHALL_IN_SCENARIO_ONLY })
    const delegated = binaryOne(
      await binaryIssues(root, 'shall-in-scenario'),
      'should contain SHALL or MUST (RFC 2119',
    )
    expect(delegated.level).toBe('WARNING')
    const { report } = await cospecValidate(root, 'shall-in-scenario')
    expect(byRule(report, 'deltas/requirement-shape').map((i) => i.message)).toEqual([
      'ADDED "Widget polishing" must use SHALL/MUST normative language',
    ])
    expect(messages(report)).not.toContain(delegated.message)
  })

  it('entry 7: missing requirement text pairs with deltas/requirement-shape', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'shall-shapes', { 'widgets/spec.md': SHALL_SHAPES })
    const delegated = binaryOne(
      await binaryIssues(root, 'shall-shapes'),
      'is missing requirement text',
    )
    expect(delegated.level).toBe('ERROR')
    expect(delegated.message).toContain('"Nothing here"')
    const { report } = await cospecValidate(root, 'shall-shapes')
    expect(relayedMessages(report)).not.toContain(delegated.message)
    expect(
      byRule(report, 'deltas/requirement-shape').filter((n) =>
        n.message.includes('"Nothing here"'),
      ),
    ).toHaveLength(1)
  })

  // Round 5: the binary refuses an empty statement however many scenario
  // steps say SHALL, so cospec does too, and the pair is one finding.
  it('entry 7: an empty body with a SHALL only in a scenario pairs with deltas/requirement-shape', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'buffing', { 'widgets/spec.md': EMPTY_BODY_SHALL_IN_SCENARIO })
    const delegated = binaryOne(await binaryIssues(root, 'buffing'), 'is missing requirement text')
    expect(delegated.level).toBe('ERROR')
    const { report } = await cospecValidate(root, 'buffing')
    // cospec words this one as the binary does, so the relay is what must be gone.
    expect(byRule(report, 'openspec/validate').map((i) => i.message)).not.toContain(
      delegated.message,
    )
    const native = byRule(report, 'deltas/requirement-shape')
    expect(native.map((i) => [i.level, i.line])).toEqual([
      ['ERROR', lineOf(EMPTY_BODY_SHALL_IN_SCENARIO, '### Requirement: Widget buffing')],
    ])
    expect(native[0]?.message).toContain('"Widget buffing"')
  })

  it('entry 8: the ADDED/REMOVED conflict pairs with archive/added-exists', async () => {
    const root = mkTempRepo({ git: true })
    buildRemovedAndAdded(root)
    const delegated = binaryOne(
      await binaryIssues(root, 'remove-and-add'),
      'Requirement present in both ADDED and REMOVED',
    )
    expect(delegated.level).toBe('ERROR')
    const { report } = await cospecValidate(root, 'remove-and-add')
    expect(messages(report)).not.toContain(delegated.message)
    expect(byRule(report, 'archive/added-exists')).toHaveLength(1)
  })

  it('entry 9: the MODIFIED/ADDED conflict pairs with archive/added-exists', async () => {
    const root = mkTempRepo({ git: true })
    buildLivingPair(root)
    const delegated = binaryOne(
      await binaryIssues(root, 'living-pair'),
      'Requirement present in both MODIFIED and ADDED',
    )
    expect(delegated.level).toBe('ERROR')
    const { report } = await cospecValidate(root, 'living-pair')
    expect(messages(report)).not.toContain(delegated.message)
    expect(byRule(report, 'archive/added-exists')).toHaveLength(1)
  })
})

describe('5.2 a delegated finding survives where its cospec twin is silent', () => {
  it('entries 1 and 2: under --fast the empty-section and no-deltas ERRORs are kept', async () => {
    const root = mkTempRepo({ git: true })
    buildEmptySection(root)
    const bin = await binaryIssues(root, 'empty-section')
    const delegated = [
      binaryOne(bin, 'were found, but no requirement entries parsed'),
      binaryOne(bin, 'Change must have at least one delta'),
    ]
    const { report } = await cospecValidate(root, 'empty-section', ['--fast'])
    expect(byRule(report, 'archive/no-ops')).toEqual([])
    // Relayed with each allowlisted remedy spelled through cospec (cli-surface-parity).
    for (const d of delegated) expect(messages(report)).toContain(respellRemedies(d.message))
  })

  it('entries 8 and 9: under --fast both cross-section ERRORs are kept', async () => {
    const pairs: [(root: string) => void, string, string][] = [
      [buildRemovedAndAdded, 'remove-and-add', 'Requirement present in both ADDED and REMOVED'],
      [buildGadgets, 'gadgets-pair', 'Requirement present in both MODIFIED and ADDED'],
    ]
    for (const [build, name, fragment] of pairs) {
      const root = mkTempRepo({ git: true })
      build(root)
      const delegated = binaryOne(await binaryIssues(root, name), fragment)
      const { report } = await cospecValidate(root, name, ['--fast'])
      expect(byRule(report, 'archive/added-exists')).toEqual([])
      expect(messages(report)).toContain(delegated.message)
    }
  })

  it('entries 3 and 4: two skipped headers in one file are each suppressed by their own twin', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'two-skipped', { 'widgets/spec.md': TWO_SKIPPED })
    const delegated = binaryFind(await binaryIssues(root, 'two-skipped'), SKIPPED_FRAGMENT)
    expect(delegated).toHaveLength(2)
    const { report } = await cospecValidate(root, 'two-skipped')
    const native = byRule(report, 'deltas/skipped-header')
    const suppressed = delegated.filter((d) => !messages(report).includes(d.message))
    expect(suppressed).toHaveLength(native.length)
    expect(linesOf(native)).toEqual(linesOf(delegated))
  })

  it('entries 3 and 5: headers inside an HTML comment keep their delegated INFOs', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'commented', { 'widgets/spec.md': COMMENTED_HEADERS })
    const delegated = binaryFind(await binaryIssues(root, 'commented'), SKIPPED_FRAGMENT)
    expect(delegated).toHaveLength(2)
    const { report } = await cospecValidate(root, 'commented')
    expect(byRule(report, 'deltas/skipped-header')).toEqual([])
    expect(byRule(report, 'deltas/scenario-depth')).toEqual([])
    for (const d of delegated) expect(messages(report)).toContain(d.message)

    const archived = await binaryArchive(
      (r) => buildFeat(r, 'commented', { 'widgets/spec.md': COMMENTED_HEADERS }),
      'commented',
    )
    expect(archived.exitCode).toBe(0)
    expect(archived.moved).toBe(true)
  })
})

describe('5.3 an empty section is one finding', () => {
  it('5.3 exactly archive/no-ops, with neither delegated twin', async () => {
    const root = mkTempRepo({ git: true })
    buildEmptySection(root)
    const { report } = await cospecValidate(root, 'empty-section')
    expect(problems(report).map((i) => i.rule)).toEqual(['archive/no-ops'])
  })
})

// --- 10. the archive family reads what the binary's archive reads -----------------------
//
// The binary's delta and spec readers mask fenced code only; an HTML comment is
// read as written. cospec's advisory `deltas/*` rules keep their comment-masked
// view, but every `archive/*` rule reads the view the binary's archive applies.

/** REMOVE `Widget rendering`, ADD `Widget rendering <!-- restated -->` — two names to the binary. */
const REMOVED_AND_ADDED_COMMENT_NAME = `## REMOVED Requirements

- \`### Requirement: Widget rendering\`

## ADDED Requirements

### Requirement: Widget rendering <!-- restated -->

The system SHALL render a widget on the new path.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered on the new path
`

/** An ADDED written inside a comment still lands on the living `Widget rendering`. */
const COMMENTED_ADDED_COLLISION = `## MODIFIED Requirements

### Requirement: Widget caching

The system SHALL cache a rendered widget quickly.

#### Scenario: Cache a widget

- **WHEN** a caller requests the same widget twice
- **THEN** the second request is served from cache

<!--
## ADDED Requirements

### Requirement: Widget rendering

The system SHALL render a widget differently.

#### Scenario: Render differently

- **WHEN** a caller requests a widget
- **THEN** a different widget is rendered
-->
`

/** A MODIFIED written inside a comment still names a requirement the living spec lacks. */
const COMMENTED_MODIFIED_MISSING = `## ADDED Requirements

### Requirement: Widget polishing

The system SHALL polish a widget.

#### Scenario: Polish a widget

- **WHEN** a caller polishes a widget
- **THEN** the widget is polished

<!--
## MODIFIED Requirements

### Requirement: Widget nonexistent

The system SHALL do a nonexistent thing.

#### Scenario: Do it

- **WHEN** a caller asks
- **THEN** it is done
-->
`

/** No SHALL/MUST, under a header whose name the binary reads with its comment. */
const COMMENT_NAMED_NO_SHALL = `## ADDED Requirements

### Requirement: Widget polishing <!-- restated -->

The system polishes widgets.

#### Scenario: Polish a widget

- **WHEN** a caller polishes a widget
- **THEN** the widget is polished
`

/**
 * A real `### Scenario:` one level too shallow inside a block, and a commented
 * one above the first requirement: two delegated INFOs, one cospec twin.
 */
const SHALLOW_AND_COMMENTED_SCENARIO = `## ADDED Requirements

<!--
### Scenario: Commented
-->

### Requirement: Widget thing

The system SHALL do a widget thing.

#### Scenario: Works

- **WHEN** a caller asks
- **THEN** the thing is done

### Scenario: Shallow

- **WHEN** a caller asks
`

describe('10. the archive family reads what the binary archive reads', () => {
  it('10.1 REMOVED X plus ADDED "X <!-- note -->" is accepted, as the binary archives it', async () => {
    const build = (root: string): void =>
      buildFeat(root, 'comment-name', { 'widgets/spec.md': REMOVED_AND_ADDED_COMMENT_NAME })
    const root = mkTempRepo({ git: true })
    build(root)
    const archived = await binaryArchive(build, 'comment-name')
    expect(archived.exitCode).toBe(0)
    expect(archived.moved).toBe(true)
    const bin = await binaryIssues(root, 'comment-name')
    expect(binaryFind(bin, 'Requirement present in both')).toEqual([])
    const { report, exitCode } = await cospecValidate(root, 'comment-name')
    expect(byRule(report, 'archive/added-exists')).toEqual([])
    expect(problems(report)).toEqual([])
    expect(exitCode).toBe(0)
  })

  it('10.2 native: an ADDED inside a comment that collides is refused', async () => {
    const build = (root: string): void =>
      buildFeat(root, 'commented-add', { 'widgets/spec.md': COMMENTED_ADDED_COLLISION })
    const root = mkTempRepo({ git: true })
    build(root)
    const archived = await binaryArchive(build, 'commented-add')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
    const { report, exitCode } = await cospecValidate(root, 'commented-add')
    const found = byRule(report, 'archive/added-exists')
    expect(found).toHaveLength(1)
    expect(found[0]?.level).toBe('ERROR')
    expect(found[0]?.line).toBe(
      lineOf(COMMENTED_ADDED_COLLISION, '### Requirement: Widget rendering'),
    )
    expect(exitCode).toBe(1)
  })

  it('10.2 twin: the delegated already-exists dry-run INFO is not relayed', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'commented-add', { 'widgets/spec.md': COMMENTED_ADDED_COLLISION })
    const delegated = binaryOne(
      await binaryIssues(root, 'commented-add'),
      'ADDED failed for header "### Requirement: Widget rendering" - already exists',
    )
    expect(delegated.level).toBe('INFO')
    const { report } = await cospecValidate(root, 'commented-add')
    expect(messages(report)).not.toContain(delegated.message)
  })

  it('10.3 native: a MODIFIED inside a comment whose target is missing is refused', async () => {
    const build = (root: string): void =>
      buildFeat(root, 'commented-mod', { 'widgets/spec.md': COMMENTED_MODIFIED_MISSING })
    const root = mkTempRepo({ git: true })
    build(root)
    const archived = await binaryArchive(build, 'commented-mod')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
    const { report, exitCode } = await cospecValidate(root, 'commented-mod')
    const found = byRule(report, 'archive/target-missing')
    expect(found).toHaveLength(1)
    expect(found[0]?.level).toBe('ERROR')
    expect(found[0]?.line).toBe(
      lineOf(COMMENTED_MODIFIED_MISSING, '### Requirement: Widget nonexistent'),
    )
    expect(exitCode).toBe(1)
  })

  it('10.3 twin: the delegated not-found dry-run INFO is not relayed', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'commented-mod', { 'widgets/spec.md': COMMENTED_MODIFIED_MISSING })
    const delegated = binaryOne(
      await binaryIssues(root, 'commented-mod'),
      'MODIFIED failed for header "### Requirement: Widget nonexistent" - not found',
    )
    expect(delegated.level).toBe('INFO')
    const { report } = await cospecValidate(root, 'commented-mod')
    expect(messages(report)).not.toContain(delegated.message)
  })

  it('10.4 a comment-bearing header missing SHALL/MUST is reported once, by its binary name', async () => {
    const build = (root: string): void =>
      buildFeat(root, 'comment-shall', { 'widgets/spec.md': COMMENT_NAMED_NO_SHALL })
    const root = mkTempRepo({ git: true })
    build(root)
    // A WARNING does not stop the binary's archive; cospec-typed changes keep
    // cospec's ERROR.
    const archived = await binaryArchive(build, 'comment-shall')
    expect(archived.exitCode).toBe(0)
    expect(archived.moved).toBe(true)
    const delegated = binaryOne(
      await binaryIssues(root, 'comment-shall'),
      'should contain SHALL or MUST (RFC 2119',
    )
    expect(delegated.level).toBe('WARNING')
    expect(delegated.message).toContain('"Widget polishing <!-- restated -->"')
    const { report } = await cospecValidate(root, 'comment-shall')
    expect(messages(report)).not.toContain(delegated.message)
    const shape = byRule(report, 'deltas/requirement-shape')
    expect(shape).toHaveLength(1)
    expect(shape[0]?.level).toBe('ERROR')
    expect(shape[0]?.message).toContain('"Widget polishing <!-- restated -->"')
  })

  it('10.5 a commented ### Scenario: keeps its delegated INFO beside a real one', async () => {
    const build = (root: string): void =>
      buildFeat(root, 'two-shallow', { 'widgets/spec.md': SHALLOW_AND_COMMENTED_SCENARIO })
    const root = mkTempRepo({ git: true })
    build(root)
    const archived = await binaryArchive(build, 'two-shallow')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
    const delegated = binaryFind(await binaryIssues(root, 'two-shallow'), '"### Scenario:')
    expect(delegated).toHaveLength(2)
    const at = (header: string): BinaryIssue => {
      const found = delegated.filter(
        (d) => d.line === lineOf(SHALLOW_AND_COMMENTED_SCENARIO, header),
      )
      expect(found).toHaveLength(1)
      return found[0]!
    }
    const commented = at('### Scenario: Commented')
    const shallow = at('### Scenario: Shallow')
    expect(commented.level).toBe('INFO')
    expect(shallow.level).toBe('INFO')

    const { report } = await cospecValidate(root, 'two-shallow')
    const depth = byRule(report, 'deltas/scenario-depth')
    expect(linesOf(depth)).toEqual([
      lineOf(SHALLOW_AND_COMMENTED_SCENARIO, '### Scenario: Shallow'),
    ])
    expect(messages(report)).not.toContain(shallow.message)
    expect(messages(report)).toContain(commented.message)
    // The in-block `### Scenario:` is scenario-depth's alone.
    expect(byRule(report, 'archive/split-requirement')).toEqual([])
  })
})

// --- 11. a header that splits a requirement is refused at pre-flight ----------------------
//
// The binary's archive appends each ADDED/MODIFIED block verbatim, then
// re-validates the rebuilt spec, where every `###` header is a requirement of
// its own. A skipped header inside a block therefore splits it, and the rebuilt
// spec is refused when a piece is left with no scenario.

/** The head of the block has no scenario above the header. */
const SPLIT_BEFORE_SCENARIO = `## ADDED Requirements

### Requirement: Widget thing

The system SHALL do a widget thing.

### Notes inside

The notes stay inside the block.

#### Scenario: Works

- **WHEN** a caller asks
- **THEN** the thing is done
`

/** A nameless header after the scenario is a requirement with none. */
const SPLIT_NAMELESS = `## ADDED Requirements

### Requirement: Widget thing

The system SHALL do a widget thing.

#### Scenario: Works

- **WHEN** a caller asks
- **THEN** the thing is done

### Requirement:
`

/** A header written inside a comment splits the block all the same. */
const SPLIT_COMMENTED = `## ADDED Requirements

### Requirement: Widget thing

The system SHALL do a widget thing.

<!--
### Hidden notes
-->

#### Scenario: Works

- **WHEN** a caller asks
- **THEN** the thing is done
`

/** The same split in a MODIFIED block. */
const SPLIT_MODIFIED = `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested.

### Notes

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered
`

describe('11. a header that splits a requirement is refused at pre-flight', () => {
  for (const [row, name, text, header] of [
    ['11.1', 'split-before', SPLIT_BEFORE_SCENARIO, '### Notes inside'],
    ['11.2', 'split-nameless', SPLIT_NAMELESS, '### Requirement:'],
    ['11.3', 'split-commented', SPLIT_COMMENTED, '### Hidden notes'],
    ['11.4', 'split-modified', SPLIT_MODIFIED, '### Notes'],
  ] as const) {
    const build = (root: string): void => buildFeat(root, name, { 'widgets/spec.md': text })

    it(`${row} native: "${header}" inside a block is an archive/split-requirement ERROR, as the binary archive refuses`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const archived = await binaryArchive(build, name)
      expect(archived.exitCode).not.toBe(0)
      expect(archived.moved).toBe(false)
      const { report, exitCode } = await cospecValidate(root, name)
      const split = byRule(report, 'archive/split-requirement')
      expect(split).toHaveLength(1)
      expect(split[0]?.level).toBe('ERROR')
      expect(split[0]?.line).toBe(lineOf(text, header))
      expect(split[0]?.message).toContain(`"${header}"`)
      // One cospec finding per line: the INFO is left to headers the archive keeps.
      expect(byRule(report, 'deltas/skipped-header')).toEqual([])
      expect(exitCode).toBe(1)
    })

    it(`${row} twin: the delegated skipped-header INFO for "${header}" is not relayed`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const delegated = binaryFind(await binaryIssues(root, name), `Header "${header}"`)
      expect(delegated).toHaveLength(1)
      expect(delegated[0]?.level).toBe('INFO')
      expect(delegated[0]?.line).toBe(lineOf(text, header))
      const { report } = await cospecValidate(root, name)
      expect(messages(report)).not.toContain(delegated[0]?.message)
    })
  }

  it('11.5 an in-block header carrying its own scenario stays an INFO, as the binary archives it', async () => {
    const build = (root: string): void =>
      buildFeat(root, 'harmless', { 'widgets/spec.md': HARMLESS_SKIPPED })
    const root = mkTempRepo({ git: true })
    build(root)
    const archived = await binaryArchive(build, 'harmless')
    expect(archived.exitCode).toBe(0)
    expect(archived.moved).toBe(true)
    const { report, exitCode } = await cospecValidate(root, 'harmless')
    expect(byRule(report, 'archive/split-requirement')).toEqual([])
    expect(linesOf(byRule(report, 'deltas/skipped-header'))).toEqual([
      lineOf(HARMLESS_SKIPPED, '### Documentation Requirements'),
      lineOf(HARMLESS_SKIPPED, '### Notes after'),
    ])
    expect(problems(report)).toEqual([])
    expect(exitCode).toBe(0)
  })

  // Re-pointed in round 3 (verification 16.1): with the split unchecked, the
  // header is cospec's own INFO again, and the binary's INFO is its twin.
  it('11.6 under --fast the split is not checked: the header keeps its INFO, once', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'split-before', { 'widgets/spec.md': SPLIT_BEFORE_SCENARIO })
    const delegated = binaryOne(
      await binaryIssues(root, 'split-before'),
      'Header "### Notes inside"',
    )
    const { report } = await cospecValidate(root, 'split-before', ['--fast'])
    expect(byRule(report, 'archive/split-requirement')).toEqual([])
    expect(linesOf(byRule(report, 'deltas/skipped-header'))).toEqual([
      lineOf(SPLIT_BEFORE_SCENARIO, '### Notes inside'),
    ])
    expect(messages(report)).not.toContain(delegated.message)
  })
})

// --- 12. a structurally invalid living spec is refused at pre-flight ----------------------

const MODIFIED_CACHING = `## MODIFIED Requirements

### Requirement: Widget caching

The system SHALL cache a rendered widget quickly.

#### Scenario: Cache a widget

- **WHEN** a caller requests the same widget twice
- **THEN** the second request is served from cache
`

const LIVING_DUPLICATE = `${LIVING}
### Requirement: Widget rendering

The system SHALL render a widget twice.

#### Scenario: Render again

- **WHEN** a caller requests a widget again
- **THEN** a widget is rendered again
`

/** A requirement header holding `"`, duplicated: the binary quotes it inside its own quotes. */
const QUOTED_REQUIREMENT = `### Requirement: Widget "quoted" name

The system SHALL name a quoted widget.

#### Scenario: Name it

- **WHEN** a caller names a widget
- **THEN** the widget is named
`

const LIVING_DUPLICATE_QUOTED = `${LIVING}
${QUOTED_REQUIREMENT}
${QUOTED_REQUIREMENT}`

const strayUnderPurpose = (stray: string): string =>
  LIVING.replace('## Purpose\n\n', `## Purpose\n\n${stray}\n\n`)

const LIVING_STRAY = strayUnderPurpose('### Requirement: Stray\n\nThe system SHALL stray.')
const LIVING_STRAY_COMMENTED = strayUnderPurpose('<!--\n### Requirement: Stray\n-->')
const LIVING_STRAY_FENCED = strayUnderPurpose('```\n### Requirement: Stray\n```')

describe('12. a structurally invalid living spec is refused at pre-flight', () => {
  for (const [row, name, living, fragment] of [
    ['12.1', 'living-dup', LIVING_DUPLICATE, 'duplicates'],
    ['12.2', 'living-stray', LIVING_STRAY, 'outside'],
    ['12.3', 'living-stray-comment', LIVING_STRAY_COMMENTED, 'outside'],
  ] as const) {
    const build = (root: string): void =>
      buildFeat(root, name, { 'widgets/spec.md': MODIFIED_CACHING }, { living })

    it(`${row} native: a living spec whose requirement ${fragment} is an archive/target-invalid ERROR`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const archived = await binaryArchive(build, name)
      expect(archived.exitCode).not.toBe(0)
      expect(archived.moved).toBe(false)
      const { report, exitCode } = await cospecValidate(root, name)
      const found = byRule(report, 'archive/target-invalid')
      expect(found).toHaveLength(1)
      expect(found[0]?.level).toBe('ERROR')
      expect(found[0]?.message).toContain(fragment)
      expect(exitCode).toBe(1)
    })

    it(`${row} twin: the delegated structurally-invalid dry-run INFO is not relayed`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const delegated = binaryOne(
        await binaryIssues(root, name),
        'target spec is structurally invalid',
      )
      expect(delegated.level).toBe('INFO')
      expect(delegated.message).toContain(fragment)
      const { report } = await cospecValidate(root, name)
      expect(messages(report)).not.toContain(delegated.message)
    })
  }

  // cli-surface-parity row 11.1: the per-line dedupe reads a header holding
  // `"`, which the narrowed `[^"\n]*` pattern missed, reporting one defect twice.
  it('12.5 a duplicated quoted requirement header is reported once, by cospec', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(
      root,
      'living-dup-quoted',
      { 'widgets/spec.md': MODIFIED_CACHING },
      { living: LIVING_DUPLICATE_QUOTED },
    )
    const delegated = binaryOne(
      await binaryIssues(root, 'living-dup-quoted'),
      'target spec is structurally invalid',
    )
    expect(delegated.level).toBe('INFO')
    expect(delegated.message).toContain('Widget "quoted" name')
    const { report, exitCode } = await cospecValidate(root, 'living-dup-quoted')
    const found = byRule(report, 'archive/target-invalid')
    expect(found).toHaveLength(1)
    expect(found[0]?.level).toBe('ERROR')
    expect(messages(report)).not.toContain(respellRemedies(delegated.message))
    expect(relayedMessages(report).filter((m) => m.includes('structurally invalid'))).toEqual([])
    expect(exitCode).toBe(1)
  })

  it('12.4 a fenced requirement header outside ## Requirements is not a defect', async () => {
    const build = (root: string): void =>
      buildFeat(
        root,
        'living-fenced',
        { 'widgets/spec.md': MODIFIED_CACHING },
        { living: LIVING_STRAY_FENCED },
      )
    const root = mkTempRepo({ git: true })
    build(root)
    const archived = await binaryArchive(build, 'living-fenced')
    expect(archived.exitCode).toBe(0)
    expect(archived.moved).toBe(true)
    expect(binaryFind(await binaryIssues(root, 'living-fenced'), 'structurally invalid')).toEqual(
      [],
    )
    const { report, exitCode } = await cospecValidate(root, 'living-fenced')
    expect(byRule(report, 'archive/target-invalid')).toEqual([])
    expect(problems(report)).toEqual([])
    expect(exitCode).toBe(0)
  })
})

// --- 13. the legacy lane keeps upstream's severity for every round-2 shape -----------------

describe('13. the legacy lane relays each round-2 shape at the binary level', () => {
  for (const [name, text, living] of [
    ['legacy-comment-name', REMOVED_AND_ADDED_COMMENT_NAME, LIVING],
    ['legacy-commented-add', COMMENTED_ADDED_COLLISION, LIVING],
    ['legacy-commented-mod', COMMENTED_MODIFIED_MISSING, LIVING],
    ['legacy-comment-shall', COMMENT_NAMED_NO_SHALL, LIVING],
    ['legacy-two-shallow', SHALLOW_AND_COMMENTED_SCENARIO, LIVING],
    ['legacy-split-before', SPLIT_BEFORE_SCENARIO, LIVING],
    ['legacy-split-nameless', SPLIT_NAMELESS, LIVING],
    ['legacy-split-commented', SPLIT_COMMENTED, LIVING],
    ['legacy-split-modified', SPLIT_MODIFIED, LIVING],
    ['legacy-living-dup', MODIFIED_CACHING, LIVING_DUPLICATE],
    ['legacy-living-stray', MODIFIED_CACHING, LIVING_STRAY],
    ['legacy-living-stray-comment', MODIFIED_CACHING, LIVING_STRAY_COMMENTED],
  ] as const)
    it(`13.1 ${name}: every binary finding is relayed at its level, and no cospec rule runs`, async () => {
      const root = mkTempRepo({ git: true })
      buildSpecDriven(root, name, { 'widgets/spec.md': text }, TASKS_DONE, living)
      const bin = await binaryIssues(root, name)
      const { report } = await cospecValidate(root, name)
      const all = issues(report)
      const relayed = all
        .filter((i) => i.rule === 'openspec/validate')
        .map((i) => `${i.level} ${i.message}`)
      // Relayed with each allowlisted remedy spelled through cospec (cli-surface-parity).
      expect(relayed.toSorted()).toEqual(
        bin.map((i) => `${i.level} ${respellRemedies(i.message)}`).toSorted(),
      )
      expect(all.filter((i) => i.rule !== 'openspec/validate').map((i) => i.rule)).toEqual([
        'meta/legacy-schema',
      ])
    })
})

// --- 14. one view model: a fence-aware scan, read verbatim by the archive family ---------
//
// Round 3. Fences are found on the raw lines first, and an HTML comment can
// neither open nor close on a fenced line. The verbatim view (fences masked,
// comments kept — what openspec's readers and its archive see) feeds every
// `archive/*` rule, scenario-preservation included; the comment-masked view
// feeds only the advisory `deltas/*` rules.

/** A `<!--` inside a fenced example, then the scenario the living spec has. */
const FENCED_COMMENT_OPENER = `## MODIFIED Requirements

### Requirement: Widget caching

The system SHALL cache a rendered widget.

#### Scenario: Explain the cache

- **WHEN** a reader asks how the cache works
- **THEN** the cache is explained with an example

\`\`\`html
<!-- cache note
\`\`\`

#### Scenario: Cache a widget

- **WHEN** a caller requests the same widget twice
- **THEN** the second request is served from cache
`

const EXPIRE_SCENARIO = `#### Scenario: Expire a widget

- **WHEN** a minute passes
- **THEN** the cache entry expires
`

const CACHE_THEN = '- **THEN** the second request is served from cache\n'

/** The living `Widget caching` block also carries a scenario inside a multi-line comment. */
const LIVING_COMMENTED_SCENARIO = LIVING.replace(
  CACHE_THEN,
  `${CACHE_THEN}\n<!--\n#### Scenario: Hidden cache rule\n\n- **WHEN** hidden\n- **THEN** still read\n-->\n`,
)

/** Living `Widget caching` carries a trailing comment in its header and two scenarios. */
const LIVING_COMMENT_NAMED = LIVING.replace(
  '### Requirement: Widget caching',
  '### Requirement: Widget caching <!-- c -->',
).replace(CACHE_THEN, `${CACHE_THEN}\n${EXPIRE_SCENARIO}`)

/** The same header, dropping `Expire a widget`. */
const MODIFIED_COMMENT_NAMED = MODIFIED_CACHING.replace(
  '### Requirement: Widget caching',
  '### Requirement: Widget caching <!-- c -->',
)

/** Living `Widget caching` with two scenarios. */
const LIVING_TWO_SCENARIOS = LIVING.replace(CACHE_THEN, `${CACHE_THEN}\n${EXPIRE_SCENARIO}`)

/** A MODIFIED that keeps `Expire a widget` only inside an HTML comment. */
const MODIFIED_KEEPS_IN_COMMENT = `${MODIFIED_CACHING}\n<!--\n${EXPIRE_SCENARIO}-->\n`

/** A UTF-8 BOM before a first-line `## Requirements`: upstream's structure reader keeps it. */
const LIVING_BOM_REQUIREMENTS = `﻿${LIVING.slice(LIVING.indexOf('## Requirements'))}
## Purpose

Real purpose text for the widgets capability.
`

const LIVING_DELTA_HEADER = `${LIVING}\n## ADDED Requirements\n\nStray.\n`
const LIVING_COMMENTED_DELTA_HEADER = `${LIVING}\n<!--\n## ADDED Requirements\n-->\n`

describe('14. one view model: the scan is fence-aware and the archive family reads it verbatim', () => {
  const buildFenced = (root: string): void =>
    buildFeat(root, 'fenced-opener', { 'widgets/spec.md': FENCED_COMMENT_OPENER })

  it('14.1 a "<!--" inside a fenced example hides no scenario, as the binary archives it', async () => {
    const root = mkTempRepo({ git: true })
    buildFenced(root)
    const bin = await binaryIssues(root, 'fenced-opener')
    expect(bin.filter((i) => i.level !== 'INFO')).toEqual([])
    const archived = await binaryArchive(buildFenced, 'fenced-opener')
    expect(archived.exitCode).toBe(0)
    expect(archived.moved).toBe(true)
    const { report, exitCode } = await cospecValidate(root, 'fenced-opener')
    expect(problems(report)).toEqual([])
    expect(exitCode).toBe(0)
  })

  it('14.2 cospec archive archives the same change: its hard gate reads the same scan', async () => {
    const root = mkTempRepo({ git: true })
    buildFenced(root)
    const res = await cospec(['archive', 'fenced-opener'], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(root, 'openspec/changes/fenced-opener'))).toBe(false)
  })

  const buildHiddenLiving = (root: string): void =>
    buildFeat(
      root,
      'hidden-living',
      { 'widgets/spec.md': MODIFIED_CACHING },
      { living: LIVING_COMMENTED_SCENARIO },
    )

  it('14.3 native: a living scenario inside a comment that the MODIFIED omits is archive/scenario-preservation', async () => {
    const root = mkTempRepo({ git: true })
    buildHiddenLiving(root)
    const archived = await binaryArchive(buildHiddenLiving, 'hidden-living')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
    const { report, exitCode } = await cospecValidate(root, 'hidden-living')
    const drops = byRule(report, 'archive/scenario-preservation')
    expect(drops).toHaveLength(1)
    expect(drops[0]?.level).toBe('ERROR')
    expect(drops[0]?.message).toContain('"Hidden cache rule"')
    expect(exitCode).toBe(1)
  })

  it('14.3 twin: the delegated omits-scenario ERROR is not relayed', async () => {
    const root = mkTempRepo({ git: true })
    buildHiddenLiving(root)
    const delegated = binaryOne(await binaryIssues(root, 'hidden-living'), 'omits scenario(s)')
    expect(delegated.level).toBe('ERROR')
    const { report } = await cospecValidate(root, 'hidden-living')
    expect(messages(report)).not.toContain(delegated.message)
  })

  it('14.4 a comment-bearing MODIFIED header dropping a scenario is one finding, by its binary name', async () => {
    const build = (root: string): void =>
      buildFeat(
        root,
        'comment-named-drop',
        { 'widgets/spec.md': MODIFIED_COMMENT_NAMED },
        { living: LIVING_COMMENT_NAMED },
      )
    const root = mkTempRepo({ git: true })
    build(root)
    const archived = await binaryArchive(build, 'comment-named-drop')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
    const delegated = binaryOne(await binaryIssues(root, 'comment-named-drop'), 'omits scenario(s)')
    expect(delegated.message).toContain('"Widget caching <!-- c -->"')
    const { report } = await cospecValidate(root, 'comment-named-drop')
    const drops = byRule(report, 'archive/scenario-preservation')
    expect(drops).toHaveLength(1)
    expect(drops[0]?.message).toContain('MODIFIED "Widget caching <!-- c -->" drops scenario')
    expect(messages(report)).not.toContain(delegated.message)
  })

  it('14.5 a MODIFIED keeping a living scenario only inside a comment is clean, as the binary archives it', async () => {
    const build = (root: string): void =>
      buildFeat(
        root,
        'keeps-in-comment',
        { 'widgets/spec.md': MODIFIED_KEEPS_IN_COMMENT },
        { living: LIVING_TWO_SCENARIOS },
      )
    const root = mkTempRepo({ git: true })
    build(root)
    expect(binaryFind(await binaryIssues(root, 'keeps-in-comment'), 'omits scenario')).toEqual([])
    const archived = await binaryArchive(build, 'keeps-in-comment')
    expect(archived.exitCode).toBe(0)
    expect(archived.moved).toBe(true)
    const { report, exitCode } = await cospecValidate(root, 'keeps-in-comment')
    expect(byRule(report, 'archive/scenario-preservation')).toEqual([])
    expect(problems(report)).toEqual([])
    expect(exitCode).toBe(0)
  })

  for (const [row, name, living, fragment] of [
    ['14.6', 'living-bom', LIVING_BOM_REQUIREMENTS, 'outside'],
    ['14.7', 'living-delta-header', LIVING_DELTA_HEADER, 'delta header'],
    ['14.8', 'living-commented-delta-header', LIVING_COMMENTED_DELTA_HEADER, 'delta header'],
  ] as const) {
    const build = (root: string): void =>
      buildFeat(root, name, { 'widgets/spec.md': MODIFIED_CACHING }, { living })

    it(`${row} native: the living spec's ${fragment} is an archive/target-invalid ERROR, as the binary archive refuses`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const archived = await binaryArchive(build, name)
      expect(archived.exitCode).not.toBe(0)
      expect(archived.moved).toBe(false)
      const { report, exitCode } = await cospecValidate(root, name)
      const found = byRule(report, 'archive/target-invalid')
      expect(found).toHaveLength(1)
      expect(found[0]?.level).toBe('ERROR')
      expect(found[0]?.message).toContain(fragment)
      expect(exitCode).toBe(1)
    })

    it(`${row} twin: the delegated structurally-invalid dry-run INFO is not relayed`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const delegated = binaryOne(
        await binaryIssues(root, name),
        'target spec is structurally invalid',
      )
      expect(delegated.level).toBe('INFO')
      expect(delegated.message.toLowerCase()).toContain(fragment)
      const { report } = await cospecValidate(root, name)
      expect(messages(report)).not.toContain(delegated.message)
    })
  }
})

// --- 15. a skipped header inside a surviving living requirement ---------------------------
//
// The rebuilt spec the archive re-validates keeps every living requirement the
// delta does not replace or remove, verbatim — so a `###` header already inside
// one splits it there exactly as one inside an ADDED block does.

const RENDER_TEXT = 'The system SHALL render a widget when requested.\n\n'

const LIVING_SPLIT = LIVING.replace(RENDER_TEXT, `${RENDER_TEXT}### Notes on rendering\n\n`)
const LIVING_SPLIT_COMMENTED = LIVING.replace(
  RENDER_TEXT,
  `${RENDER_TEXT}<!--\n### Notes on rendering\n-->\n\n`,
)
const LIVING_SPLIT_ONE_LINE_COMMENT = LIVING.replace(
  RENDER_TEXT,
  `${RENDER_TEXT}<!-- ### Notes on rendering -->\n\n`,
)

const MODIFIED_RENDERING = `## MODIFIED Requirements

### Requirement: Widget rendering

The system SHALL render a widget when requested, quickly.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered
`

const RENAMED_RENDERING = `## RENAMED Requirements

- FROM: \`### Requirement: Widget rendering\`
- TO: \`### Requirement: Widget drawing\`
`

describe('15. a skipped header inside a surviving living requirement is refused at pre-flight', () => {
  for (const [row, name, delta, living, what] of [
    ['15.1', 'living-split', MODIFIED_CACHING, LIVING_SPLIT, 'a visible header'],
    [
      '15.2',
      'living-split-comment',
      MODIFIED_CACHING,
      LIVING_SPLIT_COMMENTED,
      'a header in a comment',
    ],
    ['15.3', 'living-split-renamed', RENAMED_RENDERING, LIVING_SPLIT, 'a renamed requirement'],
  ] as const) {
    const build = (root: string): void =>
      buildFeat(root, name, { 'widgets/spec.md': delta }, { living })

    it(`${row} ${what} splitting a living requirement the delta keeps is archive/rebuilt-spec-invalid`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      // The binary's validate never sees it: its dry run stops before the
      // rebuilt spec is re-validated.
      expect((await binaryIssues(root, name)).filter((i) => i.level !== 'INFO')).toEqual([])
      expect(binaryFind(await binaryIssues(root, name), 'Notes on rendering')).toEqual([])
      const archived = await binaryArchive(build, name)
      expect(archived.exitCode).not.toBe(0)
      expect(archived.moved).toBe(false)
      const { report, exitCode } = await cospecValidate(root, name)
      // The living split is one shape of the rebuilt-spec check, which names
      // the requirement left without a scenario and the header that took it.
      expect(byRule(report, 'archive/split-requirement')).toEqual([])
      const split = byRule(report, 'archive/rebuilt-spec-invalid')
      expect(split).toHaveLength(1)
      expect(split[0]?.level).toBe('ERROR')
      expect(split[0]?.message).toContain('"### Notes on rendering"')
      expect(split[0]?.message).toContain('openspec/specs/widgets/spec.md')
      expect(split[0]?.message).toContain(`line ${lineOf(living, '### Notes on rendering')}`)
      expect(exitCode).toBe(1)
    })
  }

  for (const [row, name, delta, living, what] of [
    [
      '15.4',
      'living-split-replaced',
      MODIFIED_RENDERING,
      LIVING_SPLIT,
      'a MODIFIED replacing the split requirement',
    ],
    [
      '15.5',
      'living-one-line-comment',
      MODIFIED_CACHING,
      LIVING_SPLIT_ONE_LINE_COMMENT,
      'a one-line comment, which is no header',
    ],
  ] as const) {
    const build = (root: string): void =>
      buildFeat(root, name, { 'widgets/spec.md': delta }, { living })

    it(`${row} ${what} is clean, as the binary archives it`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const archived = await binaryArchive(build, name)
      expect(archived.exitCode).toBe(0)
      expect(archived.moved).toBe(true)
      const { report, exitCode } = await cospecValidate(root, name)
      expect(byRule(report, 'archive/split-requirement')).toEqual([])
      expect(byRule(report, 'archive/rebuilt-spec-invalid')).toEqual([])
      expect(problems(report)).toEqual([])
      expect(exitCode).toBe(0)
    })
  }
})

// --- 16. --fast keeps the skipped-header INFO wherever the split is not checked -----------

describe('16. under --fast a splitting header keeps its deltas/skipped-header INFO', () => {
  it('16.2 a never-delegated change under --fast still reports the header', async () => {
    const build = (root: string): void =>
      buildFeat(
        root,
        'split-fast-bare',
        { 'widgets/spec.md': SPLIT_BEFORE_SCENARIO },
        { proposal: false },
      )
    const root = mkTempRepo({ git: true })
    build(root)
    await binaryIssues(root, 'split-fast-bare')
    const archived = await binaryArchive(build, 'split-fast-bare')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
    const { report } = await cospecValidate(root, 'split-fast-bare', ['--fast'])
    expect(byRule(report, 'openspec/validate')).toEqual([])
    expect(byRule(report, 'archive/split-requirement')).toEqual([])
    expect(linesOf(byRule(report, 'deltas/skipped-header'))).toEqual([
      lineOf(SPLIT_BEFORE_SCENARIO, '### Notes inside'),
    ])
  })
})

// --- 17. DUPLICATE_CLASSES entries 13-18 ----------------------------------------------------

const ADDED_NO_SCENARIO = `## ADDED Requirements

### Requirement: Widget polishing

The system SHALL polish widgets.
`

/** A bodyless scenario header: the binary appends its empty-scenario hint to the ERROR. */
const ADDED_BARE_SCENARIO = `${ADDED_NO_SCENARIO}\n#### Scenario: Bare\n`

const MODIFIED_NO_SCENARIO = `## MODIFIED Requirements

### Requirement: Widget caching

The system SHALL cache a rendered widget.
`

const RENAMED_DUPLICATE_TO = `## RENAMED Requirements

- FROM: \`### Requirement: Widget rendering\`
- TO: \`### Requirement: Widget drawing\`
- FROM: \`### Requirement: Widget caching\`
- TO: \`### Requirement: Widget drawing\`
`

const RENAMED_TO_ADDED = `## ADDED Requirements

### Requirement: Widget drawing

The system SHALL draw widgets.

#### Scenario: Draw

- **WHEN** a caller draws
- **THEN** it is drawn

${RENAMED_RENDERING}`

const MODIFIED_AND_REMOVED = `${MODIFIED_CACHING}
## REMOVED Requirements

### Requirement: Widget caching
`

const DUPLICATE_ADDED = `## ADDED Requirements

### Requirement: Widget polishing

The system SHALL polish widgets.

#### Scenario: Polish

- **WHEN** a caller polishes
- **THEN** it shines

### Requirement: Widget polishing

The system SHALL polish widgets twice.

#### Scenario: Polish twice

- **WHEN** a caller polishes
- **THEN** it shines twice
`

const RENAMED_DUPLICATE_FROM = `## RENAMED Requirements

- FROM: \`### Requirement: Widget rendering\`
- TO: \`### Requirement: Widget drawing\`
- FROM: \`### Requirement: Widget rendering\`
- TO: \`### Requirement: Widget painting\`
`

const ROUND3_ENTRIES = [
  [
    '13',
    'added-no-scenario',
    ADDED_NO_SCENARIO,
    'must include at least one scenario',
    'deltas/requirement-shape',
    'must include at least one #### Scenario:',
  ],
  [
    '13',
    'added-bare-scenario',
    ADDED_BARE_SCENARIO,
    'must include at least one scenario (a scenario header with no body',
    'deltas/requirement-shape',
    'must include at least one #### Scenario:',
  ],
  [
    '13',
    'modified-no-scenario',
    MODIFIED_NO_SCENARIO,
    'must include at least one scenario',
    'deltas/requirement-shape',
    'must include at least one #### Scenario:',
  ],
  [
    '14',
    'renamed-duplicate-to',
    RENAMED_DUPLICATE_TO,
    'Duplicate TO in RENAMED',
    'archive/added-exists',
    'collides with an existing requirement',
  ],
  [
    '15',
    'renamed-to-added',
    RENAMED_TO_ADDED,
    'RENAMED TO collides with ADDED',
    'archive/added-exists',
    'collides with an ADDED requirement',
  ],
  [
    '16',
    'modified-and-removed',
    MODIFIED_AND_REMOVED,
    'present in both MODIFIED and REMOVED',
    'archive/target-missing',
    'MODIFIED target "Widget caching" no longer exists',
  ],
  [
    '17',
    'duplicate-added',
    DUPLICATE_ADDED,
    'Duplicate requirement in ADDED',
    'archive/added-exists',
    'ADDED "Widget polishing" already exists with different content',
  ],
  [
    '18',
    'renamed-duplicate-from',
    RENAMED_DUPLICATE_FROM,
    'Duplicate FROM in RENAMED',
    'archive/target-missing',
    'RENAMED target "Widget rendering" no longer exists',
  ],
] as const

describe('17. one pinned-message test per round-3 DUPLICATE_CLASSES entry', () => {
  for (const [entry, name, delta, fragment, rule, nativeFragment] of ROUND3_ENTRIES) {
    const build = (root: string): void => buildFeat(root, name, { 'widgets/spec.md': delta })

    it(`entry ${entry} (${name}): "${fragment}" pairs with ${rule}`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const archived = await binaryArchive(build, name)
      expect(archived.exitCode).not.toBe(0)
      expect(archived.moved).toBe(false)
      const delegated = binaryOne(await binaryIssues(root, name), fragment)
      expect(delegated.level).toBe('ERROR')
      const { report } = await cospecValidate(root, name)
      expect(messages(report)).not.toContain(delegated.message)
      expect(byRule(report, rule).filter((i) => i.message.includes(nativeFragment))).toHaveLength(1)
    })
  }

  it('entries 14-18: under --fast every archive/* twin is unchecked and the delegated ERROR is kept', async () => {
    for (const [, name, delta, fragment, rule] of ROUND3_ENTRIES) {
      if (!rule.startsWith('archive/')) continue
      const root = mkTempRepo({ git: true })
      buildFeat(root, name, { 'widgets/spec.md': delta })
      const delegated = binaryOne(await binaryIssues(root, name), fragment)
      const { report } = await cospecValidate(root, name, ['--fast'])
      expect(byRule(report, rule)).toEqual([])
      expect(messages(report)).toContain(delegated.message)
    }
  })
})

// --- 18. the legacy lane keeps upstream's severity for every round-3 shape -----------------

describe('18. the legacy lane relays each round-3 shape at the binary level', () => {
  for (const [name, text, living] of [
    ['legacy-fenced-opener', FENCED_COMMENT_OPENER, LIVING],
    ['legacy-hidden-living', MODIFIED_CACHING, LIVING_COMMENTED_SCENARIO],
    ['legacy-comment-named-drop', MODIFIED_COMMENT_NAMED, LIVING_COMMENT_NAMED],
    ['legacy-keeps-in-comment', MODIFIED_KEEPS_IN_COMMENT, LIVING_TWO_SCENARIOS],
    ['legacy-living-bom', MODIFIED_CACHING, LIVING_BOM_REQUIREMENTS],
    ['legacy-living-delta-header', MODIFIED_CACHING, LIVING_DELTA_HEADER],
    ['legacy-living-commented-delta-header', MODIFIED_CACHING, LIVING_COMMENTED_DELTA_HEADER],
    ['legacy-living-split', MODIFIED_CACHING, LIVING_SPLIT],
    ['legacy-living-split-renamed', RENAMED_RENDERING, LIVING_SPLIT],
    ...ROUND3_ENTRIES.map(
      ([, entryName, delta]) => [`legacy-${entryName}`, delta, LIVING] as const,
    ),
  ] as const)
    it(`18.1 ${name}: every binary finding is relayed at its level, and no cospec rule runs`, async () => {
      const root = mkTempRepo({ git: true })
      buildSpecDriven(root, name, { 'widgets/spec.md': text }, TASKS_DONE, living)
      const bin = await binaryIssues(root, name)
      const { report } = await cospecValidate(root, name)
      const all = issues(report)
      const relayed = all
        .filter((i) => i.rule === 'openspec/validate')
        .map((i) => `${i.level} ${i.message}`)
      // Relayed with each allowlisted remedy spelled through cospec (cli-surface-parity).
      expect(relayed.toSorted()).toEqual(
        bin.map((i) => `${i.level} ${respellRemedies(i.message)}`).toSorted(),
      )
      expect(all.filter((i) => i.rule !== 'openspec/validate').map((i) => i.rule)).toEqual([
        'meta/legacy-schema',
      ])
    })
})

// --- 20. the rebuilt spec the archive re-validates ------------------------------------------
//
// openspec's archive merges the delta into the living spec, then re-validates
// the WHOLE rebuilt spec before writing anything — a step its validate dry run
// never reaches. Its reader takes every header under `## Requirements` as a
// requirement that needs a scenario, so living content the delta never touches
// can abort the archive. `archive/rebuilt-spec-invalid` rebuilds the spec the
// same way and runs the same validation.

const REQUIREMENTS_HEADER = '## Requirements\n\n'
const inPreamble = (text: string): string =>
  LIVING.replace(REQUIREMENTS_HEADER, `${REQUIREMENTS_HEADER}${text}`)
const CACHE_SCENARIO = `#### Scenario: Cache a widget

- **WHEN** a caller requests the same widget twice
- **THEN** the second request is served from cache
`
const cachingScenario = (text: string): string => LIVING.replace(CACHE_SCENARIO, text)
const CACHE_TEXT = 'The system SHALL cache a rendered widget.\n\n'

const LIVING_LOOSE_SCENARIO = inPreamble('#### Scenario: Loose\n\n- **WHEN** x\n- **THEN** y\n\n')
const LIVING_PREAMBLE_NOTES = inPreamble('### Notes\n\nSome prose.\n\n')
const LIVING_PREAMBLE_COMMENTED = inPreamble('<!--\n### Notes\n-->\n\n')
const LIVING_NO_SCENARIO = cachingScenario('')
const LIVING_BARE_SCENARIO = cachingScenario('#### Scenario: Cache a widget\n')
const LIVING_FENCED_SCENARIO = cachingScenario(
  '```\n#### Scenario: Cache a widget\n\n- **WHEN** x\n```\n',
)
const LIVING_COMMENTED_DRAFT = `${LIVING}\n<!--\n### Requirement: Draft\n\nThe system SHALL draft.\n-->\n`
const LIVING_H1_INSIDE = LIVING.replace(CACHE_TEXT, `${CACHE_TEXT}# Aside\n\n`)
const LIVING_EMPTY_BODY = LIVING.replace(CACHE_TEXT, '')
const LIVING_EMPTY_PURPOSE = LIVING.replace('Real purpose text for the widgets capability.\n\n', '')
const LIVING_NO_PURPOSE = LIVING.replace(
  '## Purpose\n\nReal purpose text for the widgets capability.\n\n',
  '',
)
const LIVING_REQUIREMENTS_IN_PURPOSE = LIVING.replace(
  'Real purpose text for the widgets capability.\n',
  'Real purpose text for the widgets capability.\n\n### Requirements\n\nnot really\n',
)

const REMOVED_BOTH = `## REMOVED Requirements

### Requirement: Widget rendering

### Requirement: Widget caching
`

const POLISH_SCENARIO = `#### Scenario: Polish

- **WHEN** a caller polishes
- **THEN** it shines
`
const addedPolishing = (body: string): string => `## ADDED Requirements

### Requirement: Widget polishing

The system SHALL polish widgets.

${body}`

/** A level-1 header between the text and the scenario re-parents the scenario. */
const ADDED_H1_BEFORE_SCENARIO = addedPolishing(`# Aside\n\n${POLISH_SCENARIO}`)
/** The same header after the scenario leaves the requirement whole. */
const ADDED_H1_AFTER_SCENARIO = addedPolishing(`${POLISH_SCENARIO}\n# Aside\n\ntext\n`)
/** A nameless `###` header between two scenarios: a requirement with no text. */
const ADDED_BLANK_HEADER = addedPolishing(
  `${POLISH_SCENARIO}\n###   \n\n${POLISH_SCENARIO.replace('Polish', 'Polish again')}`,
)

/** A new capability's delta Purpose holding a `### Requirements` heading. */
const GADGETS_PURPOSE_HEADING = `## Purpose

Gadgets purpose that is long enough to clear the fifty character bar.

### Requirements

${addedPolishing(POLISH_SCENARIO)}`

const RETIRE_YAML = 'schema: feat\ncreated: 2026-07-06\nretire_capabilities: true\n'

const REBUILT = 'archive/rebuilt-spec-invalid'

/** `lineOf` for fixture tables built outside a test: 0 when absent, which no message says. */
const lineNo = (text: string, line: string): number => text.split('\n').indexOf(line) + 1

interface RebuiltRow {
  row: string
  name: string
  living: string
  specs: Record<string, string>
  /** fragments the one finding's message must carry. */
  says: string[]
  yaml?: string
}

const REBUILT_REFUSED: RebuiltRow[] = [
  {
    row: '20.1',
    name: 'rb-loose-scenario',
    living: LIVING_LOOSE_SCENARIO,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: [
      '"#### Scenario: Loose"',
      `line ${lineNo(LIVING_LOOSE_SCENARIO, '#### Scenario: Loose')} of openspec/specs/widgets/spec.md`,
      'no scenario',
    ],
  },
  {
    row: '20.2',
    name: 'rb-preamble-notes',
    living: LIVING_PREAMBLE_NOTES,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: [
      '"### Notes"',
      `line ${lineNo(LIVING_PREAMBLE_NOTES, '### Notes')} of openspec/specs/widgets/spec.md`,
      'no scenario',
    ],
  },
  {
    row: '20.3',
    name: 'rb-preamble-commented',
    living: LIVING_PREAMBLE_COMMENTED,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: [
      '"### Notes"',
      `line ${lineNo(LIVING_PREAMBLE_COMMENTED, '### Notes')} of openspec/specs/widgets/spec.md`,
    ],
  },
  {
    row: '20.4',
    name: 'rb-no-scenario',
    living: LIVING_NO_SCENARIO,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: [
      'requirement "Widget caching"',
      `line ${lineNo(LIVING_NO_SCENARIO, '### Requirement: Widget caching')} of openspec/specs/widgets/spec.md`,
      'no scenario',
    ],
  },
  {
    row: '20.5',
    name: 'rb-bare-scenario',
    living: LIVING_BARE_SCENARIO,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: ['requirement "Widget caching"', 'no scenario'],
  },
  {
    row: '20.6',
    name: 'rb-fenced-scenario',
    living: LIVING_FENCED_SCENARIO,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: ['requirement "Widget caching"', 'no scenario'],
  },
  {
    row: '20.7',
    name: 'rb-commented-draft',
    living: LIVING_COMMENTED_DRAFT,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: [
      'requirement "Draft"',
      `line ${lineNo(LIVING_COMMENTED_DRAFT, '### Requirement: Draft')} of openspec/specs/widgets/spec.md`,
    ],
  },
  {
    row: '20.8',
    name: 'rb-living-h1',
    living: LIVING_H1_INSIDE,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: ['requirement "Widget caching"', 'no scenario'],
  },
  {
    row: '20.9',
    name: 'rb-empty-body',
    living: LIVING_EMPTY_BODY,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: ['requirement "Widget caching"', 'no text'],
  },
  {
    row: '20.10',
    name: 'rb-empty-purpose',
    living: LIVING_EMPTY_PURPOSE,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: ['## Purpose'],
  },
  {
    row: '20.11',
    name: 'rb-no-purpose',
    living: LIVING_NO_PURPOSE,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: ['## Purpose'],
  },
  {
    row: '20.12',
    name: 'rb-removes-all',
    living: LIVING,
    specs: { 'widgets/spec.md': REMOVED_BOTH },
    says: ['no requirement left'],
  },
  {
    row: '20.13',
    name: 'rb-requirements-in-purpose',
    living: LIVING_REQUIREMENTS_IN_PURPOSE,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: [
      '"### Requirements"',
      `line ${lineNo(LIVING_REQUIREMENTS_IN_PURPOSE, '### Requirements')} of openspec/specs/widgets/spec.md`,
    ],
  },
  {
    row: '20.14',
    name: 'rb-new-purpose-heading',
    living: LIVING,
    specs: { 'gadgets/spec.md': GADGETS_PURPOSE_HEADING },
    says: ['"### Requirements"'],
  },
]

const REBUILT_ARCHIVED: RebuiltRow[] = [
  {
    row: '20.20',
    name: 'rb-commented-scenario',
    living: cachingScenario(`<!--\n${CACHE_SCENARIO}-->\n`),
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: [],
  },
  {
    row: '20.21',
    name: 'rb-h5-scenario',
    living: cachingScenario('##### Cache a widget\n\n- **WHEN** x\n'),
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: [],
  },
  {
    row: '20.22',
    name: 'rb-preamble-one-line-comment',
    living: inPreamble('<!-- ### Notes -->\n\n'),
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: [],
  },
  {
    row: '20.23',
    name: 'rb-preamble-prose',
    living: inPreamble('Some prose, and **Notes** in bold, before the first requirement.\n\n'),
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: [],
  },
  {
    row: '20.24',
    name: 'rb-no-requirements-section',
    living:
      '# Widgets Specification\n\n## Purpose\n\nReal purpose text for the widgets capability.\n',
    specs: { 'widgets/spec.md': addedPolishing(POLISH_SCENARIO) },
    says: [],
  },
  {
    row: '20.25',
    name: 'rb-removes-all-retired',
    living: LIVING,
    specs: { 'widgets/spec.md': REMOVED_BOTH },
    says: [],
    yaml: RETIRE_YAML,
  },
  {
    row: '20.26',
    name: 'rb-h1-after-scenario',
    living: LIVING,
    specs: { 'widgets/spec.md': ADDED_H1_AFTER_SCENARIO },
    says: [],
  },
  {
    row: '20.27',
    name: 'rb-second-requirements',
    living: `${LIVING}\n## Requirements\n\n### Notes\n`,
    specs: { 'widgets/spec.md': MODIFIED_RENDERING },
    says: [],
  },
  {
    row: '20.28',
    name: 'rb-new-capability',
    living: LIVING,
    specs: { 'gadgets/spec.md': addedPolishing(POLISH_SCENARIO) },
    says: [],
  },
]

function buildRebuilt(root: string, r: RebuiltRow, proposal = true): void {
  buildFeat(root, r.name, r.specs, { living: r.living, proposal })
  if (r.yaml !== undefined)
    writeFiles(root, { [`openspec/changes/${r.name}/.openspec.yaml`]: r.yaml })
}

describe('20. the rebuilt spec is validated as the archive validates it', () => {
  for (const r of REBUILT_REFUSED) {
    const build = (root: string): void => buildRebuilt(root, r)

    it(`${r.row} ${r.name}: the binary archive refuses the rebuilt spec, and so does cospec`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      // The binary's validate never sees it: its dry run stops before the
      // rebuilt spec is re-validated.
      expect((await binaryIssues(root, r.name)).filter((i) => i.level !== 'INFO')).toEqual([])
      const archived = await binaryArchive(build, r.name)
      expect(archived.exitCode).not.toBe(0)
      expect(archived.moved).toBe(false)
      const { report, exitCode } = await cospecValidate(root, r.name)
      const found = byRule(report, REBUILT)
      expect(found).toHaveLength(1)
      expect(found[0]?.level).toBe('ERROR')
      for (const fragment of r.says) expect(found[0]?.message).toContain(fragment)
      expect(byRule(report, 'archive/target-invalid')).toEqual([])
      expect(byRule(report, 'archive/split-requirement')).toEqual([])
      expect(exitCode).toBe(1)
    })
  }

  for (const r of REBUILT_ARCHIVED) {
    const build = (root: string): void => buildRebuilt(root, r)

    it(`${r.row} ${r.name}: the binary archives it, and cospec is clean`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      await binaryIssues(root, r.name)
      const archived = await binaryArchive(build, r.name)
      expect(archived.exitCode).toBe(0)
      expect(archived.moved).toBe(true)
      const { report, exitCode } = await cospecValidate(root, r.name)
      expect(byRule(report, REBUILT)).toEqual([])
      expect(problems(report)).toEqual([])
      expect(exitCode).toBe(0)
    })
  }

  it('20.15 a level-1 header inside a delta block re-parents its scenario: refused on the delta line', async () => {
    const build = (root: string): void =>
      buildFeat(root, 'rb-delta-h1', { 'widgets/spec.md': ADDED_H1_BEFORE_SCENARIO })
    const root = mkTempRepo({ git: true })
    build(root)
    expect(await binaryIssues(root, 'rb-delta-h1')).toEqual([])
    const archived = await binaryArchive(build, 'rb-delta-h1')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
    const { report, exitCode } = await cospecValidate(root, 'rb-delta-h1')
    const found = byRule(report, REBUILT)
    expect(found).toHaveLength(1)
    expect(found[0]?.path).toBe('specs/widgets/spec.md')
    expect(found[0]?.line).toBe(
      lineOf(ADDED_H1_BEFORE_SCENARIO, '### Requirement: Widget polishing'),
    )
    expect(found[0]?.message).toContain('requirement "Widget polishing"')
    expect(exitCode).toBe(1)
  })

  it('20.16 a nameless ### between two scenarios is a split leaving a requirement with no text', async () => {
    const build = (root: string): void =>
      buildFeat(root, 'rb-blank-header', { 'widgets/spec.md': ADDED_BLANK_HEADER })
    const root = mkTempRepo({ git: true })
    build(root)
    const delegated = binaryOne(await binaryIssues(root, 'rb-blank-header'), 'Header "### "')
    expect(delegated.level).toBe('INFO')
    const archived = await binaryArchive(build, 'rb-blank-header')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
    const { report, exitCode } = await cospecValidate(root, 'rb-blank-header')
    const split = byRule(report, 'archive/split-requirement')
    expect(split.map((i) => [i.level, i.line])).toEqual([
      ['ERROR', lineOf(ADDED_BLANK_HEADER, '###   ')],
    ])
    expect(split[0]?.message).toContain('no text')
    expect(byRule(report, 'deltas/skipped-header')).toEqual([])
    expect(byRule(report, REBUILT)).toEqual([])
    expect(messages(report)).not.toContain(delegated.message)
    expect(exitCode).toBe(1)
  })

  it('20.30 cospec archive refuses a rebuilt-spec defect before delegating', async () => {
    const r = REBUILT_REFUSED.find((x) => x.name === 'rb-preamble-notes')!
    const root = mkTempRepo({ git: true })
    buildRebuilt(root, r)
    const res = await cospec(['archive', r.name], { cwd: root })
    expect(res.exitCode).not.toBe(0)
    expect(`${res.stdout}${res.stderr}`).toContain(REBUILT)
    expect(existsSync(join(root, `openspec/changes/${r.name}`))).toBe(true)
  })

  it('20.31 cospec archive archives a living spec with no ## Requirements, as the binary does', async () => {
    const r = REBUILT_ARCHIVED.find((x) => x.name === 'rb-no-requirements-section')!
    const root = mkTempRepo({ git: true })
    buildRebuilt(root, r)
    const res = await cospec(['archive', r.name], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(root, `openspec/changes/${r.name}`))).toBe(false)
  })

  it('20.32 a never-delegated change reports the same rebuilt-spec defect', async () => {
    const r = REBUILT_REFUSED.find((x) => x.name === 'rb-preamble-notes')!
    const root = mkTempRepo({ git: true })
    buildRebuilt(root, { ...r, name: 'rb-preamble-notes-bare' }, false)
    const { report } = await cospecValidate(root, 'rb-preamble-notes-bare')
    expect(byRule(report, 'openspec/validate')).toEqual([])
    expect(byRule(report, REBUILT)).toHaveLength(1)
  })
})

// --- 20.40 the port rebuilds what the binary writes, byte for byte -------------------------

const REMOVED_CACHING = `## REMOVED Requirements

- \`### Requirement: Widget caching\`
`

const GADGETS_WITH_PURPOSE = `## Purpose

Gadgets purpose that is long enough to clear the fifty character bar.

${addedPolishing(POLISH_SCENARIO)}`

describe('20.40 the rebuilt spec the port builds is the spec the binary archive writes', () => {
  const shapes: [string, string | undefined, string, Record<string, string>][] = [
    // A retired capability's spec is deleted, not written.
    ...REBUILT_ARCHIVED.filter((r) => r.yaml === undefined).map(
      (r) =>
        [r.name, r.living, Object.keys(r.specs)[0]!.split('/')[0]!, r.specs] as [
          string,
          string,
          string,
          Record<string, string>,
        ],
    ),
    ['bb-renamed', LIVING, 'widgets', { 'widgets/spec.md': RENAMED_RENDERING }],
    ['bb-removed', LIVING, 'widgets', { 'widgets/spec.md': REMOVED_CACHING }],
    [
      'bb-mixed',
      inPreamble('Some prose.\n\n\n\n'),
      'widgets',
      {
        'widgets/spec.md': `${RENAMED_RENDERING}\n${MODIFIED_CACHING}\n${addedPolishing(POLISH_SCENARIO)}`,
      },
    ],
    ['bb-fenced', LIVING, 'widgets', { 'widgets/spec.md': FENCED_COMMENT_OPENER }],
    ['bb-new-purpose', LIVING, 'gadgets', { 'gadgets/spec.md': GADGETS_WITH_PURPOSE }],
  ]
  for (const [name, living, capability, specs] of shapes)
    it(`20.40 ${name}`, async () => {
      const root = mkTempRepo({ git: true })
      buildFeat(root, `bb-${name}`, specs, { living })
      const livingPath = join(root, `openspec/specs/${capability}/spec.md`)
      const before = existsSync(livingPath) ? readFileSync(livingPath, 'utf8') : undefined
      const deltaText = Object.values(specs)[0]!
      const rebuilt = rebuildSpec({
        capability,
        changeName: `bb-${name}`,
        living: before,
        deltaText,
        delta: parseDeltaSpec(deltaText, `specs/${capability}/spec.md`, capability),
      })
      const res = await openspec(['archive', `bb-${name}`, '-y'], root)
      expect(res.exitCode).toBe(0)
      expect(rebuilt?.lines.map((l) => l.text).join('\n')).toBe(
        readFileSync(livingPath, 'utf8').replace(/\n$/, ''),
      )
    })
})

// --- 21. DUPLICATE_CLASSES entries 19-24 ----------------------------------------------------

const RENAMED_THEN_MODIFIED_OLD = `${RENAMED_RENDERING}\n${MODIFIED_RENDERING}`

const ORPHAN_UNDER_NOTES = `${MODIFIED_CACHING}
## Notes

### Requirement: Stray

The system SHALL stray.

#### Scenario: Stray

- **WHEN** x
- **THEN** y
`

const ORPHAN_ABOVE_FIRST = `### Requirement: Stray

The system SHALL stray.

#### Scenario: Stray

- **WHEN** x
- **THEN** y

${MODIFIED_CACHING}`

const HEADERLESS = `# Widgets

### Requirement: Widget polishing

The system SHALL polish widgets.

${POLISH_SCENARIO}`

const BLANK_SPLIT = MODIFIED_CACHING.replace(
  'The system SHALL cache a rendered widget quickly.\n\n',
  'The system SHALL cache a rendered widget quickly.\n\n###   \n\n',
)

const GADGETS_ADDED_AND_RENAMED = `${addedPolishing(POLISH_SCENARIO)}\n${RENAMED_RENDERING}`

/** Two distinct names, so no ERROR on the file hides the binary's archive-preflight INFO. */
const GADGETS_ADDED_AND_MODIFIED_OTHER = `${addedPolishing(POLISH_SCENARIO)}
## MODIFIED Requirements

### Requirement: Other

The system SHALL do other things.

#### Scenario: Other

- **WHEN** x
- **THEN** y
`

const ROUND4_ENTRIES = [
  [
    '19',
    'rn-then-mod-old',
    { 'widgets/spec.md': RENAMED_THEN_MODIFIED_OLD },
    'MODIFIED references old name from RENAMED',
    'ERROR',
    'archive/target-missing',
    'renamed it to "Widget drawing"',
  ],
  [
    '20',
    'newcap-modified',
    { 'gadgets/spec.md': GADGETS_ADDED_AND_MODIFIED_OTHER },
    'target spec does not exist; only ADDED requirements are allowed',
    'INFO',
    'archive/new-spec-non-added',
    "targets capability 'gadgets'",
  ],
  [
    '20',
    'newcap-renamed',
    { 'gadgets/spec.md': GADGETS_ADDED_AND_RENAMED },
    'target spec does not exist; only ADDED requirements are allowed',
    'INFO',
    'archive/new-spec-non-added',
    "targets capability 'gadgets'",
  ],
  [
    '21',
    'orphan-under-notes',
    { 'widgets/spec.md': ORPHAN_UNDER_NOTES },
    'is under "## Notes", which is not a delta section',
    'WARNING',
    'deltas/orphaned-requirement',
    'requirement "Stray" is under',
  ],
  [
    '21',
    'orphan-above-first',
    { 'widgets/spec.md': ORPHAN_ABOVE_FIRST },
    'is above the first "## " section',
    'WARNING',
    'deltas/orphaned-requirement',
    'requirement "Stray" is above',
  ],
  [
    '22',
    'headerless-sections',
    { 'widgets/spec.md': HEADERLESS },
    'No delta sections found',
    'ERROR',
    'deltas/header-present',
    'no recognized delta header',
  ],
  [
    '23',
    'headerless-change',
    { 'widgets/spec.md': HEADERLESS },
    'Change must have at least one delta',
    'ERROR',
    'deltas/header-present',
    'no recognized delta header',
  ],
  [
    '24',
    'blank-header-split',
    { 'widgets/spec.md': BLANK_SPLIT },
    'Header "### " in MODIFIED Requirements',
    'INFO',
    'archive/split-requirement',
    'header "### " inside MODIFIED "Widget caching"',
  ],
] as const

describe('21. one pinned-message test per round-4 DUPLICATE_CLASSES entry', () => {
  for (const [entry, name, specs, fragment, level, rule, nativeFragment] of ROUND4_ENTRIES) {
    const build = (root: string): void => buildFeat(root, name, { ...specs })

    it(`entry ${entry} (${name}): "${fragment}" pairs with ${rule}`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const delegated = binaryOne(await binaryIssues(root, name), fragment)
      expect(delegated.level).toBe(level)
      const { report } = await cospecValidate(root, name)
      expect(messages(report)).not.toContain(delegated.message)
      expect(byRule(report, rule).filter((i) => i.message.includes(nativeFragment))).toHaveLength(1)
    })
  }

  it('entries 21-24 under --fast: the deltas/* twins still fire, so the binary twin is dropped', async () => {
    for (const [, name, specs, fragment, , rule] of ROUND4_ENTRIES) {
      if (rule.startsWith('archive/') && rule !== 'archive/split-requirement') continue
      const root = mkTempRepo({ git: true })
      buildFeat(root, `${name}-fast`, { ...specs })
      const delegated = binaryOne(await binaryIssues(root, `${name}-fast`), fragment)
      const { report } = await cospecValidate(root, `${name}-fast`, ['--fast'])
      expect(messages(report)).not.toContain(delegated.message)
    }
  })

  it('entries 19-20 under --fast: the archive/* twin is unchecked and the binary finding is kept', async () => {
    for (const [, name, specs, fragment, , rule] of ROUND4_ENTRIES) {
      if (!rule.startsWith('archive/') || rule === 'archive/split-requirement') continue
      const root = mkTempRepo({ git: true })
      buildFeat(root, `${name}-fast`, { ...specs })
      const delegated = binaryOne(await binaryIssues(root, `${name}-fast`), fragment)
      const { report } = await cospecValidate(root, `${name}-fast`, ['--fast'])
      expect(byRule(report, rule)).toEqual([])
      expect(messages(report)).toContain(delegated.message)
    }
  })
})

// --- 22. a change cospec never delegates is refused on every conflict shape -----------------
//
// With no proposal.md the binary is never asked, so a conflict cospec only
// learned about from the relayed binary finding passed its own rules. Each
// shape the binary's validate refuses now has a native finding.

const DUPLICATE_MODIFIED = `${MODIFIED_CACHING}
### Requirement: Widget caching

The system SHALL cache a rendered widget again.

${CACHE_SCENARIO}`

const DUPLICATE_REMOVED = `## REMOVED Requirements

### Requirement: Widget caching

### Requirement: Widget caching
`

const RENAMED_AND_REMOVED = `${RENAMED_RENDERING}
## REMOVED Requirements

### Requirement: Widget rendering
`

const RENAMED_AND_REMOVED_FOLD = `${RENAMED_RENDERING}
## REMOVED Requirements

### Requirement: widget  rendering
`

const CONFLICT_SHAPES = [
  [
    'dup-added',
    DUPLICATE_ADDED,
    'Duplicate requirement in ADDED',
    'archive/added-exists',
    'Widget polishing',
  ],
  [
    'dup-modified',
    DUPLICATE_MODIFIED,
    'Duplicate requirement in MODIFIED',
    'archive/op-conflict',
    'Widget caching',
  ],
  [
    'dup-removed',
    DUPLICATE_REMOVED,
    'Duplicate requirement in REMOVED',
    'archive/op-conflict',
    'Widget caching',
  ],
  [
    'dup-from',
    RENAMED_DUPLICATE_FROM,
    'Duplicate FROM in RENAMED',
    'archive/target-missing',
    'Widget rendering',
  ],
  [
    'dup-to',
    RENAMED_DUPLICATE_TO,
    'Duplicate TO in RENAMED',
    'archive/added-exists',
    'Widget drawing',
  ],
  [
    'mod-and-removed',
    MODIFIED_AND_REMOVED,
    'present in both MODIFIED and REMOVED',
    'archive/target-missing',
    'Widget caching',
  ],
  [
    'mod-and-added',
    LIVING_ADDED_IDENTICAL_AND_MODIFIED,
    'present in both MODIFIED and ADDED',
    'archive/added-exists',
    'Widget rendering',
  ],
  [
    'added-and-removed',
    REMOVED_AND_ADDED,
    'present in both ADDED and REMOVED',
    'archive/added-exists',
    'Widget rendering',
  ],
  [
    'renamed-and-removed',
    RENAMED_AND_REMOVED,
    'present in both RENAMED and REMOVED',
    'archive/op-conflict',
    'Widget rendering',
  ],
  [
    'renamed-and-removed-fold',
    RENAMED_AND_REMOVED_FOLD,
    'present in both RENAMED and REMOVED',
    'archive/op-conflict',
    'Widget rendering',
  ],
  [
    'modified-old-name',
    RENAMED_THEN_MODIFIED_OLD,
    'MODIFIED references old name from RENAMED',
    'archive/target-missing',
    'Widget rendering',
  ],
  [
    'renamed-to-added',
    RENAMED_TO_ADDED,
    'RENAMED TO collides with ADDED',
    'archive/added-exists',
    'Widget drawing',
  ],
] as const

describe('22. a never-delegated change is refused natively on every conflict shape', () => {
  for (const [name, delta, fragment, rule, requirement] of CONFLICT_SHAPES) {
    const bare = `bare-${name}`

    it(`22.1 ${name}: no relay, and ${rule} names "${requirement}"`, async () => {
      const root = mkTempRepo({ git: true })
      buildFeat(root, bare, { 'widgets/spec.md': delta }, { proposal: false })
      expect(binaryOne(await binaryIssues(root, bare), fragment).level).toBe('ERROR')
      const archived = await binaryArchive(
        (r) => buildFeat(r, bare, { 'widgets/spec.md': delta }, { proposal: false }),
        bare,
      )
      expect(archived.exitCode).not.toBe(0)
      expect(archived.moved).toBe(false)
      const { report, exitCode } = await cospecValidate(root, bare)
      expect(byRule(report, 'openspec/validate')).toEqual([])
      const found = byRule(report, rule).filter(
        (i) => i.level === 'ERROR' && i.message.includes(`"${requirement}"`),
      )
      expect(found.length).toBeGreaterThanOrEqual(1)
      expect(found.every((i) => i.path === 'specs/widgets/spec.md')).toBe(true)
      expect(exitCode).toBe(1)
    })
  }

  for (const [name, delta, fragment] of CONFLICT_SHAPES.filter(
    ([, , , rule]) => rule === 'archive/op-conflict',
  )) {
    it(`22.2 entry 25 (${name}): the delegated "${fragment}" pairs with archive/op-conflict`, async () => {
      const root = mkTempRepo({ git: true })
      buildFeat(root, name, { 'widgets/spec.md': delta })
      const delegated = binaryOne(await binaryIssues(root, name), fragment)
      expect(delegated.level).toBe('ERROR')
      const { report } = await cospecValidate(root, name)
      expect(messages(report)).not.toContain(delegated.message)
      expect(byRule(report, 'archive/op-conflict')).toHaveLength(1)
    })
  }
})

// --- 23. the legacy lane keeps upstream's severity for every round-4 shape -----------------

describe('23. the legacy lane relays each round-4 shape at the binary level', () => {
  const legacyRows: [string, Record<string, string>, string][] = [
    ...[...REBUILT_REFUSED, ...REBUILT_ARCHIVED].map(
      (r) => [`legacy-${r.name}`, r.specs, r.living] as [string, Record<string, string>, string],
    ),
    ['legacy-rb-delta-h1', { 'widgets/spec.md': ADDED_H1_BEFORE_SCENARIO }, LIVING],
    ['legacy-rb-blank-header', { 'widgets/spec.md': ADDED_BLANK_HEADER }, LIVING],
    ...ROUND4_ENTRIES.map(
      ([, name, specs]) =>
        [`legacy-${name}`, { ...specs }, LIVING] as [string, Record<string, string>, string],
    ),
    ...CONFLICT_SHAPES.map(
      ([name, delta]) =>
        [`legacy-conflict-${name}`, { 'widgets/spec.md': delta }, LIVING] as [
          string,
          Record<string, string>,
          string,
        ],
    ),
  ]
  for (const [name, specs, living] of legacyRows)
    it(`23.1 ${name}: every binary finding is relayed at its level, and no cospec rule runs`, async () => {
      const root = mkTempRepo({ git: true })
      buildSpecDriven(root, name, specs, TASKS_DONE, living)
      const bin = await binaryIssues(root, name)
      const { report } = await cospecValidate(root, name)
      const all = issues(report)
      const relayed = all
        .filter((i) => i.rule === 'openspec/validate')
        .map((i) => `${i.level} ${i.message}`)
      // Relayed with each allowlisted remedy spelled through cospec (cli-surface-parity).
      expect(relayed.toSorted()).toEqual(
        bin.map((i) => `${i.level} ${respellRemedies(i.message)}`).toSorted(),
      )
      expect(all.filter((i) => i.rule !== 'openspec/validate').map((i) => i.rule)).toEqual([
        'meta/legacy-schema',
      ])
    })
})

// --- 26. retire_capabilities retires only what the archive retires ------------------------
//
// The marker deletes a spec only on the archive's own decision (1.13.1
// `decideSpecOutcome`): the rebuilt spec's only ERROR is "no requirements", at
// whatever level the header read as the Requirements section sits; no
// requirement block survives; this change removed one; and nothing in the spec
// sits outside what the merge can name (`contentTheMergeCannotName`) — the
// removed blocks' own prose and comments included. Otherwise the archive writes
// the spec, and its validation refuses it.

const HIDDEN_SCENARIO = '#### Scenario: Hidden\n\n- **WHEN** x\n- **THEN** y\n'
const CACHING_HEADER = '### Requirement: Widget caching\n'
const PURPOSE_LINE = 'Real purpose text for the widgets capability.\n'
const LIVING_NO_REQUIREMENTS = `# Widgets Specification\n\n## Purpose\n\n${PURPOSE_LINE}`
const REMOVED_RENDERING = `## REMOVED Requirements

### Requirement: Widget rendering

**Reason**: gone
`
const REMOVED_NOTHING_THERE = REMOVED_RENDERING.replace('Widget rendering', 'Nonexistent thing')

/** Living shapes whose spec a REMOVED of both requirements empties, but cannot retire. */
const RETIRE_BLOCKED: [string, string][] = [
  ['prose-above', inPreamble('Intro prose.\n\n')],
  ['comment-above', inPreamble('<!-- ### Requirement: Draft -->\n\n')],
  ['fence-above', inPreamble('```md\n### Requirement: Fenced\n```\n\n')],
  ['unterminated-comment-above', inPreamble('<!-- todo\n\n')],
  [
    'section-above',
    LIVING.replace(REQUIREMENTS_HEADER, `## Glossary\n\nTerms.\n\n${REQUIREMENTS_HEADER}`),
  ],
  ['notes-between', LIVING.replace(CACHING_HEADER, `### Notes\n\nA note.\n\n${CACHING_HEADER}`)],
  ['commented-scenario', `${LIVING}\n<!--\n${HIDDEN_SCENARIO}-->\n`],
  ['one-line-commented-scenario', `${LIVING}\n<!-- #### Scenario: Hidden -->\n`],
  ['comment-around-removed', `${LIVING.replace(CACHING_HEADER, `<!--\n${CACHING_HEADER}`)}-->\n`],
  ['unterminated-comment-in-removed', `${LIVING}\n<!-- note\n`],
  ['blank-split', `${LIVING}\n###   \n\n${HIDDEN_SCENARIO}`],
  ['blank-split-no-scenario', `${LIVING}\n###   \n\ntext\n`],
  ['notes-after', `${LIVING}\n### Notes\n\nA note.\n`],
  ['notes-with-scenario', `${LIVING}\n### Notes\n\nA note.\n\n${HIDDEN_SCENARIO}`],
  ['stray-h4', `${LIVING}\n#### Stray\n\nstray text\n`],
  ['aside', `${LIVING}\n# Aside\n\nAside text.\n`],
  ['prose-after', `${LIVING}\nA trailing note after the scenarios.\n`],
  ['table-after', `${LIVING}\n| a | b |\n`],
  ['trailing-section', `${LIVING}\n## Notes\n\nTrailing.\n`],
]

/** A living spec with no requirement to remove: the archive writes it, and refuses it. */
const RETIRE_NOTHING_REMOVED: [string, string, string][] = [
  ['no-requirements-remove-one', LIVING_NO_REQUIREMENTS, REMOVED_RENDERING],
  ['no-requirements-remove-both', LIVING_NO_REQUIREMENTS, REMOVED_BOTH],
  ['no-requirements-remove-absent', LIVING_NO_REQUIREMENTS, REMOVED_NOTHING_THERE],
  ['no-requirements-more-purpose', `${LIVING_NO_REQUIREMENTS}\nMore purpose.\n`, REMOVED_BOTH],
]

/** Shapes the archive retires: the spec is deleted and the change archived. */
const RETIRE_ARCHIVED: [string, string][] = [
  ['requirements-h3-in-purpose', LIVING_REQUIREMENTS_IN_PURPOSE],
  ['requirements-h3-bare', LIVING.replace(PURPOSE_LINE, `${PURPOSE_LINE}\n### Requirements\n`)],
  [
    'requirements-h4-in-purpose',
    LIVING.replace(PURPOSE_LINE, `${PURPOSE_LINE}\n#### Requirements\n\nx\n`),
  ],
  [
    'wrapped-bullet',
    LIVING.replace(
      '- **THEN** the second request is served from cache\n',
      '- **THEN** the second request is served from\n  the cache\n',
    ),
  ],
]

function buildRetire(
  root: string,
  name: string,
  living: string,
  delta: string,
  proposal: boolean,
): void {
  buildFeat(root, name, { 'widgets/spec.md': delta }, { living, proposal })
  writeFiles(root, { [`openspec/changes/${name}/.openspec.yaml`]: RETIRE_YAML })
}

/** The pinned binary's `archive -y --json` on a second copy of the fixture. */
async function binaryArchiveJson(
  build: (root: string) => void,
  name: string,
): Promise<{ exitCode: number; moved: boolean; specGone: boolean; code?: string; fix: string }> {
  const root = mkTempRepo({ git: true })
  build(root)
  const res = await openspec(['archive', name, '-y', '--json'], root)
  const parsed = JSON.parse(res.stdout) as { status?: { code: string; fix?: string }[] }
  const status = parsed.status?.find((s) => s.code.startsWith('archive_'))
  return {
    exitCode: res.exitCode,
    moved: !existsSync(join(root, 'openspec/changes', name)),
    specGone: !existsSync(join(root, 'openspec/specs/widgets/spec.md')),
    code: status?.code,
    fix: status?.fix ?? '',
  }
}

/** The lines a refused retirement quotes — `"a", "b", and 1 more line(s)`. */
const QUOTED_CONTENT_RE = /would take with it: (.*)\. Move it into /

const lanes = [
  { suffix: '', label: '', proposal: true },
  { suffix: 'n', label: ' (never delegated)', proposal: false },
] as const

describe('26. retire_capabilities retires only what the archive retires', () => {
  RETIRE_BLOCKED.forEach(([shape, living], k) => {
    for (const lane of lanes) {
      const id = `26.${k + 1}${lane.suffix}`
      const name = `rt-${shape}${lane.proposal ? '' : '-bare'}`
      const build = (root: string): void =>
        buildRetire(root, name, living, REMOVED_BOTH, lane.proposal)
      it(`${id} ${shape}${lane.label}: the archive refuses the retirement, naming the content, and so does cospec`, async () => {
        const root = mkTempRepo({ git: true })
        build(root)
        expect((await binaryIssues(root, name)).filter((i) => i.level !== 'INFO')).toEqual([])
        const archived = await binaryArchiveJson(build, name)
        expect(archived.exitCode).not.toBe(0)
        expect(archived.moved).toBe(false)
        expect(archived.specGone).toBe(false)
        expect(archived.code).toBe('archive_spec_validation_failed')
        const quoted = QUOTED_CONTENT_RE.exec(archived.fix)?.[1]
        expect(quoted).toBeDefined()
        const { report, exitCode } = await cospecValidate(root, name)
        const found = byRule(report, REBUILT)
        expect(found).toHaveLength(1)
        expect(found[0]?.level).toBe('ERROR')
        expect(found[0]?.message).toContain('retire_capabilities')
        expect(found[0]?.message).toContain(quoted!)
        expect(exitCode).toBe(1)
      })
    }
  })

  RETIRE_NOTHING_REMOVED.forEach(([shape, living, delta], k) => {
    for (const lane of lanes) {
      const id = `26.${k + 21}${lane.suffix}`
      const name = `rt-${shape}${lane.proposal ? '' : '-bare'}`
      const build = (root: string): void => buildRetire(root, name, living, delta, lane.proposal)
      it(`${id} ${shape}${lane.label}: nothing is removed, so the archive writes the empty spec and refuses it, and so does cospec`, async () => {
        const root = mkTempRepo({ git: true })
        build(root)
        expect((await binaryIssues(root, name)).filter((i) => i.level !== 'INFO')).toEqual([])
        const archived = await binaryArchiveJson(build, name)
        expect(archived.exitCode).not.toBe(0)
        expect(archived.moved).toBe(false)
        expect(archived.code).toBe('archive_spec_validation_failed')
        expect(QUOTED_CONTENT_RE.test(archived.fix)).toBe(false)
        const { report, exitCode } = await cospecValidate(root, name)
        const found = byRule(report, REBUILT)
        expect(found).toHaveLength(1)
        expect(found[0]?.message).toContain('no requirement')
        expect(found[0]?.message).toContain('removes none')
        expect(exitCode).toBe(1)
      })
    }
  })

  RETIRE_ARCHIVED.forEach(([shape, living], k) => {
    for (const lane of lanes) {
      const id = `26.${k + 31}${lane.suffix}`
      const name = `rt-${shape}${lane.proposal ? '' : '-bare'}`
      const build = (root: string): void =>
        buildRetire(root, name, living, REMOVED_BOTH, lane.proposal)
      it(`${id} ${shape}${lane.label}: the archive retires the capability, and cospec is clean`, async () => {
        const root = mkTempRepo({ git: true })
        build(root)
        expect((await binaryIssues(root, name)).filter((i) => i.level !== 'INFO')).toEqual([])
        const archived = await binaryArchiveJson(build, name)
        expect(archived.exitCode).toBe(0)
        expect(archived.moved).toBe(true)
        expect(archived.specGone).toBe(true)
        const { report, exitCode } = await cospecValidate(root, name)
        expect(byRule(report, REBUILT)).toEqual([])
        if (lane.proposal) {
          expect(problems(report)).toEqual([])
          expect(exitCode).toBe(0)
        } else expect(problems(report).filter((i) => i.rule.startsWith('archive/'))).toEqual([])
      })
    }
  })

  it('26.40 cospec archive refuses a blocked retirement before delegating', async () => {
    const root = mkTempRepo({ git: true })
    buildRetire(root, 'rt-cospec-blocked', inPreamble('Intro prose.\n\n'), REMOVED_BOTH, true)
    const res = await cospec(['archive', 'rt-cospec-blocked'], { cwd: root })
    expect(res.exitCode).not.toBe(0)
    expect(`${res.stdout}${res.stderr}`).toContain(REBUILT)
    expect(existsSync(join(root, 'openspec/changes/rt-cospec-blocked'))).toBe(true)
    expect(existsSync(join(root, 'openspec/specs/widgets/spec.md'))).toBe(true)
  })

  it('26.41 cospec archive retires a capability whose Purpose holds a ### Requirements heading', async () => {
    const root = mkTempRepo({ git: true })
    buildRetire(root, 'rt-cospec-h3', LIVING_REQUIREMENTS_IN_PURPOSE, REMOVED_BOTH, true)
    const res = await cospec(['archive', 'rt-cospec-h3'], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(root, 'openspec/changes/rt-cospec-h3'))).toBe(false)
    expect(existsSync(join(root, 'openspec/specs/widgets/spec.md'))).toBe(false)
  })

  // The port's audit against the pinned binary's own merge builder, imported
  // from its dist: the same slices, the same removal count, the same lines.
  it('26.50 the retirement inputs rebuildSpec reports equal the binary buildUpdatedSpec', async () => {
    const specsApply = (await import(
      join(dirname(openspecBinPath()), '../dist/core/specs-apply.js')
    )) as {
      findSpecUpdates: (changeDir: string, mainSpecsDir: string) => Promise<unknown[]>
      buildUpdatedSpec: (
        update: unknown,
        changeName: string,
        options: { silent: boolean },
      ) => Promise<{
        rebuilt: string
        counts: { removed: number }
        noRequirementBlocks: boolean
        unaccountedContent: string[]
      }>
    }
    const shapes: [string, string, string][] = [
      ...RETIRE_BLOCKED.map(
        ([shape, living]) => [shape, living, REMOVED_BOTH] as [string, string, string],
      ),
      ...RETIRE_NOTHING_REMOVED,
      ...RETIRE_ARCHIVED.map(
        ([shape, living]) => [shape, living, REMOVED_BOTH] as [string, string, string],
      ),
      ['plain-remove-one', LIVING, REMOVED_RENDERING],
      ['plus-bullets', LIVING.replaceAll('- **', '+ **'), REMOVED_BOTH],
      [
        'setext-sibling',
        LIVING.replace(PURPOSE_LINE, `${PURPOSE_LINE}\nScope\n-----\n`),
        REMOVED_BOTH,
      ],
      [
        'table-in-bullet',
        LIVING.replace(
          '- **THEN** a widget is rendered\n',
          '- **THEN** a widget is rendered\n  | a | b |\n',
        ),
        REMOVED_BOTH,
      ],
      ['html-heading-above', inPreamble('<h3>Notes</h3>\n\n'), REMOVED_BOTH],
      ['plain-modified', inPreamble('Intro prose.\n\n'), MODIFIED_RENDERING],
    ]
    for (const [shape, living, delta] of shapes) {
      const root = mkTempRepo({ git: true })
      const name = `oracle-${shape}`
      buildFeat(root, name, { 'widgets/spec.md': delta }, { living })
      const [update] = await specsApply.findSpecUpdates(
        join(root, 'openspec/changes', name),
        join(root, 'openspec/specs'),
      )
      const upstream = await specsApply.buildUpdatedSpec(update, name, { silent: true })
      const port = rebuildSpec({
        capability: 'widgets',
        changeName: name,
        living,
        deltaText: delta,
        delta: parseDeltaSpec(delta, 'specs/widgets/spec.md', 'widgets'),
      })
      expect([shape, port?.lines.map((l) => l.text).join('\n')]).toEqual([
        shape,
        upstream.rebuilt.replace(/\n$/, ''),
      ])
      expect([shape, port?.removed, port?.noRequirementBlocks, port?.unaccountedContent]).toEqual([
        shape,
        upstream.counts.removed,
        upstream.noRequirementBlocks,
        upstream.unaccountedContent,
      ])
    }
  })

  it('26.42 without the marker the refusal names the content, not the marker it would not help', async () => {
    const name = 'rt-unmarked-prose'
    const living = inPreamble('Intro prose.\n\n')
    const build = (root: string): void =>
      buildFeat(root, name, { 'widgets/spec.md': REMOVED_BOTH }, { living })
    const root = mkTempRepo({ git: true })
    build(root)
    const archived = await binaryArchiveJson(build, name)
    expect(archived.exitCode).not.toBe(0)
    const quoted = QUOTED_CONTENT_RE.exec(archived.fix)?.[1]
    expect(quoted).toBeDefined()
    expect(archived.fix).not.toContain('retire_capabilities: true')
    const { report } = await cospecValidate(root, name)
    const found = byRule(report, REBUILT)
    expect(found).toHaveLength(1)
    expect(`${found[0]?.message} ${found[0]?.hint}`).toContain(quoted!)
    expect(found[0]?.hint).not.toContain('retire_capabilities: true')
  })
})

// --- 27. a requirement a delta writes inside an HTML comment ------------------------------
//
// The binary's validator and its archive read comments verbatim, so a
// `### Requirement:` inside one is a requirement of the delta and of the
// rebuilt spec. Since round 6 `deltas/requirement-shape` reads the delta the
// same way, so the commented block is its finding, and the rebuilt-spec rule
// leaves the line to it.

const commentedDraft = (block: string): string =>
  `${addedPolishing(POLISH_SCENARIO)}\n<!--\n${block}-->\n`
const DRAFT_SCENARIO = POLISH_SCENARIO.replace('Polish', 'Draft')
const COMMENTED_NO_TEXT = commentedDraft(`### Requirement: Draft idea\n\n${DRAFT_SCENARIO}`)
const COMMENTED_NO_SCENARIO = commentedDraft(
  '### Requirement: Draft idea\n\nThe system SHALL maybe draft.\n',
)
const COMMENTED_HEADER_SHALL = commentedDraft(
  `### Requirement: The system SHALL draft\n\n${DRAFT_SCENARIO}`,
)
const COMMENTED_MODIFIED_NO_TEXT = `${MODIFIED_RENDERING}
<!--
### Requirement: Widget caching

${CACHE_SCENARIO}-->
`

const ROUND5_ENTRIES = [
  [
    '26',
    'cmt-no-text',
    COMMENTED_NO_TEXT,
    'is missing requirement text',
    '### Requirement: Draft idea',
    'ADDED "Draft idea"',
  ],
  [
    '26',
    'cmt-modified-no-text',
    COMMENTED_MODIFIED_NO_TEXT,
    'is missing requirement text',
    '### Requirement: Widget caching',
    'MODIFIED "Widget caching"',
  ],
  [
    '27',
    'cmt-header-shall',
    COMMENTED_HEADER_SHALL,
    'not only in the header',
    '### Requirement: The system SHALL draft',
    'ADDED "The system SHALL draft"',
  ],
  [
    '28',
    'cmt-no-scenario',
    COMMENTED_NO_SCENARIO,
    'must include at least one scenario',
    '### Requirement: Draft idea',
    'ADDED "Draft idea"',
  ],
] as const

describe('27. a commented requirement in a delta is checked as a visible one is', () => {
  for (const [entry, name, delta, fragment, header, nativeFragment] of ROUND5_ENTRIES) {
    const build = (root: string, proposal: boolean): void =>
      buildFeat(
        root,
        `${name}${proposal ? '' : '-bare'}`,
        { 'widgets/spec.md': delta },
        { proposal },
      )

    // Round 6: `deltas/requirement-shape` reads the delta as the binary's
    // validator does, comments kept, so the commented block is its finding —
    // on the commented header's line — and the rebuilt spec leaves it alone.
    it(`27.1 ${name} (never delegated): the binary refuses it, and deltas/requirement-shape reports it on the commented header`, async () => {
      const root = mkTempRepo({ git: true })
      build(root, false)
      const bin = binaryOne(await binaryIssues(root, `${name}-bare`), fragment)
      expect(bin.level).toBe('ERROR')
      const archived = await binaryArchive((r) => build(r, false), `${name}-bare`)
      expect(archived.exitCode).not.toBe(0)
      expect(archived.moved).toBe(false)
      const { report } = await cospecValidate(root, `${name}-bare`)
      const found = byRule(report, 'deltas/requirement-shape')
      expect(found.map((i) => [i.level, i.line])).toEqual([['ERROR', lineOf(delta, header)]])
      expect(found[0]?.message).toContain(nativeFragment)
      expect(byRule(report, REBUILT)).toEqual([])
    })

    it(`27.2 entry ${entry} (${name}): "${fragment}" pairs with deltas/requirement-shape`, async () => {
      const root = mkTempRepo({ git: true })
      build(root, true)
      const delegated = binaryOne(await binaryIssues(root, name), fragment)
      expect(delegated.level).toBe('ERROR')
      const { report } = await cospecValidate(root, name)
      expect(relayedMessages(report)).not.toContain(delegated.message)
      expect(
        byRule(report, 'deltas/requirement-shape').filter((i) =>
          i.message.includes(nativeFragment),
        ),
      ).toHaveLength(1)
      expect(byRule(report, REBUILT)).toEqual([])
    })
  }

  it("27.3 under --fast the commented block is still deltas/requirement-shape's, and the binary twin is dropped", async () => {
    for (const [, name, delta, fragment] of ROUND5_ENTRIES) {
      const root = mkTempRepo({ git: true })
      buildFeat(root, `${name}-fast`, { 'widgets/spec.md': delta })
      const delegated = binaryOne(await binaryIssues(root, `${name}-fast`), fragment)
      const { report } = await cospecValidate(root, `${name}-fast`, ['--fast'])
      expect(byRule(report, REBUILT)).toEqual([])
      expect(byRule(report, 'deltas/requirement-shape')).toHaveLength(1)
      expect(relayedMessages(report)).not.toContain(delegated.message)
    }
  })

  it("27.4 a visible block with no scenario is still deltas/requirement-shape's alone", async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(
      root,
      'visible-no-scenario-bare',
      { 'widgets/spec.md': ADDED_NO_SCENARIO },
      {
        proposal: false,
      },
    )
    const { report } = await cospecValidate(root, 'visible-no-scenario-bare')
    expect(byRule(report, 'deltas/requirement-shape').length).toBeGreaterThan(0)
    expect(byRule(report, REBUILT)).toEqual([])
  })
})

// --- 28. a split piece's scenarios are counted as the rebuilt spec's parser counts them ------
//
// `MarkdownParser` makes every deeper header under a requirement one of its
// children, and a child with a body is a scenario to the validator — a
// `#####` included. So a `### Notes` piece whose only child is a `#####` with
// steps archives, and cospec must not refuse it.

const SUB_CASE = '##### Sub-case\n\n- **WHEN** a sub case\n- **THEN** it holds\n'
const H5_SPLIT = addedPolishing(`${POLISH_SCENARIO}\n### Notes\n\n${SUB_CASE}`)
const H5_HEAD = addedPolishing(`${SUB_CASE}\n### Notes\n\n${POLISH_SCENARIO}`)
const H5_NO_BODY = addedPolishing(`${POLISH_SCENARIO}\n### Notes\n\n##### Sub-case\n`)

describe('28. a split piece counts every child the rebuilt spec counts', () => {
  const rows: [string, string, string][] = [
    ['28.1', 'h5-split', H5_SPLIT],
    ['28.2', 'h5-head', H5_HEAD],
  ]
  for (const [id, name, delta] of rows)
    for (const lane of lanes) {
      const change = `${name}${lane.proposal ? '' : '-bare'}`
      const build = (root: string): void =>
        buildFeat(root, change, { 'widgets/spec.md': delta }, { proposal: lane.proposal })
      it(`${id}${lane.suffix} ${name}${lane.label}: the binary INFOs the header and archives, and cospec does not refuse it`, async () => {
        const root = mkTempRepo({ git: true })
        build(root)
        const delegated = binaryOne(await binaryIssues(root, change), 'Header "### Notes"')
        expect(delegated.level).toBe('INFO')
        const archived = await binaryArchive(build, change)
        expect(archived.exitCode).toBe(0)
        expect(archived.moved).toBe(true)
        const { report } = await cospecValidate(root, change)
        expect(byRule(report, 'archive/split-requirement')).toEqual([])
        expect(byRule(report, REBUILT)).toEqual([])
        expect(byRule(report, 'deltas/skipped-header').map((i) => i.line)).toEqual([
          lineOf(delta, '### Notes'),
        ])
        expect(messages(report)).not.toContain(delegated.message)
        if (lane.proposal) expect(problems(report)).toEqual([])
      })
    }

  it('28.3 a ##### with no body is no scenario: the split is still refused, as the binary refuses it', async () => {
    const build = (root: string): void =>
      buildFeat(root, 'h5-no-body', { 'widgets/spec.md': H5_NO_BODY })
    const root = mkTempRepo({ git: true })
    build(root)
    const archived = await binaryArchive(build, 'h5-no-body')
    expect(archived.exitCode).not.toBe(0)
    expect(archived.moved).toBe(false)
    const { report } = await cospecValidate(root, 'h5-no-body')
    expect(byRule(report, 'archive/split-requirement').map((i) => i.line)).toEqual([
      lineOf(H5_NO_BODY, '### Notes'),
    ])
  })
})

// --- 29. an empty statement is refused however many scenario steps say SHALL -----------------

const EMPTY_HEADER_MUST_SHALL_IN_SCENARIO = EMPTY_BODY_SHALL_IN_SCENARIO.replace(
  '### Requirement: Widget buffing',
  '### Requirement: The system MUST buff',
)

describe('29. a requirement with no statement is refused natively', () => {
  const rows: [string, string, string, string][] = [
    ['29.1', 'buffing', EMPTY_BODY_SHALL_IN_SCENARIO, '### Requirement: Widget buffing'],
    [
      '29.2',
      'buffing-header-must',
      EMPTY_HEADER_MUST_SHALL_IN_SCENARIO,
      '### Requirement: The system MUST buff',
    ],
  ]
  for (const [id, name, delta, header] of rows) {
    const build = (root: string, proposal: boolean): void =>
      buildFeat(
        root,
        `${name}${proposal ? '' : '-bare'}`,
        { 'widgets/spec.md': delta },
        { proposal },
      )

    it(`${id} ${name} (never delegated): the binary validate and archive refuse it, and so does cospec`, async () => {
      const root = mkTempRepo({ git: true })
      build(root, false)
      const bin = await binaryIssues(root, `${name}-bare`)
      expect(bin.filter((i) => i.level === 'ERROR')).toHaveLength(1)
      const archived = await binaryArchive((r) => build(r, false), `${name}-bare`)
      expect(archived.exitCode).not.toBe(0)
      expect(archived.moved).toBe(false)
      const { report } = await cospecValidate(root, `${name}-bare`)
      const found = byRule(report, 'deltas/requirement-shape')
      expect(found.map((i) => [i.level, i.line])).toEqual([['ERROR', lineOf(delta, header)]])
      expect(byRule(report, REBUILT)).toEqual([])
    })

    it(`${id} ${name}: the delegated ERROR pairs with the native one`, async () => {
      const root = mkTempRepo({ git: true })
      build(root, true)
      const delegated = (await binaryIssues(root, name)).filter((i) => i.level === 'ERROR')
      expect(delegated).toHaveLength(1)
      const { report } = await cospecValidate(root, name)
      expect(byRule(report, 'openspec/validate').map((i) => i.message)).not.toContain(
        delegated[0]!.message,
      )
      expect(byRule(report, 'deltas/requirement-shape')).toHaveLength(1)
    })
  }
})

// --- 30. the legacy lane relays each round-5 shape at the binary level -----------------------

describe('30. the legacy lane relays each round-5 shape at the binary level', () => {
  const legacyRows: [string, Record<string, string>, string, boolean][] = [
    ...RETIRE_BLOCKED.slice(0, 4).map(
      ([shape, living]) =>
        [`legacy-rt-${shape}`, { 'widgets/spec.md': REMOVED_BOTH }, living, true] as [
          string,
          Record<string, string>,
          string,
          boolean,
        ],
    ),
    ['legacy-rt-h3', { 'widgets/spec.md': REMOVED_BOTH }, LIVING_REQUIREMENTS_IN_PURPOSE, true],
    ...ROUND5_ENTRIES.map(
      ([, name, delta]) =>
        [`legacy-${name}`, { 'widgets/spec.md': delta }, LIVING, false] as [
          string,
          Record<string, string>,
          string,
          boolean,
        ],
    ),
    ['legacy-h5-split', { 'widgets/spec.md': H5_SPLIT }, LIVING, false],
    ['legacy-buffing', { 'widgets/spec.md': EMPTY_BODY_SHALL_IN_SCENARIO }, LIVING, false],
  ]
  for (const [name, specs, living, retire] of legacyRows)
    it(`30.1 ${name}: every binary finding is relayed at its level, and no cospec rule runs`, async () => {
      const root = mkTempRepo({ git: true })
      buildSpecDriven(root, name, specs, TASKS_DONE, living)
      if (retire)
        writeFiles(root, {
          [`openspec/changes/${name}/.openspec.yaml`]:
            'schema: spec-driven\ncreated: 2026-07-06\nretire_capabilities: true\n',
        })
      const bin = await binaryIssues(root, name)
      const { report } = await cospecValidate(root, name)
      const all = issues(report)
      const relayed = all
        .filter((i) => i.rule === 'openspec/validate')
        .map((i) => `${i.level} ${i.message}`)
      // Relayed with each allowlisted remedy spelled through cospec (cli-surface-parity).
      expect(relayed.toSorted()).toEqual(
        bin.map((i) => `${i.level} ${respellRemedies(i.message)}`).toSorted(),
      )
      expect(all.filter((i) => i.rule !== 'openspec/validate').map((i) => i.rule)).toEqual([
        'meta/legacy-schema',
      ])
    })
})

// --- 32. a requirement's statement is read as the binary reads it ----------------------------
//
// openspec reads a delta requirement's statement off its body lines
// (`extractRequirementBody`, `parsers/requirement-text.ts`, 1.13.1): the lines
// under the header up to its first header, fenced and blank lines skipped, an
// HTML comment kept as text. SHALL/MUST counts only there — never in a fenced
// example, never in a scenario step. The gate reads the same body.

const exportingBlock = (body: string, scenario: string): string => `## ADDED Requirements

### Requirement: Widget exporting

${body}

${scenario}`
const EXPORT_SHALL_SCENARIO = `#### Scenario: Export a widget

- **WHEN** a caller exports a widget
- **THEN** the system SHALL return an exported widget
`
const EXPORT_PLAIN_SCENARIO = `#### Scenario: Export a widget

- **WHEN** a caller exports a widget
- **THEN** an exported widget is returned
`
const CMT_STATEMENT_SHALL_SCENARIO = exportingBlock(
  '<!-- The system SHALL export widgets. -->',
  EXPORT_SHALL_SCENARIO,
)
const CMT_ONLY_BODY_SHALL_SCENARIO = exportingBlock('<!-- draft note -->', EXPORT_SHALL_SCENARIO)
const CMT_SHALL_PLAIN_SCENARIO = exportingBlock(
  '<!-- The system SHALL export widgets. -->',
  EXPORT_PLAIN_SCENARIO,
)
const FENCED_SHALL_ONLY = exportingBlock(
  'The system exports widgets.\n\n```text\nThe system SHALL export widgets.\n```',
  EXPORT_PLAIN_SCENARIO,
)

/** Shapes the binary validates clean and archives: cospec is clean too. */
const STATEMENT_CLEAN: [string, string, string][] = [
  ['32.1', 'cmt-statement-shall-scenario', CMT_STATEMENT_SHALL_SCENARIO],
  ['32.3', 'cmt-shall-plain-scenario', CMT_SHALL_PLAIN_SCENARIO],
]

/**
 * Shapes whose body the binary reads without SHALL/MUST: a WARNING, and the
 * archive goes ahead. The typed lane keeps cospec's ERROR, and the pair is one
 * finding.
 */
const STATEMENT_NO_SHALL: [string, string, string][] = [
  ['32.2', 'cmt-only-body-shall-scenario', CMT_ONLY_BODY_SHALL_SCENARIO],
  ['32.4', 'fenced-shall-only', FENCED_SHALL_ONLY],
]

describe('32. a requirement statement is read off the body the binary reads', () => {
  for (const [id, name, delta] of STATEMENT_CLEAN)
    for (const lane of lanes) {
      const change = `${name}${lane.proposal ? '' : '-bare'}`
      const build = (root: string): void =>
        buildFeat(root, change, { 'widgets/spec.md': delta }, { proposal: lane.proposal })
      it(`${id} ${name}${lane.label}: the binary validates and archives it, and cospec is clean`, async () => {
        const root = mkTempRepo({ git: true })
        build(root)
        expect((await binaryIssues(root, change)).filter((i) => i.level !== 'INFO')).toEqual([])
        const archived = await binaryArchive(build, change)
        expect(archived.exitCode).toBe(0)
        expect(archived.moved).toBe(true)
        const { report, exitCode } = await cospecValidate(root, change)
        expect(byRule(report, 'deltas/requirement-shape')).toEqual([])
        if (lane.proposal) {
          expect(problems(report)).toEqual([])
          expect(exitCode).toBe(0)
        } else
          expect(problems(report).filter((i) => /^(?:deltas|archive)\//.test(i.rule))).toEqual([])
      })
    }

  for (const [id, name, delta] of STATEMENT_NO_SHALL)
    for (const lane of lanes) {
      const change = `${name}${lane.proposal ? '' : '-bare'}`
      const build = (root: string): void =>
        buildFeat(root, change, { 'widgets/spec.md': delta }, { proposal: lane.proposal })
      it(`${id} ${name}${lane.label}: the binary warns that the body has no SHALL/MUST, and cospec says so`, async () => {
        const root = mkTempRepo({ git: true })
        build(root)
        const delegated = binaryOne(
          await binaryIssues(root, change),
          'should contain SHALL or MUST (RFC 2119',
        )
        expect(delegated.level).toBe('WARNING')
        const archived = await binaryArchive(build, change)
        expect(archived.exitCode).toBe(0)
        expect(archived.moved).toBe(true)
        const { report, exitCode } = await cospecValidate(root, change)
        const found = byRule(report, 'deltas/requirement-shape')
        expect(found.map((i) => [i.level, i.line, i.message])).toEqual([
          [
            'ERROR',
            lineOf(delta, '### Requirement: Widget exporting'),
            'ADDED "Widget exporting" must use SHALL/MUST normative language',
          ],
        ])
        expect(messages(report)).not.toContain(delegated.message)
        expect(exitCode).toBe(1)
      })
    }
})

// --- 33. retire_capabilities is honoured only where the binary honours it --------------------
//
// openspec reads the marker through `readBooleanMarker`
// (`utils/change-metadata.ts`, 1.13.1): the whole `.openspec.yaml` must pass
// `ChangeMetadataSchema`, and its schema must be listed and load. Otherwise the
// marker "cannot be honored", the change counts as unmarked, and a delta that
// empties the spec is refused — the archive's `fix` quotes the reason.

const RETIRE_METADATA: [string, string, string, ((root: string) => void)?][] = [
  [
    '33.1',
    'goal-empty',
    'schema: feat\ncreated: 2026-07-06\ngoal: ""\nretire_capabilities: true\n',
  ],
  [
    '33.2',
    'areas-string',
    'schema: feat\ncreated: 2026-07-06\naffected_areas: widgets\nretire_capabilities: true\n',
  ],
  ['33.3', 'created-bad', 'schema: feat\ncreated: 2026-7-6\nretire_capabilities: true\n'],
  [
    '33.4',
    'schema-not-installed',
    RETIRE_YAML,
    (root) => rmSync(join(root, 'openspec/schemas/feat'), { recursive: true, force: true }),
  ],
]

/** `… The marker present now cannot be honored (<reason>).` — the reason the archive quotes. */
const UNHONORED_RE = /The marker present now cannot be honored \((.*)\)\.$/

describe('33. retire_capabilities counts only when the binary would honour it', () => {
  for (const [id, shape, yaml, after] of RETIRE_METADATA)
    for (const lane of lanes) {
      const name = `rtm-${shape}${lane.proposal ? '' : '-bare'}`
      const build = (root: string): void => {
        buildFeat(root, name, { 'widgets/spec.md': REMOVED_BOTH }, { proposal: lane.proposal })
        writeFiles(root, { [`openspec/changes/${name}/.openspec.yaml`]: yaml })
        after?.(root)
      }
      it(`${id} ${shape}${lane.label}: the archive cannot honour the marker and refuses, and so does cospec, quoting its reason`, async () => {
        const root = mkTempRepo({ git: true })
        build(root)
        const archived = await binaryArchiveJson(build, name)
        expect(archived.exitCode).not.toBe(0)
        expect(archived.moved).toBe(false)
        expect(archived.specGone).toBe(false)
        expect(archived.code).toBe('archive_spec_validation_failed')
        const reason = UNHONORED_RE.exec(archived.fix)?.[1]
        expect(reason).toBeDefined()
        const { report, exitCode } = await cospecValidate(root, name)
        const found = byRule(report, REBUILT)
        expect(found).toHaveLength(1)
        expect(found[0]?.level).toBe('ERROR')
        expect(found[0]?.message).toContain('retire_capabilities')
        expect(found[0]?.message).toContain(`(${reason!})`)
        expect(exitCode).toBe(1)
      })
    }

  it('33.5 cospec archive refuses the unhonourable marker before delegating', async () => {
    const root = mkTempRepo({ git: true })
    buildFeat(root, 'rtm-cospec', { 'widgets/spec.md': REMOVED_BOTH })
    writeFiles(root, { 'openspec/changes/rtm-cospec/.openspec.yaml': RETIRE_METADATA[0]![2] })
    const res = await cospec(['archive', 'rtm-cospec'], { cwd: root })
    expect(res.exitCode).not.toBe(0)
    expect(`${res.stdout}${res.stderr}`).toContain(REBUILT)
    expect(existsSync(join(root, 'openspec/changes/rtm-cospec'))).toBe(true)
    expect(existsSync(join(root, 'openspec/specs/widgets/spec.md'))).toBe(true)
  })

  // The port's audit against the pinned dist's own marker read, imported from
  // it: the same verdict and the same reason over every metadata and schema
  // shape below.
  it('33.50 the marker read equals the binary readRetireCapabilitiesMarker', async () => {
    const dist = (await import(
      join(dirname(openspecBinPath()), '../dist/utils/change-metadata.js')
    )) as { readRetireCapabilitiesMarker: (changeDir: string) => MarkerRead }
    const FEAT = 'schema: feat\ncreated: 2026-07-06\n'
    const yamls: [string, string | undefined][] = [
      ['valid', `${FEAT}retire_capabilities: true\n`],
      ['unmarked', FEAT],
      ['false-with-bad-goal', `${FEAT}goal: ""\nretire_capabilities: false\n`],
      ['absent', undefined],
      ['not-yaml', 'retire_capabilities: [\n'],
      ['not-yaml-unmentioned', 'schema: [\n'],
      ['string-marker', `${FEAT}retire_capabilities: "yes"\n`],
      ['goal-empty', `${FEAT}goal: ""\nretire_capabilities: true\n`],
      ['goal-null', `${FEAT}goal: null\nretire_capabilities: true\n`],
      ['goal-nan', `${FEAT}goal: .nan\nretire_capabilities: true\n`],
      ['areas-string', `${FEAT}affected_areas: widgets\nretire_capabilities: true\n`],
      ['areas-items', `${FEAT}affected_areas: [1, ""]\nretire_capabilities: true\n`],
      ['created-bad', 'schema: feat\ncreated: 2026-7-6\nretire_capabilities: true\n'],
      ['created-number', 'schema: feat\ncreated: 20260706\nretire_capabilities: true\n'],
      ['schema-empty', 'schema: ""\nretire_capabilities: true\n'],
      ['schema-missing', 'retire_capabilities: true\n'],
      ['schema-unknown', 'schema: bogus\nretire_capabilities: true\n'],
      ['schema-yaml-suffix', 'schema: feat.yaml\nretire_capabilities: true\n'],
      ['schema-spec-driven', 'schema: spec-driven\nretire_capabilities: true\n'],
      ['initiative-string', `${FEAT}initiative: x\nretire_capabilities: true\n`],
      [
        'initiative-bad-store',
        `${FEAT}initiative: { store: A, z: 1 }\nretire_capabilities: true\n`,
      ],
      [
        'initiative-extra',
        `${FEAT}initiative: { store: a, id: b, z: 1, y: 2 }\nretire_capabilities: true\n`,
      ],
      ['skip-specs-string', `${FEAT}skip_specs: "yes"\nretire_capabilities: true\n`],
      ['list', '- retire_capabilities: true\n'],
      ['empty', ''],
    ]
    const schemaStates: [string, (root: string) => void][] = [
      ['installed', () => {}],
      ['removed', (root) => rmSync(join(root, 'openspec/schemas/feat'), { recursive: true })],
      [
        'unparseable',
        (root) => writeFiles(root, { 'openspec/schemas/feat/schema.yaml': 'name: [\n' }),
      ],
      [
        'invalid',
        (root) =>
          writeFiles(root, { 'openspec/schemas/feat/schema.yaml': 'name: feat\nversion: 0\n' }),
      ],
      [
        'cyclic',
        (root) =>
          writeFiles(root, {
            'openspec/schemas/feat/schema.yaml':
              'name: feat\nversion: 1\nartifacts:\n  - { id: a, generates: a.md, description: a, template: a.md, requires: [b] }\n  - { id: b, generates: b.md, description: b, template: b.md, requires: [a] }\n',
          }),
      ],
    ]
    const compared: string[] = []
    for (const [state, apply] of schemaStates)
      for (const [shape, yaml] of yamls) {
        const root = mkTempRepo()
        withFeatSchema(root)
        apply(root)
        const dir = join(root, 'openspec/changes/c1')
        mkdirSync(dir, { recursive: true })
        if (yaml !== undefined) writeFiles(root, { 'openspec/changes/c1/.openspec.yaml': yaml })
        const theirs = dist.readRetireCapabilitiesMarker(dir)
        expect({ shape, state, ...readRetireCapabilitiesMarker(dir) }).toEqual({
          shape,
          state,
          ...theirs,
        })
        compared.push(
          `${state}/${shape}:${theirs.declared ? 'honoured' : (theirs.invalidReason ?? 'unmarked')}`,
        )
      }
    // The matrix reaches every verdict: honoured, unmarked and unhonourable.
    expect(compared.some((c) => c.endsWith(':honoured'))).toBe(true)
    expect(compared.some((c) => c.endsWith(':unmarked'))).toBe(true)
    expect(compared.filter((c) => !/:(?:honoured|unmarked)$/.test(c)).length).toBeGreaterThan(40)
  })

  for (const lane of lanes) {
    const name = `rtm-valid${lane.proposal ? '' : '-bare'}`
    const build = (root: string): void =>
      buildRetire(root, name, LIVING, REMOVED_BOTH, lane.proposal)
    it(`33.6${lane.suffix} valid metadata${lane.label}: the archive retires the capability, and cospec is clean`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const archived = await binaryArchiveJson(build, name)
      expect(archived.exitCode).toBe(0)
      expect(archived.moved).toBe(true)
      expect(archived.specGone).toBe(true)
      const { report } = await cospecValidate(root, name)
      expect(byRule(report, REBUILT)).toEqual([])
      expect(problems(report).filter((i) => i.rule.startsWith('archive/'))).toEqual([])
    })
  }
})

// --- 34. differential table: comments never make cospec and the binary disagree --------------
//
// One fixture per way an HTML comment has made the two read a change
// differently. Each runs through `cospec validate --strict`, `cospec archive`,
// and the pinned binary's `validate --strict` and `archive -y`: `cospec
// archive` accepts exactly what the binary's archive accepts, and `cospec
// validate --strict` exactly what both of the binary's commands accept — it
// reports at validate time what the archive would refuse. The fixtures avoid
// every typed-lane opinion (a statement without SHALL, a bodyless scenario).

const COMMENTED_SCENARIO_ONLY = addedPolishing(
  '<!--\n#### Scenario: Polish\n\n- **WHEN** a caller polishes\n- **THEN** it shines\n-->\n',
)
const COMMENTED_REQUIREMENT = commentedDraft(
  `### Requirement: Draft idea\n\nThe system SHALL maybe draft.\n\n${DRAFT_SCENARIO}`,
)
const COMMENTED_SECTION_HEADER = `<!-- generated
## ADDED Requirements
-->

### Requirement: Widget polishing

The system SHALL polish widgets.

${POLISH_SCENARIO}`
const COMMENT_ACROSS_SECTIONS = `${addedPolishing(POLISH_SCENARIO)}
<!-- restated below
## MODIFIED Requirements
-->

${MODIFIED_CACHING.replace('## MODIFIED Requirements\n\n', '')}`
const COMMENTED_MODIFIED_SECTION = `${addedPolishing(POLISH_SCENARIO)}
<!--
${MODIFIED_RENDERING}-->
`
const UNTERMINATED_BEFORE_REQUIREMENT = `${addedPolishing(POLISH_SCENARIO)}
<!-- todo

### Requirement: Widget sanding

#### Scenario: Sand

- **WHEN** a caller sands
- **THEN** it is smooth
`

const COMMENTED_ORPHAN = `<!--
### Requirement: Old draft

The system SHALL draft.
-->

${addedPolishing(POLISH_SCENARIO)}`
const COMMENTED_NOTES_DELTA = `<!--
${addedPolishing(POLISH_SCENARIO)}-->
`

// A requirement header outside every delta section, commented out or not, in
// each position the binary's orphan finder (1.16.1+, #2207) reads differently:
// it matches the header on the comment-masked line and the `## ` sections on
// the verbatim ones. Section 38 compares the orphan findings themselves.
const ORPHAN_DRAFT = '### Requirement: Old draft\n\nThe system SHALL draft.\n'
const COMMENTED_ORPHAN_BETWEEN_SECTIONS = `${addedPolishing(POLISH_SCENARIO)}
## Notes

<!--
${ORPHAN_DRAFT}-->

${MODIFIED_CACHING}`
const COMMENTED_ORPHAN_UNRECOGNIZED = `${addedPolishing(POLISH_SCENARIO)}
## DEPRECATED Requirements

<!--
${ORPHAN_DRAFT}-->
`
const COMMENTED_SECTION_AND_ORPHAN = `${addedPolishing(POLISH_SCENARIO)}
<!--
## DEPRECATED Requirements

${ORPHAN_DRAFT}-->
`
const UNTERMINATED_ORPHAN = `${addedPolishing(POLISH_SCENARIO)}
## Notes

<!-- parked

${ORPHAN_DRAFT}`
/** A `<!--` inside a fence is code: the requirement below it stays visible. */
const FENCED_OPENER_ORPHAN = `${addedPolishing(POLISH_SCENARIO)}
## Notes

\`\`\`html
<!-- an example comment
\`\`\`

${ORPHAN_DRAFT}`
/**
 * A fence inside a comment leaves the comment open past it. Its fenced lines
 * are still text to both tools' dropped-text check, so both refuse this at
 * `validate --strict`; 38.19 pins the orphan finding itself.
 */
const FENCE_INSIDE_COMMENT_ORPHAN = `<!--
\`\`\`md
an example
\`\`\`

${ORPHAN_DRAFT}-->

${addedPolishing(POLISH_SCENARIO)}`
/** A `## ` inside a comment still ends the ADDED section above it. */
const COMMENTED_BOUNDARY_ORPHAN = `${addedPolishing(POLISH_SCENARIO)}
<!--
## Notes
-->

${ORPHAN_DRAFT}`
/** A trailing comment is no part of the orphan's name. */
const ORPHAN_TRAILING_COMMENT = `${addedPolishing(POLISH_SCENARIO)}
## Notes

### Requirement: Old draft <!-- parked -->

The system SHALL draft.
`

const DIFFERENTIAL: [string, string, string, string, Record<string, string>?][] = [
  ['34.1', 'dt-statement-in-comment', CMT_SHALL_PLAIN_SCENARIO, LIVING],
  ['34.2', 'dt-commented-requirement', COMMENTED_REQUIREMENT, LIVING],
  ['34.3', 'dt-commented-requirement-no-scenario', COMMENTED_NO_SCENARIO, LIVING],
  ['34.4', 'dt-commented-scenario-header', COMMENTED_SCENARIO_ONLY, LIVING],
  ['34.5', 'dt-commented-section-header', COMMENTED_SECTION_HEADER, LIVING],
  ['34.6', 'dt-comment-across-sections', COMMENT_ACROSS_SECTIONS, LIVING],
  ['34.7', 'dt-commented-modified-section', COMMENTED_MODIFIED_SECTION, LIVING],
  ['34.8', 'dt-living-commented-delta-header', MODIFIED_CACHING, LIVING_COMMENTED_DELTA_HEADER],
  ['34.9', 'dt-kept-scenario-in-comment', MODIFIED_KEEPS_IN_COMMENT, LIVING_TWO_SCENARIOS],
  ['34.10', 'dt-unterminated-comment', UNTERMINATED_BEFORE_REQUIREMENT, LIVING],
  ['34.11', 'dt-commented-shallow-headers', COMMENTED_HEADERS, LIVING],
  ['34.12', 'dt-commented-orphan', COMMENTED_ORPHAN, LIVING],
  [
    '34.13',
    'dt-commented-unread-file',
    addedPolishing(POLISH_SCENARIO),
    LIVING,
    { 'widgets/notes.md': COMMENTED_NOTES_DELTA },
  ],
  ['34.14', 'dt-commented-orphan-between-sections', COMMENTED_ORPHAN_BETWEEN_SECTIONS, LIVING],
  ['34.15', 'dt-commented-orphan-unrecognized', COMMENTED_ORPHAN_UNRECOGNIZED, LIVING],
  ['34.16', 'dt-commented-section-and-orphan', COMMENTED_SECTION_AND_ORPHAN, LIVING],
  ['34.17', 'dt-unterminated-orphan', UNTERMINATED_ORPHAN, LIVING],
  ['34.18', 'dt-fenced-opener-orphan', FENCED_OPENER_ORPHAN, LIVING],
  ['34.19', 'dt-fence-inside-comment-orphan', FENCE_INSIDE_COMMENT_ORPHAN, LIVING],
  ['34.20', 'dt-commented-boundary-orphan', COMMENTED_BOUNDARY_ORPHAN, LIVING],
  ['34.21', 'dt-orphan-trailing-comment', ORPHAN_TRAILING_COMMENT, LIVING],
]

/** The rows whose delta places a requirement header outside every delta section. */
const ORPHAN_ROWS = new Set([
  '34.12',
  '34.14',
  '34.15',
  '34.16',
  '34.17',
  '34.18',
  '34.19',
  '34.20',
  '34.21',
])

describe('34. differential table: cospec accepts exactly what the binary accepts', () => {
  for (const [id, name, delta, living, extra] of DIFFERENTIAL) {
    const build = (root: string): void =>
      buildFeat(root, name, { 'widgets/spec.md': delta, ...extra }, { living })
    it(`${id} ${name}: validate --strict and archive agree with the binary's`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const binValidate = (await binaryIssues(root, name)).every((i) => i.level === 'INFO')
      const binArchive = await binaryArchive(build, name)
      const binArchived = binArchive.exitCode === 0 && binArchive.moved
      const { exitCode } = await cospecValidate(root, name)
      const archiveRoot = mkTempRepo({ git: true })
      build(archiveRoot)
      const archived = await cospec(['archive', name], { cwd: archiveRoot })
      const cospecArchived =
        archived.exitCode === 0 && !existsSync(join(archiveRoot, 'openspec/changes', name))
      // cospec's validate reports at validate time what the archive would
      // refuse, so it accepts what both the binary's validate and its archive
      // accept.
      expect({ validate: exitCode === 0, archive: cospecArchived }).toEqual({
        validate: binValidate && binArchived,
        archive: binArchived,
      })
    })

    // Never delegated, no binary finding is relayed to cover for cospec's own
    // reading: its spec rules alone must refuse exactly what the binary does.
    const bare = `${name}-bare`
    const buildBare = (root: string): void =>
      buildFeat(root, bare, { 'widgets/spec.md': delta, ...extra }, { living, proposal: false })
    it(`${id}n ${name} (never delegated): cospec's spec rules refuse exactly what the binary refuses`, async () => {
      const root = mkTempRepo({ git: true })
      buildBare(root)
      // Read without recording it for the sweep (section 19): nothing is
      // relayed on this lane, so no binary finding here is a suppressed twin.
      const res = await openspec(['validate', bare, '--strict', '--json'], root)
      const binValidate = (
        JSON.parse(res.stdout) as { items: { issues: BinaryIssue[] }[] }
      ).items.every((item) => item.issues.every((i) => i.level === 'INFO'))
      const binArchive = await binaryArchive(buildBare, bare)
      const binArchived = binArchive.exitCode === 0 && binArchive.moved
      const { report } = await cospecValidate(root, bare)
      const own = problems(report).filter((i) => /^(?:deltas|archive)\//.test(i.rule))
      expect(own.length === 0).toBe(binValidate && binArchived)
    })
  }
})

// --- 35. the legacy lane relays each round-6 shape at the binary level -----------------------

describe('35. the legacy lane relays each round-6 shape at the binary level', () => {
  const legacyRows: [string, string, string?][] = [
    ...[...STATEMENT_CLEAN, ...STATEMENT_NO_SHALL].map(([, name, delta]): [string, string] => [
      `legacy-${name}`,
      delta,
    ]),
    ...RETIRE_METADATA.slice(0, 2).map(([, shape, yaml]): [string, string, string] => [
      `legacy-rtm-${shape}`,
      REMOVED_BOTH,
      yaml.replace('schema: feat', 'schema: spec-driven'),
    ]),
    ...DIFFERENTIAL.filter(([, , , living, extra]) => living === LIVING && extra === undefined).map(
      ([, name, delta]): [string, string] => [`legacy-${name}`, delta],
    ),
  ]
  for (const [name, delta, yaml] of legacyRows)
    it(`35.1 ${name}: every binary finding is relayed at its level, and no cospec rule runs`, async () => {
      const root = mkTempRepo({ git: true })
      buildSpecDriven(root, name, { 'widgets/spec.md': delta })
      if (yaml !== undefined)
        writeFiles(root, { [`openspec/changes/${name}/.openspec.yaml`]: yaml })
      const bin = await binaryIssues(root, name)
      const { report } = await cospecValidate(root, name)
      const all = issues(report)
      const relayed = all
        .filter((i) => i.rule === 'openspec/validate')
        .map((i) => `${i.level} ${i.message}`)
      // Relayed with each allowlisted remedy spelled through cospec (cli-surface-parity).
      expect(relayed.toSorted()).toEqual(
        bin.map((i) => `${i.level} ${respellRemedies(i.message)}`).toSorted(),
      )
      expect(all.filter((i) => i.rule !== 'openspec/validate').map((i) => i.rule)).toEqual([
        'meta/legacy-schema',
      ])
    })
})

// --- 19. sweep: no fixture in this file reports a defect twice -----------------------------
//
// Every cospec report above is swept. A defect is reported twice when a
// relayed binary finding (`openspec/validate`) and a cospec finding on the same
// file name the same requirement or header: both quote it, so the quoted names
// are the key (`### Requirement: ` and `### ` prefixes dropped, the way the two
// tools quote a header differently). A relayed finding cospec has no rule for
// quotes nothing any cospec finding quotes, so it passes — the survivors of
// section 5.2 are exactly that shape, and no fixture needs an exception.

const quotedNames = (message: string): string[] =>
  [...message.matchAll(/"([^"\n]+)"/g)].map((m) =>
    m[1]!
      // `\s*`: an unspaced `###Requirement:` header is one too (openspec 1.16.0, #2133).
      .replace(/^###\s*Requirement:\s*/i, '')
      .replace(/^###\s+/, '')
      .trim(),
  )

/** Each relayed finding that restates a cospec finding in the same report. */
function doubleReports(all: readonly ReportIssue[]): string[] {
  const native = all.filter((i) => i.rule !== 'openspec/validate' && !i.rule.startsWith('meta/'))
  const doubles: string[] = []
  for (const relayed of all.filter((i) => i.rule === 'openspec/validate'))
    for (const name of quotedNames(relayed.message)) {
      const twin = native.find(
        (n) => n.path === relayed.path && quotedNames(n.message).includes(name),
      )
      if (twin !== undefined) doubles.push(`${twin.rule} and the relayed "${relayed.message}"`)
    }
  return doubles
}

// --- 36. the deltas/scenario-depth masked-view exception is proven ------------------------
//
// `rules/views.ts` lets `deltas/scenario-depth` read the comment-masked view
// (its one exception in the view-enumeration test, `views.test.ts`) because
// reading the verbatim view would refuse what the binary archives. This row is
// that proof, cited by name from both: a delta whose only mis-depth scenario
// sits inside an HTML comment is archived by the binary, and cospec raises no
// `deltas/scenario-depth` for it.

/**
 * A delta whose only `### Scenario:` (one `#` short) is inside an HTML comment
 * ahead of its requirement, where the binary's archive skips it as a header of
 * no requirement rather than splitting one.
 */
const COMMENTED_MISDEPTH_SCENARIO = `## ADDED Requirements

<!--
### Scenario: Shallow
-->

### Requirement: Widget sizing

The system SHALL size a widget.

#### Scenario: Size a widget

- **WHEN** a caller sizes a widget
- **THEN** the widget is sized
`

describe('36. the scenario-depth masked-view exception', () => {
  const build = (root: string): void =>
    buildFeat(root, 'commented-misdepth', { 'widgets/spec.md': COMMENTED_MISDEPTH_SCENARIO })

  it('36.1 commented mis-depth scenario: the binary archives it and cospec raises no deltas/scenario-depth', async () => {
    const archived = await binaryArchive(build, 'commented-misdepth')
    expect(archived.exitCode).toBe(0)
    expect(archived.moved).toBe(true)
    const root = mkTempRepo({ git: true })
    build(root)
    const { report, exitCode } = await cospecValidate(root, 'commented-misdepth')
    expect(byRule(report, 'deltas/scenario-depth')).toEqual([])
    expect(problems(report)).toEqual([])
    expect(exitCode).toBe(0)
    // The counterfactual: the verbatim view reads the commented line, so a
    // scenario-depth read there would refuse what the binary just archived.
    const path = 'specs/widgets/spec.md'
    const verbatim = parseDeltaSpec(COMMENTED_MISDEPTH_SCENARIO, path, 'widgets')
    expect(verbatim.scenarioDepthIssues.map((d) => d.header)).toEqual(['Scenario: Shallow'])
  })
})

// --- 37. a scenario with no trigger or no outcome step is a relayed WARNING -----------------
//
// The binary (1.17.0) warns when a counted `Scenario:` block carries no
// WHEN/GIVEN step, no THEN step, or neither, in a change delta's ADDED/MODIFIED
// requirement and in a main spec alike. cospec adds no rule of its own for it
// (it is relayed): each row reads the message off the binary's own report and
// asserts cospec relays that message at the same level, with plain validate
// passing and --strict failing. The step shapes are the vectors OpenSpec's own
// test (Fission-AI/OpenSpec#2079, test/core/validation.scenario-steps.test.ts) pins.

type Missing = 'none' | 'trigger' | 'outcome' | 'both'

const STEP_SHAPES: [id: string, shape: string, body: string, missing: Missing][] = [
  [
    '37.1',
    'well-formed',
    '- **WHEN** a caller sizes a widget\n- **THEN** the widget is sized',
    'none',
  ],
  [
    '37.2',
    'no-trigger',
    '- **THEN** the widget is sized\n- **AND** the ledger is balanced',
    'trigger',
  ],
  [
    '37.3',
    'no-outcome',
    '- **WHEN** a caller sizes a widget\n- **AND** the ledger is balanced',
    'outcome',
  ],
  ['37.4', 'neither', '- **AND** the ledger is balanced', 'both'],
  ['37.5', 'prose-only', 'A caller sizes a widget and the widget is sized.', 'both'],
  ['37.6', 'given-then', '- **GIVEN** a sized widget\n- **THEN** the widget is sized', 'none'],
  ['37.7', 'given-only', '- **GIVEN** a sized widget\n- **AND** the ledger is balanced', 'outcome'],
  ['37.8', 'and-only', '- **AND** a sized widget\n- **AND** the ledger is balanced', 'both'],
  [
    '37.9',
    'bold-title-case',
    '**Given** a caller\n**When** it sizes a widget\n**Then** the widget is sized',
    'none',
  ],
  [
    '37.10',
    'bold-colon-inside',
    '- **When:** a caller sizes a widget\n- **Then:** the widget is sized',
    'none',
  ],
  [
    '37.11',
    'underscore-bold',
    '- __WHEN__ a caller sizes a widget\n- __Then:__ the widget is sized',
    'none',
  ],
  ['37.12', 'bare-uppercase', '- WHEN a caller sizes a widget\n- THEN the widget is sized', 'none'],
  [
    '37.13',
    'lowercase-prose',
    '- when a caller sizes a widget\n- then the widget is sized',
    'both',
  ],
  [
    '37.14',
    'fenced-keywords',
    '```text\nWHEN a caller sizes a widget THEN the widget is sized\n```',
    'both',
  ],
]

const STEP_FRAGMENT = ': scenario "Size a widget" is missing '
const STEP_MISSING: Record<Missing, string> = {
  none: '',
  trigger: 'a WHEN/GIVEN step.',
  outcome: 'a THEN step.',
  both: 'a WHEN/GIVEN step and a THEN step.',
}

const sizing = (body: string): string => `#### Scenario: Size a widget\n\n${body}\n`

const ADDED_SIZING = (body: string): string => `## ADDED Requirements

### Requirement: Widget sizing

The system SHALL size a widget.

${sizing(body)}`

const MODIFIED_SIZING = (body: string): string => `## MODIFIED Requirements

### Requirement: Widget caching

The system SHALL cache a rendered widget.

${sizing(body)}`

/** A main spec a strict validate passes: the Purpose is past the 50-character bar. */
const LIVING_SIZING = (body: string): string =>
  `${LIVING.replace(
    'Real purpose text for the widgets capability.',
    'Describes how the widgets capability renders, caches and sizes each widget.',
  )}\n### Requirement: Widget sizing\n\nThe system SHALL size a widget.\n\n${sizing(body)}`

/** The living `Widget caching` with its one scenario replaced by `Size a widget`. */
const LIVING_CACHING_SIZING = LIVING.replace(
  /#### Scenario: Cache a widget\n\n- \*\*WHEN\*\*[^\n]*\n- \*\*THEN\*\*[^\n]*\n/,
  sizing('- **WHEN** a caller sizes a widget\n- **THEN** the widget is sized'),
)

describe('37. a scenario missing its trigger or outcome step is a relayed WARNING', () => {
  /** The step warnings of a report, cospec's or the binary's, by message. */
  const stepIssues = <T extends { message: string }>(found: T[]): T[] =>
    found.filter((i) => i.message.includes(STEP_FRAGMENT))

  /** `cospec validate <name> [--type spec] --json`, plain or strict, with its exit code. */
  async function plainOrStrict(
    root: string,
    name: string,
    strict: boolean,
    extra: string[] = [],
  ): Promise<{ report: JsonReport; exitCode: number }> {
    const res = await cospec(
      ['validate', name, ...(strict ? ['--strict'] : []), '--json', ...extra],
      {
        cwd: root,
      },
    )
    const report = JSON.parse(res.stdout) as JsonReport
    REPORTS.push({
      label: `${name} ${strict ? 'strict' : 'plain'}`,
      key: `${root} ${name}`,
      report,
    })
    return { report, exitCode: res.exitCode }
  }

  /** The binary's own plain and strict exit codes for the same invocation. */
  async function binaryExits(
    root: string,
    name: string,
    extra: string[] = [],
  ): Promise<{ plain: number; strict: number }> {
    const plain = await openspec(['validate', name, '--json', ...extra], root)
    const strict = await openspec(['validate', name, '--strict', '--json', ...extra], root)
    return { plain: plain.exitCode, strict: strict.exitCode }
  }

  /** Assert one fixture's verdicts and relayed message against the binary's. */
  async function expectRelayed(
    root: string,
    name: string,
    missing: Missing,
    extra: string[],
    binary: BinaryIssue[],
  ): Promise<void> {
    const found = stepIssues(binary)
    const exits = await binaryExits(root, name, extra)
    const plain = await plainOrStrict(root, name, false, extra)
    const strict = await plainOrStrict(root, name, true, extra)
    if (missing === 'none') {
      expect(found).toEqual([])
      expect(stepIssues(issues(strict.report))).toEqual([])
      expect(exits).toEqual({ plain: 0, strict: 0 })
      expect({ plain: plain.exitCode, strict: strict.exitCode }).toEqual({ plain: 0, strict: 0 })
      return
    }
    expect(found).toHaveLength(1)
    expect(found[0]?.level).toBe('WARNING')
    expect(found[0]?.message).toContain(`${STEP_FRAGMENT}${STEP_MISSING[missing]}`)
    // The binary's verdict triple: plain passes, --strict fails on the warning.
    expect(exits).toEqual({ plain: 0, strict: 1 })
    expect({ plain: plain.exitCode, strict: strict.exitCode }).toEqual({ plain: 0, strict: 1 })
    for (const report of [plain.report, strict.report]) {
      const relayed = stepIssues(issues(report))
      expect(relayed.map((i) => [i.level, i.message])).toEqual([
        ['WARNING', respellRemedies(found[0]!.message)],
      ])
    }
  }

  for (const [id, shape, body, missing] of STEP_SHAPES) {
    it(`${id} ${shape}: an ADDED requirement's scenario, in a typed change`, async () => {
      const name = `steps-added-${shape}`
      const root = mkTempRepo({ git: true })
      buildFeat(root, name, { 'widgets/spec.md': ADDED_SIZING(body) })
      await expectRelayed(root, name, missing, [], await binaryIssues(root, name))
    })

    it(`${id}s ${shape}: a main spec's scenario`, async () => {
      const root = mkTempRepo({ git: true })
      writeLivingSpec(root, 'widgets', LIVING_SIZING(body))
      const res = await openspec(
        ['validate', 'widgets', '--type', 'spec', '--strict', '--json'],
        root,
      )
      const binary = (
        JSON.parse(res.stdout) as { items: { issues: BinaryIssue[] }[] }
      ).items.flatMap((item) => item.issues)
      await expectRelayed(root, 'widgets', missing, ['--type', 'spec'], binary)
    })
  }

  const SUBSET = new Set(['well-formed', 'neither', 'no-outcome'])
  for (const [id, shape, body, missing] of STEP_SHAPES.filter(([, s]) => SUBSET.has(s))) {
    it(`${id}m ${shape}: a MODIFIED requirement's scenario, in a typed change`, async () => {
      const name = `steps-modified-${shape}`
      const root = mkTempRepo({ git: true })
      buildFeat(
        root,
        name,
        { 'widgets/spec.md': MODIFIED_SIZING(body) },
        { living: LIVING_CACHING_SIZING },
      )
      await expectRelayed(root, name, missing, [], await binaryIssues(root, name))
    })

    it(`${id}l ${shape}: an ADDED requirement's scenario, in a legacy spec-driven change`, async () => {
      const name = `steps-legacy-${shape}`
      const root = mkTempRepo({ git: true })
      buildSpecDriven(root, name, { 'widgets/spec.md': ADDED_SIZING(body) })
      await expectRelayed(root, name, missing, [], await binaryIssues(root, name))
    })
  }

  it('37.16 an unlabeled level-4 child is not a scenario the check reads', async () => {
    const name = 'steps-unlabeled'
    const root = mkTempRepo({ git: true })
    const delta = `${ADDED_SIZING('- **WHEN** a caller sizes a widget\n- **THEN** the widget is sized')}
#### Notes

The sizing is advisory prose.
`
    buildFeat(root, name, { 'widgets/spec.md': delta })
    const binary = await binaryIssues(root, name)
    expect(stepIssues(binary)).toEqual([])
    const { report, exitCode } = await cospecValidate(root, name)
    expect(stepIssues(issues(report))).toEqual([])
    expect(problems(report)).toEqual([])
    expect(exitCode).toBe(0)
  })

  it('37.17 CRLF line endings read the same: one warning for the step-less scenario', async () => {
    const name = 'steps-crlf'
    const root = mkTempRepo({ git: true })
    buildFeat(root, name, {
      'widgets/spec.md': ADDED_SIZING('- **AND** the ledger is balanced').replace(/\n/g, '\r\n'),
    })
    await expectRelayed(root, name, 'both', [], await binaryIssues(root, name))
  })

  // The `--specs` lane is a different delegation from `<name> --type spec`: the binary validates
  // every main spec at once and cospec layers its own checks over that answer.
  for (const [, shape, body, missing] of STEP_SHAPES.filter(([, s]) => SUBSET.has(s))) {
    it(`37.18 ${shape}: a main spec's scenario through --specs --strict`, async () => {
      const root = mkTempRepo({ git: true })
      writeLivingSpec(root, 'widgets', LIVING_SIZING(body))
      const theirs = await openspec(['validate', '--specs', '--strict', '--json'], root)
      const binary = (
        JSON.parse(theirs.stdout) as { items: { issues: BinaryIssue[] }[] }
      ).items.flatMap((item) => item.issues)
      const ours = await cospec(['validate', '--specs', '--strict', '--json'], { cwd: root })
      const relayed = stepIssues(issues(JSON.parse(ours.stdout) as JsonReport))
      if (missing === 'none') {
        expect(stepIssues(binary)).toEqual([])
        expect(relayed).toEqual([])
        expect([theirs.exitCode, ours.exitCode]).toEqual([0, 0])
        return
      }
      const found = stepIssues(binary)
      expect(found).toHaveLength(1)
      expect(found[0]?.message).toContain(`${STEP_FRAGMENT}${STEP_MISSING[missing]}`)
      expect(relayed.map((i) => [i.level, i.message])).toEqual([
        ['WARNING', respellRemedies(found[0]!.message)],
      ])
      expect([theirs.exitCode, ours.exitCode]).toEqual([1, 1])
    })
  }
})

// --- 38. an orphan is exactly the binary's orphan --------------------------------------------
//
// openspec 1.16.1 (#2207) matches an orphaned requirement's header on the
// comment-masked line and its `## ` section on the verbatim one. For every
// section-34 fixture that places a header outside the delta sections,
// `deltas/orphaned-requirement` names the same requirements, at the same
// lines, levels and places, as the binary's own finding — which cospec then
// never relays a second time.

describe('38. deltas/orphaned-requirement reports exactly what the binary reports', () => {
  const where = /is (under ".*"|above the first "## " section), which is not a delta section/
  const orphanOf = (pattern: RegExp, i: { level: string; line?: number; message: string }) => {
    const name = i.message.match(pattern)?.[1]
    return name === undefined
      ? []
      : [{ level: i.level, name, line: i.line, where: i.message.match(where)?.[1] }]
  }
  const found: Record<string, number> = {}
  for (const [id, name, delta, living] of DIFFERENTIAL.filter(([row]) => ORPHAN_ROWS.has(row))) {
    it(`38.${id.slice(3)} ${name}: the same orphans as the binary's`, async () => {
      const root = mkTempRepo({ git: true })
      const change = `${name}-orphans`
      buildFeat(root, change, { 'widgets/spec.md': delta }, { living })
      const theirs = (await binaryIssues(root, change)).flatMap((i) =>
        orphanOf(/^Requirement "(.*)" is (?:under|above)/, i),
      )
      const { report } = await cospecValidate(root, change)
      const ours = byRule(report, 'deltas/orphaned-requirement').flatMap((i) =>
        orphanOf(/^requirement "(.*)" is (?:under|above)/, i),
      )
      expect(ours).toEqual(theirs)
      expect(relayedMessages(report).filter((m) => where.test(m))).toEqual([])
      found[id] = theirs.length
    })
  }

  test('38.0 the rows reach both verdicts, and a commented header is never an orphan', () => {
    expect(Object.keys(found).toSorted()).toEqual([...ORPHAN_ROWS].toSorted())
    expect(
      Object.entries(found)
        .filter(([, n]) => n > 0)
        .map(([id]) => id)
        .toSorted(),
    ).toEqual(['34.18', '34.20', '34.21'])
  })
})

// --- 39. what openspec 1.16.0 and 1.16.1 changed in how a spec or delta is read -------------
//
// Fences (#2131), the unspaced `###Requirement:` (#2133), closing `#` runs on
// `##` headings (#2205), a requirement under an unrecognized `## … Requirements`
// section (#2207) and the section titles that name an inherited object property.
// Every row runs both tools over one fixture and compares, at test time:
//
// - `validate` plain AND `--strict`: cospec accepts exactly what the binary's
//   validate and its archive both accept (cospec reports at validate time what
//   the archive would refuse);
// - `archive`: the verdict, and the main specs' bytes afterwards;
// - the never-delegated lane (`<name>-bare`, no proposal.md): cospec's own
//   `deltas/*` and `archive/*` rules alone must reach the binary's verdict;
// - the spec the port rebuilds against the one the binary's archive writes.
//
// A row marked "already matches" guards behaviour cospec has today.

interface ParserRow {
  id: string
  name: string
  delta: string
  /** The living `widgets` spec; `LIVING` when omitted. */
  living?: string
  /** The capability the delta targets; `widgets` when omitted. */
  cap?: string
  /** The binary's archive writes a merged spec, so the port must rebuild its bytes. */
  merges?: true
  /** The binary's archive refuses at the merge itself (#2207), so the port rebuilds nothing. */
  refusesMerge?: true
  /** Already matches the binary before this change. */
  guard?: true
}

const ORPHAN_NO_SCENARIO = '### Requirement: Old draft\n\nThe system SHALL draft.\n'
const ORPHAN_WITH_SCENARIO = `### Requirement: Old draft\n\nThe system SHALL draft.\n\n${DRAFT_SCENARIO}`
const withSection = (title: string, body = ORPHAN_WITH_SCENARIO): string =>
  `${addedPolishing(POLISH_SCENARIO)}\n## ${title}\n\n${body}`

const INLINE_FENCE_LINE = '```npm test``` must pass for polishing to count.'
/** A scenario-less requirement behind an inline triple-backtick line: not a fence, so not hidden. */
const FENCE_INLINE_THEN_BARE = `${addedPolishing(`${POLISH_SCENARIO}\n${INLINE_FENCE_LINE}\n`)}
### Requirement: Widget sanding

The system SHALL sand widgets.
`
/** The same line, then a MODIFIED section the binary applies and a hidden tail would lose. */
const FENCE_INLINE_THEN_MODIFIED = `${addedPolishing(`${POLISH_SCENARIO}\n${INLINE_FENCE_LINE}\n`)}
${MODIFIED_CACHING}`
/** A tilde fence keeps its old rule: a backtick in its info string still opens it. */
const FENCE_TILDE_BACKTICK = `${addedPolishing(POLISH_SCENARIO)}
~~~ \`x\`
${ORPHAN_NO_SCENARIO}~~~
`
/** A backtick fence whose opener line still carries its CRLF. */
const FENCE_CRLF = `${addedPolishing(POLISH_SCENARIO)}
\`\`\`md
${ORPHAN_NO_SCENARIO}\`\`\`
`.replace(/\n/g, '\r\n')
/** Four backticks close only with four or more, so the inner three stay inside. */
const FENCE_LONG = `${addedPolishing(POLISH_SCENARIO)}
\`\`\`\`md
\`\`\`
${ORPHAN_NO_SCENARIO}\`\`\`\`
`

const closed = (text: string, header: string, run: string): string =>
  text.replace(`## ${header}`, `## ${header}${run}`)
const CLOSED_ADDED = closed(addedPolishing(POLISH_SCENARIO), 'ADDED Requirements', ' ##')
const CLOSED_ADDED_MODIFIED = `${CLOSED_ADDED}\n${closed(MODIFIED_CACHING, 'MODIFIED Requirements', ' ###  ')}`
const LIVING_CLOSED = LIVING.replace('## Purpose', '## Purpose ##').replace(
  '## Requirements',
  '## Requirements ##',
)
const GADGETS_CLOSED_PURPOSE = `## Purpose ##

Gadgets purpose that is long enough to clear the fifty character bar.

${addedPolishing(POLISH_SCENARIO)}`
const LIVING_CLOSED_DELTA_HEADER = `${LIVING}\n## ADDED Requirements ##\n\nStray text.\n`
const UNSPACED_DUPLICATE = `\n###Requirement: Widget rendering\n\nThe system SHALL render a widget twice.\n\n${POLISH_SCENARIO.replace('Polish', 'Render again')}`
const LIVING_UNSPACED_DUPLICATE = `${LIVING}${UNSPACED_DUPLICATE}`
const LIVING_UNSPACED_OUTSIDE = `${LIVING}\n## Notes\n${UNSPACED_DUPLICATE.replace('Widget rendering', 'Widget stray')}`
const HOLDS_NOTHING = `## ADDED Requirements\n`
/** A delta whose only section is a prose one: the binary finds no delta section in it. */
const PROSE_ONLY = (title: string): string =>
  `## ${title}\n\nProse about ${title}, nothing to apply.\n`
const livingSection = (title: string): string =>
  `${LIVING}\n## ${title}\n\nProse about ${title}, in a section of its own.\n`

const PARSER_ROWS: ParserRow[] = [
  { id: '39.1', name: 'p-fence-inline-then-bare', delta: FENCE_INLINE_THEN_BARE },
  {
    id: '39.2',
    name: 'p-fence-inline-then-modified',
    delta: FENCE_INLINE_THEN_MODIFIED,
    merges: true,
  },
  {
    id: '39.3',
    name: 'p-fence-tilde-backtick',
    delta: FENCE_TILDE_BACKTICK,
    merges: true,
    guard: true,
  },
  { id: '39.4', name: 'p-fence-crlf', delta: FENCE_CRLF, merges: true, guard: true },
  { id: '39.5', name: 'p-fence-long', delta: FENCE_LONG, merges: true, guard: true },
  { id: '39.6', name: 'p-closed-added', delta: CLOSED_ADDED, merges: true },
  { id: '39.7', name: 'p-closed-added-modified', delta: CLOSED_ADDED_MODIFIED, merges: true },
  {
    id: '39.8',
    name: 'p-closed-living',
    delta: MODIFIED_CACHING,
    living: LIVING_CLOSED,
    merges: true,
  },
  {
    id: '39.9',
    name: 'p-closed-new-purpose',
    delta: GADGETS_CLOSED_PURPOSE,
    cap: 'gadgets',
    merges: true,
  },
  {
    id: '39.10',
    name: 'p-closed-deprecated',
    delta: withSection('DEPRECATED Requirements ##'),
    refusesMerge: true,
  },
  {
    id: '39.11',
    name: 'p-closed-notes-orphan',
    delta: withSection('Notes ##', ORPHAN_NO_SCENARIO),
    merges: true,
  },
  {
    id: '39.12',
    name: 'p-hash-in-title',
    delta: withSection('C#', 'Some prose about C#.\n'),
    merges: true,
    guard: true,
  },
  {
    id: '39.13',
    name: 'p-living-closed-delta-header',
    delta: MODIFIED_CACHING,
    living: LIVING_CLOSED_DELTA_HEADER,
  },
  {
    id: '39.14',
    name: 'p-living-unspaced-duplicate',
    delta: MODIFIED_CACHING,
    living: LIVING_UNSPACED_DUPLICATE,
  },
  {
    id: '39.15',
    name: 'p-living-unspaced-outside',
    delta: MODIFIED_CACHING,
    living: LIVING_UNSPACED_OUTSIDE,
  },
  {
    id: '39.16',
    name: 'p-section-constructor-orphan',
    delta: withSection('constructor', ORPHAN_NO_SCENARIO),
    merges: true,
  },
  { id: '39.17', name: 'p-section-constructor-only', delta: PROSE_ONLY('constructor') },
  { id: '39.18', name: 'p-section-proto-only', delta: PROSE_ONLY('__proto__') },
  {
    id: '39.19',
    name: 'p-section-tostring-only',
    delta: PROSE_ONLY('toString'),
    guard: true,
  },
  {
    id: '39.20',
    name: 'p-section-valueof-orphan',
    delta: withSection('valueOf', ORPHAN_NO_SCENARIO),
    merges: true,
    guard: true,
  },
  {
    id: '39.28',
    name: 'p-living-section-constructor',
    delta: MODIFIED_CACHING,
    living: livingSection('constructor'),
    merges: true,
    guard: true,
  },
  {
    id: '39.29',
    name: 'p-living-section-proto',
    delta: MODIFIED_CACHING,
    living: livingSection('__proto__'),
    merges: true,
    guard: true,
  },
  {
    id: '39.30',
    name: 'p-living-section-tostring',
    delta: MODIFIED_CACHING,
    living: livingSection('toString'),
    merges: true,
    guard: true,
  },
  {
    id: '39.21',
    name: 'p-unrecognized-deprecated',
    delta: withSection('DEPRECATED Requirements'),
    refusesMerge: true,
  },
  {
    id: '39.22',
    name: 'p-unrecognized-nonfunctional',
    delta: withSection('Non-functional Requirements'),
    refusesMerge: true,
  },
  {
    id: '39.23',
    name: 'p-unrecognized-requirements',
    delta: withSection('Requirements'),
    refusesMerge: true,
  },
  {
    id: '39.24',
    name: 'p-unrecognized-add',
    delta: withSection('Add Requirement'),
    refusesMerge: true,
  },
  {
    id: '39.25',
    name: 'p-notes-orphan-stays-warning',
    delta: withSection('Notes', ORPHAN_NO_SCENARIO),
    merges: true,
    guard: true,
  },
  {
    id: '39.26',
    name: 'p-above-first-section-stays-warning',
    delta: `${ORPHAN_NO_SCENARIO}\n${addedPolishing(POLISH_SCENARIO)}`,
    merges: true,
    guard: true,
  },
  { id: '39.27', name: 'p-header-only-delta', delta: HOLDS_NOTHING, guard: true },
]

interface Merged {
  exitCode: number
  archived: boolean
  specs: Record<string, string>
}

/** The pinned binary's own archive on a fresh copy of the fixture, and what it left in the specs. */
async function binaryMerge(build: (root: string) => void, name: string): Promise<Merged> {
  const root = mkTempRepo({ git: true })
  build(root)
  const res = await openspec(['archive', name, '-y'], root)
  return {
    exitCode: res.exitCode,
    archived: res.exitCode === 0 && !existsSync(join(root, 'openspec/changes', name)),
    specs: hashTree(join(root, 'openspec/specs')),
  }
}

/** cospec's archive on a fresh copy of the fixture. */
async function cospecMerge(build: (root: string) => void, name: string): Promise<Merged> {
  const root = mkTempRepo({ git: true })
  build(root)
  const res = await cospec(['archive', name], { cwd: root })
  return {
    exitCode: res.exitCode,
    archived: res.exitCode === 0 && !existsSync(join(root, 'openspec/changes', name)),
    specs: hashTree(join(root, 'openspec/specs')),
  }
}

/** The pinned binary's `validate` exits 0, plain and under `--strict`. */
async function binaryVerdicts(
  root: string,
  name: string,
): Promise<{ plain: boolean; strict: boolean }> {
  const plain = await openspec(['validate', name, '--json'], root)
  const strict = await openspec(['validate', name, '--strict', '--json'], root)
  return { plain: plain.exitCode === 0, strict: strict.exitCode === 0 }
}

/** cospec's own `deltas/*` and `archive/*` findings, at ERROR (plain) or above INFO (strict). */
function ownProblems(report: JsonReport, strict: boolean): ReportIssue[] {
  return issues(report).filter(
    (i) =>
      /^(?:deltas|archive)\//.test(i.rule) && (strict ? i.level !== 'INFO' : i.level === 'ERROR'),
  )
}

describe('39. the 1.16 parser facts: cospec reads a spec or delta as the binary does', () => {
  for (const row of PARSER_ROWS) {
    const { id, name, delta, living, cap = 'widgets' } = row
    const build = (root: string): void =>
      buildFeat(root, name, { [`${cap}/spec.md`]: delta }, { living })
    const label = row.guard === true ? ' (already matches)' : ''

    it(`${id} ${name}${label}: validate plain and --strict, archive and the merged specs agree with the binary's`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const bin = await binaryVerdicts(root, name)
      const binArchive = await binaryMerge(build, name)
      const plain = await cospec(['validate', name, '--json'], { cwd: root })
      const strict = await cospecValidate(root, name)
      const ours = await cospecMerge(build, name)
      expect({
        plain: plain.exitCode === 0,
        strict: strict.exitCode === 0,
        archived: ours.archived,
        specs: ours.specs,
      }).toEqual({
        plain: bin.plain && binArchive.archived,
        strict: bin.strict && binArchive.archived,
        archived: binArchive.archived,
        specs: binArchive.specs,
      })
    })

    const bare = `${name}-bare`
    const buildBare = (root: string): void =>
      buildFeat(root, bare, { [`${cap}/spec.md`]: delta }, { living, proposal: false })
    it(`${id}n ${name} (never delegated)${label}: cospec's own rules reach the binary's verdict, plain and --strict`, async () => {
      const root = mkTempRepo({ git: true })
      buildBare(root)
      const bin = await binaryVerdicts(root, bare)
      const binArchive = await binaryMerge(buildBare, bare)
      const plain = JSON.parse(
        (await cospec(['validate', bare, '--json'], { cwd: root })).stdout,
      ) as JsonReport
      const { report: strict } = await cospecValidate(root, bare)
      expect({
        plain: ownProblems(plain, false).length === 0,
        strict: ownProblems(strict, true).length === 0,
      }).toEqual({
        plain: bin.plain && binArchive.archived,
        strict: bin.strict && binArchive.archived,
      })
    })

    it(`${id}l ${name} (legacy lane)${label}: every binary finding is relayed at its level`, async () => {
      const legacy = `${name}-legacy`
      const root = mkTempRepo({ git: true })
      buildSpecDriven(root, legacy, { [`${cap}/spec.md`]: delta }, TASKS_DONE, living ?? LIVING)
      const res = await openspec(['validate', legacy, '--strict', '--json'], root)
      const bin = (
        JSON.parse(res.stdout) as { items: { id: string; issues: BinaryIssue[] }[] }
      ).items
        .filter((i) => i.id === legacy)
        .flatMap((i) => i.issues)
      const report = JSON.parse(
        (await cospec(['validate', legacy, '--strict', '--json'], { cwd: root })).stdout,
      ) as JsonReport
      const relayed = issues(report)
        .filter((i) => i.rule === 'openspec/validate')
        .map((i) => `${i.level} ${i.message}`)
      expect(relayed.toSorted()).toEqual(
        bin.map((i) => `${i.level} ${respellRemedies(i.message)}`).toSorted(),
      )
      expect(
        issues(report)
          .filter((i) => i.rule !== 'openspec/validate')
          .map((i) => i.rule),
      ).toEqual(['meta/legacy-schema'])
    })

    if (row.merges === true || row.refusesMerge === true)
      it(`${id}r ${name}${label}: the rebuilt spec is what the binary's archive ${row.merges === true ? 'writes' : 'refuses to write'}`, async () => {
        const root = mkTempRepo({ git: true })
        build(root)
        const livingPath = join(root, `openspec/specs/${cap}/spec.md`)
        const before = existsSync(livingPath) ? readFileSync(livingPath, 'utf8') : undefined
        const rebuilt = rebuildSpec({
          capability: cap,
          changeName: name,
          living: before,
          deltaText: delta,
          delta: parseDeltaSpec(delta, `specs/${cap}/spec.md`, cap),
        })
        const res = await openspec(['archive', name, '-y'], root)
        if (row.refusesMerge === true) {
          expect(res.exitCode).toBe(1)
          expect(rebuilt).toBeUndefined()
          return
        }
        expect(res.exitCode).toBe(0)
        expect(rebuilt?.lines.map((l) => l.text).join('\n')).toBe(
          readFileSync(livingPath, 'utf8').replace(/\n$/, ''),
        )
      })
  }
})

describe('39.30 a living spec the binary refuses is an archive/target-invalid ERROR, one per defect', () => {
  const rows = [
    [
      '39.13',
      'p-living-closed-delta-header',
      LIVING_CLOSED_DELTA_HEADER,
      'delta header "## ADDED Requirements ##"',
    ],
    ['39.14', 'p-living-unspaced-duplicate', LIVING_UNSPACED_DUPLICATE, 'duplicates'],
    ['39.15', 'p-living-unspaced-outside', LIVING_UNSPACED_OUTSIDE, 'outside'],
  ] as const
  for (const [id, name, living, fragment] of rows) {
    const build = (root: string): void =>
      buildFeat(root, name, { 'widgets/spec.md': MODIFIED_CACHING }, { living })

    it(`${id} native: ${name} is one archive/target-invalid ERROR naming ${JSON.stringify(fragment)}`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const archived = await binaryArchive(build, name)
      expect(archived.exitCode).not.toBe(0)
      expect(archived.moved).toBe(false)
      const { report, exitCode } = await cospecValidate(root, name)
      const found = byRule(report, 'archive/target-invalid')
      expect(found).toHaveLength(1)
      expect(found[0]?.level).toBe('ERROR')
      expect(found[0]?.message).toContain(fragment)
      expect(exitCode).toBe(1)
    })

    it(`${id} twin: ${name}'s delegated dry-run INFO is not relayed beside it`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const delegated = binaryOne(
        await binaryIssues(root, name),
        'target spec is structurally invalid',
      )
      expect(delegated.level).toBe('INFO')
      const { report } = await cospecValidate(root, name)
      expect(messages(report)).not.toContain(delegated.message)
    })
  }

  it('39.16 a closed `## Purpose ##` and `## Requirements ##` is a structurally valid living spec', async () => {
    const name = 'p-living-closed'
    const build = (root: string): void =>
      buildFeat(root, name, { 'widgets/spec.md': MODIFIED_CACHING }, { living: LIVING_CLOSED })
    const root = mkTempRepo({ git: true })
    build(root)
    expect((await binaryArchive(build, name)).moved).toBe(true)
    expect(binaryFind(await binaryIssues(root, name), 'structurally invalid')).toEqual([])
    const { report, exitCode } = await cospecValidate(root, name)
    expect(byRule(report, 'archive/target-invalid')).toEqual([])
    expect(problems(report)).toEqual([])
    expect(exitCode).toBe(0)
  })
})

describe('39.31 a living spec is read as the binary reads it: validate --strict agrees on every spec shape', () => {
  const specRows = PARSER_ROWS.filter((r) => r.living !== undefined)
  for (const { id, name, living } of specRows)
    it(`${id}s ${name}: validate widgets --type spec --strict agrees with the binary's`, async () => {
      const root = mkTempRepo({ git: true })
      writeLivingSpec(root, 'widgets', living!)
      const argv = ['validate', 'widgets', '--type', 'spec', '--strict', '--json']
      const theirs = await openspec(argv, root)
      const ours = await cospec(argv, { cwd: root })
      const bin = (JSON.parse(theirs.stdout) as { items: { issues: BinaryIssue[] }[] }).items
        .flatMap((i) => i.issues)
        .filter((i) => i.level !== 'INFO')
      const mine = problems(JSON.parse(ours.stdout) as JsonReport)
      expect({ exit: ours.exitCode, problems: mine.length }).toEqual({
        exit: theirs.exitCode,
        problems: bin.length,
      })
    })
})

describe('39.41 a delta whose only section is named for an inherited property has no delta header', () => {
  for (const row of PARSER_ROWS.filter((r) =>
    /^p-section-(?:constructor|proto|tostring)-only$/.test(r.name),
  )) {
    it(`39.41 ${row.name}: deltas/header-present is the one ERROR the binary's "No delta sections found" is, never twice`, async () => {
      const root = mkTempRepo({ git: true })
      buildFeat(root, row.name, { 'widgets/spec.md': row.delta })
      const delegated = binaryOne(await binaryIssues(root, row.name), 'No delta sections found')
      expect(delegated.level).toBe('ERROR')
      const { report } = await cospecValidate(root, row.name)
      const found = byRule(report, 'deltas/header-present')
      expect(found.map((i) => i.level)).toEqual(['ERROR'])
      expect(relayedMessages(report).filter((m) => m.includes('No delta sections found'))).toEqual(
        [],
      )
    })
  }
})

describe('39.40 a requirement under an unrecognized `## … Requirements` section is one ERROR', () => {
  const where = /is (under ".*"|above the first "## " section), which is not a delta section/
  const orphanOf = (pattern: RegExp, i: { level: string; line?: number; message: string }) => {
    const found = i.message.match(pattern)?.[1]
    return found === undefined
      ? []
      : [{ level: i.level, name: found, line: i.line, where: i.message.match(where)?.[1] }]
  }
  for (const row of PARSER_ROWS.filter((r) =>
    /orphan|deprecated|unrecognized|notes|above/.test(r.name),
  )) {
    it(`39.40 ${row.name}: the same orphans, at the same levels and places, as the binary's, never twice`, async () => {
      const root = mkTempRepo({ git: true })
      const change = `${row.name}-orphans`
      buildFeat(root, change, { 'widgets/spec.md': row.delta }, { living: row.living })
      const theirs = (await binaryIssues(root, change)).flatMap((i) =>
        orphanOf(/^Requirement "(.*)" is (?:under|above)/, i),
      )
      const { report } = await cospecValidate(root, change)
      const ours = byRule(report, 'deltas/orphaned-requirement').flatMap((i) =>
        orphanOf(/^requirement "(.*)" is (?:under|above)/, i),
      )
      expect(ours).toEqual(theirs)
      expect(relayedMessages(report).filter((m) => where.test(m))).toEqual([])
      if (row.refusesMerge === true) {
        expect(theirs.map((o) => o.level)).toEqual(['ERROR'])
        expect(ours.map((o) => o.level)).toEqual(['ERROR'])
      }
    })
  }
})

// --- 40. the validate-time scenario-preservation grade, the scenario baseline, and closing runs --
//
// `archive/scenario-preservation` is the binary's own scenario-loss check at validate time:
// an ERROR for a dropped scenario NAME, plain or `--strict`, exactly one finding per drop (the
// binary's twin is suppressed at the same level). A drop the binary's validate does not see — every
// living name kept, one header left with no body — is cospec's own and keeps its old grade:
// WARNING, ERROR under `--strict`. `archive` and `sync-specs` refuse every such drop at the hard
// gate, whatever validate says, under the binary archive's failure code.

const RENDER_ONCE = `### Requirement: Widget rendering

The system SHALL render a widget when requested.

#### Scenario: Render a widget

- **WHEN** a caller requests a widget
- **THEN** a widget is rendered
`
const RENDER_TWICE_SCENARIO = `
#### Scenario: Render twice

- **WHEN** a caller requests two widgets
- **THEN** two widgets are rendered
`
const LIVING_RENDER_TWICE = LIVING.replace(RENDER_ONCE, `${RENDER_ONCE}${RENDER_TWICE_SCENARIO}`)
/** MODIFIED keeping one of the two living scenarios: a dropped NAME. */
const DROP_A_NAME = `## MODIFIED Requirements\n\n${RENDER_ONCE}`
/** MODIFIED keeping both names, the second with no body: a count-arm-only drop. */
const DROP_A_BODY = `## MODIFIED Requirements\n\n${RENDER_ONCE}\n#### Scenario: Render twice\n`

describe('40. archive/scenario-preservation at validate time, as the binary grades the drop', () => {
  const lanesOf = [
    { suffix: '', label: '', proposal: true },
    { suffix: 'n', label: ' (never delegated)', proposal: false },
  ] as const

  const buildDrop = (name: string, delta: string, proposal: boolean) => (root: string) =>
    buildFeat(root, name, { 'widgets/spec.md': delta }, { living: LIVING_RENDER_TWICE, proposal })

  for (const lane of lanesOf) {
    const name = `sp-drop-name${lane.proposal ? '' : '-bare'}`
    const build = buildDrop(name, DROP_A_NAME, lane.proposal)

    it(`40.1${lane.suffix} a dropped scenario name${lane.label}: plain validate is the one ERROR the binary's is, exit 1`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const plainBin = await openspec(['validate', name, '--json'], root)
      const strictBin = await openspec(['validate', name, '--strict', '--json'], root)
      expect([plainBin.exitCode, strictBin.exitCode]).toEqual([1, 1])
      for (const argv of [
        ['validate', name, '--json'],
        ['validate', name, '--strict', '--json'],
      ]) {
        const res = await cospec(argv, { cwd: root })
        expect(res.exitCode).toBe(1)
        const report = JSON.parse(res.stdout) as JsonReport
        expect(byRule(report, 'archive/scenario-preservation').map((i) => i.level)).toEqual([
          'ERROR',
        ])
        // The binary's twin is suppressed at the same level, so the drop is reported once.
        expect(relayedMessages(report).filter((m) => m.includes('omits scenario(s)'))).toEqual([])
      }
    })

    it(`40.2${lane.suffix} a dropped scenario name${lane.label}: archive and sync-specs still refuse at the hard gate, under the binary archive's code`, async () => {
      const bin = await binaryArchiveJson(build, name)
      expect({ exit: bin.exitCode, moved: bin.moved, code: bin.code }).toEqual({
        exit: 1,
        moved: false,
        code: 'archive_spec_update_failed',
      })
      const root = mkTempRepo({ git: true })
      build(root)
      const specs = hashTree(join(root, 'openspec/specs'))
      const archive = await cospec(['archive', name, '--json'], { cwd: root })
      const doc = JSON.parse(archive.stdout) as { status: { code: string; fix?: string }[] }
      expect(archive.exitCode).toBe(1)
      expect(doc.status.find((s) => s.code.startsWith('archive_'))).toMatchObject({
        code: bin.code,
        fix: bin.fix,
      })
      expect(archive.stderr).toContain('scenario-preservation gate refused')
      const sync = await cospec(['sync-specs', name], { cwd: root })
      expect(sync.exitCode).toBe(1)
      expect(sync.stderr).toContain('scenario-preservation gate refused')
      expect(existsSync(join(root, 'openspec/changes', name))).toBe(true)
      expect(hashTree(join(root, 'openspec/specs'))).toEqual(specs)
    })
  }

  for (const lane of lanesOf) {
    const name = `sp-drop-body${lane.proposal ? '' : '-bare'}`
    const build = buildDrop(name, DROP_A_BODY, lane.proposal)

    it(`40.3${lane.suffix} a header left with no body${lane.label}: validate passes as the binary's does, as a WARNING (ERROR under --strict)`, async () => {
      const root = mkTempRepo({ git: true })
      build(root)
      const plainBin = await openspec(['validate', name, '--json'], root)
      const strictBin = await openspec(['validate', name, '--strict', '--json'], root)
      expect([plainBin.exitCode, strictBin.exitCode]).toEqual([0, 0])

      const plain = await cospec(['validate', name, '--json'], { cwd: root })
      expect(plain.exitCode).toBe(0)
      const found = byRule(JSON.parse(plain.stdout) as JsonReport, 'archive/scenario-preservation')
      expect(found.map((i) => i.level)).toEqual(['WARNING'])
      expect(found[0]?.message).toContain('drops scenario count from 2 to 1')

      const { report, exitCode } = await cospecValidate(root, name)
      expect(exitCode).toBe(1)
      expect(byRule(report, 'archive/scenario-preservation').map((i) => i.level)).toEqual(['ERROR'])
    })

    it(`40.4${lane.suffix} a header left with no body${lane.label}: the binary archives it; cospec refuses at the hard gate in its own words, under the same code`, async () => {
      const copy = mkTempRepo({ git: true })
      build(copy)
      const up = await openspec(['archive', name, '-y'], copy)
      expect(up.exitCode).toBe(0)

      const root = mkTempRepo({ git: true })
      build(root)
      const specs = hashTree(join(root, 'openspec/specs'))
      const archive = await cospec(['archive', name, '--json'], { cwd: root })
      const doc = JSON.parse(archive.stdout) as { status: { code: string; message: string }[] }
      expect(archive.exitCode).toBe(1)
      const status = doc.status.find((s) => s.code.startsWith('archive_'))
      expect(status?.code).toBe('archive_spec_update_failed')
      // Not the binary's sentence over an empty name list ("...modified block: .").
      expect(status?.message).not.toContain('not present in the modified block')
      expect(status?.message).toContain('with a body')
      expect(status?.message).toContain('"### Requirement: Widget rendering"')
      const sync = await cospec(['sync-specs', name], { cwd: root })
      expect(sync.exitCode).toBe(1)
      expect(existsSync(join(root, 'openspec/changes', name))).toBe(true)
      expect(hashTree(join(root, 'openspec/specs'))).toEqual(specs)
    })
  }
})

describe('40.5 the scenario baseline is the first ## Requirements section', () => {
  const NOTES_COPY = `${LIVING}\n## Notes\n\n${RENDER_ONCE}${RENDER_TWICE_SCENARIO}`
  const build = (name: string, proposal: boolean) => (root: string) =>
    buildFeat(root, name, { 'widgets/spec.md': DROP_A_NAME }, { living: NOTES_COPY, proposal })

  for (const lane of [
    { name: 'sp-notes-copy', proposal: true, label: '' },
    { name: 'sp-notes-copy-bare', proposal: false, label: ' (never delegated)' },
  ])
    it(`40.5 a same-named requirement under ## Notes${lane.label}: refused once as a structure defect, with no phantom scenario drop`, async () => {
      const root = mkTempRepo({ git: true })
      build(lane.name, lane.proposal)(root)
      const bin = await openspec(['validate', lane.name, '--strict', '--json'], root)
      const theirs = (
        JSON.parse(bin.stdout) as { items: { id: string; issues: BinaryIssue[] }[] }
      ).items
        .filter((i) => i.id === lane.name)
        .flatMap((i) => i.issues)
      // The binary reports no scenario loss for it: it only says the archive would refuse the structure.
      expect(theirs.some((i) => i.message.includes('omits scenario(s)'))).toBe(false)
      expect((await binaryArchive(build(lane.name, lane.proposal), lane.name)).moved).toBe(false)

      const { report, exitCode } = await cospecValidate(root, lane.name)
      expect(exitCode).toBe(1)
      expect(byRule(report, 'archive/target-invalid').map((i) => i.level)).toEqual(['ERROR'])
      expect(byRule(report, 'archive/scenario-preservation')).toEqual([])
    })
})

describe('40.6 closing # runs in cospec own artifact grammars', () => {
  const CLOSED_PROPOSAL = FEAT_PROPOSAL.replace(/^## (.+)$/gm, '## $1 ##')
  const rulesOf = (report: JsonReport): string[] => Object.keys(report.summary.byRule).toSorted()

  it('40.6 a proposal whose ## headings are closed validates as the unclosed one does, and as the binary validates it', async () => {
    const open = mkTempRepo({ git: true })
    buildFeat(open, 'sp-open', { 'widgets/spec.md': MODIFIED_CACHING })
    const closedRoot = mkTempRepo({ git: true })
    buildFeat(closedRoot, 'sp-closed', { 'widgets/spec.md': MODIFIED_CACHING })
    writeFileSync(join(closedRoot, 'openspec/changes/sp-closed/proposal.md'), CLOSED_PROPOSAL)

    for (const [root, name] of [
      [open, 'sp-open'],
      [closedRoot, 'sp-closed'],
    ] as const) {
      const bin = await openspec(['validate', name, '--json'], root)
      expect(bin.exitCode).toBe(0)
    }
    const a = await cospec(['validate', 'sp-open', '--json'], { cwd: open })
    const b = await cospec(['validate', 'sp-closed', '--json'], { cwd: closedRoot })
    expect([b.exitCode, rulesOf(JSON.parse(b.stdout) as JsonReport)]).toEqual([
      a.exitCode,
      rulesOf(JSON.parse(a.stdout) as JsonReport),
    ])
    expect(a.exitCode).toBe(0)
    expect(b.stdout).not.toContain('proposal/sections')
    const apply = await cospec(['apply', 'sp-closed'], { cwd: closedRoot })
    expect(apply.exitCode).toBe(0)
  })

  it('40.7 a blocked-by heading with a closing run still blocks: status and list report the gate', async () => {
    const entries = '- [ ] `other-change`\n'
    const heading = (run: string) =>
      `# Dependencies\n\n## Blocked by${run}\n\n${entries}\n## Soft-blocked by${run}\n\nNone.\n`
    const gates: unknown[] = []
    for (const run of ['', ' ##']) {
      const root = mkTempRepo({ git: true })
      buildFeat(root, 'sp-gate', { 'widgets/spec.md': MODIFIED_CACHING })
      writeFileSync(join(root, 'openspec/changes/sp-gate/blocking-changes.md'), heading(run))
      const status = JSON.parse(
        (await cospec(['status', 'sp-gate', '--json'], { cwd: root })).stdout,
      ) as { gate: string; archiveReady: boolean }
      const list = JSON.parse((await cospec(['list', '--json'], { cwd: root })).stdout) as {
        changes: { gate: string; archiveReady: boolean }[]
      }
      gates.push([
        status.gate,
        status.archiveReady,
        list.changes[0]?.gate,
        list.changes[0]?.archiveReady,
      ])
    }
    expect(gates[0]).toEqual(['blocked (1 hard)', false, 'blocked (1 hard)', false])
    expect(gates[1]).toEqual(gates[0])
  })

  it('40.8 a [critical] verification group with a closing run keeps its marker: validate refuses the @unit-only row', async () => {
    const verification = (run: string) =>
      `# Verification\n\n## 1. Widgets behave [critical]${run}\n\n- [x] 1.1 @unit (agent) render a widget -> rendered\n`
    const rules: string[][] = []
    for (const run of ['', ' ##']) {
      const root = mkTempRepo({ git: true })
      R7_MODIFIED.build(root)
      writeFileSync(join(root, 'openspec/changes/c1/verification.md'), verification(run))
      const res = await cospec(['validate', 'c1', '--json'], { cwd: root })
      expect(res.exitCode).toBe(1)
      rules.push(rulesOf(JSON.parse(res.stdout) as JsonReport))
    }
    expect(rules[0]).toContain('verification/critical-real-layer')
    expect(rules[1]).toEqual(rules[0])
  })
})

describe('19. sweep', () => {
  test('19.1 no report in this file carries one defect twice', () => {
    expect(REPORTS.length).toBeGreaterThan(100)
    const doubles = REPORTS.flatMap(({ label, report }) =>
      doubleReports(issues(report)).map((d) => `${label}: ${d}`),
    )
    expect(doubles).toEqual([])
  })

  // The sweep has teeth: every binary finding a DUPLICATE_CLASSES entry
  // suppressed on a typed-lane fixture, put back into cospec's report, is
  // caught — except entries 1, 2, 20, 22 and 23, whose messages name no
  // requirement (they quote only the sections' syntax, or name the capability)
  // and pair on the file or capability alone, and the unread-file entry, which
  // names only the file it pairs on (first reached by 34.13's commented delta).
  const NAMES_NO_REQUIREMENT = [
    'were found, but no requirement entries parsed',
    'Change must have at least one delta',
    'No delta sections found',
    'target spec does not exist; only ADDED requirements are allowed',
    'Delta specs must be a spec.md inside a capability folder',
  ]

  test('19.2 every suppressed twin that names its requirement would be caught if relayed', () => {
    const suppressed: string[] = []
    const caught: string[] = []
    for (const { key, report } of REPORTS) {
      const all = issues(report)
      const relayed = new Set(
        all.filter((i) => i.rule === 'openspec/validate').map((i) => i.message),
      )
      for (const bin of BINARY.get(key) ?? []) {
        if (relayed.has(bin.message)) continue
        if (NAMES_NO_REQUIREMENT.some((fragment) => bin.message.includes(fragment))) continue
        if (all.every((i) => i.rule === 'openspec/validate' || i.rule.startsWith('meta/'))) continue
        suppressed.push(bin.message)
        // The path as cospec relays it: the binary's is relative to `specs/`.
        const path = bin.path === undefined ? '' : `specs/${bin.path}`
        const injected = {
          level: bin.level,
          rule: 'openspec/validate',
          path,
          message: bin.message,
        }
        if (doubleReports([...all, injected]).length > 0) caught.push(bin.message)
      }
    }
    expect(suppressed.length).toBeGreaterThan(30)
    expect(suppressed.filter((m) => !caught.includes(m))).toEqual([])
  })
})
