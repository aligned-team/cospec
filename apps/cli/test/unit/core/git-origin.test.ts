// The origin probe behind the no-root store suggestion (change `store-suggestion`,
// ledger 1.5 and 3.3): `repoNameFromGitUrl`, `toKebabCase`,
// `envWithoutGitRepoLocation`, `gitOriginUrl` and `suggestStoreFromGitRemote` in
// `core/git-origin.ts`, ported from the pinned dist's `core/store/git.js` and
// `core/id.js`. Wherever the pinned binary exports the same function the rows
// compare cospec's answer with the dist's own, so a future divergence fails here
// instead of hiding behind a hand-typed table; upstream's own
// `git-repo-name.test.ts` tables are the first rows of each group.

import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import {
  envWithoutGitRepoLocation,
  GIT_EXEC_OPTIONS,
  GIT_REPO_LOCATION_ENV_VARS,
  gitOriginUrl,
  type ProbeShell,
  repoNameFromGitUrl,
  suggestStoreFromGitRemote,
  toKebabCase,
} from '../../../src/core/git-origin.ts'
import { openspecPackageDir } from '../../fixtures/openspec-package.ts'

// The pinned binary's own helpers, read from its dist.
const upstreamGit = (await import(join(openspecPackageDir(), 'dist/core/store/git.js'))) as {
  GIT_EXEC_OPTIONS: Record<string, unknown>
  GIT_REPO_LOCATION_ENV_VARS: readonly string[]
  envWithoutGitRepoLocation: (env?: NodeJS.ProcessEnv) => NodeJS.ProcessEnv
  gitOriginUrl: (dir: string) => Promise<string | null>
  repoNameFromGitUrl: (url: string) => string | null
}
const upstreamId = (await import(join(openspecPackageDir(), 'dist/core/id.js'))) as {
  isKebabId: (id: string) => boolean
  toKebabCase: (value: string) => string
}

const KEBAB_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const posix = process.platform !== 'win32'

const temps: string[] = []
function tmp(prefix = 'cospec-git-origin-'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  temps.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** `git init` in a fresh directory, with `origin` added when `origin` is not null. */
function gitRepo(origin: string | null, name = 'repo'): string {
  const dir = join(tmp(), name)
  mkdirSync(dir, { recursive: true })
  const env = envWithoutGitRepoLocation({ ...process.env })
  const run = (args: string[]): void => {
    const res = Bun.spawnSync(['git', ...args], { cwd: dir, env })
    if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr.toString()}`)
  }
  run(['init', '-q'])
  if (origin !== null) run(['remote', 'add', 'origin', origin])
  return dir
}

/** A directory holding a `git` script, for `PATH`; `log` records each call's args and GIT_* env. */
function fakeGit(script: string): { binDir: string; log: string } {
  const binDir = tmp('cospec-fake-git-')
  const log = join(binDir, 'calls.log')
  const file = join(binDir, 'git')
  writeFileSync(
    file,
    `#!/bin/sh\n{ echo "ARGS: $*"; env | grep '^GIT_' | sort; } >> '${log}'\n${script}\n`,
  )
  chmodSync(file, 0o755)
  return { binDir, log }
}

const savedEnv = new Map<string, string | undefined>()
function setEnv(key: string, value: string | undefined): void {
  if (!savedEnv.has(key)) savedEnv.set(key, process.env[key])
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}
afterEach(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  savedEnv.clear()
})

/** `PATH` with `binDir` first. */
const withFirstOnPath = (binDir: string): void =>
  setEnv('PATH', `${binDir}${delimiter}${process.env['PATH'] ?? ''}`)

describe('repoNameFromGitUrl', () => {
  // Upstream's test/core/store/git-repo-name.test.ts, verbatim.
  const table: readonly [string, string][] = [
    ['git@github.com:user/my-repo.git', 'my-repo'],
    ['https://github.com/user/my-repo.git', 'my-repo'],
    ['ssh://git@github.com/user/my-repo.git', 'my-repo'],
    ['git@gitlab.example.com:group/subgroup/repo', 'repo'],
    ['https://host/user/MyRepo', 'MyRepo'],
    ['https://github.com/user/repo', 'repo'],
    ['https://github.com/user/repo/', 'repo'],
    ['https://github.com/user/repo.git/', 'repo'],
    ['git@github.com:user/Repo.GIT', 'Repo'],
    ['  https://github.com/user/repo.git\n', 'repo'],
  ]
  for (const [url, expected] of table)
    test(`extracts the repo name from ${JSON.stringify(url)}`, () => {
      expect(repoNameFromGitUrl(url)).toBe(expected)
    })

  test('returns null for an empty or unparseable URL', () => {
    expect(repoNameFromGitUrl('')).toBeNull()
    expect(repoNameFromGitUrl('not a url')).toBeNull()
    expect(repoNameFromGitUrl('https://github.com/')).toBeNull()
  })

  test("answers every input as the pinned dist's repoNameFromGitUrl does", () => {
    const inputs = [
      ...table.map(([url]) => url),
      '',
      'not a url',
      'https://github.com/',
      'https://host',
      'https://host/',
      'ftp://host/a/b.git',
      'file:///srv/git/proj.git',
      '/srv/git/proj.git',
      'C:\\work\\proj.git',
      'git@host:',
      'host:repo',
      'host:/abs/path/repo.git',
      'user@host:.',
      'user@host:a/..',
      'https://github.com/user/..',
      'https://github.com/user/.',
      'git@github.com:user/repo.git/',
      'GIT@host:team/proj.Git',
      'ssh://git@host:2222/team/proj.git',
      'https://user:pw@host/team/proj.git',
      'https://github.com/team//proj//',
      'https://github.com/team/my repo.git',
      '\t git@github.com:a/b.git \n',
      '.git',
      'a.git.git',
    ]
    for (const url of inputs)
      expect([url, repoNameFromGitUrl(url)]).toEqual([url, upstreamGit.repoNameFromGitUrl(url)])
  })
})

describe('toKebabCase', () => {
  const table: readonly [string, string][] = [
    ['myRepo', 'my-repo'],
    ['MyRepo', 'my-repo'],
    ['my_repo', 'my-repo'],
    ['my.repo', 'my-repo'],
    ['MyRepoName', 'my-repo-name'],
    ['my-repo', 'my-repo'],
    ['HTTPServer', 'http-server'],
  ]
  for (const [input, expected] of table)
    test(`normalizes ${input} to ${expected}`, () => {
      const result = toKebabCase(input)
      expect(result).toBe(expected)
      expect(result).toMatch(KEBAB_ID)
    })

  test("answers every input as the pinned dist's toKebabCase does", () => {
    const inputs = [
      ...table.map(([input]) => input),
      '',
      '---',
      '__',
      'ABC',
      'aBc',
      'a1B2',
      'HTTPServer2',
      'XMLHttpRequest',
      'my  repo',
      'my repo.git',
      'UPPER_SNAKE_CASE',
      'Ünïcode',
      '日本語',
      'repo-',
      '-repo',
      'v1.2.3',
      'A',
      'aB',
    ]
    for (const input of inputs)
      expect([input, toKebabCase(input)]).toEqual([input, upstreamId.toKebabCase(input)])
  })
})

describe('envWithoutGitRepoLocation', () => {
  test('removes the six repository-location variables and keeps the rest', () => {
    const six = [
      'GIT_DIR',
      'GIT_WORK_TREE',
      'GIT_INDEX_FILE',
      'GIT_OBJECT_DIRECTORY',
      'GIT_ALTERNATE_OBJECT_DIRECTORIES',
      'GIT_COMMON_DIR',
    ]
    const env: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
      HOME: '/home/x',
      GIT_AUTHOR_NAME: 'kept',
      GIT_CONFIG_GLOBAL: '/dev/null',
    }
    for (const key of six) env[key] = `/elsewhere/${key}`
    const clean = envWithoutGitRepoLocation(env)
    for (const key of six) expect(Object.keys(clean)).not.toContain(key)
    expect(clean).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/x',
      GIT_AUTHOR_NAME: 'kept',
      GIT_CONFIG_GLOBAL: '/dev/null',
    })
    // The caller's environment is a copy source, never edited.
    for (const key of six) expect(env[key]).toBe(`/elsewhere/${key}`)
  })

  test("lists exactly the variables the pinned dist's helper removes", () => {
    expect([...GIT_REPO_LOCATION_ENV_VARS].toSorted()).toEqual(
      [...upstreamGit.GIT_REPO_LOCATION_ENV_VARS].toSorted(),
    )
    const env: NodeJS.ProcessEnv = { KEEP: '1' }
    for (const key of upstreamGit.GIT_REPO_LOCATION_ENV_VARS) env[key] = 'x'
    expect(envWithoutGitRepoLocation(env)).toEqual(upstreamGit.envWithoutGitRepoLocation(env))
  })

  test('defaults to the process environment', () => {
    setEnv('GIT_DIR', '/elsewhere/.git')
    setEnv('COSPEC_ORIGIN_KEEP', 'yes')
    const clean = envWithoutGitRepoLocation()
    expect(Object.keys(clean)).not.toContain('GIT_DIR')
    expect(clean['COSPEC_ORIGIN_KEEP']).toBe('yes')
  })
})

describe('the probe bounds', () => {
  test("are upstream's: 15 s, SIGKILL, 16 MiB", () => {
    expect(GIT_EXEC_OPTIONS.timeout).toBe(15_000)
    expect(GIT_EXEC_OPTIONS.killSignal).toBe('SIGKILL')
    expect(GIT_EXEC_OPTIONS.maxBuffer).toBe(16_777_216)
    expect<unknown>(GIT_EXEC_OPTIONS).toEqual(upstreamGit.GIT_EXEC_OPTIONS)
  })
})

describe('gitOriginUrl over real repositories', () => {
  const origins: readonly [label: string, origin: string | null][] = [
    ['https', 'https://github.com/team/my-project.git'],
    ['ssh://', 'ssh://git@github.com/team/my-project.git'],
    ['scp-like', 'git@github.com:team/my-project.git'],
    ['no .git suffix', 'git@gitlab.example.com:group/subgroup/my-project'],
    ['no origin remote', null],
  ]
  for (const [label, origin] of origins)
    test(`reads the origin URL as the pinned dist does (${label})`, async () => {
      const dir = gitRepo(origin)
      const url = await gitOriginUrl(dir)
      expect(url).toBe(origin)
      expect(url).toBe(await upstreamGit.gitOriginUrl(dir))
    })

  test('is null for a directory outside any repository, silently', async () => {
    const warn = spyOn(process, 'emitWarning')
    try {
      const dir = tmp()
      expect(await gitOriginUrl(dir)).toBeNull()
      expect(await upstreamGit.gitOriginUrl(dir)).toBeNull()
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  test('is null for a directory that does not exist', async () => {
    const dir = join(tmp(), 'missing')
    expect(await gitOriginUrl(dir)).toBeNull()
    expect(await upstreamGit.gitOriginUrl(dir)).toBeNull()
  })

  test('trims the output and applies url.<base>.insteadOf from local config', async () => {
    const dir = gitRepo('team:my-project')
    const env = envWithoutGitRepoLocation({ ...process.env })
    const res = Bun.spawnSync(
      ['git', 'config', 'url.https://github.com/team/.insteadOf', 'team:'],
      { cwd: dir, env },
    )
    expect(res.exitCode).toBe(0)
    const url = await gitOriginUrl(dir)
    expect(url).toBe('https://github.com/team/my-project')
    expect(url).toBe(await upstreamGit.gitOriginUrl(dir))
  })

  test('reads the target directory even when GIT_DIR and the others name another repository', async () => {
    const target = gitRepo('https://github.com/team/my-project.git', 'my-project')
    const other = gitRepo('https://github.com/team/other-project.git', 'other-project')
    setEnv('GIT_DIR', join(other, '.git'))
    setEnv('GIT_WORK_TREE', other)
    setEnv('GIT_INDEX_FILE', join(other, '.git', 'index'))
    setEnv('GIT_OBJECT_DIRECTORY', join(other, '.git', 'objects'))
    setEnv('GIT_COMMON_DIR', join(other, '.git'))
    expect(await gitOriginUrl(target)).toBe('https://github.com/team/my-project.git')
    expect(await upstreamGit.gitOriginUrl(target)).toBe('https://github.com/team/my-project.git')
  })
})

describe.skipIf(!posix)('gitOriginUrl with a fake git on PATH', () => {
  test('runs `git -C <dir> remote get-url origin` with the six variables removed', async () => {
    const fake = fakeGit(`echo '  git@github.com:team/my-project.git  '`)
    withFirstOnPath(fake.binDir)
    for (const key of GIT_REPO_LOCATION_ENV_VARS) setEnv(key, `/elsewhere/${key}`)
    setEnv('GIT_AUTHOR_NAME', 'kept-author')
    const dir = tmp()
    expect(await gitOriginUrl(dir)).toBe('git@github.com:team/my-project.git')
    const log = readFileSync(fake.log, 'utf8')
    expect(log).toContain(`ARGS: -C ${dir} remote get-url origin\n`)
    for (const key of GIT_REPO_LOCATION_ENV_VARS) expect(log).not.toContain(`${key}=`)
    expect(log).toContain('GIT_AUTHOR_NAME=kept-author')
  })

  test('empty output means no origin', async () => {
    const fake = fakeGit('echo')
    withFirstOnPath(fake.binDir)
    expect(await gitOriginUrl(tmp())).toBeNull()
  })

  test('a failing git is null and silent', async () => {
    const fake = fakeGit("echo 'fatal: not a git repository' >&2; exit 128")
    withFirstOnPath(fake.binDir)
    const warn = spyOn(process, 'emitWarning')
    try {
      expect(await gitOriginUrl(tmp())).toBeNull()
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  // A child ended by a signal has `code: null`, which is neither an exit status nor
  // a spawn errno; upstream's `gitProbe` answers null for every failure.
  for (const signal of ['TERM', 'SEGV'])
    test(`a git killed by SIG${signal} is null and silent`, async () => {
      const fake = fakeGit(`kill -${signal} $$`)
      withFirstOnPath(fake.binDir)
      const warn = spyOn(process, 'emitWarning')
      try {
        const dir = tmp()
        expect(await gitOriginUrl(dir)).toBeNull()
        expect(await upstreamGit.gitOriginUrl(dir)).toBeNull()
        expect(warn).not.toHaveBeenCalled()
      } finally {
        warn.mockRestore()
      }
    })

  // `execvp` skips a PATH entry whose `git` cannot be started and runs the next one;
  // a runtime that stops at the first match would call the real git "missing".
  test('a git on PATH that cannot start does not hide the real git behind it', async () => {
    const shimDir = tmp('cospec-broken-git-')
    writeFileSync(join(shimDir, 'git'), '#!/nonexistent/interp\n')
    chmodSync(join(shimDir, 'git'), 0o755)
    const dir = gitRepo('git@github.com:team/my-project.git')
    withFirstOnPath(shimDir)
    expect(await gitOriginUrl(dir)).toBe('git@github.com:team/my-project.git')
  })

  // libuv's PATH search (Node's, and the binary's) moves past ENOENT, ENOTDIR and EACCES:
  // a shim whose interpreter is a directory or a file that is not executable fails with
  // EACCES, and the real git behind it is still found.
  for (const interp of ['/tmp', '/etc/hosts'])
    test(`a git shim with interpreter ${interp} (EACCES) does not hide the real git behind it`, async () => {
      const shimDir = tmp('cospec-eacces-git-')
      writeFileSync(join(shimDir, 'git'), `#!${interp}\n`)
      chmodSync(join(shimDir, 'git'), 0o755)
      const dir = gitRepo('git@github.com:team/my-project.git')
      withFirstOnPath(shimDir)
      expect(await gitOriginUrl(dir)).toBe('git@github.com:team/my-project.git')
    })

  test('a git that is a directory (EACCES) or a PATH entry that is a file (ENOTDIR) is skipped', async () => {
    const dirGit = tmp('cospec-dir-git-')
    mkdirSync(join(dirGit, 'git'))
    const fileEntry = join(tmp('cospec-file-entry-'), 'not-a-dir')
    writeFileSync(fileEntry, 'x')
    const dir = gitRepo('git@github.com:team/my-project.git')
    setEnv('PATH', [dirGit, fileEntry, process.env['PATH'] ?? ''].join(delimiter))
    expect(await gitOriginUrl(dir)).toBe('git@github.com:team/my-project.git')
  })

  // The same search stops at any other failure: a file `execve` cannot execute at all
  // (ENOEXEC) or a symlink loop (ELOOP) is the answer, and no git behind it runs.
  test('a git that is not an executable (ENOEXEC) stops the search: null, nothing behind it runs', async () => {
    const garbage = tmp('cospec-garbage-git-')
    writeFileSync(join(garbage, 'git'), 'not a program')
    chmodSync(join(garbage, 'git'), 0o755)
    const behind = fakeGit(`echo 'git@github.com:team/other.git'`)
    const dir = gitRepo('git@github.com:team/my-project.git')
    setEnv('PATH', [garbage, behind.binDir, process.env['PATH'] ?? ''].join(delimiter))
    expect(await gitOriginUrl(dir)).toBeNull()
    expect(existsSync(behind.log)).toBe(false)
  })

  test('a git that is a symlink loop (ELOOP) stops the search: null, nothing behind it runs', async () => {
    const loop = tmp('cospec-loop-git-')
    symlinkSync(join(loop, 'git'), join(loop, 'git'))
    const behind = fakeGit(`echo 'git@github.com:team/other.git'`)
    const dir = gitRepo('git@github.com:team/my-project.git')
    setEnv('PATH', [loop, behind.binDir, process.env['PATH'] ?? ''].join(delimiter))
    expect(await gitOriginUrl(dir)).toBeNull()
    expect(existsSync(behind.log)).toBe(false)
  })

  // The binary runs in the directory it probes, so an empty entry, `.` and any relative
  // entry are that directory's, as `execvp` reads them there: `--cwd <target>` run from
  // another directory must run the target's `git`, never the invocation directory's.
  // `plant` writes a git that records its run in a marker file and prints a URL.
  function plant(dir: string, rel: string, name: string): string {
    mkdirSync(join(dir, rel), { recursive: true })
    const marker = join(dir, `${name}.ran`)
    writeFileSync(
      join(dir, rel, 'git'),
      `#!/bin/sh\necho ran > '${marker}'\necho 'git@github.com:team/${name}.git'\n`,
    )
    chmodSync(join(dir, rel, 'git'), 0o755)
    return marker
  }
  const relativeEntries: readonly [entry: string, where: string][] = [
    ['', '.'],
    ['.', '.'],
    ['bin', 'bin'],
    ['./bin', 'bin'],
    ['../sibling/bin', '../sibling/bin'],
  ]
  for (const [entry, where] of relativeEntries)
    test(`the PATH entry ${JSON.stringify(entry)} is the probed directory's, not the current directory's`, async () => {
      const target = tmp('cospec-target-')
      const elsewhere = tmp('cospec-elsewhere-')
      mkdirSync(join(target, 'sibling', 'bin'), { recursive: true })
      // `../sibling/bin` is relative to the probed directory, so probe one level down.
      const probed = where.startsWith('..') ? join(target, 'inner') : target
      mkdirSync(probed, { recursive: true })
      const root = where.startsWith('..') ? target : probed
      const base = where.startsWith('..') ? where.replace('../sibling/', 'sibling/') : where
      const planted = plant(root, base, 'planted')
      const decoy = plant(elsewhere, base, 'decoy')
      const saved = process.cwd()
      process.chdir(elsewhere)
      try {
        setEnv('PATH', [entry, process.env['PATH'] ?? ''].join(delimiter))
        expect(await gitOriginUrl(probed)).toBe('git@github.com:team/planted.git')
      } finally {
        process.chdir(saved)
      }
      expect(existsSync(planted)).toBe(true)
      expect(existsSync(decoy)).toBe(false)
    })

  test("a relative entry with no git in the probed directory never runs the current directory's", async () => {
    const target = gitRepo('git@github.com:team/my-project.git')
    const elsewhere = tmp('cospec-elsewhere-')
    const decoy = plant(elsewhere, 'bin', 'decoy')
    const saved = process.cwd()
    process.chdir(elsewhere)
    try {
      setEnv('PATH', ['bin', '.', '', process.env['PATH'] ?? ''].join(delimiter))
      // The real git behind the relative entries answers.
      expect(await gitOriginUrl(target)).toBe('git@github.com:team/my-project.git')
    } finally {
      process.chdir(saved)
    }
    expect(existsSync(decoy)).toBe(false)
  })

  // Any spawn failure of the probe is "no suggestion", as upstream's `gitProbe` answers:
  // a component over NAME_MAX fails with ENAMETOOLONG, which ends libuv's search, and an
  // entry at least PATH_MAX long is skipped by it, so the git behind it still answers.
  test('a PATH component over NAME_MAX (ENAMETOOLONG) is null, not a crash', async () => {
    const dir = gitRepo('git@github.com:team/my-project.git')
    setEnv('PATH', [join(tmp(), 'a'.repeat(300)), process.env['PATH'] ?? ''].join(delimiter))
    expect(await gitOriginUrl(dir)).toBeNull()
  })

  test('a PATH entry at least PATH_MAX long is skipped, as libuv skips it', async () => {
    const dir = gitRepo('git@github.com:team/my-project.git')
    const max = process.platform === 'darwin' || process.platform.endsWith('bsd') ? 1024 : 4096
    let long = tmp()
    while (long.length < max + 10) long = join(long, 'b'.repeat(100))
    setEnv('PATH', [long, process.env['PATH'] ?? ''].join(delimiter))
    expect(await gitOriginUrl(dir)).toBe('git@github.com:team/my-project.git')
  })

  test('every entry skipped or missing is null', async () => {
    const warn = spyOn(process, 'emitWarning')
    try {
      setEnv('PATH', '')
      expect(await gitOriginUrl(tmp())).toBeNull()
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  test.skipIf(!existsSync('/usr/bin/git') && !existsSync('/bin/git'))(
    'an unset PATH searches the default path, as execvp does',
    async () => {
      const dir = gitRepo('git@github.com:team/my-project.git')
      setEnv('PATH', undefined)
      expect(await gitOriginUrl(dir)).toBe('git@github.com:team/my-project.git')
    },
  )

  test('a broken git with no working git behind it is null and silent', async () => {
    const shimDir = tmp('cospec-broken-git-')
    writeFileSync(join(shimDir, 'git'), '#!/nonexistent/interp\n')
    chmodSync(join(shimDir, 'git'), 0o755)
    setEnv('PATH', shimDir)
    const warn = spyOn(process, 'emitWarning')
    try {
      expect(await gitOriginUrl(tmp())).toBeNull()
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  test('a missing git is null and silent', async () => {
    setEnv('PATH', tmp('cospec-no-git-'))
    const warn = spyOn(process, 'emitWarning')
    try {
      expect(await gitOriginUrl(tmp())).toBeNull()
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  test('a probe that outlives its timeout is null and warns once, as upstream does', async () => {
    const fake = fakeGit('exec sleep 5')
    withFirstOnPath(fake.binDir)
    const warn = spyOn(process, 'emitWarning').mockImplementation(() => {})
    try {
      const dir = tmp()
      const started = Date.now()
      expect(await gitOriginUrl(dir, { ...GIT_EXEC_OPTIONS, timeout: 200 })).toBeNull()
      expect(Date.now() - started).toBeLessThan(4_000)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(
        `git remote get-url origin did not complete in ${dir}; store Git facts are unavailable for this run.`,
        'OpenSpecGitProbeWarning',
      )
    } finally {
      warn.mockRestore()
    }
  })

  test('a probe whose output overflows maxBuffer is null and warns once', async () => {
    const fake = fakeGit(`head -c 4096 /dev/zero | tr '\\0' x`)
    withFirstOnPath(fake.binDir)
    const warn = spyOn(process, 'emitWarning').mockImplementation(() => {})
    try {
      const dir = tmp()
      expect(await gitOriginUrl(dir, { ...GIT_EXEC_OPTIONS, maxBuffer: 64 })).toBeNull()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(
        `git remote get-url origin did not complete in ${dir}; store Git facts are unavailable for this run.`,
        'OpenSpecGitProbeWarning',
      )
    } finally {
      warn.mockRestore()
    }
  })
})

describe.skipIf(!posix)('a degraded probe whose warning is held back', () => {
  // The binary's warning reaches stderr only on the commands whose failure path ends the
  // process naturally (design D3); `emitWarning: false` is the others, where the probe's
  // answer is still null and nothing is printed.
  for (const [title, script, bounds] of [
    ['a timeout', 'exec sleep 5', { ...GIT_EXEC_OPTIONS, timeout: 200 }],
    ['an overflow', "head -c 4096 /dev/zero | tr '\\0' x", { ...GIT_EXEC_OPTIONS, maxBuffer: 64 }],
  ] as const)
    test(`${title} is null and emits no warning with emitWarning: false`, async () => {
      const fake = fakeGit(script)
      withFirstOnPath(fake.binDir)
      const warn = spyOn(process, 'emitWarning').mockImplementation(() => {})
      try {
        expect(await gitOriginUrl(tmp(), bounds, { emitWarning: false })).toBeNull()
        expect(warn).not.toHaveBeenCalled()
        expect(await gitOriginUrl(tmp(), bounds, { emitWarning: true })).toBeNull()
        expect(warn).toHaveBeenCalledTimes(1)
      } finally {
        warn.mockRestore()
      }
    })
})

// The spawn's inputs, one by one, against what the pinned dist's own probe gives its git
// when the binary is run from the probed directory (the design's table, D9): the dist's
// `gitOriginUrl` runs in a Node child started in `dir`, as a shell's `cd dir && openspec`
// starts it (PWD naming `dir`), and cospec's runs in this process with its working
// directory elsewhere, as `--cwd <dir>` leaves it. A `git` shim records what it was
// given; the two records must be one.
describe.skipIf(!posix)(
  "the probe's git sees what the dist's git sees from the probed directory",
  () => {
    const node = Bun.which('node')

    // Shell-set and OS-set variables that no spawn input controls: `_` is the launching
    // shell's, `__CF_USER_TEXT_ENCODING` is macOS's and Bun's at start-up, `LOG` is the
    // record's own path. Every other variable is compared.
    const IGNORED = /^(?:_|__CF_USER_TEXT_ENCODING|LOG)=/u

    /**
     * The shim: what the child was given, in a form two runs can be compared in. A Node
     * script, because bash and `sh` on some systems rewrite OLDPWD, SHLVL and `_` before a
     * script runs.
     */
    function recordingGit(): { binDir: string } {
      const binDir = tmp('cospec-record-git-')
      writeFileSync(
        join(binDir, 'git'),
        [
          '#!/usr/bin/env node',
          "const { appendFileSync } = require('node:fs')",
          'const lines = [',
          '  `argv0=${process.argv[1]}`,',
          "  `args=${process.argv.slice(2).join(' ')}`,",
          '  `cwd=${process.cwd()}`,',
          '  `oldpwd=${process.env.OLDPWD ?? "unset"}`,',
          ']',
          'const env = Object.entries(process.env).map(([k, v]) => `${k}=${v}`).sort()',
          // An open stdin never ends; a closed one ends at once.
          'const timer = setTimeout(done, 1000, "open")',
          'process.stdin.on("end", () => done("eof"))',
          'process.stdin.on("error", () => done("error"))',
          'process.stdin.resume()',
          'function done(state) {',
          '  clearTimeout(timer)',
          '  lines.push(`stdin=${state}`, ...env)',
          '  appendFileSync(process.env.LOG, lines.join("\\n") + "\\n")',
          '  console.log("git@github.com:team/my-project.git")',
          '  process.exit(0)',
          '}',
          '',
        ].join('\n'),
      )
      chmodSync(join(binDir, 'git'), 0o755)
      return { binDir }
    }

    /**
     * The record of the dist's probe, run by Node in `dir` with PWD as the shell set it:
     * naming `dir` unless `pwd` says another (a link's path, or a stale one).
     */
    function distRecord(
      dir: string,
      binDir: string,
      env: Record<string, string>,
      pwd = dir,
    ): string[] {
      if (node === null) throw new Error('`node` is not on PATH')
      const log = join(tmp(), 'dist.log')
      const distGit = join(openspecPackageDir(), 'dist/core/store/git.js')
      const res = Bun.spawnSync(
        [
          node,
          '--input-type=module',
          '-e',
          `const { gitOriginUrl } = await import(${JSON.stringify(distGit)}); await gitOriginUrl(${JSON.stringify(dir)})`,
        ],
        {
          cwd: dir,
          env: {
            ...process.env,
            ...env,
            PWD: pwd,
            LOG: log,
            PATH: `${binDir}${delimiter}${process.env['PATH'] ?? ''}`,
          },
        },
      )
      expect(res.exitCode, res.stderr.toString()).toBe(0)
      return recorded(log)
    }

    const recorded = (log: string): string[] =>
      readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line !== '' && !IGNORED.test(line))

    /**
     * The record of cospec's probe, run in this process while it sits in `elsewhere` with
     * the shell's PWD naming it, as `--cwd <dir>` leaves it: `shell.pwd` is what a `cd`
     * to `dir` sets.
     */
    async function cospecRecord(
      dir: string,
      binDir: string,
      shell: ProbeShell = { pwd: dir },
    ): Promise<string[]> {
      const elsewhere = tmp('cospec-elsewhere-')
      const log = join(tmp(), 'cospec.log')
      const saved = process.cwd()
      setEnv('LOG', log)
      setEnv('PWD', elsewhere)
      withFirstOnPath(binDir)
      process.chdir(elsewhere)
      try {
        await gitOriginUrl(dir, GIT_EXEC_OPTIONS, shell)
      } finally {
        process.chdir(saved)
      }
      return recorded(log)
    }

    // Sentinels for every variable the design's table lists as inherited; the six
    // repository-location variables are set too, and are gone from both records.
    const sentinels = (): Record<string, string> => ({
      HOME: tmp('cospec-home-'),
      // A real directory: bash drops an OLDPWD that names none.
      OLDPWD: tmp('cospec-oldpwd-'),
      GIT_CONFIG_GLOBAL: '/sentinel/gitconfig',
      GIT_CONFIG_SYSTEM: '/sentinel/gitconfig-system',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'sentinel.key',
      GIT_CONFIG_VALUE_0: 'sentinel-value',
      GIT_CONFIG_PARAMETERS: "'sentinel.parameter=1'",
      GIT_CEILING_DIRECTORIES: '/sentinel/ceiling',
      GIT_NAMESPACE: 'sentinel-namespace',
      GIT_PREFIX: 'sentinel/prefix/',
      GIT_EXEC_PATH: '/sentinel/exec-path',
      GIT_DIR: '/sentinel/git-dir',
      GIT_WORK_TREE: '/sentinel/work-tree',
      GIT_INDEX_FILE: '/sentinel/index',
      GIT_OBJECT_DIRECTORY: '/sentinel/objects',
      GIT_ALTERNATE_OBJECT_DIRECTORIES: '/sentinel/alternates',
      GIT_COMMON_DIR: '/sentinel/common',
    })

    test('every input of the spawn equals the dist probe run from the probed directory', async () => {
      const dir = gitRepo('git@github.com:team/my-project.git')
      const { binDir } = recordingGit()
      const env = sentinels() as Record<string, string> & { OLDPWD: string }
      for (const [key, value] of Object.entries(env)) setEnv(key, value)
      const up = distRecord(dir, binDir, env)
      const co = await cospecRecord(dir, binDir)
      expect(co).toEqual(up)
      // The lines the table names, so a failure says which input differed.
      const line = (record: string[], key: string): string | undefined =>
        record.find((entry) => entry.startsWith(`${key}=`))
      expect(line(co, 'cwd')).toBe(`cwd=${dir}`)
      expect(line(co, 'PWD')).toBe(`PWD=${dir}`)
      expect(line(co, 'oldpwd')).toBe(`oldpwd=${env.OLDPWD}`)
      expect(co).toContain(`args=-C ${dir} remote get-url origin`)
      expect(
        co.filter((entry) => /^GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)=/u.test(entry)),
      ).toEqual([])
    })

    test("the child's stdin is the dist's: the same read answer", async () => {
      const dir = gitRepo('git@github.com:team/my-project.git')
      const { binDir } = recordingGit()
      const up = distRecord(dir, binDir, {})
      const co = await cospecRecord(dir, binDir)
      const status = (record: string[]): string | undefined =>
        record.find((entry) => entry.startsWith('stdin='))
      expect(status(up)).toBeDefined()
      expect(status(co)).toBe(status(up))
    })

    test("--cwd <link>: PWD is the path a `cd` sets, the link's, and the child runs in the directory", async () => {
      const dir = gitRepo('git@github.com:team/my-project.git')
      const link = join(tmp('cospec-link-'), 'via-link')
      symlinkSync(dir, link)
      const { binDir } = recordingGit()
      const up = distRecord(dir, binDir, {}, link)
      const co = await cospecRecord(dir, binDir, { pwd: link })
      expect(co).toEqual(up)
      expect(co).toContain(`PWD=${link}`)
      expect(co).toContain(`cwd=${dir}`)
    })

    test("no --cwd: PWD is the process's, unchanged even when it names another directory", async () => {
      const dir = gitRepo('git@github.com:team/my-project.git')
      const { binDir } = recordingGit()
      const stale = '/stale/shell/pwd'
      const up = distRecord(dir, binDir, {}, stale)
      // The probe runs in the process's own directory, as the binary does.
      const log = join(tmp(), 'inherit.log')
      setEnv('LOG', log)
      setEnv('PWD', stale)
      withFirstOnPath(binDir)
      const saved = process.cwd()
      process.chdir(dir)
      try {
        await gitOriginUrl(dir)
      } finally {
        process.chdir(saved)
      }
      const co = recorded(log)
      expect(co).toEqual(up)
      expect(co).toContain(`PWD=${stale}`)
    })

    test('no PWD in the environment stays unset with no --cwd', async () => {
      const dir = gitRepo('git@github.com:team/my-project.git')
      const { binDir } = recordingGit()
      const log = join(tmp(), 'unset.log')
      setEnv('LOG', log)
      setEnv('PWD', undefined)
      withFirstOnPath(binDir)
      await gitOriginUrl(dir)
      expect(recorded(log).some((line) => line.startsWith('PWD='))).toBe(false)
    })

    test('a probe that outlives its timeout is killed with SIGKILL, which no trap can answer', async () => {
      const dir = tmp()
      const marker = join(tmp(), 'term-trap.ran')
      const binDir = tmp('cospec-trap-git-')
      writeFileSync(
        join(binDir, 'git'),
        `#!/bin/bash\ntrap 'echo term > "${marker}"; exit 0' TERM\nsleep 5 &\nwait\n`,
      )
      chmodSync(join(binDir, 'git'), 0o755)
      withFirstOnPath(binDir)
      const warn = spyOn(process, 'emitWarning').mockImplementation(() => {})
      try {
        expect(await gitOriginUrl(dir, { ...GIT_EXEC_OPTIONS, timeout: 300 })).toBeNull()
      } finally {
        warn.mockRestore()
      }
      expect(existsSync(marker)).toBe(false)
    })
  },
)

describe('suggestStoreFromGitRemote', () => {
  test('names the registered store whose id is the origin name', async () => {
    const dir = gitRepo('https://github.com/team/my-project.git')
    expect(await suggestStoreFromGitRemote(dir, ['other', 'my-project'])).toBe('my-project')
  })

  test('kebab-cases the origin name before matching', async () => {
    const dir = gitRepo('https://github.com/team/MyProject.git')
    expect(await suggestStoreFromGitRemote(dir, ['my-project'])).toBe('my-project')
  })

  test('is null when no registered store matches', async () => {
    const dir = gitRepo('https://github.com/team/my-project.git')
    expect(await suggestStoreFromGitRemote(dir, ['other-project'])).toBeNull()
    expect(await suggestStoreFromGitRemote(dir, [])).toBeNull()
  })

  test('matches a registered id exactly, never a prefix or a non-kebab spelling', async () => {
    const dir = gitRepo('https://github.com/team/MyProject.git')
    expect(await suggestStoreFromGitRemote(dir, ['my', 'my-project-2', 'MyProject'])).toBeNull()
  })

  test('is null for a repository with no origin and for a directory outside any repository', async () => {
    expect(await suggestStoreFromGitRemote(gitRepo(null), ['repo'])).toBeNull()
    expect(await suggestStoreFromGitRemote(tmp(), ['repo'])).toBeNull()
  })

  test('is null when the origin has no usable name', async () => {
    expect(await suggestStoreFromGitRemote(gitRepo('https://github.com/'), ['repo'])).toBeNull()
    expect(await suggestStoreFromGitRemote(gitRepo('https://host/team/___'), ['repo'])).toBeNull()
  })

  test('reads the target directory, not the repository GIT_DIR names', async () => {
    const target = gitRepo('git@github.com:team/my-project.git', 'my-project')
    const other = gitRepo('git@github.com:team/other-project.git', 'other-project')
    setEnv('GIT_DIR', join(other, '.git'))
    expect(await suggestStoreFromGitRemote(target, ['my-project', 'other-project'])).toBe(
      'my-project',
    )
  })
})
