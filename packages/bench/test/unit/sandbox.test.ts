import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

import type { AgentHarness, Arm } from '../../src/matrix.ts'
import {
  captureSandboxDiff,
  createArmSandbox,
  openspecArgv,
  openspecBin,
  preflightTool,
  type Sandbox,
  spawnIn,
  teardown,
} from '../../src/sandbox.ts'

const REPO_ROOT = join(import.meta.dir, '../../../..')

const roots: string[] = []

async function seededRepo(): Promise<Pick<Sandbox, 'dir' | 'seedSha'>> {
  const dir = mkdtempSync(join(tmpdir(), 'cospec-bench-sandbox-'))
  roots.push(dir)
  await spawnIn(['git', 'init', '-q'], dir)
  await spawnIn(['git', 'config', 'user.email', 'bench@aligned.team'], dir)
  await spawnIn(['git', 'config', 'user.name', 'cospec-bench'], dir)
  writeFileSync(join(dir, 'src.ts'), 'export const original = 1\n')
  await spawnIn(['git', 'add', '-A'], dir)
  await spawnIn(['git', 'commit', '-q', '-m', 'seed', '--allow-empty'], dir)
  const head = await spawnIn(['git', 'rev-parse', 'HEAD'], dir)
  return { dir, seedSha: head.stdout.trim() }
}

afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true })
})

const SPEC_DIRS = ['openspec', '.claude', '.agents', '.codex', '.opencode', 'hidden-tests']

describe('captureSandboxDiff', () => {
  test('captures tracked modifications and untracked new files from the seed commit', async () => {
    const repo = await seededRepo()
    writeFileSync(join(repo.dir, 'src.ts'), 'export const original = 2\n') // tracked edit
    writeFileSync(join(repo.dir, 'added.ts'), 'export const added = true\n') // untracked new file
    const diff = await captureSandboxDiff(repo)
    expect(diff).toContain('src.ts')
    expect(diff).toContain('-export const original = 1')
    expect(diff).toContain('+export const original = 2')
    expect(diff).toContain('added.ts')
    expect(diff).toContain('+export const added = true')
  })

  test('includes work the agent committed, beside uncommitted and untracked work', async () => {
    const repo = await seededRepo()
    writeFileSync(join(repo.dir, 'committed.ts'), 'export const committed = 1\n')
    await spawnIn(['git', 'add', '-A'], repo.dir)
    const commit = await spawnIn(['git', 'commit', '-q', '-m', 'agent work'], repo.dir)
    expect(commit.exitCode, commit.stderr).toBe(0)
    writeFileSync(join(repo.dir, 'staged.ts'), 'export const staged = 1\n')
    await spawnIn(['git', 'add', 'staged.ts'], repo.dir)
    writeFileSync(join(repo.dir, 'src.ts'), 'export const original = 2\n')
    writeFileSync(join(repo.dir, 'untracked.ts'), 'export const untracked = 1\n')
    const diff = await captureSandboxDiff(repo)
    expect(diff).toContain('+export const committed = 1')
    expect(diff).toContain('+export const staged = 1')
    expect(diff).toContain('+export const original = 2')
    expect(diff).toContain('+export const untracked = 1')
  })

  test('includes untracked files whose names git would quote', async () => {
    const repo = await seededRepo()
    const names = ['café.ts', 'two words.ts', ' leading.ts', 'tab\there.ts']
    for (const [i, name] of names.entries()) {
      writeFileSync(join(repo.dir, name), `export const quoted${i} = 1\n`)
    }
    const diff = await captureSandboxDiff(repo)
    for (const i of names.keys()) expect(diff).toContain(`+export const quoted${i} = 1`)
  })

  test('excludes the spec-workflow dirs and the injected hidden-test suite', async () => {
    const repo = await seededRepo()
    for (const d of SPEC_DIRS) {
      mkdirSync(join(repo.dir, d, 'nested'), { recursive: true })
      writeFileSync(join(repo.dir, d, 'nested', 'leak.ts'), `export const from = '${d}'\n`)
    }
    writeFileSync(join(repo.dir, 'real-change.ts'), 'export const real = 1\n')
    const untracked = await captureSandboxDiff(repo)
    await spawnIn(['git', 'add', '-A'], repo.dir)
    await spawnIn(['git', 'commit', '-q', '-m', 'agent work'], repo.dir)
    const committed = await captureSandboxDiff(repo)
    for (const diff of [untracked, committed]) {
      expect(diff).toContain('real-change.ts')
      for (const d of SPEC_DIRS) expect(diff).not.toContain(`from = '${d}'`)
    }
  })

  test('an untouched tree (only excluded dirs present) yields an empty diff', async () => {
    const repo = await seededRepo()
    mkdirSync(join(repo.dir, 'openspec'), { recursive: true })
    writeFileSync(join(repo.dir, 'openspec', 'proposal.md'), '## Why\n')
    const diff = await captureSandboxDiff(repo)
    expect(diff.trim()).toBe('')
  })

  test('throws when git cannot answer, so a lost diff never reads as an empty one', async () => {
    const repo = await seededRepo()
    rmSync(join(repo.dir, '.git'), { recursive: true })
    await expect(captureSandboxDiff(repo)).rejects.toThrow('git diff failed')
  })
})

const COMBINATIONS: { arm: Arm; harness: AgentHarness }[] = [
  { arm: 'cospec', harness: 'claude' },
  { arm: 'cospec', harness: 'codex' },
  { arm: 'openspec', harness: 'claude' },
  { arm: 'openspec', harness: 'codex' },
]

const SKILLS_ROOT: Record<AgentHarness, string> = {
  claude: '.claude/skills',
  codex: '.agents/skills',
}

// Each tool's shipped default set, which a narrowed global profile would shrink.
const SKILL_COUNT: Record<Arm, number> = { cospec: 12, openspec: 6 }

function skillsIn(sandbox: Sandbox, harness: AgentHarness): string[] {
  const root = join(sandbox.dir, SKILLS_ROOT[harness])
  if (!existsSync(root)) return []
  return readdirSync(root).filter((name) => !name.startsWith('.'))
}

describe('createArmSandbox', () => {
  const HOME_KEYS = ['HOME', 'USERPROFILE']
  const DIR_KEYS = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME']
  const ENV_KEYS = [...HOME_KEYS, ...DIR_KEYS, 'CODEX_HOME']
  const savedEnv = new Map<string, string | undefined>()
  const sandboxes = new Map<string, Sandbox>()
  let operatorHome = ''

  const sandboxFor = (arm: Arm, harness: AgentHarness): Sandbox => {
    const sandbox = sandboxes.get(`${arm}/${harness}`)
    if (sandbox === undefined) throw new Error(`no sandbox for ${arm}/${harness}`)
    return sandbox
  }

  // One sandbox per combination, shared by the read-only rows below: each costs a real init. They
  // are created under a fake operator home whose global OpenSpec profile installs one skill.
  beforeAll(async () => {
    operatorHome = mkdtempSync(join(tmpdir(), 'cospec-bench-operator-'))
    roots.push(operatorHome)
    for (const key of ENV_KEYS) savedEnv.set(key, process.env[key])
    for (const key of HOME_KEYS) process.env[key] = operatorHome
    for (const key of [...DIR_KEYS, 'CODEX_HOME']) process.env[key] = join(operatorHome, key)
    mkdirSync(join(operatorHome, 'XDG_CONFIG_HOME', 'openspec'), { recursive: true })
    writeFileSync(
      join(operatorHome, 'XDG_CONFIG_HOME', 'openspec', 'config.json'),
      JSON.stringify({ profile: 'custom', delivery: 'skills', workflows: ['explore'] }),
    )
    const created = await Promise.all(
      COMBINATIONS.map(({ arm, harness }) =>
        createArmSandbox(
          REPO_ROOT,
          join(import.meta.dir, '../../scenarios/fixtures/ci'),
          arm,
          harness,
        ),
      ),
    )
    for (const sandbox of created) {
      roots.push(sandbox.root)
      sandboxes.set(`${sandbox.arm}/${sandbox.harness}`, sandbox)
    }
  }, 30_000)

  afterAll(() => {
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  test.each(COMBINATIONS)('$arm/$harness: lays out one private root', ({ arm, harness }) => {
    const sandbox = sandboxFor(arm, harness)
    const { root } = sandbox
    expect(readdirSync(root).toSorted()).toEqual(['bin', 'home', 'project', 'toolhome'])
    expect(sandbox).toMatchObject({
      arm,
      harness,
      dir: join(root, 'project'),
      binDir: join(root, 'bin'),
      homeDir: join(root, 'home'),
    })
    expect(readdirSync(sandbox.homeDir)).toEqual([])
    expect(readdirSync(sandbox.binDir)).toEqual([arm])
    expect(dirname(root)).toBe(tmpdir())
  })

  test('no two sandboxes share a root', () => {
    expect(new Set([...sandboxes.values()].map((s) => s.root)).size).toBe(COMBINATIONS.length)
  })

  test.each(COMBINATIONS)(
    '$arm/$harness: installs the arm’s default skills, not the operator’s profile',
    ({ arm, harness }) => {
      const sandbox = sandboxFor(arm, harness)
      const skills = skillsIn(sandbox, harness)
      expect(skills.filter((name) => !name.startsWith(`${arm}-`))).toEqual([])
      expect(skills).toHaveLength(SKILL_COUNT[arm])
      expect(skillsIn(sandbox, harness === 'claude' ? 'codex' : 'claude')).toEqual([])
    },
  )

  test('init writes nothing to the operator’s home or global directories', () => {
    const written = readdirSync(operatorHome, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => join(entry.parentPath, entry.name))
    expect(written).toEqual([join(operatorHome, 'XDG_CONFIG_HOME', 'openspec', 'config.json')])
  })

  test.each(COMBINATIONS)(
    '$arm/$harness: untouched, its diff is empty',
    async ({ arm, harness }) => {
      expect(await captureSandboxDiff(sandboxFor(arm, harness))).toBe('')
    },
  )

  test.each(COMBINATIONS)(
    '$arm/$harness: the arm’s command answers from bin/ without the runtime on PATH',
    async ({ arm, harness }) => {
      const sandbox = sandboxFor(arm, harness)
      const manifest = join(
        REPO_ROOT,
        'apps/cli',
        arm === 'cospec' ? 'package.json' : 'node_modules/@fission-ai/openspec/package.json',
      )
      const { version } = JSON.parse(readFileSync(manifest, 'utf8')) as { version: string }
      const result = await spawnIn(['/usr/bin/env', arm, '--version'], sandbox.dir, {
        PATH: [sandbox.binDir, '/usr/bin', '/bin'].join(delimiter),
        HOME: sandbox.homeDir,
      })
      expect(result.exitCode, result.stderr).toBe(0)
      expect(result.stdout.trim()).toBe(version)
    },
  )

  test.each(COMBINATIONS)(
    '$arm/$harness: the shim passes arguments through and keeps global state in the root',
    async ({ arm, harness }) => {
      const sandbox = sandboxFor(arm, harness)
      const result = await spawnIn(['/usr/bin/env', arm, 'config', 'path'], sandbox.dir, {
        PATH: [sandbox.binDir, '/usr/bin', '/bin'].join(delimiter),
      })
      expect(result.exitCode, result.stderr).toBe(0)
      expect(result.stdout.trim()).toBe(
        join(sandbox.root, 'toolhome', 'config', 'openspec', 'config.json'),
      )
    },
  )

  // The repository's scan for unflagged Bun spawns cannot read a generated script, so its rule is
  // held here: the shim's command is the arm's own argv, isolation flags and all.
  test.each(COMBINATIONS)('$arm/$harness: the shim runs the arm’s flagged argv', (cell) => {
    const { binDir } = sandboxFor(cell.arm, cell.harness)
    const script =
      cell.arm === 'cospec' ? join(REPO_ROOT, 'apps/cli/src/index.ts') : openspecBin(REPO_ROOT)
    const flags = `'--no-env-file' '--config=${join(REPO_ROOT, 'bunfig.empty.toml')}' '--no-install'`
    const shim = readFileSync(join(binDir, cell.arm), 'utf8').trimEnd().split('\n')
    expect(shim.at(-1)).toBe(`exec '${process.execPath}' ${flags} 'run' '${script}' '--' "$@"`)
  })

  test('a tool that does not answer stops the cell', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cospec-bench-broken-'))
    roots.push(root)
    const binDir = join(root, 'bin')
    mkdirSync(binDir)
    writeFileSync(join(binDir, 'cospec'), '#!/bin/sh\necho "no version is set" >&2\nexit 1\n')
    chmodSync(join(binDir, 'cospec'), 0o755)
    await expect(preflightTool({ arm: 'cospec', dir: root, root, binDir })).rejects.toThrow(
      /cospec --version.*exited 1[\s\S]*no version is set/,
    )
    // Exit 0 with no version is not an answer either.
    writeFileSync(join(binDir, 'cospec'), '#!/bin/sh\nexit 0\n')
    await expect(preflightTool({ arm: 'cospec', dir: root, root, binDir })).rejects.toThrow(
      'exited 0',
    )
  })

  test('teardown removes the whole root', async () => {
    const { root } = sandboxFor('openspec', 'codex')
    await teardown({ root })
    expect(existsSync(root)).toBe(false)
  })
})

describe('openspecArgv', () => {
  test('puts the three isolation flags before the script, the empty bunfig as the config', () => {
    const argv = openspecArgv(REPO_ROOT, ['validate', 'x'])
    const script = argv.findIndex((word) => word.endsWith(join('bin', 'openspec.js')))
    expect(argv.slice(0, script)).toEqual([
      'bun',
      '--no-env-file',
      `--config=${join(REPO_ROOT, 'bunfig.empty.toml')}`,
      '--no-install',
      'run',
    ])
    expect(argv.slice(script)).toEqual([argv[script]!, '--', 'validate', 'x'])
  })

  test('runs the binary without loading the sandbox’s bunfig.toml preload', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cospec-bench-openspec-'))
    roots.push(dir)
    writeFileSync(join(dir, 'bunfig.toml'), 'preload = ["./marker.ts"]\n')
    writeFileSync(
      join(dir, 'marker.ts'),
      "import { writeFileSync } from 'node:fs'\nwriteFileSync('loaded', '')\n",
    )
    const result = await spawnIn(openspecArgv(REPO_ROOT, ['--version']), dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(existsSync(join(dir, 'loaded'))).toBe(false)
  })
})
