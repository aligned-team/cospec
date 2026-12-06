// Every `git` spawn in `apps/cli/src` and `scripts/` is classified: which repository it must
// read, and whether it strips the repository-location variables a git hook exports (change
// `doctor-hook-env`, design.md's inventory). A new spawn fails here until its row is added,
// so "which repository does this read, and does the hook's environment reach it" is answered
// where the spawn is written, not discovered when a hook runs under it.

import { afterAll, describe, expect, test } from 'bun:test'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'

import { GIT_REPO_LOCATION_ENV_VARS } from '../../src/core/git-origin.ts'

const REPO = join(import.meta.dir, '../../../..')

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

interface Row {
  /** `file` for a shell script, `file:function` for TypeScript (the function holding the spawn). */
  site: string
  /** What the spawn reads. */
  reads: string
  /** Which repository it must read. */
  mustRead: string
  /** Whether the spawn removes the location variables from its environment. */
  strips: boolean
}

/** The spawning rows of design.md's inventory (rows 1 to 4). */
const SPAWNS: readonly Row[] = [
  {
    site: 'apps/cli/src/core/git-hooks.ts:git',
    reads: '`git config` and `git rev-parse --git-path` in the project doctor examines',
    mustRead: 'the project at cwd',
    strips: true,
  },
  {
    site: 'apps/cli/src/core/git-origin.ts:execGit',
    reads: '`git -C <dir> remote get-url origin` in the directory the root resolver probes',
    mustRead: "that directory's repository",
    strips: true,
  },
  {
    site: 'apps/cli/src/commands/check-commit.ts:stagedFiles',
    reads: '`git diff --cached --name-only`: the index of the commit in progress',
    mustRead: "the hook's own repository and GIT_INDEX_FILE",
    strips: false,
  },
  {
    site: 'scripts/mise-tasks/lock',
    reads: '`git -C "$ROOT" ls-files`: this repository\'s tracked mise.toml and mise.lock',
    mustRead: 'the repository at ROOT, derived from the script path',
    strips: true,
  },
]

/** Rows 5 and 6: files that run inside, or beside, a hook but spawn no git themselves. */
const NO_SPAWN = ['scripts/hooks/check-commit-msg', 'scripts/mise-tasks/agents/sync'] as const

// A quoted literal that is the whole program name: 'git', "git", `${dir}/git`.
const GIT_LITERAL = /(['"`])(?:[^'"`\n]*\/)?git(?:\.exe)?\1/
// A shell or PowerShell command word.
const GIT_COMMAND = /(?:^|[\s(|;&`])git(?:\.exe)?\s+-{0,2}[a-zA-Z]/
// A command line a shell runs from TypeScript: a string or template literal that opens with
// `git <word>` (anywhere after `&&`, `;`, `|` or a path too) as the first argument of an exec-style call (`execSync('git rev-parse ...')`,
// `exec(\`git ...\`)`), the tag of Bun's shell (`Bun.$\`git diff --cached\``), or the script
// after `-c` (`['sh', '-c', 'git status']`). A bare string that merely opens with the word
// (a diagnostic label such as `'git config'`) is none of these. Matched over the whole file,
// so a call split across lines is found.
const GIT_COMMAND_STRING =
  /(?:\b(?:exec|execSync|execFile|execFileSync|spawn|spawnSync)\s*\(\s*|\$\s*|['"`]-c['"`]\s*,\s*)(['"`])[^'"`\n]*?(?<![\w.-])git(?:\.exe)?\s+-{0,2}[a-zA-Z]/g
const COMMENT = /^\s*(?:\/\/|\*|\/\*|#)/
const FUNCTION = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)/

function files(dir: string, skip: (path: string) => boolean): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (skip(path)) continue
    if (entry.isDirectory()) out.push(...files(path, skip))
    else if (entry.isFile()) out.push(path)
  }
  return out
}

/** `:name` of the function holding line `i` of a TypeScript file; empty for a shell script. */
function roleAt(lines: string[], i: number, typescript: boolean): string {
  if (!typescript) return ''
  for (let j = i; j >= 0; j--) {
    const match = FUNCTION.exec(lines[j]!)
    if (match !== null) return `:${match[1]}`
  }
  return ''
}

/** Every `file[:function]` under `root` that spawns git, found the way design.md says. */
export function gitSpawnSites(root: string): string[] {
  const sites = new Set<string>()
  const posix = (path: string): string => relative(root, path).split(sep).join('/')
  const sources = files(join(root, 'apps/cli/src'), (p) => posix(p) === 'apps/cli/src/vendor')
  const scripts = files(join(root, 'scripts'), (p) => posix(p) === 'scripts/install/test')
  for (const path of [...sources, ...scripts]) {
    if (path.endsWith('.md') || statSync(path).size > 2_000_000) continue
    const typescript = /\.(?:[cm]?[jt]s|tsx)$/.test(path)
    if (!typescript && posix(path).startsWith('apps/')) continue
    const lines = readFileSync(path, 'utf8').split('\n')
    lines.forEach((line, i) => {
      if (COMMENT.test(line)) return
      if (
        !GIT_LITERAL.test(line) &&
        !(posix(path).startsWith('scripts/') && GIT_COMMAND.test(line))
      )
        return
      sites.add(`${posix(path)}${roleAt(lines, i, typescript)}`)
    })
    if (typescript) {
      const text = lines.join('\n')
      for (const match of text.matchAll(GIT_COMMAND_STRING)) {
        const at = text.slice(0, match.index).split('\n').length - 1
        // The match starts at the call; a `git` on a comment line is prose, not a spawn.
        if (!COMMENT.test(lines[at]!)) sites.add(`${posix(path)}${roleAt(lines, at, typescript)}`)
      }
    }
  }
  return [...sites].toSorted()
}

describe('every git spawn is classified', () => {
  test('the spawn sites in apps/cli/src and scripts/ are exactly the inventory’s spawning rows', () => {
    expect(gitSpawnSites(REPO)).toEqual(SPAWNS.map((row) => row.site).toSorted())
  })

  test('the files that spawn no git directly exist and stay that way', () => {
    for (const file of NO_SPAWN) {
      expect(existsSync(join(REPO, file)), file).toBe(true)
      expect(gitSpawnSites(REPO), file).not.toContain(file)
    }
  })

  test('a spawn added to a copy of the tree is found, and so is its absence from the table', () => {
    const copy = mkdtempSync(join(tmpdir(), 'cospec-git-inventory-'))
    dirs.push(copy)
    cpSync(join(REPO, 'apps/cli/src'), join(copy, 'apps/cli/src'), {
      recursive: true,
      filter: (src) => !src.endsWith(`${sep}vendor`),
    })
    cpSync(join(REPO, 'scripts'), join(copy, 'scripts'), { recursive: true })
    expect(gitSpawnSites(copy)).toEqual(SPAWNS.map((row) => row.site).toSorted())
    writeFileSync(
      join(copy, 'apps/cli/src/commands/new-probe.ts'),
      "import { spawnSync } from 'node:child_process'\n" +
        'export function branchName(cwd: string): string {\n' +
        "  return spawnSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf8' }).stdout\n" +
        '}\n',
    )
    // The string-command forms: a shell string, Bun's shell, a call split over lines, `sh -c`.
    writeFileSync(
      join(copy, 'apps/cli/src/commands/shell-probes.ts'),
      "import { execSync } from 'node:child_process'\n" +
        'export function toplevel(): string {\n' +
        "  return execSync('git rev-parse --show-toplevel').toString()\n" +
        '}\n' +
        'export async function cached(): Promise<string> {\n' +
        '  return await Bun.$`git diff --cached`.text()\n' +
        '}\n' +
        'export function dirty(cwd: string): string {\n' +
        '  return execSync(\n' +
        '    `git status --short`,\n' +
        '    { cwd },\n' +
        '  ).toString()\n' +
        '}\n' +
        'export function viaSh(): string[] {\n' +
        "  return ['sh', '-c', 'git log -1']\n" +
        '}\n' +
        'export function label(): string {\n' +
        "  return 'git config exited 1'\n" +
        '}\n',
    )
    // Spellings a plain `git <word>` search misses: a flag first, `git.exe`, a command after
    // `&&`, `;` or `|`, a shell backtick, and an exec-style string that does not start with git.
    writeFileSync(
      join(copy, 'apps/cli/src/commands/spelling-probes.ts'),
      "import { execSync, spawnSync } from 'node:child_process'\n" +
        'export function noPager(cwd: string): unknown {\n' +
        "  return spawnSync('git', ['--no-pager', 'log'], { cwd })\n" +
        '}\n' +
        'export function exe(cwd: string): unknown {\n' +
        "  return spawnSync('git.exe', ['status'], { cwd })\n" +
        '}\n' +
        'export function flagString(): string {\n' +
        "  return execSync('git --no-pager log -1').toString()\n" +
        '}\n' +
        'export function dashC(): string {\n' +
        "  return execSync('git -C /tmp status').toString()\n" +
        '}\n' +
        'export function chained(): string {\n' +
        "  return execSync('cd /tmp && git status').toString()\n" +
        '}\n' +
        'export function semicolon(): string {\n' +
        "  return execSync('cd /tmp; git status').toString()\n" +
        '}\n' +
        'export function piped(): string {\n' +
        "  return execSync('echo x | git hash-object --stdin').toString()\n" +
        '}\n' +
        'export function exeString(): string {\n' +
        "  return execSync('git.exe status').toString()\n" +
        '}\n' +
        'export function note(): string {\n' +
        "  return 'run the dist-git status check'\n" +
        '}\n',
    )
    for (const ext of ['js', 'mjs', 'cjs', 'mts', 'tsx']) {
      writeFileSync(
        join(copy, `apps/cli/src/commands/probe-${ext}.${ext}`),
        `export function viaExt() {\n  return execSync('git status')\n}\n`,
      )
    }
    mkdirSync(join(copy, 'scripts/mise-tasks/extra'), { recursive: true })
    writeFileSync(join(copy, 'scripts/mise-tasks/extra/dirty'), '#!/bin/sh\ngit status --short\n')
    for (const [name, body] of [
      ['flag', 'git --no-pager log -1'],
      ['dashc', 'git -C "$ROOT" status'],
      ['exe', 'git.exe status'],
      ['and', 'cd "$ROOT" && git status'],
      ['semi', 'cd "$ROOT"; git status'],
      ['pipe', 'echo x | git hash-object --stdin'],
      ['tick', 'out=`git status`'],
      ['subst', 'out=$(git status)'],
    ] as const)
      writeFileSync(join(copy, `scripts/mise-tasks/extra/${name}`), `#!/bin/sh\n${body}\n`)
    const found = gitSpawnSites(copy)
    expect(found).toContain('apps/cli/src/commands/new-probe.ts:branchName')
    expect(found).toContain('scripts/mise-tasks/extra/dirty')
    for (const role of ['toplevel', 'cached', 'dirty', 'viaSh'])
      expect(found, role).toContain(`apps/cli/src/commands/shell-probes.ts:${role}`)
    // A label that merely opens with the word is not a spawn.
    expect(found).not.toContain('apps/cli/src/commands/shell-probes.ts:label')
    for (const role of [
      'noPager',
      'exe',
      'flagString',
      'dashC',
      'chained',
      'semicolon',
      'piped',
      'exeString',
    ])
      expect(found, role).toContain(`apps/cli/src/commands/spelling-probes.ts:${role}`)
    expect(found).not.toContain('apps/cli/src/commands/spelling-probes.ts:note')
    for (const ext of ['js', 'mjs', 'cjs', 'mts', 'tsx'])
      expect(found, ext).toContain(`apps/cli/src/commands/probe-${ext}.${ext}:viaExt`)
    for (const name of ['flag', 'dashc', 'exe', 'and', 'semi', 'pipe', 'tick', 'subst'])
      expect(found, name).toContain(`scripts/mise-tasks/extra/${name}`)
    const classified = new Set(SPAWNS.map((row) => row.site))
    // 6 earlier + 8 spelling functions + 5 extensions + 8 scripts.
    expect(found.filter((site) => !classified.has(site)).length).toBe(6 + 8 + 5 + 8)
  })
})

describe('each classified spawn strips the location variables, or is pinned not to', () => {
  const read = (file: string): string => readFileSync(join(REPO, file), 'utf8')

  for (const row of SPAWNS.filter((r) => r.site.endsWith('.ts') || r.site.includes('.ts:'))) {
    const file = row.site.slice(0, row.site.indexOf(':'))
    test(`${row.site}: ${row.strips ? 'goes through envWithoutGitRepoLocation' : 'keeps the hook environment'}`, () => {
      const source = read(file)
      const stripping = source
        .split('\n')
        .filter((l) => !COMMENT.test(l) && l.includes('envWithoutGitRepoLocation'))
      if (row.strips) expect(stripping.length).toBeGreaterThan(0)
      else {
        // Reads the hook's own repository: no helper, and no `env` option that could replace it.
        expect(stripping).toEqual([])
        expect(source).not.toMatch(/\benv\s*:/)
      }
    })
  }

  test('the lock script’s `env -u` list is GIT_REPO_LOCATION_ENV_VARS', () => {
    const script = read('scripts/mise-tasks/lock')
    // Plain string search, not a regex: a repeated group of whitespace quantifiers backtracks.
    const start = script.indexOf('env -u ')
    const end = start === -1 ? -1 : script.indexOf('git -C', start)
    expect(start, 'no `env -u` call in the lock script').not.toBe(-1)
    expect(end, 'the `env -u` call is not followed by `git -C`').not.toBe(-1)
    const tokens = script
      .slice(start, end)
      .replaceAll('\\\n', ' ')
      .split(/\s+/)
      .filter((token) => token !== '')
    expect(tokens[0]).toBe('env')
    const unset: string[] = []
    for (let i = 1; i < tokens.length; i += 2) {
      // Every pair must be `-u NAME`; any other flag or word fails the test.
      expect(tokens[i], `unexpected token ${tokens[i]}`).toBe('-u')
      unset.push(tokens[i + 1]!)
    }
    expect(unset.toSorted()).toEqual([...GIT_REPO_LOCATION_ENV_VARS].toSorted())
  })

  test('every row names what it reads and which repository it must read', () => {
    for (const row of SPAWNS) {
      expect(row.reads.length, row.site).toBeGreaterThan(0)
      expect(row.mustRead.length, row.site).toBeGreaterThan(0)
    }
  })
})
