// `detectPreCommitHook` over real temp repos: config-based hooks, legacy
// file hooks, `core.hooksPath`, linked worktrees, and the failure paths.

import { afterAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

import { detectPreCommitHook } from '../../../src/core/git-hooks.ts'
import { GIT_REPO_LOCATION_ENV_VARS } from '../../../src/core/git-origin.ts'

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

const posix = process.platform !== 'win32'

function sh(cwd: string, args: string[]): void {
  const res = Bun.spawnSync(['git', ...args], { cwd })
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr.toString()}`)
}

function tmp(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cospec-git-hooks-')))
  dirs.push(dir)
  return dir
}

function mkRepo(): string {
  const dir = tmp()
  sh(dir, ['init', '-q', '-b', 'main'])
  sh(dir, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x'])
  return dir
}

function configHook(dir: string, name: string, event: string): void {
  sh(dir, ['config', `hook.${name}.event`, event])
  sh(dir, ['config', `hook.${name}.command`, 'true'])
}

function fileHook(hooksDir: string, mode = 0o755): void {
  mkdirSync(hooksDir, { recursive: true })
  const file = join(hooksDir, 'pre-commit')
  writeFileSync(file, '#!/bin/sh\nexit 0\n')
  chmodSync(file, mode)
}

function worktreeOf(dir: string): string {
  const wt = join(tmp(), 'wt')
  sh(dir, ['worktree', 'add', '-q', '-b', 'side', wt])
  return wt
}

describe('detectPreCommitHook', () => {
  test('no hooks of any kind -> not installed', () => {
    expect(detectPreCommitHook(mkRepo())).toEqual({ installed: false })
  })

  test('config hook on the pre-commit event -> installed via config', () => {
    const dir = mkRepo()
    configHook(dir, 'hk-pre-commit', 'pre-commit')
    expect(detectPreCommitHook(dir)).toEqual({ installed: true, via: 'config' })
  })

  test('config hook whose name contains a space -> installed via config', () => {
    const dir = mkRepo()
    configHook(dir, 'my hook', 'pre-commit')
    expect(detectPreCommitHook(dir)).toEqual({ installed: true, via: 'config' })
  })

  test('config hook on another event only -> not installed', () => {
    const dir = mkRepo()
    configHook(dir, 'hk-pre-push', 'pre-push')
    expect(detectPreCommitHook(dir)).toEqual({ installed: false })
  })

  test.skipIf(!posix)('executable legacy hook -> installed via file', () => {
    const dir = mkRepo()
    fileHook(join(dir, '.git', 'hooks'))
    expect(detectPreCommitHook(dir)).toEqual({ installed: true, via: 'file' })
  })

  test.skipIf(!posix)('non-executable legacy hook -> not installed', () => {
    const dir = mkRepo()
    fileHook(join(dir, '.git', 'hooks'), 0o644)
    expect(detectPreCommitHook(dir)).toEqual({ installed: false })
  })

  test.skipIf(!posix)('core.hooksPath holding an executable hook -> installed via file', () => {
    const dir = mkRepo()
    fileHook(join(dir, 'custom-hooks'))
    sh(dir, ['config', 'core.hooksPath', 'custom-hooks'])
    expect(detectPreCommitHook(dir)).toEqual({ installed: true, via: 'file' })
  })

  test.skipIf(!posix)('.git/hooks is ignored when core.hooksPath points elsewhere', () => {
    const dir = mkRepo()
    fileHook(join(dir, '.git', 'hooks'))
    mkdirSync(join(dir, 'empty-hooks'))
    sh(dir, ['config', 'core.hooksPath', 'empty-hooks'])
    expect(detectPreCommitHook(dir)).toEqual({ installed: false })
  })

  test('linked worktree sees the shared config hook', () => {
    const dir = mkRepo()
    configHook(dir, 'hk-pre-commit', 'pre-commit')
    expect(detectPreCommitHook(worktreeOf(dir))).toEqual({ installed: true, via: 'config' })
  })

  test.skipIf(!posix)('linked worktree shares the main hooks dir', () => {
    const dir = mkRepo()
    fileHook(join(dir, '.git', 'hooks'))
    expect(detectPreCommitHook(worktreeOf(dir))).toEqual({ installed: true, via: 'file' })
  })

  test('linked worktree with no hooks -> not installed', () => {
    expect(detectPreCommitHook(worktreeOf(mkRepo()))).toEqual({ installed: false })
  })

  test.skipIf(!posix)('git absent (empty PATH) -> legacy file check', () => {
    const dir = mkRepo()
    expect(detectPreCommitHook(dir, { PATH: '' })).toEqual({ installed: false })
    fileHook(join(dir, '.git', 'hooks'))
    expect(detectPreCommitHook(dir, { PATH: '' })).toEqual({ installed: true, via: 'file' })
  })

  test('a broken .git -> error result carrying the git exit status', () => {
    const dir = tmp()
    writeFileSync(join(dir, '.git'), 'not a gitdir pointer\n')
    const state = detectPreCommitHook(dir, {
      ...process.env,
      GIT_CEILING_DIRECTORIES: dirname(dir),
    })
    expect(state).toHaveProperty('error')
    expect((state as { error: string }).error).toMatch(/^git config exited \d+/)
  })
})

// A hook exports the hook repository's location; the probe must read the project at `cwd`
// whatever the environment says (change `doctor-hook-env`).

/** Where each location variable points when it names repository `repo`. */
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

/** `process.env` without git's location variables and with no ambient git configuration. */
function baseEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1' }
  for (const key of GIT_REPO_LOCATION_ENV_VARS) delete env[key]
  return env
}

/**
 * A `git` first on a PATH that records the environment of every run, then runs the real
 * one. `runs()` lists the recorded environments in spawn order.
 */
function recordingGit(): { path: string; runs: () => Record<string, string>[] } {
  const real = Bun.which('git')!
  const record = tmp()
  const bin = tmp()
  const wrapper = join(bin, 'git')
  writeFileSync(
    wrapper,
    `#!/bin/sh\nenv > "${record}/$(ls "${record}" | wc -l | tr -d ' ').env"\nexec "${real}" "$@"\n`,
  )
  chmodSync(wrapper, 0o755)
  return {
    path: `${bin}${delimiter}${process.env['PATH']}`,
    runs: () =>
      readdirSync(record)
        .toSorted((x, y) => Number.parseInt(x, 10) - Number.parseInt(y, 10))
        .map((name) =>
          Object.fromEntries(
            readFileSync(join(record, name), 'utf8')
              .split('\n')
              .filter((l) => l.includes('='))
              .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
          ),
        ),
  }
}

type Layout = 'main' | 'linked'
type HookKind = 'config' | 'hooksPath' | 'file'

/** A repository (or a linked worktree of one) wired, or not, with a pre-commit hook. */
function project(layout: Layout, kind: HookKind | undefined): { cwd: string; repo: string } {
  const repo = mkRepo()
  if (kind === 'config') configHook(repo, 'hk-pre-commit', 'pre-commit')
  if (kind === 'file') fileHook(join(repo, '.git', 'hooks'))
  if (kind === 'hooksPath') {
    fileHook(join(repo, 'custom-hooks'))
    sh(repo, ['config', 'core.hooksPath', join(repo, 'custom-hooks')])
  }
  return { cwd: layout === 'main' ? repo : worktreeOf(repo), repo }
}

const LAYOUTS: readonly Layout[] = ['main', 'linked']
const KINDS: readonly HookKind[] = posix ? ['config', 'hooksPath', 'file'] : ['config']

describe('detectPreCommitHook under another repository’s hook environment', () => {
  test.skipIf(!posix)('no spawned git sees a location variable, whatever env is passed', () => {
    const recorder = recordingGit()
    const other = mkRepo()
    const dir = mkRepo()
    configHook(dir, 'hk-pre-commit', 'pre-commit')
    const extra = { HOME: tmp(), GIT_CONFIG_COUNT: '0', GIT_CONFIG_GLOBAL: '/dev/null' }
    // Passed explicitly: every variable present.
    expect(
      detectPreCommitHook(dir, {
        ...baseEnv(),
        ...locationEnv(other),
        ...extra,
        PATH: recorder.path,
      }),
    ).toEqual({ installed: true, via: 'config' })
    // Omitted: the process's own environment, with every variable present.
    const saved = { ...process.env }
    try {
      Object.assign(process.env, locationEnv(other), { PATH: recorder.path })
      expect(detectPreCommitHook(dir)).toEqual({ installed: true, via: 'config' })
    } finally {
      for (const key of Object.keys(process.env)) delete process.env[key]
      Object.assign(process.env, saved)
    }
    const runs = recorder.runs()
    expect(runs.length).toBe(2) // a config hook answers the first question: one spawn per call
    for (const run of runs)
      for (const key of GIT_REPO_LOCATION_ENV_VARS) expect(run[key]).toBeUndefined()
    // Not location variables: they still reach git (the first call is the explicit one).
    expect(runs[0]?.['HOME']).toBe(extra.HOME)
    expect(runs[0]?.['GIT_CONFIG_COUNT']).toBe('0')
    expect(runs[0]?.['GIT_CONFIG_GLOBAL']).toBe('/dev/null')
  })

  test.skipIf(!posix)('both git calls of a project with no config hook are clean', () => {
    const recorder = recordingGit()
    const dir = mkRepo()
    const state = detectPreCommitHook(dir, {
      ...baseEnv(),
      ...locationEnv(mkRepo()),
      PATH: recorder.path,
    })
    expect(state).toEqual({ installed: false })
    const runs = recorder.runs()
    expect(runs.length).toBe(2)
    for (const run of runs)
      for (const key of GIT_REPO_LOCATION_ENV_VARS) expect(run[key]).toBeUndefined()
  })

  // `git -c k=v <command>` (a hook is a child of one) exports `GIT_CONFIG_PARAMETERS` to the
  // hook: it is the invoking git's own configuration, not the project's. `GIT_CONFIG_COUNT` and
  // `_KEY_<n>`/`_VALUE_<n>` are what a person sets, so they keep applying.
  test.skipIf(!posix)(
    'GIT_CONFIG_PARAMETERS and GIT_CONFIG are removed; GIT_CONFIG_COUNT stays',
    () => {
      const recorder = recordingGit()
      const dir = mkRepo()
      detectPreCommitHook(dir, {
        ...baseEnv(),
        GIT_CONFIG_PARAMETERS: "'core.hooksPath'='/nowhere'",
        GIT_CONFIG: join(tmp(), 'nowhere.cfg'),
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'core.abbrev',
        GIT_CONFIG_VALUE_0: '9',
        PATH: recorder.path,
      })
      const runs = recorder.runs()
      expect(runs.length).toBe(2)
      for (const run of runs) {
        expect(run['GIT_CONFIG_PARAMETERS']).toBeUndefined()
        expect(run['GIT_CONFIG']).toBeUndefined()
        expect(run['GIT_CONFIG_COUNT']).toBe('1')
        expect(run['GIT_CONFIG_KEY_0']).toBe('core.abbrev')
        expect(run['GIT_CONFIG_VALUE_0']).toBe('9')
      }
    },
  )

  for (const layout of LAYOUTS) {
    test(`${layout} checkout: a hook the invoking git's -c supplies does not count`, () => {
      const hooked = tmp()
      fileHook(hooked)
      const configOnly = [
        "'hook.fmt.event'='pre-commit' 'hook.fmt.command'='true'",
        `'core.hooksPath'='${hooked}'`,
      ]
      for (const parameters of configOnly) {
        if (!posix && parameters.includes('hooksPath')) continue
        const target = project(layout, undefined)
        expect(
          detectPreCommitHook(target.cwd, { ...baseEnv(), GIT_CONFIG_PARAMETERS: parameters }),
        ).toEqual({ installed: false })
      }
    })

    test(`${layout} checkout: a hooksPath the invoking git's -c supplies does not hide the project's hook`, () => {
      const target = project(layout, posix ? 'file' : 'config')
      const empty = tmp()
      expect(
        detectPreCommitHook(target.cwd, {
          ...baseEnv(),
          GIT_CONFIG_PARAMETERS: `'core.hooksPath'='${empty}'`,
        }),
      ).toEqual({ installed: true, via: posix ? 'file' : 'config' })
    })
  }

  // `git config` reads only `GIT_CONFIG`'s file when it is set, ignoring the project's own.
  test('GIT_CONFIG naming a file does not replace the project’s config', () => {
    const file = join(tmp(), 'other.cfg')
    writeFileSync(file, '[hook "fmt"]\n\tevent = pre-commit\n\tcommand = true\n')
    expect(detectPreCommitHook(mkRepo(), { ...baseEnv(), GIT_CONFIG: file })).toEqual({
      installed: false,
    })
    const wired = mkRepo()
    configHook(wired, 'hk-pre-commit', 'pre-commit')
    const empty = join(tmp(), 'empty.cfg')
    writeFileSync(empty, '')
    expect(detectPreCommitHook(wired, { ...baseEnv(), GIT_CONFIG: empty })).toEqual({
      installed: true,
      via: 'config',
    })
  })

  test('the caller’s env object is not edited', () => {
    const dir = mkRepo()
    const env: NodeJS.ProcessEnv = {
      ...baseEnv(),
      ...locationEnv(mkRepo()),
      GIT_CONFIG_PARAMETERS: "'core.abbrev'='9'",
      GIT_CONFIG: '/nowhere.cfg',
    }
    const before = { ...env }
    detectPreCommitHook(dir, env)
    expect(env).toEqual(before)
    for (const key of GIT_REPO_LOCATION_ENV_VARS) expect(env[key]).toBeDefined()
    expect(env['GIT_CONFIG_PARAMETERS']).toBeDefined()
    expect(env['GIT_CONFIG']).toBeDefined()
  })

  for (const key of GIT_REPO_LOCATION_ENV_VARS)
    for (const layout of LAYOUTS)
      for (const kind of KINDS) {
        const label = `${key} at another repository, ${layout} checkout, ${kind} hook`
        test(`${label}: a hook only in the other repository does not count`, () => {
          const target = project(layout, undefined)
          const other = project('main', kind)
          expect(
            detectPreCommitHook(target.cwd, { ...baseEnv(), [key]: locationEnv(other.repo)[key]! }),
          ).toEqual({ installed: false })
        })

        test(`${label}: a hook only in the project still counts`, () => {
          const target = project(layout, kind)
          const other = project('main', undefined)
          expect(
            detectPreCommitHook(target.cwd, { ...baseEnv(), [key]: locationEnv(other.repo)[key]! }),
          ).toEqual({ installed: true, via: kind === 'config' ? 'config' : 'file' })
        })
      }

  test('all six variables at another repository at once, both ways', () => {
    for (const kind of KINDS) {
      const hooked = project('main', kind)
      const bare = project('main', undefined)
      expect(detectPreCommitHook(bare.cwd, { ...baseEnv(), ...locationEnv(hooked.repo) })).toEqual({
        installed: false,
      })
      expect(detectPreCommitHook(hooked.cwd, { ...baseEnv(), ...locationEnv(bare.repo) })).toEqual({
        installed: true,
        via: kind === 'config' ? 'config' : 'file',
      })
    }
  })

  test('a linked worktree is read through its own common directory, not the exported one', () => {
    for (const kind of KINDS) {
      const hooked = project('linked', kind)
      const bare = project('linked', undefined)
      // What a hook run from the other repository's own checkout exports.
      const hookedExport = { ...locationEnv(hooked.repo), GIT_DIR: join(hooked.repo, '.git') }
      const bareExport = { ...locationEnv(bare.repo), GIT_DIR: join(bare.repo, '.git') }
      expect(detectPreCommitHook(bare.cwd, { ...baseEnv(), ...hookedExport })).toEqual({
        installed: false,
      })
      expect(detectPreCommitHook(hooked.cwd, { ...baseEnv(), ...bareExport })).toEqual({
        installed: true,
        via: kind === 'config' ? 'config' : 'file',
      })
    }
  })
})
