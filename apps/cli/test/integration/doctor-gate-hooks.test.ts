// `cospec doctor`'s `gate-hooks` check end to end through the real CLI: hk.pkl
// present, and the pre-commit hook wired the legacy way, through git config
// (hk 2.x with git >= 2.54), through `core.hooksPath`, or not at all, in a main
// checkout and in a linked worktree (issue #97). Config keys are plain
// `git config` writes, so no row depends on the host's git version.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { GIT_REPO_LOCATION_ENV_VARS } from '../../src/core/git-origin.ts'
import { cleanupAll, cospec, entryArgv, mkTempRepo } from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'

afterAll(cleanupAll)

const posix = process.platform !== 'win32'

interface Finding {
  level: string
  check: string
  message: string
}

function sh(cwd: string, args: string[]): void {
  const res = Bun.spawnSync(['git', ...args], { cwd })
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr.toString()}`)
}

// A committed, cospec-shaped repo carrying an hk.pkl, so a linked worktree of
// it is a root doctor accepts too.
function mkGateRepo(): string {
  const dir = mkTempRepo({ git: true })
  mkdirSync(join(dir, 'openspec', 'changes', 'archive'), { recursive: true })
  mkdirSync(join(dir, 'openspec', 'specs'), { recursive: true })
  writeFileSync(join(dir, 'openspec', 'config.yaml'), 'schema: feat\n')
  writeFileSync(join(dir, 'openspec', 'changes', 'archive', '.gitkeep'), '')
  writeFileSync(join(dir, 'openspec', 'specs', '.gitkeep'), '')
  writeFileSync(join(dir, 'hk.pkl'), 'amends "package://example/hk.pkl"\n')
  sh(dir, ['add', '-A'])
  sh(dir, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'init'])
  return dir
}

function configHook(dir: string): void {
  sh(dir, ['config', 'hook.hk-pre-commit.event', 'pre-commit'])
  sh(dir, ['config', 'hook.hk-pre-commit.command', 'true'])
}

function executableHook(hooksDir: string): void {
  mkdirSync(hooksDir, { recursive: true })
  const file = join(hooksDir, 'pre-commit')
  writeFileSync(file, '#!/bin/sh\nexit 0\n')
  chmodSync(file, 0o755)
}

/** POSIX shell single-quoting. */
function quote(arg: string): string {
  return `'${arg.replaceAll("'", `'\\''`)}'`
}

function worktreeOf(dir: string): string {
  const wt = join(realpathSync(mkTempRepo()), 'wt')
  sh(dir, ['worktree', 'add', '-q', '-b', 'side', wt])
  return wt
}

function gateHooksOf(stdout: string): Finding | undefined {
  const parsed = JSON.parse(stdout) as { findings: Finding[] }
  return parsed.findings.find((f) => f.check === 'gate-hooks')
}

async function gateHooks(cwd: string, env?: Record<string, string>): Promise<Finding | undefined> {
  const res = await cospec(['doctor', '--json'], { cwd, env })
  return gateHooksOf(res.stdout)
}

describe('cospec doctor — gate-hooks detection', () => {
  test('hk.pkl and no hooks of any kind still warns', async () => {
    const finding = await gateHooks(mkGateRepo())
    expect(finding?.level).toBe('WARNING')
    expect(finding?.message).toBe('hk.pkl is present but git hooks are not installed')
  }, 30_000)

  test('@regression config-based hooks (empty .git/hooks) raise no finding', async () => {
    const dir = mkGateRepo()
    configHook(dir)
    expect(await gateHooks(dir)).toBeUndefined()
  }, 30_000)

  test('@regression config-based hooks raise no finding in a linked worktree', async () => {
    const dir = mkGateRepo()
    configHook(dir)
    expect(await gateHooks(worktreeOf(dir))).toBeUndefined()
  }, 30_000)

  test.skipIf(!posix)(
    'an executable legacy .git/hooks/pre-commit raises no finding',
    async () => {
      const dir = mkGateRepo()
      executableHook(join(dir, '.git', 'hooks'))
      expect(await gateHooks(dir)).toBeUndefined()
    },
    30_000,
  )

  test.skipIf(!posix)(
    'core.hooksPath holding an executable pre-commit raises no finding',
    async () => {
      const dir = mkGateRepo()
      executableHook(join(dir, 'custom-hooks'))
      sh(dir, ['config', 'core.hooksPath', 'custom-hooks'])
      expect(await gateHooks(dir)).toBeUndefined()
    },
    30_000,
  )
})

// The variables a git hook exports for ITS repository. Doctor runs under another
// repository's hook in practice (hk runs `cospec`), and must read the project it examines
// (change `doctor-hook-env`). Each is set to a path inside the hook's repository.
const WARNING_MESSAGE = 'hk.pkl is present but git hooks are not installed'

function locationEnv(repo: string): Record<string, string> {
  return {
    GIT_DIR: join(repo, '.git'),
    GIT_WORK_TREE: repo,
    GIT_INDEX_FILE: join(repo, '.git', 'index'),
    GIT_OBJECT_DIRECTORY: join(repo, '.git', 'objects'),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: join(repo, '.git', 'objects'),
    GIT_COMMON_DIR: join(repo, '.git'),
  }
}

type Wire = 'config' | 'hooksPath' | 'file'
const WIRES: readonly Wire[] = posix ? ['config', 'hooksPath', 'file'] : ['config']

function wire(dir: string, how: Wire): void {
  if (how === 'config') configHook(dir)
  if (how === 'file') executableHook(join(dir, '.git', 'hooks'))
  if (how === 'hooksPath') {
    executableHook(join(dir, 'custom-hooks'))
    sh(dir, ['config', 'core.hooksPath', join(dir, 'custom-hooks')])
  }
}

describe('cospec doctor — gate-hooks under another repository’s hook environment', () => {
  test('@regression project A has hk.pkl and no hook, B has one: A still warns (GIT_DIR=B)', async () => {
    const a = mkGateRepo()
    const b = mkGateRepo()
    configHook(b)
    const alone = await gateHooks(a)
    const hooked = await gateHooks(a, { GIT_DIR: join(b, '.git') })
    expect(alone?.message).toBe(WARNING_MESSAGE)
    expect(hooked).toEqual(alone)
  }, 30_000)

  test('@regression the mirror: A has a hook, B none: no finding (GIT_DIR=B)', async () => {
    const a = mkGateRepo()
    const b = mkGateRepo()
    configHook(a)
    expect(await gateHooks(a, { GIT_DIR: join(b, '.git') })).toBeUndefined()
  }, 30_000)

  test('@regression the human report carries the same warning', async () => {
    const a = mkGateRepo()
    const b = mkGateRepo()
    configHook(b)
    const plain = await cospec(['doctor'], { cwd: a })
    const hooked = await cospec(['doctor'], { cwd: a, env: locationEnv(b) })
    expect(plain.stdout).toContain(WARNING_MESSAGE)
    expect(hooked.stdout).toContain(WARNING_MESSAGE)
    expect(hooked.exitCode).toBe(plain.exitCode)
    const mirrorA = mkGateRepo()
    configHook(mirrorA)
    const mirror = await cospec(['doctor'], { cwd: mirrorA, env: locationEnv(mkGateRepo()) })
    expect(mirror.stdout).not.toContain(WARNING_MESSAGE)
  }, 60_000)

  for (const key of GIT_REPO_LOCATION_ENV_VARS)
    for (const how of WIRES)
      test(`${key} at a repository wired by ${how}: the project alone decides`, async () => {
        const bare = mkGateRepo()
        const hookedElsewhere = mkGateRepo()
        wire(hookedElsewhere, how)
        const env = { [key]: locationEnv(hookedElsewhere)[key]! }
        expect((await gateHooks(bare, env))?.message).toBe(WARNING_MESSAGE)
        const wired = mkGateRepo()
        wire(wired, how)
        expect(await gateHooks(wired, { [key]: locationEnv(mkGateRepo())[key]! })).toBeUndefined()
      }, 60_000)

  test.skipIf(!posix)(
    'a linked worktree is read through its own common directory, main checkout exported',
    async () => {
      const main = mkGateRepo()
      executableHook(join(main, '.git', 'hooks'))
      const wt = worktreeOf(main)
      expect(
        await gateHooks(wt, { GIT_DIR: join(main, '.git'), GIT_COMMON_DIR: join(main, '.git') }),
      ).toBeUndefined()
      // Another repository's common directory does not hide a missing hook either.
      const bareMain = mkGateRepo()
      const bareWt = worktreeOf(bareMain)
      const elsewhere = mkGateRepo()
      executableHook(join(elsewhere, '.git', 'hooks'))
      expect((await gateHooks(bareWt, { GIT_COMMON_DIR: join(elsewhere, '.git') }))?.message).toBe(
        WARNING_MESSAGE,
      )
    },
    60_000,
  )
})

// The shape a real hook has: the process runs in the hook repository's work tree, with that
// repository's location exported, and names the project it examines with `--cwd`.
describe('cospec doctor --cwd <project> from another repository’s hook', () => {
  test('@regression cwd in the hook repository, its location exported, --cwd names the project', async () => {
    const hook = mkGateRepo()
    configHook(hook)
    const bare = mkGateRepo()
    const alone = await gateHooks(bare)
    expect(alone?.message).toBe(WARNING_MESSAGE)
    const run = async (project: string, json: boolean) =>
      cospec(['doctor', ...(json ? ['--json'] : []), '--cwd', project], {
        cwd: hook,
        env: locationEnv(hook),
      })
    const warned = await run(bare, true)
    expect(gateHooksOf(warned.stdout)).toEqual(alone)
    expect((await run(bare, false)).stdout).toContain(WARNING_MESSAGE)
    // The mirror: the project has a hook, the hook repository has none.
    const wired = mkGateRepo()
    configHook(wired)
    const bareHook = mkGateRepo()
    const quiet = await cospec(['doctor', '--json', '--cwd', wired], {
      cwd: bareHook,
      env: locationEnv(bareHook),
    })
    expect(gateHooksOf(quiet.stdout)).toBeUndefined()
    expect((await run(wired, false)).stdout).not.toContain(WARNING_MESSAGE)
  }, 90_000)

  // `git -c k=v commit` exports GIT_CONFIG_PARAMETERS to the hook it runs; doctor inside it
  // must not read those settings as the project's.
  for (const how of ['hooksPath', 'config'] as const)
    test.skipIf(!posix)(
      `@regression a real \`git -c\` commit hook (${how}) examines the project, not the invoking command's settings`,
      async () => {
        const hookRepo = mkGateRepo()
        const bare = mkGateRepo()
        const out = join(realpathSync(mkTempRepo()), 'doctor.json')
        const doctor = entryArgv(['doctor', '--json', '--cwd', bare]).map(quote).join(' ')
        const hooks = join(hookRepo, 'hk-hooks')
        mkdirSync(hooks, { recursive: true })
        const script = join(hooks, 'pre-commit')
        writeFileSync(
          script,
          `#!/bin/sh\nenv | grep '^GIT_CONFIG_PARAMETERS=' >/dev/null || exit 9\n${doctor} > ${quote(out)}\nexit 0\n`,
        )
        chmodSync(script, 0o755)
        writeFileSync(join(hookRepo, 'change.txt'), 'x\n')
        sh(hookRepo, ['add', 'change.txt'])
        const settings =
          how === 'hooksPath'
            ? ['-c', `core.hooksPath=${hooks}`]
            : ['-c', 'hook.fmt.event=pre-commit', '-c', `hook.fmt.command=${quote(script)}`]
        sh(hookRepo, [
          ...settings,
          '-c',
          'user.email=t@t',
          '-c',
          'user.name=t',
          'commit',
          '-q',
          '-m',
          'x',
        ])
        expect(gateHooksOf(readFileSync(out, 'utf8'))?.message).toBe(WARNING_MESSAGE)
      },
      60_000,
    )
})
