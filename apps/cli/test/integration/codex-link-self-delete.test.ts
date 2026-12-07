// A link that makes an old path and a current one the same file never makes cospec delete what it
// wrote (change codex-link-self-delete). Each shape starts from a project cospec set up, then
// moves its files behind a link: the `.codex/skills` migration, the orphan sweep under delivery
// `commands` (a project and a home-scoped skills root), and the removal of a manifest record.
// Every mode that runs a generation is driven: `update`, `update --check`, `update --dry-run`,
// `init` and `doctor`, human and `--json`, with and without a global profile. In every cell the
// skills exist and are current after the run, a second `update` changes nothing, `--check` says
// `no drift`, and the tree, read through its links, is what the same run leaves without the link.

import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { cleanupAll, cospec, mkTempRepo, openspec, oracleEnv } from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

interface Repo {
  dir: string
  env: Record<string, string>
}

/** A fresh git repo with its own sandbox, the global config set to `config` when given. */
function freshRepo(config?: Record<string, unknown>): Repo {
  const env = oracleEnv(mkTempRepo())
  if (config !== undefined) {
    const dir = join(env.XDG_CONFIG_HOME!, 'openspec')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'config.json'), JSON.stringify(config))
  }
  return { dir: mkTempRepo({ git: true }), env }
}

/** `repo` copied with its sandbox: a project already set up, for one more cell. */
function copyRepo(repo: Repo, config?: Record<string, unknown>): Repo {
  const copy = freshRepo(config)
  rmSync(copy.dir, { recursive: true, force: true })
  cpSync(repo.dir, copy.dir, { recursive: true, verbatimSymlinks: true })
  // A home-scoped skills root lives in the sandbox.
  cpSync(repo.env.HOME!, copy.env.HOME!, { recursive: true, verbatimSymlinks: true })
  return copy
}

const run = (repo: Repo, ...args: string[]) => cospec(args, { cwd: repo.dir, env: repo.env })

async function setUp(harness: string, config?: Record<string, unknown>): Promise<Repo> {
  const repo = freshRepo(config)
  const init = await run(repo, 'init', '--harness', harness, '--no-gate')
  expect(init.exitCode).toBe(0)
  return repo
}

const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex').slice(0, 16)

/**
 * Every file under `dir` by the path a reader takes, links followed, with a digest of what it
 * reads there; `.git` left out. A folder reached twice through links is listed under each path.
 */
function view(dir: string): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (rel: string, seen: ReadonlySet<string>): void => {
    const abs = join(dir, rel)
    const real = realpathSync(abs)
    if (seen.has(real)) return
    for (const name of readdirSync(abs)) {
      if (rel === '' && name === '.git') continue
      const child = rel === '' ? name : `${rel}/${name}`
      const stats = statSync(join(dir, child))
      if (stats.isDirectory()) walk(child, new Set([...seen, real]))
      else out.set(child, sha(readFileSync(join(dir, child))))
    }
  }
  walk('', new Set())
  return out
}

/**
 * `base` with each pair's two paths made one: whatever sits under one of them, by its path, sits
 * under the other too. That is what a tree that holds the same files with `a` linked to `b`
 * reads like.
 */
function joined(
  base: ReadonlyMap<string, string>,
  pairs: readonly [string, string][],
): Map<string, string> {
  const out = new Map(base)
  for (let grew = true; grew;) {
    grew = false
    for (const [a, b] of pairs) {
      for (const [from, to] of [
        [a, b],
        [b, a],
      ] as const) {
        // A snapshot: what this pass adds is matched on the next pass.
        for (const [path, digest] of Array.from(out)) {
          if (path !== from && !path.startsWith(`${from}/`)) continue
          const other = `${to}${path.slice(from.length)}`
          if (!out.has(other)) {
            out.set(other, digest)
            grew = true
          }
        }
      }
    }
  }
  return out
}

const sorted = (m: ReadonlyMap<string, string>): [string, string][] =>
  [...m].toSorted(([a], [b]) => a.localeCompare(b))

/** The `cospec-*` skills under `.agents/skills`, by name, each one's bytes as a reader gets them. */
function skills(dir: string): Map<string, string> {
  const root = join(dir, '.agents/skills')
  const out = new Map<string, string>()
  for (const name of readdirSync(root)
    .filter((n) => n.startsWith('cospec-'))
    .toSorted()) {
    out.set(name, sha(readFileSync(join(root, name, 'SKILL.md'))))
  }
  return out
}

const swap = (dir: string, rel: string, target: string): void => {
  rmSync(join(dir, rel), { recursive: true, force: true })
  symlinkSync(target, join(dir, rel))
}

/** A real cospec copy of every skill under `.codex/skills`, as cospec 0.6.0 left them. */
const copyLegacy = (dir: string): void => {
  cpSync(join(dir, '.agents/skills'), join(dir, '.codex/skills'), { recursive: true })
  rmSync(join(dir, '.codex/skills/.cospec-target'), { force: true })
}

interface Shape {
  name: string
  /** Moves the files of a project set up for codex behind the link. */
  make: (dir: string) => void
  /** The two names of one file or folder, for the tree comparison. */
  pairs: [string, string][]
  /** The legacy copies a run still migrates: the separate ones beside a linked skill. */
  migrates: boolean
}

const SHAPES: Shape[] = [
  {
    name: '.agents/skills a link to ../.codex/skills',
    make: (dir) => {
      mkdirSync(join(dir, '.codex'), { recursive: true })
      renameSync(join(dir, '.agents/skills'), join(dir, '.codex/skills'))
      symlinkSync('../.codex/skills', join(dir, '.agents/skills'))
    },
    pairs: [['.agents/skills', '.codex/skills']],
    migrates: false,
  },
  {
    name: '.agents a link to .codex',
    make: (dir) => {
      cpSync(join(dir, '.agents'), join(dir, '.codex'), { recursive: true })
      swap(dir, '.agents', '.codex')
    },
    pairs: [['.agents', '.codex']],
    migrates: false,
  },
  {
    name: 'one skill folder a link into .codex/skills, beside real legacy copies',
    make: (dir) => {
      copyLegacy(dir)
      swap(dir, '.agents/skills/cospec-propose', '../../.codex/skills/cospec-propose')
    },
    pairs: [['.agents/skills/cospec-propose', '.codex/skills/cospec-propose']],
    migrates: true,
  },
  {
    name: 'one SKILL.md a link into .codex/skills, beside real legacy copies',
    make: (dir) => {
      copyLegacy(dir)
      swap(
        dir,
        '.agents/skills/cospec-propose/SKILL.md',
        '../../../.codex/skills/cospec-propose/SKILL.md',
      )
    },
    pairs: [['.agents/skills/cospec-propose', '.codex/skills/cospec-propose']],
    migrates: true,
  },
  {
    name: '.codex/skills a link to ../.agents/skills',
    make: (dir) => symlinkSync('../.agents/skills', join(dir, '.codex/skills')),
    pairs: [['.agents/skills', '.codex/skills']],
    migrates: false,
  },
  {
    name: '.codex a link to .agents',
    make: (dir) => {
      cpSync(join(dir, '.codex'), join(dir, '.agents'), { recursive: true })
      swap(dir, '.codex', '.agents')
    },
    pairs: [['.agents', '.codex']],
    migrates: false,
  },
  {
    name: 'one .codex/skills SKILL.md a link to its .agents/skills copy',
    make: (dir) => {
      mkdirSync(join(dir, '.codex/skills/cospec-propose'), { recursive: true })
      symlinkSync(
        '../../../.agents/skills/cospec-propose/SKILL.md',
        join(dir, '.codex/skills/cospec-propose/SKILL.md'),
      )
    },
    pairs: [['.agents/skills/cospec-propose/SKILL.md', '.codex/skills/cospec-propose/SKILL.md']],
    migrates: false,
  },
  {
    name: 'one .codex/skills SKILL.md a hard link of its .agents/skills copy',
    make: (dir) => {
      mkdirSync(join(dir, '.codex/skills/cospec-propose'), { recursive: true })
      linkSync(
        join(dir, '.agents/skills/cospec-propose/SKILL.md'),
        join(dir, '.codex/skills/cospec-propose/SKILL.md'),
      )
    },
    pairs: [['.agents/skills/cospec-propose/SKILL.md', '.codex/skills/cospec-propose/SKILL.md']],
    migrates: false,
  },
]

const PROFILES: { name: string; config?: Record<string, unknown> }[] = [
  { name: 'no profile' },
  { name: 'profile core', config: { profile: 'core' } },
]

interface UpdateDoc {
  files: { path: string; outcome: string }[]
  migration: { path: string; outcome: string }[]
  failed: unknown[]
}

describe.skipIf(process.platform === 'win32')(
  'the .codex/skills migration and a linked root',
  () => {
    const harness = 'codex'
    for (const profile of PROFILES) {
      for (const shape of SHAPES) {
        test(`${harness}, ${profile.name}: ${shape.name}`, async () => {
          const base = await setUp(harness, profile.config)
          const names = [...skills(base.dir).keys()]
          expect(names.length).toBeGreaterThan(0)
          // What the same run leaves without the link.
          const plain = copyRepo(base, profile.config)
          expect((await run(plain, 'update')).exitCode).toBe(0)
          const expected = joined(view(plain.dir), shape.pairs)
          const current = skills(plain.dir)

          const cell = (): Repo => {
            const repo = copyRepo(base, profile.config)
            shape.make(repo.dir)
            return repo
          }
          const migrated = shape.migrates ? names.length - 1 : 0
          const migratedLine = `Migrated ${migrated} skill file(s): .codex/skills -> .agents/skills`

          // The plans and the read-only reports, on one untouched tree.
          const still = cell()
          const before = view(still.dir)
          const [check, checkJson, dry, dryJson, doctor, doctorJson] = await Promise.all([
            run(still, 'update', '--check'),
            run(still, 'update', '--check', '--json'),
            run(still, 'update', '--dry-run'),
            run(still, 'update', '--dry-run', '--json'),
            run(still, 'doctor'),
            run(still, 'doctor', '--json'),
          ])
          expect(view(still.dir)).toEqual(before)
          if (shape.migrates) {
            expect(check.exitCode).toBe(1)
            expect(check.stdout).toContain(
              `Would migrate ${migrated} skill file(s): .codex/skills -> .agents/skills`,
            )
            expect(check.stdout).not.toContain('.codex/skills/cospec-propose/SKILL.md')
            expect(dry.stdout).not.toContain('.codex/skills/cospec-propose/SKILL.md')
            expect(doctor.stdout).not.toContain('.codex/skills/cospec-propose/SKILL.md is a legacy')
          } else {
            expect(check.exitCode).toBe(0)
            expect(check.stdout).toContain('cospec update --check: no drift\n')
            expect(check.stdout).not.toContain('migrate')
            expect(JSON.parse(checkJson.stdout).migration).toEqual([])
            expect(dry.exitCode).toBe(0)
            expect(dry.stdout).toContain('No changes: managed files are up to date.\n')
            expect(dryJson.exitCode).toBe(0)
            expect(dryJson.stdout).not.toContain('legacy-layout')
            expect(doctor.stdout).not.toContain('legacy-layout')
            const findings = JSON.parse(doctorJson.stdout).findings as { check: string }[]
            expect(findings.filter((f) => f.check === 'legacy-layout')).toEqual([])
            expect(findings.filter((f) => f.check === 'drift')).toEqual([])
          }

          // Each command that writes, on its own tree, then a second run and a check.
          const writers: string[][] = [
            ['update'],
            ['update', '--json'],
            ['init', '--harness', harness, '--no-gate'],
            ['init', '--harness', harness, '--no-gate', '--json'],
          ]
          await Promise.all(
            writers.map(async (args) => {
              const repo = cell()
              const first = await run(repo, ...args)
              const label = args.join(' ')
              expect({ label, exit: first.exitCode, stderr: first.stderr }).toEqual({
                label,
                exit: 0,
                stderr: '',
              })
              if (args.includes('--json')) {
                const doc = JSON.parse(first.stdout) as UpdateDoc
                const removed = doc.migration.filter((m) => m.outcome === 'removed')
                expect(removed.length).toBe(migrated)
                expect(doc.migration.map((m) => m.path)).not.toContain(
                  '.codex/skills/cospec-propose/SKILL.md',
                )
              } else if (shape.migrates) {
                expect(first.stdout).toContain(migratedLine)
              } else {
                expect(first.stdout).not.toContain('Migrated')
              }
              // The skills are there and current, read through the link.
              expect(skills(repo.dir)).toEqual(current)
              expect(sorted(view(repo.dir))).toEqual(sorted(expected))
              const again = await run(repo, 'update')
              expect(again.exitCode).toBe(0)
              expect(again.stdout).toContain('cospec update: everything up to date\n')
              expect(again.stdout).not.toContain('Migrated')
              expect(sorted(view(repo.dir))).toEqual(sorted(expected))
              const after = await run(repo, 'update', '--check')
              expect(after.exitCode).toBe(0)
              expect(after.stdout).toContain('cospec update --check: no drift\n')
            }),
          )
        }, 180_000)
      }
    }
  },
)

// The shapes that make no two names one file keep what they did before this change: a looping
// replacement is the link-loop refusal and holds the migration back, a looping or dangling legacy
// `SKILL.md` is nothing to migrate, and a `.codex/skills` out of the project is refused.
describe.skipIf(process.platform === 'win32')('links that join no two names', () => {
  const PROPOSE = '.codex/skills/cospec-propose/SKILL.md'

  test('a looping replacement is refused and every legacy copy stays', async () => {
    const repo = await setUp('codex')
    copyLegacy(repo.dir)
    swap(repo.dir, '.agents/skills/cospec-propose/SKILL.md', 'SKILL.md')
    const legacy = readdirSync(join(repo.dir, '.codex/skills')).toSorted()
    const up = await run(repo, 'update')
    expect(up.exitCode).toBe(1)
    expect(up.stdout).toContain(
      'Failed:\n  .agents/skills/cospec-propose/SKILL.md  refused: .agents/skills/cospec-propose/SKILL.md is, or runs through, a link loop\n',
    )
    expect(up.stdout).toContain('Cleanup skipped')
    expect(up.stdout).not.toContain('Migrated')
    expect(readdirSync(join(repo.dir, '.codex/skills')).toSorted()).toEqual(legacy)
  }, 120_000)

  for (const [what, target] of [
    ['looping', 'SKILL.md'],
    ['dangling', 'nowhere.md'],
  ] as const) {
    test(`a ${what} legacy SKILL.md is nothing to migrate`, async () => {
      const repo = await setUp('codex')
      const current = skills(repo.dir)
      mkdirSync(join(repo.dir, '.codex/skills/cospec-propose'), { recursive: true })
      symlinkSync(target, join(repo.dir, PROPOSE))
      const up = await run(repo, 'update')
      expect(up.exitCode).toBe(0)
      expect(up.stdout).toContain('cospec update: everything up to date\n')
      expect(up.stderr).toBe('')
      expect(lstatSync(join(repo.dir, PROPOSE)).isSymbolicLink()).toBe(true)
      expect(skills(repo.dir)).toEqual(current)
      expect((await run(repo, 'update', '--check')).exitCode).toBe(0)
    }, 120_000)
  }

  test('a .codex/skills out of the project is refused, never deleted', async () => {
    const repo = await setUp('codex')
    copyLegacy(repo.dir)
    const outside = mkTempRepo()
    renameSync(join(repo.dir, '.codex/skills'), join(outside, 'skills'))
    symlinkSync(join(outside, 'skills'), join(repo.dir, '.codex/skills'))
    const up = await run(repo, 'update')
    expect(up.exitCode).toBe(1)
    expect(up.stdout).toContain(`  ${PROPOSE}  refused: ${PROPOSE} resolves outside the project\n`)
    expect(existsSync(join(outside, 'skills/cospec-propose/SKILL.md'))).toBe(true)
  }, 120_000)
})

/** What is left under `.codex/skills`, if it is there. */
const legacyLeft = (dir: string): string[] =>
  existsSync(join(dir, '.codex/skills')) ? readdirSync(join(dir, '.codex/skills')) : []

// `.agents/skills` a link to `../.codex` puts the legacy root inside the shared one, yet the copies
// under `.codex/skills` are separate files: they migrate, as on the floor and for the binary, and
// every skill under `.agents/skills` stays. Only a copy that is its replacement is skipped.
describe.skipIf(process.platform === 'win32')('a legacy root inside the shared root', () => {
  /** The skills moved to `.codex/<name>` behind the link, separate copies of each under `.codex/skills`. */
  const inside = (dir: string, prefix: string): void => {
    mkdirSync(join(dir, '.codex/skills'), { recursive: true })
    for (const name of readdirSync(join(dir, '.agents/skills'))) {
      if (!name.startsWith(prefix)) continue
      cpSync(join(dir, '.agents/skills', name), join(dir, '.codex', name), { recursive: true })
      cpSync(join(dir, '.agents/skills', name), join(dir, '.codex/skills', name), {
        recursive: true,
      })
    }
    swap(dir, '.agents/skills', '../.codex')
  }

  for (const args of [
    ['update'],
    ['update', '--json'],
    ['init', '--harness', 'codex', '--no-gate'],
  ]) {
    test(`cospec ${args.join(' ')}: the separate copies migrate, every skill stays`, async () => {
      const repo = await setUp('codex')
      const current = skills(repo.dir)
      inside(repo.dir, 'cospec-')
      const check = await run(repo, 'update', '--check')
      expect(check.exitCode).toBe(1)
      expect(check.stdout).toContain(
        `Would migrate ${current.size} skill file(s): .codex/skills -> .agents/skills`,
      )
      const first = await run(repo, ...args)
      expect({ exit: first.exitCode, stderr: first.stderr }).toEqual({ exit: 0, stderr: '' })
      if (args.includes('--json')) {
        const doc = JSON.parse(first.stdout) as UpdateDoc
        expect(doc.migration.filter((m) => m.outcome === 'removed').length).toBe(current.size)
      } else {
        expect(first.stdout).toContain(
          `Migrated ${current.size} skill file(s): .codex/skills -> .agents/skills`,
        )
      }
      expect(skills(repo.dir)).toEqual(current)
      expect(legacyLeft(repo.dir)).toEqual([])
      const again = await run(repo, 'update')
      expect(again.stdout).toContain('cospec update: everything up to date\n')
      expect((await run(repo, 'update', '--check')).exitCode).toBe(0)
    }, 120_000)
  }

  test('the pinned binary migrates them too and keeps its skills', async () => {
    const repo = freshRepo()
    expect((await openspec(['init', '--tools', 'codex'], repo.dir, repo.env)).exitCode).toBe(0)
    const names = readdirSync(join(repo.dir, '.agents/skills'))
      .filter((n) => n.startsWith('openspec-'))
      .toSorted()
    expect(names.length).toBeGreaterThan(0)
    inside(repo.dir, 'openspec-')
    const up = await openspec(['update'], repo.dir, repo.env)
    expect(up.exitCode).toBe(0)
    expect(up.stdout).toContain(`Migrated ${names.length} skills: .codex → .agents`)
    const left = names.filter((n) => existsSync(join(repo.dir, '.agents/skills', n, 'SKILL.md')))
    expect(left).toEqual(names)
    expect(legacyLeft(repo.dir)).toEqual([])
  }, 120_000)
})

// A link where the migration prunes an emptied `.codex/skills` is no folder to remove: it stays,
// and the run neither fails nor changes anything else. On the floor `rmdir` met the link and the
// run failed with ENOTDIR (change codex-link-self-delete).
describe.skipIf(process.platform === 'win32')('a .codex/skills link to an empty folder', () => {
  for (const where of ['in the project', 'out of the project']) {
    test(`${where}: update and init exit 0 and keep the link`, async () => {
      const repo = await setUp('codex')
      const current = skills(repo.dir)
      const target = where === 'in the project' ? join(repo.dir, 'empty') : mkTempRepo()
      mkdirSync(target, { recursive: true })
      symlinkSync(target, join(repo.dir, '.codex/skills'))
      for (const args of [['update'], ['init', '--harness', 'codex', '--no-gate']]) {
        const out = await run(repo, ...args)
        expect({ args, exit: out.exitCode, failed: out.stdout.includes('Failed') }).toEqual({
          args,
          exit: 0,
          failed: false,
        })
        expect(lstatSync(join(repo.dir, '.codex/skills')).isSymbolicLink()).toBe(true)
        expect(existsSync(target)).toBe(true)
        expect(skills(repo.dir)).toEqual(current)
      }
    }, 120_000)
  }
})

// `agents` writes the same `.agents/skills` root, so its run migrates `.codex/skills` too. A real
// `.codex/skills` also makes codex detected (its detection path), so the first run adds codex's
// rules file, as it does on the floor; the skills stay either way.
describe.skipIf(process.platform === 'win32')('the agents harness and a linked root', () => {
  for (const shape of SHAPES.slice(0, 2)) {
    test(`agents: ${shape.name}`, async () => {
      const repo = await setUp('agents')
      const current = skills(repo.dir)
      shape.make(repo.dir)
      const up = await run(repo, 'update')
      expect(up.exitCode).toBe(0)
      expect(up.stdout).not.toContain('Migrated')
      expect(skills(repo.dir)).toEqual(current)
      const again = await run(repo, 'update')
      expect(again.stdout).toContain('cospec update: everything up to date\n')
      expect(skills(repo.dir)).toEqual(current)
      const check = await run(repo, 'update', '--check')
      expect(check.exitCode).toBe(0)
      expect(check.stdout).toContain('cospec update --check: no drift\n')
    }, 120_000)
  }
})

// The pinned binary keeps its skills in the two shapes that are its own (the oracle the fix
// follows): its drift code skips a legacy skill whose real path is the current one.
describe.skipIf(process.platform === 'win32')('the pinned binary in the same shapes', () => {
  for (const shape of SHAPES.slice(0, 2)) {
    test(`openspec update keeps its skills: ${shape.name}`, async () => {
      const repo = freshRepo()
      expect((await openspec(['init', '--tools', 'codex'], repo.dir, repo.env)).exitCode).toBe(0)
      const names = readdirSync(join(repo.dir, '.agents/skills'))
        .filter((n) => n.startsWith('openspec-'))
        .toSorted()
      expect(names.length).toBeGreaterThan(0)
      shape.make(repo.dir)
      const up = await openspec(['update'], repo.dir, repo.env)
      expect(up.exitCode).toBe(0)
      const left = readdirSync(join(repo.dir, '.agents/skills'))
        .filter((n) => existsSync(join(repo.dir, '.agents/skills', n, 'SKILL.md')))
        .filter((n) => n.startsWith('openspec-'))
        .toSorted()
      expect(left).toEqual(names)
    }, 120_000)
  }
})

// The orphan sweep with delivery `commands`: claude's skills go, codex's stay. When claude's root
// is a link to the shared one, its "orphans" are the skills codex wrote in the same run.
describe.skipIf(process.platform === 'win32')('a removal never takes a file this run wrote', () => {
  const COMMANDS = { delivery: 'commands' }

  test('delivery commands with .claude/skills a link to ../.agents/skills', async () => {
    const repo = await setUp('claude,codex')
    const cfg = join(repo.env.XDG_CONFIG_HOME!, 'openspec')
    mkdirSync(cfg, { recursive: true })
    writeFileSync(join(cfg, 'config.json'), JSON.stringify(COMMANDS))
    swap(repo.dir, '.claude/skills', '../.agents/skills')
    const current = skills(repo.dir)

    const check = await run(repo, 'update', '--check')
    expect(check.stdout).not.toContain('.claude/skills/cospec-')
    const up = await run(repo, 'update')
    expect(up.exitCode).toBe(0)
    expect(up.stdout).not.toContain('removed  .claude/skills/')
    expect(skills(repo.dir)).toEqual(current)
    const again = await run(repo, 'update', '--check')
    expect(again.exitCode).toBe(0)
    expect(again.stdout).toContain('cospec update --check: no drift\n')
  }, 120_000)

  test('the pinned binary deletes them in the same shape: a deliberate difference', async () => {
    const repo = freshRepo({ profile: 'core', delivery: 'both' })
    expect((await openspec(['init', '--tools', 'claude,codex'], repo.dir, repo.env)).exitCode).toBe(
      0,
    )
    swap(repo.dir, '.claude/skills', '../.agents/skills')
    writeFileSync(
      join(repo.env.XDG_CONFIG_HOME!, 'openspec', 'config.json'),
      JSON.stringify({ profile: 'core', delivery: 'commands' }),
    )
    expect((await openspec(['update'], repo.dir, repo.env)).exitCode).toBe(0)
    const left = readdirSync(join(repo.dir, '.agents/skills')).filter((n) =>
      n.startsWith('openspec-'),
    )
    expect(left).toEqual([])
  }, 120_000)

  test('delivery commands with a home skills root a link to the project one', async () => {
    const repo = await setUp('codex,minimax-code')
    const home = join(repo.env.HOME!, '.minimax/skills')
    expect(existsSync(join(home, 'cospec-propose/SKILL.md'))).toBe(true)
    rmSync(home, { recursive: true, force: true })
    symlinkSync(join(repo.dir, '.agents/skills'), home)
    const cfg = join(repo.env.XDG_CONFIG_HOME!, 'openspec')
    mkdirSync(cfg, { recursive: true })
    writeFileSync(join(cfg, 'config.json'), JSON.stringify(COMMANDS))
    const current = skills(repo.dir)

    const up = await run(repo, 'update')
    expect(up.exitCode).toBe(0)
    expect(up.stdout).not.toContain('removed  ')
    expect(skills(repo.dir)).toEqual(current)
    const again = await run(repo, 'update', '--check')
    expect(again.exitCode).toBe(0)
    expect(again.stdout).toContain('cospec update --check: no drift\n')
  }, 120_000)

  test("a command folder a link to another tool's: neither tool's commands go", async () => {
    const repo = await setUp('claude,cursor')
    const claude = join(repo.dir, '.claude/commands/cospec')
    const before = readdirSync(claude).toSorted()
    const cursor = readdirSync(join(repo.dir, '.cursor/commands')).toSorted()
    swap(repo.dir, '.cursor/commands', '../.claude/commands/cospec')

    const up = await run(repo, 'update')
    expect(up.exitCode).toBe(0)
    expect(up.stdout).not.toContain('removed  ')
    // Both tools' commands now sit in the one folder, as the run wrote them.
    expect(readdirSync(claude).toSorted()).toEqual([...before, ...cursor].toSorted())
    const again = await run(repo, 'update', '--check')
    expect(again.exitCode).toBe(0)
    expect(again.stdout).toContain('cospec update --check: no drift\n')
  }, 120_000)

  test('a manifest record whose folder is a link to the current one', async () => {
    const repo = await setUp('gemini')
    const command = '.gemini/commands/cospec/propose.toml'
    expect(existsSync(join(repo.dir, command))).toBe(true)
    // An earlier name of the folder, still recorded, now a link to the current one.
    symlinkSync('cospec', join(repo.dir, '.gemini/commands/old'))
    const manifestPath = join(repo.dir, 'openspec/.cospec-manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      files: Record<string, string>
    }
    manifest.files['.gemini/commands/old/propose.toml'] = manifest.files[command]!
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    const bytes = readFileSync(join(repo.dir, command))

    const up = await run(repo, 'update')
    expect(up.exitCode).toBe(0)
    expect(up.stdout).not.toContain('removed  ')
    expect(readFileSync(join(repo.dir, command))).toEqual(bytes)
    expect(lstatSync(join(repo.dir, '.gemini/commands/old')).isSymbolicLink()).toBe(true)
    const again = await run(repo, 'update', '--check')
    expect(again.exitCode).toBe(0)
    expect(again.stdout).toContain('cospec update --check: no drift\n')
  }, 120_000)
})
