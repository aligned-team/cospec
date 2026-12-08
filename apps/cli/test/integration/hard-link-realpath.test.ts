// Whole commands over a project whose files have more than one hard link (change
// `hard-link-realpath`): the root config files, a leftover skill and a legacy copy, each sharing
// its file with a name outside the project or with one inside it. No real path is faked here;
// these rows hold what `init`, `init --remove-opsx`, `update`, `update --check` and `doctor`
// decide for such a tree when every real path is right, which is what the floor decided on a
// machine at rest. They hold on a busy machine too (this file runs beside the parallel suite),
// since the helper corrects a wrong answer for every tree here: none is one of the cases design
// D1 leaves to the runtime. The outside names are never written.

import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { computeContentHash } from '../../src/core/managed-files.ts'
import { R7_ADDED_NEW } from '../contract/fixtures.ts'
import { releasedBlock, releasedOpsx } from '../fixtures/released-leftovers.ts'
import { cleanupAll, cospec, mkTempRepo, oracleEnv } from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/sync-specs.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

const POSIX = process.platform !== 'win32'
// A folder the process may search but not read needs a user the mode bits hold back.
const CAN_LOCK = POSIX && process.getuid?.() !== 0

/** Whether the volume the temporary folder is on opens `a` as `A` (macOS's default). */
const CASELESS = ((): boolean => {
  const dir = mkdtempSync(join(tmpdir(), 'cospec-hard-link-volume-'))
  try {
    writeFileSync(join(dir, 'a'), '')
    return existsSync(join(dir, 'A'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})()
/**
 * Whether that volume also opens `config.yaml` spelled with the ligature ﬁ and `SKILL.md` spelled
 * with the long s ſ, foldings JavaScript's lower case does not model (case-insensitive APFS does).
 */
const FOLDS = ((): boolean => {
  const dir = mkdtempSync(join(tmpdir(), 'cospec-hard-link-folds-'))
  try {
    writeFileSync(join(dir, 'config.yaml'), '')
    writeFileSync(join(dir, 'SKILL.md'), '')
    return existsSync(join(dir, 'con\ufb01g.yaml')) && existsSync(join(dir, '\u017fKILL.md'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})()
const EXPLORE = '.claude/skills/openspec-explore/SKILL.md'
const APPLY = '.claude/skills/openspec-apply-change/SKILL.md'
const KIMI_EXPLORE = '.kimi/skills/openspec-explore/SKILL.md'
const KIMI_APPLY = '.kimi/skills/openspec-apply-change/SKILL.md'
const HARNESS = ['--harness', 'claude,kimi', '--no-gate']
const OTHER_LINK = 'it has another hard link, which may be outside the project'

interface Tree {
  dir: string
  outside: string
  env: Record<string, string>
}

function put(abs: string, text: string): string {
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, text)
  return abs
}

function hardLink(existing: string, name: string): void {
  mkdirSync(dirname(name), { recursive: true })
  linkSync(existing, name)
}

/** The project: each file below shares its file with the name it is linked from. */
function build(): Tree {
  const env = oracleEnv(mkTempRepo())
  const dir = mkTempRepo({ git: true })
  const outside = mkTempRepo()
  hardLink(put(join(outside, 'notes.md'), `# Mine\n\n${releasedBlock()}\n`), join(dir, 'CLAUDE.md'))
  hardLink(
    put(join(dir, 'docs/agents.md'), `# Agents\n\n${releasedBlock()}\n`),
    join(dir, 'AGENTS.md'),
  )
  hardLink(put(join(outside, 'explore.md'), releasedOpsx(EXPLORE)), join(dir, EXPLORE))
  hardLink(put(join(dir, 'docs/apply.md'), releasedOpsx(APPLY)), join(dir, APPLY))
  hardLink(put(join(outside, 'kimi.md'), releasedOpsx(EXPLORE)), join(dir, KIMI_EXPLORE))
  hardLink(
    put(join(dir, KIMI_APPLY), releasedOpsx(APPLY)),
    join(dir, '.kimi-code/skills/openspec-apply-change/SKILL.md'),
  )
  return { dir, outside, env }
}

const run = (tree: Tree, ...args: string[]) => cospec(args, { cwd: tree.dir, env: tree.env })

/** Every file under `root` (not `.git`) with a digest of its bytes and its link count. */
function view(root: string): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (rel: string): void => {
    for (const name of readdirSync(join(root, rel)).toSorted()) {
      if (rel === '' && name === '.git') continue
      const child = rel === '' ? name : `${rel}/${name}`
      const stats = lstatSync(join(root, child))
      if (stats.isDirectory()) walk(child)
      else {
        const digest = createHash('sha256')
          .update(readFileSync(join(root, child)))
          .digest('hex')
        out.set(child, `${digest.slice(0, 16)} x${stats.nlink}`)
      }
    }
  }
  walk('')
  return out
}

const bytesOf = (files: ReadonlyMap<string, string>): string[] =>
  [...files.values()].map((v) => v.split(' ')[0]!)

describe.skipIf(!POSIX)('hard-linked files are judged by the name that reaches them', () => {
  test('init lists both root config files as kept and every hard-linked leftover', async () => {
    const tree = build()
    const outside = view(tree.outside)
    const result = await run(tree, 'init', ...HARNESS)
    expect(result.exitCode).toBe(0)
    for (const name of ['CLAUDE.md', 'AGENTS.md']) {
      expect(result.stdout).toContain(`${name}  (${OTHER_LINK}: --remove-opsx keeps it)`)
    }
    for (const path of [EXPLORE, APPLY, KIMI_APPLY]) expect(result.stdout).toContain(`  ${path}\n`)
    expect(result.stdout).toContain('Migrated 1 skill: .kimi → .kimi-code')
    expect(view(tree.outside)).toEqual(outside)
  })

  test('init --remove-opsx deletes the leftover names in the project and keeps both blocks', async () => {
    const tree = build()
    const outside = view(tree.outside)
    const claude = readFileSync(join(tree.dir, 'CLAUDE.md'))
    const agents = readFileSync(join(tree.dir, 'AGENTS.md'))
    const result = await run(tree, 'init', ...HARNESS, '--remove-opsx')
    expect(result.exitCode).toBe(0)
    for (const name of ['CLAUDE.md', 'AGENTS.md']) {
      expect(result.stdout).toContain(
        `Left ${name} unchanged: ${OTHER_LINK}. Remove the block by hand.`,
      )
    }
    expect(readFileSync(join(tree.dir, 'CLAUDE.md'))).toEqual(claude)
    expect(readFileSync(join(tree.dir, 'AGENTS.md'))).toEqual(agents)
    for (const path of [EXPLORE, APPLY, KIMI_EXPLORE, KIMI_APPLY]) {
      expect(existsSync(join(tree.dir, path)), path).toBe(false)
    }
    // Each file is still there under its other name, its bytes unchanged.
    expect(readFileSync(join(tree.dir, 'docs/apply.md'), 'utf8')).toBe(releasedOpsx(APPLY))
    expect(bytesOf(view(tree.outside))).toEqual(bytesOf(outside))
    expect(view(tree.outside).get('notes.md')).toBe(outside.get('notes.md'))
  })

  test('update and update --check change nothing on a set-up project', async () => {
    const tree = build()
    expect((await run(tree, 'init', ...HARNESS)).exitCode).toBe(0)
    const project = view(tree.dir)
    const outside = view(tree.outside)
    const update = await run(tree, 'update')
    expect(update.exitCode).toBe(0)
    expect(update.stdout).toContain('cospec update: everything up to date')
    const check = await run(tree, 'update', '--check')
    expect(check.exitCode).toBe(0)
    expect(check.stdout).toContain('cospec update --check: no drift')
    for (const out of [update.stdout, check.stdout]) {
      expect(out).toContain('Left 1 file in .kimi/ whose copy in .kimi-code/ is a link')
    }
    expect(view(tree.dir)).toEqual(project)
    expect(view(tree.outside)).toEqual(outside)
  })

  test('a generated file linked to an outside file is refused, though the file has a name inside', async () => {
    const env = oracleEnv(mkTempRepo())
    const dir = mkTempRepo({ git: true })
    const outside = mkTempRepo()
    const mise = put(join(outside, 'mise.toml'), '[tools]\nbun = "1"\n')
    hardLink(mise, join(dir, 'docs/mise.toml'))
    symlinkSync(mise, join(dir, 'mise.toml'))
    const result = await cospec(['init', '--harness', 'none', '--gate', '--yes', '--json'], {
      cwd: dir,
      env,
    })
    expect(result.exitCode).toBe(1)
    const failed = (JSON.parse(result.stdout) as { failed: { path: string; error: string }[] })
      .failed
    expect(failed).toContainEqual({
      path: 'mise.toml',
      error: 'refused: mise.toml resolves outside the project',
    })
    expect(readFileSync(mise, 'utf8')).toBe('[tools]\nbun = "1"\n')
  })

  test('a legacy copy its destination links to stays, though it has another hard link', async () => {
    const env = oracleEnv(mkTempRepo())
    const dir = mkTempRepo({ git: true })
    const copy = '.kimi/skills/openspec-explore/SKILL.md'
    hardLink(put(join(dir, 'docs/explore.md'), releasedOpsx(EXPLORE)), join(dir, copy))
    symlinkSync('.kimi', join(dir, '.kimi-code'))
    const result = await cospec(
      ['init', '--harness', 'kimi', '--no-gate', '--remove-opsx', '--json'],
      {
        cwd: dir,
        env,
      },
    )
    expect(result.exitCode).toBe(0)
    expect(readFileSync(join(dir, copy), 'utf8')).toBe(releasedOpsx(EXPLORE))
    const opsx = (
      JSON.parse(result.stdout) as { opsx: { kept: { path: string; reason: string }[] } }
    ).opsx
    expect(opsx.kept).toContainEqual(expect.objectContaining({ path: copy, reason: 'link-target' }))
  })

  test('doctor reports the leftovers and both kept blocks, and writes nothing', async () => {
    const tree = build()
    expect((await run(tree, 'init', ...HARNESS)).exitCode).toBe(0)
    const project = view(tree.dir)
    const outside = view(tree.outside)
    const doctor = await run(tree, 'doctor')
    expect(doctor.exitCode).toBe(0)
    for (const name of ['CLAUDE.md', 'AGENTS.md']) {
      expect(doctor.stdout).toContain(
        `opsx-leftover-kept: leftover openspec marker block in ${name}, which has another hard link that may be outside the project`,
      )
    }
    expect(doctor.stdout).toContain('0 error(s), 7 warning(s), 0 info')
    expect(view(tree.dir)).toEqual(project)
    expect(view(tree.outside)).toEqual(outside)
  })
})

/** Run `body` with `dirs` made search-only (mode 311), opened again after. */
async function locked(dirs: string[], body: () => Promise<void>): Promise<void> {
  for (const dir of dirs) chmodSync(dir, 0o311)
  try {
    await body()
  } finally {
    for (const dir of dirs) chmodSync(dir, 0o755)
  }
}

// The confirmation's three reproductions, here and in the next block. Each outcome is the one the
// floor (333bbcc) reaches on the same tree: the helper must not fail where the runtime's own call
// did not, nor change an answer the runtime gave right.
const SKILL = '.claude/skills/cospec-explore/SKILL.md'

/**
 * A set-up project whose generated explore skill is an older, unedited cospec output, reached
 * through a link (`linkText`) into `store/`; the file there has a second link in `docs/`.
 */
async function staleSkillLinkedIntoStore(linkText = '../../../store/explore.md'): Promise<{
  dir: string
  env: Record<string, string>
}> {
  const env = oracleEnv(mkTempRepo())
  const dir = mkTempRepo({ git: true })
  expect(
    (await cospec(['init', '--harness', 'claude', '--no-gate'], { cwd: dir, env })).exitCode,
  ).toBe(0)
  const text = readFileSync(join(dir, SKILL), 'utf8')
  const end = text.indexOf('\n---\n', 4) + 5
  const body = `${text.slice(end)}\nAn older release line.\n`
  const head = text
    .slice(0, end)
    .replace(/contentHash: \S+/, `contentHash: ${computeContentHash(body)}`)
  const store = join(dir, 'store', 'explore.md')
  mkdirSync(dirname(store), { recursive: true })
  writeFileSync(store, `${head}${body}`)
  hardLink(store, join(dir, 'docs', 'explore.md'))
  unlinkSync(join(dir, SKILL))
  symlinkSync(linkText, join(dir, SKILL))
  return { dir, env }
}

describe.skipIf(!CAN_LOCK)(
  'a hard-linked file in a folder the process may search but not read',
  () => {
    test('update --dry-run, doctor and update treat a stale skill linked there as inside', async () => {
      const { dir, env } = await staleSkillLinkedIntoStore()
      await locked([join(dir, 'store')], async () => {
        const plan = await cospec(['update', '--dry-run'], { cwd: dir, env })
        expect(plan.exitCode).toBe(0)
        expect(plan.stdout).toContain(`  update  ${SKILL}  (claude: canon-drift)`)
        expect(plan.stdout).not.toContain('refused')
        const doctor = await cospec(['doctor'], { cwd: dir, env })
        expect(doctor.exitCode).toBe(0)
        expect(doctor.stdout).toContain(
          `WARNING  drift: ${SKILL} is out of date with canon (updated)`,
        )
        expect(doctor.stdout).toContain('0 error(s), 1 warning(s), 0 info')
        const update = await cospec(['update'], { cwd: dir, env })
        expect(update.exitCode).toBe(0)
        expect(update.stdout).toContain(`  updated  ${SKILL}`)
        expect(update.stdout).not.toContain('refused')
      })
    })

    test('init --json writes the stale skill linked there and fails nothing', async () => {
      const { dir, env } = await staleSkillLinkedIntoStore()
      await locked([join(dir, 'store')], async () => {
        const init = await cospec(['init', '--harness', 'claude', '--no-gate', '--json'], {
          cwd: dir,
          env,
        })
        expect(init.exitCode).toBe(0)
        const doc = JSON.parse(init.stdout) as {
          files: { path: string; outcome: string }[]
          failed: unknown[]
        }
        expect(doc.failed).toEqual([])
        expect(doc.files).toContainEqual({ path: SKILL, outcome: 'updated' })
      })
    })

    test('a CLAUDE.md linked there, with a second link, is listed as kept, and doctor warns', async () => {
      const env = oracleEnv(mkTempRepo())
      const dir = mkTempRepo({ git: true })
      const file = put(join(dir, 'cfg', 'CLAUDE.md'), `# Mine\n\n${releasedBlock()}\n`)
      hardLink(file, join(dir, 'docs', 'notes.md'))
      symlinkSync('cfg/CLAUDE.md', join(dir, 'CLAUDE.md'))
      await locked([join(dir, 'cfg')], async () => {
        const init = await cospec(['init', '--harness', 'claude', '--no-gate'], { cwd: dir, env })
        expect(init.exitCode).toBe(0)
        expect(init.stdout).toContain(`  CLAUDE.md  (${OTHER_LINK}: --remove-opsx keeps it)\n`)
        const doctor = await cospec(['doctor'], { cwd: dir, env })
        expect(doctor.exitCode).toBe(0)
        expect(doctor.stdout).toContain(
          'WARNING  opsx-leftover-kept: leftover openspec marker block in CLAUDE.md, which has another hard link that may be outside the project',
        )
      })
      expect(readFileSync(file, 'utf8')).toBe(`# Mine\n\n${releasedBlock()}\n`)
    })

    test('init migrates around a legacy copy of two links there, and reports the folder', async () => {
      const env = oracleEnv(mkTempRepo())
      const dir = mkTempRepo({ git: true })
      const copy = put(join(dir, KIMI_EXPLORE), releasedOpsx(EXPLORE))
      hardLink(copy, join(dir, 'docs', 'explore.md'))
      put(join(dir, '.kimi-code/skills/openspec-explore/SKILL.md'), releasedOpsx(EXPLORE))
      const folder = join(realpathSync(dir), '.kimi/skills/openspec-explore')
      await locked([dirname(copy)], async () => {
        const init = await cospec(['init', '--harness', 'kimi', '--no-gate'], { cwd: dir, env })
        expect(init.exitCode).toBe(1)
        expect(init.stderr).toBe('')
        expect(init.stdout).toContain('Migrated 1 skill: .kimi → .kimi-code')
        expect(init.stdout).toContain(
          `  .kimi/skills/openspec-explore  EACCES: permission denied, scandir '${folder}'`,
        )
        expect(init.stdout).toContain('  .kimi-code/skills/openspec-explore/SKILL.md\n')
      })
      const skills = readdirSync(join(dir, '.kimi-code', 'skills')).filter((s) =>
        s.startsWith('cospec-'),
      )
      expect(skills).toHaveLength(12)
    })
  },
)

// The second confirmation's reproduction: the helper's own check once built a link's folder joined
// with its whole relative text, past macOS's 1023 bytes, and its `ENAMETOOLONG` (a `code`, no
// `syscall`) escaped it. The floor (333bbcc) reaches each outcome below on the same tree.
describe.skipIf(!POSIX)(
  'a link whose text, joined whole to its folder, is longer than a path may be',
  () => {
    const LONG = `../../../${'./'.repeat(480)}store/explore.md`

    test('update --dry-run, doctor and update treat a stale skill linked so as inside', async () => {
      const { dir, env } = await staleSkillLinkedIntoStore(LONG)
      expect(`${realpathSync(dirname(join(dir, SKILL)))}/${LONG}`.length).toBeGreaterThan(1023)
      const plan = await cospec(['update', '--dry-run'], { cwd: dir, env })
      expect(plan.stderr).toBe('')
      expect(plan.exitCode).toBe(0)
      expect(plan.stdout).toContain(`  update  ${SKILL}  (claude: canon-drift)`)
      const doctor = await cospec(['doctor'], { cwd: dir, env })
      expect(doctor.exitCode).toBe(0)
      expect(doctor.stdout).toContain(
        `WARNING  drift: ${SKILL} is out of date with canon (updated)`,
      )
      expect(doctor.stdout).toContain('0 error(s), 1 warning(s), 0 info')
      const update = await cospec(['update'], { cwd: dir, env })
      expect(update.stderr).toBe('')
      expect(update.exitCode).toBe(0)
      expect(update.stdout).toContain(`  updated  ${SKILL}`)
    })

    test('init --json writes the stale skill linked so and fails nothing', async () => {
      const { dir, env } = await staleSkillLinkedIntoStore(LONG)
      const init = await cospec(['init', '--harness', 'claude', '--no-gate', '--json'], {
        cwd: dir,
        env,
      })
      expect(init.exitCode).toBe(0)
      const doc = JSON.parse(init.stdout) as {
        files: { path: string; outcome: string }[]
        failed: unknown[]
      }
      expect(doc.failed).toEqual([])
      expect(doc.files).toContainEqual({ path: SKILL, outcome: 'updated' })
    })
  },
)

describe.skipIf(!POSIX || !CASELESS)(
  'a link spelled in another case than the entry on disk',
  () => {
    test('sync-specs: a link spelled `CONFIG.YAML` to a hard-linked config.yaml stays in the tree', async () => {
      const dir = mkTempRepo({ git: true })
      const change = R7_ADDED_NEW.build(dir)
      const config = put(join(dir, 'openspec', 'config.yaml'), 'schema: feat\n')
      hardLink(config, join(dir, 'docs', 'config.yaml'))
      mkdirSync(join(dir, 'openspec', 'specs', 'widgets'), { recursive: true })
      symlinkSync('../../CONFIG.YAML', join(dir, 'openspec', 'specs', 'widgets', 'notes.md'))
      const sync = await cospec(['sync-specs', change], { cwd: dir, env: oracleEnv(dir) })
      expect(sync.stderr).toBe('')
      expect(sync.exitCode).toBe(0)
      expect(sync.stdout).toContain('Synced:   openspec/specs/widgets/spec.md (written)\n')
    })

    test('a legacy destination linked to its copy as `skill.md` is that copy: init keeps it', async () => {
      const env = oracleEnv(mkTempRepo())
      const dir = mkTempRepo({ git: true })
      const copy = put(join(dir, KIMI_EXPLORE), releasedOpsx(EXPLORE))
      hardLink(copy, join(dir, 'docs', 'explore.md'))
      mkdirSync(join(dir, '.kimi-code', 'skills', 'openspec-explore'), { recursive: true })
      symlinkSync(
        '../../../.kimi/skills/openspec-explore/skill.md',
        join(dir, '.kimi-code', 'skills', 'openspec-explore', 'SKILL.md'),
      )
      const init = await cospec(['init', '--harness', 'kimi', '--no-gate'], { cwd: dir, env })
      expect(init.exitCode).toBe(0)
      expect(init.stdout).toContain(
        'Found 1 openspec (opsx) file(s) that a link on their new path leads to; --remove-opsx keeps them:\n',
      )
      expect(init.stdout).toContain(
        `  ${KIMI_EXPLORE}  (the link .kimi-code/skills/openspec-explore/SKILL.md leads to it)\n`,
      )
      expect(readFileSync(copy, 'utf8')).toBe(releasedOpsx(EXPLORE))
    })
  },
)

// The third confirmation's reproductions: a link spelling the file's name under a folding the
// volume opens and JavaScript's lower case does not model. The floor (333bbcc) reaches each
// outcome below on the same tree, at rest.
describe.skipIf(!POSIX || !FOLDS)(
  'a link spelled under a folding JavaScript does not model',
  () => {
    test('sync-specs: a link spelled `con\ufb01g.yaml` to a hard-linked config.yaml stays in the tree', async () => {
      const dir = mkTempRepo({ git: true })
      const change = R7_ADDED_NEW.build(dir)
      const config = put(join(dir, 'openspec', 'config.yaml'), 'schema: feat\n')
      hardLink(config, join(dir, 'docs', 'config.yaml'))
      mkdirSync(join(dir, 'openspec', 'specs', 'widgets'), { recursive: true })
      symlinkSync('../../con\ufb01g.yaml', join(dir, 'openspec', 'specs', 'widgets', 'notes.md'))
      const sync = await cospec(['sync-specs', change], { cwd: dir, env: oracleEnv(dir) })
      expect(sync.stderr).toBe('')
      expect(sync.exitCode).toBe(0)
      expect(sync.stdout).toContain('Synced:   openspec/specs/widgets/spec.md (written)\n')
    })

    test('a legacy destination linked to its copy as `\u017fKILL.md` is that copy: init keeps it', async () => {
      const env = oracleEnv(mkTempRepo())
      const dir = mkTempRepo({ git: true })
      const copy = put(join(dir, KIMI_EXPLORE), releasedOpsx(EXPLORE))
      hardLink(copy, join(dir, 'docs', 'explore.md'))
      mkdirSync(join(dir, '.kimi-code', 'skills', 'openspec-explore'), { recursive: true })
      symlinkSync(
        '../../../.kimi/skills/openspec-explore/\u017fKILL.md',
        join(dir, '.kimi-code', 'skills', 'openspec-explore', 'SKILL.md'),
      )
      const init = await cospec(['init', '--harness', 'kimi', '--no-gate'], { cwd: dir, env })
      expect(init.exitCode).toBe(0)
      expect(init.stdout).toContain(
        'Found 1 openspec (opsx) file(s) that a link on their new path leads to; --remove-opsx keeps them:\n',
      )
      expect(init.stdout).toContain(
        `  ${KIMI_EXPLORE}  (the link .kimi-code/skills/openspec-explore/SKILL.md leads to it)\n`,
      )
      expect(readFileSync(copy, 'utf8')).toBe(releasedOpsx(EXPLORE))
    })
  },
)
