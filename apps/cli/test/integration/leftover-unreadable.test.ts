// What `init` and `doctor` do with a path the leftover scan cannot read (change
// edit-aware-leftover-cleanup, design U). No outcome is worse than the scan before edit-aware
// cleanup (cospec 0.12.1) gave the same tree:
// - a read that scan made too is a listed failure, never a bare errno: `init` lists it under
//   `Failed:` (exit 1), `doctor` reports an ERROR; where that scan ended the run on it, nothing it
//   never reached is removed either (a project read stops every removal, a home read the home
//   files');
// - a leftover candidate that scan never read, or listed by name only (a Codex global prompt), is
//   kept and listed as `unreadable`: never removed, exit 0, a doctor WARNING;
// - anything else that scan never read is nothing: not a doctor finding, not a changed exit code.
// That scan took a mode 000 file or folder whose real path Bun cannot take (macOS) for outside the
// project, so the rows that meet a file differ by platform exactly as it did; a folder a walk
// cannot list is a listed failure on both (unreadable-managed-files design D8). Rows: what cannot be
// read and where; columns: `init` with no consent, `--remove-opsx` and `--yes`, each human and
// `--json`, then `doctor` human and `--json`. The classifier's unit rows
// (`leftover-classify.test.ts`) add the loop and the not-a-folder shapes.

import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { corpusFile, releasedCodexPrompt, releasedOpsx } from '../fixtures/released-leftovers.ts'
import { cleanupAll } from '../fixtures/support.ts'
import { CAN_LOCK, type Project, project, run, write } from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'

afterAll(cleanupAll)

const DARWIN = process.platform === 'darwin'

/** A removable project leftover planted beside every row: whether it goes shows what was stopped. */
const BESIDE = '.claude/skills/openspec-explore/SKILL.md'
const BESIDE_BYTES = releasedOpsx(BESIDE)
/** A removable home leftover for the home-skill rows (its cospec replacement is emitted). */
const HOME_BESIDE = '.minimax/skills/openspec-propose/SKILL.md'
const HOME_BESIDE_BYTES = releasedOpsx('.claude/skills/openspec-propose/SKILL.md')

type Outcome =
  /** A listed failure; `stops`: which removals it stops. */
  | { failed: RegExp; stops: 'none' | 'home' | 'both' }
  /** Kept and listed as unreadable. */
  | { kept: RegExp }
  /** Nothing at all from the leftover scan. */
  | 'none'

interface Row {
  label: string
  harness: string
  /**
   * Plants the tree; returns the path the outcome names, what to make unreadable, and the file
   * whose bytes must survive.
   */
  plant: (p: Project) => { listed: string; locked?: string; file?: string }
  outcome: Outcome
  /** The doctor finding for `listed`, if any: `<LEVEL> <check>`. */
  doctor?: string
  /** Plant a removable home skill too (a home-skill row). */
  homeBeside?: boolean
  /** The run's own write fails there, so it exits 1 and removes nothing (a failed setup). */
  writerFails?: boolean
}

const home = (p: Project, rel: string): string => join(p.env.HOME!, rel)
const EACCES_OPEN = /^EACCES: permission denied, open /

const rows: Row[] = [
  {
    label: 'project · a candidate at a released path the earlier scan never read',
    harness: 'claude',
    plant: (p) => {
      write(p.dir, '.windsurf/workflows/opsx-apply.md', 'my private notes\n')
      const listed = '.windsurf/workflows/opsx-apply.md'
      return { listed, locked: join(p.dir, listed), file: join(p.dir, listed) }
    },
    outcome: { kept: EACCES_OPEN },
    doctor: 'WARNING opsx-leftover-kept',
  },
  {
    label: 'project · a candidate the earlier scan read, and ended the run on',
    harness: 'claude',
    plant: (p) => {
      const listed = '.claude/commands/opsx/apply.md'
      write(p.dir, listed, releasedOpsx(listed))
      return { listed, locked: join(p.dir, listed), file: join(p.dir, listed) }
    },
    outcome: { failed: EACCES_OPEN, stops: 'both' },
    doctor: 'ERROR unreadable-file',
  },
  {
    label: 'project · a folder the earlier scan walked',
    harness: 'cursor',
    plant: (p) => {
      write(p.dir, '.claude/commands/opsx/apply.md', releasedOpsx('.claude/commands/opsx/apply.md'))
      return {
        listed: '.claude/commands/opsx',
        locked: join(p.dir, '.claude/commands/opsx'),
        file: join(p.dir, '.claude/commands/opsx/apply.md'),
      }
    },
    // A folder a walk cannot list is a listed failure of that walk on every platform
    // (unreadable-managed-files design D8): before it, macOS passed the folder over (Bun cannot take
    // a mode 000 folder's real path, which the scan took for outside) and Linux listed it in `init`
    // and ended `doctor` on a bare EACCES in the harness-markdown walk.
    // The syscall differs by platform (Linux lists the folder, macOS cannot take its real path).
    outcome: { failed: /^EACCES: permission denied, [a-z]+ /, stops: 'none' },
    doctor: 'ERROR unreadable-file',
  },
  {
    label: 'project · a root config file holding a released block',
    harness: 'claude',
    plant: (p) => {
      write(p.dir, 'CLAUDE.md', corpusFile('CLAUDE.md'))
      const file = join(p.dir, 'CLAUDE.md')
      return { listed: 'CLAUDE.md', locked: file, file }
    },
    outcome: DARWIN ? { kept: EACCES_OPEN } : { failed: EACCES_OPEN, stops: 'none' },
    doctor: DARWIN ? 'WARNING opsx-leftover-kept' : 'ERROR unreadable-file',
  },
  {
    label: 'project · a root config file that is a link through a file',
    harness: 'claude',
    plant: (p) => {
      write(p.dir, 'notes', 'a file\n')
      symlinkSync('notes/CLAUDE.md', join(p.dir, 'CLAUDE.md'))
      return { listed: 'CLAUDE.md' }
    },
    outcome: { failed: /^ENOTDIR: not a directory, stat /, stops: 'both' },
    doctor: 'ERROR unreadable-file',
  },
  {
    label: 'project · openspec/AGENTS.md',
    harness: 'claude',
    plant: (p) => {
      write(p.dir, 'openspec/AGENTS.md', corpusFile('openspec/AGENTS.md'))
      const file = join(p.dir, 'openspec/AGENTS.md')
      return { listed: 'openspec/AGENTS.md', locked: file, file }
    },
    outcome: DARWIN ? { kept: EACCES_OPEN } : { failed: EACCES_OPEN, stops: 'none' },
    doctor: DARWIN ? 'WARNING opsx-leftover-kept' : 'ERROR unreadable-file',
  },
  {
    label: 'home · a Codex global prompt, listed by name before',
    harness: 'codex',
    plant: (p) => {
      const listed = join(p.env.CODEX_HOME!, 'prompts/opsx-new.md')
      write('/', listed, releasedCodexPrompt())
      return { listed, locked: listed, file: listed }
    },
    outcome: { kept: EACCES_OPEN },
  },
  {
    label: 'home · a home skill folder under one of upstream’s names',
    harness: 'minimax-code',
    homeBeside: true,
    plant: (p) => {
      const listed = home(p, '.minimax/skills/openspec-apply-change/SKILL.md')
      write('/', listed, releasedOpsx('.claude/skills/openspec-apply-change/SKILL.md'))
      return { listed, locked: dirname(listed), file: listed }
    },
    outcome: { kept: /^EACCES: permission denied, lstat / },
    doctor: 'WARNING opsx-leftover-kept',
  },
  {
    label: 'home · a home skill file, which the earlier scan ended the run on',
    harness: 'minimax-code',
    homeBeside: true,
    plant: (p) => {
      const listed = home(p, '.minimax/skills/openspec-apply-change/SKILL.md')
      write('/', listed, releasedOpsx('.claude/skills/openspec-apply-change/SKILL.md'))
      return { listed, locked: listed, file: listed }
    },
    outcome: { failed: EACCES_OPEN, stops: 'home' },
    doctor: 'ERROR unreadable-file',
  },
  {
    // cospec's own home skill is not a leftover candidate: its folder is the writer's to report, and
    // doctor's comparison with canon tells the folder it cannot search (unreadable-managed-files
    // design D8, R5-P), the leftover scan nothing.
    label: 'home · the folder of cospec’s own home skill',
    harness: 'minimax-code',
    writerFails: true,
    plant: (p) => {
      const listed = home(p, '.minimax/skills/cospec-explore/SKILL.md')
      write('/', listed, '---\nname: cospec-explore\n---\n')
      return { listed, locked: dirname(listed), file: listed }
    },
    outcome: 'none',
    doctor: 'ERROR unreadable-file',
  },
]

const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

interface InitDoc {
  failed: { path: string; error: string }[]
  opsx: {
    found: (string | { path: string })[]
    kept: { path: string; reason: string; error?: string }[]
    deleted: unknown[]
  }
}

interface DoctorDoc {
  findings: { level: string; check: string; message: string }[]
}

/**
 * Whether a line `isHeader` is followed by an indented block (lines that start with two spaces)
 * holding a line that starts with `entry`. Read line by line: no pattern runs over the output.
 */
function listedUnder(stdout: string, isHeader: (line: string) => boolean, entry: string): boolean {
  const lines = stdout.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!isHeader(lines[i]!)) continue
    for (let j = i + 1; j < lines.length && lines[j]!.startsWith('  '); j++) {
      if (lines[j]!.startsWith(entry)) return true
    }
  }
  return false
}

describe.skipIf(!CAN_LOCK)('what the leftover scan cannot read: never worse than before', () => {
  for (const row of rows) {
    test(
      row.label,
      async () => {
        const p = project()
        // Set up first, as a project that already ran cospec: a home-scoped row's own skills are
        // then there, so detection answers from them before it would read an OpenSpec skill.
        expect((await run(p, ['init', '--harness', row.harness, '--no-gate'])).exitCode).toBe(0)
        const { listed, locked, file } = row.plant(p)
        const plantBeside = (): void => {
          write(p.dir, BESIDE, BESIDE_BYTES)
          if (row.homeBeside) write('/', home(p, HOME_BESIDE), HOME_BESIDE_BYTES)
        }
        plantBeside()
        const before = file === undefined ? undefined : sha(file)
        if (locked !== undefined) chmodSync(locked, 0o000)
        const outcome = row.outcome
        try {
          const init = ['init', '--harness', row.harness, '--no-gate']
          for (const flags of [[], ['--remove-opsx'], ['--yes']]) {
            for (const json of [false, true]) {
              plantBeside()
              const result = await run(p, [...init, ...flags, ...(json ? ['--json'] : [])])
              const cell = { flags, json }
              expect({ ...cell, stderr: result.stderr }).toEqual({ ...cell, stderr: '' })
              const removing = flags.length > 0
              const failing =
                row.writerFails === true || (typeof outcome === 'object' && 'failed' in outcome)
              expect({ ...cell, exit: result.exitCode }).toEqual({ ...cell, exit: failing ? 1 : 0 })
              const stops =
                row.writerFails === true
                  ? 'both'
                  : typeof outcome === 'object' && 'failed' in outcome
                    ? outcome.stops
                    : 'none'
              // The removable leftover beside it goes unless a read stops the project's removals.
              expect({ ...cell, beside: existsSync(join(p.dir, BESIDE)) }).toEqual({
                ...cell,
                beside: !(removing && stops !== 'both'),
              })
              if (row.homeBeside) {
                expect({ ...cell, homeBeside: existsSync(home(p, HOME_BESIDE)) }).toEqual({
                  ...cell,
                  homeBeside: !(flags[0] === '--remove-opsx' && stops === 'none'),
                })
              }
              if (json) {
                const doc = JSON.parse(result.stdout) as InitDoc
                const failed = doc.failed.filter((f) => f.path === listed)
                const kept = doc.opsx.kept.filter((k) => k.path === listed)
                const found = doc.opsx.found.some(
                  (f) => (typeof f === 'string' ? f : f.path) === listed,
                )
                if (outcome === 'none') {
                  expect({ ...cell, kept, found }).toEqual({ ...cell, kept: [], found: false })
                } else if ('failed' in outcome) {
                  expect({ ...cell, failed }).toEqual({
                    ...cell,
                    failed: [{ path: listed, error: expect.stringMatching(outcome.failed) }],
                  })
                } else {
                  expect({ ...cell, failed, kept, found }).toEqual({
                    ...cell,
                    failed: [],
                    kept: [
                      expect.objectContaining({
                        path: listed,
                        reason: 'unreadable',
                        error: expect.stringMatching(outcome.kept),
                      }),
                    ],
                    found: true,
                  })
                }
              } else if (typeof outcome === 'object') {
                const listedLine =
                  'failed' in outcome
                    ? listedUnder(result.stdout, (l) => l === 'Failed:', `  ${listed}  `)
                    : listedUnder(
                        result.stdout,
                        (l) => l.endsWith(':') && l.includes('cannot be read'),
                        `  ${listed}  EACCES`,
                      )
                expect({ ...cell, listed: listedLine }).toEqual({
                  ...cell,
                  listed: true,
                })
                // Said whenever the stop kept this run from removing what it would have.
                const skipped =
                  (removing && stops === 'both' && row.writerFails !== true) ||
                  (flags[0] === '--remove-opsx' && stops === 'home' && row.homeBeside === true)
                expect({
                  ...cell,
                  skipped: result.stdout.includes('Leftover cleanup skipped'),
                }).toEqual({ ...cell, skipped })
              }
            }
          }

          {
            const report = await run(p, ['doctor'])
            expect(report.stderr).not.toMatch(/^cospec: E[A-Z]+:/m)
            const doctorJson = await run(p, ['doctor', '--json'])
            expect(doctorJson.exitCode).toBe(report.exitCode)
            const findings = (JSON.parse(doctorJson.stdout) as DoctorDoc).findings
              .filter((f) => f.message.includes(listed))
              .map((f) => `${f.level} ${f.check}`)
            expect(findings).toEqual(row.doctor === undefined ? [] : [row.doctor])
            // Every `unreadable-file` ERROR, the leftover scan's too, comes after every other finding
            // of cospec's own checks (unreadable-managed-files design D3), before OpenSpec's own.
            const own = (JSON.parse(doctorJson.stdout) as DoctorDoc).findings
              .filter((f) => !f.check.startsWith('openspec-'))
              .map((f) => f.check)
            const first = own.indexOf('unreadable-file')
            expect(
              first === -1 ? [] : own.slice(first).filter((c) => c !== 'unreadable-file'),
            ).toEqual([])
            if (row.doctor?.startsWith('ERROR')) expect(report.exitCode).toBe(1)
            else {
              const errors = (JSON.parse(doctorJson.stdout) as DoctorDoc).findings.filter(
                (f) => f.level === 'ERROR',
              )
              expect(errors).toEqual([])
              expect(report.exitCode).toBe(0)
            }
          }
        } finally {
          if (locked !== undefined) chmodSync(locked, locked === listed ? 0o644 : 0o755)
        }
        // What could not be read is never removed or changed.
        if (file !== undefined) expect(sha(file)).toBe(before!)
      },
      240_000,
    )
  }
})

// ---------------------------------------------------------------------------------------------
// Three reads come before the leftover scan: harness detection reads OpenSpec's skills in a home
// skills folder (`hasHomeSkillEvidence`), a legacy-root move reads the legacy copy it compares with
// the copy at its new path, and doctor's harness-markdown walk lists the folders under the scan
// roots (the folder row above). Each ended the run on a bare errno before change
// unreadable-managed-files, so the scan never judged what they met. Each is now reported per file
// by that change's rules (its design, "Reads before the leftover scan"): a file that is there and
// cannot be read is a listed failure that blocks nothing, and the leftover scan then decides it as
// the table above says. No run ends on a bare errno; every cell names its exit code, human and
// `--json`, each on a fresh project.

interface PreScanCell {
  args: string[]
  exit: number
  /** Listed under `Failed:` (`Failures:` for a plan) and in `failed` (`failures`), once. */
  listed: boolean
  /** The run removes the project leftover planted beside (only `--remove-opsx` asks). */
  besideGone?: boolean
  /** doctor: the `<LEVEL> <check>` findings that name the path. */
  doctor?: string[]
}

async function walkPreScan(
  label: string,
  setup: (p: Project) => Promise<{ listed: string; unlock: () => void }>,
  cells: readonly PreScanCell[],
  after: (p: Project) => void,
): Promise<void> {
  for (const cell of cells) {
    for (const json of [false, true]) {
      const p = project()
      const { listed, unlock } = await setup(p)
      write(p.dir, BESIDE, BESIDE_BYTES)
      const id = { label, args: cell.args, json }
      try {
        const result = await run(p, [...cell.args, ...(json ? ['--json'] : [])])
        expect({ ...id, stderr: result.stderr.match(/^cospec: E[A-Z]+:.*$/m)?.[0] }).toEqual({
          ...id,
          stderr: undefined,
        })
        expect({ ...id, exit: result.exitCode }).toEqual({ ...id, exit: cell.exit })
        if (cell.besideGone !== undefined) {
          expect({ ...id, besideGone: !existsSync(join(p.dir, BESIDE)) }).toEqual({
            ...id,
            besideGone: cell.besideGone,
          })
        }
        if (cell.args[0] === 'doctor') {
          if (json) {
            const findings = (JSON.parse(result.stdout) as DoctorDoc).findings
              .filter((f) => f.message.includes(listed))
              .map((f) => `${f.level} ${f.check}`)
            expect({ ...id, findings }).toEqual({ ...id, findings: cell.doctor ?? [] })
          } else {
            expect({ ...id, named: result.stdout.includes(listed) }).toEqual({
              ...id,
              named: (cell.doctor ?? []).length > 0,
            })
          }
        } else if (json) {
          const doc = JSON.parse(result.stdout) as {
            failed?: { path: string; error: string }[]
            failures?: { path: string; error: string }[]
          }
          const entries = (doc.failed ?? doc.failures ?? []).filter((f) => f.path === listed)
          expect({ ...id, entries: entries.length }).toEqual({
            ...id,
            entries: cell.listed ? 1 : 0,
          })
          if (cell.listed) expect(entries[0]!.error).toMatch(/^EACCES: permission denied, open /)
        } else {
          // Whether a `Failed:` (or the plan's `Failures:`) block lists the path, read line by line.
          const lines = result.stdout.split('\n')
          let inBlock = false
          let inList = false
          for (const line of lines) {
            if (line === 'Failed:' || line === 'Failures:') inBlock = true
            else if (!line.startsWith('  ')) inBlock = false
            else if (inBlock && line.startsWith(`  ${listed}  `)) inList = true
          }
          expect({ ...id, listed: inList }).toEqual({
            ...id,
            listed: cell.listed,
          })
          expect({ ...id, skipped: result.stdout.includes('Cleanup skipped') }).toEqual({
            ...id,
            skipped: false,
          })
        }
      } finally {
        unlock()
      }
      after(p)
    }
  }
}

describe.skipIf(!CAN_LOCK)('reads before the leftover scan: reported per file', () => {
  const OPENSPEC_ONLY = [
    'openspec-apply-change',
    'openspec-archive-change',
    'openspec-explore',
    'openspec-propose',
    'openspec-sync-specs',
    'openspec-update-change',
  ]
  // OpenSpec's own skills under minimax-code's home skills folder, as OpenSpec 1.11.0's
  // `init --tools all` leaves them, no cospec skill there, and the first one mode 000.
  const openspecOnlyHome =
    (initFirst: boolean) =>
    async (p: Project): Promise<{ listed: string; unlock: () => void }> => {
      if (initFirst) {
        expect((await run(p, ['init', '--harness', 'claude', '--no-gate'])).exitCode).toBe(0)
      }
      for (const name of OPENSPEC_ONLY) {
        write(
          '/',
          home(p, `.minimax/skills/${name}/SKILL.md`),
          releasedOpsx(`.claude/skills/${name}/SKILL.md`),
        )
      }
      const locked = home(p, '.minimax/skills/openspec-apply-change/SKILL.md')
      chmodSync(locked, 0o000)
      return { listed: locked, unlock: () => chmodSync(locked, 0o644) }
    }
  const untouched = (p: Project): void => {
    const locked = home(p, '.minimax/skills/openspec-apply-change/SKILL.md')
    expect(readFileSync(locked, 'utf8')).toBe(
      releasedOpsx('.claude/skills/openspec-apply-change/SKILL.md'),
    )
    // The readable OpenSpec skills are home leftovers; the unreadable one stops their removal
    // (design U), so none of them goes.
    for (const name of OPENSPEC_ONLY) {
      expect(existsSync(home(p, `.minimax/skills/${name}/SKILL.md`))).toBe(true)
    }
  }

  test('harness detection: OpenSpec-only home skills, one of them mode 000, in a new project', async () => {
    await walkPreScan(
      'detection, new project',
      openspecOnlyHome(false),
      [
        // The row is selected by name, as the binary's existence test selects it; the skill is
        // listed by the leftover scan, which stops the home removals, and blocks nothing else.
        { args: ['init', '--harness', 'minimax-code', '--no-gate'], exit: 1, listed: true },
        {
          args: ['init', '--harness', 'minimax-code', '--no-gate', '--remove-opsx'],
          exit: 1,
          listed: true,
          besideGone: true,
        },
        // Auto-selection reads the skill as OpenSpec's evidence: listed once, and, unlike a cospec
        // skill, blocking no removal, so the project leftover still goes.
        {
          args: ['init', '--no-gate', '--remove-opsx'],
          exit: 1,
          listed: true,
          besideGone: true,
        },
        // A harness the run does not select: cospec's detection asks for cospec's skills only, and
        // an OpenSpec skill it cannot read is no evidence of one, so the run says nothing of it.
        { args: ['init', '--harness', 'claude', '--no-gate'], exit: 0, listed: false },
      ],
      untouched,
    )
  }, 480_000)

  test('harness detection: the same home skills beside a project set up for claude', async () => {
    await walkPreScan(
      'detection, claude project',
      openspecOnlyHome(true),
      [
        { args: ['update'], exit: 0, listed: false },
        { args: ['update', '--check'], exit: 0, listed: false },
        { args: ['update', '--dry-run'], exit: 0, listed: false },
        // doctor's home leftover scan reads every home row's skills folder (design U): the skill it
        // cannot read is one ERROR, the readable ones `opsx-leftover` warnings.
        { args: ['doctor'], exit: 1, listed: true, doctor: ['ERROR unreadable-file'] },
      ],
      untouched,
    )
  }, 480_000)

  test('a legacy-root move: a mode 000 .kimi copy beside its .kimi-code replacement', async () => {
    const copy = '.kimi/skills/openspec-explore/SKILL.md'
    const bytes = releasedOpsx('.claude/skills/openspec-explore/SKILL.md')
    await walkPreScan(
      'legacy-root move',
      async (p) => {
        expect((await run(p, ['init', '--harness', 'kimi', '--no-gate'])).exitCode).toBe(0)
        write(p.dir, copy, bytes)
        write(p.dir, '.kimi-code/skills/openspec-explore/SKILL.md', bytes)
        const locked = join(p.dir, copy)
        chmodSync(locked, 0o000)
        return { listed: copy, unlock: () => chmodSync(locked, 0o644) }
      },
      [
        // The copy stays and is listed against its own path, blocking nothing (design D9): the
        // project leftover beside it still goes with `--remove-opsx`. The leftover scan keeps the
        // copy as `unreadable` (a root the earlier scan never walked).
        { args: ['init', '--harness', 'kimi', '--no-gate'], exit: 1, listed: true },
        {
          args: ['init', '--harness', 'claude', '--no-gate', '--remove-opsx'],
          exit: 1,
          listed: true,
          besideGone: true,
        },
        { args: ['update'], exit: 1, listed: true },
        { args: ['update', '--check'], exit: 1, listed: true },
        { args: ['update', '--dry-run'], exit: 1, listed: true },
        // doctor moves nothing: the leftover scan keeps the copy, a WARNING.
        { args: ['doctor'], exit: 0, listed: false, doctor: ['WARNING opsx-leftover-kept'] },
      ],
      // What could not be read is never moved, removed or changed.
      (p) => expect(readFileSync(join(p.dir, copy), 'utf8')).toBe(bytes),
    )
  }, 480_000)
})
