// A link loop on every path the write-safety work guards (harness-write-safety design, "A link
// loop, path by path"): a plan and a run meet the same refusal, named under its own reason, and
// no mode ends with a bare errno. `main` ended every one of these modes with a bare `ELOOP` (or
// `EEXIST` from `mkdir` on a looping folder) and exit 1, so every mode that lists the loop exits 1
// too; the manifest's own loop rows live in harness-manifest-cells.test.ts.

import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { cleanupAll } from '../fixtures/support.ts'
import { outputOf, type Project, project, run, snapshot } from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

type Mode = 'check' | 'dry-run' | 'update' | 'init'
const MODES: readonly Mode[] = ['check', 'dry-run', 'update', 'init']

/** Replace whatever stands at `abs` with a link to itself. */
function loop(abs: string): void {
  rmSync(abs, { recursive: true, force: true })
  symlinkSync(basename(abs), abs)
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The `Failed:` (or a plan's `Failures:`) line a refused loop at `path` is listed with. */
const loopLine = (path: string): RegExp =>
  new RegExp(
    `^ {2}${escape(path)} {2}refused: ${escape(path)} is, or runs through, a link loop$`,
    'm',
  )

interface Case {
  name: string
  harness: string
  /** Extra arguments for the first `init` only. */
  setup?: string[]
  /** Makes the loop; returns the listed path (absolute for a home-scoped one). */
  mutate: (p: Project) => string
  /** Per mode: the exit code, and whether the loop is listed. */
  modes: Record<Mode, { exit: number; listed: boolean }>
  /** `doctor --json`: its exit code, and the level of the `refused-path` finding for the path. */
  doctor: { exit: number; level?: 'ERROR' }
}

const EVERY_MODE = { exit: 1, listed: true }
const UNLISTED = { exit: 0, listed: false }

const CASES: Case[] = [
  {
    name: 'a home-scoped skill folder',
    harness: 'claude,minimax-code',
    mutate: (p) => {
      loop(join(p.env.HOME!, '.minimax/skills/cospec-explore'))
      return join(p.env.HOME!, '.minimax/skills/cospec-explore/SKILL.md')
    },
    modes: { check: EVERY_MODE, 'dry-run': EVERY_MODE, update: EVERY_MODE, init: EVERY_MODE },
    // `doctor` does not measure a home-scoped row it cannot find from the project.
    doctor: { exit: 0 },
  },
  {
    name: 'the GitHub Copilot cloud workflow folder, files opted in',
    harness: 'claude,github-copilot',
    setup: ['--copilot-cloud'],
    mutate: (p) => {
      loop(join(p.dir, '.github/workflows'))
      return '.github/workflows/copilot-setup-steps.yml'
    },
    modes: { check: EVERY_MODE, 'dry-run': EVERY_MODE, update: EVERY_MODE, init: EVERY_MODE },
    doctor: { exit: 1, level: 'ERROR' },
  },
  {
    name: 'the GitHub Copilot cloud workflow folder, files opted out',
    harness: 'claude,github-copilot',
    setup: ['--copilot-cloud'],
    mutate: (p) => {
      const config = join(p.dir, 'openspec/config.yaml')
      const text = readFileSync(config, 'utf8')
      expect(text).toContain('cloudAgent: true')
      writeFileSync(config, text.replace('cloudAgent: true', 'cloudAgent: false'))
      loop(join(p.dir, '.github/workflows'))
      return '.github/workflows/copilot-setup-steps.yml'
    },
    modes: { check: EVERY_MODE, 'dry-run': EVERY_MODE, update: EVERY_MODE, init: EVERY_MODE },
    doctor: { exit: 1, level: 'ERROR' },
  },
  {
    name: 'the shared skills root marker',
    harness: 'claude,codex',
    mutate: (p) => {
      loop(join(p.dir, '.agents/skills/.cospec-target'))
      return '.agents/skills/.cospec-target'
    },
    modes: { check: EVERY_MODE, 'dry-run': EVERY_MODE, update: EVERY_MODE, init: EVERY_MODE },
    doctor: { exit: 1, level: 'ERROR' },
  },
  {
    // Only `init` and `doctor` read the root config files for a leftover block.
    name: 'a root config file',
    harness: 'claude',
    mutate: (p) => {
      loop(join(p.dir, 'CLAUDE.md'))
      return 'CLAUDE.md'
    },
    modes: { check: UNLISTED, 'dry-run': UNLISTED, update: UNLISTED, init: EVERY_MODE },
    doctor: { exit: 1, level: 'ERROR' },
  },
]

const ARGS: Record<Exclude<Mode, 'init'>, string[]> = {
  check: ['update', '--check'],
  'dry-run': ['update', '--dry-run'],
  update: ['update'],
}

describe('a link loop is the same refusal in a plan and a run, never a bare errno', () => {
  for (const c of CASES) {
    test(
      c.name,
      async () => {
        const p = project()
        const made = await run(p, [
          'init',
          '--harness',
          c.harness,
          '--no-gate',
          '--yes',
          ...(c.setup ?? []),
        ])
        expect(made.exitCode).toBe(0)
        const path = c.mutate(p)

        const doctor = await run(p, ['doctor', '--json'])
        expect(doctor.stderr).not.toMatch(/^cospec: E[A-Z]+:/m)
        expect(doctor.exitCode).toBe(c.doctor.exit)
        const refused = (
          JSON.parse(doctor.stdout) as {
            findings: { level: string; check: string; message: string }[]
          }
        ).findings.filter((f) => f.check === 'refused-path' && f.message.includes(path))
        if (c.doctor.level === undefined) expect(refused).toEqual([])
        else {
          expect(refused.length).toBeGreaterThan(0)
          for (const f of refused) {
            expect(f.level).toBe(c.doctor.level)
            expect(f.message).toBe(
              `refused: ${path} is, or runs through, a link loop; cospec will not write or remove it`,
            )
          }
        }

        for (const mode of MODES) {
          const before = snapshot(p.dir)
          const args =
            mode === 'init' ? ['init', '--harness', c.harness, '--no-gate', '--yes'] : ARGS[mode]
          const result = await run(p, args)
          const out = outputOf(result)
          const expected = c.modes[mode]
          expect({ mode, bare: /^cospec: E[A-Z]+:/m.test(result.stderr) }).toEqual({
            mode,
            bare: false,
          })
          expect({ mode, exit: result.exitCode, listed: loopLine(path).test(out) }).toEqual({
            mode,
            exit: expected.exit,
            listed: expected.listed,
          })
          // A plan writes nothing.
          if (mode === 'check' || mode === 'dry-run') expect(snapshot(p.dir)).toEqual(before)
        }
      },
      240_000,
    )
  }
})
