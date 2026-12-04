// Tasks 3.1 of installation-discovery: `update` and `doctor` discover the installation they act
// on through one walk, name it and their settings source, and let a terminal choose between
// two. Every row runs the real CLI over a real git repo with a nested worktree, under a private
// HOME/XDG sandbox; the pty rows drive the prompt on a pseudo-terminal.

import { afterAll, describe, expect, test } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import {
  initIn,
  installed,
  type Sandbox,
  sandbox,
  setConfig,
} from '../contract/support/profiles.ts'
import { ptyRun, terminalText } from '../contract/support/pty.ts'
import {
  cleanupAll,
  CLI_ENTRY,
  cospec,
  envWithoutColorForcing,
  hashTree,
  ptyAvailable,
} from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/config.ts'
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/store.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

const SKILL = '.claude/skills/cospec-propose/SKILL.md'
const SIDECAR = `${SKILL}.cospec-new`
const NOTICE = 'installations found; acting on the nearest'

interface Layout {
  s: Sandbox
  /** The git repo holding the installation (canonical path). */
  repo: string
  /** A nested worktree of `repo` that has its own `openspec/`. */
  wt: string
  /** A nested worktree of `repo` whose `openspec/` was removed. */
  bare: string
}

function git(s: Sandbox, cwd: string, args: string[]): void {
  const run = Bun.spawnSync(['git', ...args], { cwd, env: { ...process.env, ...s.env } })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`)
}

/** An initialised repo, committed, with two worktrees nested under `.worktrees/`. */
async function layout(): Promise<Layout> {
  const s = sandbox()
  const repo = realpathSync(s.project)
  git(s, repo, ['init', '-q'])
  const init = await initIn(s)
  expect(init.exitCode).toBe(0)
  git(s, repo, ['add', '-A'])
  git(s, repo, ['commit', '-q', '-m', 'init'])
  git(s, repo, ['worktree', 'add', '-q', '.worktrees/feat', '-b', 'feat'])
  git(s, repo, ['worktree', 'add', '-q', '.worktrees/bare', '-b', 'bare'])
  const wt = join(repo, '.worktrees', 'feat')
  const bare = join(repo, '.worktrees', 'bare')
  rmSync(join(bare, 'openspec'), { recursive: true })
  mkdirSync(join(repo, 'src', 'deep'), { recursive: true })
  mkdirSync(join(wt, 'src', 'deep'), { recursive: true })
  return { s, repo, wt, bare }
}

/** A managed skill edited by hand, so an update preserves it and writes a `.cospec-new` beside it. */
const drift = (dir: string): void => appendFileSync(join(dir, SKILL), '\nedited by hand\n')

/** Every file under `dir`, skipping the nested worktrees. */
function treeHash(dir: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(hashTree(dir)).filter(([path]) => !path.startsWith('.worktrees/')),
  )
}

interface Found {
  path: string
  otherCheckout: boolean
}

interface InstallationDoc {
  installation: {
    path: string | null
    chosenBy: string
    found: Found[]
    settings: { source: string; config: string }
  }
  root?: { path: string }
}

const run = (l: Layout, cwd: string, args: string[]) => cospec(args, { cwd, env: l.s.env })

const json = (stdout: string): InstallationDoc => JSON.parse(stdout) as InstallationDoc

describe('discovery from every working directory', () => {
  const shared = layout()

  interface Row {
    name: string
    cwd: (l: Layout) => string
    /** The installation every command acts on. */
    path: (l: Layout) => string
    found: (l: Layout) => Found[]
  }
  const rows: Row[] = [
    {
      name: 'the repo root',
      cwd: (l) => l.repo,
      path: (l) => l.repo,
      found: (l) => [{ path: l.repo, otherCheckout: false }],
    },
    {
      name: 'a subdirectory of the root',
      cwd: (l) => join(l.repo, 'src', 'deep'),
      path: (l) => l.repo,
      found: (l) => [{ path: l.repo, otherCheckout: false }],
    },
    {
      name: 'a worktree with its own openspec',
      cwd: (l) => l.wt,
      path: (l) => l.wt,
      found: (l) => [
        { path: l.wt, otherCheckout: false },
        { path: l.repo, otherCheckout: true },
      ],
    },
    {
      name: 'a subdirectory of that worktree',
      cwd: (l) => join(l.wt, 'src', 'deep'),
      path: (l) => l.wt,
      found: (l) => [
        { path: l.wt, otherCheckout: false },
        { path: l.repo, otherCheckout: true },
      ],
    },
    {
      name: 'a worktree without openspec',
      cwd: (l) => l.bare,
      path: (l) => l.repo,
      found: (l) => [{ path: l.repo, otherCheckout: true }],
    },
  ]

  for (const row of rows) {
    test(`${row.name}: update --check, update --dry-run and doctor agree`, async () => {
      const l = await shared
      const cwd = row.cwd(l)
      const [check, dry, doctor] = await Promise.all([
        run(l, cwd, ['update', '--check', '--json']),
        run(l, cwd, ['update', '--dry-run', '--json']),
        run(l, cwd, ['doctor', '--json']),
      ])
      expect([check.exitCode, dry.exitCode, doctor.exitCode]).toEqual([0, 0, 0])
      const docs = [check, dry, doctor].map((r) => json(r.stdout).installation)
      const path = row.path(l)
      for (const doc of docs) {
        expect(doc.path).toBe(path)
        expect(doc.chosenBy).toBe('nearest')
        expect(doc.found).toEqual(row.found(l))
        expect(doc.settings.source).toBe('project')
      }
      // doctor's folded root is the installation it reports, for a local root.
      expect(realpathSync(json(doctor.stdout).root!.path)).toBe(path)

      const two = row.found(l).length > 1
      const notice = (stderr: string, remedy: string): void => {
        if (!two) return expect(stderr).not.toContain(NOTICE)
        expect(stderr).toContain(
          `cospec: 2 installations found; acting on the nearest, ${path}. Also found:\n` +
            `  ${l.repo}  (another git checkout)\nTo act on another, run \`${remedy}\`\n`,
        )
      }
      notice(check.stderr, 'cospec update <path>')
      notice(dry.stderr, 'cospec update <path>')
      notice(doctor.stderr, 'cospec doctor --cwd <path>')
    }, 120_000)
  }

  test('regression: update --check from a worktree without openspec and from a subdirectory', async () => {
    const l = await shared
    // Both refused with `no openspec/ directory at <cwd>` before discovery.
    const fromBare = await run(l, l.bare, ['update', '--check'])
    expect(fromBare.exitCode).toBe(0)
    expect(fromBare.stdout).toContain(`Installation: ${l.repo} (another git checkout)\n`)
    expect(fromBare.stderr).not.toContain('no openspec/ directory')

    const fromDeep = await run(l, join(l.repo, 'src', 'deep'), ['update', '--check'])
    expect(fromDeep.exitCode).toBe(0)
    expect(fromDeep.stdout).toContain(`Installation: ${l.repo}\n`)
    expect(fromDeep.stdout).not.toContain('another git checkout')

    const written = await run(l, l.bare, ['update'])
    expect(written.exitCode).toBe(0)
    expect(written.stdout).toContain(`Installation: ${l.repo} (another git checkout)\n`)
  }, 120_000)

  test('doctor names its installation and settings on two header lines', async () => {
    const l = await shared
    const doctor = await run(l, join(l.repo, 'src', 'deep'), ['doctor'])
    expect(doctor.exitCode).toBe(0)
    expect(doctor.stdout.split('\n').slice(0, 3)).toEqual([
      'cospec doctor',
      `Installation: ${l.repo}`,
      `Settings: project defaults (nothing set in ${l.s.configPath})`,
    ])
    expect(doctor.stdout).toContain('All checks passed.')
  }, 120_000)

  test('no installation anywhere keeps the refusal and the initialized finding', async () => {
    const l = await shared
    const empty = join(l.s.root, 'empty')
    mkdirSync(empty)
    const update = await run(l, empty, ['update', '--check'])
    expect(update.exitCode).toBe(1)
    expect(update.stderr).toBe(
      `cospec: no openspec/ directory at ${realpathSync(empty)} — run 'cospec init' first\n`,
    )
    const doctor = await run(l, empty, ['doctor', '--json'])
    expect(doctor.exitCode).toBe(1)
    const doc = json(doctor.stdout)
    expect(doc.installation).toMatchObject({ path: null, chosenBy: 'none', found: [] })

    // The dry-run refusal is still a document, and carries the same installation key.
    const dry = await run(l, empty, ['update', '--dry-run', '--json'])
    expect(dry.exitCode).toBe(1)
    const failure = json(dry.stdout)
    expect(failure.installation).toMatchObject({ path: null, chosenBy: 'none', found: [] })
    expect(Object.keys(failure).at(-1)).toBe('installation')
  }, 120_000)

  test('update --cwd <missing> keeps the refusal instead of failing to spawn the binary', async () => {
    const l = await shared
    const missing = join(l.s.root, 'does-not-exist')
    const update = await run(l, l.repo, ['update', '--cwd', missing])
    expect(update.exitCode).toBe(1)
    expect(update.stderr).toBe(
      `cospec: no openspec/ directory at ${missing} — run 'cospec init' first\n`,
    )
  }, 120_000)

  test('doctor with a global defaultStore and no local installation names the store', async () => {
    const l = await shared
    const store = join(l.s.root, 'demo-store')
    const setup = await run(l, l.s.root, [
      'store',
      'setup',
      'demo',
      '--path',
      store,
      '--no-init-git',
      '--json',
    ])
    expect(setup.exitCode).toBe(0)
    const set = await run(l, l.s.root, ['config', 'set', 'defaultStore', 'demo'])
    expect(set.exitCode).toBe(0)
    const empty = join(l.s.root, 'no-install')
    mkdirSync(empty)
    const doctor = await run(l, empty, ['doctor', '--json'])
    const doc = json(doctor.stdout)
    expect(doc.root?.path).toBe(realpathSync(store))
    expect(doc.installation).toMatchObject({
      path: realpathSync(store),
      chosenBy: 'store',
      found: [],
    })
    const human = await run(l, empty, ['doctor'])
    expect(human.stdout).toContain(`Installation: ${realpathSync(store)}\n`)
    expect(human.stdout).not.toContain('Installation: none')

    // A bare `openspec/` directory is the fallback installation, but root selection skips it
    // for the store, so the store is still what is checked and named.
    const bare = join(l.s.root, 'bare-openspec')
    mkdirSync(join(bare, 'openspec'), { recursive: true })
    const fromBare = json((await run(l, bare, ['doctor', '--json'])).stdout)
    expect(fromBare.root?.path).toBe(realpathSync(store))
    expect(fromBare.installation).toMatchObject({
      path: realpathSync(store),
      chosenBy: 'store',
      found: [],
    })
    const bareHuman = await run(l, bare, ['doctor'])
    expect(bareHuman.stdout).toContain(`Installation: ${realpathSync(store)}\n`)
  }, 120_000)
})

describe('an explicit path is never walked up from or second-guessed', () => {
  test('update . and update <repo> from a worktree act on that path alone, silently', async () => {
    const l = await layout()
    drift(l.repo)
    drift(l.wt)
    const repoBefore = treeHash(l.repo)
    const wtBefore = treeHash(l.wt)

    const here = await run(l, l.wt, ['update', '.'])
    expect(here.exitCode).toBe(0)
    expect(here.stderr).not.toContain(NOTICE)
    expect(here.stdout).toContain(`Installation: ${l.wt}\n`)
    expect(existsSync(join(l.wt, SIDECAR))).toBe(true)
    expect(treeHash(l.repo)).toEqual(repoBefore)

    rmSync(join(l.wt, SIDECAR))
    expect(treeHash(l.wt)).toEqual(wtBefore)

    const parent = await run(l, l.wt, ['update', l.repo])
    expect(parent.exitCode).toBe(0)
    expect(parent.stderr).not.toContain(NOTICE)
    expect(parent.stdout).toContain(`Installation: ${l.repo}\n`)
    expect(existsSync(join(l.repo, SIDECAR))).toBe(true)
    expect(treeHash(l.wt)).toEqual(wtBefore)
  }, 120_000)

  test('a path with no openspec is refused, never walked up to the parent', async () => {
    const l = await layout()
    const refused = await run(l, l.repo, ['update', './src'])
    expect(refused.exitCode).toBe(1)
    expect(refused.stderr).toBe(
      `cospec: no openspec/ directory at ${join(l.repo, 'src')} — run 'cospec init' first\n`,
    )
    expect(refused.stdout).toBe('')
  }, 120_000)
})

describe('the settings source', () => {
  async function installedProject(config?: object): Promise<Layout> {
    const l = await layout()
    if (config !== undefined) setConfig(l.s, config)
    return l
  }

  test('a global delivery is named by path across update, update --check and doctor', async () => {
    const l = await installedProject()
    setConfig(l.s, { delivery: 'skills' })
    const line = `Settings: machine-global config ${l.s.configPath} (delivery skills)\n`

    const check = await run(l, l.repo, ['update', '--check'])
    expect(check.exitCode).toBe(1)
    expect(check.stdout).toContain(line)
    const checkJson = json((await run(l, l.repo, ['update', '--check', '--json'])).stdout)
    expect(checkJson.installation.settings).toEqual({ source: 'global', config: l.s.configPath })

    const doctor = await run(l, l.repo, ['doctor'])
    expect(doctor.stdout).toContain(line)
    const doctorJson = json((await run(l, l.repo, ['doctor', '--json'])).stdout)
    expect(doctorJson.installation.settings.source).toBe('global')

    expect(installed(l.repo).commands.length).toBeGreaterThan(0)
    const write = await run(l, l.repo, ['update'])
    expect(write.exitCode).toBe(0)
    expect(write.stdout).toContain(line)
    expect(installed(l.repo).commands).toEqual([])
  }, 120_000)

  test('nothing set is project defaults, and a workflows key alone is not a choice', async () => {
    for (const config of [undefined, { workflows: ['apply'] }]) {
      // eslint-disable-next-line no-await-in-loop
      const l = await installedProject(config)
      // eslint-disable-next-line no-await-in-loop
      const check = await run(l, l.repo, ['update', '--check', '--json'])
      expect(check.exitCode).toBe(0)
      expect(json(check.stdout).installation.settings).toEqual({
        source: 'project',
        config: l.s.configPath,
      })
      // eslint-disable-next-line no-await-in-loop
      const human = await run(l, l.repo, ['update', '--check'])
      expect(human.stdout).toContain(
        `Settings: project defaults (nothing set in ${l.s.configPath})\n`,
      )
    }
  }, 120_000)
})

/** The environment a pty child runs under: the sandbox's, with the switches that disable a prompt removed. */
function ptyEnv(s: Sandbox): Record<string, string> {
  const env = { ...envWithoutColorForcing(), ...s.env }
  delete env.CI
  delete env.OPEN_SPEC_INTERACTIVE
  return env
}

describe.skipIf(!ptyAvailable())('the prompt on a terminal', () => {
  const ASK = 'Which installation?'

  async function driftedLayout(): Promise<Layout> {
    const l = await layout()
    drift(l.repo)
    drift(l.wt)
    return l
  }

  const update = (l: Layout, args: string[], key?: string) =>
    ptyRun([process.execPath, CLI_ENTRY, ...args], {
      cwd: l.wt,
      env: ptyEnv(l.s),
      key: key === undefined ? undefined : { after: ASK, send: key },
    })

  test('update: 2 regenerates the parent and leaves the worktree byte-identical', async () => {
    const l = await driftedLayout()
    const repoBefore = treeHash(l.repo)
    const wtBefore = treeHash(l.wt)
    const result = await update(l, ['update'], '2\r')
    expect(result.exitCode).toBe(0)
    const text = terminalText(result.output)
    const first = text.indexOf(`1) ${l.wt}`)
    const second = text.indexOf(`2) ${l.repo}  (another git checkout)`)
    expect(first).toBeGreaterThanOrEqual(0)
    expect(second).toBeGreaterThan(first)
    expect(text).toContain(`Installation: ${l.repo} (another git checkout)`)
    expect(existsSync(join(l.repo, SIDECAR))).toBe(true)
    expect(treeHash(l.wt)).toEqual(wtBefore)
    expect(treeHash(l.repo)).not.toEqual(repoBefore)
  }, 120_000)

  test('update: the default answer acts on the nearest and leaves the parent byte-identical', async () => {
    const l = await driftedLayout()
    const repoBefore = treeHash(l.repo)
    const result = await update(l, ['update'], '\r')
    expect(result.exitCode).toBe(0)
    expect(terminalText(result.output)).toContain(`Installation: ${l.wt}\n`)
    expect(existsSync(join(l.wt, SIDECAR))).toBe(true)
    expect(treeHash(l.repo)).toEqual(repoBefore)
    expect(readdirSync(join(l.repo, '.claude/skills/cospec-propose'))).not.toContain(
      'SKILL.md.cospec-new',
    )
  }, 120_000)

  test('doctor: 2 checks the parent and reports its drift', async () => {
    // Only the parent drifts: a doctor that checked the worktree would report none.
    const l = await layout()
    drift(l.repo)
    const result = await update(l, ['doctor'], '2\r')
    const text = terminalText(result.output)
    expect(text).toContain(`Installation: ${l.repo} (another git checkout)`)
    expect(text).toContain('cospec-propose')
    const nearest = await update(l, ['doctor'], '\r')
    expect(terminalText(nearest.output)).toContain('All checks passed.')
  }, 120_000)

  test('update --check never prompts and names the others on stderr', async () => {
    const l = await driftedLayout()
    const result = await update(l, ['update', '--check'])
    expect(result.exitCode).toBe(1)
    const text = terminalText(result.output)
    expect(text).not.toContain(ASK)
    expect(text).toContain(NOTICE)
    expect(text).toContain(`Installation: ${l.wt}\n`)
  }, 120_000)
})
