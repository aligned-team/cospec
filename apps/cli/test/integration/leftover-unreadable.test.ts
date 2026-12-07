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
// project, so the rows that meet one differ by platform exactly as it did. Rows: what cannot be
// read and where; columns: `init` with no consent, `--remove-opsx` and `--yes`, each human and
// `--json`, then `doctor` human and `--json`. The classifier's unit rows
// (`leftover-classify.test.ts`) add the loop and the not-a-folder shapes.

import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, realpathSync, symlinkSync } from 'node:fs'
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
  /**
   * `doctor` ends on this bare errno before its leftover check runs, exactly as before this change:
   * another of its walks (the harness-markdown walk, PR 8's) cannot list the folder. Linux only.
   */
  doctorCrash?: 'scandir'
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
    outcome: DARWIN ? 'none' : { failed: /^EACCES: permission denied, scandir /, stops: 'none' },
    // PR 8 (unreadable-managed-files) makes doctor's harness-markdown walk report this folder:
    // update this row when it lands.
    doctorCrash: DARWIN ? undefined : 'scandir',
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
    // cospec's own home skill is not a leftover candidate: its folder is the writer's to report.
    label: 'home · the folder of cospec’s own home skill',
    harness: 'minimax-code',
    writerFails: true,
    plant: (p) => {
      const listed = home(p, '.minimax/skills/cospec-explore/SKILL.md')
      write('/', listed, '---\nname: cospec-explore\n---\n')
      return { listed, locked: dirname(listed), file: listed }
    },
    outcome: 'none',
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

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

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
                const line =
                  'failed' in outcome
                    ? new RegExp(`^Failed:\\n(?: {2}.*\\n)*? {2}${escape(listed)} {2}`, 'm')
                    : new RegExp(
                        `cannot be read.*:\\n(?: {2}.*\\n)*? {2}${escape(listed)} {2}EACCES`,
                      )
                expect({ ...cell, listed: line.test(result.stdout) }).toEqual({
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

          if (row.doctorCrash !== undefined) {
            // As before this change, whatever the leftover check would report.
            for (const args of [['doctor'], ['doctor', '--json']]) {
              const result = await run(p, args)
              expect({ args, exit: result.exitCode, stderr: result.stderr }).toEqual({
                args,
                exit: 1,
                stderr: `cospec: EACCES: permission denied, ${row.doctorCrash} '${locked}'\n`,
              })
            }
          } else {
            const report = await run(p, ['doctor'])
            expect(report.stderr).not.toMatch(/^cospec: E[A-Z]+:/m)
            const doctorJson = await run(p, ['doctor', '--json'])
            expect(doctorJson.exitCode).toBe(report.exitCode)
            const findings = (JSON.parse(doctorJson.stdout) as DoctorDoc).findings
              .filter((f) => f.message.includes(listed))
              .map((f) => `${f.level} ${f.check}`)
            expect(findings).toEqual(row.doctor === undefined ? [] : [row.doctor])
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
// Two reads that come before the leftover scan still end the run on a bare errno, exactly as
// before this change (design U, after its table): harness detection reads OpenSpec's home skills
// (`hasHomeSkillEvidence`), and a legacy-root move reads the legacy copy it compares. The leftover
// scan never gets to judge these paths. PR 8 (unreadable-managed-files) owns changing both reads:
// when it lands, these rows change with it. The expected output is what cospec printed before
// this change for the same tree (exit 1, nothing on stdout, one `cospec: <errno>` line).

/** A run that ends on one bare errno line, as before this change: exit 1, nothing on stdout. */
async function crashed(p: Project, args: string[], error: string): Promise<void> {
  const result = await run(p, args)
  expect({ args, exit: result.exitCode, stdout: result.stdout, stderr: result.stderr }).toEqual({
    args,
    exit: 1,
    stdout: '',
    stderr: `cospec: ${error}\n`,
  })
}

describe.skipIf(!CAN_LOCK)('reads before the leftover scan: as before this change', () => {
  test('harness detection: OpenSpec-only home skills, one of them mode 000', async () => {
    const p = project()
    // OpenSpec's own skills under minimax-code's home skills dir, as OpenSpec 1.11.0's
    // `init --tools all` leaves them, and no cospec skill there.
    for (const name of [
      'openspec-apply-change',
      'openspec-archive-change',
      'openspec-explore',
      'openspec-propose',
      'openspec-sync-specs',
      'openspec-update-change',
    ]) {
      write(
        '/',
        home(p, `.minimax/skills/${name}/SKILL.md`),
        releasedOpsx(`.claude/skills/${name}/SKILL.md`),
      )
    }
    const locked = home(p, '.minimax/skills/openspec-apply-change/SKILL.md')
    const before = sha(locked)
    chmodSync(locked, 0o000)
    try {
      for (const args of [
        ['init', '--harness', 'minimax-code', '--no-gate'],
        ['init', '--harness', 'claude', '--no-gate'],
        ['init', '--harness', 'minimax-code', '--no-gate', '--remove-opsx', '--json'],
        ['update'],
        ['doctor'],
        ['doctor', '--json'],
      ]) {
        await crashed(p, args, `EACCES: permission denied, open '${locked}'`)
      }
    } finally {
      chmodSync(locked, 0o644)
    }
    expect(sha(locked)).toBe(before)
  }, 240_000)

  test('a legacy-root move: a mode 000 .kimi copy beside its .kimi-code replacement', async () => {
    const p = project()
    expect((await run(p, ['init', '--harness', 'kimi', '--no-gate'])).exitCode).toBe(0)
    const copy = '.kimi/skills/openspec-explore/SKILL.md'
    const bytes = releasedOpsx('.claude/skills/openspec-explore/SKILL.md')
    write(p.dir, copy, bytes)
    write(p.dir, '.kimi-code/skills/openspec-explore/SKILL.md', bytes)
    // cospec names the path under the project's real path (`/private/var/…` on macOS).
    const locked = join(realpathSync(p.dir), copy)
    chmodSync(locked, 0o000)
    // Bun cannot take the real path of a mode 000 file on macOS, so the move's same-file check
    // fails there; elsewhere the read that compares the two copies does.
    const error = DARWIN
      ? `EACCES: permission denied, realpath '${locked}'`
      : `EACCES: permission denied, open '${locked}'`
    try {
      for (const args of [
        ['init', '--harness', 'kimi', '--no-gate'],
        ['init', '--harness', 'claude', '--no-gate', '--remove-opsx', '--json'],
        ['update'],
        ['update', '--check'],
      ]) {
        await crashed(p, args, error)
      }
    } finally {
      chmodSync(locked, 0o644)
    }
    expect(readFileSync(locked, 'utf8')).toBe(bytes)
  }, 240_000)
})
