// `cospec init --remove-opsx` removes only OpenSpec files exactly as a release wrote them, keeps
// and lists every other leftover with the reason, and says so in the receipt and in `--json`
// (edit-aware-leftover-cleanup, verification 1.2, 1.6, 2.3 and 8.1; invariant S1). Every planted
// file is a real release's bytes (`released-leftovers.ts`) or an edit of them, never a lookalike.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, linkSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import {
  corpusFile,
  releasedBlock,
  releasedCodexPrompt,
  releasedOpsx,
} from '../fixtures/released-leftovers.ts'
import { cleanupAll, cospec, homeSandbox, mkTempRepo } from '../fixtures/support.ts'
import {
  AGENTS_MD,
  CAN_LOCK,
  type FailedDoc,
  type Project,
  project,
  read,
  run,
  runJson,
  snapshot,
  write,
} from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'

afterAll(cleanupAll)

interface Entry {
  path: string
  scope: 'project' | 'home'
  kind: 'file' | 'block'
}
interface OpsxDoc extends FailedDoc {
  version: number
  opsx: {
    found: (string | { path: string; scope: string; removed: boolean })[]
    removed: boolean
    removable: Entry[]
    kept: (Entry & { reason: string })[]
    deleted: Entry[]
  }
}

const RANGE = '0.12.0–1.17.0'
const MINE = '\nMy own step.\n'
const edited = (text: string): string => `${text}${MINE}`

/** A block of 0.23.0 inside the user's own text. */
const withBlock = (extra = ''): string =>
  `# Project rules\n\nKeep tests fast.\n\n${extra === '' ? releasedBlock() : releasedBlock().replace('<!-- OPENSPEC:END -->', `${extra}\n<!-- OPENSPEC:END -->`)}\n`

const paths = (entries: readonly { path: string }[]): string[] =>
  entries.map((e) => e.path).toSorted()

/** One planted leftover and whether it is an edit of release output. */
interface Plant {
  rel: string
  text: string
  edited: boolean
}

const OPENCODE = releasedOpsx('.opencode/commands/opsx-propose.md')

/**
 * One of each class A-H, unedited and edited where the class allows both at distinct paths:
 * skills and commands (Claude), OpenCode's commands, pre-opsx commands, the released-path-only
 * folders no tool reads now (`.windsurf`), a provenance-blind project Codex prompt, and the
 * OpenSpec block of root config files.
 */
function classPlants(): Plant[] {
  const skill = (id: string): string => releasedOpsx(`.claude/skills/${id}/SKILL.md`)
  const command = (id: string): string => releasedOpsx(`.claude/commands/opsx/${id}.md`)
  return [
    {
      rel: '.claude/skills/openspec-explore/SKILL.md',
      text: skill('openspec-explore'),
      edited: false,
    },
    {
      rel: '.claude/skills/openspec-propose/SKILL.md',
      text: edited(skill('openspec-propose')),
      edited: true,
    },
    { rel: '.claude/commands/opsx/explore.md', text: command('explore'), edited: false },
    { rel: '.claude/commands/opsx/apply.md', text: edited(command('apply')), edited: true },
    { rel: '.opencode/commands/opsx-propose.md', text: OPENCODE, edited: false },
    {
      rel: '.claude/commands/openspec/apply.md',
      text: corpusFile('.claude/commands/openspec/apply.md'),
      edited: false,
    },
    {
      rel: '.cursor/commands/openspec-apply.md',
      text: edited(corpusFile('.cursor/commands/openspec-apply.md')),
      edited: true,
    },
    {
      rel: '.windsurf/skills/openspec-explore/SKILL.md',
      text: skill('openspec-explore'),
      edited: false,
    },
    { rel: '.windsurf/commands/opsx/explore.md', text: command('explore'), edited: false },
    {
      rel: '.windsurf/skills/openspec-propose/SKILL.md',
      text: edited(skill('openspec-propose')),
      edited: true,
    },
    { rel: '.codex/prompts/opsx-new.md', text: releasedCodexPrompt(), edited: false },
  ]
}

function plantClasses(p: Project): Plant[] {
  write(p.dir, 'openspec/config.yaml', 'schema: feat\n')
  const plants = classPlants()
  for (const plant of plants) write(p.dir, plant.rel, plant.text)
  write(p.dir, 'CLAUDE.md', withBlock())
  write(p.dir, 'AGENTS.md', withBlock('my own rule inside the block'))
  return plants
}

const INIT = ['init', '--harness', 'claude', '--no-gate']

describe('every class: unedited release output goes, an edit stays', () => {
  test('--remove-opsx --json: unedited files are deleted and reported, edits are byte-identical and kept', async () => {
    const p = project()
    const plants = plantClasses(p)
    // A copy of release bytes at a name no release wrote is kept, not removed.
    const copy = '.claude/skills/openspec-explore-copy/SKILL.md'
    write(p.dir, copy, releasedOpsx('.claude/skills/openspec-explore/SKILL.md'))
    const before = snapshot(p.dir)

    const result = await runJson<OpsxDoc>(p, [...INIT, '--remove-opsx'])

    expect(result.exitCode).toBe(0)
    expect(result.doc.failed).toEqual([])
    expect(result.doc.version).toBe(1)
    const after = snapshot(p.dir)
    const unedited = plants.filter((x) => !x.edited).map((x) => x.rel)
    for (const rel of unedited) expect([rel, existsSync(join(p.dir, rel))]).toEqual([rel, false])
    for (const rel of plants.filter((x) => x.edited).map((x) => x.rel)) {
      expect([rel, after[rel]]).toEqual([rel, before[rel]])
    }
    expect(after[copy]).toBe(before[copy])
    // The block of CLAUDE.md is stripped and the user's text stays; AGENTS.md's edited block does not.
    const claude = read(p.dir, 'CLAUDE.md')
    expect(claude).not.toContain('OPENSPEC:START')
    expect(claude).toContain('Keep tests fast.')
    expect(after['AGENTS.md']).toBe(before['AGENTS.md'])

    const { opsx } = result.doc
    expect(paths(opsx.deleted)).toEqual([...unedited, 'CLAUDE.md'].toSorted())
    expect(opsx.deleted.find((d) => d.path === 'CLAUDE.md')?.kind).toBe('block')
    const kept = Object.fromEntries(opsx.kept.map((k) => [k.path, k.reason]))
    expect(kept).toEqual({
      ...Object.fromEntries(plants.filter((x) => x.edited).map((x) => [x.rel, 'edited'])),
      'AGENTS.md': 'edited',
      [copy]: 'unrecognized-path',
    })
    // Everything removable was removed; the partition has no overlap.
    expect(paths(opsx.removable)).toEqual(paths(opsx.deleted))
    expect(opsx.removed).toBe(true)
    expect(opsx.kept.every((k) => k.scope === 'project')).toBe(true)
  }, 120_000)

  test('without the flag nothing changes, and the same files are classified', async () => {
    const p = project()
    const plants = plantClasses(p)
    const before = snapshot(p.dir)
    const result = await runJson<OpsxDoc>(p, INIT)

    expect(result.exitCode).toBe(0)
    const after = snapshot(p.dir)
    for (const [rel, sha] of Object.entries(before)) expect([rel, after[rel]]).toEqual([rel, sha])
    const { opsx } = result.doc
    expect(opsx.removed).toBe(false)
    expect(opsx.deleted).toEqual([])
    const removable = paths(opsx.removable)
    expect(removable).toEqual(
      [...plants.filter((x) => !x.edited).map((x) => x.rel), 'CLAUDE.md'].toSorted(),
    )
    expect(opsx.kept.map((k) => k.reason).toSorted()).toEqual(
      [...plants.filter((x) => x.edited).map(() => 'edited'), 'edited'].toSorted(),
    )
  }, 120_000)

  test('the receipt lists what it removed and keeps, with the recognised range and no back-up warning', async () => {
    const p = project()
    plantClasses(p)
    write(
      p.dir,
      '.claude/skills/openspec-explore-copy/SKILL.md',
      releasedOpsx('.claude/skills/openspec-explore/SKILL.md'),
    )

    const preview = await run(p, INIT)
    expect(preview.exitCode).toBe(0)
    const found =
      /Found (\d+) leftover openspec \(opsx\) file\(s\) — two propose commands confuse agents:/.exec(
        preview.stdout,
      )
    expect(found).not.toBeNull()
    expect(preview.stdout).toContain(
      'Re-run with --remove-opsx to delete them (only files exactly as an OpenSpec release wrote them).',
    )
    expect(preview.stdout).not.toContain('Back up any custom content')
    expect(preview.stdout).toContain(
      `Found 4 openspec (opsx) file(s) that differ from every file OpenSpec ${RANGE} generated (likely edited); --remove-opsx keeps them:`,
    )
    expect(preview.stdout).toContain(
      'Found 1 openspec (opsx) file(s) that match OpenSpec output at a path no OpenSpec release wrote (likely a copy); --remove-opsx keeps them:',
    )
    expect(preview.stdout).toContain(
      `  (its block differs from every block OpenSpec ${RANGE} wrote, likely edited: --remove-opsx keeps it)`,
    )

    const consented = await run(p, [...INIT, '--remove-opsx'])
    expect(consented.exitCode).toBe(0)
    const out = consented.stdout
    // M is the number of files the run deleted: the ones the preview said were removable (the
    // block is stripped, and has its own line).
    const gone = classPlants().filter((x) => !x.edited && !existsSync(join(p.dir, x.rel)))
    expect(gone).toHaveLength(Number(found![1]))
    expect(out).toContain(`Removed ${found![1]} leftover openspec (opsx) file(s).`)
    expect(out).toContain(
      `Kept 4 openspec (opsx) file(s) that differ from every file OpenSpec ${RANGE} generated (likely edited):`,
    )
    expect(out).toContain(
      'Move anything worth keeping into the matching cospec skill or command, then delete them by hand.',
    )
    expect(out).toContain(
      'Kept 1 openspec (opsx) file(s) that match OpenSpec output at a path no OpenSpec release wrote (likely a copy):',
    )
    expect(out).toContain('Delete them by hand if you no longer need the copies.')
    expect(out).toContain('Removed OpenSpec markers from CLAUDE.md')
    expect(out).toContain(
      `Left AGENTS.md unchanged: its OpenSpec block differs from every block OpenSpec ${RANGE} wrote (likely edited). Remove the block by hand.`,
    )
    expect(out).not.toContain('Back up any custom content')
  }, 120_000)
})

describe('the shared-root marker goes with its skills', () => {
  const MARKER = '.agents/skills/.openspec-target'
  const skill = (id: string): string => releasedOpsx(`.agents/skills/${id}/SKILL.md`)

  test('every skill unedited: the skills and the marker are deleted', async () => {
    const p = project()
    write(p.dir, 'openspec/config.yaml', 'schema: feat\n')
    write(p.dir, MARKER, 'codex\n')
    write(p.dir, '.agents/skills/openspec-explore/SKILL.md', skill('openspec-explore'))
    write(p.dir, '.agents/skills/openspec-propose/SKILL.md', skill('openspec-propose'))

    const result = await runJson<OpsxDoc>(p, [...INIT, '--remove-opsx'])

    expect(result.exitCode).toBe(0)
    expect(paths(result.doc.opsx.deleted)).toEqual([
      MARKER,
      '.agents/skills/openspec-explore/SKILL.md',
      '.agents/skills/openspec-propose/SKILL.md',
    ])
    expect(existsSync(join(p.dir, MARKER))).toBe(false)
    expect(existsSync(join(p.dir, '.agents/skills/openspec-explore'))).toBe(false)
  }, 120_000)

  test('one skill edited: it stays, and the marker stays with it and is listed with it', async () => {
    const p = project()
    write(p.dir, 'openspec/config.yaml', 'schema: feat\n')
    write(p.dir, MARKER, 'codex\n')
    write(p.dir, '.agents/skills/openspec-explore/SKILL.md', skill('openspec-explore'))
    write(p.dir, '.agents/skills/openspec-propose/SKILL.md', edited(skill('openspec-propose')))
    const before = snapshot(p.dir)

    const result = await runJson<OpsxDoc>(p, [...INIT, '--remove-opsx'])

    expect(result.exitCode).toBe(0)
    expect(paths(result.doc.opsx.deleted)).toEqual(['.agents/skills/openspec-explore/SKILL.md'])
    const after = snapshot(p.dir)
    expect(after[MARKER]).toBe(before[MARKER])
    expect(after['.agents/skills/openspec-propose/SKILL.md']).toBe(
      before['.agents/skills/openspec-propose/SKILL.md'],
    )
    expect(Object.fromEntries(result.doc.opsx.kept.map((k) => [k.path, k.reason]))).toEqual({
      '.agents/skills/openspec-propose/SKILL.md': 'edited',
      [MARKER]: 'skills-kept',
    })
    const text = (await run(p, [...INIT, '--remove-opsx'])).stdout
    expect(text).toContain(
      'Kept 1 openspec (opsx) file(s) that describe OpenSpec skills kept above:',
    )
    expect(text).toContain('They go once those skills are gone.')
  }, 120_000)

  test('a marker that holds anything but a shared-root tool id stays, listed as edited', async () => {
    const p = project()
    write(p.dir, 'openspec/config.yaml', 'schema: feat\n')
    write(p.dir, MARKER, 'notes-to-self\n')

    const result = await runJson<OpsxDoc>(p, [...INIT, '--remove-opsx'])

    expect(result.exitCode).toBe(0)
    expect(read(p.dir, MARKER)).toBe('notes-to-self\n')
    expect(result.doc.opsx.deleted).toEqual([])
    expect(result.doc.opsx.kept).toEqual([
      { path: MARKER, scope: 'project', kind: 'file', reason: 'edited' },
    ])
  }, 120_000)
})

describe('openspec/AGENTS.md', () => {
  test('as 0.23.0 wrote it: deleted, and the openspec folder stays', async () => {
    const p = project()
    write(p.dir, 'openspec/config.yaml', 'schema: feat\n')
    write(p.dir, 'openspec/AGENTS.md', AGENTS_MD)

    const result = await runJson<OpsxDoc>(p, [...INIT, '--remove-opsx'])

    expect(result.exitCode).toBe(0)
    expect(paths(result.doc.opsx.deleted)).toEqual(['openspec/AGENTS.md'])
    expect(existsSync(join(p.dir, 'openspec/AGENTS.md'))).toBe(false)
    expect(existsSync(join(p.dir, 'openspec/config.yaml'))).toBe(true)
  }, 120_000)

  test('edited: byte-identical and kept', async () => {
    const p = project()
    write(p.dir, 'openspec/config.yaml', 'schema: feat\n')
    write(p.dir, 'openspec/AGENTS.md', edited(AGENTS_MD))

    const result = await runJson<OpsxDoc>(p, [...INIT, '--remove-opsx'])

    expect(result.exitCode).toBe(0)
    expect(read(p.dir, 'openspec/AGENTS.md')).toBe(edited(AGENTS_MD))
    expect(result.doc.opsx.kept).toEqual([
      { path: 'openspec/AGENTS.md', scope: 'project', kind: 'file', reason: 'edited' },
    ])
  }, 120_000)
})

describe('files outside the project', () => {
  const skill = (id: string): string => releasedOpsx(`.claude/skills/${id}/SKILL.md`)

  async function homeRun(
    flags: string[],
    json: boolean,
  ): Promise<{
    sandbox: ReturnType<typeof homeSandbox>
    dir: string
    exitCode: number
    stdout: string
    doc?: OpsxDoc
  }> {
    const sandbox = homeSandbox()
    const dir = mkTempRepo({ git: true })
    write(dir, 'openspec/config.yaml', 'schema: feat\n')
    const skills = join(sandbox.home, '.minimax/skills')
    write(skills, 'openspec-explore/SKILL.md', skill('openspec-explore'))
    write(skills, 'openspec-propose/SKILL.md', edited(skill('openspec-propose')))
    const prompts = join(sandbox.home, '.codex/prompts')
    write(prompts, 'opsx-new.md', releasedCodexPrompt())
    write(prompts, 'opsx-apply.md', edited(releasedCodexPrompt()))
    const result = await cospec(
      [
        'init',
        '--harness',
        'minimax-code,codex',
        '--no-gate',
        ...flags,
        ...(json ? ['--json'] : []),
      ],
      { cwd: dir, env: sandbox.env, unset: sandbox.unset },
    )
    return {
      sandbox,
      dir,
      exitCode: result.exitCode,
      stdout: result.stdout,
      doc: json ? (JSON.parse(result.stdout) as OpsxDoc) : undefined,
    }
  }

  test('--remove-opsx deletes an unedited home skill and Codex prompt and keeps the edited ones', async () => {
    const r = await homeRun(['--remove-opsx'], true)

    expect(r.exitCode).toBe(0)
    const home = r.sandbox.home
    expect(existsSync(join(home, '.minimax/skills/openspec-explore'))).toBe(false)
    expect(existsSync(join(home, '.codex/prompts/opsx-new.md'))).toBe(false)
    expect(read(join(home, '.minimax/skills'), 'openspec-propose/SKILL.md')).toBe(
      edited(skill('openspec-propose')),
    )
    expect(read(join(home, '.codex/prompts'), 'opsx-apply.md')).toBe(edited(releasedCodexPrompt()))
    const { opsx } = r.doc!
    expect(opsx.deleted.map((d) => [d.scope, d.path.slice(home.length + 1)]).toSorted()).toEqual([
      ['home', '.codex/prompts/opsx-new.md'],
      ['home', '.minimax/skills/openspec-explore/SKILL.md'],
    ])
    expect(
      opsx.kept.map((k) => [k.scope, k.path.slice(home.length + 1), k.reason]).toSorted(),
    ).toEqual([
      ['home', '.codex/prompts/opsx-apply.md', 'edited'],
      ['home', '.minimax/skills/openspec-propose/SKILL.md', 'edited'],
    ])
    // `found` keeps its shape: the home entries are objects, and say what was removed.
    const homeFound = opsx.found.filter(
      (f): f is Exclude<typeof f, string> => typeof f !== 'string',
    )
    expect(homeFound.map((f) => [f.path.slice(home.length + 1), f.removed]).toSorted()).toEqual([
      ['.codex/prompts/opsx-apply.md', false],
      ['.codex/prompts/opsx-new.md', true],
      ['.minimax/skills/openspec-explore/SKILL.md', true],
      ['.minimax/skills/openspec-propose/SKILL.md', false],
    ])
  }, 120_000)

  test('without the flag nothing outside the project is touched, and the receipt says how to proceed', async () => {
    const r = await homeRun([], false)

    expect(r.exitCode).toBe(0)
    expect(existsSync(join(r.sandbox.home, '.minimax/skills/openspec-explore/SKILL.md'))).toBe(true)
    expect(existsSync(join(r.sandbox.home, '.codex/prompts/opsx-new.md'))).toBe(true)
    expect(r.stdout).toContain('Found 2 openspec file(s) outside this project:')
    expect(r.stdout).toContain(
      'Re-run with --remove-opsx to delete them (only files exactly as an OpenSpec release wrote them).',
    )
    expect(r.stdout).toContain(
      `Found 2 openspec file(s) outside this project that differ from every file OpenSpec ${RANGE} generated (likely edited); --remove-opsx keeps them:`,
    )
    expect(r.stdout).toContain(
      'Other projects may still use them; delete them by hand once none does.',
    )
  }, 120_000)

  test('the receipt of a consenting run names what was removed and kept', async () => {
    const r = await homeRun(['--remove-opsx'], false)

    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('Removed 2 openspec file(s) outside this project:')
    expect(r.stdout).toContain(
      `Kept 2 openspec file(s) outside this project that differ from every file OpenSpec ${RANGE} generated (likely edited):`,
    )
  }, 120_000)
})

describe('every leftover edited', () => {
  test('--remove-opsx deletes and strips nothing, prints no Removed line, and exits 0', async () => {
    const p = project()
    write(p.dir, 'openspec/config.yaml', 'schema: feat\n')
    const edits: [string, string][] = [
      [
        '.claude/skills/openspec-explore/SKILL.md',
        edited(releasedOpsx('.claude/skills/openspec-explore/SKILL.md')),
      ],
      [
        '.claude/commands/opsx/explore.md',
        edited(releasedOpsx('.claude/commands/opsx/explore.md')),
      ],
      ['openspec/AGENTS.md', edited(AGENTS_MD)],
      ['CLAUDE.md', withBlock('my own rule inside the block')],
    ]
    for (const [rel, text] of edits) write(p.dir, rel, text)

    const json = await runJson<OpsxDoc>(p, [...INIT, '--remove-opsx'])
    expect(json.exitCode).toBe(0)
    expect(json.doc.failed).toEqual([])
    for (const [rel, text] of edits) expect([rel, read(p.dir, rel)]).toEqual([rel, text])
    expect(json.doc.opsx.deleted).toEqual([])
    expect(json.doc.opsx.removable).toEqual([])
    expect(paths(json.doc.opsx.kept)).toEqual(edits.map(([rel]) => rel).toSorted())
    expect(json.doc.opsx.kept.every((k) => k.reason === 'edited')).toBe(true)

    const text = await run(p, [...INIT, '--remove-opsx'])
    expect(text.exitCode).toBe(0)
    expect(text.stdout).not.toMatch(/Removed \d+ leftover/)
    expect(text.stdout).not.toContain('Removed OpenSpec markers')
    expect(text.stdout).toContain(
      `Kept 3 openspec (opsx) file(s) that differ from every file OpenSpec ${RANGE} generated (likely edited):`,
    )
    expect(text.stdout).toContain('Left CLAUDE.md unchanged: its OpenSpec block differs')
  }, 120_000)
})

describe.skipIf(!CAN_LOCK)('a leftover that cannot be deleted', () => {
  test("is listed as failed beside the receipt's Failed:, the others go, exit 1", async () => {
    const p = project()
    write(p.dir, 'openspec/config.yaml', 'schema: feat\n')
    const stuck = '.claude/commands/opsx/explore.md'
    write(p.dir, stuck, releasedOpsx('.claude/commands/opsx/explore.md'))
    write(
      p.dir,
      '.claude/skills/openspec-explore/SKILL.md',
      releasedOpsx('.claude/skills/openspec-explore/SKILL.md'),
    )
    chmodSync(join(p.dir, '.claude/commands/opsx'), 0o555)
    try {
      const json = await runJson<OpsxDoc>(p, [...INIT, '--remove-opsx'])
      expect(json.exitCode).toBe(1)
      expect(json.doc.failed.map((f) => f.path)).toEqual([stuck])
      expect(existsSync(join(p.dir, stuck))).toBe(true)
      expect(existsSync(join(p.dir, '.claude/skills/openspec-explore/SKILL.md'))).toBe(false)
      expect(paths(json.doc.opsx.deleted)).toEqual(['.claude/skills/openspec-explore/SKILL.md'])
      // Removable but not deleted is exactly what failed.
      expect(
        paths(
          json.doc.opsx.removable.filter(
            (r) => !json.doc.opsx.deleted.some((d) => d.path === r.path),
          ),
        ),
      ).toEqual([stuck])

      const text = await run(p, [...INIT, '--remove-opsx'])
      expect(text.exitCode).toBe(1)
      expect(text.stdout).toContain('Failed:')
      expect(text.stdout).toContain(stuck)
    } finally {
      chmodSync(join(p.dir, '.claude/commands/opsx'), 0o755)
    }
  }, 120_000)
})

// Spec: "An edit that leaves no provenance stays unlisted" (design non-goal): the released text
// of OpenSpec 1.0.0's Codex prompt carries nothing the provenance check reads.
describe('an edited release file whose text carries no OpenSpec provenance', () => {
  test('is kept byte-identical and listed in neither removable nor kept', async () => {
    const p = project()
    const rel = '.codex/prompts/opsx-new.md'
    const text = `${releasedCodexPrompt()}x`
    write(p.dir, rel, text)
    const result = await runJson<OpsxDoc>(p, [...INIT, '--remove-opsx'])
    expect(result.exitCode).toBe(0)
    expect(read(p.dir, rel)).toBe(text)
    expect(paths(result.doc.opsx.removable)).not.toContain(rel)
    expect(paths(result.doc.opsx.kept)).not.toContain(rel)
  }, 120_000)
})

// Design C3: two names for one file share one strip and one outcome, and each name is listed.
describe.skipIf(process.platform === 'win32')('two names of one root config file', () => {
  const TEXT = `# My project rules\n\n${releasedBlock()}\n\nKeep this.\n`
  for (const [from, to] of [
    ['CLAUDE.md', 'AGENTS.md'],
    ['AGENTS.md', 'CLAUDE.md'],
  ] as const) {
    test(`${from} -> ${to}: both names are reported stripped, in the receipt and --json`, async () => {
      for (const json of [false, true]) {
        const p = project()
        write(p.dir, to, TEXT)
        symlinkSync(to, join(p.dir, from))
        const args = [...INIT, '--remove-opsx']
        if (json) {
          const result = await runJson<OpsxDoc>(p, args)
          expect(result.exitCode).toBe(0)
          expect(paths(result.doc.opsx.deleted).toSorted()).toEqual(['AGENTS.md', 'CLAUDE.md'])
          expect(result.doc.opsx.kept).toEqual([])
          expect(result.doc.failed).toEqual([])
        } else {
          const result = await run(p, args)
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('Removed OpenSpec markers from CLAUDE.md')
          expect(result.stdout).toContain('Removed OpenSpec markers from AGENTS.md')
          expect(result.stdout).not.toContain('Left ')
        }
        expect(read(p.dir, to)).toBe('# My project rules\n\nKeep this.\n')
      }
    }, 120_000)
  }

  // Stripped in place, the file would change outside the project too: its block is kept and
  // listed, and the run still exits 0, as the run before edit-aware cleanup did (it wrote through).
  test('a root config file hard-linked to a file outside is kept, and the outside file is untouched', async () => {
    const p = project()
    const outside = join(mkTempRepo(), 'notes.md')
    write('/', outside, TEXT)
    linkSync(outside, join(p.dir, 'CLAUDE.md'))
    const result = await runJson<OpsxDoc>(p, [...INIT, '--remove-opsx'])
    expect(result.exitCode).toBe(0)
    expect(result.doc.failed).toEqual([])
    expect(result.doc.opsx.kept).toEqual([
      { path: 'CLAUDE.md', scope: 'project', kind: 'block', reason: 'hard-linked' },
    ])
    expect(result.doc.opsx.deleted).toEqual([])
    expect(readFileSync(outside, 'utf8')).toBe(TEXT)
    const human = await run(p, [...INIT, '--remove-opsx'])
    expect(human.exitCode).toBe(0)
    expect(human.stdout).toContain(
      'Left CLAUDE.md unchanged: it has another hard link, which may be outside the project. Remove the block by hand.',
    )
    const doctor = await runJson<{
      findings: { level: string; check: string; message: string; remedy: string }[]
    }>(p, ['doctor'])
    expect(doctor.exitCode).toBe(0)
    expect(doctor.doc.findings.filter((f) => f.message.includes('CLAUDE.md'))).toEqual([
      {
        level: 'WARNING',
        check: 'opsx-leftover-kept',
        message:
          'leftover openspec marker block in CLAUDE.md, which has another hard link that may be outside the project',
        remedy: expect.any(String),
      },
    ])
    expect(readFileSync(outside, 'utf8')).toBe(TEXT)
  }, 120_000)
})

describe('the --json document stays additive (verification 8.1)', () => {
  // Recorded from `HEAD` (the commit this change builds on) by running its `cospec init --harness
  // claude --no-gate --json [--remove-opsx]` over this tree: the Claude and Codex output of the
  // pinned binary, the 0.23.0 block in `CLAUDE.md`, `openspec/AGENTS.md` and one pre-opsx command.
  const HEAD_KEYS = [
    'version',
    'path',
    'state',
    'harnesses',
    'profile',
    'delivery',
    'gate',
    'config',
    'copilotCloud',
    'settings',
    'opsx',
    'notGitTree',
    'files',
    'failed',
    'migration',
  ]
  const HEAD_FOUND = [
    '.agents/skills/.openspec-target',
    '.agents/skills/openspec-apply-change/SKILL.md',
    '.agents/skills/openspec-archive-change/SKILL.md',
    '.agents/skills/openspec-explore/SKILL.md',
    '.agents/skills/openspec-propose/SKILL.md',
    '.agents/skills/openspec-sync-specs/SKILL.md',
    '.agents/skills/openspec-update-change/SKILL.md',
    '.claude/commands/openspec/apply.md',
    '.claude/commands/opsx/apply.md',
    '.claude/commands/opsx/archive.md',
    '.claude/commands/opsx/explore.md',
    '.claude/commands/opsx/propose.md',
    '.claude/commands/opsx/sync.md',
    '.claude/commands/opsx/update.md',
    '.claude/skills/openspec-apply-change/SKILL.md',
    '.claude/skills/openspec-archive-change/SKILL.md',
    '.claude/skills/openspec-explore/SKILL.md',
    '.claude/skills/openspec-propose/SKILL.md',
    '.claude/skills/openspec-sync-specs/SKILL.md',
    '.claude/skills/openspec-update-change/SKILL.md',
    'openspec/AGENTS.md',
    'CLAUDE.md',
  ]

  function plantHeadTree(p: Project): void {
    for (const rel of [
      '.agents/skills/.openspec-target',
      ...[
        'apply-change',
        'archive-change',
        'explore',
        'propose',
        'sync-specs',
        'update-change',
      ].map((id) => `.agents/skills/openspec-${id}/SKILL.md`),
      ...[
        'apply-change',
        'archive-change',
        'explore',
        'propose',
        'sync-specs',
        'update-change',
      ].map((id) => `.claude/skills/openspec-${id}/SKILL.md`),
      ...['apply', 'archive', 'explore', 'propose', 'sync', 'update'].map(
        (id) => `.claude/commands/opsx/${id}.md`,
      ),
    ]) {
      write(p.dir, rel, releasedOpsx(rel))
    }
    write(p.dir, 'openspec/config.yaml', 'schema: feat\n')
    write(p.dir, 'openspec/AGENTS.md', AGENTS_MD)
    write(
      p.dir,
      '.claude/commands/openspec/apply.md',
      corpusFile('.claude/commands/openspec/apply.md'),
    )
    write(p.dir, 'CLAUDE.md', `# Rules\n\n${releasedBlock()}\n`)
  }

  for (const consent of [false, true]) {
    test(`${consent ? 'with' : 'without'} --remove-opsx: every key HEAD had holds its value, and only three keys are new`, async () => {
      const p = project()
      plantHeadTree(p)

      const { doc, exitCode } = await runJson<OpsxDoc & Record<string, unknown>>(p, [
        ...INIT,
        ...(consent ? ['--remove-opsx'] : []),
      ])

      expect(exitCode).toBe(0)
      expect(Object.keys(doc)).toEqual(HEAD_KEYS)
      expect(doc.version).toBe(1)
      expect(doc.opsx.found).toEqual(HEAD_FOUND)
      expect(doc.opsx.removed).toBe(consent)
      expect(Object.keys(doc.opsx)).toEqual(['found', 'removed', 'removable', 'kept', 'deleted'])
      // Everything the run found is unedited release output here: all removable, none kept.
      expect(paths(doc.opsx.removable)).toEqual(HEAD_FOUND.toSorted())
      expect(doc.opsx.kept).toEqual([])
      expect(paths(doc.opsx.deleted)).toEqual(consent ? HEAD_FOUND.toSorted() : [])
      expect(doc.failed).toEqual([])
    }, 120_000)
  }
})

describe('the receipt, once everything unedited is gone, has nothing left to remove', () => {
  test('a second run finds no leftover but the kept ones', async () => {
    const p = project()
    plantClasses(p)
    await run(p, [...INIT, '--remove-opsx'])

    const again = await runJson<OpsxDoc>(p, [...INIT, '--remove-opsx'])

    expect(again.exitCode).toBe(0)
    expect(again.doc.opsx.deleted).toEqual([])
    expect(again.doc.opsx.removable).toEqual([])
    expect(again.doc.opsx.kept.every((k) => k.reason === 'edited')).toBe(true)
    expect(readFileSync(join(p.dir, 'AGENTS.md'), 'utf8')).toContain('my own rule inside the block')
  }, 120_000)
})
