// cospec's own artifacts read fences as they always have (spec-parsing-1-17, design decision 12).
//
// The CommonMark fence rule of openspec 1.16.0 (#2131) is for the documents the binary's
// validate and archive read: delta specs and living specs. tasks.md, verification.md,
// proposal.md and design.md feed cospec's own gates, and every reading of their fences other
// than the triple-backtick toggle their parsers already had moved a gate both ways (three review
// rounds of differential fuzzing). These rows pin that toggle against main.
//
// `own-artifact-fences.main.json` was observed once on main before this change (a1ef212,
// `apps/cli/src`) from documents `own-artifact-docs.ts` generated (seeds 101, 102 and 103):
// - `open`: no closing-run heading. Each row holds the sha1 of main's full observation, every
//   parsed fact and every rule outcome (rule, level, line, message, hint) of the tasks,
//   verification, proposal, design and surface-unmet rules across all eleven types, plain and
//   strict; this tree must produce the same observation.
// - `closed`: closing-run headings mixed in. This tree strips a `##` heading's closing run, so it
//   may read more than main, never less: no fewer unchecked tasks, planned rows, malformed rows,
//   critical groups, checked Surfaces flags or vocabulary tokens, and no ERROR or WARNING below
//   its `floor` — what main raised, less the findings main raised only because the sole
//   sections of a title were closed (`proposal/sections` for a title present only as `## Why ##`,
//   `design/*` for a section present only closed, and a content rule such as
//   `proposal/revert-citation` whose title main found no unclosed section of). A title main DID
//   read is never excused: a closed heading that repeats it (`## Reverts` then `## Reverts ##`)
//   is read as well as, not instead of, the section main read (design.md decision 13). The
//   `closed` rows include such repeats.

import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'

import { checkedSurfaces, parseProposal, parseSurfaces } from '../../../src/core/proposal.ts'
import { designRules } from '../../../src/core/rules/design.ts'
import { surfaceUnmetIssues } from '../../../src/core/rules/meta.ts'
import { proposalRules } from '../../../src/core/rules/proposal.ts'
import { tasksRules } from '../../../src/core/rules/tasks.ts'
import { verificationRules } from '../../../src/core/rules/verification.ts'
import { parseTasks } from '../../../src/core/tasks.ts'
import { parseVerification } from '../../../src/core/verification.ts'
import {
  type Case,
  hasClosingRun,
  observe,
  type OwnArtifactModules,
  strictness,
} from './own-artifact-docs.ts'
import rows from './own-artifact-fences.main.json'

const TREE: OwnArtifactModules = {
  parseTasks,
  tasksRules,
  parseVerification,
  verificationRules,
  parseProposal,
  parseSurfaces,
  checkedSurfaces,
  proposalRules,
  designRules,
  surfaceUnmetIssues,
}

interface OpenRow extends Case {
  observed: string
}

interface ClosedRow extends Case {
  main: {
    unchecked: number
    planned: number
    malformed: number
    critical: number
    checked: string[]
    tokens: string[]
  }
  floor: Record<string, string>
}

// The JSON module's inferred row types are a union per row; read them as the shapes written.
const OPEN = rows.open as OpenRow[]
const CLOSED = rows.closed as unknown as ClosedRow[]

const sha1 = (s: string): string => createHash('sha1').update(s).digest('hex')

function caseOf(row: Case): Case {
  return { family: row.family, doc: row.doc, companion: row.companion }
}

describe('own artifacts read fences as main does', () => {
  test('the rows cover every family in both modes', () => {
    for (const family of ['tasks', 'verification', 'proposal'])
      expect({
        family,
        open: OPEN.filter((r) => r.family === family).length,
        closed: CLOSED.filter((r) => r.family === family).length,
      }).toEqual({ family, open: 120, closed: 60 })
    expect(OPEN.filter((r) => hasClosingRun(r.doc) || hasClosingRun(r.companion ?? ''))).toEqual([])
    expect(CLOSED.filter((r) => hasClosingRun(r.doc)).length).toBeGreaterThan(120)
  })

  test('with no closing-run heading, every parsed fact and rule outcome is main’s', () => {
    const differs = OPEN.filter(
      (row) => sha1(JSON.stringify(observe(TREE, caseOf(row)))) !== row.observed,
    ).map((row) => ({ family: row.family, doc: row.doc, companion: row.companion }))
    expect(differs).toEqual([])
  })

  test('with closing-run headings, no gate fact or finding falls below main’s', () => {
    const weaker: { doc: string; why: string }[] = []
    for (const row of CLOSED) {
      const s = strictness(observe(TREE, caseOf(row)))
      for (const k of ['unchecked', 'planned', 'malformed', 'critical'] as const)
        if (s[k] < row.main[k]) weaker.push({ doc: row.doc, why: `${k} ${s[k]} < ${row.main[k]}` })
      for (const k of ['checked', 'tokens'] as const)
        for (const t of row.main[k])
          if (!s[k].includes(t)) weaker.push({ doc: row.doc, why: `${k} lost ${t}` })
      for (const [finding, contexts] of Object.entries(row.floor))
        for (const entry of contexts.split(' ')) {
          const [context, n = '1'] = entry.split('*')
          const have = s.findings.filter((f) => f === `${context} ${finding}`).length
          if (have < Number(n))
            weaker.push({ doc: row.doc, why: `${context} ${finding}: ${have} < ${n}` })
        }
    }
    expect(weaker).toEqual([])
  })
})
