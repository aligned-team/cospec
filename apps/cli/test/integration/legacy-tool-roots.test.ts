// The pinned binary's `LEGACY_TOOL_ROOTS` moves (design decision 9), driven through the CLI.
// What sits under each legacy root is the pinned binary's own `init --tools <id>` output,
// run under Node in a private sandbox and copied in with its root renamed, so every file
// the move sees is one OpenSpec really wrote.

import { afterAll, describe, expect, test } from 'bun:test'
import {
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import { ptyRun, terminalText } from '../contract/support/pty.ts'
import {
  assertNoAncestorOpenspec,
  CAPTURE_GLOBAL_CONFIG,
} from '../contract/support/upstream-init-capture.ts'
import { oracleSpawn } from '../contract/support/upstream-oracle.ts'
import { corpusFile, releasedCodexPrompt, releasedOpsx } from '../fixtures/released-leftovers.ts'
import {
  cleanupAll,
  cospec,
  entryArgv,
  mkTempRepo,
  openspec,
  oracleEnv,
} from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

interface MoveEntry {
  path: string
  outcome: string
  to?: string
}

interface InitDoc {
  harnesses: string[]
  opsx: { found: unknown[]; removed: boolean }
  migration: MoveEntry[]
}

interface Repo {
  dir: string
  env: Record<string, string>
}

/** A fresh git repo plus the sandbox env every cospec call in it runs under. */
function freshRepo(): Repo {
  const sandbox = mkTempRepo()
  return { dir: mkTempRepo({ git: true }), env: oracleEnv(sandbox) }
}

/** Run the pinned binary's `init --tools <tool>` in its own sandbox; return that project dir. */
async function upstreamInit(tool: string): Promise<string> {
  const sandbox = mkTempRepo()
  assertNoAncestorOpenspec(sandbox)
  const project = join(sandbox, 'project')
  mkdirSync(project)
  const spawn = oracleSpawn(['--no-color', 'init', '--tools', tool], sandbox, {
    runtime: 'node',
    cwd: project,
  })
  const home = spawn.env.HOME!
  // Every workflow, as the committed captures run it, so all twelve skills are written.
  const configDir = join(spawn.env.XDG_CONFIG_HOME!, 'openspec')
  mkdirSync(configDir, { recursive: true })
  writeFileSync(join(configDir, 'config.json'), JSON.stringify(CAPTURE_GLOBAL_CONFIG, null, 2))
  const proc = Bun.spawn(spawn.cmd, {
    cwd: spawn.cwd,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...spawn.env, USERPROFILE: home },
  })
  const [stderr, exitCode] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
  if (exitCode !== 0) throw new Error(`upstream init --tools ${tool} failed: ${stderr}`)
  return project
}

/** Copy upstream's `<from>` tree into the repo as `<to>`, the root an earlier release used. */
function plant(project: string, from: string, repo: Repo, to: string): void {
  cpSync(join(project, from), join(repo.dir, to), { recursive: true })
}

function files(dir: string, rel = ''): string[] {
  const abs = join(dir, rel)
  if (!existsSync(abs)) return []
  return readdirSync(abs, { withFileTypes: true })
    .flatMap((e) => {
      const child = rel === '' ? e.name : `${rel}/${e.name}`
      return e.isDirectory() ? files(dir, child) : [child]
    })
    .toSorted()
}

const SKILL_DIRS = [
  'openspec-apply-change',
  'openspec-archive-change',
  'openspec-bulk-archive-change',
  'openspec-continue-change',
  'openspec-explore',
  'openspec-ff-change',
  'openspec-new-change',
  'openspec-onboard',
  'openspec-propose',
  'openspec-sync-specs',
  'openspec-update-change',
  'openspec-verify-change',
]

const COMMAND_IDS = [
  'apply',
  'archive',
  'bulk-archive',
  'continue',
  'explore',
  'ff',
  'new',
  'onboard',
  'propose',
  'sync',
  'update',
  'verify',
]

const skillPaths = (root: string): string[] => SKILL_DIRS.map((d) => `${root}/skills/${d}/SKILL.md`)
const workflowPaths = (root: string): string[] =>
  COMMAND_IDS.map((id) => `${root}/workflows/opsx-${id}.md`)

async function initJson(repo: Repo, harness: string): Promise<InitDoc> {
  const run = await cospec(['init', '--harness', harness, '--json'], {
    cwd: repo.dir,
    env: repo.env,
  })
  expect(run.exitCode).toBe(0)
  return JSON.parse(run.stdout) as InitDoc
}

describe('legacy tool roots move on init', () => {
  test("kimi: OpenSpec's .kimi skills move to .kimi-code, .kimi goes once empty", async () => {
    const upstream = await upstreamInit('kimi')
    const repo = freshRepo()
    plant(upstream, '.kimi-code', repo, '.kimi')
    const before = Object.fromEntries(
      skillPaths('.kimi').map((p) => [p, readFileSync(join(repo.dir, p), 'utf8')]),
    )

    const doc = await initJson(repo, 'kimi')

    expect(existsSync(join(repo.dir, '.kimi'))).toBe(false)
    for (const [from, text] of Object.entries(before)) {
      const to = from.replace(/^\.kimi\//, '.kimi-code/')
      expect(readFileSync(join(repo.dir, to), 'utf8')).toBe(text)
      expect(doc.migration).toContainEqual({ path: from, outcome: 'moved', to })
    }
    // The moved files are OpenSpec's, so the leftover scan reports them where they now are.
    expect(doc.opsx.found).toEqual(expect.arrayContaining(skillPaths('.kimi-code')))
  }, 120_000)

  test('kimi: the receipt reports the move', async () => {
    const upstream = await upstreamInit('kimi')
    const repo = freshRepo()
    plant(upstream, '.kimi-code', repo, '.kimi')
    const run = await cospec(['init', '--harness', 'kimi'], { cwd: repo.dir, env: repo.env })
    expect(run.exitCode).toBe(0)
    expect(run.stdout).toContain('Migrated 12 skills: .kimi → .kimi-code\n')
  }, 120_000)

  test('kimi: a root needing no consent moves whatever is selected, as the binary moves it', async () => {
    const upstream = await upstreamInit('kimi')
    const twin = freshRepo()
    plant(upstream, '.kimi-code', twin, '.kimi')
    expect((await openspec(['init', '--tools', 'claude'], twin.dir)).exitCode).toBe(0)
    expect(files(twin.dir, '.kimi-code')).toEqual(skillPaths('.kimi-code'))

    const repo = freshRepo()
    plant(upstream, '.kimi-code', repo, '.kimi')
    const doc = await initJson(repo, 'claude')
    expect(doc.harnesses).toEqual(['claude'])
    expect(existsSync(join(repo.dir, '.kimi'))).toBe(false)
    expect(files(repo.dir, '.kimi-code')).toEqual(files(twin.dir, '.kimi-code'))
  }, 120_000)

  test('devin: selecting it moves .windsurf; a user workflow there stays', async () => {
    const upstream = await upstreamInit('devin')
    const repo = freshRepo()
    plant(upstream, '.devin', repo, '.windsurf')
    const userFlow = join(repo.dir, '.windsurf/workflows/my-flow.md')
    writeFileSync(userFlow, '# My flow\n\nMine.\n')

    const doc = await initJson(repo, 'devin')

    expect(files(repo.dir, '.windsurf')).toEqual(['.windsurf/workflows/my-flow.md'])
    expect(readFileSync(userFlow, 'utf8')).toBe('# My flow\n\nMine.\n')
    for (const from of [...skillPaths('.windsurf'), ...workflowPaths('.windsurf')]) {
      const to = from.replace(/^\.windsurf\//, '.devin/')
      expect(existsSync(join(repo.dir, to))).toBe(true)
      expect(doc.migration).toContainEqual({ path: from, outcome: 'moved', to })
    }
  }, 120_000)

  test('devin: a differing destination keeps both copies and reports it', async () => {
    const upstream = await upstreamInit('devin')
    const repo = freshRepo()
    plant(upstream, '.devin', repo, '.windsurf')
    const dest = join(repo.dir, '.devin/workflows/opsx-apply.md')
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, '# customised\n')
    const legacy = readFileSync(join(repo.dir, '.windsurf/workflows/opsx-apply.md'), 'utf8')

    const run = await cospec(['init', '--harness', 'devin'], { cwd: repo.dir, env: repo.env })
    expect(run.exitCode).toBe(0)
    expect(readFileSync(dest, 'utf8')).toBe('# customised\n')
    expect(readFileSync(join(repo.dir, '.windsurf/workflows/opsx-apply.md'), 'utf8')).toBe(legacy)
    expect(run.stdout).toContain('Migrated 12 skills and 11 commands: .windsurf → .devin\n')
    // OpenSpec's own file, unedited: `init --remove-opsx` deletes it (change codex-link-self-delete).
    expect(run.stdout).toContain(
      'Left 1 file in .windsurf/ that differs from the copy in .devin/. It is an unedited file ' +
        'from an older OpenSpec release: cospec init --remove-opsx deletes it.\n',
    )
  }, 120_000)

  test("codex: OpenSpec's .codex skills move to .agents after cospec's are written", async () => {
    const upstream = await upstreamInit('codex')
    const repo = freshRepo()
    plant(upstream, '.agents/skills', repo, '.codex/skills')
    rmSync(join(repo.dir, '.codex/skills/.openspec-target'))

    const doc = await initJson(repo, 'codex')

    expect(existsSync(join(repo.dir, '.codex/skills'))).toBe(false)
    expect(existsSync(join(repo.dir, '.codex/rules/cospec.rules'))).toBe(true)
    for (const from of skillPaths('.codex')) {
      const to = from.replace(/^\.codex\//, '.agents/')
      expect(existsSync(join(repo.dir, to))).toBe(true)
      expect(doc.migration).toContainEqual({ path: from, outcome: 'moved', to })
    }
    expect(doc.opsx.found).toEqual(expect.arrayContaining(skillPaths('.agents')))
  }, 120_000)

  test('antigravity: .agent moves to .agents after generation', async () => {
    const upstream = await upstreamInit('antigravity')
    const repo = freshRepo()
    plant(upstream, '.agents', repo, '.agent')
    rmSync(join(repo.dir, '.agent/skills/.openspec-target'))

    const doc = await initJson(repo, 'antigravity')

    expect(existsSync(join(repo.dir, '.agent'))).toBe(false)
    for (const from of [...skillPaths('.agent'), ...workflowPaths('.agent')]) {
      const to = from.replace(/^\.agent\//, '.agents/')
      expect(doc.migration).toContainEqual({ path: from, outcome: 'moved', to })
    }
  }, 120_000)
})

describe('legacy tool roots move on update', () => {
  test('update --json moves .windsurf without asking when devin is detected', async () => {
    const upstream = await upstreamInit('devin')
    const repo = freshRepo()
    expect(
      (await cospec(['init', '--harness', 'devin'], { cwd: repo.dir, env: repo.env })).exitCode,
    ).toBe(0)
    plant(upstream, '.devin', repo, '.windsurf')

    const run = await cospec(['update', '--json'], { cwd: repo.dir, env: repo.env })
    expect(run.exitCode).toBe(0)
    const doc = JSON.parse(run.stdout) as { harnesses: string[]; migration: MoveEntry[] }
    expect(doc.harnesses).toContain('devin')
    expect(existsSync(join(repo.dir, '.windsurf'))).toBe(false)
    for (const from of [...skillPaths('.windsurf'), ...workflowPaths('.windsurf')]) {
      const to = from.replace(/^\.windsurf\//, '.devin/')
      expect(existsSync(join(repo.dir, to))).toBe(true)
      expect(doc.migration).toContainEqual({ path: from, outcome: 'moved', to })
    }
  }, 120_000)

  test('update --check reports the move as drift and moves nothing', async () => {
    const upstream = await upstreamInit('kimi')
    const repo = freshRepo()
    expect(
      (await cospec(['init', '--harness', 'kimi'], { cwd: repo.dir, env: repo.env })).exitCode,
    ).toBe(0)
    plant(upstream, '.kimi-code', repo, '.kimi')
    const before = files(repo.dir, '.kimi')

    const run = await cospec(['update', '--check'], { cwd: repo.dir, env: repo.env })
    expect(run.exitCode).toBe(1)
    expect(run.stdout).toContain('Would migrate 12 skills: .kimi → .kimi-code\n')
    expect(files(repo.dir, '.kimi')).toEqual(before)
  }, 120_000)
})

describe('a legacy copy the move kept is a leftover at a released path (R2)', () => {
  const COPY = '.kimi/skills/openspec-propose/SKILL.md'
  const DEST = '.kimi-code/skills/openspec-propose/SKILL.md'
  const LEFT = 'Left 1 file in .kimi/ that differs from the copy in .kimi-code/.'

  interface RunDoc extends InitDoc {
    failed: unknown[]
    opsx: {
      found: unknown[]
      removed: boolean
      removable: { path: string }[]
      kept: { path: string; reason: string; scope: string; kind: string }[]
      deleted: { path: string }[]
    }
  }

  /**
   * A project cospec set up for kimi, where an older release's copy of the propose skill sits
   * under `.kimi/` and the destination holds a different file, so the move keeps both.
   */
  async function keptCopy(edit = false): Promise<Repo> {
    const upstream = await upstreamInit('kimi')
    const repo = freshRepo()
    expect(
      (await cospec(['init', '--harness', 'kimi', '--no-gate'], { cwd: repo.dir, env: repo.env }))
        .exitCode,
    ).toBe(0)
    mkdirSync(dirname(join(repo.dir, COPY)), { recursive: true })
    const bytes = readFileSync(join(upstream, DEST), 'utf8')
    writeFileSync(join(repo.dir, COPY), edit ? `${bytes}\nMy own step.\n` : bytes)
    mkdirSync(dirname(join(repo.dir, DEST)), { recursive: true })
    writeFileSync(join(repo.dir, DEST), '# customised\n')
    return repo
  }

  const run = (repo: Repo, ...flags: string[]) =>
    cospec(['init', '--harness', 'kimi', '--no-gate', ...flags], { cwd: repo.dir, env: repo.env })

  test('without consent the copy stays, is listed as removable, and the Left line counts it', async () => {
    const repo = await keptCopy()

    const json = await run(repo, '--json')
    expect(json.exitCode).toBe(0)
    const doc = JSON.parse(json.stdout) as RunDoc
    expect(doc.migration).toContainEqual({ path: COPY, outcome: 'preserved-modified', to: DEST })
    expect(doc.opsx.removable.map((r) => r.path)).toContain(COPY)
    expect(doc.opsx.deleted).toEqual([])
    expect(existsSync(join(repo.dir, COPY))).toBe(true)

    const text = await run(repo)
    expect(text.stdout).toContain(LEFT)
    expect(existsSync(join(repo.dir, COPY))).toBe(true)
  }, 120_000)

  test('with consent it is deleted and reported deleted, migration still says it was kept, no Left line, .kimi goes', async () => {
    const repo = await keptCopy()

    const json = await run(repo, '--json', '--remove-opsx')
    expect(json.exitCode).toBe(0)
    const doc = JSON.parse(json.stdout) as RunDoc
    expect(doc.migration).toContainEqual({ path: COPY, outcome: 'preserved-modified', to: DEST })
    expect(doc.opsx.deleted.map((d) => d.path)).toContain(COPY)
    expect(doc.failed).toEqual([])
    expect(existsSync(join(repo.dir, '.kimi'))).toBe(false)
    // The destination is the user's file with nothing of OpenSpec's in it: untouched.
    expect(readFileSync(join(repo.dir, DEST), 'utf8')).toBe('# customised\n')

    const again = await keptCopy()
    const text = await run(again, '--remove-opsx')
    expect(text.stdout).not.toContain('Left 1 file')
    expect(text.stdout).not.toContain(LEFT)
    expect(existsSync(join(again.dir, '.kimi'))).toBe(false)
  }, 120_000)

  test('an edited copy is kept and still counted as left in place', async () => {
    const repo = await keptCopy(true)
    const before = readFileSync(join(repo.dir, COPY), 'utf8')

    const json = await run(repo, '--json', '--remove-opsx')
    expect(json.exitCode).toBe(0)
    const doc = JSON.parse(json.stdout) as RunDoc
    expect(doc.opsx.kept).toContainEqual({
      path: COPY,
      reason: 'edited',
      scope: 'project',
      kind: 'file',
    })
    expect(doc.opsx.deleted.map((d) => d.path)).not.toContain(COPY)
    expect(readFileSync(join(repo.dir, COPY), 'utf8')).toBe(before)

    const text = await run(repo, '--remove-opsx')
    expect(text.stdout).toContain(LEFT)
  }, 120_000)

  // An unedited release copy is reported as one that `init --remove-opsx` deletes (change
  // codex-link-self-delete); an edited one keeps the compare-and-delete advice.
  const RELEASED = `${LEFT} It is an unedited file from an older OpenSpec release: cospec init --remove-opsx deletes it.\n`
  const COMPARE = `${LEFT} Nothing was overwritten — compare the two and delete the .kimi/ copy once you have kept anything you customized.\n`

  test('update --check and --dry-run report the copy and write nothing; the line points at --remove-opsx', async () => {
    const repo = await keptCopy()
    const before = files(repo.dir)

    const check = await cospec(['update', '--check'], { cwd: repo.dir, env: repo.env })
    expect(check.exitCode).toBe(0)
    expect(check.stdout).toContain('cospec update --check: no drift\n')
    expect(check.stdout).toContain(RELEASED)
    const dry = await cospec(['update', '--dry-run'], { cwd: repo.dir, env: repo.env })
    expect(dry.exitCode).toBe(0)
    expect(dry.stdout).toContain('No changes: managed files are up to date.\n')
    expect(files(repo.dir)).toEqual(before)
  }, 120_000)

  test('update says what init --remove-opsx then does: the copy goes, the user file stays', async () => {
    const repo = await keptCopy()
    const up = await cospec(['update'], { cwd: repo.dir, env: repo.env })
    expect(up.exitCode).toBe(0)
    expect(up.stdout).toContain(RELEASED)
    const json = await cospec(['update', '--json'], { cwd: repo.dir, env: repo.env })
    const doc = JSON.parse(json.stdout) as { migration: unknown[] }
    expect(doc.migration).toContainEqual({ path: COPY, outcome: 'preserved-modified', to: DEST })
    const clean = await cospec(['init', '--remove-opsx'], { cwd: repo.dir, env: repo.env })
    expect(clean.exitCode).toBe(0)
    expect(existsSync(join(repo.dir, COPY))).toBe(false)
    expect(readFileSync(join(repo.dir, DEST), 'utf8')).toBe('# customised\n')
  }, 120_000)

  test('init without consent points at --remove-opsx; with consent the copy goes and no line is left', async () => {
    const repo = await keptCopy()
    const text = await run(repo)
    expect(text.stdout).toContain(RELEASED)
    const again = await run(repo, '--remove-opsx')
    expect(again.stdout).not.toContain(LEFT)
  }, 120_000)

  test('an edited copy keeps the compare line in update and init', async () => {
    const repo = await keptCopy(true)
    const check = await cospec(['update', '--check'], { cwd: repo.dir, env: repo.env })
    expect(check.stdout).toContain(COMPARE)
    expect((await run(repo)).stdout).toContain(COMPARE)
    expect((await run(repo, '--remove-opsx')).stdout).toContain(COMPARE)
  }, 120_000)

  // The line names `--remove-opsx` only for a copy the leftover scan lists as removable. A copy
  // reached through a link is one it never lists, so `--remove-opsx` never deletes it, and its line
  // keeps the compare advice, in update and init, human and `--json` alike.
  const LINKED: [string, (dir: string) => void][] = [
    [
      'the copy is a link',
      (dir) => {
        renameSync(join(dir, COPY), join(dir, 'real.md'))
        symlinkSync('../../../real.md', join(dir, COPY))
      },
    ],
    [
      'its skill folder is a link',
      (dir) => {
        renameSync(join(dir, dirname(COPY)), join(dir, 'realdir'))
        symlinkSync('../../realdir', join(dir, dirname(COPY)))
      },
    ],
  ]
  for (const [what, link] of LINKED) {
    test.skipIf(process.platform === 'win32')(
      `${what}: the compare line stays, and --remove-opsx keeps the copy`,
      async () => {
        const repo = await keptCopy()
        link(repo.dir)
        const bytes = readFileSync(join(repo.dir, COPY))
        const up = await cospec(['update'], { cwd: repo.dir, env: repo.env })
        expect(up.exitCode).toBe(0)
        expect(up.stdout).toContain(COMPARE)
        const upJson = await cospec(['update', '--json'], { cwd: repo.dir, env: repo.env })
        expect(JSON.parse(upJson.stdout).migration).toContainEqual({
          path: COPY,
          outcome: 'preserved-modified',
          to: DEST,
        })
        expect((await run(repo)).stdout).toContain(COMPARE)
        const json = JSON.parse((await run(repo, '--json')).stdout) as RunDoc
        expect(json.migration).toContainEqual({
          path: COPY,
          outcome: 'preserved-modified',
          to: DEST,
        })
        expect(json.opsx.removable.map((r) => r.path)).not.toContain(COPY)
        const clean = await run(repo, '--remove-opsx')
        expect(clean.exitCode).toBe(0)
        expect(clean.stdout).toContain(COMPARE)
        expect(readFileSync(join(repo.dir, COPY))).toEqual(bytes)
      },
      120_000,
    )
  }

  // A store pointer repo: `cospec init` refuses it or installs integrations only, and neither
  // removes a project leftover, so `update` keeps the compare line there too.
  test('in a store pointer repo update keeps the compare line', async () => {
    const repo = await keptCopy()
    rmSync(join(repo.dir, 'openspec/specs'), { recursive: true, force: true })
    rmSync(join(repo.dir, 'openspec/changes'), { recursive: true, force: true })
    const config = join(repo.dir, 'openspec/config.yaml')
    writeFileSync(config, `${readFileSync(config, 'utf8')}store: elsewhere\n`)
    const up = await cospec(['update'], { cwd: repo.dir, env: repo.env })
    expect(up.exitCode).toBe(0)
    expect(up.stdout).toContain(COMPARE)
  }, 120_000)
})

// A legacy copy whose new path runs through a link loop is kept, and every report says it is a
// loop: never "resolves outside this project", never "Fix their permissions" (change
// codex-link-self-delete).
describe.skipIf(process.platform === 'win32')('a legacy copy behind a looping new path', () => {
  const COPY = '.agent/skills/openspec-explore/SKILL.md'
  const LOOP = '.agents/skills/openspec-explore/SKILL.md is, or runs through, a link loop'
  const NOTE = `cospec: skipping legacy ${COPY} migration because ${LOOP}\n`
  const CLOSING = 'Replace the looping link, then run cospec init again to check them.'

  /** OpenSpec's antigravity install, its explore skill also under `.agent`, the new one a loop. */
  async function loopTree(): Promise<Repo> {
    const upstream = await upstreamInit('antigravity')
    const repo = freshRepo()
    cpSync(upstream, repo.dir, { recursive: true })
    mkdirSync(join(repo.dir, '.agent/skills'), { recursive: true })
    cpSync(
      join(upstream, '.agents/skills/openspec-explore'),
      join(repo.dir, '.agent/skills/openspec-explore'),
      { recursive: true },
    )
    rmSync(join(repo.dir, '.agents/skills/openspec-explore'), { recursive: true })
    symlinkSync('openspec-explore', join(repo.dir, '.agents/skills/openspec-explore'))
    return repo
  }
  const init = (repo: Repo, ...flags: string[]) =>
    cospec(['init', '--harness', 'antigravity', '--no-gate', ...flags], {
      cwd: repo.dir,
      env: repo.env,
    })

  test('init --remove-opsx lists it as a loop and says what to do', async () => {
    const repo = await loopTree()
    const bytes = readFileSync(join(repo.dir, COPY))
    const out = await init(repo, '--remove-opsx')
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain(
      `\nKept 1 openspec (opsx) file(s) that run through a link loop:\n  ${COPY}  refused: ${LOOP}\n${CLOSING}\n`,
    )
    expect(out.stdout).not.toContain('Fix their permissions')
    expect(out.stderr).toBe(NOTE)
    expect(readFileSync(join(repo.dir, COPY))).toEqual(bytes)
  }, 120_000)

  test('init without consent lists it as a loop too', async () => {
    const repo = await loopTree()
    const out = await init(repo)
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain(
      `\nFound 1 openspec (opsx) file(s) that run through a link loop; --remove-opsx keeps them:\n  ${COPY}  refused: ${LOOP}\n${CLOSING}\n`,
    )
    expect(out.stdout).not.toContain('Fix their permissions')
  }, 120_000)

  test('init --json is unchanged: kept as unreadable, the error names the loop', async () => {
    const repo = await loopTree()
    const out = await init(repo, '--remove-opsx', '--json')
    expect(out.exitCode).toBe(0)
    const doc = JSON.parse(out.stdout) as { opsx: { kept: Record<string, unknown>[] } }
    expect(doc.opsx.kept).toContainEqual({
      path: COPY,
      scope: 'project',
      kind: 'file',
      reason: 'unreadable',
      error: `refused: ${LOOP}`,
    })
    expect(out.stderr).toBe(NOTE)
  }, 120_000)

  test('update and doctor say it loops', async () => {
    const repo = await loopTree()
    expect((await init(repo)).exitCode).toBe(0)
    const up = await cospec(['update'], { cwd: repo.dir, env: repo.env })
    expect(up.exitCode).toBe(0)
    expect(up.stderr).toBe(NOTE)
    const doctor = await cospec(['doctor', '--json'], { cwd: repo.dir, env: repo.env })
    const findings = JSON.parse(doctor.stdout).findings as {
      check: string
      message: string
      remedy: string
    }[]
    const kept = findings.filter(
      (f) => f.check === 'opsx-leftover-kept' && f.message.startsWith(COPY),
    )
    expect(kept.map((f) => f.remedy)).toEqual([
      'replace the looping link, then re-run `cospec doctor` (cospec init --remove-opsx keeps it)',
    ])
  }, 120_000)
})

// A legacy tool root goes only after a copy its move kept is deleted under it (design R4). The
// pinned binary deletes OpenSpec 0.23.0's pre-opsx commands under `.windsurf/workflows/` and
// `.agent/workflows/` and leaves `.windsurf/` in place, as cospec before edit-aware cleanup did.
test('pre-opsx commands deleted under .windsurf and .agent leave both roots, emptied folders go', async () => {
  const repo = freshRepo()
  const commands = [
    '.windsurf/workflows/openspec-apply.md',
    '.windsurf/workflows/openspec-archive.md',
    '.windsurf/workflows/openspec-proposal.md',
    '.agent/workflows/openspec-apply.md',
    '.agent/workflows/openspec-archive.md',
    '.agent/workflows/openspec-proposal.md',
  ]
  for (const rel of commands) {
    mkdirSync(dirname(join(repo.dir, rel)), { recursive: true })
    writeFileSync(join(repo.dir, rel), corpusFile(rel))
  }
  const run = await cospec(
    ['init', '--harness', 'claude', '--no-gate', '--remove-opsx', '--json'],
    {
      cwd: repo.dir,
      env: repo.env,
    },
  )
  expect({ exit: run.exitCode, stderr: run.stderr }).toEqual({ exit: 0, stderr: '' })
  const doc = JSON.parse(run.stdout) as { opsx: { deleted: { path: string }[] } }
  expect(doc.opsx.deleted.map((d) => d.path).toSorted()).toEqual(commands.toSorted())
  for (const root of ['.windsurf', '.agent']) {
    expect([root, existsSync(join(repo.dir, root, 'workflows'))]).toEqual([root, false])
    expect([root, lstatSync(join(repo.dir, root)).isDirectory()]).toEqual([root, true])
  }
}, 120_000)

const update = (repo: Repo, ...flags: string[]) =>
  cospec(['update', ...flags], { cwd: repo.dir, env: repo.env })

// The same bytes at the destination, which is a link. The deleter never drops the copy then
// (design R2), so the move reports it kept for that reason, in a plan as in a run: `update`'s line
// and `migration` outcome say the copy in the new folder is a link, never that the two differ, and
// `update --check` stays green after `update`. The pinned binary drops it, and so did cospec before
// edit-aware cleanup (`removed`). A link that leads back to the legacy copy moves nothing, and
// `--remove-opsx` keeps that copy too: deleting it would leave the link dangling.
describe.skipIf(process.platform === 'win32')('a legacy copy whose replacement is a link', () => {
  const COPY = '.kimi/skills/openspec-propose/SKILL.md'
  const DEST = '.kimi-code/skills/openspec-propose/SKILL.md'
  const BYTES = releasedOpsx('.claude/skills/openspec-propose/SKILL.md')
  const LINKED =
    'Left 1 file in .kimi/ whose copy in .kimi-code/ is a link, so it was not deleted. ' +
    'Check where the link leads, then delete the .kimi/ copy by hand.\n'

  async function linked(kind: 'symlink' | 'hard link' | 'link back'): Promise<Repo> {
    const repo = freshRepo()
    expect(
      (await cospec(['init', '--harness', 'kimi', '--no-gate'], { cwd: repo.dir, env: repo.env }))
        .exitCode,
    ).toBe(0)
    mkdirSync(dirname(join(repo.dir, COPY)), { recursive: true })
    writeFileSync(join(repo.dir, COPY), BYTES)
    mkdirSync(dirname(join(repo.dir, DEST)), { recursive: true })
    rmSync(join(repo.dir, DEST), { force: true })
    if (kind === 'symlink') {
      mkdirSync(join(repo.dir, 'docs'), { recursive: true })
      writeFileSync(join(repo.dir, 'docs/propose.md'), BYTES)
      symlinkSync(join(repo.dir, 'docs/propose.md'), join(repo.dir, DEST))
    } else if (kind === 'hard link') linkSync(join(repo.dir, COPY), join(repo.dir, DEST))
    else symlinkSync(join(repo.dir, COPY), join(repo.dir, DEST))
    return repo
  }

  for (const kind of ['symlink', 'hard link'] as const) {
    test(`a ${kind} to identical bytes: kept, reported as a link, and --check stays green`, async () => {
      const repo = await linked(kind)
      const check = await update(repo, '--check')
      expect({ exit: check.exitCode, stderr: check.stderr }).toEqual({ exit: 0, stderr: '' })
      expect(check.stdout).toContain(LINKED)
      expect(check.stdout).not.toContain('Would migrate')
      expect(check.stdout).not.toContain('differs')

      const text = await update(repo)
      expect(text.exitCode).toBe(0)
      expect(text.stdout).toContain(LINKED)
      expect(text.stdout).not.toContain('differs')
      const json = await update(repo, '--json')
      expect(json.exitCode).toBe(0)
      const doc = JSON.parse(json.stdout) as { migration: MoveEntry[] }
      expect(doc.migration.filter((m) => m.path === COPY)).toEqual([
        { path: COPY, outcome: 'preserved-linked', to: DEST },
      ])
      expect(readFileSync(join(repo.dir, COPY), 'utf8')).toBe(BYTES)
      expect(readFileSync(join(repo.dir, DEST), 'utf8')).toBe(BYTES)

      const after = await update(repo, '--check')
      expect(after.exitCode).toBe(0)
      expect(after.stdout).toContain(LINKED)
    }, 120_000)
  }

  test('a link back to the legacy copy: nothing moves, and --remove-opsx keeps the copy', async () => {
    const repo = await linked('link back')
    const text = await update(repo)
    expect(text.exitCode).toBe(0)
    expect(text.stdout).not.toContain('.kimi/')

    const json = await cospec(
      ['init', '--harness', 'kimi', '--no-gate', '--remove-opsx', '--json'],
      { cwd: repo.dir, env: repo.env },
    )
    expect({ exit: json.exitCode, stderr: json.stderr }).toEqual({ exit: 0, stderr: '' })
    const doc = JSON.parse(json.stdout) as {
      migration: MoveEntry[]
      opsx: { kept: { path: string; reason: string; link?: string }[]; deleted: { path: string }[] }
    }
    expect(doc.migration.filter((m) => m.path === COPY)).toEqual([])
    expect(doc.opsx.kept.filter((k) => k.path === COPY)).toEqual([
      expect.objectContaining({ path: COPY, reason: 'link-target', link: DEST }),
    ])
    expect(doc.opsx.deleted.map((d) => d.path)).not.toContain(COPY)
    expect(lstatSync(join(repo.dir, DEST)).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(repo.dir, DEST), 'utf8')).toBe(BYTES)

    const receipt = await cospec(['init', '--harness', 'kimi', '--no-gate', '--remove-opsx'], {
      cwd: repo.dir,
      env: repo.env,
    })
    expect(receipt.stdout).toContain(
      `Kept 1 openspec (opsx) file(s) that a link on their new path leads to:\n  ${COPY}  (the link ${DEST} leads to it)\n`,
    )
    const doctor = await cospec(['doctor', '--json'], { cwd: repo.dir, env: repo.env })
    const findings = (
      JSON.parse(doctor.stdout) as { findings: { check: string; message: string }[] }
    ).findings.filter((f) => f.message.includes(COPY))
    expect(findings).toEqual([
      expect.objectContaining({
        check: 'opsx-leftover-kept',
        message: `openspec (opsx) file the link ${DEST} leads to: ${COPY}`,
      }),
    ])
    expect(readFileSync(join(repo.dir, COPY), 'utf8')).toBe(BYTES)
  }, 120_000)
})

// A link back from a folder on the new path, or from the tool root itself, under each of the four
// legacy roots. The tool reads the legacy copy through it, so no command deletes the copy under
// either of its names, and the link still resolves afterwards. The pinned binary's `update` keeps
// the copy in each of these shapes too (its move sees one file under two names, and its sweep
// never reads through a link); cospec before this fix deleted it under `--remove-opsx`.
describe.skipIf(process.platform === 'win32')('a legacy copy a folder link leads back to', () => {
  const SKILL = 'skills/openspec-propose/SKILL.md'
  const BYTES = releasedOpsx('.claude/skills/openspec-propose/SKILL.md')
  const ROOTS = [
    { from: '.kimi', to: '.kimi-code', harness: 'kimi' },
    { from: '.windsurf', to: '.devin', harness: 'devin' },
    { from: '.codex', to: '.agents', harness: 'codex' },
    { from: '.agent', to: '.agents', harness: 'antigravity' },
  ]
  // Where the link stands, under the new root: the skill's folder, `skills/`, the root itself.
  const SHAPES = [
    { shape: 'skill folder', at: 'skills/openspec-propose' },
    { shape: 'skills/ folder', at: 'skills' },
    { shape: 'tool root', at: '' },
  ]

  interface Kept {
    path: string
    reason: string
    link?: string
  }

  for (const { from, to, harness } of ROOTS) {
    for (const { shape, at } of SHAPES) {
      const copy = `${from}/${SKILL}`
      const dest = `${to}/${SKILL}`
      const link = at === '' ? to : `${to}/${at}`
      // The scan reads the destination's own name too when the link is a root it walks.
      const names = at === '' || (to === '.agents' && at === 'skills') ? [dest, copy] : [copy]

      test(`${from}, a ${shape} link: kept by init with and without --remove-opsx, update and doctor`, async () => {
        const repo = freshRepo()
        const run = (...args: string[]) => cospec(args, { cwd: repo.dir, env: repo.env })
        expect((await run('init', '--harness', harness, '--no-gate')).exitCode).toBe(0)
        mkdirSync(dirname(join(repo.dir, copy)), { recursive: true })
        writeFileSync(join(repo.dir, copy), BYTES)
        // What cospec wrote under the new path moves behind the link, into the legacy root.
        const linkAbs = join(repo.dir, link)
        const target = join(repo.dir, at === '' ? from : `${from}/${at}`)
        if (existsSync(linkAbs)) {
          cpSync(linkAbs, target, { recursive: true, force: false, errorOnExist: false })
          rmSync(linkAbs, { recursive: true })
        }
        mkdirSync(dirname(linkAbs), { recursive: true })
        symlinkSync(target, linkAbs)
        const intact = (): void => {
          expect(readFileSync(join(repo.dir, copy), 'utf8')).toBe(BYTES)
          expect(readFileSync(join(repo.dir, dest), 'utf8')).toBe(BYTES)
          expect(lstatSync(linkAbs).isSymbolicLink()).toBe(true)
        }
        const line = (name: string): string => `  ${name}  (the link ${link} leads to it)\n`

        for (const consent of [[], ['--remove-opsx']]) {
          const json = await run('init', '--harness', harness, '--no-gate', ...consent, '--json')
          expect({ exit: json.exitCode, stderr: json.stderr }).toEqual({ exit: 0, stderr: '' })
          const doc = JSON.parse(json.stdout) as {
            failed: unknown[]
            migration: MoveEntry[]
            opsx: { kept: Kept[]; removable: { path: string }[]; deleted: { path: string }[] }
          }
          expect(doc.failed).toEqual([])
          expect(doc.migration.filter((m) => m.path === copy)).toEqual([])
          const mine = (l: { path: string }) => l.path === copy || l.path === dest
          expect(
            doc.opsx.kept
              .filter(mine)
              .map(({ path, reason, link: via }) => [path, reason, via])
              .toSorted(),
          ).toEqual(names.map((name) => [name, 'link-target', link]).toSorted())
          expect(doc.opsx.removable.filter(mine)).toEqual([])
          expect(doc.opsx.deleted.filter(mine)).toEqual([])
          intact()

          const text = await run('init', '--harness', harness, '--no-gate', ...consent)
          expect(text.exitCode).toBe(0)
          for (const name of names) expect(text.stdout).toContain(line(name))
          intact()
        }

        for (const flags of [[], ['--json']]) {
          const updated = await run('update', ...flags)
          expect(updated.exitCode).toBe(0)
          expect(updated.stdout).not.toContain(copy)
          intact()
        }

        const doctor = await run('doctor', '--json')
        const findings = (
          JSON.parse(doctor.stdout) as { findings: { check: string; message: string }[] }
        ).findings.filter((f) => names.some((name) => f.message.endsWith(` ${name}`)))
        expect(findings.map((f) => [f.check, f.message]).toSorted()).toEqual(
          names
            .map((name) => [
              'opsx-leftover-kept',
              `openspec (opsx) file the link ${link} leads to: ${name}`,
            ])
            .toSorted(),
        )
        const human = await run('doctor')
        for (const name of names) {
          expect(human.stdout).toContain(`openspec (opsx) file the link ${link} leads to: ${name}`)
        }
        intact()
      }, 120_000)
    }
  }
})

// `init` handles the legacy roots needing no consent before it selects, then the selected tools'
// roots needing consent, so a copy a move kept beside its replacement is reported once: one
// receipt line, one `migration` entry. `update` makes one call and reports it once too.
describe.skipIf(process.platform === 'win32')('a kept legacy copy is reported once', () => {
  const COPY = '.kimi/skills/openspec-propose/SKILL.md'
  const DEST = '.kimi-code/skills/openspec-propose/SKILL.md'
  const BYTES = releasedOpsx('.claude/skills/openspec-propose/SKILL.md')
  const LINES = {
    edited: {
      outcome: 'preserved-modified',
      line: 'Left 1 file in .kimi/ that differs from the copy in .kimi-code/.',
    },
    linked: {
      outcome: 'preserved-linked',
      line: 'Left 1 file in .kimi/ whose copy in .kimi-code/ is a link, so it was not deleted.',
    },
  } as const

  for (const kind of ['edited', 'linked'] as const) {
    for (const harness of ['kimi', 'kimi,claude']) {
      test(`an ${kind} copy, init --harness ${harness} and update: one line, one entry`, async () => {
        const repo = freshRepo()
        const run = (...args: string[]) => cospec(args, { cwd: repo.dir, env: repo.env })
        expect((await run('init', '--harness', 'kimi', '--no-gate')).exitCode).toBe(0)
        mkdirSync(dirname(join(repo.dir, COPY)), { recursive: true })
        mkdirSync(dirname(join(repo.dir, DEST)), { recursive: true })
        if (kind === 'edited') {
          writeFileSync(join(repo.dir, COPY), `${BYTES}\nMy own step.\n`)
          writeFileSync(join(repo.dir, DEST), BYTES)
        } else {
          writeFileSync(join(repo.dir, COPY), BYTES)
          mkdirSync(join(repo.dir, 'docs'))
          writeFileSync(join(repo.dir, 'docs/propose.md'), BYTES)
          symlinkSync(join(repo.dir, 'docs/propose.md'), join(repo.dir, DEST))
        }
        const { outcome, line } = LINES[kind]
        const count = (out: string): number => out.split(line).length - 1

        for (const command of [['init', '--harness', harness, '--no-gate'], ['update']]) {
          const text = await run(...command)
          expect({ command, exit: text.exitCode, lines: count(text.stdout) }).toEqual({
            command,
            exit: 0,
            lines: 1,
          })
          const json = await run(...command, '--json')
          expect(json.exitCode).toBe(0)
          const doc = JSON.parse(json.stdout) as { migration: MoveEntry[] }
          expect({ command, entries: doc.migration.filter((m) => m.path === COPY) }).toEqual({
            command,
            entries: [{ path: COPY, outcome, to: DEST }],
          })
        }
        expect(existsSync(join(repo.dir, COPY))).toBe(true)
      }, 120_000)
    }
  }
})

describe("update's consent question on a terminal", () => {
  /** A devin repo whose `.windsurf/` holds upstream's own `init --tools devin` output. */
  async function windsurfRepo(): Promise<Repo> {
    const upstream = await upstreamInit('devin')
    const repo = freshRepo()
    const init = await cospec(['init', '--harness', 'devin'], { cwd: repo.dir, env: repo.env })
    expect(init.exitCode).toBe(0)
    plant(upstream, '.devin', repo, '.windsurf')
    return repo
  }

  const QUESTION = 'Move 12 skills and 12 commands from .windsurf/ to .devin/? (Y/n)'

  test('"n" leaves .windsurf in place and says so', async () => {
    const repo = await windsurfRepo()
    const run = await ptyRun(entryArgv(['update']), {
      cwd: repo.dir,
      env: repo.env,
      key: { after: QUESTION, send: 'n\r' },
    })
    expect(run.exitCode).toBe(0)
    const text = terminalText(run.output)
    expect(text).toContain('Windsurf is now Devin Desktop')
    expect(text).toContain(QUESTION)
    expect(text).toContain('Left in place: 12 skills and 12 commands in .windsurf/')
    expect(files(repo.dir, '.windsurf')).toEqual(
      [...skillPaths('.windsurf'), ...workflowPaths('.windsurf')].toSorted(),
    )
  }, 120_000)

  test('"y" moves the files', async () => {
    const repo = await windsurfRepo()
    const run = await ptyRun(entryArgv(['update']), {
      cwd: repo.dir,
      env: repo.env,
      key: { after: QUESTION, send: 'y\r' },
    })
    expect(run.exitCode).toBe(0)
    expect(terminalText(run.output)).toContain(
      'Migrated 12 skills and 12 commands: .windsurf → .devin',
    )
    expect(existsSync(join(repo.dir, '.windsurf'))).toBe(false)
  }, 120_000)

  test('--force moves without asking', async () => {
    const repo = await windsurfRepo()
    const run = await ptyRun(entryArgv(['update', '--force']), {
      cwd: repo.dir,
      env: repo.env,
    })
    expect(run.exitCode).toBe(0)
    expect(terminalText(run.output)).not.toContain('(Y/n)')
    expect(existsSync(join(repo.dir, '.windsurf'))).toBe(false)
  }, 120_000)
})

describe('Codex global prompts', () => {
  interface HomeEntry {
    path: string
    scope: string
    removed: boolean
  }

  /**
   * A repo whose `CODEX_HOME` is a sandbox dir other than `<home>/.codex`, its `prompts/`
   * holding OpenSpec's `opsx-apply.md` and a user prompt. The OpenSpec prompt holds the bytes of
   * the one Codex prompt a release wrote that is committed (upstream's v1.0.0 `opsx-new`): the
   * name rule takes the file, the released bytes make it unedited.
   */
  function promptRepo(): { repo: Repo; prompts: string } {
    const repo = freshRepo()
    const codexHome = join(dirname(repo.env.HOME!), 'custom-codex')
    repo.env.CODEX_HOME = codexHome
    const prompts = join(codexHome, 'prompts')
    mkdirSync(prompts, { recursive: true })
    writeFileSync(join(prompts, 'opsx-apply.md'), releasedCodexPrompt())
    writeFileSync(join(prompts, 'my-prompt.md'), 'mine\n')
    return { repo, prompts }
  }

  const homeEntries = (doc: InitDoc): HomeEntry[] =>
    doc.opsx.found.filter((f): f is HomeEntry => typeof f === 'object')

  test('CODEX_HOME is honoured: the allowlisted prompt goes once the skill exists', async () => {
    const { repo, prompts } = promptRepo()
    const run = await cospec(['init', '--harness', 'codex', '--remove-opsx', '--json'], {
      cwd: repo.dir,
      env: repo.env,
    })
    expect(run.exitCode).toBe(0)
    const doc = JSON.parse(run.stdout) as InitDoc
    expect(homeEntries(doc)).toEqual([
      { path: join(prompts, 'opsx-apply.md'), scope: 'home', removed: true },
    ])
    expect(existsSync(join(repo.dir, '.agents/skills/cospec-apply-change/SKILL.md'))).toBe(true)
    expect(existsSync(join(prompts, 'opsx-apply.md'))).toBe(false)
    expect(readFileSync(join(prompts, 'my-prompt.md'), 'utf8')).toBe('mine\n')
  }, 120_000)

  test('without --remove-opsx the prompt is listed by its absolute path and kept', async () => {
    const { repo, prompts } = promptRepo()
    const run = await cospec(['init', '--harness', 'codex'], { cwd: repo.dir, env: repo.env })
    expect(run.exitCode).toBe(0)
    expect(run.stdout).toContain(`  ${join(prompts, 'opsx-apply.md')}\n`)
    expect(existsSync(join(prompts, 'opsx-apply.md'))).toBe(true)
  }, 120_000)

  test('an unset or blank CODEX_HOME falls back to <home>/.codex/prompts', async () => {
    const repo = freshRepo()
    const prompts = join(repo.env.HOME!, '.codex', 'prompts')
    mkdirSync(prompts, { recursive: true })
    writeFileSync(join(prompts, 'opsx-propose.md'), releasedCodexPrompt())
    const expected = [{ path: join(prompts, 'opsx-propose.md'), scope: 'home', removed: false }]
    const blank = await cospec(['init', '--harness', 'codex', '--json'], {
      cwd: repo.dir,
      env: { ...repo.env, CODEX_HOME: '  ' },
    })
    expect(blank.exitCode).toBe(0)
    expect(homeEntries(JSON.parse(blank.stdout) as InitDoc)).toEqual(expected)
    const { CODEX_HOME: _, ...withoutCodexHome } = repo.env
    const unset = await cospec(['init', '--harness', 'codex', '--json'], {
      cwd: repo.dir,
      env: withoutCodexHome,
      unset: ['CODEX_HOME'],
    })
    expect(unset.exitCode).toBe(0)
    expect(homeEntries(JSON.parse(unset.stdout) as InitDoc)).toEqual(expected)
  }, 120_000)

  test('codex not selected: no global prompt is listed or removed', async () => {
    const { repo, prompts } = promptRepo()
    const run = await cospec(['init', '--harness', 'claude', '--remove-opsx', '--json'], {
      cwd: repo.dir,
      env: repo.env,
    })
    expect(run.exitCode).toBe(0)
    expect(homeEntries(JSON.parse(run.stdout) as InitDoc)).toEqual([])
    expect(existsSync(join(prompts, 'opsx-apply.md'))).toBe(true)
  }, 120_000)
})

// Kilo Code's commands moved from `.kilocode/workflows/` to `.kilo/command/`. An earlier cospec wrote
// its `cospec-<workflow>.md` there and recorded each one in its manifest, as set up here from what
// cospec writes now: `update` removes the recorded ones it no longer generates, and keeps and lists
// one that was edited since. A file there the manifest does not record stays, even one named
// `cospec-<workflow>.md`.
describe('Kilo Code commands an earlier cospec wrote under .kilocode/workflows', () => {
  test('update removes the recorded ones and keeps the rest', async () => {
    const repo = freshRepo()
    const init = await cospec(['init', '--harness', 'kilocode', '--no-gate'], {
      cwd: repo.dir,
      env: repo.env,
    })
    expect(init.exitCode).toBe(0)
    const manifestFile = join(repo.dir, 'openspec/.cospec-manifest.json')
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as {
      files: Record<string, string>
    }
    const old = join(repo.dir, '.kilocode/workflows')
    mkdirSync(old, { recursive: true })
    const names = readdirSync(join(repo.dir, '.kilo/command')).filter((n) =>
      n.startsWith('cospec-'),
    )
    expect(names).toContain('cospec-propose.md')
    expect(names).toContain('cospec-apply.md')
    for (const name of names) {
      writeFileSync(join(old, name), readFileSync(join(repo.dir, '.kilo/command', name)))
      // A copy put there by hand: no record, so not cospec's to remove.
      if (name === 'cospec-propose.md') continue
      manifest.files[`.kilocode/workflows/${name}`] = manifest.files[`.kilo/command/${name}`]!
    }
    writeFileSync(join(old, 'cospec-apply.md'), 'My own apply steps.\n', { flag: 'a' })
    writeFileSync(join(old, 'notes.md'), '# My notes\n')
    writeFileSync(manifestFile, JSON.stringify(manifest, null, 2))

    const up = await cospec(['update'], { cwd: repo.dir, env: repo.env })
    expect(up.exitCode).toBe(0)
    expect(up.stdout).toContain('  removed  .kilocode/workflows/cospec-explore.md\n')
    expect(up.stdout).toContain(
      'Kept 1 edited file(s) cospec no longer generates (nothing was written beside them):\n' +
        '  .kilocode/workflows/cospec-apply.md\n',
    )
    expect(readdirSync(old).toSorted()).toEqual([
      'cospec-apply.md',
      'cospec-propose.md',
      'notes.md',
    ])
    const after = JSON.parse(readFileSync(manifestFile, 'utf8')) as {
      files: Record<string, string>
    }
    expect(Object.keys(after.files).filter((k) => k.startsWith('.kilocode/workflows/'))).toEqual([])
    expect(readdirSync(join(repo.dir, '.kilo/command')).toSorted()).toEqual(names.toSorted())
  }, 120_000)
})
