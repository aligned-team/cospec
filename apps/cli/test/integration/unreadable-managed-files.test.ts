// Every read of a managed file, failure and command (unreadable-managed-files, design "Every
// read, failure and command"): the table is held here as data (`CELLS`, one entry per row and
// failure of the design's table) and every changed cell is walked in a real project, for the
// commands that read the file (`update`, `update --check`, `update --dry-run`, `init`,
// `doctor`), human and `--json`. Each cell asserts the effect, never the syscall: the path
// listed, the errno's `code`, the exit code, the rest of the report, and no bare `cospec: E…`
// line. A mode-000 file fails at `realpath` on macOS and at `open` on Linux, so the table's
// outcomes are defined by effect (design D12).
//
// A cell that is a `=` in the design table is pinned by its PR 6 test file (named in tasks.md);
// the `=` cells the design lists beside a changed cell are walked here too.

import { afterAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  cpSync,
  type Dirent,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import { cleanupAll, SOURCE_RUN_FLAGS } from '../fixtures/support.ts'
import {
  CAN_LOCK,
  CLAUDE_MD,
  type FailedEntry,
  OPSX_COMMAND,
  OPSX_SKILL,
  outputOf,
  type Project,
  project,
  run,
  write,
} from './harness-safety-support.ts'
import darwinFloorRows from './unreadable-managed-files.floor.darwin.json'
import linuxFloorRows from './unreadable-managed-files.floor.linux.json'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

// A hundred and more temp projects: removing them outlasts Bun's 5 s hook default on a loaded
// machine, which would fail the file on cleanup alone.
afterAll(cleanupAll, { timeout: 60_000 })

/** `U` is `update` (`--check`, `--dry-run`, a run), `D` is `doctor`, `I` is `init` (a refresh). */
type Cmd = 'U' | 'D' | 'I'
/** A pattern the listed error matches: the errno's code, or `link loop` for PR 6's refusal. */
type Code = string

interface Ctx {
  p: Project
  dir: string
  home: string
  /** Restores what a cell locked, so the temp directory can be removed. */
  undo: (() => void)[]
}

interface Cell {
  /** The design table's row and failure: `R1-A`, `R8-P`, and so on. */
  id: string
  /** `init --harness`. */
  harness: string
  /** Extra `init` arguments for the project (the Copilot cloud opt-in). */
  initArgs?: string[]
  /** The machine-global config the project is built under. */
  global?: { delivery?: 'skills' | 'commands' | 'both'; profile?: 'core' }
  /** Runs after `init`, makes the failure. */
  fail: (c: Ctx) => void
  cmds: readonly Cmd[]
  /** Paths each command lists: repo-relative, or absolute for a home-scoped file. */
  listed: readonly string[]
  /** The path `doctor` lists, when it differs. */
  doctorListed?: readonly string[]
  /** The errno `code` the listing names. */
  code: Code
  /** An exit code other than 1 per command. */
  exit?: Partial<Record<Cmd, number>>
  /** A command that lists nothing for this cell (unknowable, or told as a warning). */
  silent?: readonly Cmd[]
  /** `update` prints the binary's one cloud warning and exits 0. */
  cloudWarning?: boolean
  /** `init` arguments for the refresh, when they differ from `--harness <harness> --yes --no-gate`. */
  initRefresh?: string[]
  /**
   * Leftover candidates the scan keeps as `unreadable` instead of listing them (edit-aware-leftover-
   * cleanup design U): `init`'s `opsx.kept`, and doctor's `opsx-leftover-kept` WARNING.
   */
  keptUnread?: readonly string[]
}

const DARWIN = process.platform === 'darwin'

/**
 * A root config file or `openspec/AGENTS.md` of mode 000 (R15, R16): on macOS Bun cannot take its
 * real path, which the scan before edit-aware cleanup took for outside the project, so the scan
 * keeps it as `unreadable` and the run exits 0; on Linux it read the file, so it is a listed
 * failure (edit-aware-leftover-cleanup design U, which this change leaves as it is).
 */
const byPlatform = (path: string): Pick<Cell, 'listed' | 'keptUnread' | 'exit'> =>
  DARWIN ? { listed: [], keptUnread: [path], exit: { D: 0, I: 0 } } : { listed: [path] }

const BARE = /^cospec: E[A-Z]+:/m

/**
 * Every entry under `dir` with its size and mtime, sorted: what a check or a plan must leave as
 * it is. Taken by `lstat`, which a mode-000 file allows, and skipping a directory that cannot be
 * listed.
 */
function treeState(dir: string): string[] {
  const out: string[] = []
  const walk = (rel: string): void => {
    let entries: string[]
    try {
      entries = readdirSync(join(dir, rel))
    } catch {
      return
    }
    for (const name of entries) {
      const child = rel === '' ? name : `${rel}/${name}`
      if (child === '.git' || child.startsWith('.git/')) continue
      const stats = lstatSync(join(dir, child))
      out.push(`${child} ${stats.size} ${stats.mtimeMs}`)
      if (stats.isDirectory()) walk(child)
    }
  }
  walk('')
  return out.toSorted()
}

function lockFile(c: Ctx, rel: string): void {
  chmodSync(join(c.dir, rel), 0)
  // A later run may move or drop the file once the failure it was listed for is gone.
  c.undo.push(() => {
    if (existsSync(join(c.dir, rel))) chmodSync(join(c.dir, rel), 0o644)
  })
}

function lockDir(c: Ctx, rel: string): void {
  chmodSync(join(c.dir, rel), 0)
  c.undo.push(() => chmodSync(join(c.dir, rel), 0o755))
}

function lockHome(c: Ctx, rel: string, isDir = false): void {
  chmodSync(join(c.home, rel), 0)
  c.undo.push(() => chmodSync(join(c.home, rel), isDir ? 0o755 : 0o644))
}

/** Replace the file at `rel` with a directory (a directory where the file belongs). */
function dirInstead(base: string, rel: string): void {
  rmSync(join(base, rel))
  mkdirSync(join(base, rel))
}

const SKILL = '.claude/skills/cospec-explore/SKILL.md'
const COMMAND = '.claude/commands/cospec/explore.md'
const SHARED_SKILL = '.agents/skills/cospec-explore/SKILL.md'
const MARKER = '.agents/skills/.cospec-target'
const MANIFEST = 'openspec/.cospec-manifest.json'
const TOML = '.gemini/commands/cospec/explore.toml'
const CLOUD_AGENT = '.github/agents/cospec.agent.md'
const CONFIG = 'openspec/config.yaml'
const LEGACY_CODEX = '.codex/skills/cospec-explore/SKILL.md'
const CLOUD_SETUP = '.github/workflows/copilot-setup-steps.yml'

/** Opt out of the Copilot cloud files in `openspec/config.yaml`, as a person editing it does. */
function optOutOfCloud(c: Ctx): void {
  const config = join(c.dir, CONFIG)
  writeFileSync(
    config,
    readFileSync(config, 'utf8').replace('cloudAgent: true', 'cloudAgent: false'),
  )
}

/** A legacy copy of a shared skill under `.codex/skills`, carrying the same cospec provenance. */
function legacyCodexCopy(c: Ctx): void {
  mkdirSync(join(c.dir, dirname(LEGACY_CODEX)), { recursive: true })
  cpSync(join(c.dir, SHARED_SKILL), join(c.dir, LEGACY_CODEX))
}

const CELLS: readonly Cell[] = [
  // R1: a project skill, by every profile and delivery that reads the installed set.
  {
    id: 'R1-A',
    harness: 'claude',
    fail: (c) => lockFile(c, SKILL),
    cmds: ['U', 'D', 'I'],
    listed: [SKILL],
    code: 'EACCES',
  },
  {
    id: 'R1-A delivery skills',
    harness: 'claude,cursor',
    global: { delivery: 'skills' },
    fail: (c) => lockFile(c, SKILL),
    cmds: ['U', 'D', 'I'],
    listed: [SKILL],
    code: 'EACCES',
  },
  {
    id: 'R1-A profile core',
    harness: 'claude',
    global: { profile: 'core' },
    fail: (c) => lockFile(c, SKILL),
    cmds: ['U', 'D', 'I'],
    listed: [SKILL],
    code: 'EACCES',
  },
  {
    id: 'R1-A shared root',
    harness: 'codex',
    fail: (c) => lockFile(c, SHARED_SKILL),
    cmds: ['U', 'D', 'I'],
    listed: [SHARED_SKILL],
    code: 'EACCES',
  },
  {
    id: 'R1-D',
    harness: 'claude',
    fail: (c) => dirInstead(c.dir, SKILL),
    cmds: ['U', 'D', 'I'],
    listed: [SKILL],
    code: 'EISDIR',
    exit: {},
  },
  {
    id: 'R1-D delivery skills',
    harness: 'claude,cursor',
    global: { delivery: 'skills' },
    fail: (c) => dirInstead(c.dir, SKILL),
    cmds: ['U', 'D', 'I'],
    listed: [SKILL],
    code: 'EISDIR',
  },
  {
    id: 'R1-P',
    harness: 'claude',
    fail: (c) => lockDir(c, dirname(SKILL)),
    cmds: ['U', 'D', 'I'],
    listed: [SKILL],
    // Canon names the skill, a directory above it nothing may search hides it: doctor tells the
    // directory, once, and not that the file is missing.
    doctorListed: [dirname(SKILL)],
    code: 'EACCES',
  },
  // R2: a markdown command.
  {
    id: 'R2-A',
    harness: 'claude',
    fail: (c) => lockFile(c, COMMAND),
    cmds: ['U', 'D', 'I'],
    listed: [COMMAND],
    code: 'EACCES',
  },
  {
    id: 'R2-D',
    harness: 'claude',
    fail: (c) => dirInstead(c.dir, COMMAND),
    cmds: ['U', 'D', 'I'],
    listed: [COMMAND],
    code: 'EISDIR',
  },
  // R3a: a frontmatter-less tracked command under a scan root.
  {
    id: 'R3a-A',
    harness: 'gemini',
    fail: (c) => lockFile(c, TOML),
    cmds: ['U', 'D', 'I'],
    listed: [TOML],
    code: 'EACCES',
  },
  // R4: the shared-root marker.
  {
    id: 'R4-A',
    harness: 'codex',
    fail: (c) => lockFile(c, MARKER),
    cmds: ['U', 'D', 'I'],
    listed: [MARKER],
    code: 'EACCES',
  },
  // R5: a home-scoped skill, listed by its absolute path.
  {
    id: 'R5-A',
    harness: 'minimax-code',
    fail: (c) => lockHome(c, '.minimax/skills/cospec-explore/SKILL.md'),
    cmds: ['U', 'D', 'I'],
    listed: ['<home>/.minimax/skills/cospec-explore/SKILL.md'],
    code: 'EACCES',
  },
  {
    id: 'R5-A delivery skills',
    harness: 'minimax-code',
    global: { delivery: 'skills' },
    fail: (c) => lockHome(c, '.minimax/skills/cospec-explore/SKILL.md'),
    cmds: ['U', 'D', 'I'],
    listed: ['<home>/.minimax/skills/cospec-explore/SKILL.md'],
    code: 'EACCES',
  },
  {
    id: 'R5-D',
    harness: 'minimax-code',
    fail: (c) => dirInstead(c.home, '.minimax/skills/cospec-explore/SKILL.md'),
    cmds: ['U', 'D', 'I'],
    listed: ['<home>/.minimax/skills/cospec-explore/SKILL.md'],
    code: 'EISDIR',
  },
  // R5-P: the directory of one home skill. `update` fails the file its write visits; `doctor`, which
  // compares with canon, tells the directory, and neither calls the skill missing or "to install".
  {
    id: 'R5-P',
    harness: 'minimax-code',
    fail: (c) => lockHome(c, '.minimax/skills/cospec-explore', true),
    cmds: ['U', 'D'],
    listed: ['<home>/.minimax/skills/cospec-explore/SKILL.md'],
    doctorListed: ['<home>/.minimax/skills/cospec-explore'],
    code: 'EACCES',
  },
  // R6: a Copilot cloud file. `update` reports the binary's one warning and exits 0.
  {
    id: 'R6-A',
    harness: 'github-copilot',
    initArgs: ['--copilot-cloud'],
    initRefresh: ['--harness', 'github-copilot', '--copilot-cloud', '--yes', '--no-gate'],
    fail: (c) => lockFile(c, CLOUD_AGENT),
    cmds: ['U', 'D', 'I'],
    listed: [CLOUD_AGENT],
    code: 'EACCES',
    exit: { U: 0 },
    cloudWarning: true,
  },
  // R6, the remove directive: an opted-out run classifies each cloud file before it removes it, and
  // one it cannot read stays, keeps its manifest record and is told (never "no drift", never
  // untracked), as `update` warns and `init` fails the GitHub Copilot setup.
  {
    id: 'R6-A remove (opted out)',
    harness: 'github-copilot',
    initArgs: ['--copilot-cloud'],
    initRefresh: ['--harness', 'github-copilot', '--no-copilot-cloud', '--yes', '--no-gate'],
    fail: (c) => {
      optOutOfCloud(c)
      lockFile(c, CLOUD_SETUP)
    },
    cmds: ['U', 'D', 'I'],
    listed: [CLOUD_SETUP],
    code: 'EACCES',
    exit: { U: 0 },
    cloudWarning: true,
  },
  {
    id: 'R6-A remove (github-copilot not configured)',
    harness: 'github-copilot',
    initArgs: ['--copilot-cloud'],
    fail: (c) => {
      // No evidence of the row is left, so the next run takes the cloud files away.
      rmSync(join(c.dir, '.github/skills'), { recursive: true })
      rmSync(join(c.dir, '.github/prompts'), { recursive: true })
      lockFile(c, CLOUD_SETUP)
    },
    cmds: ['U', 'D'],
    listed: [CLOUD_SETUP],
    code: 'EACCES',
    exit: { U: 0 },
    cloudWarning: true,
  },
  {
    id: 'R6-A remove (the agent)',
    harness: 'github-copilot',
    initArgs: ['--copilot-cloud'],
    initRefresh: ['--harness', 'github-copilot', '--no-copilot-cloud', '--yes', '--no-gate'],
    fail: (c) => {
      optOutOfCloud(c)
      lockFile(c, CLOUD_AGENT)
    },
    cmds: ['U', 'D', 'I'],
    listed: [CLOUD_AGENT],
    code: 'EACCES',
    exit: { U: 0 },
    cloudWarning: true,
  },
  {
    id: 'R6-P remove (opted out)',
    harness: 'github-copilot',
    initArgs: ['--copilot-cloud'],
    initRefresh: ['--harness', 'github-copilot', '--no-copilot-cloud', '--yes', '--no-gate'],
    fail: (c) => {
      optOutOfCloud(c)
      lockDir(c, '.github/workflows')
    },
    cmds: ['U', 'D', 'I'],
    listed: [CLOUD_SETUP],
    code: 'EACCES',
    exit: { U: 0 },
    cloudWarning: true,
  },
  {
    id: 'R6-P write',
    harness: 'github-copilot',
    initArgs: ['--copilot-cloud'],
    initRefresh: ['--harness', 'github-copilot', '--copilot-cloud', '--yes', '--no-gate'],
    fail: (c) => lockDir(c, '.github/workflows'),
    cmds: ['U', 'D', 'I'],
    listed: [CLOUD_SETUP],
    code: 'EACCES',
    exit: { U: 0 },
    cloudWarning: true,
  },
  // R7: an orphan skill, read only to decide its removal.
  {
    id: 'R7-A',
    harness: 'claude',
    fail: (c) => {
      const orphan = '.claude/skills/cospec-orphan/SKILL.md'
      mkdirSync(join(c.dir, dirname(orphan)), { recursive: true })
      cpSync(join(c.dir, SKILL), join(c.dir, orphan))
      lockFile(c, orphan)
    },
    cmds: ['U', 'D', 'I'],
    listed: ['.claude/skills/cospec-orphan/SKILL.md'],
    code: 'EACCES',
  },
  // R8: the manifest.
  {
    id: 'R8-A',
    harness: 'claude,gemini',
    fail: (c) => lockFile(c, MANIFEST),
    cmds: ['U', 'D', 'I'],
    listed: [MANIFEST],
    code: 'EACCES',
  },
  // A directory where the manifest belongs stays the write's failure (harness-write-safety).
  {
    id: 'R8-D',
    harness: 'claude,gemini',
    fail: (c) => dirInstead(c.dir, MANIFEST),
    cmds: ['I'],
    listed: [MANIFEST],
    code: 'EISDIR',
  },
  // R10: a `.codex/skills` copy, read by the migration and by detection.
  {
    id: 'R10-A',
    harness: 'codex',
    fail: (c) => {
      legacyCodexCopy(c)
      lockFile(c, LEGACY_CODEX)
    },
    cmds: ['U', 'D', 'I'],
    listed: [LEGACY_CODEX],
    code: 'EACCES',
  },
  {
    id: 'R10-D',
    harness: 'codex',
    fail: (c) => {
      legacyCodexCopy(c)
      dirInstead(c.dir, LEGACY_CODEX)
    },
    cmds: ['U', 'D', 'I'],
    listed: [LEGACY_CODEX],
    code: 'EISDIR',
  },
  // R11: an OpenSpec file under a legacy tool root whose destination exists.
  {
    id: 'R11-A',
    harness: 'kimi',
    fail: (c) => {
      write(c.dir, '.kimi/skills/openspec-explore/SKILL.md', OPSX_SKILL)
      write(c.dir, '.kimi-code/skills/openspec-explore/SKILL.md', OPSX_SKILL)
      lockFile(c, '.kimi/skills/openspec-explore/SKILL.md')
    },
    cmds: ['U', 'I'],
    listed: ['.kimi/skills/openspec-explore/SKILL.md'],
    code: 'EACCES',
  },
  // R13: the gate-adoption read of mise.toml (an `init` without a gate flag).
  {
    id: 'R13-A',
    harness: 'claude',
    fail: (c) => {
      write(c.dir, 'mise.toml', '[tasks."cospec:check"]\nrun = "true"\n')
      lockFile(c, 'mise.toml')
    },
    cmds: ['I'],
    listed: ['mise.toml'],
    code: 'EACCES',
    initRefresh: ['--harness', 'claude', '--yes'],
  },
  {
    id: 'R13-D',
    harness: 'claude',
    fail: (c) => mkdirSync(join(c.dir, 'mise.toml')),
    cmds: ['I'],
    listed: ['mise.toml'],
    code: 'EISDIR',
    initRefresh: ['--harness', 'claude', '--yes'],
  },
  // R14: an OpenSpec-authored candidate under a scan root, read to classify it.
  {
    id: 'R14-A',
    harness: 'claude',
    fail: (c) => {
      write(c.dir, '.claude/skills/openspec-explore/SKILL.md', OPSX_SKILL)
      lockFile(c, '.claude/skills/openspec-explore/SKILL.md')
    },
    cmds: ['D', 'I'],
    listed: ['.claude/skills/openspec-explore/SKILL.md'],
    code: 'EACCES',
  },
  // R15: `openspec/AGENTS.md`.
  {
    id: 'R15-A',
    harness: 'claude',
    fail: (c) => {
      write(c.dir, 'openspec/AGENTS.md', '# agents\n')
      lockFile(c, 'openspec/AGENTS.md')
    },
    cmds: ['D', 'I'],
    ...byPlatform('openspec/AGENTS.md'),
    code: 'EACCES',
  },
  // R16: a root config file with an OpenSpec block.
  {
    id: 'R16-A',
    harness: 'claude',
    fail: (c) => {
      write(c.dir, 'CLAUDE.md', CLAUDE_MD)
      lockFile(c, 'CLAUDE.md')
    },
    cmds: ['D', 'I'],
    ...byPlatform('CLAUDE.md'),
    code: 'EACCES',
  },
  // R17: an OpenSpec skill left in a home skills directory.
  {
    id: 'R17-A',
    harness: 'minimax-code',
    fail: (c) => {
      write(c.home, '.minimax/skills/openspec-explore/SKILL.md', OPSX_SKILL)
      lockHome(c, '.minimax/skills/openspec-explore/SKILL.md')
    },
    cmds: ['D', 'I'],
    listed: ['<home>/.minimax/skills/openspec-explore/SKILL.md'],
    code: 'EACCES',
  },
  // The `=` cells beside the changed ones: a directory above the file, a file where a
  // directory belongs, a link loop. Each is the failure of its own write, as harness-write-safety
  // decided, and none ends a run on a bare errno.
  {
    id: 'R2-P',
    harness: 'claude',
    fail: (c) => lockDir(c, dirname(COMMAND)),
    cmds: ['U', 'I'],
    listed: [COMMAND],
    code: 'EACCES',
  },
  {
    id: 'R1-N',
    harness: 'claude',
    fail: (c) => {
      rmSync(join(c.dir, '.claude/skills'), { recursive: true })
      writeFileSync(join(c.dir, '.claude/skills'), 'a file\n')
    },
    cmds: ['U', 'I'],
    listed: [SKILL],
    code: 'ENOTDIR',
  },
  {
    id: 'R1-L',
    harness: 'claude',
    fail: (c) => {
      rmSync(join(c.dir, SKILL))
      symlinkSync('SKILL.md', join(c.dir, SKILL))
    },
    // `doctor` tells a loop as a `refused-path` finding (harness-link-loops pins it).
    cmds: ['U', 'I'],
    listed: [SKILL],
    code: 'link loop',
  },
  {
    id: 'R4-N',
    harness: 'codex',
    fail: (c) => {
      rmSync(join(c.dir, '.agents/skills'), { recursive: true })
      writeFileSync(join(c.dir, '.agents/skills'), 'a file\n')
    },
    cmds: ['U', 'I'],
    listed: [MARKER],
    // `mkdir -p` onto a file answers `EEXIST`: the path-type failure the binary calls `ENOTDIR`.
    code: 'ENOTDIR|EEXIST',
  },
  {
    id: 'R5-N',
    harness: 'minimax-code',
    fail: (c) => {
      rmSync(join(c.home, '.minimax/skills'), { recursive: true })
      writeFileSync(join(c.home, '.minimax/skills'), 'a file\n')
    },
    cmds: ['I'],
    listed: ['<home>/.minimax/skills/cospec-explore/SKILL.md'],
    code: 'ENOTDIR',
  },
  // R21: a scan root a walk cannot list, with nothing generated below it.
  {
    id: 'R21-A',
    harness: 'claude',
    fail: (c) => {
      mkdirSync(join(c.dir, '.cursor'))
      lockDir(c, '.cursor')
    },
    cmds: ['D', 'I'],
    listed: ['.cursor'],
    code: 'EACCES',
  },
]

/** `<home>` stands for the sandbox's home directory in `listed`. */
const resolveListed = (paths: readonly string[], home: string): string[] =>
  paths.map((p) => p.replace('<home>', home))

interface Json {
  files?: { path: string; outcome: string }[]
  failed?: FailedEntry[]
  failures?: { path: string }[]
  findings?: { level: string; check: string; message: string }[]
}

async function runJson<T = Json>(
  p: Project,
  args: string[],
): Promise<{ result: Awaited<ReturnType<typeof run>>; doc: Json & T }> {
  const result = await run(p, [...args, '--json'])
  return { result, doc: JSON.parse(result.stdout) as Json & T }
}

async function build(cell: Cell): Promise<Ctx> {
  const p = project()
  const home = p.env.HOME!
  if (cell.global !== undefined) {
    const dir = join(p.env.XDG_CONFIG_HOME!, 'openspec')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'config.json'), `${JSON.stringify(cell.global)}\n`)
  }
  const made = await run(p, [
    'init',
    '--harness',
    cell.harness,
    '--yes',
    '--no-gate',
    ...(cell.initArgs ?? []),
  ])
  expect(made.exitCode).toBe(0)
  const c: Ctx = { p, dir: p.dir, home, undo: [] }
  cell.fail(c)
  return c
}

async function walkUpdate(cell: Cell, c: Ctx, listed: string[]): Promise<void> {
  const exit = cell.exit?.U ?? 1
  const silent = cell.silent?.includes('U') === true
  // A plan never calls a file it could not read current, a Copilot cloud file included: it fails
  // where the run only warns, as the binary's one warning keeps the run's exit code.
  const planExit = silent ? exit : 1
  const before = treeState(c.dir)
  const check = await runJson(c.p, ['update', '--check'])
  expect(check.result.stderr).not.toMatch(BARE)
  expect(check.result.exitCode).toBe(planExit)
  const human = await run(c.p, ['update', '--check'])
  expect(human.stderr).not.toMatch(BARE)
  const dry = await runJson(c.p, ['update', '--dry-run'])
  expect(dry.result.stderr).not.toMatch(BARE)
  // A check and a plan write nothing.
  expect(treeState(c.dir)).toEqual(before)
  if (!silent) {
    for (const path of listed) {
      expect(check.doc.failed?.map((f) => f.path)).toContain(path)
      expect(check.doc.failed?.find((f) => f.path === path)?.error).toMatch(new RegExp(cell.code))
      expect(human.stdout).toContain('Failed:')
      expect(human.stdout).toContain(path)
      expect(dry.doc.failures?.map((f) => f.path)).toContain(path)
    }
    expect(human.stdout).not.toContain('no drift')
    expect(human.exitCode).toBe(1)
    expect(dry.result.exitCode).toBe(1)
  } else {
    expect(human.exitCode).toBe(exit)
    expect(dry.result.exitCode).toBe(exit)
  }
  const real = await runJson(c.p, ['update'])
  expect(real.result.stderr).not.toMatch(BARE)
  expect(real.result.exitCode).toBe(exit)
  if (cell.cloudWarning === true) {
    expect(real.result.stderr).toContain('Warning: failed to sync Copilot cloud agent files')
    expect(real.doc.failed ?? []).toEqual([])
  } else if (!silent) {
    for (const path of listed) expect(real.doc.failed?.map((f) => f.path)).toContain(path)
  }
}

async function walkDoctor(cell: Cell, c: Ctx, listed: string[]): Promise<void> {
  const exit = cell.exit?.D ?? 1
  const json = await runJson(c.p, ['doctor'])
  expect(json.result.stderr).not.toMatch(BARE)
  expect(json.result.exitCode).toBe(exit)
  // The report is the rest of the checks, not a bare line.
  expect(json.doc.findings).toBeDefined()
  for (const path of listed) {
    const named = (json.doc.findings ?? []).filter(
      (f) => f.check === 'unreadable-file' && f.message.includes(path),
    )
    expect(named).toHaveLength(1)
    expect(named[0]!.level).toBe('ERROR')
    expect(named[0]!.message).toMatch(new RegExp(cell.code))
    // A file doctor could not read is left out of the checks that read its text.
    const guessed = (json.doc.findings ?? []).filter(
      (f) =>
        ['stale-harness', 'dangling-ref', 'mixed-versions'].includes(f.check) &&
        f.message.includes(path),
    )
    expect(guessed).toEqual([])
  }
  for (const path of cell.keptUnread ?? []) {
    const named = (json.doc.findings ?? []).filter((f) => f.message.includes(path))
    expect(named.map((f) => `${f.level} ${f.check}`)).toEqual(['WARNING opsx-leftover-kept'])
  }
  const human = await run(c.p, ['doctor'])
  expect(human.stderr).not.toMatch(BARE)
  expect(human.stdout).toContain('cospec doctor')
  for (const path of [...listed, ...(cell.keptUnread ?? [])]) expect(human.stdout).toContain(path)
}

async function walkInit(cell: Cell, c: Ctx, listed: string[]): Promise<void> {
  const args = cell.initRefresh ?? ['--harness', cell.harness, '--yes', '--no-gate']
  const json = await runJson(c.p, ['init', ...args])
  expect(json.result.stderr).not.toMatch(BARE)
  expect(json.result.exitCode).toBe(cell.exit?.I ?? 1)
  for (const path of listed) {
    expect(json.doc.failed?.map((f) => f.path)).toContain(path)
    expect(json.doc.failed?.find((f) => f.path === path)?.error).toMatch(new RegExp(cell.code))
    // Each file is listed once.
    expect(json.doc.failed?.filter((f) => f.path === path)).toHaveLength(1)
  }
  const kept = (json.doc as { opsx?: { kept?: { path: string; reason: string }[] } }).opsx?.kept
  for (const path of cell.keptUnread ?? []) {
    expect(json.doc.failed?.map((f) => f.path)).not.toContain(path)
    expect((kept ?? []).filter((k) => k.path === path).map((k) => k.reason)).toEqual(['unreadable'])
  }
  // The human receipt, on a project of its own: the run above may have moved or dropped files.
  const second = await build(cell)
  try {
    const human = await run(second.p, ['init', ...args])
    expect(human.stderr).not.toMatch(BARE)
    if (cell.listed.length > 0) expect(outputOf(human)).toContain('Failed:')
    for (const path of [...resolveListed(cell.listed, second.home), ...(cell.keptUnread ?? [])]) {
      expect(human.stdout).toContain(path)
    }
  } finally {
    for (const undo of second.undo.toReversed()) undo()
  }
}

describe.skipIf(!CAN_LOCK)('every changed cell of the design table', () => {
  for (const cell of CELLS) {
    for (const cmd of cell.cmds) {
      test.concurrent(`${cell.id}: ${cmd}`, async () => {
        const c = await build(cell)
        try {
          const listed = resolveListed(cell.listed, c.home)
          const doctorListed = resolveListed(cell.doctorListed ?? cell.listed, c.home)
          if (cmd === 'U') await walkUpdate(cell, c, listed)
          else if (cmd === 'D') await walkDoctor(cell, c, doctorListed)
          else await walkInit(cell, c, listed)
        } finally {
          for (const undo of c.undo.toReversed()) undo()
        }
      }, 240_000)
    }
  }
})

// --- what a read decides: the repro, cleanup by role, and what an unreadable file leaves alone ---

/** An unreadable skill and a profile or delivery: the reproduction, each command, no bare line. */
describe.skipIf(!CAN_LOCK)('repro: an unreadable skill under delivery skills', () => {
  test('update --check and doctor print their report and list the file', async () => {
    const cell = CELLS[1]!
    const c = await build(cell)
    try {
      const check = await run(c.p, ['update', '--check'])
      expect(check.stderr).not.toMatch(BARE)
      expect(check.exitCode).toBe(1)
      expect(check.stdout).toContain('Failed:')
      expect(check.stdout).toContain(SKILL)
      expect(check.stdout).not.toContain('no drift')
      const doctor = await runJson(c.p, ['doctor'])
      expect(doctor.result.stderr).not.toMatch(BARE)
      expect(doctor.result.exitCode).toBe(1)
      expect(
        (doctor.doc.findings ?? []).filter(
          (f) => f.check === 'unreadable-file' && f.message.includes(SKILL),
        ),
      ).toHaveLength(1)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)
})

/** A project whose claude harness has OpenSpec opsx leftovers `--remove-opsx` would remove. */
async function withLeftovers(extra: (c: Ctx) => void): Promise<Ctx> {
  const c = await build({
    id: 'leftovers',
    harness: 'claude',
    fail: (cc) => {
      write(cc.dir, '.claude/commands/opsx/explore.md', OPSX_COMMAND)
      write(cc.dir, 'CLAUDE.md', CLAUDE_MD)
      extra(cc)
    },
    cmds: ['I'],
    listed: [],
    code: 'EACCES',
  })
  return c
}

describe.skipIf(!CAN_LOCK)('cleanup counts a read by the role it plays', () => {
  test('a read that decides what is written (an unreadable skill) blocks every removal', async () => {
    const c = await withLeftovers((cc) => lockFile(cc, SKILL))
    try {
      const doc = await runJson(c.p, ['init', '--harness', 'claude', '--no-gate', '--remove-opsx'])
      expect(doc.result.stderr).not.toMatch(BARE)
      expect(doc.result.exitCode).toBe(1)
      expect(doc.doc.failed?.map((f) => f.path)).toContain(SKILL)
      expect(existsSync(join(c.dir, '.claude/commands/opsx/explore.md'))).toBe(true)
      const human = await withLeftovers((cc) => lockFile(cc, SKILL))
      try {
        const out = await run(human.p, [
          'init',
          '--harness',
          'claude',
          '--no-gate',
          '--remove-opsx',
        ])
        expect(out.stdout).toContain('Cleanup skipped')
        expect(out.exitCode).toBe(1)
      } finally {
        for (const undo of human.undo.toReversed()) undo()
      }
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)

  // A folder the leftover scan cannot list is a read that only decides what it removes (D4, D8). A
  // leftover *file* the scan cannot read is decided by edit-aware-leftover-cleanup's design U
  // instead: one the scan before it ended the run on stops the project's removals
  // (`leftover-unreadable.test.ts` pins that).
  test('a read that only decides a removal (a folder the leftover scan cannot list) blocks nothing', async () => {
    const folder = '.claude/skills/openspec-notes'
    const c = await withLeftovers((cc) => {
      write(cc.dir, `${folder}/SKILL.md`, OPSX_SKILL)
      lockDir(cc, folder)
    })
    try {
      const doc = await runJson<{ opsx: { removed: boolean; found: unknown[] } }>(c.p, [
        'init',
        '--harness',
        'claude',
        '--no-gate',
        '--remove-opsx',
      ])
      expect(doc.result.stderr).not.toMatch(BARE)
      expect(doc.result.exitCode).toBe(1)
      expect(doc.doc.failed?.map((f) => f.path)).toEqual([folder])
      // The provable leftovers are removed, and nothing below the folder is listed as one of them.
      expect(doc.doc.opsx.removed).toBe(true)
      expect(existsSync(join(c.dir, '.claude/commands/opsx/explore.md'))).toBe(false)
      expect(read(c.dir, 'CLAUDE.md')).not.toContain('OPENSPEC:START')
      expect(JSON.stringify(doc.doc.opsx.found)).not.toContain(folder)
      expect((doc.doc as { notMeasured?: unknown[] }).notMeasured).toBeUndefined()
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
    expect(existsSync(join(c.dir, folder, 'SKILL.md'))).toBe(true)
  }, 240_000)

  test('an unreadable .codex/skills copy keeps its own file and blocks no orphan removal', async () => {
    const c = await build({
      id: 'R10-orphan',
      harness: 'codex',
      fail: (cc) => {
        legacyCodexCopy(cc)
        lockFile(cc, LEGACY_CODEX)
        const orphan = '.agents/skills/cospec-orphan/SKILL.md'
        mkdirSync(join(cc.dir, dirname(orphan)), { recursive: true })
        cpSync(join(cc.dir, SHARED_SKILL), join(cc.dir, orphan))
      },
      cmds: ['U'],
      listed: [LEGACY_CODEX],
      code: 'EACCES',
    })
    try {
      const out = await run(c.p, ['update'])
      expect(out.stderr).not.toMatch(BARE)
      expect(out.exitCode).toBe(1)
      expect(out.stdout).toContain(LEGACY_CODEX)
      expect(out.stdout).not.toContain('Cleanup skipped')
      expect(existsSync(join(c.dir, LEGACY_CODEX))).toBe(true)
      expect(existsSync(join(c.dir, '.agents/skills/cospec-orphan/SKILL.md'))).toBe(false)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)
})

describe.skipIf(!CAN_LOCK)('what an unreadable file leaves alone', () => {
  test('an unreadable manifest: no sidecar, the manifest as it was, cleanup skipped', async () => {
    const orphan = '.claude/commands/cospec/zz-orphan.md'
    const c = await build({
      id: 'R8-orphan',
      harness: 'claude,gemini',
      fail: (cc) => {
        cpSync(join(cc.dir, COMMAND), join(cc.dir, orphan))
        lockFile(cc, MANIFEST)
      },
      cmds: ['U'],
      listed: [MANIFEST],
      code: 'EACCES',
    })
    try {
      const before = treeState(c.dir)
      const out = await runJson<unknown>(c.p, ['update'])
      expect(out.result.stderr).not.toMatch(BARE)
      expect(out.result.exitCode).toBe(1)
      expect(out.doc.failed?.map((f) => f.path)).toEqual([MANIFEST])
      // Every frontmatter-less file is left alone: no outcome invented, no sidecar written.
      expect(out.doc.files?.filter((f) => f.path.endsWith('.toml'))).toEqual([])
      expect(treeState(c.dir)).toEqual(before)
      expect(existsSync(join(c.dir, orphan))).toBe(true)
      const human = await run(c.p, ['update'])
      expect(human.stdout).toContain('Cleanup skipped')
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)

  test('an unreadable marker: no skill is rewritten for another row, and none is removed', async () => {
    const c = await build({
      id: 'R4-guess',
      // The marker names `agents`; with it unreadable, no other row is guessed to own the root.
      harness: 'agents',
      fail: (cc) => {
        // A stale stamp a writer would refresh; with no writer for the root, it stays.
        const skill = join(cc.dir, SHARED_SKILL)
        writeFileSync(skill, readFileSync(skill, 'utf8').replace(/cospec@[\d.]+/, 'cospec@0.0.1'))
        lockFile(cc, MARKER)
      },
      cmds: ['U'],
      listed: [MARKER],
      code: 'EACCES',
    })
    try {
      const before = treeState(join(c.dir, '.agents'))
      const out = await runJson<unknown>(c.p, ['update'])
      expect(out.result.stderr).not.toMatch(BARE)
      expect(out.result.exitCode).toBe(1)
      expect(out.doc.failed?.map((f) => f.path)).toContain(MARKER)
      expect(treeState(join(c.dir, '.agents'))).toEqual(before)
      expect(readFileSync(join(c.dir, SHARED_SKILL), 'utf8')).toContain('cospec@0.0.1')
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)
})

describe.skipIf(!CAN_LOCK)('an unreadable config.yaml is ignored, as the binary ignores it', () => {
  for (const [name, fail, code] of [
    ['mode 000', (c: Ctx) => lockFile(c, CONFIG), 'EACCES'],
    ['a directory', (c: Ctx) => dirInstead(c.dir, CONFIG), 'EISDIR'],
  ] as const) {
    test(`${name}: update and init warn and go on, doctor reports it once`, async () => {
      const c = await build({
        id: `R9 ${name}`,
        harness: 'github-copilot',
        fail,
        cmds: ['U'],
        listed: [],
        code,
      })
      try {
        const warning = new RegExp(`Warning: could not parse .*openspec/config\\.yaml \\(${code}`)
        const update = await run(c.p, ['update'])
        expect(update.stderr).not.toMatch(BARE)
        expect(update.stderr).toMatch(warning)
        expect(update.exitCode).toBe(0)
        const init = await run(c.p, ['init', '--harness', 'github-copilot', '--yes', '--no-gate'])
        expect(init.stderr).not.toMatch(BARE)
        expect(init.stderr).toMatch(warning)
        expect(init.exitCode).toBe(0)
        const doctor = await runJson(c.p, ['doctor'])
        expect(doctor.result.stderr).not.toMatch(BARE)
        const config = (doctor.doc.findings ?? []).filter((f) => f.check === 'config')
        expect(config).toHaveLength(1)
        expect(config[0]!.message).toContain(code)
        expect(doctor.result.exitCode).toBe(1)
      } finally {
        for (const undo of c.undo.toReversed()) undo()
      }
    }, 240_000)
  }
})

describe.skipIf(!CAN_LOCK)('a directory a walk meets', () => {
  test('a scan root that is a regular file holds nothing: doctor and init go on', async () => {
    const c = await build({
      id: 'R21-N',
      harness: 'claude',
      fail: (cc) => {
        rmSync(join(cc.dir, '.cursor'), { recursive: true, force: true })
        writeFileSync(join(cc.dir, '.cursor'), 'a file\n')
      },
      cmds: ['D'],
      listed: [],
      code: 'ENOTDIR',
    })
    try {
      const doctor = await runJson(c.p, ['doctor'])
      expect(doctor.result.stderr).not.toMatch(BARE)
      expect(doctor.result.exitCode).toBe(0)
      expect((doctor.doc.findings ?? []).filter((f) => f.check === 'unreadable-file')).toEqual([])
      const init = await runJson(c.p, ['init', '--harness', 'claude', '--yes', '--no-gate'])
      expect(init.result.stderr).not.toMatch(BARE)
      expect(init.result.exitCode).toBe(0)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)

  test('a .claude that is a regular file: doctor prints its report with no finding for it', async () => {
    const c = await build({
      id: 'R21-N .claude',
      harness: 'claude',
      fail: (cc) => {
        rmSync(join(cc.dir, '.claude'), { recursive: true })
        writeFileSync(join(cc.dir, '.claude'), 'a file\n')
      },
      cmds: ['D'],
      listed: [],
      code: 'ENOTDIR',
    })
    try {
      const doctor = await runJson(c.p, ['doctor'])
      expect(doctor.result.stderr).not.toMatch(BARE)
      expect(doctor.result.exitCode).toBe(0)
      expect(doctor.doc.findings).toEqual([])
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)

  test('.claude mode 000 with nothing tracked below it: update is silent, doctor lists the directory', async () => {
    const c = await build({
      id: 'R1-X',
      harness: 'claude',
      fail: (cc) => lockDir(cc, '.claude'),
      cmds: ['U', 'D'],
      listed: [],
      code: 'EACCES',
    })
    try {
      // Unknowable: no manifest entry names a file below `.claude`, so update cannot say one exists.
      const update = await run(c.p, ['update', '--check'])
      expect(update.stderr).not.toMatch(BARE)
      expect(update.exitCode).toBe(0)
      expect(update.stdout).not.toContain('Failed:')
      // The directory itself is a scan root that cannot be listed, and doctor says so once.
      const doctor = await runJson(c.p, ['doctor'])
      expect(doctor.result.stderr).not.toMatch(BARE)
      const named = (doctor.doc.findings ?? []).filter(
        (f) => f.check === 'unreadable-file' && f.message.includes('.claude '),
      )
      expect(named).toHaveLength(1)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)
})

describe.skipIf(!CAN_LOCK)(
  'a Copilot cloud file a removal cannot read is neither removed nor untracked',
  () => {
    const OPT_OUT = [
      'init',
      '--harness',
      'github-copilot',
      '--no-copilot-cloud',
      '--yes',
      '--no-gate',
    ]
    const tracked = (c: Ctx): boolean => read(c.dir, MANIFEST).includes(CLOUD_SETUP)

    async function optedOut(): Promise<Ctx> {
      return build({
        id: 'R6 converge',
        harness: 'github-copilot',
        initArgs: ['--copilot-cloud'],
        fail: (c) => {
          optOutOfCloud(c)
          lockFile(c, CLOUD_SETUP)
        },
        cmds: ['U'],
        listed: [CLOUD_SETUP],
        code: 'EACCES',
      })
    }

    test('update warns, keeps the file and its record, and the next update settles it', async () => {
      const c = await optedOut()
      try {
        const warned = await run(c.p, ['update'])
        expect(warned.exitCode).toBe(0)
        expect(warned.stderr).toMatch(/Warning: failed to sync Copilot cloud agent files: EACCES/)
        expect(existsSync(join(c.dir, CLOUD_SETUP))).toBe(true)
        expect(tracked(c)).toBe(true)
        // The record is what lets the next run tell the file is cospec's: with the permission back,
        // the run removes it and the manifest forgets it.
        chmodSync(join(c.dir, CLOUD_SETUP), 0o644)
        const settled = await run(c.p, ['update'])
        expect(settled.exitCode).toBe(0)
        expect(existsSync(join(c.dir, CLOUD_SETUP))).toBe(false)
        expect(tracked(c)).toBe(false)
        const check = await run(c.p, ['update', '--check'])
        expect(check.exitCode).toBe(0)
        expect(check.stdout).toContain('no drift')
      } finally {
        for (const undo of c.undo.toReversed()) undo()
      }
    }, 240_000)

    test('init fails the setup, keeps the file and its record, and update settles it later', async () => {
      const c = await optedOut()
      try {
        const failed = await runJson(c.p, OPT_OUT)
        expect(failed.result.exitCode).toBe(1)
        expect(failed.doc.failed?.map((f) => f.path)).toEqual([CLOUD_SETUP])
        expect(existsSync(join(c.dir, CLOUD_SETUP))).toBe(true)
        expect(tracked(c)).toBe(true)
        chmodSync(join(c.dir, CLOUD_SETUP), 0o644)
        const settled = await run(c.p, ['update'])
        expect(settled.exitCode).toBe(0)
        expect(existsSync(join(c.dir, CLOUD_SETUP))).toBe(false)
      } finally {
        for (const undo of c.undo.toReversed()) undo()
      }
    }, 240_000)
  },
)

/** What doctor must not guess about a file it cannot see. */
const guesses = (doc: Json): string[] =>
  (doc.findings ?? [])
    .filter((f) => ['schema-missing', 'installed-workflows', 'dangling-ref'].includes(f.check))
    .map((f) => `${f.check}: ${f.message}`)

describe.skipIf(!CAN_LOCK)(
  'doctor does not guess about a file behind a directory it cannot search',
  () => {
    test('a project skill directory: told as the directory, never as a missing skill', async () => {
      const c = await build({
        id: 'R1-P doctor',
        harness: 'claude',
        fail: (cc) => lockDir(cc, dirname(SKILL)),
        cmds: ['D'],
        listed: [],
        code: 'EACCES',
      })
      try {
        const doctor = await runJson(c.p, ['doctor'])
        expect(doctor.result.stderr).not.toMatch(BARE)
        expect(guesses(doctor.doc)).toEqual([])
        expect(
          (doctor.doc.findings ?? []).filter((f) => f.check === 'unreadable-file'),
        ).toHaveLength(1)
      } finally {
        for (const undo of c.undo.toReversed()) undo()
      }
    }, 240_000)

    test('a home skill directory: told as the directory, not as a workflow update would install', async () => {
      const c = await build({
        id: 'R5-P doctor',
        harness: 'minimax-code',
        fail: (cc) => lockHome(cc, '.minimax/skills/cospec-explore', true),
        cmds: ['D'],
        listed: [],
        code: 'EACCES',
      })
      try {
        const doctor = await runJson(c.p, ['doctor'])
        expect(doctor.result.stderr).not.toMatch(BARE)
        expect(guesses(doctor.doc)).toEqual([])
        const named = (doctor.doc.findings ?? []).filter((f) => f.check === 'unreadable-file')
        expect(named.map((f) => f.message)).toEqual([
          expect.stringContaining(join(c.home, '.minimax/skills/cospec-explore')),
        ])
      } finally {
        for (const undo of c.undo.toReversed()) undo()
      }
    }, 240_000)

    test('a home skills root that is a regular file (R5-N): absence, as existsSync answers it, and the leftover scan’s one finding', async () => {
      const c = await build({
        id: 'R5-N doctor',
        harness: 'minimax-code',
        fail: (cc) => {
          rmSync(join(cc.home, '.minimax/skills'), { recursive: true })
          writeFileSync(join(cc.home, '.minimax/skills'), 'a file\n')
        },
        cmds: ['D'],
        listed: [],
        code: 'ENOTDIR',
      })
      try {
        // Before edit-aware-leftover-cleanup, doctor ended with `cospec: ENOTDIR: not a directory,
        // scandir '…'`. Its home leftover scan now lists the folder it cannot list (its design U, the
        // floor this change sits on); every read of this change answers absence, so that is the one
        // finding, and the checks that need a skill have none to read.
        const doctor = await runJson(c.p, ['doctor'])
        expect(doctor.result.stderr).not.toMatch(BARE)
        expect(doctor.result.exitCode).toBe(1)
        expect(
          (doctor.doc.findings ?? [])
            .filter((f) => f.check === 'unreadable-file')
            .map((f) => f.message),
        ).toEqual([
          `${join(c.home, '.minimax/skills')} cannot be read to look for a leftover openspec file or marker block (ENOTDIR: not a directory, scandir '${join(c.home, '.minimax/skills')}')`,
        ])
        expect(guesses(doctor.doc)).toEqual([])
      } finally {
        for (const undo of c.undo.toReversed()) undo()
      }
    }, 240_000)

    test('a skill a reference names: never a dangling reference, told once as the directory', async () => {
      const c = await build({
        id: 'dangling',
        harness: 'claude',
        global: { delivery: 'skills' },
        fail: (cc) => lockDir(cc, '.claude/skills/cospec-apply-change'),
        cmds: ['D'],
        listed: [],
        code: 'EACCES',
      })
      try {
        const doctor = await runJson(c.p, ['doctor'])
        expect(doctor.result.stderr).not.toMatch(BARE)
        expect(guesses(doctor.doc)).toEqual([])
        const named = (doctor.doc.findings ?? []).filter(
          (f) => f.check === 'unreadable-file' && f.message.includes('cospec-apply-change'),
        )
        expect(named).toHaveLength(1)
      } finally {
        for (const undo of c.undo.toReversed()) undo()
      }
    }, 240_000)
  },
)

describe.skipIf(!CAN_LOCK)('a path is listed once however many reads and moves meet it', () => {
  test('an OpenSpec skill under two kimi roots that one unreadable file names twice', async () => {
    const unreadable = '.kimi-code/skills/openspec-explore/SKILL.md'
    const c = await build({
      id: 'R11 twice',
      harness: 'kimi',
      fail: (cc) => {
        write(cc.dir, '.kimi/skills/openspec-explore/SKILL.md', OPSX_SKILL)
        write(cc.dir, unreadable, OPSX_SKILL)
        lockFile(cc, unreadable)
      },
      cmds: ['U'],
      listed: [unreadable],
      code: 'EACCES',
    })
    try {
      const check = await runJson(c.p, ['update', '--check'])
      expect(check.doc.failed?.filter((f) => f.path === unreadable)).toHaveLength(1)
      const dry = await runJson(c.p, ['update', '--dry-run'])
      expect(dry.doc.failures?.filter((f) => f.path === unreadable)).toHaveLength(1)
      const human = await run(c.p, ['update', '--check'])
      expect(human.stdout.split('\n').filter((l) => l.startsWith(`  ${unreadable} `))).toHaveLength(
        1,
      )
      const real = await runJson(c.p, ['update'])
      expect(real.doc.failed?.filter((f) => f.path === unreadable)).toHaveLength(1)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)
})

describe.skipIf(!CAN_LOCK)('a plan never says a file it could not read is up to date', () => {
  test('--dry-run: no "up to date" above the Failures block', async () => {
    const c = await build({
      id: 'plan wording',
      harness: 'claude',
      fail: (cc) => lockFile(cc, SKILL),
      cmds: ['U'],
      listed: [SKILL],
      code: 'EACCES',
    })
    try {
      const plan = await run(c.p, ['update', '--dry-run'])
      expect(plan.exitCode).toBe(1)
      expect(plan.stdout).not.toContain('up to date')
      expect(plan.stdout).toContain('No changes planned beyond the failures below.')
      expect(plan.stdout).toContain(`Failures:\n  ${SKILL}`)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)
})

// --- design D13: what cospec could not measure changes nothing it can measure ---
//
// The D13 table as data (design.md, "The D13 table"): each cell is a consumer that derives
// installed, present or absent from the file system, one shape of unreadable, and one
// configuration. Every command of a cell runs on its own fresh project and is compared with what
// the floor, the tree this change started from (`HEAD` before it), did on the same project, as
// recorded once per platform in `unreadable-managed-files.floor.<platform>.json`. The floor reads a hidden path as absent
// (`existsSync`), so the comparison is the invariant itself: for everything the run can measure,
// the exit code, the failures, the tree and doctor's findings are the floor's; what this tree adds
// is the one `notMeasured` outcome, a directory doctor's walks list (design D8: macOS skipped it
// in silence where Linux ended the run), and, where the floor ended on a bare errno, a listed
// outcome with the same exit code. Re-record, against a `git archive` of the floor, on macOS
// (`…floor.darwin.json`) and on Linux as a user other than root (`…floor.linux.json`), with
//   COSPEC_FLOOR_ENTRY=<floor>/apps/cli/src/index.ts COSPEC_FIXTURE_WRITE=1 \
//     bun test test/integration/unreadable-managed-files.test.ts -t 'D13'

type GlobalDoc = {
  delivery?: 'skills' | 'commands' | 'both'
  profile?: string
  workflows?: string[]
}

const PROFILE: GlobalDoc = {
  profile: 'custom',
  workflows: ['propose', 'explore', 'apply', 'archive'],
}

interface D13Cell {
  /** Consumer, shape and configuration, as the design's D13 table names them. */
  id: string
  harness: string
  /** The machine-global config `init` runs under, and the one in force after it. */
  init?: GlobalDoc
  after?: GlobalDoc
  /** Extra `init` arguments for the project. */
  initArgs?: string[]
  fail: (c: Ctx) => void
  /** What this tree tells as not measured (`<home>` for the sandbox's home), at least. */
  notMeasured?: readonly string[]
  /**
   * The floor's doctor findings this tree does not make, and must not, as `check path` prefixes:
   * a guess about a file a hidden directory holds, or about one whose text depends on such a file.
   */
  dropped?: readonly string[]
  /** Directories `init`'s or `doctor`'s walk lists that the floor's walk skipped on macOS (D8). */
  walked?: readonly string[]
  /** Directories `doctor` tells as `unreadable-file` where the floor guessed about what they hold. */
  told?: readonly string[]
  /** The commands that read what `notMeasured` names (default: every one but `doctor`). */
  notMeasuredIn?: readonly D13Command[]
  /**
   * Files the floor removed that this tree keeps: a legacy copy whose replacement is held, so it is
   * not written, and the copy stays (design D13).
   */
  kept?: readonly string[]
  /**
   * What this tree must still report, because it is the floor's and does not depend on what could not
   * be measured: doctor findings (as `check message` prefixes) and a plan's changed paths.
   */
  reported?: { findings?: readonly string[]; changed?: readonly string[] }
  /** Also run each command without `--json`, and hold the human report to the same answer. */
  human?: boolean
  /**
   * Where the floor ended on a bare errno, the exit code this tree gives instead, by command, as the
   * design names it ("Reads before the leftover scan"). Only for a command whose floor run was bare.
   */
  fromBare?: Partial<Record<D13Command, number>>
  /**
   * Paths this tree never tells as not measured or as `unreadable-file`: OpenSpec leftover candidates,
   * which the leftover scan decides (edit-aware-leftover-cleanup design U).
   */
  quiet?: readonly string[]
}

const ONBOARD = '.claude/skills/cospec-onboard'
const LEGACY_EXPLORE = '.codex/skills/cospec-explore'
const SHARED_APPLY = '.agents/skills/cospec-apply-change'
const CLAUDE_APPLY = '.claude/skills/cospec-apply-change'
const KIMI_EXPLORE = '.kimi/skills/openspec-explore'
/** The skills whose text names `apply` but not by the hand edits a cell makes: held when apply is hidden. */
const HELD_BY_APPLY = [
  'cospec-explore',
  'cospec-continue-change',
  'cospec-ff-change',
  'cospec-update-change',
  'cospec-archive-change',
  'cospec-bulk-archive-change',
  'cospec-propose',
]
const HELD_COMMANDS_BY_APPLY = [
  'explore',
  'continue',
  'ff',
  'update',
  'archive',
  'bulk-archive',
  'propose',
]
/**
 * The floor's `drift … is out of date` findings for files whose text depends on a hidden workflow:
 * guesses, which this tree drops. A hand-edited or missing file is no guess, and is not listed.
 */
function heldGuesses(root: string, names: readonly string[], file = '/SKILL.md'): string[] {
  return names.map((name) => `drift ${root}/${name}${file} is out of date`)
}
const D13_CELLS: readonly D13Cell[] = [
  {
    // Confirmation blocker A: the skills root hides the seven workflows outside the profile.
    id: 'installed set / X shared skills root / profile, delivery both',
    harness: 'claude',
    init: PROFILE,
    after: PROFILE,
    fail: (c) => lockDir(c, '.claude/skills'),
    dropped: ['schema-missing managed file is missing: .claude/skills/'],
    walked: ['.claude/skills'],
  },
  {
    // Confirmation blocker B: the shared commands folder proves nothing in particular.
    id: 'installed set / P shared commands folder / profile, delivery both',
    harness: 'claude',
    init: PROFILE,
    after: PROFILE,
    fail: (c) => lockDir(c, '.claude/commands/cospec'),
    dropped: ['schema-missing managed file is missing: .claude/commands/cospec/'],
    walked: ['.claude/commands/cospec'],
  },
  {
    id: 'installed set / X commands root / profile narrowing the set',
    harness: 'claude',
    after: PROFILE,
    fail: (c) => lockDir(c, '.claude/commands'),
    dropped: ['schema-missing managed file is missing: .claude/commands/'],
    walked: ['.claude/commands'],
  },
  {
    // Second-round MAJOR: a skill's own folder, the workflow's one surface, no profile.
    id: 'installed set / P own skill folder / delivery skills',
    harness: 'claude',
    init: { delivery: 'skills' },
    after: { delivery: 'skills' },
    fail: (c) => lockDir(c, '.claude/skills/cospec-apply-change'),
    dropped: [
      'drift .claude/skills/',
      'installed-workflows ',
      'dangling-ref .claude/skills/',
      'schema-missing managed file is missing: .claude/skills/',
    ],
    walked: ['.claude/skills/cospec-apply-change'],
  },
  {
    id: 'installed set / P own skill folder outside the profile / delivery skills',
    harness: 'claude',
    init: { delivery: 'skills' },
    after: { ...PROFILE, delivery: 'skills' },
    fail: (c) => lockDir(c, ONBOARD),
    notMeasured: [ONBOARD],
    walked: [ONBOARD],
  },
  {
    // Rendered skills whose text names the hidden workflow (explore, propose and five more name
    // apply): the floor rewrote them as if apply were gone; they are held, never written, and
    // `--check` still fails where the floor's did.
    id: 'held / P own skill folder a rendered skill names / delivery skills, profile explore',
    harness: 'claude',
    init: { delivery: 'skills' },
    after: { profile: 'custom', workflows: ['explore'], delivery: 'skills' },
    fail: (c) => lockDir(c, '.claude/skills/cospec-apply-change'),
    notMeasured: ['.claude/skills/cospec-apply-change', '.claude/skills/cospec-explore/SKILL.md'],
    dropped: ['drift .claude/skills/', 'dangling-ref .claude/skills/'],
    walked: ['.claude/skills/cospec-apply-change'],
  },
  {
    // Confirmation finding 2: no profile, a project initialised under one.
    id: 'would-install INFO / P shared commands folder / no profile',
    harness: 'claude',
    initArgs: ['--profile', 'core'],
    fail: (c) => lockDir(c, '.claude/commands/cospec'),
    dropped: ['schema-missing managed file is missing: .claude/commands/cospec/'],
    walked: ['.claude/commands/cospec'],
  },
  {
    id: 'delivery prune / X tracked commands / delivery skills',
    harness: 'gemini',
    after: { delivery: 'skills' },
    fail: (c) => lockDir(c, '.gemini/commands'),
    notMeasured: ['.gemini/commands'],
    walked: ['.gemini/commands'],
  },
  {
    id: 'delivery prune / X orphan commands / delivery skills',
    harness: 'claude',
    after: { delivery: 'skills' },
    fail: (c) => lockDir(c, '.claude/commands'),
    notMeasured: ['.claude/commands'],
    walked: ['.claude/commands'],
  },
  {
    // R3a-X: the floor detected nothing and said nothing; the tracked commands are told.
    id: 'detection / X a scan root over tracked files / no profile',
    harness: 'gemini',
    fail: (c) => lockDir(c, '.gemini'),
    notMeasured: ['.gemini'],
    walked: ['.gemini'],
  },
  {
    // R5-X: a home row is detected from no hidden evidence either.
    id: 'detection / X the home skills root / no profile',
    harness: 'minimax-code',
    fail: (c) => lockHome(c, '.minimax/skills', true),
  },
  {
    id: 'installed set / P own home skill folder / delivery skills',
    harness: 'minimax-code',
    init: { delivery: 'skills' },
    after: { delivery: 'skills' },
    fail: (c) => lockHome(c, '.minimax/skills/cospec-apply-change', true),
    told: ['<home>/.minimax/skills/cospec-apply-change'],
    dropped: ['drift <home>/.minimax/skills/', 'installed-workflows '],
  },
  {
    id: 'installed set / X a commands root with files in it / profile, delivery both (cursor)',
    harness: 'cursor',
    init: PROFILE,
    after: PROFILE,
    fail: (c) => lockDir(c, '.cursor/commands'),
    dropped: ['schema-missing managed file is missing: .cursor/commands/'],
    walked: ['.cursor/commands'],
  },
  {
    id: 'installed set / X shared skills root / profile narrowing, two harnesses',
    harness: 'claude,gemini',
    after: PROFILE,
    fail: (c) => lockDir(c, '.claude/skills'),
    dropped: ['schema-missing managed file is missing: .claude/skills/'],
    walked: ['.claude/skills'],
  },
  {
    id: 'installed set / X the shared root of another writer / profile narrowing (codex)',
    harness: 'codex',
    after: PROFILE,
    fail: (c) => lockDir(c, '.agents/skills'),
    dropped: ['schema-missing managed file is missing: .agents/skills/'],
    walked: ['.agents/skills'],
  },
  {
    id: 'installed set / N a file where the skill folder belongs / profile narrowing',
    harness: 'claude',
    after: PROFILE,
    fail: (c) => {
      rmSync(join(c.dir, ONBOARD), { recursive: true })
      writeFileSync(join(c.dir, ONBOARD), 'a file\n')
    },
  },
  {
    id: 'installed set / L a link loop where the skill belongs / delivery skills, profile',
    harness: 'claude',
    init: { delivery: 'skills' },
    after: { ...PROFILE, delivery: 'skills' },
    fail: (c) => {
      rmSync(join(c.dir, ONBOARD, 'SKILL.md'))
      symlinkSync('SKILL.md', join(c.dir, ONBOARD, 'SKILL.md'))
    },
  },
  {
    // Where the floor ended on a bare errno: a listed outcome, the same exit code.
    id: 'installed set / D a directory where the skill belongs / delivery skills, profile',
    harness: 'claude',
    init: { delivery: 'skills' },
    after: { ...PROFILE, delivery: 'skills' },
    fail: (c) => dirInstead(c.dir, `${ONBOARD}/SKILL.md`),
  },
  {
    id: 'installed set / A the skill itself / delivery skills, profile',
    harness: 'claude',
    init: { delivery: 'skills' },
    after: { ...PROFILE, delivery: 'skills' },
    fail: (c) => lockFile(c, `${ONBOARD}/SKILL.md`),
  },
  // --- the legacy-root consumers (wave 2d blocker): a hidden copy is not measured ---
  ...[undefined, PROFILE].flatMap((after): D13Cell[] => {
    const config = after === undefined ? 'no profile' : 'profile narrowing'
    return [
      {
        // Confirmation blocker: an empty folder nothing may search, which cospec never wrote.
        id: `legacy migration / P an empty own folder in .codex/skills / ${config}`,
        harness: 'codex',
        ...(after === undefined ? {} : { after }),
        fail: (c) => {
          mkdirSync(join(c.dir, LEGACY_EXPLORE), { recursive: true })
          lockDir(c, LEGACY_EXPLORE)
        },
        notMeasured: [LEGACY_EXPLORE],
        walked: [LEGACY_EXPLORE],
        human: true,
      },
      {
        id: `legacy migration / P an own folder holding a copy / ${config}`,
        harness: 'codex',
        ...(after === undefined ? {} : { after }),
        fail: (c) => {
          mkdirSync(join(c.dir, LEGACY_EXPLORE), { recursive: true })
          cpSync(join(c.dir, SHARED_SKILL), join(c.dir, LEGACY_CODEX))
          lockDir(c, LEGACY_EXPLORE)
        },
        notMeasured: [LEGACY_EXPLORE],
        walked: [LEGACY_EXPLORE],
        human: true,
      },
    ]
  }),
  {
    // The previous round's open edge: a held replacement is never written, so its legacy copy stays.
    id: 'legacy migration / held replacement / profile explore (codex)',
    harness: 'codex',
    after: { profile: 'custom', workflows: ['explore'] },
    fail: (c) => {
      mkdirSync(join(c.dir, LEGACY_EXPLORE), { recursive: true })
      cpSync(join(c.dir, SHARED_SKILL), join(c.dir, LEGACY_CODEX))
      rmSync(join(c.dir, SHARED_SKILL))
      lockDir(c, SHARED_APPLY)
    },
    notMeasured: [SHARED_APPLY, SHARED_SKILL],
    walked: [SHARED_APPLY],
    kept: [LEGACY_CODEX],
    dropped: [
      ...heldGuesses('.agents/skills', HELD_BY_APPLY),
      'dangling-ref .agents/skills/',
      'dangling-ref .codex/skills/',
    ],
    reported: {
      findings: [`schema-missing managed file is missing: ${SHARED_SKILL}`],
      changed: [SHARED_SKILL],
    },
    human: true,
  },
  {
    id: 'legacy tool root / P a hidden source folder / no profile (kimi)',
    harness: 'kimi',
    fail: (c) => {
      write(c.dir, `${KIMI_EXPLORE}/SKILL.md`, OPSX_SKILL)
      lockDir(c, KIMI_EXPLORE)
    },
    notMeasured: [KIMI_EXPLORE],
    human: true,
  },
  {
    // A hidden OpenSpec skill folder in a home skills directory is a leftover candidate: the home
    // leftover scan keeps it as `unreadable` (edit-aware-leftover-cleanup design U), and nothing of
    // this change tells it as not measured. Every outcome is the floor's.
    id: 'home leftovers / P a hidden OpenSpec skill folder / no profile (minimax-code)',
    harness: 'minimax-code',
    fail: (c) => {
      write(c.home, '.minimax/skills/openspec-explore/SKILL.md', OPSX_SKILL)
      lockHome(c, '.minimax/skills/openspec-explore', true)
    },
    quiet: ['<home>/.minimax/skills/openspec-explore'],
    human: true,
  },
  {
    // Only a home skills directory's hidden OpenSpec skill folder (and the global prompts folder) is
    // left to the leftover scan. A hidden folder under a project's managed skills base could hold
    // anything, so whatever its name it is told under `Not measured`; exit codes and tree are the
    // floor's, and the walks list it as any folder they cannot list (D8).
    id: 'orphan sweep / P a hidden OpenSpec-named folder under a project skills base / no profile',
    harness: 'claude',
    fail: (c) => {
      write(c.dir, '.claude/skills/openspec-explore/SKILL.md', OPSX_SKILL)
      lockDir(c, '.claude/skills/openspec-explore')
    },
    notMeasured: ['.claude/skills/openspec-explore'],
    walked: ['.claude/skills/openspec-explore'],
    human: true,
  },
  {
    // Only `init` reads the global prompts (R20). A prompts folder it cannot search hides nothing
    // the scan before edit-aware cleanup ever listed (its design U): nothing is said, as by the floor.
    id: 'global prompts / X the prompts folder / no profile (codex)',
    harness: 'codex',
    fail: (c) => {
      write(c.home, '.codex/prompts/opsx-explore.md', OPSX_COMMAND)
      lockHome(c, '.codex/prompts', true)
    },
    quiet: ['<home>/.codex/prompts'],
    human: true,
  },
  // --- reads before the leftover scan: the floor ended each on a bare errno ---
  {
    // Harness detection reads OpenSpec's skills in a home skills folder while it looks for cospec's.
    // An OpenSpec skill it cannot read is no evidence of a cospec skill, so a run that does not
    // select the row says nothing of it; doctor's home leftover scan reads every home row and lists
    // it (design U), one ERROR.
    id: 'reads before the scan / A an OpenSpec-only home skill / claude project, minimax-code home',
    harness: 'claude',
    fail: (c) => {
      for (const name of ['openspec-apply-change', 'openspec-explore', 'openspec-propose']) {
        write(c.home, `.minimax/skills/${name}/SKILL.md`, OPSX_SKILL)
      }
      lockHome(c, '.minimax/skills/openspec-apply-change/SKILL.md')
    },
    fromBare: { check: 0, dryRun: 0, update: 0, doctor: 1, init: 0 },
    human: true,
  },
  {
    // A legacy-root move compares a legacy copy with the copy at its new path: one it cannot read
    // stays and is listed, blocking nothing (D9), the floor's exit code.
    id: 'reads before the scan / A a .kimi copy beside its .kimi-code replacement (kimi)',
    harness: 'kimi',
    fail: (c) => {
      write(c.dir, `${KIMI_EXPLORE}/SKILL.md`, OPSX_SKILL)
      write(c.dir, '.kimi-code/skills/openspec-explore/SKILL.md', OPSX_SKILL)
      lockFile(c, `${KIMI_EXPLORE}/SKILL.md`)
    },
    human: true,
  },
  {
    // doctor's harness-markdown walk lists each folder under the scan roots before the leftover
    // check: a folder of leftovers under `.claude` it cannot list, in a cursor project (D8).
    id: 'reads before the scan / P a folder of leftovers under a scan root (cursor)',
    harness: 'cursor',
    fail: (c) => {
      write(c.dir, '.claude/commands/opsx/apply.md', OPSX_COMMAND)
      lockDir(c, '.claude/commands/opsx')
    },
    walked: ['.claude/commands/opsx'],
    human: true,
  },
  // --- held files (wave 2d major): only the outcome that depends on the unknown workflow is held ---
  {
    id: 'held / a hand-edited sibling / delivery skills, profile explore',
    harness: 'claude',
    init: { delivery: 'skills' },
    after: { profile: 'custom', workflows: ['explore'], delivery: 'skills' },
    fail: (c) => {
      for (const skill of ['cospec-propose', 'cospec-onboard']) {
        const file = join(c.dir, `.claude/skills/${skill}/SKILL.md`)
        writeFileSync(file, `${readFileSync(file, 'utf8')}user edit\n`)
      }
      lockDir(c, CLAUDE_APPLY)
    },
    notMeasured: [CLAUDE_APPLY],
    walked: [CLAUDE_APPLY],
    dropped: [...heldGuesses('.claude/skills', HELD_BY_APPLY), 'dangling-ref .claude/skills/'],
    reported: {
      findings: [
        'drift .claude/skills/cospec-propose/SKILL.md has been hand-edited',
        'drift .claude/skills/cospec-onboard/SKILL.md has been hand-edited',
      ],
      changed: ['.claude/skills/cospec-propose/SKILL.md', '.claude/skills/cospec-onboard/SKILL.md'],
    },
    human: true,
  },
  {
    id: 'held / a missing sibling of an installed workflow / delivery both, profile explore',
    harness: 'claude',
    after: { profile: 'custom', workflows: ['explore'] },
    fail: (c) => {
      rmSync(join(c.dir, '.claude/commands/cospec/apply.md'))
      rmSync(join(c.dir, '.claude/skills/cospec-propose/SKILL.md'))
      lockDir(c, CLAUDE_APPLY)
    },
    notMeasured: [CLAUDE_APPLY],
    walked: [CLAUDE_APPLY],
    dropped: [
      ...heldGuesses('.claude/skills', HELD_BY_APPLY),
      ...heldGuesses('.claude/commands/cospec', HELD_COMMANDS_BY_APPLY, '.md'),
      'dangling-ref .claude/',
    ],
    reported: {
      findings: ['schema-missing managed file is missing: .claude/skills/cospec-propose/SKILL.md'],
      changed: ['.claude/skills/cospec-propose/SKILL.md'],
    },
    human: true,
  },
  // --- the installed set stops where the floor stopped (wave 2g major) ---
  // A workflow's surfaces are read in the floor's order (each skills base, then the command), up to
  // the first one read as cospec's. A surface the delivery no longer renders, unreadable (A) or a
  // directory (D), behind a readable one is never read: every outcome is the floor's, the delivery
  // prune included. Where it comes first (the skill, under delivery commands) the floor read it.
  ...(['claude', 'opencode'] as const).flatMap((harness) =>
    (['skills', 'commands'] as const).flatMap((delivery) =>
      [undefined, PROFILE].flatMap((profile) =>
        (['A', 'D'] as const).map((shape): D13Cell => {
          const surface = delivery === 'skills' ? 'command' : 'skill'
          const target =
            surface === 'skill'
              ? `.${harness}/skills/cospec-onboard/SKILL.md`
              : harness === 'claude'
                ? '.claude/commands/cospec/onboard.md'
                : '.opencode/commands/cospec-onboard.md'
          return {
            id: `installed set / ${shape} a ${surface} the delivery no longer renders / delivery ${delivery}${profile === undefined ? '' : ', profile'} (${harness})`,
            harness,
            after: { ...profile, delivery },
            fail: (c) => {
              if (shape === 'A') return lockFile(c, target)
              dirInstead(c.dir, target)
              write(c.dir, `${target}/x`, 'x\n')
            },
            human: true,
          }
        }),
      ),
    ),
  ),
]

/** The commands each cell walks: what reads the file system's answer. */
const D13_COMMANDS = {
  check: ['update', '--check'],
  dryRun: ['update', '--dry-run'],
  update: ['update'],
  doctor: ['doctor'],
  init: ['init', '--yes', '--no-gate'],
} as const
type D13Command = keyof typeof D13_COMMANDS

/** What one command did, in a form that names no temp directory. */
interface Observed {
  exit: number
  /** The run ended on a bare `cospec: E…` line. */
  bare: boolean
  /** Every path the run created (`+`), changed (`~`) or deleted (`-`), project and home. */
  delta: Record<string, '+' | '~' | '-'>
  /** The paths `failed` (`failures` for the plan) lists. */
  failed: string[]
  /** `files` outcomes other than `unchanged` (the plan's `changes`). */
  changed: string[]
  /** doctor: `check message`, with the temp directories and errnos normalised. */
  findings: string[]
  notMeasured: string[]
  /** The same command without `--json`, on its own fresh project (cells with `human`). */
  human?: HumanObserved
}

/** What one command's human report said: its exit code and the paths and findings it listed. */
interface HumanObserved {
  exit: number
  bare: boolean
  /** The paths under `Failed:` (`Failures:` for the plan). */
  failed: string[]
  /** The paths under `Not measured (left as they are):`. */
  notMeasured: string[]
  /** doctor: `check message`, as in `findings`. */
  findings: string[]
}

const FLOOR_ENTRY = process.env.COSPEC_FLOOR_ENTRY
const RECORD = process.env.COSPEC_FIXTURE_WRITE === '1' && FLOOR_ENTRY !== undefined
const recorded: Record<string, Partial<Record<D13Command, Observed>>> = {}

function setGlobalDoc(c: Ctx, doc: GlobalDoc): void {
  const dir = join(c.p.env.XDG_CONFIG_HOME!, 'openspec')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'config.json'), `${JSON.stringify(doc)}\n`)
}

async function runEntry(p: Project, args: string[]): Promise<Awaited<ReturnType<typeof run>>> {
  if (!RECORD) return run(p, args)
  // The floor's entry runs from source like this tree's: the project configures no Bun it runs on.
  const proc = Bun.spawn(['bun', ...SOURCE_RUN_FLAGS, FLOOR_ENTRY!, ...args], {
    cwd: p.dir,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, NO_COLOR: '1', ...p.env },
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { stdout, stderr, exitCode }
}

async function observe(cell: D13Cell, command: D13Command): Promise<Observed> {
  const observed = await observeOnce(cell, command, true)
  if (cell.human !== true) return observed
  const human = await observeOnce(cell, command, false)
  return { ...observed, human: humanOf(human) }
}

/** The human report's lines, read back into what `--json` says of the same run. */
function humanOf(o: Observed & { stdout?: string }): HumanObserved {
  const lines = (o.stdout ?? '').split('\n')
  const block = (heading: string): string[] => {
    const at = lines.indexOf(heading)
    if (at === -1) return []
    const out: string[] = []
    for (const line of lines.slice(at + 1)) {
      if (!line.startsWith('  ')) break
      out.push(line.trim().split('  ')[0]!)
    }
    return out.toSorted()
  }
  const findings: string[] = []
  for (const line of lines) {
    const match = /^\s+(?:ERROR|WARNING|INFO)\s+([a-z-]+): (.*)$/.exec(line)
    if (match !== null) findings.push(`${match[1]} ${match[2]}`)
  }
  return {
    exit: o.exit,
    bare: o.bare,
    failed: [...block('Failed:'), ...block('Failures:')].toSorted(),
    notMeasured: block('Not measured (left as they are):'),
    findings: findings.toSorted(),
  }
}

async function observeOnce(
  cell: D13Cell,
  command: D13Command,
  json: boolean,
): Promise<Observed & { stdout?: string }> {
  const p = project()
  const c: Ctx = { p, dir: p.dir, home: p.env.HOME!, undo: [] }
  if (cell.init !== undefined) setGlobalDoc(c, cell.init)
  const made = await runEntry(p, [
    'init',
    '--harness',
    cell.harness,
    '--yes',
    '--no-gate',
    ...(cell.initArgs ?? []),
  ])
  expect(made.exitCode).toBe(0)
  if (cell.after !== undefined) setGlobalDoc(c, cell.after)
  cell.fail(c)
  // Taken while the failure is in place, both times, so what is hidden stays out of both.
  const before = { ...hashes(c.dir), ...prefixed(hashes(c.home), '<home>/') }
  const args = [
    ...D13_COMMANDS[command],
    ...(command === 'init' ? ['--harness', cell.harness] : []),
    ...(json ? ['--json'] : []),
  ]
  let result: Awaited<ReturnType<typeof run>>
  let after: Record<string, string>
  try {
    result = await runEntry(p, args)
    after = { ...hashes(c.dir), ...prefixed(hashes(c.home), '<home>/') }
  } finally {
    for (const undo of c.undo.toReversed()) undo()
    // Ninety projects: each goes as soon as it is observed, so the file's last cleanup stays short.
    rmSync(c.dir, { recursive: true, force: true })
    rmSync(dirname(c.home), { recursive: true, force: true })
  }
  const delta: Observed['delta'] = {}
  for (const [path, hash] of Object.entries(after)) {
    if (before[path] === undefined) delta[path] = '+'
    else if (before[path] !== hash) delta[path] = '~'
  }
  for (const path of Object.keys(before)) if (after[path] === undefined) delta[path] = '-'
  const shown = (text: string): string =>
    text
      .replaceAll(c.home, '<home>')
      .replaceAll(c.dir, '<p>')
      .replace(/\((?:EACCES|EPERM|EISDIR|ENOTDIR|ELOOP)[^)]*\)/g, '(…)')
  const bare = BARE.test(result.stderr)
  if (!json) {
    return {
      exit: result.exitCode,
      bare,
      delta,
      failed: [],
      changed: [],
      findings: [],
      notMeasured: [],
      stdout: shown(result.stdout),
    }
  }
  let doc: {
    failed?: { path: string }[]
    failures?: { path: string }[]
    files?: { path: string; outcome: string }[]
    changes?: { path: string }[]
    findings?: { check: string; message: string }[]
    notMeasured?: { path: string }[]
  } = {}
  if (!bare) doc = JSON.parse(result.stdout) as typeof doc
  return {
    exit: result.exitCode,
    bare,
    delta,
    failed: (doc.failed ?? doc.failures ?? []).map((f) => shown(f.path)).toSorted(),
    changed: [
      ...(doc.files ?? []).filter((f) => f.outcome !== 'unchanged').map((f) => f.path),
      ...(doc.changes ?? []).map((ch) => ch.path),
    ]
      .map(shown)
      .toSorted(),
    findings: (doc.findings ?? []).map((f) => `${f.check} ${shown(f.message)}`).toSorted(),
    notMeasured: (doc.notMeasured ?? []).map((u) => shown(u.path)).toSorted(),
  }
}

/**
 * Every file under `dir` mapped to a hash of its bytes (`unreadable` for one that cannot be read),
 * skipping `.git`, Bun's transpiler cache and a directory that cannot be listed.
 */
function hashes(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (rel: string): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(join(dir, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (child === '.git' || child === '.cache') continue
      if (entry.isDirectory()) walk(child)
      else {
        try {
          out[child] = Bun.hash(readFileSync(join(dir, child))).toString(16)
        } catch {
          out[child] = 'unreadable'
        }
      }
    }
  }
  walk('')
  return out
}

const prefixed = (files: Record<string, string>, prefix: string): Record<string, string> =>
  Object.fromEntries(Object.entries(files).map(([path, hash]) => [`${prefix}${path}`, hash]))

// The floor answers differently by platform where its walk meets a directory nothing may list
// (design D8): on macOS its `doctor` skipped the directory in silence and its `init` exited 0; on
// Linux its `doctor` ended on a bare EACCES and its `init` listed the directory and exited 1. So
// each platform's cells compare with that platform's floor run, recorded on that platform.
const FLOOR_FILE = `unreadable-managed-files.floor.${process.platform === 'linux' ? 'linux' : 'darwin'}.json`
const FLOOR = (process.platform === 'linux'
  ? linuxFloorRows
  : darwinFloorRows) as unknown as Record<string, Partial<Record<D13Command, Observed>>>

/** Whether `path` is `dir` or below it. */
const within = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir}/`)

describe.skipIf(!CAN_LOCK)(
  'D13: what cospec could not measure changes nothing it can measure',
  () => {
    if (RECORD) {
      afterAll(() => {
        // Merged into the rows already recorded, so a filtered run re-records only its own cells.
        // In the cells' and commands' own order, so a re-recording of the same floor is byte-identical.
        const merged = { ...FLOOR, ...recorded }
        const ordered = Object.fromEntries(
          [...D13_CELLS.map((cell) => cell.id), ...Object.keys(merged)]
            .filter((id, i, all) => merged[id] !== undefined && all.indexOf(id) === i)
            .map((id) => [
              id,
              Object.fromEntries(
                (Object.keys(D13_COMMANDS) as D13Command[])
                  .filter((command) => merged[id]![command] !== undefined)
                  .map((command) => [command, merged[id]![command]]),
              ),
            ]),
        )
        writeFileSync(join(import.meta.dir, FLOOR_FILE), `${JSON.stringify(ordered, null, 2)}\n`)
      })
    }
    for (const cell of D13_CELLS) {
      for (const command of Object.keys(D13_COMMANDS) as D13Command[]) {
        test.concurrent(`${cell.id}: ${command}`, async () => {
          const now = await observe(cell, command)
          if (RECORD) {
            recorded[cell.id] = { ...recorded[cell.id], [command]: now }
            return
          }
          const floor = FLOOR[cell.id]?.[command]
          expect(floor, 'a floor row is recorded for this cell').toBeDefined()
          if (floor === undefined) return
          const walked = cell.walked ?? []
          const hidden = [...(cell.notMeasured ?? []), ...walked, ...(cell.told ?? [])]
          // Never a bare errno: where the floor ended on one, a listed outcome, the same exit code.
          expect(now.bare).toBe(false)
          // A path is listed once, however many reads met it (design D3), the floor's bare cells too.
          expect(now.failed.length, 'a failed path listed twice').toBe(new Set(now.failed).size)
          // The exit code is the floor's; only a walk that lists a directory the floor's skipped
          // (D8) turns doctor's or init's 0 into a 1.
          const named = cell.fromBare?.[command]
          if (named !== undefined) {
            // A named exit code applies only where the floor ended on a bare errno.
            expect(floor.bare, 'the floor ended on a bare errno').toBe(true)
            expect(now.exit).toBe(named)
          } else if (now.exit !== floor.exit) {
            expect(['doctor', 'init']).toContain(command)
            expect([floor.exit, now.exit]).toEqual([0, 1])
          }
          // A leftover candidate is the leftover scan's to tell, never this change's.
          for (const path of cell.quiet ?? []) {
            expect(now.notMeasured.filter((u) => within(u, path))).toEqual([])
            expect(now.failed.filter((f) => within(f, path))).toEqual([])
            expect(now.findings.filter((f) => f.startsWith(`unreadable-file ${path}`))).toEqual([])
            if (now.human !== undefined) {
              expect(now.human.notMeasured.filter((u) => within(u, path))).toEqual([])
            }
          }
          // The failures are the floor's, but for the walk's directories and, where the floor ended on
          // a bare errno, what it never reached.
          if (!floor.bare) {
            expect(now.failed.filter((f) => !walked.includes(f))).toEqual(
              floor.failed.filter((f) => !walked.includes(f)),
            )
          }
          // Nothing is written, created, rewritten or deleted that the floor did not touch the same
          // way; what the floor touched and this tree did not is a file it holds (told as not
          // measured). Where the floor ended on a bare errno it touched nothing, and so may this.
          for (const [path, kind] of Object.entries(now.delta)) {
            if (floor.bare) continue
            expect({ path, kind: floor.delta[path] }).toEqual({ path, kind })
          }
          for (const path of Object.keys(floor.delta)) {
            if (now.delta[path] !== undefined || path === MANIFEST) continue
            // A legacy copy whose replacement is held stays where the floor removed it.
            if (cell.kept?.includes(path)) continue
            // A held file's sidecar is as much a guess as the file: it is not written either.
            const sidecarOf = path.endsWith('.cospec-new')
              ? path.slice(0, -'.cospec-new'.length)
              : ''
            if (now.notMeasured.includes(sidecarOf)) continue
            expect(now.notMeasured).toContain(path)
          }
          for (const path of cell.kept ?? []) {
            if (command === 'update' || command === 'init') expect(floor.delta[path]).toBe('-')
            expect(now.delta[path]).toBeUndefined()
          }
          // A plan's outcome for a file the floor planned and this tree does not is a file it could
          // not measure: listed as failed, or not measured.
          if (!floor.bare) {
            for (const path of floor.changed.filter((p) => !now.changed.includes(p))) {
              if (cell.kept?.includes(path)) continue
              const told = [...now.failed, ...now.notMeasured]
              expect(told.some((t) => within(path, t))).toBe(true)
            }
            for (const path of now.changed) expect(floor.changed).toContain(path)
          }
          // A file a directory nothing may search hides is never planned or reported as changed. (A
          // held file is told by its own path, and may be planned with the floor's label: only what
          // lies below a told path is hidden.)
          for (const path of now.changed) {
            expect(
              hidden.some((d) => path.startsWith(`${d}/`)),
              `${path} is hidden`,
            ).toBe(false)
          }
          // What could not be measured is told as such; `init`'s own leftover walk lists a directory
          // it cannot list as a failure (D8), which then names it.
          for (const path of cell.notMeasured ?? []) {
            if (!(cell.notMeasuredIn ?? ['check', 'dryRun', 'update', 'init']).includes(command)) {
              continue
            }
            if (command !== 'init') {
              expect(now.notMeasured).toContain(path)
              continue
            }
            // `init` selects its harness itself, so its writes below the directory fail per file.
            const told = [...now.notMeasured, ...now.failed]
            expect(
              told.some((t) => within(t, path)),
              `${path} is told`,
            ).toBe(true)
          }
          if (command === 'doctor' && !floor.bare) {
            // The floor's findings, less its guesses about what a hidden directory holds; what this
            // tree adds is only the directory it could not measure.
            for (const finding of floor.findings.filter((f) => !now.findings.includes(f))) {
              expect(
                (cell.dropped ?? []).some((d) => finding.startsWith(d)),
                `dropped: ${finding}`,
              ).toBe(true)
            }
            // ... and every such guess is gone.
            for (const finding of floor.findings) {
              if ((cell.dropped ?? []).some((d) => finding.startsWith(d))) {
                expect(now.findings).not.toContain(finding)
              }
            }
            for (const finding of now.findings.filter((f) => !floor.findings.includes(f))) {
              expect(finding.startsWith('unreadable-file '), `added: ${finding}`).toBe(true)
              expect(hidden.some((d) => finding.startsWith(`unreadable-file ${d} `))).toBe(true)
            }
            // What does not depend on the hidden workflow is still the floor's finding.
            for (const prefix of cell.reported?.findings ?? []) {
              expect(
                floor.findings.some((f) => f.startsWith(prefix)),
                `the floor reports ${prefix}`,
              ).toBe(true)
              expect(
                now.findings.some((f) => f.startsWith(prefix)),
                `still reported: ${prefix}`,
              ).toBe(true)
            }
          }
          if ((command === 'check' || command === 'dryRun') && !floor.bare) {
            // By prefix: a plan lists a kept edited file by its sidecar.
            for (const path of cell.reported?.changed ?? []) {
              expect(
                floor.changed.some((p) => p.startsWith(path)),
                `the floor plans ${path}`,
              ).toBe(true)
              expect(
                now.changed.some((p) => p.startsWith(path)),
                `still planned: ${path}`,
              ).toBe(true)
            }
          }
          // The human report tells what `--json` tells, and exits as the floor's human run did.
          if (cell.human === true) {
            const human = now.human!
            const floorHuman = floor.human
            expect(floorHuman, 'a floor human row is recorded for this cell').toBeDefined()
            expect(human.bare).toBe(false)
            expect(human.exit).toBe(now.exit)
            if (named !== undefined) {
              expect(floorHuman?.bare).toBe(true)
            } else if (floorHuman !== undefined && human.exit !== floorHuman.exit) {
              expect(['doctor', 'init']).toContain(command)
              expect([floorHuman.exit, human.exit]).toEqual([0, 1])
            }
            expect(human.failed).toEqual(now.failed)
            expect(human.notMeasured).toEqual(now.notMeasured)
            if (command === 'doctor') expect(human.findings).toEqual(now.findings)
          }
        }, 240_000)
      }
    }
  },
)

// --- design D4: a read no tool owns holds every legacy move, the ones before generation too ---

const LEGACY_KIMI = '.kimi/skills/openspec-explore/SKILL.md'
const MOVED_KIMI = '.kimi-code/skills/openspec-explore/SKILL.md'

describe.skipIf(!CAN_LOCK)('a read that decides what is written holds every legacy move', () => {
  const kimiWithLegacy = (lockWhat: (c: Ctx) => void, harness = 'kimi'): Promise<Ctx> =>
    build({
      id: 'D4 legacy',
      harness,
      fail: (c) => {
        write(c.dir, LEGACY_KIMI, OPSX_SKILL)
        lockWhat(c)
      },
      cmds: [],
      listed: [],
      code: 'EACCES',
    })

  test('update with the manifest unreadable moves nothing and says so once', async () => {
    const c = await kimiWithLegacy((cc) => lockFile(cc, MANIFEST))
    try {
      const check = await runJson(c.p, ['update', '--check'])
      expect(check.result.exitCode).toBe(1)
      expect(check.doc.failed?.map((f) => f.path)).toEqual([MANIFEST])
      expect((check.doc as { migration?: unknown[] }).migration).toEqual([])
      const plan = await runJson(c.p, ['update', '--dry-run'])
      expect(
        (plan.doc as { changes?: { reason: string }[] }).changes?.filter(
          (ch) => ch.reason === 'legacy-layout',
        ),
      ).toEqual([])
      const real = await run(c.p, ['update'])
      expect(real.stderr).not.toMatch(BARE)
      expect(real.exitCode).toBe(1)
      // The receipt does not tell of a move and of a skipped cleanup at once.
      expect(real.stdout).not.toContain('Migrated')
      expect(real.stdout).toContain('Cleanup skipped')
      expect(existsSync(join(c.dir, LEGACY_KIMI))).toBe(true)
      expect(existsSync(join(c.dir, MOVED_KIMI))).toBe(false)
      // With the permission back, the next run moves it.
      chmodSync(join(c.dir, MANIFEST), 0o644)
      const next = await run(c.p, ['update'])
      expect(next.exitCode).toBe(0)
      expect(next.stdout).toContain('Migrated')
      expect(existsSync(join(c.dir, LEGACY_KIMI))).toBe(false)
      expect(existsSync(join(c.dir, MOVED_KIMI))).toBe(true)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)

  test('init with the manifest unreadable moves nothing, and its receipt agrees', async () => {
    const c = await kimiWithLegacy((cc) => lockFile(cc, MANIFEST))
    try {
      const human = await run(c.p, ['init', '--harness', 'kimi', '--yes', '--no-gate'])
      expect(human.stderr).not.toMatch(BARE)
      expect(human.exitCode).toBe(1)
      expect(human.stdout).not.toContain('Migrated')
      expect(human.stdout).toContain('Cleanup skipped')
      expect(existsSync(join(c.dir, LEGACY_KIMI))).toBe(true)
      expect(existsSync(join(c.dir, MOVED_KIMI))).toBe(false)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)

  test('init under a profile with a skill it cannot read holds the moves of the other tool', async () => {
    const c = await build({
      id: 'D4 legacy profile',
      harness: 'kimi,claude',
      global: { profile: 'core' },
      fail: (cc) => {
        write(cc.dir, LEGACY_KIMI, OPSX_SKILL)
        lockFile(cc, SKILL)
      },
      cmds: [],
      listed: [],
      code: 'EACCES',
    })
    try {
      const human = await run(c.p, ['init', '--harness', 'kimi,claude', '--yes', '--no-gate'])
      expect(human.stderr).not.toMatch(BARE)
      expect(human.exitCode).toBe(1)
      expect(human.stdout).not.toContain('Migrated')
      expect(human.stdout).toContain('Cleanup skipped')
      expect(existsSync(join(c.dir, LEGACY_KIMI))).toBe(true)
      expect(existsSync(join(c.dir, MOVED_KIMI))).toBe(false)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)

  // `.windsurf` is the consent-gated root: init moves it only for a selected devin. Held, init
  // plans the roots it would have moved and no other, and tells each path once.
  const WINDSURF_EXPLORE = '.windsurf/skills/openspec-explore/SKILL.md'
  const WINDSURF_APPLY = '.windsurf/skills/openspec-apply-change/SKILL.md'
  const DEVIN_EXPLORE = '.devin/skills/openspec-explore/SKILL.md'
  const heldRows: {
    label: string
    harness: string
    fail: (c: Ctx) => void
    failed: string[]
    cleanupSkipped: boolean
  }[] = [
    {
      label: 'a selected consent-gated root with a copy it cannot read',
      harness: 'devin',
      fail: (c) => {
        write(c.dir, WINDSURF_EXPLORE, OPSX_SKILL)
        write(c.dir, WINDSURF_APPLY, OPSX_SKILL)
        // A destination that differs, so the move reads the copy to compare.
        write(c.dir, '.devin/skills/openspec-apply-change/SKILL.md', 'different\n')
        lockFile(c, WINDSURF_APPLY)
      },
      failed: [WINDSURF_APPLY, MANIFEST].toSorted(),
      cleanupSkipped: true,
    },
    {
      // Not selected, the root is neither moved nor read, held or not.
      label: 'a consent-gated root of a tool it did not select',
      harness: 'claude',
      fail: (c) => {
        write(c.dir, WINDSURF_EXPLORE, OPSX_SKILL)
        write(c.dir, WINDSURF_APPLY, OPSX_SKILL)
        write(c.dir, '.devin/skills/openspec-apply-change/SKILL.md', 'different\n')
        lockFile(c, WINDSURF_APPLY)
      },
      failed: [MANIFEST],
      cleanupSkipped: true,
    },
    {
      label: 'a selected consent-gated root whose skills folder nothing may search',
      harness: 'devin',
      fail: (c) => {
        write(c.dir, WINDSURF_EXPLORE, OPSX_SKILL)
        lockDir(c, '.windsurf/skills')
      },
      // The leftover scan lists the folder (D8); not measured as well, it is told once.
      failed: ['.windsurf/skills', MANIFEST].toSorted(),
      cleanupSkipped: false,
    },
  ]
  for (const row of heldRows) {
    test(`init holding its moves, ${row.label}: each path once`, async () => {
      for (const json of [false, true]) {
        const c = await build({
          id: `D4 held ${row.label}`,
          harness: 'claude',
          fail: (cc) => {
            row.fail(cc)
            lockFile(cc, MANIFEST)
          },
          cmds: [],
          listed: [],
          code: 'EACCES',
        })
        try {
          const args = ['init', '--harness', row.harness, '--yes', '--no-gate']
          const result = await run(c.p, [...args, ...(json ? ['--json'] : [])])
          expect(result.stderr).not.toMatch(BARE)
          expect(result.exitCode).toBe(1)
          if (json) {
            const doc = JSON.parse(result.stdout) as Json & {
              migration?: unknown[]
              notMeasured?: { path: string }[]
            }
            expect(doc.failed?.map((f) => f.path).toSorted()).toEqual(row.failed)
            expect(doc.migration).toEqual([])
            expect((doc.notMeasured ?? []).map((n) => n.path)).toEqual([])
          } else {
            const lines = result.stdout.split('\n')
            const block = (heading: string): string[] => {
              const at = lines.indexOf(heading)
              if (at === -1) return []
              const out: string[] = []
              for (const line of lines.slice(at + 1)) {
                if (!line.startsWith('  ')) break
                out.push(line.trim().split('  ')[0]!)
              }
              return out.toSorted()
            }
            expect(block('Failed:')).toEqual(row.failed)
            expect(block('Not measured (left as they are):')).toEqual([])
            expect(result.stdout).not.toContain('Migrated')
            expect(result.stdout.split('Cleanup skipped').length - 1).toBe(
              row.cleanupSkipped ? 1 : 0,
            )
          }
          for (const undo of c.undo.toReversed()) undo()
          c.undo.length = 0
          expect(existsSync(join(c.dir, WINDSURF_EXPLORE))).toBe(true)
          expect(existsSync(join(c.dir, DEVIN_EXPLORE))).toBe(false)
        } finally {
          for (const undo of c.undo.toReversed()) undo()
        }
      }
    }, 240_000)
  }

  test('a read that only decides one removal (an unreadable legacy file) holds nothing else', async () => {
    const c = await kimiWithLegacy((cc) => lockFile(cc, LEGACY_KIMI))
    try {
      // The unreadable file itself stays and is listed; the move of the others is not held.
      write(c.dir, '.kimi/skills/openspec-new-change/SKILL.md', OPSX_SKILL)
      const real = await runJson(c.p, ['update'])
      expect(real.result.exitCode).toBe(1)
      // Named by its own path or its destination's, whichever failed (R11), and by nothing else.
      expect(real.doc.failed).toHaveLength(1)
      expect([LEGACY_KIMI, MOVED_KIMI]).toContain(real.doc.failed![0]!.path)
      expect(existsSync(join(c.dir, '.kimi-code/skills/openspec-new-change/SKILL.md'))).toBe(true)
      expect(existsSync(join(c.dir, '.kimi/skills/openspec-new-change/SKILL.md'))).toBe(false)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)
})

// --- design R6: which cloud files an unreadable one keeps ---

describe.skipIf(!CAN_LOCK)('an opted-out run removes only the cloud files it can justify', () => {
  const optedOut = (lockWhat: (c: Ctx) => void): Promise<Ctx> =>
    build({
      id: 'R6 which',
      harness: 'github-copilot',
      initArgs: ['--copilot-cloud'],
      fail: (c) => {
        optOutOfCloud(c)
        lockWhat(c)
      },
      cmds: [],
      listed: [],
      code: 'EACCES',
    })

  test('the setup file itself unreadable (A): it stays, the agent file is removed on its own proof', async () => {
    const c = await optedOut((cc) => lockFile(cc, CLOUD_SETUP))
    try {
      const real = await run(c.p, ['update'])
      expect(real.exitCode).toBe(0)
      expect(real.stderr).toContain('Warning: failed to sync Copilot cloud agent files')
      expect(existsSync(join(c.dir, CLOUD_SETUP))).toBe(true)
      expect(existsSync(join(c.dir, CLOUD_AGENT))).toBe(false)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)

  test('the workflows directory unsearchable (P): nothing is removed, as no file can be looked at', async () => {
    const c = await optedOut((cc) => lockDir(cc, '.github/workflows'))
    try {
      const check = await run(c.p, ['update', '--check'])
      expect(check.exitCode).toBe(1)
      expect(check.stdout).not.toContain(CLOUD_AGENT)
      const real = await run(c.p, ['update'])
      expect(real.exitCode).toBe(0)
      expect(real.stderr).toContain('Warning: failed to sync Copilot cloud agent files')
      expect(existsSync(join(c.dir, CLOUD_AGENT))).toBe(true)
      expect(read(c.dir, MANIFEST)).toContain(CLOUD_SETUP)
    } finally {
      for (const undo of c.undo.toReversed()) undo()
    }
  }, 240_000)
})

function read(dir: string, rel: string): string {
  return readFileSync(join(dir, rel), 'utf8')
}

// --- the receipt line for a kept `.codex/skills` copy says what it was kept beside -------------
// A copy kept beside a current copy in `.agents/skills` that differs keeps its line byte for byte.
// A copy kept because this run left no current copy there (its workflow is not rendered, or its
// replacement is held, design D13) has nothing to differ from: its own line says so, and its
// `--json` `migration` entry carries `noReplacement: true` (additive; the outcome stays
// `preserved-modified`).
const DIFFERS_LINE =
  'Left 1 file(s) in .codex/skills that differ from the copy in .agents/skills — nothing was overwritten. Compare them and delete the .codex/ copy once you have kept anything you customised (or re-run with --force).'
const UNREPLACED_LINE =
  'Left 1 file(s) in .codex/skills that have no current copy in .agents/skills this run — nothing was removed. Each stays until a run writes its copy there; delete it by hand if you no longer use that skill.'
const LEGACY_RETIRED = '.codex/skills/cospec-retired-workflow/SKILL.md'

describe.skipIf(!CAN_LOCK)('a kept .codex/skills copy is told by what it was kept beside', () => {
  const rows: {
    label: string
    copy: string
    after?: GlobalDoc
    fail: (c: Ctx) => void
    line: string
    noReplacement: boolean
  }[] = [
    {
      label: 'a copy that differs from its current replacement',
      copy: LEGACY_CODEX,
      fail: (c) => {
        legacyCodexCopy(c)
        writeFileSync(join(c.dir, LEGACY_CODEX), `${read(c.dir, LEGACY_CODEX)}my edit\n`)
      },
      line: DIFFERS_LINE,
      noReplacement: false,
    },
    {
      // A workflow an earlier cospec had and this one does not: no copy of it is ever rendered.
      label: 'a copy whose workflow this run does not render',
      copy: LEGACY_RETIRED,
      fail: (c) => {
        mkdirSync(join(c.dir, dirname(LEGACY_RETIRED)), { recursive: true })
        cpSync(join(c.dir, SHARED_SKILL), join(c.dir, LEGACY_RETIRED))
      },
      line: UNREPLACED_LINE,
      noReplacement: true,
    },
    {
      label: 'a copy whose replacement is held (design D13)',
      copy: LEGACY_CODEX,
      after: { profile: 'custom', workflows: ['explore'] },
      fail: (c) => {
        legacyCodexCopy(c)
        rmSync(join(c.dir, SHARED_SKILL))
        lockDir(c, SHARED_APPLY)
      },
      line: UNREPLACED_LINE,
      noReplacement: true,
    },
  ]
  for (const row of rows) {
    test(
      row.label,
      async () => {
        for (const json of [false, true]) {
          const c = await build({
            id: row.label,
            harness: 'codex',
            fail: (cc) => {
              if (row.after !== undefined) setGlobalDoc(cc, row.after)
              row.fail(cc)
            },
            cmds: [],
            listed: [],
            code: 'EACCES',
          })
          try {
            const result = await run(c.p, ['update', ...(json ? ['--json'] : [])])
            expect(result.stderr).not.toMatch(BARE)
            expect(existsSync(join(c.dir, row.copy))).toBe(true)
            if (json) {
              const doc = JSON.parse(result.stdout) as {
                migration: { path: string; outcome: string; noReplacement?: boolean }[]
              }
              expect(doc.migration.filter((m) => m.path === row.copy)).toEqual([
                {
                  path: row.copy,
                  outcome: 'preserved-modified',
                  ...(row.noReplacement ? { noReplacement: true } : {}),
                },
              ])
            } else {
              const lines = result.stdout.split('\n')
              const at = lines.indexOf(row.line)
              expect(at, result.stdout).toBeGreaterThan(-1)
              expect(lines[at + 1]).toBe(`  ${row.copy}`)
              const other = row.noReplacement ? DIFFERS_LINE : UNREPLACED_LINE
              expect(result.stdout).not.toContain(other.slice(0, 40))
            }
          } finally {
            for (const undo of c.undo.toReversed()) undo()
          }
        }
      },
      240_000,
    )
  }
})
