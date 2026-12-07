// Without consent nothing that is not cospec's changes (edit-aware-leftover-cleanup, invariant
// S11; verification 5.1 and 5.3): `cospec init` with no flag, `cospec update` and `cospec doctor`
// leave every OpenSpec file of a real 0.23.0 project, its pinned-binary skills, its home prompts
// and its edits byte-identical. The one thing that moves is a legacy tool root, which `init`
// reports in `migration`. A leftover is never deleted by a flag that does not say so, and `init`
// never asks.

import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import {
  corpusFile,
  corpusFiles,
  corpusHomeFile,
  releasedCodexPrompt,
  releasedOpsx,
  releasedOpsxFiles,
} from '../fixtures/released-leftovers.ts'
import {
  cleanupAll,
  entryArgv,
  homeCospec,
  homeSandbox,
  mkTempRepo,
  ptyAvailable,
  ptyRun,
} from '../fixtures/support.ts'
import { snapshot, write } from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

interface Doc {
  migration: { path: string; outcome: string; to: string }[]
  opsx: { removed: boolean; deleted: unknown[] }
  failed: unknown[]
}

/** Every OpenSpec file the project holds: the 0.23.0 tree, the pinned binary's output, a legacy copy. */
function planted(): [string, string][] {
  const out: [string, string][] = corpusFiles().map((rel) => [rel, corpusFile(rel)])
  for (const rel of releasedOpsxFiles()) out.push([rel, releasedOpsx(rel)])
  // A legacy tool root the move leaves where it is in a project that selects no other tool.
  out.push([
    '.kimi/skills/openspec-explore/SKILL.md',
    releasedOpsx('.claude/skills/openspec-explore/SKILL.md'),
  ])
  out.push([
    '.claude/skills/openspec-propose/SKILL.md',
    `${releasedOpsx('.claude/skills/openspec-propose/SKILL.md')}\nMy own step.\n`,
  ])
  return out
}

function corpusProject(): { dir: string; sandbox: ReturnType<typeof homeSandbox> } {
  const dir = mkTempRepo({ git: true })
  const sandbox = homeSandbox()
  write(dir, 'openspec/config.yaml', 'schema: feat\n')
  for (const [rel, text] of planted()) write(dir, rel, text)
  write(sandbox.home, '.codex/prompts/opsx-new.md', releasedCodexPrompt())
  write(
    sandbox.home,
    '.codex/prompts/openspec-apply.md',
    corpusHomeFile('.codex/prompts/openspec-apply.md'),
  )
  return { dir, sandbox }
}

/** The files that are OpenSpec's (or the user's), by path: everything planted, nothing cospec wrote. */
const theirs = (dir: string): string[] =>
  planted()
    .map(([rel]) => rel)
    .filter((rel) => existsSync(join(dir, rel)))

function homeFiles(home: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (abs: string): void => {
    if (!existsSync(abs)) return
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const child = join(abs, entry.name)
      if (entry.isDirectory()) walk(child)
      else if (entry.isFile()) {
        out[relative(home, child)] = readFileSync(child, 'utf8')
      }
    }
  }
  walk(join(home, '.codex/prompts'))
  return out
}

describe('without a flag, nothing OpenSpec wrote changes (S11)', () => {
  test('init, update and doctor leave every non-cospec file as it was; only a legacy root moves, and init says so', async () => {
    const { dir, sandbox } = corpusProject()
    const before = snapshot(dir)
    const homeBefore = homeFiles(sandbox.home)
    const args = (...a: string[]): string[] => a
    const opts = { cwd: dir }

    const init = await homeCospec(
      sandbox,
      args('init', '--harness', 'claude', '--no-gate', '--json'),
      opts,
    )
    expect(init.exitCode).toBe(0)
    const doc = JSON.parse(init.stdout) as Doc
    expect(doc.failed).toEqual([])
    expect(doc.opsx.removed).toBe(false)
    expect(doc.opsx.deleted).toEqual([])
    const moved = new Set(
      doc.migration.filter((m) => m.outcome !== 'preserved-modified').map((m) => m.path),
    )
    expect(moved).toEqual(new Set(['.kimi/skills/openspec-explore/SKILL.md']))

    const update = await homeCospec(sandbox, args('update'), opts)
    expect(update.exitCode).toBe(0)
    const doctor = await homeCospec(sandbox, args('doctor'), opts)
    expect([0, 1]).toContain(doctor.exitCode)

    const after = snapshot(dir)
    for (const rel of theirs(dir)) {
      if (moved.has(rel)) continue
      expect([rel, after[rel]]).toEqual([rel, before[rel]])
    }
    // Nothing OpenSpec wrote is gone but what the move reported.
    const gone = Object.keys(before).filter((rel) => after[rel] === undefined)
    expect(gone.toSorted()).toEqual([...moved].toSorted())
    expect(homeFiles(sandbox.home)).toEqual(homeBefore)
  }, 180_000)

  test('--remove-opsx --yes --force over an edited leftover leaves it byte-identical', async () => {
    const { dir, sandbox } = corpusProject()
    const mine = '.claude/skills/openspec-propose/SKILL.md'
    const before = readFileSync(join(dir, mine), 'utf8')

    const run = await homeCospec(
      sandbox,
      ['init', '--harness', 'claude', '--no-gate', '--remove-opsx', '--yes', '--force', '--json'],
      { cwd: dir },
    )

    expect(run.exitCode).toBe(0)
    expect(readFileSync(join(dir, mine), 'utf8')).toBe(before)
    const doc = JSON.parse(run.stdout) as {
      opsx: { kept: { path: string; reason: string }[]; deleted: { path: string }[] }
    }
    expect(doc.opsx.kept).toContainEqual(expect.objectContaining({ path: mine, reason: 'edited' }))
    expect(doc.opsx.deleted.map((d) => d.path)).not.toContain(mine)
    // The unedited ones did go: the flags are consent, for files that are not edits.
    expect(existsSync(join(dir, '.claude/skills/openspec-explore/SKILL.md'))).toBe(false)
  }, 180_000)

  test.skipIf(!ptyAvailable())(
    'init on a terminal asks nothing and deletes nothing',
    async () => {
      const { dir, sandbox } = corpusProject()
      const before = snapshot(dir)

      const result = await ptyRun(
        sandbox,
        entryArgv(['init', '--harness', 'claude', '--no-gate']),
        { cwd: dir },
      )

      expect(result.exitCode).toBe(0)
      expect(result.output).not.toMatch(/\(y\/N\)|\[y\/N\]|\?\s*$/m)
      expect(result.output).toContain(
        'Re-run with --remove-opsx to delete them (only files exactly as an OpenSpec release wrote them).',
      )
      const after = snapshot(dir)
      for (const rel of theirs(dir)) {
        if (rel.startsWith('.kimi/')) continue
        expect([rel, after[rel]]).toEqual([rel, before[rel]])
      }
    },
    120_000,
  )
})
