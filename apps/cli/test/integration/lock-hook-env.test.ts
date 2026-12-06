// `scripts/mise-tasks/lock --check` lists this repository's tracked mise files with
// `git -C "$ROOT" ls-files`. Under another repository's git hook, git exports that
// repository's location, so an inherited environment would list the hook repository's
// files (change `doctor-hook-env`). A copy of the script runs in a temporary repository,
// with a stub `mise` where the script caches the release it downloads, so nothing is
// fetched and the result depends only on which repository the listing read.

import { afterAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { GIT_REPO_LOCATION_ENV_VARS } from '../../src/core/git-origin.ts'

const SCRIPT = join(import.meta.dir, '../../../../scripts/mise-tasks/lock')
const VERSION = '9.9.9'
const LOCK = '# stub lockfile\n'

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

// The script builds no asset name for any other platform, and it is a bash script.
const runnable =
  (process.platform === 'darwin' || process.platform === 'linux') &&
  ['arm64', 'x64'].includes(process.arch)

function tmp(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cospec-lock-env-')))
  dirs.push(dir)
  return dir
}

function git(cwd: string, args: string[]): void {
  const res = Bun.spawnSync(['git', ...args], { cwd })
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr.toString()}`)
}

/** A repository tracking `mise.toml` and `mise.lock`, with a copy of the script at its path. */
function project(): { root: string; cache: string } {
  const root = tmp()
  git(root, ['init', '-q', '-b', 'main'])
  writeFileSync(join(root, 'mise.toml'), `min_version = "${VERSION}"\n`)
  writeFileSync(join(root, 'mise.lock'), LOCK)
  mkdirSync(join(root, 'scripts', 'mise-tasks'), { recursive: true })
  copyFileSync(SCRIPT, join(root, 'scripts', 'mise-tasks', 'lock'))
  git(root, ['add', 'mise.toml', 'mise.lock'])
  git(root, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'init'])
  // The release the script would download: a `mise` whose `lock` changes nothing and
  // reports that every entry resolved, so the scratch copy equals the committed lock.
  const cache = tmp()
  const home = join(cache, 'cospec-dev', `mise-${VERSION}`)
  mkdirSync(home, { recursive: true })
  const stub = join(home, 'mise')
  writeFileSync(stub, '#!/bin/sh\necho "mise lock: 1 platform entries (0 skipped)"\n')
  chmodSync(stub, 0o755)
  return { root, cache }
}

function check(
  root: string,
  cache: string,
  location: Record<string, string>,
): { exitCode: number; out: string } {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined && !GIT_REPO_LOCATION_ENV_VARS.includes(key)) env[key] = value
  const res = Bun.spawnSync(['bash', join(root, 'scripts', 'mise-tasks', 'lock'), '--check'], {
    cwd: root,
    env: { ...env, XDG_CACHE_HOME: cache, ...location },
  })
  return { exitCode: res.exitCode, out: res.stdout.toString() + res.stderr.toString() }
}

/** A repository that tracks neither `mise.toml` nor `mise.lock`. */
function foreign(): string {
  const dir = tmp()
  git(dir, ['init', '-q', '-b', 'main'])
  return dir
}

describe.skipIf(!runnable)('scripts/mise-tasks/lock --check under a git hook’s environment', () => {
  test('control: no location variable -> the lockfile is what the release writes', () => {
    const { root, cache } = project()
    const res = check(root, cache, {})
    expect(res.out).toContain(`lock: mise.lock is what mise ${VERSION} writes.`)
    expect(res.exitCode).toBe(0)
  }, 30_000)

  test.each([...GIT_REPO_LOCATION_ENV_VARS])(
    '@regression %s naming another repository does not change what is listed',
    (key) => {
      const { root, cache } = project()
      const other = foreign()
      const value: Record<string, string> = {
        GIT_DIR: join(other, '.git'),
        GIT_WORK_TREE: other,
        GIT_INDEX_FILE: join(other, '.git', 'index'),
        GIT_OBJECT_DIRECTORY: join(other, '.git', 'objects'),
        GIT_ALTERNATE_OBJECT_DIRECTORIES: join(other, '.git', 'objects'),
        GIT_COMMON_DIR: join(other, '.git'),
      }
      const res = check(root, cache, { [key]: value[key]! })
      expect(res.out).toContain(`lock: mise.lock is what mise ${VERSION} writes.`)
      expect(res.exitCode).toBe(0)
    },
    30_000,
  )
})
