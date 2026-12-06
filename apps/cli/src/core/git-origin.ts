// The origin probe behind the no-root store suggestion (change `store-suggestion`).
// A port of the pinned OpenSpec dist's `core/store/git.js` (`GIT_EXEC_OPTIONS`,
// `GIT_REPO_LOCATION_ENV_VARS`, `envWithoutGitRepoLocation`, `gitOriginUrl`,
// `repoNameFromGitUrl`, `isProbeResourceFailure`), `core/id.js` (`toKebabCase`,
// `isKebabId`) and `core/root-selection.js` (`suggestStoreFromGitRemote`), ported at
// 1.17.0. `test/unit/core/git-origin.test.ts` compares each with the dist's own.
//
// It spawns git through `node:child_process`, never `Bun.spawn` (the CLI also runs
// under Node) and never the wrapped binary's readdir-preload path. The probe reads
// local git config only. It removes the repository-location variables a git hook
// exports, so a run inside another repository's hook still reads the target
// directory's `origin`. `check-commit` reads the hook's own index, so it needs them;
// no other git spawn goes through this module.

import { execFile } from 'node:child_process'
import { delimiter, isAbsolute, resolve } from 'node:path'
import { promisify } from 'node:util'

import { KEBAB_ID } from './kebab-id.ts'

/**
 * Bounds the probe, so a wedged mount or a credential prompt cannot hang a command.
 * A probe writes nothing, so a hard kill is safe.
 */
export const GIT_EXEC_OPTIONS = {
  encoding: 'utf8',
  timeout: 15_000,
  killSignal: 'SIGKILL',
  maxBuffer: 16 * 1024 * 1024,
} as const

export type GitExecBounds = {
  encoding: 'utf8'
  timeout: number
  killSignal: NodeJS.Signals
  maxBuffer: number
}

/** Variables that point git at a repository other than the one `-C` names. */
export const GIT_REPO_LOCATION_ENV_VARS: readonly string[] = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
]

/** A copy of `env` without {@link GIT_REPO_LOCATION_ENV_VARS}; `env` is never edited. */
export function envWithoutGitRepoLocation(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean = { ...env }
  for (const key of GIT_REPO_LOCATION_ENV_VARS) delete clean[key]
  return clean
}

/**
 * The repository name of an origin URL, with no host and no `.git` suffix: the last
 * path segment of `scheme://host/...` and of scp-like `[user@]host:path`, or null.
 */
export function repoNameFromGitUrl(url: string): string | null {
  const cleaned = url.trim().replace(/\.git\/?$/i, '')
  let path: string | null = null
  // The `://` is required, so scp-like `git@host:user/repo` never matches here.
  const urlLike = /^[a-z][a-z0-9+.-]*:\/\/[^/]+(?:\/(.*))?$/i.exec(cleaned)
  if (urlLike) path = urlLike[1] ?? null
  else {
    const scpLike = /^(?:[\w.-]+@)?[\w.-]+:(.+)$/.exec(cleaned)
    path = scpLike ? (scpLike[1] ?? null) : null
  }
  if (!path) return null
  const segments = path.split('/').filter(Boolean)
  const last = segments.at(-1)
  return last && last !== '.' && last !== '..' ? last : null
}

/** Best-effort fold of a name into the kebab grammar; the result is only a candidate. */
export function toKebabCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
}

const execFileAsync = promisify(execFile)

interface ExecFailure {
  code?: unknown
  killed?: unknown
  signal?: unknown
}

/** The probe hit its timeout or its output limit, rather than getting an ordinary git answer. */
function isProbeResourceFailure(error: ExecFailure): boolean {
  return (
    error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ||
    error.code === 'ETIMEDOUT' ||
    (error.killed === true && error.signal === 'SIGKILL')
  )
}

// The errors `execvp`'s PATH search moves past (libuv's, which Node uses, and musl's):
// any other failure of an entry's `git` ends the search with that failure.
const SEARCH_CONTINUES = new Set(['ENOENT', 'ENOTDIR', 'EACCES'])

// What `execvp` searches when the environment has no PATH.
const DEFAULT_PATH = '/usr/bin:/bin'

type ExecResult = { stdout: string }

// libuv's `PATH_MAX` for the search below: it skips an entry at least this long (or as
// long as the whole PATH), where a shorter entry whose `git` path is too long fails.
const PATH_MAX = process.platform === 'darwin' || process.platform.endsWith('bsd') ? 1024 : 4096

/**
 * What a shell's `cd` would have done before the binary started, as far as the probe's
 * child can see it.
 */
export interface ProbeShell {
  /**
   * The `PWD` a shell sets for `cd <path>`: the path as given, made absolute lexically
   * (never resolved through a link). Omitted when cospec runs in the directory it was
   * started in, where the child inherits `PWD` unchanged, as the binary's child does.
   */
  pwd?: string
  /**
   * Whether a degraded probe's `OpenSpecGitProbeWarning` is emitted (the default). The
   * binary's reaches stderr only on the commands whose failure path ends the process
   * naturally (see `rootFailureReachesWarning` in `root.ts`).
   */
  emitWarning?: boolean
}

/**
 * The environment the pinned binary's git has when the binary is run the way cospec was:
 * the process environment without the repository-location variables. `PWD` is the
 * process's own unless `shellPwd` says a `cd` happened (`--cwd <path>`), when it is the
 * path that `cd` would have set, so a `includeIf "gitdir:<link>/"` rule matches for
 * `cospec --cwd <link>` as it does for `cd <link> && openspec`. Every other variable is
 * the process's own, as the binary passes its own on: `PATH` as given, `HOME`, `OLDPWD`
 * (a shell's `cd` would set it from a directory this process cannot know),
 * `GIT_CONFIG_*` and the rest of git's configuration variables. Nothing from the
 * invocation directory is in it: the runtime loads no `.env` there (`core/bun-isolation.ts`
 * and the compile flags), so the environment is the invoking shell's.
 */
function probeEnv(shellPwd: string | undefined): NodeJS.ProcessEnv {
  const env = envWithoutGitRepoLocation(process.env)
  if (process.platform !== 'win32' && shellPwd !== undefined) env['PWD'] = shellPwd
  return env
}

/**
 * Runs `git` the way `execvp` finds it (the search Node, and so the pinned binary,
 * uses): each PATH entry's `git` in turn, moving on only after ENOENT, ENOTDIR and
 * EACCES, and skipping an entry too long for libuv. The binary runs in the directory it
 * probes, so the child starts there (`cwd`), and a relative entry, an empty one and `.`
 * all mean `dir`'s, never this process's current directory (`--cwd` runs as if invoked
 * from the target, and the invocation directory's `git` is a file the binary never
 * runs). The same goes for a PATH search the started git makes itself: a wrapper that
 * re-executes `git`, or a `#!/usr/bin/env` shebang, searches from the child's working
 * directory, which is `dir`. Bun's own search differs both ways (it stops at a shim
 * whose interpreter is missing or not executable, and walks past a symlink loop), so on
 * POSIX the search is made here, on both runtimes, one candidate at a time; Windows
 * keeps the runtime's own lookup, which also starts from the child's `cwd`.
 */
async function execGit(
  dir: string,
  args: readonly string[],
  options: GitExecBounds & { env: NodeJS.ProcessEnv },
): Promise<ExecResult> {
  const base = resolve(dir)
  const spawnOptions = { ...options, cwd: base }
  if (process.platform === 'win32') return await execFileAsync('git', [...args], spawnOptions)
  const path = options.env['PATH'] ?? DEFAULT_PATH
  let missing: unknown
  for (const entry of path.split(delimiter)) {
    if (entry.length >= Math.min(path.length + 1, PATH_MAX)) continue
    // Concatenated, never `join`ed: the kernel reads `..` and links as it would from `dir`.
    const folder = isAbsolute(entry) ? entry : `${base}/${entry === '' ? '.' : entry}`
    try {
      // oxlint-disable-next-line no-await-in-loop -- the search is ordered: one entry at a time
      return await execFileAsync(`${folder}/git`, [...args], spawnOptions)
    } catch (error) {
      const code = (error as ExecFailure | null)?.code
      if (typeof code !== 'string' || !SEARCH_CONTINUES.has(code)) throw error
      missing = error
    }
  }
  throw missing ?? Object.assign(new Error('git not found on PATH'), { code: 'ENOENT' })
}

/**
 * The configured `origin` URL of the repository containing `dir`, from local git
 * config (never a network touch), or null. Every failure of the probe means "no
 * suggestion": no git, no repository, no origin, a git that cannot be started for any
 * reason, one ended by a signal, and a probe that hit its bounds. This is upstream's
 * `gitProbe`, which answers null for every error, so the pinned binary is the oracle
 * and the null is not a swallowed error: a spawn failure on an unusual errno (a PATH
 * entry too long for the filesystem, say) must not turn a command the binary answers
 * into a crash. The catch covers only the probe's spawn. Only a bounds hit speaks
 * (upstream's `OpenSpecGitProbeWarning`).
 */
export async function gitOriginUrl(
  dir: string,
  bounds: GitExecBounds = GIT_EXEC_OPTIONS,
  shell: ProbeShell = {},
): Promise<string | null> {
  const args = ['remote', 'get-url', 'origin']
  let stdout: string
  try {
    const result = await execGit(dir, ['-C', dir, ...args], {
      ...bounds,
      env: probeEnv(shell.pwd),
    })
    stdout = result.stdout
  } catch (error) {
    if (
      shell.emitWarning !== false &&
      typeof error === 'object' &&
      error !== null &&
      isProbeResourceFailure(error)
    )
      process.emitWarning(
        `git ${args.join(' ')} did not complete in ${dir}; store Git facts are unavailable for this run.`,
        'OpenSpecGitProbeWarning',
      )
    return null
  }
  const url = stdout.trim()
  return url === '' ? null : url
}

/**
 * The registered store whose id is the kebab-cased repository name of `dir`'s
 * `origin`, or null. A suggestion only: a basename is not authority to select a
 * store, because `company-a/api` and `company-b/api` both match one called `api`.
 */
export async function suggestStoreFromGitRemote(
  dir: string,
  registeredIds: readonly string[],
  shell: ProbeShell = {},
): Promise<string | null> {
  const url = await gitOriginUrl(dir, GIT_EXEC_OPTIONS, shell)
  if (!url) return null
  const repoName = repoNameFromGitUrl(url)
  if (!repoName) return null
  const candidate = toKebabCase(repoName)
  if (!candidate || !KEBAB_ID.test(candidate)) return null
  return registeredIds.includes(candidate) ? candidate : null
}
