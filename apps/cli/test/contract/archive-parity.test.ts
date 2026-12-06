// Archive-precondition parity (DESIGN §8.2). For every fixture we run BOTH the
// real `openspec archive` (mutating, observed via directory move) and cospec's
// read-only `validate` (which runs the archive-precondition family). The suite
// never trusts the AUTHOR's prediction — it derives openspec's real outcome and
// asserts cospec agrees. Policy: cospec may be strictly more conservative, but a
// FALSE PASS (cospec valid while openspec aborts) is a release blocker (§4.3).
//
// Re-probed against the 1.11.0 pin (2026-09-01). Two things moved:
//   - An aborted archive now exits 1 (it exited 0 through 1.6.x). This suite
//     never read the exit code — it reads the directory move and the abort
//     banner — so the outcomes are unchanged.
//   - 1.7.0 made an ADDED block identical to the living requirement a no-op
//     (the early-sync pattern) instead of an abort. `added-already-exists` now
//     carries a DIFFERING body so it still pins the genuine collision, and the
//     no-op case is its own fixture — `archive/added-exists` compares block
//     bodies with openspec's own `normalizeBlockRaw`, so both sides now archive
//     it and no conservatism is recorded there any more.

import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanupAll, cospec, hashTree, mkTempRepo, openspec } from '../fixtures/support.ts'
import {
  PARITY_FIXTURES,
  R7_CHORE,
  R7_MODIFIED,
  SP_BROKEN_CONFIGS,
  SP_PROSE_SECTION,
  SP_UNRECOGNIZED_SECTION,
  SP_UNRECOGNIZED_SECTION_CLOSED,
  writeLegacyModified,
  writeTypedChange,
} from './fixtures.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/apply.ts'
import '../../src/commands/archive.ts'
import '../../src/commands/status.ts'
import '../../src/commands/validate.ts'

afterAll(cleanupAll)

interface CospecVerdict {
  invalid: boolean
  rules: string[]
}

async function cospecVerdict(root: string, name: string): Promise<CospecVerdict> {
  const res = await cospec(['validate', name, '--strict', '--json'], { cwd: root })
  let rules: string[] = []
  try {
    rules = Object.keys(
      (JSON.parse(res.stdout) as { summary: { byRule: Record<string, number> } }).summary.byRule,
    )
  } catch {
    /* non-JSON body → no rule ids; invalid is still driven by the exit code */
  }
  return { invalid: res.exitCode !== 0, rules }
}

async function openspecArchives(root: string, name: string): Promise<boolean> {
  const res = await openspec(['archive', name, '-y'], root)
  const moved = !existsSync(join(root, 'openspec/changes', name))
  const aborted = /\bAborted\b/.test(res.stdout) || /\bcancelled\b/i.test(res.stdout)
  return moved && !aborted
}

describe('archive-precondition parity with the pinned openspec binary (re-probed at 1.11.0)', () => {
  for (const fixture of PARITY_FIXTURES) {
    test(fixture.key, async () => {
      const readRepo = mkTempRepo({ git: true })
      const { name } = fixture.build(readRepo)
      const verdict = await cospecVerdict(readRepo, name)

      const archiveRepo = mkTempRepo({ git: true })
      fixture.build(archiveRepo)
      const archived = await openspecArchives(archiveRepo, name)

      // The hard contract: openspec aborting ⟹ cospec MUST flag it (no false PASS).
      if (!archived) {
        expect(verdict.invalid).toBe(true)
        if (fixture.rule !== undefined) expect(verdict.rules).toContain(fixture.rule)
      } else if (fixture.conservative !== undefined) {
        // A recorded, deliberate over-strictness: cospec rejects what openspec
        // accepts, and it must be THIS rule doing it, not incidental drift.
        expect(verdict.invalid).toBe(true)
        expect(verdict.rules).toContain(fixture.conservative)
      } else {
        // openspec accepted it → cospec must not spuriously reject a clean change.
        expect(verdict.invalid).toBe(false)
      }

      // The fixture's own prediction must also match reality (drift canary).
      expect(archived).toBe(!fixture.expectAbort)
    })
  }
})

// --- a project config the binary's validate refuses (openspec 1.16.0, #2127) ---------------
//
// The binary's `validate` refuses a run on an unreadable or unparseable
// `openspec/config.yaml`; every other command warns and carries on, and its
// archive runs its own Validator, not the validate command. So the binary
// archives a change under a broken config, and `cospec archive` must too: the
// relayed validate refusal is never a finding that stops it.

describe('archive under a broken project config archives what the binary archives', () => {
  test('the fixture archives under a healthy config, as the binary archives it (the control)', async () => {
    const root = mkTempRepo({ git: true })
    const name = writeLegacyModified(root, () => {})
    const copy = mkTempRepo({ git: true })
    writeLegacyModified(copy, () => {})
    expect((await openspec(['archive', name, '-y'], copy)).exitCode).toBe(0)
    const res = await cospec(['archive', name], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(hashTree(join(root, 'openspec/specs'))).toEqual(hashTree(join(copy, 'openspec/specs')))
  })

  for (const [how, breakIt] of SP_BROKEN_CONFIGS)
    test(`the config ${how}: cospec archive moves the change and writes the binary's specs`, async () => {
      const root = mkTempRepo({ git: true })
      const name = writeLegacyModified(root, breakIt)
      const copy = mkTempRepo({ git: true })
      writeLegacyModified(copy, breakIt)

      const up = await openspec(['archive', name, '-y'], copy)
      expect({
        exit: up.exitCode,
        moved: !existsSync(join(copy, 'openspec/changes', name)),
      }).toEqual({ exit: 0, moved: true })

      const res = await cospec(['archive', name], { cwd: root })
      expect({
        exit: res.exitCode,
        moved: !existsSync(join(root, 'openspec/changes', name)),
        specs: hashTree(join(root, 'openspec/specs')),
      }).toEqual({
        exit: 0,
        moved: true,
        specs: hashTree(join(copy, 'openspec/specs')),
      })
      // The binary's own could-not-parse (or could-not-read) warning, once, is all that is said of it.
      expect(res.stderr).toMatch(/could not (?:parse|read) /i)
      expect(res.stdout + res.stderr).not.toContain('openspec/validate')
      expect(res.stdout + res.stderr).not.toMatch(/unparseable_config|unreadable_config/)
    })
})

// A ledger-bearing change (every new feat, fix, perf or refactor) carries a verification.md that
// cospec judges against the project's `verification.layers`. A ledger of core-layer rows needs no
// config, so a broken one decides nothing and no gate may refuse for it; a row on a layer only the
// config can declare really cannot be judged, and refuses on the config.
describe('a v2 change with a ledger under a broken project config', () => {
  for (const [how, breakIt] of SP_BROKEN_CONFIGS) {
    test(`the config ${how}: a core-layer ledger archives as the binary archives it`, async () => {
      const copy = mkTempRepo({ git: true })
      const name = R7_MODIFIED.build(copy)
      breakIt(copy)
      const up = await openspec(['archive', name, '-y'], copy)
      expect({
        exit: up.exitCode,
        moved: !existsSync(join(copy, 'openspec/changes', name)),
      }).toEqual({ exit: 0, moved: true })

      const root = mkTempRepo({ git: true })
      R7_MODIFIED.build(root)
      breakIt(root)
      expect((await cospec(['apply', name], { cwd: root })).exitCode).toBe(0)
      const res = await cospec(['archive', name], { cwd: root })
      expect({
        exit: res.exitCode,
        moved: !existsSync(join(root, 'openspec/changes', name)),
        specs: hashTree(join(root, 'openspec/specs')),
      }).toEqual({ exit: 0, moved: true, specs: hashTree(join(copy, 'openspec/specs')) })
      expect(res.stdout + res.stderr).not.toContain('verification/config-unreadable')
    })

    test(`the config ${how}: a ledger row on a layer only the config can declare refuses on the config`, async () => {
      const root = mkTempRepo({ git: true })
      const name = R7_MODIFIED.build(root)
      writeFileSync(
        join(root, 'openspec/changes', name, 'verification.md'),
        `${LEDGER_HEAD}${LEDGER_DONE}- [x] 1.2 @uat (human) try it on staging -> no crash shown\n`,
      )
      breakIt(root)
      const res = await cospec(['archive', name], { cwd: root })
      expect({
        exit: res.exitCode,
        kept: existsSync(join(root, 'openspec/changes', name)),
      }).toEqual({ exit: 1, kept: true })
      expect(res.stdout + res.stderr).toContain('verification/config-unreadable')
    })
  }
})

// --- apply reads the same findings the archive refuses on (openspec 1.16.0, 1.16.1) -----------

describe('apply gates on what the binary refuses, and not on its validate-only refusal', () => {
  for (const fixture of [SP_UNRECOGNIZED_SECTION, SP_UNRECOGNIZED_SECTION_CLOSED])
    test(`${fixture.key}: cospec apply is blocked by the ERROR, as the archive is`, async () => {
      const root = mkTempRepo({ git: true })
      const name = fixture.build(root)
      const copy = mkTempRepo({ git: true })
      fixture.build(copy)
      const up = await openspec(['archive', name, '-y'], copy)
      expect(up.exitCode).toBe(1)
      const res = await cospec(['apply', name], { cwd: root })
      expect(res.exitCode).not.toBe(0)
      expect(res.stdout + res.stderr).toContain('deltas/orphaned-requirement')
    })

  test('a requirement under a prose section does not block apply, as it does not block the archive', async () => {
    const root = mkTempRepo({ git: true })
    const name = SP_PROSE_SECTION.build(root)
    const res = await cospec(['apply', name], { cwd: root })
    expect(res.exitCode).toBe(0)
  })

  for (const [how, breakIt] of SP_BROKEN_CONFIGS)
    test(`the config ${how}: cospec apply carries on, as the binary's other commands do`, async () => {
      const root = mkTempRepo({ git: true })
      const name = writeLegacyModified(root, breakIt)
      const res = await cospec(['apply', name], { cwd: root })
      expect(res.exitCode).toBe(0)
      expect(res.stderr).toMatch(/could not (?:parse|read) /i)
      expect(res.stdout + res.stderr).not.toContain('openspec/validate')
    })
})

// --- a stray or unbalanced fence hides no unfinished task or planned row --------------------------
//
// The binary counts every checkbox line of tasks.md wherever it sits ("a stray or
// unbalanced ``` swallows genuine tasks"), and 1.17.0 has no verification ledger,
// so cospec's own gates are the only guard on a planned row. tasks.md and
// verification.md read fences with the triple-backtick toggle they always have, not
// the spec documents' CommonMark fence (spec-parsing-1-17, design decision 12): a ~~~ line is
// no fence, and a line starting with ``` flips the fence whatever follows it. None of
// the shapes below hides the unfinished task or the planned row, as on main. A clean
// ``` pair hides the illustrative checkbox it holds, as it always has, and the binary
// refuses even that.

const TASKS_STRAY_TILDE = '## 1. Build\n\n- [x] 1.1 done\n\n~~~\n\n- [ ] 1.2 not done\n'
const TASKS_STRAY_TILDE_CLOSED =
  '## 1. Build\n\n- [x] 1.1 done\n\n~~~\n\n- [ ] 1.2 not done\n\n## 2. Notes\n\nRun it like this:\n\n~~~\ncospec archive c1\n~~~\n'
const TASKS_LONG_OPENER =
  '## 1. Implementation\n\n- [x] 1.1 Implement the capability\n\n````md\n```\n\n- [ ] 1.2 Add a covering test\n'
const TASKS_LONG_OPENER_CLOSED =
  '## 1. Build\n\n- [x] 1.1 done\n\n````md\nan example tasks file:\n```\n- [ ] 1.2 Add a covering test\n\n## 2. Notes\n\n````\ncospec archive c1\n````\n'
const TASKS_INLINE_BACKTICKS =
  '## 1. Build\n\n```npm test``` must pass after every task.\n\n- [x] 1.1 done\n\n```\n- [ ] 1.2 not done\n```\n'
const TASKS_TILDE_PAIR = '## 1. Build\n\n- [x] 1.1 done\n\n~~~\n- [ ] 1.2 not done\n~~~\n'
const TASKS_BACKTICK_PAIR =
  '## 1. Implementation\n\n- [x] 1.1 Implement the capability\n\n```md\n- [ ] 1.2 an example, not a task\n```\n'

const LEDGER_HEAD = '# Verification\n\n## 1. Widgets behave [critical]\n\n'
const LEDGER_DONE = '- [x] 1.1 @integration (agent) render a widget -> rendered\n'
const LEDGER_PLANNED = '- [ ] 1.2 @integration (agent) render two widgets -> two widgets rendered\n'
const LEDGER_LONG_OPENER = `${LEDGER_HEAD}${LEDGER_DONE}\n\`\`\`\`md\nexample of a row:\n\`\`\`\n${LEDGER_PLANNED}`
const LEDGER_LONG_OPENER_CLOSED = `${LEDGER_LONG_OPENER}\nRe-run with:\n\n\`\`\`\`\ncospec verify c1\n\`\`\`\`\n`
const LEDGER_STRAY_TILDE = `${LEDGER_HEAD}${LEDGER_DONE}\n~~~\n${LEDGER_PLANNED}`
const LEDGER_STRAY_TILDE_CLOSED = `${LEDGER_HEAD}${LEDGER_DONE}\n~~~\n\n${LEDGER_PLANNED}\nRe-run the whole ledger with:\n\n~~~\ncospec verify c1\n~~~\n`
const LEDGER_TILDE_PAIR = `${LEDGER_HEAD}${LEDGER_DONE}\n~~~md\nexample of a row:\n${LEDGER_PLANNED}~~~\n`
const LEDGER_C3 = `${LEDGER_HEAD}${LEDGER_DONE}\n## 2. Widgets survive a restart [critical]\n\nA row for this group will look like:\n\n\`\`\`\`md\n- [x] 2.1 @integration (agent) restart the server -> widgets still rendered\n\`\`\`\n`
const LEDGER_C4 = `${LEDGER_HEAD}- [x] 1.1 @unit (agent) render a widget -> rendered\n\nAn integration row will look like:\n\n\`\`\`\n- [x] 1.2 @integration (agent) render a widget end to end -> rendered\n`
const LEDGER_BACKTICK_PAIR = `${LEDGER_HEAD}${LEDGER_DONE}\n\`\`\`md\nexample of a row:\n${LEDGER_PLANNED}\`\`\`\n`

describe('a tasks.md stray or unbalanced fence hides no unfinished task from archive', () => {
  // `progress` is what `cospec status` counts, as main counts it: the inline line toggles the
  // fence, so it hides the done task and the pair after it shows the unfinished one.
  const rows: [
    string,
    () => { build: (root: string) => string; tasks: string; progress: string },
  ][] = [
    [
      'a stray ~~~ line (chore)',
      () => ({ build: R7_CHORE.build, tasks: TASKS_STRAY_TILDE, progress: '1/2' }),
    ],
    [
      'a stray ~~~ that a later ~~~ pair closes (chore)',
      () => ({ build: R7_CHORE.build, tasks: TASKS_STRAY_TILDE_CLOSED, progress: '1/2' }),
    ],
    [
      'a four-backtick opener closed by three backticks (feat)',
      () => ({ build: R7_MODIFIED.build, tasks: TASKS_LONG_OPENER, progress: '1/2' }),
    ],
    [
      'a four-backtick opener closed by three, then a later four-backtick pair (feat)',
      () => ({ build: R7_MODIFIED.build, tasks: TASKS_LONG_OPENER_CLOSED, progress: '1/2' }),
    ],
    [
      'an inline triple-backtick line before a fenced task (chore)',
      () => ({ build: R7_CHORE.build, tasks: TASKS_INLINE_BACKTICKS, progress: '0/1' }),
    ],
    [
      'a closed ~~~ pair (chore)',
      () => ({ build: R7_CHORE.build, tasks: TASKS_TILDE_PAIR, progress: '1/2' }),
    ],
  ]
  for (const [how, row] of rows)
    test(`${how}: cospec archive refuses, as the binary's archive without --yes does`, async () => {
      const { build, tasks, progress } = row()
      const copy = mkTempRepo({ git: true })
      const name = build(copy)
      writeFileSync(join(copy, 'openspec/changes', name, 'tasks.md'), tasks)
      const up = await openspec(['archive', name, '--json'], copy)
      // The binary counts the fenced checkbox, then cannot ask about it with no stdin.
      expect(up.stdout).toContain('archive_tasks_incomplete')
      expect({ exit: up.exitCode, kept: existsSync(join(copy, 'openspec/changes', name)) }).toEqual(
        {
          exit: 1,
          kept: true,
        },
      )

      const root = mkTempRepo({ git: true })
      build(root)
      writeFileSync(join(root, 'openspec/changes', name, 'tasks.md'), tasks)
      const status = await cospec(['status', name], { cwd: root })
      expect(status.stdout).toMatch(new RegExp(`tasks:\\s+${progress}`))
      const res = await cospec(['archive', name], { cwd: root })
      expect({
        exit: res.exitCode,
        kept: existsSync(join(root, 'openspec/changes', name)),
      }).toEqual({
        exit: 1,
        kept: true,
      })
      expect(res.stderr).toContain('1 incomplete task(s) — refusing to archive')
      expect(res.stderr).toContain('1.2')
    })

  // Not a 1.15 to 1.17 change and not ported from the binary: a clean triple-backtick pair has
  // always hidden the illustrative checkbox it holds from cospec's tasks gate, and the binary
  // counts it (the same input refuses there). Pinned so the difference stays a decision.
  test('a clean triple-backtick pair still hides the checkbox it holds: cospec archives the change', async () => {
    const root = mkTempRepo({ git: true })
    const name = R7_MODIFIED.build(root)
    writeFileSync(join(root, 'openspec/changes', name, 'tasks.md'), TASKS_BACKTICK_PAIR)
    const res = await cospec(['archive', name], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(root, 'openspec/changes', name))).toBe(false)
  })
})

describe('a verification.md stray or unbalanced fence hides no planned row from archive', () => {
  for (const [how, ledger] of [
    ['a four-backtick opener closed by three backticks', LEDGER_LONG_OPENER],
    [
      'a four-backtick opener closed by three, then a later four-backtick pair',
      LEDGER_LONG_OPENER_CLOSED,
    ],
    ['a stray ~~~ line', LEDGER_STRAY_TILDE],
    ['a stray ~~~ that a later ~~~ pair closes', LEDGER_STRAY_TILDE_CLOSED],
    ['a closed ~~~ pair around the planned row', LEDGER_TILDE_PAIR],
  ] as const)
    test(`${how}: archive/verification-incomplete refuses (the binary has no ledger and archives it)`, async () => {
      const copy = mkTempRepo({ git: true })
      const name = R7_MODIFIED.build(copy)
      writeFileSync(join(copy, 'openspec/changes', name, 'verification.md'), ledger)
      expect((await openspec(['archive', name, '-y'], copy)).exitCode).toBe(0)

      const root = mkTempRepo({ git: true })
      R7_MODIFIED.build(root)
      writeFileSync(join(root, 'openspec/changes', name, 'verification.md'), ledger)
      const status = await cospec(['status', name, '--json'], { cwd: root })
      expect(JSON.parse(status.stdout).verification).toMatchObject({ verified: 1, unresolved: 1 })
      expect(JSON.parse(status.stdout).archiveReady).toBe(false)
      const res = await cospec(['archive', name], { cwd: root })
      expect({
        exit: res.exitCode,
        kept: existsSync(join(root, 'openspec/changes', name)),
      }).toEqual({
        exit: 1,
        kept: true,
      })
      expect(res.stderr).toContain('verification.md is not fully resolved')
      expect(res.stderr).toContain(LEDGER_PLANNED.trim())
    })

  // Review round three, C3 and C4: an example row in a fence CommonMark leaves open to the end
  // of the file is code, as it is on main, so it never satisfies a group or a [critical] group.
  for (const [how, ledger, rule] of [
    [
      'a group whose only row sits in a four-backtick fence closed by three (C3)',
      LEDGER_C3,
      'verification/structure',
    ],
    [
      'a [critical] group satisfied only by a row after an unclosed ``` (C4)',
      LEDGER_C4,
      'verification/critical-real-layer',
    ],
  ] as const)
    test(`${how}: archive refuses on ${rule} and keeps the change`, async () => {
      const root = mkTempRepo({ git: true })
      const name = R7_MODIFIED.build(root)
      writeFileSync(join(root, 'openspec/changes', name, 'verification.md'), ledger)
      const res = await cospec(['archive', name], { cwd: root })
      expect({
        exit: res.exitCode,
        kept: existsSync(join(root, 'openspec/changes', name)),
      }).toEqual({ exit: 1, kept: true })
      expect(res.stdout + res.stderr).toContain(rule)
    })

  test('a clean triple-backtick pair still hides the illustrative row it holds: cospec archives the change', async () => {
    const root = mkTempRepo({ git: true })
    const name = R7_MODIFIED.build(root)
    writeFileSync(join(root, 'openspec/changes', name, 'verification.md'), LEDGER_BACKTICK_PAIR)
    const res = await cospec(['archive', name], { cwd: root })
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(root, 'openspec/changes', name))).toBe(false)
  })
})

// Review round four, R1 and P1: a closed heading that repeats a proposal title (`## Reverts` then
// `## Reverts ##`) is read as well as the section main read, not instead of it. Main read
// `## Reverts ##` as another title and judged the unclosed section, so these refuse on main; the
// binary reads no proposal and archives them.
describe('a closed duplicate of a proposal heading does not let a refused change archive', () => {
  const TABLE = '| metric | before | after |\n| --- | --- | --- |\n| p50 | 100ms | 50ms |\n'
  const rows = [
    {
      how: 'R1: ## Reverts without a citation, then ## Reverts ## citing a sha (revert)',
      type: 'revert' as const,
      refused: '## Reverts\n\nReverts the thing.\n\n## Reverts ##\n\nReverts commit abc1234.\n',
      clean: '## Reverts\n\nReverts commit abc1234.\n',
      rule: 'proposal/revert-citation',
    },
    {
      how: 'P1: ## Benchmarks with no row, then ## Benchmarks ## with a row (perf)',
      type: 'perf' as const,
      refused: `## Benchmarks\n\nTBD.\n\n## Benchmarks ##\n\n${TABLE}`,
      clean: `## Benchmarks\n\n${TABLE}`,
      rule: 'proposal/benchmarks',
    },
  ]
  for (const { how, type, refused, clean, rule } of rows) {
    test(`${how}: validate, apply and archive refuse and keep the change`, async () => {
      const root = mkTempRepo({ git: true })
      const name = writeTypedChange(root, type, refused)
      const validate = await cospec(['validate', name, '--strict'], { cwd: root })
      expect(validate.exitCode).toBe(1)
      expect(validate.stdout + validate.stderr).toContain(rule)
      expect((await cospec(['apply', name], { cwd: root })).exitCode).toBe(1)
      const res = await cospec(['archive', name], { cwd: root })
      expect({
        exit: res.exitCode,
        kept: existsSync(join(root, 'openspec/changes', name)),
      }).toEqual({ exit: 1, kept: true })
      expect(res.stdout + res.stderr).toContain(rule)
    })

    test(`${how}: the same change with one good section archives`, async () => {
      const root = mkTempRepo({ git: true })
      const name = writeTypedChange(root, type, clean)
      const res = await cospec(['archive', name], { cwd: root })
      expect({
        exit: res.exitCode,
        kept: existsSync(join(root, 'openspec/changes', name)),
      }).toEqual({ exit: 0, kept: false })
    })
  }
})
