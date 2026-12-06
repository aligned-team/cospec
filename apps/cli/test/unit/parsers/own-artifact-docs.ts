// Generator and observer for the own-artifact fence differential (not a test file itself).
//
// cospec's own artifacts (tasks.md, verification.md, proposal.md, design.md) read fences with
// the triple-backtick toggle their parsers had before openspec 1.16.0, not the spec documents'
// CommonMark fence. `own-artifact-fences.test.ts` replays documents from this generator against
// rows observed once on main before the change (`own-artifact-fences.main.json`): with no
// closing-run heading every parsed fact and every rule outcome is main's, and with one this tree
// is never less strict than main except where main raised a finding only because the sole
// sections of a title were closed.
//
// The parsers and rules are passed in, so the same generator and observer can also drive a
// differential against another copy of the source.

import type { checkedSurfaces, parseProposal, parseSurfaces } from '../../../src/core/proposal.ts'
import type { designRules } from '../../../src/core/rules/design.ts'
import type { surfaceUnmetIssues } from '../../../src/core/rules/meta.ts'
import type { proposalRules } from '../../../src/core/rules/proposal.ts'
import type { tasksRules } from '../../../src/core/rules/tasks.ts'
import { COSPEC_TYPES } from '../../../src/core/rules/type-facts.ts'
import type { verificationRules } from '../../../src/core/rules/verification.ts'
import type { parseTasks } from '../../../src/core/tasks.ts'
import type { parseVerification } from '../../../src/core/verification.ts'
import { cospecSchema, ctx, makeChange } from '../rules/helpers.ts'

export interface OwnArtifactModules {
  parseTasks: typeof parseTasks
  tasksRules: typeof tasksRules
  parseVerification: typeof parseVerification
  verificationRules: typeof verificationRules
  parseProposal: typeof parseProposal
  parseSurfaces: typeof parseSurfaces
  checkedSurfaces: typeof checkedSurfaces
  proposalRules: typeof proposalRules
  designRules: typeof designRules
  surfaceUnmetIssues: typeof surfaceUnmetIssues
}

export type Family = 'tasks' | 'verification' | 'proposal'

/** One generated case: the document under test and, where its rules read one, a companion. */
export interface Case {
  family: Family
  doc: string
  /** verification: the proposal its surface rules read; proposal: the design.md. */
  companion?: string
}

/** mulberry32, so a seed names the same documents everywhere. */
function rng(seed: number): () => number {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const FENCE = [
  '```',
  '```',
  '```',
  '````',
  '`````',
  '~~~',
  '~~~',
  '~~~~',
  '```md',
  '```js',
  '~~~md',
  '```npm test```',
  '```x`',
  '~~~ `x`',
  ' ```',
  '   ```',
  '    ```',
  '\t```',
  '  ~~~',
  '```   ',
  '<!-- ``` -->',
  '<!--',
  '-->',
  '<!-- ~~~ -->',
]
const SHARED = [
  '',
  '',
  '',
  'Run it like this:',
  'prose text',
  'cospec archive c1',
  '# Title',
  '### Sub',
]

const TASK = [
  '- [ ] 1.1 open task',
  '- [x] 1.2 done task',
  '- [ ] 2.1 another',
  '- [X] 2.2 upper done',
  '* [ ] 1.3 star',
  '  - [ ] 1.4 indented',
  '- [] 1.5 bad box',
  '-[ ] 1.7 no space',
  '1. [ ] 1.6 ordered',
  '- [ ] 3.1 wrong group',
  '- [ ] untracked text',
  '## 1. Build',
  '## 2. Notes',
  '## 01. Padded',
  '## 3. C#',
  '## Notes',
]
const TASK_CLOSED = ['## 1. Build ##', '## 2. Notes #', '## Notes ##', '## 3. More\t###']

const VROW = [
  '- [ ] 1.1 @integration (agent) render -> rendered',
  '- [x] 1.2 @integration (agent) render -> rendered',
  '- [x] 1.3 @unit (agent) unit -> ok',
  '- [~] 1.4 @e2e (agent) e2e -> defer: later',
  '- [~] 1.8 @e2e (agent) e2e -> defer:',
  '- [ ] 1.5 @uat (agent) uat -> ok',
  '- [x] 1.9 @regression (agent) bug -> fixed',
  '- [x] 2.1 @equivalence (agent) same -> same',
  '- [x] 2.2 @runtime (agent) runs -> ran',
  '- [x] 2.3 @manual (bot) look -> fine',
  '- [x] 2.4 @integration (agent) nothing ->',
  '- [ ] 1.6 nothing here',
  '  wrapped continuation',
  '- [x] 1.7 @manual (human) look -> fine',
  '## 1. Widgets behave [critical]',
  '## 2. Notes',
  '## 2. Others',
  '## 3. More [critical]',
  '## Notes',
]
const VROW_CLOSED = [
  '## 1. Widgets behave [critical] ##',
  '## 2. Notes ##',
  '## 3. More [critical] #',
  '## Notes ##',
]

const PROP = [
  '## Why',
  '## What Changes',
  '## Impact',
  '## Capabilities',
  '## Surfaces',
  '## surfaces',
  '## Benchmarks',
  '## Reverts',
  '## Notes',
  '## C#',
  '## Operational surface',
  '## Integration contract',
  '## Seam ownership',
  'The widgets capability has to change shape for the next release, and the specs must say so.',
  'Too short.',
  '- [x] interactive — a user-visible surface',
  '- [ ] interactive — a user-visible surface',
  '- [x] deploy — deploy',
  '- [x] integration — integration',
  '- [x] agent-behavior — agent',
  '- [x] bogus — bogus',
  '- [ ] unknown-flag',
  '* [x] deploy — star',
  '1. [x] integration — ordered',
  '| metric | before | after |',
  '| --- | --- | --- |',
  '| latency | 100ms | 50ms |',
  'Reverts `old-change`.',
  'Reverts commit abc1234.',
]
const PROP_CLOSED = [
  '## Why ##',
  '## What Changes ##',
  '## Impact #',
  '## Capabilities ##',
  '## Surfaces ##',
  '## Surfaces #',
  '## surfaces\t##',
  '## Benchmarks ###',
  '## Reverts ##',
  '## Notes ##',
  '## Operational surface ##',
  '## Integration contract ##',
  '## Seam ownership ##',
]

const POOLS: Record<Family, { open: readonly string[]; closed: readonly string[] }> = {
  tasks: { open: TASK, closed: TASK_CLOSED },
  verification: { open: VROW, closed: VROW_CLOSED },
  proposal: { open: PROP, closed: PROP_CLOSED },
}

const HEADS: Record<Family, readonly (readonly string[])[]> = {
  tasks: [[], ['## 1. Build', '']],
  verification: [[], ['# Verification', '']],
  proposal: [
    [],
    [
      '## Why',
      '',
      'The widgets capability has to change shape for the next release, and the specs must say so.',
      '',
    ],
  ],
}

function document(
  next: () => number,
  family: Family,
  closingRuns: boolean,
  lengthBias = 0,
): string {
  const pick = <T>(a: readonly T[]): T => a[Math.floor(next() * a.length)]!
  const { open, closed } = POOLS[family]
  const lines = [...pick(HEADS[family])]
  const n = 3 + lengthBias + Math.floor(next() * 18)
  for (let i = 0; i < n; i++) {
    const r = next()
    if (r < 0.28) lines.push(pick(FENCE))
    else if (r < 0.42) lines.push(pick(SHARED))
    else if (closingRuns && r < 0.55) lines.push(pick(closed))
    else lines.push(pick(open))
  }
  const eol = next()
  if (eol < 0.15) return lines.join('\r\n')
  if (eol < 0.25) return lines.map((l) => (next() < 0.5 ? `${l}\r` : l)).join('\n')
  return lines.join('\n') + (next() < 0.5 ? '\n' : '')
}

const WHY_LONG =
  'The widgets capability has to change shape for the next release, and the specs must say so.'

/** What a repeated section of a title can hold: content a rule accepts, content it refuses. */
const REPEATS: Record<string, readonly string[]> = {
  Why: [WHY_LONG, 'Too short.', ''],
  'What Changes': ['- change it', ''],
  Impact: ['- none', ''],
  Capabilities: ['- widgets', ''],
  Surfaces: [
    '- [x] interactive — a user-visible surface',
    '- [ ] interactive — a user-visible surface',
    '- [x] deploy — deploy',
    '- [x] integration — integration',
    '- [x] bogus — bogus',
    '',
  ],
  Benchmarks: [
    '| metric | before | after |\n| --- | --- | --- |\n| latency | 100ms | 50ms |',
    'TBD.',
    '',
  ],
  Reverts: ['Reverts commit abc1234.', 'Reverts `old-change`.', 'Reverts the thing.', ''],
  'Operational surface': ['bind address, secrets', ''],
  'Integration contract': ['mount ownership', ''],
  'Seam ownership': ['lane A owns the state', ''],
}
const PROPOSAL_TITLES = [
  'Why',
  'What Changes',
  'Impact',
  'Capabilities',
  'Surfaces',
  'Benchmarks',
  'Reverts',
]
const DESIGN_TITLES = ['Operational surface', 'Integration contract', 'Seam ownership']
const CLOSINGS = [' ##', ' #', '\t###', ' ## ', ' ####']

/**
 * The document with one or two pairs of same-titled sections added, each section closed or not,
 * the pair at the end of the document or at a random line. The pair is what a closed heading
 * that repeats a title looks like (`## Reverts` and `## Reverts ##`), in every order and
 * with content a rule accepts or refuses.
 */
function withRepeatedSections(next: () => number, doc: string, titles: readonly string[]): string {
  const pick = <T>(a: readonly T[]): T => a[Math.floor(next() * a.length)]!
  const lines = doc.split('\n')
  const pairs = next() < 0.35 ? 2 : 1
  for (let k = 0; k < pairs; k++) {
    const title = pick(titles)
    const block: string[] = []
    const count = next() < 0.2 ? 3 : 2
    for (let i = 0; i < count; i++) {
      const closed = next() < 0.55
      block.push('', `## ${title}${closed ? pick(CLOSINGS) : ''}`, '', pick(REPEATS[title]!))
    }
    const at = next() < 0.5 ? lines.length : Math.floor(next() * (lines.length + 1))
    lines.splice(at, 0, ...block)
  }
  return lines.join('\n')
}

/** A numbered group heading pair for tasks.md or verification.md. */
function withRepeatedGroups(next: () => number, doc: string, family: Family): string {
  const lines = doc.split('\n')
  const n = 1 + Math.floor(next() * 3)
  const heading = family === 'verification' && next() < 0.5 ? 'Same [critical]' : 'Same'
  const row =
    family === 'tasks' ? `- [ ] ${n}.1 repeated` : `- [x] ${n}.1 @unit (agent) repeated -> ok`
  const block: string[] = []
  for (let i = 0; i < 2; i++)
    block.push('', `## ${n}. ${heading}${next() < 0.55 ? ' ##' : ''}`, '', row)
  lines.splice(next() < 0.5 ? lines.length : Math.floor(next() * (lines.length + 1)), 0, ...block)
  return lines.join('\n')
}

/**
 * `count` cases of one family from one seed. `closingRuns` mixes closed `##` headings in.
 * `repeats` additionally adds sections that repeat a title in closed and unclosed forms; it
 * draws from a stream of its own, so the documents of every other call are unchanged.
 */
export function generate(
  family: Family,
  seed: number,
  count: number,
  closingRuns: boolean,
  repeats = false,
): Case[] {
  const next = rng(seed * 7919 + (closingRuns ? 1 : 0) * 104729 + family.length)
  const again = rng(seed * 6007 + family.length * 31 + 17)
  const out: Case[] = []
  for (let i = 0; i < count; i++) {
    let doc = document(next, family, closingRuns)
    if (family === 'tasks') {
      if (repeats && again() < 0.7) doc = withRepeatedGroups(again, doc, family)
      out.push({ family, doc })
    } else {
      let companion = document(next, 'proposal', closingRuns, family === 'proposal' ? 2 : 4)
      if (repeats) {
        if (family === 'proposal') {
          if (again() < 0.8) doc = withRepeatedSections(again, doc, PROPOSAL_TITLES)
          if (again() < 0.6) companion = withRepeatedSections(again, companion, DESIGN_TITLES)
        } else {
          if (again() < 0.5) doc = withRepeatedGroups(again, doc, family)
          if (again() < 0.8) companion = withRepeatedSections(again, companion, ['Surfaces'])
        }
      }
      out.push({ family, doc, companion })
    }
  }
  return out
}

/** A `##` heading with a closing run (`## Why ##`), as CommonMark reads one. */
const CLOSED_H2_RE = /^(##\s+.+?)[ \t]+#+[ \t]*(\r?)$/

export function hasClosingRun(text: string): boolean {
  return text.split('\n').some((l) => CLOSED_H2_RE.test(l))
}

/** The same document with every `##` heading's closing run removed. */
export function withoutClosingRuns(text: string): string {
  return text
    .split('\n')
    .map((l) => l.replace(CLOSED_H2_RE, '$1$2'))
    .join('\n')
}

export interface RuleOutcome {
  /** `<type>/<plain|strict>` for rules that take a schema, `-` for tasks. */
  context: string
  level: string
  rule: string
  line?: number
  message: string
  hint?: string
}

export interface Observation {
  facts: unknown
  rules: RuleOutcome[]
}

const PROJECT_LAYERS = { layers: ['uat'] }

function outcomes(
  context: string,
  issues: { level: string; rule: string; line?: number; message: string; hint?: string }[],
): RuleOutcome[] {
  return issues.map(({ level, rule, line, message, hint }) => ({
    context,
    level,
    rule,
    line,
    message,
    hint,
  }))
}

/** Every parsed fact and every rule outcome the case's document reaches. */
export function observe(m: OwnArtifactModules, c: Case): Observation {
  const rules: RuleOutcome[] = []
  if (c.family === 'tasks') {
    rules.push(...outcomes('-', m.tasksRules(makeChange({ tasksText: c.doc }))))
    return { facts: m.parseTasks(c.doc), rules }
  }
  if (c.family === 'verification') {
    for (const type of COSPEC_TYPES)
      for (const strict of [false, true]) {
        const issues = m.verificationRules(
          { id: 'c1', verificationText: c.doc, proposalText: c.companion },
          cospecSchema(type),
          { strict, projectLayers: PROJECT_LAYERS },
        )
        rules.push(...outcomes(`${type}/${strict ? 'strict' : 'plain'}`, issues))
      }
    return { facts: m.parseVerification(c.doc), rules }
  }
  const proposal = m.parseProposal(c.doc)
  for (const type of COSPEC_TYPES)
    for (const strict of [false, true]) {
      const context = `${type}/${strict ? 'strict' : 'plain'}`
      const schema = cospecSchema(type)
      const change = makeChange({
        proposalText: c.doc,
        designText: c.companion,
        designExists: c.companion !== undefined,
      })
      const validate = ctx({ archiveSlugs: new Set(['old-change']) })
      rules.push(...outcomes(context, m.proposalRules(change, schema, validate, { strict })))
      rules.push(...outcomes(context, m.designRules(change, schema, { strict })))
      rules.push(...outcomes(context, m.surfaceUnmetIssues(change, schema, { strict })))
    }
  const facts = {
    sections: [...proposal.sections.entries()],
    order: proposal.order,
    design: c.companion === undefined ? undefined : [...m.parseProposal(c.companion).sections],
    surfaces: m.parseSurfaces(c.doc),
    checked: [...m.checkedSurfaces(c.doc)],
  }
  return { facts, rules }
}

/** The counts a gate is never allowed to lose to main. */
export interface Strictness {
  unchecked: number
  planned: number
  malformed: number
  critical: number
  checked: string[]
  tokens: string[]
  /** `<context> <level> <rule>` for every ERROR and WARNING. */
  findings: string[]
}

interface FactShapes {
  items?: { checked: boolean }[]
  rows?: { state: string }[]
  malformed?: unknown[]
  groups?: { critical?: boolean }[]
  surfaces?: { token: string }[]
  checked?: string[]
}

export function strictness(o: Observation): Strictness {
  const f = o.facts as FactShapes
  return {
    unchecked: (f.items ?? []).filter((i) => !i.checked).length,
    planned: (f.rows ?? []).filter((r) => r.state === 'planned').length,
    malformed: (f.malformed ?? []).length,
    critical: (f.groups ?? []).filter((g) => g.critical === true).length,
    checked: [...new Set(f.checked ?? [])].toSorted(),
    tokens: [...new Set((f.surfaces ?? []).map((s) => s.token))].toSorted(),
    findings: o.rules
      .filter((r) => r.level === 'ERROR' || r.level === 'WARNING')
      .map((r) => `${r.context} ${r.level} ${r.rule}`)
      .toSorted(),
  }
}

/** Entries of `main` (a multiset) that `tree` lacks. */
export function lost(tree: readonly string[], main: readonly string[]): string[] {
  const have = new Map<string, number>()
  for (const t of tree) have.set(t, (have.get(t) ?? 0) + 1)
  const out: string[] = []
  for (const m of main) {
    const n = have.get(m) ?? 0
    if (n > 0) have.set(m, n - 1)
    else out.push(m)
  }
  return out
}
