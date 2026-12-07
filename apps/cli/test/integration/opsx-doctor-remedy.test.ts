// `doctor` and `init --remove-opsx` read one classification (edit-aware-leftover-cleanup,
// invariants S14 and S15): `opsx-leftover` is exactly what `init --remove-opsx` would delete or
// strip, `opsx-leftover-kept` is exactly what it keeps, and each `opsx-leftover` remedy, run as
// printed, clears its finding without touching a kept file. Every planted file is a real
// release's bytes or an edit of them (`released-leftovers.ts`).

import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  corpusFile,
  releasedBlock,
  releasedCodexPrompt,
  releasedOpsx,
} from '../fixtures/released-leftovers.ts'
import { cleanupAll, cospec, homeSandbox, mkTempRepo } from '../fixtures/support.ts'
import { write } from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'

afterAll(cleanupAll)

const RANGE = '0.12.0–1.17.0'
const MINE = '\nMy own step.\n'
const edited = (text: string): string => `${text}${MINE}`
const skill = (id: string): string => releasedOpsx(`.claude/skills/${id}/SKILL.md`)
const block = (inner = ''): string =>
  `# Project rules\n\nKeep tests fast.\n\n${inner === '' ? releasedBlock() : releasedBlock().replace('<!-- OPENSPEC:END -->', `${inner}\n<!-- OPENSPEC:END -->`)}\n`

interface Finding {
  level: string
  check: string
  message: string
  remedy: string
}
interface InitDoc {
  opsx: {
    removable: { path: string }[]
    kept: { path: string; reason: string }[]
  }
}

const KEPT_PROJECT = {
  edited: '.claude/skills/openspec-propose/SKILL.md',
  copy: '.claude/skills/openspec-explore-copy/SKILL.md',
  editedBlock: 'AGENTS.md',
  inlineBlock: 'QWEN.md',
}
const REMOVABLE_PROJECT = [
  '.claude/skills/openspec-explore/SKILL.md',
  '.claude/commands/opsx/apply.md',
  'CLAUDE.md',
]

/** A project and a home planted with one of each removable and kept class. */
function plant(): ReturnType<typeof homeSandbox> & { dir: string; home: string } {
  const sandbox = homeSandbox()
  const dir = mkTempRepo({ git: true })
  write(dir, 'openspec/config.yaml', 'schema: feat\n')
  write(dir, '.claude/skills/openspec-explore/SKILL.md', skill('openspec-explore'))
  write(dir, '.claude/commands/opsx/apply.md', releasedOpsx('.claude/commands/opsx/apply.md'))
  write(dir, KEPT_PROJECT.edited, edited(skill('openspec-propose')))
  write(dir, KEPT_PROJECT.copy, skill('openspec-explore'))
  write(dir, 'CLAUDE.md', block())
  write(dir, KEPT_PROJECT.editedBlock, block('my own rule inside the block'))
  write(
    dir,
    KEPT_PROJECT.inlineBlock,
    'text <!-- OPENSPEC:START --> x <!-- OPENSPEC:END --> text\n',
  )
  const skills = join(sandbox.home, '.minimax/skills')
  write(skills, 'openspec-explore/SKILL.md', skill('openspec-explore'))
  write(skills, 'openspec-propose/SKILL.md', edited(skill('openspec-propose')))
  return { ...sandbox, dir }
}

const PATH_OF = /(?:: | in )(\S+?)(?: —|;|$)/
const pathOf = (f: Finding): string => PATH_OF.exec(f.message)![1]!

async function doctor(p: ReturnType<typeof plant>): Promise<Finding[]> {
  const out = await cospec(['doctor', '--json'], { cwd: p.dir, env: p.env, unset: p.unset })
  return (JSON.parse(out.stdout) as { findings: Finding[] }).findings
}

const digest = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex')

describe('doctor and init read one classification (S14)', () => {
  test('opsx-leftover is init`s removable and opsx-leftover-kept is its kept, project and home', async () => {
    const p = plant()
    const findings = await doctor(p)
    const init = await cospec(['init', '--harness', 'minimax-code', '--no-gate', '--json'], {
      cwd: p.dir,
      env: p.env,
      unset: p.unset,
    })
    expect(init.exitCode).toBe(0)
    const { opsx } = JSON.parse(init.stdout) as InitDoc

    const of = (check: string): string[] =>
      findings
        .filter((f) => f.check === check)
        .map(pathOf)
        .toSorted()
    expect(of('opsx-leftover')).toEqual(opsx.removable.map((r) => r.path).toSorted())
    expect(of('opsx-leftover-kept')).toEqual(opsx.kept.map((k) => k.path).toSorted())
    // And both are the planted classes, so an empty pair cannot pass.
    const home = (rel: string): string => join(p.home, rel)
    expect(of('opsx-leftover')).toEqual(
      [...REMOVABLE_PROJECT, home('.minimax/skills/openspec-explore/SKILL.md')].toSorted(),
    )
    expect(of('opsx-leftover-kept')).toEqual(
      [
        ...Object.values(KEPT_PROJECT),
        home('.minimax/skills/openspec-propose/SKILL.md'),
      ].toSorted(),
    )
    expect(findings.every((f) => f.check !== 'opsx-leftover-kept' || f.level === 'WARNING')).toBe(
      true,
    )
    // The order is fixed (design, doctor contract): home files, then project files sorted by
    // path, then root config blocks. The scan before edit-aware cleanup listed project files in
    // the order the file system walked them.
    expect(findings.filter((f) => f.check === 'opsx-leftover').map(pathOf)).toEqual([
      home('.minimax/skills/openspec-explore/SKILL.md'),
      '.claude/commands/opsx/apply.md',
      '.claude/skills/openspec-explore/SKILL.md',
      'CLAUDE.md',
    ])
  }, 120_000)

  test('each kept class has its own message and remedy; a home file adds the other-projects note', async () => {
    const p = plant()
    const kept = (await doctor(p)).filter((f) => f.check === 'opsx-leftover-kept')
    const by = (path: string): Finding => kept.find((f) => pathOf(f) === path)!
    const homePropose = join(p.home, '.minimax/skills/openspec-propose/SKILL.md')
    expect(by(KEPT_PROJECT.edited)).toMatchObject({
      level: 'WARNING',
      message: `edited openspec (opsx) file: ${KEPT_PROJECT.edited} — it differs from every file OpenSpec ${RANGE} generated`,
      remedy:
        'move anything worth keeping into the matching cospec skill or command, then delete it by hand (cospec init --remove-opsx keeps it)',
    })
    expect(by(homePropose).message).toBe(
      `edited openspec (opsx) file: ${homePropose} — it differs from every file OpenSpec ${RANGE} generated; other projects may still use it`,
    )
    expect(by(KEPT_PROJECT.copy)).toMatchObject({
      message: `openspec (opsx) file at a path no OpenSpec release wrote: ${KEPT_PROJECT.copy}`,
      remedy:
        'delete it by hand if it is a copy you no longer need (cospec init --remove-opsx keeps it)',
    })
    expect(by(KEPT_PROJECT.editedBlock)).toMatchObject({
      message: `edited openspec marker block in AGENTS.md — it differs from every block OpenSpec ${RANGE} wrote`,
      remedy:
        'move anything worth keeping out of the block, then delete the lines from <!-- OPENSPEC:START --> to <!-- OPENSPEC:END --> by hand',
    })
    expect(by(KEPT_PROJECT.inlineBlock)).toMatchObject({
      message: 'leftover openspec marker block in QWEN.md',
      remedy:
        'remove the OpenSpec markers by hand; they share a line with other text, so no command edits them',
    })
  }, 120_000)

  test('a removable finding keeps its message, and a home file names its harness in the remedy', async () => {
    const p = plant()
    const removable = (await doctor(p)).filter((f) => f.check === 'opsx-leftover')
    const by = (path: string): Finding => removable.find((f) => pathOf(f) === path)!
    expect(by('.claude/commands/opsx/apply.md')).toMatchObject({
      level: 'WARNING',
      message:
        'leftover openspec (opsx) file: .claude/commands/opsx/apply.md — two propose commands confuse agents',
      remedy: 'run `cospec init --remove-opsx` to delete provably openspec-generated files',
    })
    expect(by('CLAUDE.md')).toMatchObject({
      message: 'leftover openspec marker block in CLAUDE.md',
      remedy: 'run `cospec init --remove-opsx` to strip the block (the file is kept)',
    })
    expect(by(join(p.home, '.minimax/skills/openspec-explore/SKILL.md')).remedy).toBe(
      'run `cospec init --harness minimax-code --remove-opsx` to delete it',
    )
  }, 120_000)

  test('doctor does not report a Codex global prompt, edited or not', async () => {
    const p = plant()
    write(join(p.home, '.codex/prompts'), 'opsx-new.md', releasedCodexPrompt())
    write(join(p.home, '.codex/prompts'), 'opsx-apply.md', edited(releasedCodexPrompt()))
    const named = (await doctor(p)).map((f) => f.message).join('\n')
    expect(named).not.toContain('.codex/prompts')
  }, 120_000)

  test('a pre-opsx command copy at its released path is removable, an edit of it is kept', async () => {
    const p = plant()
    write(
      p.dir,
      '.cursor/commands/openspec-apply.md',
      corpusFile('.cursor/commands/openspec-apply.md'),
    )
    write(
      p.dir,
      '.cursor/commands/openspec-proposal.md',
      edited(corpusFile('.cursor/commands/openspec-proposal.md')),
    )
    const findings = await doctor(p)
    const at = (check: string): string[] => findings.filter((f) => f.check === check).map(pathOf)
    expect(at('opsx-leftover')).toContain('.cursor/commands/openspec-apply.md')
    expect(at('opsx-leftover-kept')).toContain('.cursor/commands/openspec-proposal.md')
  }, 120_000)
})

describe('an opsx-leftover remedy, run as printed, clears its finding (S15)', () => {
  test('every printed remedy runs, no opsx-leftover finding remains, and no kept file is touched', async () => {
    const p = plant()
    const keptFiles = [
      ...Object.values(KEPT_PROJECT).map((rel) => join(p.dir, rel)),
      join(p.home, '.minimax/skills/openspec-propose/SKILL.md'),
    ]
    const before = keptFiles.map(digest)
    const keptBefore = (await doctor(p)).filter((f) => f.check === 'opsx-leftover-kept')

    const remedies = new Set(
      (await doctor(p))
        .filter((f) => f.check === 'opsx-leftover')
        .map((f) => /`cospec ([^`]+)`/.exec(f.remedy)![1]!),
    )
    expect([...remedies].toSorted()).toEqual([
      'init --harness minimax-code --remove-opsx',
      'init --remove-opsx',
    ])
    for (const remedy of remedies) {
      const out = await cospec(remedy.split(' '), { cwd: p.dir, env: p.env, unset: p.unset })
      expect([remedy, out.exitCode]).toEqual([remedy, 0])
    }

    const after = await doctor(p)
    expect(after.filter((f) => f.check === 'opsx-leftover')).toEqual([])
    expect(after.filter((f) => f.check === 'opsx-leftover-kept')).toEqual(keptBefore)
    expect(keptFiles.map(digest)).toEqual(before)
    expect(existsSync(join(p.home, '.minimax/skills/openspec-explore'))).toBe(false)
    expect(existsSync(join(p.dir, '.claude/skills/openspec-explore/SKILL.md'))).toBe(false)
  }, 180_000)
})

test('doctor writes nothing', async () => {
  const p = plant()
  const files = [
    '.claude/skills/openspec-explore/SKILL.md',
    KEPT_PROJECT.edited,
    'CLAUDE.md',
    KEPT_PROJECT.editedBlock,
  ].map((rel) => join(p.dir, rel))
  const before = files.map(digest)
  await doctor(p)
  expect(files.map(digest)).toEqual(before)
}, 120_000)
