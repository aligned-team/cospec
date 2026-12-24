// Per-cell sandbox lifecycle (mirrors e2e/eval/context.ts conventions).
//
// Each cell gets one private mkdtemp root, removed whole after scoring:
//   project/   the git repo seeded from the scenario's fixture: the agent's cwd
//   bin/       one executable, the arm's own tool, for the front of the agent's PATH
//   toolhome/  the global config, data, state and cache directories that tool uses
//   home/      empty; the drivers point the agent's shell startup files (or HOME) here
//
// The project is initialized for the cell's arm and harness:
//   - cospec arm: the WORKING-TREE CLI (apps/cli/src/index.ts) runs
//     `init . --harness <harness> --yes`, so the skills and schemas come from the tree under test.
//   - openspec arm: the repo's PINNED @fission-ai/openspec binary, resolved by path (never $PATH),
//     runs `init . --tools <harness>`: OpenSpec's own instructions, no cospec skills.
//
// Init runs with every home and config directory inside the root, so each tool installs its own
// shipped defaults, not the profile in the operator's global OpenSpec config, and writes to no real
// home. The defaults differ in size (cospec installs more skills than openspec); that is a property
// of the tools and is left as it is.
//
// The skills tell the agent to run `cospec ...` or `openspec ...`, so `bin/` answers that name with
// the same program init ran. It is run once before the sandbox is handed over, so no agent spend
// goes to a cell whose tool cannot run.

import { cp, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

import type { AgentHarness, Arm } from './matrix.ts'

export interface Sandbox {
  /** The project: a git repo, the agent's cwd. */
  dir: string
  arm: Arm
  harness: AgentHarness
  /** Private parent of `dir`, `binDir`, `homeDir` and the tool's home; `teardown` removes it. */
  root: string
  /** Holds only the arm's own tool; goes first on the agent's PATH. */
  binDir: string
  /** Empty directory for the agent's shell startup files. */
  homeDir: string
  /** The commit holding the fixture alone, which the captured diff starts from. */
  seedSha: string
}

export interface SpawnResult {
  stdout: string
  stderr: string
  exitCode: number
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function run(
  argv: readonly string[],
  cwd: string,
  extraEnv?: Record<string, string>,
): Promise<SpawnResult> {
  const proc = Bun.spawn([...argv], {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, NO_COLOR: '1', ...extraEnv },
  })
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  const exitCode = await proc.exited
  return { stdout, stderr, exitCode }
}

/**
 * Path to the pinned openspec bin, resolved BY PATH (never $PATH). The package is
 * a dependency of `apps/cli` (symlinked into `apps/cli/node_modules`), not the
 * root, so resolution is based there — the same location the cospec CLI itself
 * resolves the wrapped binary from.
 */
export function openspecBin(repoRoot: string): string {
  const pkgJson = Bun.resolveSync('@fission-ai/openspec/package.json', join(repoRoot, 'apps/cli'))
  return join(dirname(pkgJson), 'bin', 'openspec.js')
}

/**
 * The argv that runs the working-tree CLI with `args`. Bun's own flags keep the sandbox's `.env`
 * files, `bunfig.toml` and `.npmrc` from configuring the run, as cospec's process environment and
 * configuration are exactly what the invoking shell passed (`bunfig.empty.toml` is the
 * repository's empty bunfig).
 */
export function cospecSourceArgv(repoRoot: string, args: readonly string[]): string[] {
  return [
    'bun',
    '--no-env-file',
    `--config=${join(repoRoot, 'bunfig.empty.toml')}`,
    '--no-install',
    'run',
    join(repoRoot, 'apps/cli/src/index.ts'),
    '--',
    ...args,
  ]
}

/**
 * The argv that runs the pinned OpenSpec binary with `args`, the openspec arm's stock tool. The
 * binary runs under Node when a person installs it, which reads none of the sandbox's `.env`
 * files, `bunfig.toml` or `.npmrc`; the same Bun flags as `cospecSourceArgv` make this Bun run
 * read none of them either, so the arm stays a faithful stock-OpenSpec run.
 */
export function openspecArgv(repoRoot: string, args: readonly string[]): string[] {
  return [
    'bun',
    '--no-env-file',
    `--config=${join(repoRoot, 'bunfig.empty.toml')}`,
    '--no-install',
    'run',
    openspecBin(repoRoot),
    '--',
    ...args,
  ]
}

/** The arm's tool's global directories, for init and the agent's shim alike. */
function toolDirs(root: string): Record<string, string> {
  const toolHome = join(root, 'toolhome')
  return {
    XDG_CONFIG_HOME: join(toolHome, 'config'),
    XDG_DATA_HOME: join(toolHome, 'data'),
    XDG_STATE_HOME: join(toolHome, 'state'),
    XDG_CACHE_HOME: join(toolHome, 'cache'),
  }
}

/**
 * Home directories for the harness's own runs of the tool. They sit under `toolhome/`, not
 * `home/`, which must reach the agent empty.
 */
function toolHomes(root: string): Record<string, string> {
  const home = join(root, 'toolhome', 'home')
  return { HOME: home, USERPROFILE: home, CODEX_HOME: join(root, 'toolhome', 'codex') }
}

/**
 * Fresh directories make every cell a first run, where OpenSpec prints a telemetry notice on
 * stdout and reports a new anonymous user. Off for both arms; cospec already turns it off for the
 * binary it wraps.
 */
const NO_TELEMETRY = { OPENSPEC_TELEMETRY: '0' }

function isolatedEnv(root: string): Record<string, string> {
  return { ...toolDirs(root), ...toolHomes(root), ...NO_TELEMETRY }
}

function shellQuote(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`
}

/**
 * Write `bin/<arm>`, the command the arm's skills tell the agent to run. The runtime is named by
 * absolute path because the agent's shell may not have it on PATH.
 */
async function writeToolShim(repoRoot: string, root: string, arm: Arm): Promise<void> {
  const argv = arm === 'cospec' ? cospecSourceArgv(repoRoot, []) : openspecArgv(repoRoot, [])
  const lines = [
    '#!/bin/sh',
    ...Object.entries({ ...toolDirs(root), ...NO_TELEMETRY }).map(
      ([key, value]) => `export ${key}=${shellQuote(value)}`,
    ),
    `exec ${argv.with(0, process.execPath).map(shellQuote).join(' ')} "$@"`,
  ]
  await writeFile(join(root, 'bin', arm), `${lines.join('\n')}\n`, { mode: 0o755 })
}

/**
 * Run `<arm> --version` the way the agent will find it, by name with `bin/` first on PATH, and
 * throw unless it answers with a version.
 */
export async function preflightTool(
  sandbox: Pick<Sandbox, 'arm' | 'dir' | 'root' | 'binDir'>,
): Promise<void> {
  const { arm, dir, root, binDir } = sandbox
  // `env` does the PATH lookup, so what is tested is the PATH given here and not this process's.
  const result = await run(['/usr/bin/env', arm, '--version'], dir, {
    ...isolatedEnv(root),
    PATH: [binDir, process.env['PATH'] ?? ''].join(delimiter),
  })
  if (result.exitCode !== 0 || !/^\d+\.\d+\.\d+/.test(result.stdout.trim())) {
    throw new Error(
      `the ${arm} arm's own tool does not run in its sandbox: \`${arm} --version\` through ` +
        `${join(binDir, arm)} exited ${result.exitCode}. Run \`mise install\` and \`bun install\` ` +
        `in the repository, then retry.\n${result.stdout}${result.stderr}`,
    )
  }
}

/** Run a git command the sandbox cannot do without, returning its stdout. */
async function git(dir: string, ...args: readonly string[]): Promise<string> {
  const result = await run(['git', ...args], dir)
  if (result.exitCode !== 0) {
    throw new Error(`git ${args[0]} failed in sandbox (exit ${result.exitCode})\n${result.stderr}`)
  }
  return result.stdout
}

/**
 * Create and initialize a sandbox for one cell: seed the fixture (if any) as a git commit so
 * task-completion diffs have a reference point, run the arm's init for `harness`, and put the arm's
 * tool in `bin/`. Throws with an actionable message, leaving nothing behind, if any step fails, so
 * a broken arm surfaces rather than silently scoring an uninitialized tree.
 */
export async function createArmSandbox(
  repoRoot: string,
  fixtureAbsDir: string,
  arm: Arm,
  harness: AgentHarness,
): Promise<Sandbox> {
  const root = await mkdtemp(join(tmpdir(), 'cospec-bench-'))
  try {
    const dir = join(root, 'project')
    const binDir = join(root, 'bin')
    const homeDir = join(root, 'home')
    const toolPaths = Object.values({ ...toolDirs(root), ...toolHomes(root) })
    for (const path of [dir, binDir, homeDir, ...toolPaths]) {
      await mkdir(path, { recursive: true })
    }

    await git(dir, 'init', '-q')
    await git(dir, 'config', 'user.email', 'bench@aligned.team')
    await git(dir, 'config', 'user.name', 'cospec-bench')
    if (await exists(fixtureAbsDir)) {
      await cp(fixtureAbsDir, dir, { recursive: true })
    }
    await git(dir, 'add', '-A')
    await git(dir, 'commit', '-q', '-m', 'seed', '--allow-empty')
    const seedSha = (await git(dir, 'rev-parse', 'HEAD')).trim()

    const init = await run(
      arm === 'cospec'
        ? cospecSourceArgv(repoRoot, ['init', '.', '--harness', harness, '--yes'])
        : openspecArgv(repoRoot, ['init', '.', '--tools', harness]),
      dir,
      isolatedEnv(root),
    )
    if (init.exitCode !== 0) {
      throw new Error(`${arm} init failed in sandbox (exit ${init.exitCode})\n${init.stderr}`)
    }

    await writeToolShim(repoRoot, root, arm)
    const sandbox: Sandbox = { dir, arm, harness, root, binDir, homeDir, seedSha }
    await preflightTool(sandbox)
    return sandbox
  } catch (err) {
    await rm(root, { recursive: true, force: true })
    throw err
  }
}

// Paths never included in a captured cell diff: the spec-workflow artifacts
// (which would both reveal the arm and are already snapshotted separately) and
// the hidden-test suite (`scoreHiddenTests` copies it into the sandbox). Git
// pathspec `:(exclude)` magic, honored by both `git diff` and `git ls-files`.
const DIFF_EXCLUDES = [
  ':(exclude)openspec/**',
  ':(exclude).claude/**',
  ':(exclude).agents/**',
  ':(exclude).codex/**',
  ':(exclude).opencode/**',
  ':(exclude)hidden-tests/**',
] as const

/**
 * Capture the agent's code change as a unified diff from the seed commit (not
 * HEAD, so work the agent committed itself is included): the diff of tracked
 * files plus the full content of each untracked file (rendered via
 * `git diff --no-index` against /dev/null), EXCLUDING the spec-workflow dirs and
 * the hidden-test suite (see `DIFF_EXCLUDES`) — so the result is the arm-agnostic
 * engineering change only, never the openspec/cospec artifacts that would reveal
 * which arm produced it. Raw (unredacted) text; callers MUST
 * redact before persisting. Best captured before `scoreMechanical` seeds
 * `hidden-tests/`, though that path is excluded defensively regardless.
 */
export async function captureSandboxDiff(
  sandbox: Pick<Sandbox, 'dir' | 'seedSha'>,
): Promise<string> {
  const { dir, seedSha } = sandbox
  // A failed git call throws: an empty diff would be reviewed as a change with no defects.
  const tracked = await git(dir, 'diff', seedSha, '--', '.', ...DIFF_EXCLUDES)
  const untracked = await git(
    dir,
    'ls-files',
    // NUL-separated: without it git quotes a name holding a non-ASCII or special
    // character, and the quoted form names no file.
    '-z',
    '--others',
    '--exclude-standard',
    '--',
    '.',
    ...DIFF_EXCLUDES,
  )
  const parts: string[] = []
  if (tracked.trim().length > 0) parts.push(tracked.trimEnd())
  for (const rel of untracked.split('\0').filter(Boolean)) {
    // `git diff --no-index` exits 1 when the files differ (they always do here:
    // one side is /dev/null); the diff text is on stdout regardless.
    const added = await run(['git', 'diff', '--no-index', '--', '/dev/null', rel], dir)
    if (added.stdout.trim().length > 0) parts.push(added.stdout.trimEnd())
  }
  return parts.join('\n')
}

export async function teardown(sandbox: Pick<Sandbox, 'root'>): Promise<void> {
  await rm(sandbox.root, { recursive: true, force: true })
}

/** Read a sandbox-relative file, or undefined when absent. */
export async function readSandboxFile(dir: string, rel: string): Promise<string | undefined> {
  const path = join(dir, rel)
  return (await exists(path)) ? Bun.file(path).text() : undefined
}

/** Whether a sandbox-relative path exists. */
export async function sandboxExists(dir: string, rel: string): Promise<boolean> {
  return exists(join(dir, rel))
}

export { run as spawnIn }
