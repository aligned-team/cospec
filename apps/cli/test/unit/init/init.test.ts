import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { run as initRun } from '../../../src/commands/init.ts'
import { releasedOpsx, stampedAs, tryCorpusFile } from '../../fixtures/released-leftovers.ts'
import { captureAsync, cleanup, ctx, makeRepo } from './helpers.ts'

function runInit(dir: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  return captureAsync(() => initRun(ctx(dir, args)))
}

describe('cospec init (DESIGN §2.1)', () => {
  let dir: string
  beforeEach(() => {
    dir = makeRepo()
  })
  afterEach(() => {
    cleanup(dir)
  })

  test('state A (fresh): scaffolds openspec, config schema:feat, and gate on by default', async () => {
    const { code } = await runInit(dir, ['--harness', 'claude', '--yes'])
    expect(code).toBe(0)
    expect(existsSync(join(dir, 'openspec/changes/archive'))).toBe(true)
    expect(existsSync(join(dir, 'openspec/specs'))).toBe(true)
    const config = readFileSync(join(dir, 'openspec/config.yaml'), 'utf8')
    expect(config).toContain('schema: feat')
    expect(config).not.toContain('defaultSchema')
    // gate defaults on for fresh repos
    expect(existsSync(join(dir, 'hk.pkl'))).toBe(true)
    expect(existsSync(join(dir, 'commitlint.config.mjs'))).toBe(true)
    expect(existsSync(join(dir, 'mise.toml'))).toBe(true)
  })

  test('state B (package.json, no openspec): gate off by default', async () => {
    writeFileSync(join(dir, 'package.json'), '{"name":"x"}\n')
    const { code } = await runInit(dir, ['--harness', 'none'])
    expect(code).toBe(0)
    expect(existsSync(join(dir, 'openspec/schemas/feat/schema.yaml'))).toBe(true)
    expect(existsSync(join(dir, 'hk.pkl'))).toBe(false)
  })

  test('state B with --gate: writes absent gate files but never overwrites an existing one', async () => {
    writeFileSync(join(dir, 'package.json'), '{"name":"x"}\n')
    writeFileSync(join(dir, 'hk.pkl'), 'MY OWN HK\n')
    const { code, out } = await runInit(dir, ['--harness', 'none', '--gate'])
    expect(code).toBe(0)
    // Existing hk.pkl untouched; snippet printed instead.
    expect(readFileSync(join(dir, 'hk.pkl'), 'utf8')).toBe('MY OWN HK\n')
    expect(out).toContain('hk.pkl already exists')
    // Absent gate files are written.
    expect(existsSync(join(dir, 'commitlint.config.mjs'))).toBe(true)
  })

  test('state B with --gate: additively merges the gate into an existing mise.toml, idempotently', async () => {
    writeFileSync(join(dir, 'package.json'), '{"name":"x"}\n')
    // The documented install-flow mise.toml (the `oops` shape): a cospec pin,
    // experimental flag, and a top-level bare key. Zero conflicts.
    writeFileSync(
      join(dir, 'mise.toml'),
      'monorepo_root = true\n\n[settings]\nexperimental = true\n\n[tools]\n"github:aligned-team/cospec" = "0.5.0"\n',
    )
    const { code } = await runInit(dir, ['--harness', 'none', '--gate'])
    expect(code).toBe(0)
    const merged = readFileSync(join(dir, 'mise.toml'), 'utf8')
    // Gate content merged in.
    expect(merged).toContain('lockfile = true')
    expect(merged).toContain('[hooks]')
    expect(merged).toContain('[tasks."cospec:apply"]')
    // User content survives; no duplicate cospec pin.
    expect(merged).toContain('monorepo_root = true')
    expect(merged).toContain('"github:aligned-team/cospec" = "0.5.0"')
    expect(merged).not.toContain('"npm:@aligned-team/cospec"')
    // Second init reports mise status `unchanged` and leaves the file identical.
    const { out } = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'none', '--gate'], true)),
    )
    const json = JSON.parse(out) as { gate: { mise: { status: string } } }
    expect(json.gate.mise.status).toBe('unchanged')
    expect(readFileSync(join(dir, 'mise.toml'), 'utf8')).toBe(merged)
  })

  test('config.yaml is written only when absent (never modified)', async () => {
    mkdirSync(join(dir, 'openspec'), { recursive: true })
    writeFileSync(join(dir, 'openspec/config.yaml'), 'schema: custom-thing\n')
    await runInit(dir, ['--harness', 'none'])
    expect(readFileSync(join(dir, 'openspec/config.yaml'), 'utf8')).toBe('schema: custom-thing\n')
  })

  test('claude harness additively merges the permission into settings.json', async () => {
    mkdirSync(join(dir, '.claude'), { recursive: true })
    writeFileSync(
      join(dir, '.claude/settings.json'),
      JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }, null, 2),
    )
    await runInit(dir, ['--harness', 'claude', '--yes'])
    const settings = JSON.parse(readFileSync(join(dir, '.claude/settings.json'), 'utf8')) as {
      permissions: { allow: string[] }
    }
    expect(settings.permissions.allow).toContain('Bash(ls)')
    expect(settings.permissions.allow).toContain('Bash(cospec *)')
  })

  test('invalid --harness exits 1 with the valid-values message', async () => {
    const { code, err } = await runInit(dir, ['--harness', 'bogus'])
    expect(code).toBe(1)
    expect(err).toContain('invalid --harness')
  })

  test('state B/C with no harness and no flag exits 1', async () => {
    writeFileSync(join(dir, 'package.json'), '{}')
    const { code, err } = await runInit(dir, [])
    expect(code).toBe(1)
    expect(err).toContain('no harness detected')
  })

  test('opsx files are listed but not removed without --remove-opsx', async () => {
    plantOpsx(dir)
    const { out } = await runInit(dir, ['--harness', 'claude'])
    expect(out).toContain('leftover openspec (opsx)')
    expect(existsSync(join(dir, '.claude/skills/openspec-apply-change/SKILL.md'))).toBe(true)
    expect(existsSync(join(dir, '.agents/skills/openspec-propose/SKILL.md'))).toBe(true)
  })

  test('--remove-opsx deletes provably openspec-generated files and prunes empty dirs', async () => {
    plantOpsx(dir)
    const { out } = await runInit(dir, ['--harness', 'claude', '--remove-opsx'])
    expect(out).toContain('Removed')
    expect(existsSync(join(dir, '.claude/skills/openspec-apply-change/SKILL.md'))).toBe(false)
    expect(existsSync(join(dir, '.claude/skills/openspec-apply-change'))).toBe(false)
    // cospec's own files survive.
    expect(existsSync(join(dir, '.claude/skills/cospec-propose/SKILL.md'))).toBe(true)
  })

  test('a `.agents/skills/` leftover is found and removed (openspec ≥1.8 Codex root)', async () => {
    plantOpsx(dir)
    const { out } = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'claude', '--remove-opsx', '--yes'], true)),
    )
    const json = JSON.parse(out) as { opsx: { found: string[]; removed: boolean } }
    expect(json.opsx.found).toContain('.agents/skills/openspec-propose/SKILL.md')
    expect(existsSync(join(dir, '.agents/skills/openspec-propose/SKILL.md'))).toBe(false)
    expect(existsSync(join(dir, '.agents/skills/openspec-propose'))).toBe(false)
  })

  test('a `.agents/skills/` file cospec or a third party wrote is never removed', async () => {
    // `.agents/` is a shared root: other tools and the user live there too. Only
    // openspec provenance may be deleted — cospec's own stamp and no stamp at all
    // must both survive `--remove-opsx`.
    const mine = join(dir, '.agents/skills/cospec-propose')
    mkdirSync(mine, { recursive: true })
    writeFileSync(
      join(mine, 'SKILL.md'),
      '---\nname: cospec-propose\nmetadata:\n  author: cospec\n  generatedBy: "cospec@0.5.3"\n---\nbody\n',
    )
    const theirs = join(dir, '.agents/skills/team-runbook')
    mkdirSync(theirs, { recursive: true })
    writeFileSync(join(theirs, 'SKILL.md'), '---\nname: team-runbook\n---\nhand-written\n')

    const { out } = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'claude', '--remove-opsx', '--yes'], true)),
    )
    const json = JSON.parse(out) as { opsx: { found: string[] } }
    expect(json.opsx.found).toEqual([])
    expect(existsSync(join(mine, 'SKILL.md'))).toBe(true)
    expect(existsSync(join(theirs, 'SKILL.md'))).toBe(true)
  })

  test('user-authored path-matching files are never removed (provenance-only)', async () => {
    // Plant files whose only "opsx-ness" is the path/name convention, with no
    // openspec provenance frontmatter — a user's personal notes (finding repro).
    const cmdDir = join(dir, '.opencode/commands/opsx')
    mkdirSync(cmdDir, { recursive: true })
    writeFileSync(
      join(cmdDir, 'mynotes.md'),
      '# my personal opsx notes\n\nnot generated by anyone\n',
    )
    writeFileSync(
      join(dir, '.opencode/opsx-helper.md'),
      '---\nname: My Helper\n---\nplain content\n',
    )
    // A genuine opsx command file (name: 'OPSX: …') must still be detected/removed.
    const realDir = join(dir, '.claude/commands/opsx')
    mkdirSync(realDir, { recursive: true })
    writeFileSync(join(realDir, 'apply.md'), releasedOpsx('.claude/commands/opsx/apply.md'))

    const { out } = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'opencode', '--remove-opsx', '--yes'], true)),
    )
    const json = JSON.parse(out) as { opsx: { found: string[]; removed: boolean } }
    // User files survive and were never even reported.
    expect(existsSync(join(cmdDir, 'mynotes.md'))).toBe(true)
    expect(existsSync(join(dir, '.opencode/opsx-helper.md'))).toBe(true)
    expect(json.opsx.found).not.toContain('.opencode/commands/opsx/mynotes.md')
    expect(json.opsx.found).not.toContain('.opencode/opsx-helper.md')
    // The genuine opsx command file was removed.
    expect(json.opsx.found).toContain('.claude/commands/opsx/apply.md')
    expect(existsSync(join(realDir, 'apply.md'))).toBe(false)
  })

  test('a symlinked .claude scan root pointing outside the project is never read or removed', async () => {
    // Mimic the repro: proj/.claude -> ../shared-claude, a directory outside this
    // project holding a *real* openspec-authored leftover belonging to a different
    // project (or a dotfiles-style shared checkout).
    const outside = makeRepo()
    try {
      const realLeftover = join(outside, 'commands/opsx/apply.md')
      mkdirSync(join(outside, 'commands/opsx'), { recursive: true })
      writeFileSync(realLeftover, releasedOpsx('.claude/commands/opsx/apply.md'))
      symlinkSync(outside, join(dir, '.claude'))

      const { out } = await captureAsync(() =>
        initRun(ctx(dir, ['--harness', 'none', '--no-gate', '--remove-opsx', '--yes'], true)),
      )
      const json = JSON.parse(out) as { opsx: { found: string[]; removed: boolean } }
      // Never listed (so never a candidate for removal either).
      expect(json.opsx.found).toEqual([])
      expect(json.opsx.removed).toBe(false)
      // The file outside the project is untouched by --remove-opsx.
      expect(existsSync(realLeftover)).toBe(true)
    } finally {
      cleanup(outside)
    }
  })

  test('a symlinked .agents/skills pointing outside the project is never read via the explicit shared-skill walk', async () => {
    // `.agents` itself is a REAL directory here — only `skills` underneath is the
    // symlink — so this targets the explicit `walk(OPSX_SHARED_SKILL_ROOT)` call
    // specifically, not the ordinary per-child Dirent skip that already protects a
    // symlinked child encountered while walking `.agents` itself.
    const outside = makeRepo()
    try {
      const skillFile = join(outside, 'openspec-propose/SKILL.md')
      mkdirSync(join(outside, 'openspec-propose'), { recursive: true })
      writeFileSync(
        skillFile,
        stampedAs(releasedOpsx('.agents/skills/openspec-propose/SKILL.md'), '1.13.1'),
      )
      mkdirSync(join(dir, '.agents'), { recursive: true })
      symlinkSync(outside, join(dir, '.agents/skills'))

      const { out } = await captureAsync(() =>
        initRun(ctx(dir, ['--harness', 'none', '--no-gate', '--remove-opsx', '--yes'], true)),
      )
      const json = JSON.parse(out) as { opsx: { found: string[]; removed: boolean } }
      expect(json.opsx.found).toEqual([])
      expect(json.opsx.removed).toBe(false)
      expect(existsSync(skillFile)).toBe(true)
    } finally {
      cleanup(outside)
    }
  })

  // The stamp is another release's: a leftover from any release is a leftover.
  const OPENSPEC_SKILL = stampedAs(
    releasedOpsx('.claude/skills/openspec-propose/SKILL.md'),
    '1.3.1',
  )
  const OPENSPEC_CODEX_SKILL = stampedAs(
    releasedOpsx('.agents/skills/openspec-propose/SKILL.md'),
    '1.3.1',
  )

  const removeOpsx = async (
    dir: string,
  ): Promise<{ opsx: { found: string[]; removed: boolean } }> =>
    JSON.parse(
      (
        await captureAsync(() =>
          initRun(ctx(dir, ['--harness', 'claude', '--no-gate', '--remove-opsx', '--yes'], true)),
        )
      ).out,
    ) as { opsx: { found: string[]; removed: boolean } }

  test('a symlinked .agents/skills resolving into a nested worktree never deletes its files', async () => {
    const skill = join(dir, '.claude/worktrees/feat/.agents/skills/openspec-propose/SKILL.md')
    mkdirSync(join(skill, '..'), { recursive: true })
    writeFileSync(skill, OPENSPEC_CODEX_SKILL)
    // `git worktree add` writes `.git` as a file, a gitdir pointer.
    writeFileSync(join(dir, '.claude/worktrees/feat/.git'), 'gitdir: /elsewhere/.git/worktrees/f\n')
    mkdirSync(join(dir, '.agents'), { recursive: true })
    symlinkSync(join(dir, '.claude/worktrees/feat/.agents/skills'), join(dir, '.agents/skills'))

    const json = await removeOpsx(dir)
    expect(json.opsx.found).toEqual([])
    expect(json.opsx.removed).toBe(false)
    expect(existsSync(skill)).toBe(true)
  })

  test('an embedded clone at .claude is never scanned or deleted from', async () => {
    const skill = join(dir, '.claude/skills/openspec-propose/SKILL.md')
    mkdirSync(join(skill, '..'), { recursive: true })
    mkdirSync(join(dir, '.claude/.git'), { recursive: true })
    writeFileSync(skill, OPENSPEC_SKILL)

    const json = await removeOpsx(dir)
    expect(json.opsx.found).toEqual([])
    expect(json.opsx.removed).toBe(false)
    expect(existsSync(skill)).toBe(true)
  })

  test('a bare `init --yes` (no --remove-opsx) never deletes unmarked user files', async () => {
    const cmdDir = join(dir, '.opencode/commands/opsx')
    mkdirSync(cmdDir, { recursive: true })
    writeFileSync(join(cmdDir, 'mynotes.md'), '# personal notes, no provenance\n')
    await runInit(dir, ['--harness', 'opencode', '--yes'])
    expect(existsSync(join(cmdDir, 'mynotes.md'))).toBe(true)
  })

  test('a second init leaves the tree unchanged (idempotent)', async () => {
    await runInit(dir, ['--harness', 'claude', '--yes'])
    const { code, out } = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'claude', '--yes'], true)),
    )
    expect(code).toBe(0)
    const json = JSON.parse(out) as { files: { outcome: string }[] }
    expect(json.files.every((f) => f.outcome === 'unchanged')).toBe(true)
  })

  test('--json reports state, harnesses, and per-file outcomes', async () => {
    const { out } = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'claude,codex', '--yes'], true)),
    )
    const json = JSON.parse(out) as {
      state: string
      harnesses: string[]
      config: { written: boolean }
    }
    expect(json.state).toBe('A')
    expect(json.harnesses).toEqual(['claude', 'codex'])
    expect(json.config.written).toBe(true)
  })

  test('state C re-init resyncs an already-adopted gate with no --gate flag', async () => {
    mkdirSync(join(dir, 'openspec'), { recursive: true })
    writeFileSync(
      join(dir, 'mise.toml'),
      '[tools]\n"npm:@aligned-team/cospec" = "0.5.1"\n\n[tasks."cospec:apply"]\nrun = "cospec apply"\n',
    )
    const { code, out } = await runInit(dir, ['--harness', 'none'])
    expect(code).toBe(0)
    // Gate ran: hk.pkl/commitlint written fresh, mise.toml merge is idempotent.
    expect(existsSync(join(dir, 'hk.pkl'))).toBe(true)
    expect(existsSync(join(dir, 'commitlint.config.mjs'))).toBe(true)
    expect(out).not.toContain('no commit gate configured')

    const { out: jsonOut } = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'none'], true)),
    )
    const json = JSON.parse(jsonOut) as { gate: { mise: { status: string } } | null }
    expect(json.gate).not.toBeNull()
    expect(['merged', 'unchanged']).toContain(json.gate!.mise.status)
  })

  test('state C re-init with no adopted gate prints a hint and touches nothing gate-related', async () => {
    mkdirSync(join(dir, 'openspec'), { recursive: true })
    writeFileSync(join(dir, 'mise.toml'), '[tools]\nbun = "1.3.0"\n')
    const before = readFileSync(join(dir, 'mise.toml'), 'utf8')
    const { code, out } = await runInit(dir, ['--harness', 'none'])
    expect(code).toBe(0)
    expect(out).toContain(
      "Gate: no commit gate configured. Run 'cospec init --gate' to add it (merges into your mise.toml).",
    )
    expect(readFileSync(join(dir, 'mise.toml'), 'utf8')).toBe(before)
    expect(existsSync(join(dir, 'hk.pkl'))).toBe(false)
    expect(existsSync(join(dir, 'commitlint.config.mjs'))).toBe(false)

    const { out: jsonOut } = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'none'], true)),
    )
    const json = JSON.parse(jsonOut) as { gate: unknown }
    expect(json.gate).toBeNull()
  })

  test('exists-but-empty mise.toml + --gate: template written and reported as a write', async () => {
    writeFileSync(join(dir, 'package.json'), '{"name":"x"}\n')
    writeFileSync(join(dir, 'mise.toml'), '')
    const { code, out } = await runInit(dir, ['--harness', 'none', '--gate'])
    expect(code).toBe(0)
    expect(readFileSync(join(dir, 'mise.toml'), 'utf8').length).toBeGreaterThan(0)
    expect(out).toContain('Gate:    wrote')
    expect(out).toContain('mise.toml')
  })

  test('exists-but-empty mise.toml + --gate: --json gate.written lists mise.toml', async () => {
    const dir2 = makeRepo()
    try {
      writeFileSync(join(dir2, 'package.json'), '{"name":"x"}\n')
      writeFileSync(join(dir2, 'mise.toml'), '')
      const { out } = await captureAsync(() =>
        initRun(ctx(dir2, ['--harness', 'none', '--gate'], true)),
      )
      const json = JSON.parse(out) as { gate: { written: string[] } }
      expect(json.gate.written).toContain('mise.toml')
    } finally {
      cleanup(dir2)
    }
  })

  test('cospec init help: exit 1, no ./help directory created, no other write', async () => {
    const before = existsSync(join(dir, 'openspec'))
    const { code, err } = await runInit(dir, ['help'])
    expect(code).toBe(1)
    expect(err).toContain('--help')
    expect(existsSync(join(dir, 'help'))).toBe(false)
    expect(existsSync(join(dir, 'openspec'))).toBe(before)
  })
})

// The `generatedBy` stamps below are deliberately two different openspec versions,
// neither tied to cospec's pin: detection is by SHAPE (`author: openspec` + a bare
// semver), so a leftover from any openspec release must be caught. Bumping the pin
// must never require touching these literals. The bytes are the pinned binary's own
// skills (`released-leftovers.ts`), stamped as those releases stamped them.
function plantOpsx(dir: string): void {
  const skill = join(dir, '.claude/skills/openspec-apply-change')
  mkdirSync(skill, { recursive: true })
  writeFileSync(
    join(skill, 'SKILL.md'),
    stampedAs(releasedOpsx('.claude/skills/openspec-apply-change/SKILL.md'), '1.5.0'),
  )
  // openspec ≥1.8.0 writes its Codex skills to the shared `.agents/skills/` root
  // instead of `.codex/`, so a modern install leaves nothing under `.codex`.
  const shared = join(dir, '.agents/skills/openspec-propose')
  mkdirSync(shared, { recursive: true })
  writeFileSync(
    join(shared, 'SKILL.md'),
    stampedAs(releasedOpsx('.agents/skills/openspec-propose/SKILL.md'), '1.11.0'),
  )
}

describe('the opsx leftover scan under .github (the github-copilot row)', () => {
  let dir: string
  beforeEach(() => {
    dir = makeRepo()
  })
  afterEach(() => {
    cleanup(dir)
  })

  // The binary's own prompt (description-only frontmatter, then the root guard in the body) and
  // the pre-opsx one 0.23.0 wrote for Copilot, each as that release wrote it.
  const UPSTREAM_PROMPT = releasedOpsx('.github/prompts/opsx-propose.prompt.md')
  const LEGACY_PROMPT = tryCorpusFile('.github/prompts/openspec-proposal.prompt.md')!
  const USER_PROMPT = '---\ndescription: "Cut a release"\n---\n\nTag and push.\n'

  function plant(): void {
    mkdirSync(join(dir, '.github/prompts'), { recursive: true })
    writeFileSync(join(dir, '.github/prompts/opsx-propose.prompt.md'), UPSTREAM_PROMPT)
    writeFileSync(join(dir, '.github/prompts/openspec-proposal.prompt.md'), LEGACY_PROMPT)
    writeFileSync(join(dir, '.github/prompts/release.prompt.md'), USER_PROMPT)
    mkdirSync(join(dir, '.github/skills/openspec-propose'), { recursive: true })
    writeFileSync(
      join(dir, '.github/skills/openspec-propose/SKILL.md'),
      stampedAs(releasedOpsx('.claude/skills/openspec-propose/SKILL.md'), '1.13.1'),
    )
  }

  test('the opsx prompt, the pre-opsx prompt and the openspec skill are listed', async () => {
    plant()
    const { out } = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'claude', '--yes'], true)),
    )
    const json = JSON.parse(out) as { opsx: { found: string[] } }
    expect(json.opsx.found.toSorted()).toEqual([
      '.github/prompts/openspec-proposal.prompt.md',
      '.github/prompts/opsx-propose.prompt.md',
      '.github/skills/openspec-propose/SKILL.md',
    ])
  })

  test('--remove-opsx removes them, and a user prompt beside them stays', async () => {
    plant()
    const { out } = await captureAsync(() =>
      initRun(ctx(dir, ['--harness', 'claude', '--remove-opsx', '--yes'], true)),
    )
    const json = JSON.parse(out) as { opsx: { found: string[]; removed: boolean } }
    expect(json.opsx.removed).toBe(true)
    expect(existsSync(join(dir, '.github/prompts/opsx-propose.prompt.md'))).toBe(false)
    expect(existsSync(join(dir, '.github/prompts/openspec-proposal.prompt.md'))).toBe(false)
    expect(existsSync(join(dir, '.github/skills/openspec-propose'))).toBe(false)
    expect(readFileSync(join(dir, '.github/prompts/release.prompt.md'), 'utf8')).toBe(USER_PROMPT)
  })
})

const initJson = (d: string, args: string[]) => captureAsync(() => initRun(ctx(d, args, true)))

// A read of a managed or scanned file that fails for a permission or a path type is one file's
// failure listed by `init`, human and `--json`, and never ends the run or hides the other
// leftovers (unreadable-managed-files design D4, D8, D10).
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'cospec init lists a file it cannot read',
  () => {
    let dir: string
    const restore: (() => void)[] = []
    beforeEach(() => {
      dir = makeRepo()
    })
    afterEach(() => {
      for (const undo of restore.splice(0).toReversed()) undo()
      cleanup(dir)
    })
    const put = (rel: string, text: string): void => {
      mkdirSync(join(dir, rel, '..'), { recursive: true })
      writeFileSync(join(dir, rel), text)
    }
    const lock = (rel: string): void => {
      chmodSync(join(dir, rel), 0)
      restore.push(() => {
        if (existsSync(join(dir, rel))) chmodSync(join(dir, rel), 0o644)
      })
    }
    interface Doc {
      failed: { path: string; error: string }[]
      opsx: { found: unknown[]; removed: boolean }
    }

    // What the leftover scan cannot read is decided by edit-aware-leftover-cleanup's design U: a
    // candidate the scan before it read and ended the run on is listed and stops the project's
    // removals; a root config file or `openspec/AGENTS.md` macOS cannot take the real path of (mode
    // 000) is kept as unreadable, as that scan passed it over, and Linux lists it.
    const DARWIN = process.platform === 'darwin'
    const SKILL = '.claude/skills/openspec-explore/SKILL.md'
    const OTHER_SKILL = '.claude/skills/openspec-propose/SKILL.md'
    const COMMAND = '.claude/commands/opsx/explore.md'
    interface KeptDoc {
      opsx: { kept: { path: string; reason: string; error?: string }[] }
    }

    test('an unreadable leftover candidate is listed, kept out of opsx.found, and stops the project removals', async () => {
      put(SKILL, releasedOpsx(SKILL))
      put(OTHER_SKILL, releasedOpsx(OTHER_SKILL))
      put(COMMAND, releasedOpsx(COMMAND))
      lock(SKILL)
      const json = await initJson(dir, ['--harness', 'claude', '--no-gate', '--remove-opsx'])
      const doc = JSON.parse(json.out) as Doc
      expect(json.code).toBe(1)
      expect(doc.failed.map((f) => f.path)).toEqual([SKILL])
      expect(doc.failed[0]!.error).toStartWith('EACCES')
      expect(JSON.stringify(doc.opsx.found)).not.toContain('openspec-explore/SKILL.md')
      expect(doc.opsx.removed).toBe(false)
      expect(existsSync(join(dir, OTHER_SKILL))).toBe(true)
      expect(existsSync(join(dir, COMMAND))).toBe(true)
      // The scan stopped the removals, not a failed write: the receipt says which.
      const human = await runInit(dir, ['--harness', 'claude', '--no-gate', '--remove-opsx'])
      expect(human.out).toContain('Failed:')
      expect(human.out).toContain('Leftover cleanup skipped')
      expect(human.out).not.toContain('Cleanup skipped')
    })

    test('an unreadable openspec/AGENTS.md is kept or listed by platform, and the other leftovers go', async () => {
      put('openspec/AGENTS.md', '# agents\n')
      put(COMMAND, releasedOpsx(COMMAND))
      lock('openspec/AGENTS.md')
      const { code, out } = await initJson(dir, [
        '--harness',
        'claude',
        '--no-gate',
        '--remove-opsx',
      ])
      const doc = JSON.parse(out) as Doc & KeptDoc
      expect(code).toBe(DARWIN ? 0 : 1)
      expect(doc.failed.map((f) => f.path)).toEqual(DARWIN ? [] : ['openspec/AGENTS.md'])
      expect(doc.opsx.kept.filter((k) => k.path === 'openspec/AGENTS.md')).toEqual(
        DARWIN
          ? [
              expect.objectContaining({
                reason: 'unreadable',
                error: expect.stringMatching(/^EACCES/),
              }),
            ]
          : [],
      )
      expect(existsSync(join(dir, 'openspec/AGENTS.md'))).toBe(true)
      expect(existsSync(join(dir, COMMAND))).toBe(false)
    })

    test('an unreadable CLAUDE.md with an OpenSpec block is kept or listed by platform, never skipped', async () => {
      put('CLAUDE.md', '<!-- OPENSPEC:START -->\nx\n<!-- OPENSPEC:END -->\n')
      lock('CLAUDE.md')
      const { code, out } = await initJson(dir, ['--harness', 'claude', '--no-gate', '--yes'])
      const doc = JSON.parse(out) as Doc & KeptDoc
      expect(code).toBe(DARWIN ? 0 : 1)
      expect(doc.failed.map((f) => f.path)).toEqual(DARWIN ? [] : ['CLAUDE.md'])
      expect(doc.opsx.kept.filter((k) => k.path === 'CLAUDE.md').map((k) => k.reason)).toEqual(
        DARWIN ? ['unreadable'] : [],
      )
    })

    test('an unreadable mise.toml without a gate flag is a failed setup file', async () => {
      mkdirSync(join(dir, 'openspec'))
      put('mise.toml', '[tasks."cospec:check"]\nrun = "true"\n')
      lock('mise.toml')
      const { code, out } = await initJson(dir, ['--harness', 'claude', '--yes'])
      expect(code).toBe(1)
      expect((JSON.parse(out) as Doc).failed.map((f) => f.path)).toEqual(['mise.toml'])
    })

    test('a mise.toml that is a directory is a failed setup file too', async () => {
      mkdirSync(join(dir, 'openspec'))
      mkdirSync(join(dir, 'mise.toml'))
      const { code, out } = await initJson(dir, ['--harness', 'claude', '--yes'])
      expect(code).toBe(1)
      const failed = (JSON.parse(out) as Doc).failed
      expect(failed.map((f) => f.path)).toEqual(['mise.toml'])
      expect(failed[0]!.error).toStartWith('EISDIR')
    })

    test('a mise.toml that does not parse stays "not adopted", with no failure', async () => {
      mkdirSync(join(dir, 'openspec'))
      put('mise.toml', '[tasks\nnot toml')
      const { code, out } = await initJson(dir, ['--harness', 'claude', '--yes'])
      expect(code).toBe(0)
      expect((JSON.parse(out) as Doc).failed).toEqual([])
    })
  },
)
