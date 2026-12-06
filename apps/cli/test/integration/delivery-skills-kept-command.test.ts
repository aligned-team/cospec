// Under delivery `skills` an edited command file is kept, and that is reported as what it is
// (harness-write-safety, verification 3): the receipt lists it as kept and never claims a
// `.cospec-new` sidecar (none is written for a removal), and it is not drift, so `update --check`
// exits 0 and `doctor` has no `drift` finding for it. The `--json` documents stay additive.

import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanupAll, listTree } from '../fixtures/support.ts'
import { type Project, project, run, runJson, setDelivery } from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

const TEAM_STEP = '\nOur team step.\n'

interface Site {
  name: string
  harness: string
  commands: string
  /** The command file the user edits. */
  edited: string
}

const SITES: Site[] = [
  {
    name: 'markdown commands, self-describing (claude)',
    harness: 'claude',
    commands: '.claude/commands/cospec',
    edited: '.claude/commands/cospec/propose.md',
  },
  {
    name: 'manifest-tracked commands (cline)',
    harness: 'cline',
    commands: '.clinerules/workflows',
    edited: '.clinerules/workflows/cospec-propose.md',
  },
]

/** A project initialised with both surfaces, one command edited, and delivery switched to skills. */
async function editedUnderSkills(site: Site): Promise<Project> {
  const p = project()
  expect((await run(p, ['init', '--harness', site.harness, '--no-gate'])).exitCode).toBe(0)
  const file = join(p.dir, site.edited)
  writeFileSync(file, `${readFileSync(file, 'utf8')}${TEAM_STEP}`)
  setDelivery(p, 'skills')
  return p
}

function sidecars(dir: string): string[] {
  return listTree(dir).filter((rel) => rel.endsWith('.cospec-new'))
}

interface UpdateDoc {
  version: number
  mode: string
  harnesses: string[]
  profile: unknown
  delivery: string
  files: { path: string; outcome: string; sidecar?: string }[]
  failed: unknown[]
  migration: unknown[]
  installation: unknown
}

describe('update under delivery skills keeps an edited command and says so', () => {
  for (const site of SITES) {
    describe(site.name, () => {
      test('the receipt lists the kept file without claiming a sidecar; nothing else is left', async () => {
        const p = await editedUnderSkills(site)

        const result = await run(p, ['update'])

        expect(result.exitCode).toBe(0)
        expect(readFileSync(join(p.dir, site.edited), 'utf8')).toEndWith(TEAM_STEP)
        expect(readdirSync(join(p.dir, site.commands))).toEqual([site.edited.split('/').at(-1)!])
        expect(result.stdout).toContain(site.edited)
        expect(result.stdout).toMatch(/\bkept\b/i)
        expect(result.stdout).not.toContain('.cospec-new')
        expect(result.stdout).not.toMatch(/sidecar/i)
        expect(sidecars(p.dir)).toEqual([])
      }, 120_000)

      test('update --check exits 0 and doctor reports no drift', async () => {
        const p = await editedUnderSkills(site)
        expect((await run(p, ['update'])).exitCode).toBe(0)

        const check = await run(p, ['update', '--check'])
        expect(check.exitCode).toBe(0)
        expect(check.stdout).not.toContain('.cospec-new')

        const doctor = await runJson<{ findings: { check: string; message: string }[] }>(p, [
          'doctor',
        ])
        expect(doctor.doc.findings.filter((f) => f.check === 'drift')).toEqual([])
        expect(doctor.doc.findings.some((f) => f.message.includes('.cospec-new'))).toBe(false)

        const again = await run(p, ['update'])
        expect(again.exitCode).toBe(0)
        expect(again.stdout).not.toContain('.cospec-new')
        expect(sidecars(p.dir)).toEqual([])
      }, 120_000)

      test('update --json keeps every key it had and lists the kept file with no sidecar', async () => {
        const p = await editedUnderSkills(site)

        const { exitCode, doc } = await runJson<UpdateDoc>(p, ['update'])

        expect(exitCode).toBe(0)
        for (const key of [
          'version',
          'mode',
          'harnesses',
          'profile',
          'delivery',
          'files',
          'failed',
          'migration',
          'installation',
        ]) {
          expect(Object.keys(doc)).toContain(key)
        }
        expect(doc.delivery).toBe('skills')
        expect(doc.failed).toEqual([])
        const kept = doc.files.find((f) => f.path === site.edited)
        expect(kept).toBeDefined()
        expect(kept?.sidecar).toBeUndefined()
        for (const f of doc.files) expect(f.sidecar ?? '').not.toBe(`${site.edited}.cospec-new`)
      }, 120_000)

      test('update --dry-run keeps exit 0 and says, in a cospec_kept note, the file would be kept', async () => {
        const p = await editedUnderSkills(site)
        const note =
          '1 edited file(s) cospec no longer generates would be kept as they are (nothing is written beside them)'

        const { exitCode, doc } = await runJson<{
          changes: { path: string }[]
          notes: { code: string; message: string }[]
        }>(p, ['update', '--dry-run'])
        expect(exitCode).toBe(0)
        expect(doc.notes).toEqual([{ code: 'cospec_kept', message: note }])
        expect(doc.changes.map((c) => c.path)).not.toContain(site.edited)

        const text = await run(p, ['update', '--dry-run'])
        expect(text.exitCode).toBe(0)
        expect(text.stdout).toContain(`Note: ${note}`)
      }, 120_000)
    })
  }
})

describe('init under delivery skills keeps an edited command and says so', () => {
  test('the receipt does not claim a sidecar for it', async () => {
    const site = SITES[1]!
    const p = await editedUnderSkills(site)

    const result = await run(p, ['init', '--harness', site.harness, '--no-gate'])

    expect(result.exitCode).toBe(0)
    expect(readFileSync(join(p.dir, site.edited), 'utf8')).toEndWith(TEAM_STEP)
    expect(result.stdout).not.toContain('.cospec-new')
    expect(sidecars(p.dir)).toEqual([])
    expect(existsSync(join(p.dir, site.edited))).toBe(true)
  }, 120_000)

  test('the same for a markdown command', async () => {
    const site = SITES[0]!
    const p = await editedUnderSkills(site)

    const result = await run(p, ['init', '--harness', site.harness, '--no-gate'])

    expect(result.exitCode).toBe(0)
    expect(readFileSync(join(p.dir, site.edited), 'utf8')).toEndWith(TEAM_STEP)
    expect(result.stdout).not.toContain('.cospec-new')
    expect(sidecars(p.dir)).toEqual([])
  }, 120_000)
})

describe('a skill or command file an edit made foreign keeps its sidecar', () => {
  test('a foreign file at a command path under delivery both still gets a .cospec-new', async () => {
    const p = project()
    expect((await run(p, ['init', '--harness', 'claude', '--no-gate'])).exitCode).toBe(0)
    writeFileSync(join(p.dir, '.claude/commands/cospec/propose.md'), '# my own command\n')

    const result = await run(p, ['update'])

    expect(result.exitCode).toBe(0)
    expect(existsSync(join(p.dir, '.claude/commands/cospec/propose.md.cospec-new'))).toBe(true)
    expect(result.stdout).toContain('.cospec-new')
  }, 120_000)
})
