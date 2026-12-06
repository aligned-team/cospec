// Is a pre-commit hook wired in this git work tree? Asks git, so linked
// worktrees (`.git` is a file), `core.hooksPath` and config-based hooks
// (`hook.<name>.event`, git >= 2.54) resolve as git itself resolves them.
// Uses node:child_process, never Bun.spawn, so it runs under Node as well.
//
// It reads the project at `cwd`, never the repository a git hook exported. Under another
// repository's hook, git hands cospec that repository's `GIT_DIR`, `GIT_COMMON_DIR` and the
// rest, which override where `git config` and `git rev-parse --git-path` look, so every
// git call here runs without them (`envWithoutGitRepoLocation`, whichever environment the
// caller gives: it chooses `PATH` and the like, never which repository is read).
//
// Two config-source variables go too: `GIT_CONFIG_PARAMETERS`, which git exports to a hook
// when the invoking command was `git -c k=v ...` (that invocation's settings, a
// `core.hooksPath` or a `hook.<name>.event` among them, which git would apply to every call
// here), and the legacy `GIT_CONFIG`, which makes `git config` read one file instead of the
// project's. Neither is a location variable, so the shared helper keeps them; this probe is
// the one reader that must not see them. `GIT_CONFIG_COUNT` with `_KEY_<n>`/`_VALUE_<n>`,
// `GIT_CONFIG_GLOBAL` and the like are what a person sets (`safe.directory`, say) and pass.

import { spawnSync } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { join, resolve } from 'node:path'

import { envWithoutGitRepoLocation } from './git-origin.ts'

export type GitHooksState =
  | { installed: true; via: 'config' | 'file' }
  | { installed: false }
  | { error: string }

const EXPECTED_ACCESS_ERRORS = new Set(['ENOENT', 'EACCES', 'ENOTDIR'])

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== undefined && EXPECTED_ACCESS_ERRORS.has(code)) return false
    throw error
  }
}

const CONFIG_SOURCE_ENV_VARS = ['GIT_CONFIG_PARAMETERS', 'GIT_CONFIG'] as const

function envForProject(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean = envWithoutGitRepoLocation(env)
  for (const key of CONFIG_SOURCE_ENV_VARS) delete clean[key]
  return clean
}

interface GitRun {
  status: number
  stdout: string
  stderr: string
}

// `undefined` means git is not installed; any other spawn failure propagates.
function git(cwd: string, args: string[], env: NodeJS.ProcessEnv | undefined): GitRun | undefined {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: envForProject(env ?? process.env),
  })
  if (result.error !== undefined) {
    if ((result.error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw result.error
  }
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr }
}

function failure(what: string, run: GitRun): { error: string } {
  const detail = run.stderr.trim().split('\n')[0] ?? ''
  return { error: `${what} exited ${run.status}${detail === '' ? '' : `: ${detail}`}` }
}

export function detectPreCommitHook(cwd: string, env?: NodeJS.ProcessEnv): GitHooksState {
  const config = git(cwd, ['config', '-z', '--get-regexp', '^hook\\..*\\.event$'], env)
  if (config === undefined) {
    return isExecutable(join(cwd, '.git', 'hooks', 'pre-commit'))
      ? { installed: true, via: 'file' }
      : { installed: false }
  }
  // Status 1 is git's "no key matched": the expected no-config-hooks answer.
  if (config.status !== 0 && config.status !== 1) return failure('git config', config)
  // `-z` records are `key\nvalue\0`: a subsection name may hold spaces, so the
  // value is whatever follows the first newline, never a whitespace token.
  const viaConfig = config.stdout
    .split('\0')
    .some((record) => record.slice(record.indexOf('\n') + 1) === 'pre-commit')
  if (viaConfig) return { installed: true, via: 'config' }

  const path = git(cwd, ['rev-parse', '--git-path', 'hooks/pre-commit'], env)
  if (path === undefined) return { error: 'git disappeared between calls' }
  if (path.status !== 0) return failure('git rev-parse', path)
  return isExecutable(resolve(cwd, path.stdout.trim()))
    ? { installed: true, via: 'file' }
    : { installed: false }
}
