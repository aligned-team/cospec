// Generated writes and pruning stay inside the project (harness-write-safety, verification 1):
// `init` and `update` never write a generated file or a sidecar, and never remove an orphaned
// generated file, through a directory inside the project that resolves outside it. A link that
// resolves back inside the project is still followed. The pinned binary is the oracle for the
// two link cases it has behaviour for (a link out is refused with exit 1, a link in is followed).

import { afterAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { cleanupAll, hashTree, listTree, openspec } from '../fixtures/support.ts'
import {
  CAN_LOCK,
  type FailedDoc,
  project,
  relink,
  run,
  runJson,
  scratch,
  setDelivery,
  write,
} from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

interface Site {
  name: string
  /** The init arguments that write the linked directory. */
  init: string[]
  /** The directory the generated files sit in, which the test makes a link. */
  link: string
  /** The delivery under which `update` prunes what the link holds. */
  prune: 'skills' | 'commands'
}

const SITES: Site[] = [
  {
    name: 'a manifest-tracked command directory (cline)',
    init: ['--harness', 'cline'],
    link: '.clinerules/workflows',
    prune: 'skills',
  },
  {
    name: 'a markdown command directory (claude)',
    init: ['--harness', 'claude'],
    link: '.claude/commands/cospec',
    prune: 'skills',
  },
  {
    name: 'a skills root (claude)',
    init: ['--harness', 'claude'],
    link: '.claude/skills',
    prune: 'commands',
  },
]

/** The files a normal run puts under `link`, learned from a project with no link. */
async function filesUnder(site: Site | { init: string[]; link: string }): Promise<string[]> {
  const control = project()
  const result = await run(control, ['init', ...site.init, '--no-gate'])
  expect(result.exitCode).toBe(0)
  const files = listTree(control.dir).filter((rel) => rel.startsWith(`${site.link}/`))
  expect(files.length).toBeGreaterThan(0)
  return files
}

function underLink(failed: { path: string }[], link: string): boolean {
  return failed.length > 0 && failed.every((f) => f.path.startsWith(`${link}/`))
}

describe('init refuses a link that resolves outside the project', () => {
  for (const site of SITES) {
    test(`${site.name}: nothing is written there and every refused path is listed`, async () => {
      const expected = await filesUnder(site)
      const p = project()
      const outside = scratch()
      mkdirSync(join(p.dir, site.link, '..'), { recursive: true })
      symlinkSync(outside, join(p.dir, site.link))

      const { exitCode, doc } = await runJson<FailedDoc>(p, ['init', ...site.init, '--no-gate'])

      expect(readdirSync(outside)).toEqual([])
      expect(exitCode).toBe(1)
      const listed = doc.failed.map((f) => f.path)
      for (const rel of expected) expect(listed).toContain(rel)
      for (const f of doc.failed) expect(f.error).toMatch(/outside/i)
    }, 120_000)
  }

  test('the schemas folder: nothing is written there', async () => {
    const p = project()
    const outside = scratch()
    mkdirSync(join(p.dir, 'openspec'), { recursive: true })
    symlinkSync(outside, join(p.dir, 'openspec/schemas'))

    const { exitCode, doc } = await runJson<FailedDoc>(p, [
      'init',
      '--harness',
      'none',
      '--no-gate',
    ])

    expect(readdirSync(outside)).toEqual([])
    expect(exitCode).toBe(1)
    expect(underLink(doc.failed, 'openspec/schemas')).toBe(true)
  }, 120_000)

  test('the receipt lists each refused path under Failed:', async () => {
    const expected = await filesUnder({
      init: ['--harness', 'cline'],
      link: '.clinerules/workflows',
    })
    const p = project()
    const outside = scratch()
    mkdirSync(join(p.dir, '.clinerules'))
    symlinkSync(outside, join(p.dir, '.clinerules/workflows'))

    const result = await run(p, ['init', '--harness', 'cline', '--no-gate'])

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('Failed:')
    for (const rel of expected) expect(result.stdout).toContain(`  ${rel}  `)
    expect(readdirSync(outside)).toEqual([])
  }, 120_000)

  test('a link to a missing directory is reported as a failure, never a crash', async () => {
    const p = project()
    const outside = scratch()
    mkdirSync(join(p.dir, '.clinerules'))
    symlinkSync(join(outside, 'missing'), join(p.dir, '.clinerules/workflows'))

    const result = await run(p, ['init', '--harness', 'cline', '--no-gate'])

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain('Failed:')
    expect(result.stderr).not.toContain('EEXIST')
    expect(existsSync(join(outside, 'missing'))).toBe(false)
  }, 120_000)

  // A link to a directory the process may search and write but not read: the real path of the
  // link cannot be taken, and a check that stepped up to the link's parent would call the write
  // inside the project while it lands in the target.
  describe.skipIf(!CAN_LOCK)('a link to a write-and-search-only directory', () => {
    const cases = [
      {
        name: 'a direct child write (.clinerules/workflows)',
        init: ['--harness', 'cline'],
        parent: '.clinerules',
        link: '.clinerules/workflows',
      },
      {
        name: 'a new subdirectory write (.claude/skills)',
        init: ['--harness', 'claude'],
        parent: '.claude',
        link: '.claude/skills',
      },
    ]
    for (const c of cases) {
      test(`${c.name}: nothing is written outside and the paths are refused`, async () => {
        const p = project()
        const outside = scratch()
        mkdirSync(join(p.dir, c.parent))
        symlinkSync(outside, join(p.dir, c.link))
        chmodSync(outside, 0o300)
        try {
          const { exitCode, doc } = await runJson<FailedDoc>(p, ['init', ...c.init, '--no-gate'])
          chmodSync(outside, 0o700)
          expect(readdirSync(outside)).toEqual([])
          expect(exitCode).toBe(1)
          // The leftover scan may also report the root it cannot list; every file refused is
          // one under the link, and each says it resolves outside the project.
          const refused = doc.failed.filter((f) => f.path.startsWith(`${c.link}/`))
          expect(refused.length).toBeGreaterThan(0)
          for (const f of refused) expect(f.error).toMatch(/outside/i)
        } finally {
          chmodSync(outside, 0o700)
        }
      }, 120_000)
    }
  })

  test('a link loop at a generated directory is refused under its own reason', async () => {
    const p = project()
    symlinkSync('.cursor', join(p.dir, '.cursor'))

    const { exitCode, doc } = await runJson<FailedDoc>(p, [
      'init',
      '--harness',
      'claude,cursor',
      '--no-gate',
    ])

    expect(exitCode).toBe(1)
    expect(underLink(doc.failed, '.cursor')).toBe(true)
    for (const f of doc.failed) expect(f.error).toMatch(/link loop/)
    expect(existsSync(join(p.dir, '.claude/skills/cospec-propose/SKILL.md'))).toBe(true)
  }, 120_000)

  test('agrees with the pinned binary: exit 1 and an untouched target', async () => {
    const outsideBinary = scratch()
    const twin = project()
    mkdirSync(join(twin.dir, '.clinerules'))
    symlinkSync(outsideBinary, join(twin.dir, '.clinerules/workflows'))
    const binary = await openspec(['init', '--tools', 'cline'], twin.dir)

    const p = project()
    const outside = scratch()
    mkdirSync(join(p.dir, '.clinerules'))
    symlinkSync(outside, join(p.dir, '.clinerules/workflows'))
    const ours = await run(p, ['init', '--harness', 'cline', '--no-gate'])

    expect(binary.exitCode).toBe(1)
    expect(ours.exitCode).toBe(binary.exitCode)
    expect(readdirSync(outsideBinary)).toEqual([])
    expect(readdirSync(outside)).toEqual(readdirSync(outsideBinary))
    // The refusal costs the linked directory only: the tool's skills are still written.
    expect(existsSync(join(twin.dir, '.cline/skills'))).toBe(true)
    expect(existsSync(join(p.dir, '.cline/skills/cospec-propose/SKILL.md'))).toBe(true)
  }, 120_000)
})

describe('the receipt and --json report only what init wrote', () => {
  test('a refused .claude/settings.json is no merged permission, in text or json', async () => {
    const outsideText = scratch()
    const text = project()
    symlinkSync(outsideText, join(text.dir, '.claude'))
    const receipt = await run(text, ['init', '--harness', 'claude', '--yes', '--no-gate'])
    expect(receipt.exitCode).toBe(1)
    expect(receipt.stdout).toContain('.claude/settings.json  refused:')
    expect(receipt.stdout).not.toContain('Permissions:')

    const outsideJson = scratch()
    const json = project()
    symlinkSync(outsideJson, join(json.dir, '.claude'))
    const { exitCode, doc } = await runJson<FailedDoc & { settings: unknown }>(json, [
      'init',
      '--harness',
      'claude',
      '--yes',
      '--no-gate',
    ])
    expect(exitCode).toBe(1)
    expect(doc.failed.map((f) => f.path)).toContain('.claude/settings.json')
    expect(doc.settings).toBeNull()
    expect(readdirSync(outsideText)).toEqual([])
    expect(readdirSync(outsideJson)).toEqual([])
  }, 120_000)

  test('a settings.json that is written is still reported as merged', async () => {
    const p = project()
    const receipt = await run(p, ['init', '--harness', 'claude', '--yes', '--no-gate'])
    expect(receipt.exitCode).toBe(0)
    expect(receipt.stdout).toContain('Permissions: merged')
  }, 120_000)

  test('a linked openspec/ gets no Schemas line, and the failures are listed', async () => {
    const outside = scratch()
    const p = project()
    symlinkSync(outside, join(p.dir, 'openspec'))

    const receipt = await run(p, ['init', '--harness', 'none', '--yes', '--no-gate'])

    expect(receipt.exitCode).toBe(1)
    expect(receipt.stdout).toContain('Failed:')
    expect(receipt.stdout).toContain('openspec/schemas/')
    expect(receipt.stdout).not.toContain('Schemas:')
    expect(readdirSync(outside)).toEqual([])
  }, 120_000)

  test('doctor names the link, not the permissions, for a refused path', async () => {
    const p = project()
    expect((await run(p, ['init', '--harness', 'cursor', '--no-gate'])).exitCode).toBe(0)
    const moved = relink(p.dir, '.cursor/commands', scratch())
    // A command file that would be written again (it is missing) is a write through the link.
    unlinkSync(join(moved, readdirSync(moved)[0]!))

    const { exitCode, doc } = await runJson<{
      findings: { level: string; check: string; message: string; remedy?: string }[]
    }>(p, ['doctor'])

    // A refused path is an ERROR of its own check, never one that blames the permissions.
    expect(exitCode).toBe(1)
    expect(doc.findings.filter((f) => f.check === 'unreadable-file')).toEqual([])
    const refused = doc.findings.filter((f) => f.check === 'refused-path')
    expect(refused.length).toBeGreaterThan(0)
    for (const f of refused) {
      expect(f.level).toBe('ERROR')
      expect(f.message).toMatch(
        /^refused: \.cursor\/commands\/\S+ resolves outside the project; cospec will not write or remove it$/,
      )
      expect(f.remedy).toMatch(/link/)
      expect(f.remedy).not.toMatch(/permissions/)
    }
  }, 120_000)
})

describe('the gate files are generated writes and stay inside the project', () => {
  test('a dangling hk.pkl link and a linked mise.toml are refused, not written through', async () => {
    const outside = scratch()
    const p = project()
    symlinkSync(join(outside, 'hk.pkl'), join(p.dir, 'hk.pkl'))
    const mise = join(outside, 'mise.toml')
    writeFileSync(mise, '[tools]\nbun = "1"\n')
    symlinkSync(mise, join(p.dir, 'mise.toml'))

    const { exitCode, doc } = await runJson<FailedDoc & { gate: { written: string[] } | null }>(p, [
      'init',
      '--harness',
      'none',
      '--gate',
      '--yes',
    ])

    expect(exitCode).toBe(1)
    expect(existsSync(join(outside, 'hk.pkl'))).toBe(false)
    expect(readFileSync(mise, 'utf8')).toBe('[tools]\nbun = "1"\n')
    const refused = doc.failed.map((f) => f.path)
    expect(refused).toContain('hk.pkl')
    expect(refused).toContain('mise.toml')
    for (const f of doc.failed) expect(f.error).toMatch(/outside/i)
    // What was written inside the project is still told; what was refused is not.
    expect(doc.gate?.written).toEqual(['commitlint.config.mjs'])
    expect(existsSync(join(p.dir, 'commitlint.config.mjs'))).toBe(true)
  }, 120_000)

  test('a linked mise.toml that resolves inside the project is merged through the link', async () => {
    const p = project()
    write(p.dir, 'elsewhere/mise.toml', '[tools]\nbun = "1"\n')
    symlinkSync(join(p.dir, 'elsewhere/mise.toml'), join(p.dir, 'mise.toml'))

    const { exitCode, doc } = await runJson<FailedDoc>(p, [
      'init',
      '--harness',
      'none',
      '--gate',
      '--yes',
    ])

    expect(exitCode).toBe(0)
    expect(doc.failed).toEqual([])
    expect(readFileSync(join(p.dir, 'elsewhere/mise.toml'), 'utf8')).not.toBe(
      '[tools]\nbun = "1"\n',
    )
    expect(lstatSync(join(p.dir, 'mise.toml')).isSymbolicLink()).toBe(true)
  }, 120_000)
})

describe('update never deletes through a link that resolves outside the project', () => {
  for (const site of SITES) {
    test(`${site.name}: a delivery switch leaves the target as it was`, async () => {
      const p = project()
      expect((await run(p, ['init', ...site.init, '--no-gate'])).exitCode).toBe(0)
      const outside = scratch()
      relink(p.dir, site.link, outside)
      const before = hashTree(outside)
      expect(Object.keys(before).length).toBeGreaterThan(0)
      setDelivery(p, site.prune)

      const { exitCode, doc } = await runJson<FailedDoc>(p, ['update'])

      expect(hashTree(outside)).toEqual(before)
      expect(exitCode).toBe(1)
      expect(underLink(doc.failed, site.link)).toBe(true)
      for (const f of doc.failed) expect(f.error).toMatch(/outside/i)
    }, 120_000)
  }

  test('update --force overwrites nothing through the link and leaves no sidecar there', async () => {
    const p = project()
    expect((await run(p, ['init', '--harness', 'claude', '--no-gate'])).exitCode).toBe(0)
    const outside = scratch()
    const moved = relink(p.dir, '.claude/commands/cospec', outside)
    const edited = join(moved, 'propose.md')
    writeFileSync(edited, `${readFileSync(edited, 'utf8')}\nTeam step.\n`)
    const before = hashTree(outside)

    for (const args of [['update'], ['update', '--force']]) {
      // eslint-disable-next-line no-await-in-loop
      const { exitCode, doc } = await runJson<FailedDoc>(p, args)
      expect(hashTree(outside)).toEqual(before)
      expect(listTree(outside).some((rel) => rel.endsWith('.cospec-new'))).toBe(false)
      expect(exitCode).toBe(1)
      expect(doc.failed.some((f) => f.path.startsWith('.claude/commands/cospec/propose.md'))).toBe(
        true,
      )
    }
  }, 120_000)

  test('a command file that links to a file outside the project is never written through', async () => {
    const p = project()
    expect((await run(p, ['init', '--harness', 'claude', '--no-gate'])).exitCode).toBe(0)
    const outside = scratch()
    const target = join(outside, 'propose.md')
    const original = readFileSync(join(p.dir, '.claude/commands/cospec/propose.md'), 'utf8')
    writeFileSync(target, `${original}\nTeam step.\n`)
    const link = join(p.dir, '.claude/commands/cospec/propose.md')
    unlinkSync(link)
    symlinkSync(target, link)
    const before = readFileSync(target, 'utf8')

    await run(p, ['update', '--force'])
    setDelivery(p, 'skills')
    await run(p, ['update', '--force'])

    expect(readFileSync(target, 'utf8')).toBe(before)
  }, 120_000)
})

describe('a link that resolves back inside the project is followed', () => {
  test('init writes through it, update is idempotent, and a delivery switch prunes through it', async () => {
    const p = project()
    mkdirSync(join(p.dir, '.clinerules'))
    mkdirSync(join(p.dir, 'elsewhere'))
    symlinkSync(join(p.dir, 'elsewhere'), join(p.dir, '.clinerules/workflows'))
    const expected = await filesUnder({
      init: ['--harness', 'cline'],
      link: '.clinerules/workflows',
    })

    const init = await runJson<FailedDoc>(p, ['init', '--harness', 'cline', '--no-gate'])
    expect(init.exitCode).toBe(0)
    expect(init.doc.failed).toEqual([])
    expect(readdirSync(join(p.dir, 'elsewhere')).toSorted()).toEqual(
      expected.map((rel) => rel.split('/').at(-1)!).toSorted(),
    )
    expect(lstatSync(join(p.dir, '.clinerules/workflows')).isSymbolicLink()).toBe(true)

    const check = await run(p, ['update', '--check'])
    expect(check.exitCode).toBe(0)

    setDelivery(p, 'skills')
    const switched = await runJson<FailedDoc>(p, ['update'])
    expect(switched.exitCode).toBe(0)
    expect(switched.doc.failed).toEqual([])
    expect(readdirSync(join(p.dir, 'elsewhere'))).toEqual([])
  }, 120_000)

  test('agrees with the pinned binary: the linked directory receives the files, exit 0', async () => {
    const twin = project()
    mkdirSync(join(twin.dir, '.clinerules'))
    mkdirSync(join(twin.dir, 'elsewhere'))
    symlinkSync(join(twin.dir, 'elsewhere'), join(twin.dir, '.clinerules/workflows'))
    const binary = await openspec(['init', '--tools', 'cline'], twin.dir)

    const p = project()
    mkdirSync(join(p.dir, '.clinerules'))
    mkdirSync(join(p.dir, 'elsewhere'))
    symlinkSync(join(p.dir, 'elsewhere'), join(p.dir, '.clinerules/workflows'))
    const ours = await run(p, ['init', '--harness', 'cline', '--no-gate'])

    expect(binary.exitCode).toBe(0)
    expect(ours.exitCode).toBe(binary.exitCode)
    expect(readdirSync(join(twin.dir, 'elsewhere')).length).toBeGreaterThan(0)
    expect(readdirSync(join(p.dir, 'elsewhere')).length).toBeGreaterThan(0)
  }, 120_000)

  test('a markdown command directory behind an inside link is pruned through it', async () => {
    const p = project()
    expect((await run(p, ['init', '--harness', 'claude', '--no-gate'])).exitCode).toBe(0)
    const inside = join(p.dir, 'docs-commands')
    mkdirSync(inside)
    for (const name of readdirSync(join(p.dir, '.claude/commands/cospec'))) {
      renameSync(join(p.dir, '.claude/commands/cospec', name), join(inside, name))
    }
    rmdirSync(join(p.dir, '.claude/commands/cospec'))
    symlinkSync(inside, join(p.dir, '.claude/commands/cospec'))
    setDelivery(p, 'skills')

    const { exitCode, doc } = await runJson<FailedDoc>(p, ['update'])

    expect(exitCode).toBe(0)
    expect(doc.failed).toEqual([])
    expect(readdirSync(inside)).toEqual([])
  }, 120_000)
})

describe('doctor and the prune read and touch only files cospec writes', () => {
  const STALE = '---\nmetadata:\n  author: cospec\n  generatedBy: cospec@0.0.1\n---\nOld.\n'

  test('a user’s own files beside the generated ones are not findings and survive a delivery switch', async () => {
    const p = project()
    expect((await run(p, ['init', '--harness', 'claude', '--no-gate'])).exitCode).toBe(0)
    const own: Record<string, string> = {
      '.claude/notes/old.md': STALE,
      '.claude/skills/mine/deep/SKILL.md': STALE,
      '.claude/commands/cospec/mine.md': '# my own command\n',
      '.claude/commands/cospec/team.txt': 'team notes\n',
    }
    for (const [rel, text] of Object.entries(own)) write(p.dir, rel, text)

    const doctor = await runJson<{ findings: { check: string; message: string }[] }>(p, ['doctor'])
    for (const rel of Object.keys(own)) {
      expect(
        doctor.doc.findings.filter((f) => f.message.includes(rel)),
        rel,
      ).toEqual([])
    }
    expect(doctor.doc.findings.some((f) => f.check === 'mixed-versions')).toBe(false)

    setDelivery(p, 'skills')
    const update = await run(p, ['update'])

    expect(update.exitCode).toBe(0)
    for (const [rel, text] of Object.entries(own)) {
      expect(readFileSync(join(p.dir, rel), 'utf8'), rel).toBe(text)
    }
    expect(readdirSync(join(p.dir, '.claude/commands/cospec')).toSorted()).toEqual([
      'mine.md',
      'team.txt',
    ])
  }, 120_000)
})
