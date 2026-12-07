import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  assertInsideProject,
  assertNoLinkLoop,
  containmentOf,
  isInsideNestedCheckout,
  isLoopRefusal,
  isOutsideProject,
  isRefusal,
  LinkLoopError,
  loopSentence,
  OutsideProjectError,
  type Placement,
  placementOf,
  probeRemove,
  probeWrite,
  resolvesInsideProject,
  walkProjectFiles,
} from '../../../src/harness/scan-walk.ts'

// Review finding (opsx-leftover-scan-scope): the nested-checkout prune ran only on child
// directories, so a scan root that is itself a nested checkout — or resolves into one — was
// walked in full.
describe('walkProjectFiles — a scan root never reaches a nested checkout', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cospec-scan-walk-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const put = (rel: string, text = 'x\n'): void => {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    writeFileSync(join(dir, rel), text)
  }
  // `git worktree add` writes `.git` as a file, a gitdir pointer.
  const worktree = (rel: string): void =>
    put(`${rel}/.git`, 'gitdir: /elsewhere/.git/worktrees/x\n')
  const walked = (roots: string[], skipDir?: (name: string) => boolean): string[] => {
    const out: string[] = []
    walkProjectFiles(dir, roots, (r) => out.push(r), skipDir)
    return out.toSorted()
  }

  test('control: a plain in-project root is walked', () => {
    put('.claude/skills/a/SKILL.md')
    expect(walked(['.claude'])).toEqual(['.claude/skills/a/SKILL.md'])
  })

  test('a root that is itself an embedded clone is skipped', () => {
    mkdirSync(join(dir, '.claude/.git'), { recursive: true })
    put('.claude/skills/a/SKILL.md')
    expect(walked(['.claude'])).toEqual([])
  })

  test('a root that is itself a worktree checkout (.git file) is skipped', () => {
    worktree('.claude')
    put('.claude/skills/a/SKILL.md')
    expect(walked(['.claude'])).toEqual([])
  })

  test('a root beneath an embedded clone (.agents/.git) is skipped', () => {
    mkdirSync(join(dir, '.agents/.git'), { recursive: true })
    put('.agents/skills/a/SKILL.md')
    expect(walked(['.agents/skills'])).toEqual([])
  })

  test('a symlinked root resolving into a nested worktree inside the project is skipped', () => {
    worktree('wt/feat')
    put('wt/feat/.claude/skills/a/SKILL.md')
    symlinkSync(join(dir, 'wt/feat/.claude'), join(dir, '.claude'))
    expect(walked(['.claude'])).toEqual([])
  })

  test('a symlinked openspec root resolving into a nested worktree is skipped', () => {
    worktree('.claude/worktrees/feat')
    put('.claude/worktrees/feat/openspec/changes/x/proposal.md.cospec-new')
    symlinkSync(join(dir, '.claude/worktrees/feat/openspec'), join(dir, 'openspec'))
    expect(walked(['openspec'])).toEqual([])
  })

  test('a symlinked root resolving back inside the project outside any checkout is still walked', () => {
    put('shared/skills/a/SKILL.md')
    symlinkSync(join(dir, 'shared'), join(dir, '.claude'))
    expect(walked(['.claude'])).toEqual(['.claude/skills/a/SKILL.md'])
  })

  test("the project's own .git entry (the cwd) is never a boundary", () => {
    mkdirSync(join(dir, '.git'), { recursive: true })
    put('.claude/skills/a/SKILL.md')
    expect(walked(['.claude'])).toEqual(['.claude/skills/a/SKILL.md'])
  })

  test('a child nested checkout is still pruned and skipDir still applies', () => {
    worktree('.claude/worktrees/wt')
    put('.claude/worktrees/wt/skills/a/SKILL.md')
    put('.claude/skills/a/SKILL.md')
    put('.claude/archive/b.md')
    expect(walked(['.claude'], (n) => n === 'archive')).toEqual(['.claude/skills/a/SKILL.md'])
  })
})

describe('isInsideNestedCheckout', () => {
  test('a file under a worktree is inside; a project file is not', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cospec-nested-'))
    try {
      mkdirSync(join(dir, 'wt/skills'), { recursive: true })
      writeFileSync(join(dir, 'wt/.git'), 'gitdir: /x\n')
      writeFileSync(join(dir, 'wt/skills/a.md'), 'x\n')
      writeFileSync(join(dir, 'b.md'), 'x\n')
      const real = realpathSync(dir)
      expect(isInsideNestedCheckout(dir, real, join(dir, 'wt/skills/a.md'))).toBe(true)
      expect(isInsideNestedCheckout(dir, real, join(dir, 'b.md'))).toBe(false)
      // Reached through a symlink: the lexical path is clean, the resolved one is not.
      symlinkSync(join(dir, 'wt/skills'), join(dir, 'link'))
      expect(isInsideNestedCheckout(dir, real, join(dir, 'link/a.md'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// harness-write-safety: the scan's realpath rule and the write guard are one comparison, the
// guard judging a target that does not exist yet by its nearest existing ancestor.
describe('assertInsideProject — the write-side containment predicate', () => {
  let dir: string
  let outside: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cospec-contain-'))
    outside = mkdtempSync(join(tmpdir(), 'cospec-contain-out-'))
  })
  afterEach(() => {
    // A directory a test made unreadable cannot be removed until it is readable again.
    chmodSync(outside, 0o700)
    rmSync(dir, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  })

  test('a file that does not exist yet is judged by its nearest existing ancestor', () => {
    expect(resolvesInsideProject(dir, join(dir, 'a/b/c.md'))).toBe(true)
    symlinkSync(outside, join(dir, 'a'))
    expect(resolvesInsideProject(dir, join(dir, 'a/b/c.md'))).toBe(false)
    expect(() => assertInsideProject(dir, join(dir, 'a/b/c.md'))).toThrow(OutsideProjectError)
  })

  test('a link that resolves back inside the project is followed', () => {
    mkdirSync(join(dir, 'real'))
    symlinkSync(join(dir, 'real'), join(dir, 'link'))
    expect(() => assertInsideProject(dir, join(dir, 'link/x.md'))).not.toThrow()
  })

  test('a dangling link and a link to a file outside are refused', () => {
    symlinkSync(join(outside, 'missing'), join(dir, 'dangling'))
    writeFileSync(join(outside, 'f.md'), 'x\n')
    symlinkSync(join(outside, 'f.md'), join(dir, 'file.md'))
    expect(resolvesInsideProject(dir, join(dir, 'dangling/x.md'))).toBe(false)
    expect(resolvesInsideProject(dir, join(dir, 'file.md'))).toBe(false)
  })

  test('the error names the project-relative path', () => {
    symlinkSync(outside, join(dir, 'a'))
    expect(() => assertInsideProject(dir, join(dir, 'a/b.md'))).toThrow(
      'refused: a/b.md resolves outside the project',
    )
  })

  test('agrees with the scan predicate on every existing path', () => {
    mkdirSync(join(dir, 'in'))
    symlinkSync(outside, join(dir, 'out'))
    const real = realpathSync(dir)
    for (const rel of ['in', 'out']) {
      expect(isOutsideProject(real, join(dir, rel))).toBe(
        !resolvesInsideProject(dir, join(dir, rel)),
      )
    }
  })

  // A link to a directory the process may search and write but not read: the real path of the
  // link cannot be taken under Bun (EACCES), and a walk up to the link's parent would call the
  // write inside the project while it lands in `outside`.
  test('a link to a write-and-search-only directory is refused for a direct child', () => {
    mkdirSync(join(dir, '.clinerules'))
    symlinkSync(outside, join(dir, '.clinerules/workflows'))
    chmodSync(outside, 0o300)
    expect(resolvesInsideProject(dir, join(dir, '.clinerules/workflows/cospec-apply.md'))).toBe(
      false,
    )
    expect(() =>
      assertInsideProject(dir, join(dir, '.clinerules/workflows/cospec-apply.md')),
    ).toThrow(OutsideProjectError)
  })

  test('a link to a write-and-search-only directory is refused for a new subdirectory', () => {
    mkdirSync(join(dir, '.agents'))
    symlinkSync(outside, join(dir, '.agents/skills'))
    chmodSync(outside, 0o300)
    expect(
      resolvesInsideProject(dir, join(dir, '.agents/skills/cospec-apply-change/SKILL.md')),
    ).toBe(false)
    expect(() =>
      assertInsideProject(dir, join(dir, '.agents/skills/cospec-apply-change/SKILL.md')),
    ).toThrow(OutsideProjectError)
  })

  test('a directory this process cannot search inside the project still ends in the write error', () => {
    mkdirSync(join(dir, '.cursor'))
    chmodSync(join(dir, '.cursor'), 0)
    try {
      expect(resolvesInsideProject(dir, join(dir, '.cursor/skills/a/SKILL.md'))).toBe(true)
    } finally {
      chmodSync(join(dir, '.cursor'), 0o755)
    }
  })

  test('a link loop is refused under its own reason, inside the project', () => {
    symlinkSync('.cursor', join(dir, '.cursor'))
    const probe = (rel: string): unknown => {
      try {
        assertInsideProject(dir, join(dir, rel))
      } catch (error) {
        return error
      }
      return undefined
    }
    for (const rel of ['.cursor', '.cursor/skills/a/SKILL.md']) {
      const error = probe(rel)
      expect(error).toBeInstanceOf(LinkLoopError)
      expect(error).toBeInstanceOf(OutsideProjectError)
      expect((error as Error).message).toBe(`refused: ${rel} is, or runs through, a link loop`)
      expect(isRefusal((error as Error).message)).toBe(true)
      expect(isLoopRefusal((error as Error).message)).toBe(true)
    }
    expect(isLoopRefusal('refused: a.md resolves outside the project')).toBe(false)
  })

  test('a path outside by design is refused only for a link loop, under the name it is shown by', () => {
    // A home-scoped skill: where it resolves is not judged, so a path that leaves passes.
    symlinkSync(outside, join(dir, 'out'))
    expect(() => assertNoLinkLoop(join(dir, 'out/skills/a/SKILL.md'), '~/a')).not.toThrow()
    expect(() => assertNoLinkLoop(join(dir, 'missing/a/SKILL.md'), '~/a')).not.toThrow()
    symlinkSync('loop', join(dir, 'loop'))
    for (const rel of ['loop', 'loop/a/SKILL.md']) {
      let caught: unknown
      try {
        assertNoLinkLoop(join(dir, rel), `~/${rel}`)
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(LinkLoopError)
      expect((caught as Error).message).toBe(`refused: ~/${rel} is, or runs through, a link loop`)
    }
  })

  test('an errno outside the refused set still propagates', () => {
    // A link whose target has an over-long name: every access through it is ENAMETOOLONG.
    symlinkSync('x'.repeat(300), join(dir, 'long'))
    expect(() => assertInsideProject(dir, join(dir, 'long/a.md'))).toThrow(/ENAMETOOLONG/)
  })
})

// harness-write-safety, round 4: a plan foresees what replacing or unlinking the file already at
// the path would meet, not only what its folder allows.
describe('probeWrite and probeRemove — the entry already at the path', () => {
  let dir: string
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'cospec-probe-')))
  })
  afterEach(() => {
    if (process.platform === 'darwin') spawnSync('chflags', ['-R', 'nouchg', dir])
    rmSync(dir, { recursive: true, force: true })
  })

  const errno = (op: () => void): { code?: string; syscall?: string } | undefined => {
    try {
      op()
    } catch (error) {
      const { code, syscall } = error as NodeJS.ErrnoException
      return { code, syscall }
    }
    return undefined
  }

  test('a directory where the file belongs fails a write as the rename would (EISDIR)', () => {
    mkdirSync(join(dir, 'manifest.json'))
    expect(errno(() => probeWrite(join(dir, 'manifest.json')))).toEqual({
      code: 'EISDIR',
      syscall: 'rename',
    })
  })

  test('a file whose mode forbids writing, and a link, are replaced by a rename: both pass', () => {
    writeFileSync(join(dir, 'ro.json'), '{}\n')
    chmodSync(join(dir, 'ro.json'), 0o444)
    expect(errno(() => probeWrite(join(dir, 'ro.json')))).toBeUndefined()
    expect(errno(() => probeRemove(join(dir, 'ro.json')))).toBeUndefined()
    symlinkSync(join(dir, 'ro.json'), join(dir, 'link.json'))
    expect(errno(() => probeWrite(join(dir, 'link.json')))).toBeUndefined()
    expect(errno(() => probeWrite(join(dir, 'missing/deeper/x.json')))).toBeUndefined()
  })

  test.skipIf(process.platform !== 'darwin')(
    'an immutable file fails both, as its rename and its unlink would (EPERM)',
    () => {
      writeFileSync(join(dir, 'locked.json'), '{}\n')
      expect(spawnSync('chflags', ['uchg', join(dir, 'locked.json')]).status).toBe(0)
      expect(errno(() => probeWrite(join(dir, 'locked.json')))?.code).toBe('EPERM')
      expect(errno(() => probeRemove(join(dir, 'locked.json')))?.code).toBe('EPERM')
    },
  )
})

// A path this process may not resolve is unreadable, not "outside the project": the same on every
// platform (a mode-000 file or directory fails `realpath` on macOS and `open` or `readdir` on
// Linux), reported by every caller instead of skipped on one and fatal on the other.
const code = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code

describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'an unresolvable path is unreadable, not outside the project',
  () => {
    let dir: string
    const restore: (() => void)[] = []
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'cospec-unreadable-walk-'))
    })
    afterEach(() => {
      for (const undo of restore.splice(0).toReversed()) undo()
      rmSync(dir, { recursive: true, force: true })
    })
    const put = (rel: string, text = 'x\n'): void => {
      mkdirSync(join(dir, rel, '..'), { recursive: true })
      writeFileSync(join(dir, rel), text)
    }
    const lock = (rel: string, back: number): void => {
      chmodSync(join(dir, rel), 0)
      restore.push(() => chmodSync(join(dir, rel), back))
    }
    test('isOutsideProject throws for a mode-000 file and directory, as containmentOf answers', () => {
      put('CLAUDE.md')
      put('d/f.md')
      lock('CLAUDE.md', 0o644)
      lock('d', 0o755)
      const real = realpathSync(dir)
      for (const rel of ['CLAUDE.md', 'd']) {
        // Linux resolves a mode-000 path and macOS cannot; the contract is the same either way.
        const contained = containmentOf(real, join(dir, rel))
        if (contained === 'inside') continue
        expect(contained).not.toBe('outside')
        expect(code((contained as { unreadable: unknown }).unreadable)).toBe('EACCES')
        expect(() => isOutsideProject(real, join(dir, rel))).toThrow()
      }
    })

    test('a missing path, a path under a file and a link loop are still not inside', () => {
      put('file', 'x')
      symlinkSync('loop', join(dir, 'loop'))
      const real = realpathSync(dir)
      for (const rel of ['missing', 'file/below', 'loop']) {
        expect(isOutsideProject(real, join(dir, rel))).toBe(true)
        expect(containmentOf(real, join(dir, rel))).toBe('outside')
      }
    })

    test('a root that is a regular file visits nothing and throws nothing', () => {
      put('.claude', 'a file\n')
      const seen: string[] = []
      const unreadable: string[] = []
      walkProjectFiles(
        dir,
        ['.claude'],
        (r) => seen.push(r),
        undefined,
        (rel) => unreadable.push(rel),
      )
      expect(seen).toEqual([])
      expect(unreadable).toEqual([])
      expect(() => walkProjectFiles(dir, ['.claude'], () => {})).not.toThrow()
    })

    test('a directory that cannot be listed reaches onUnreadable and the walk goes on', () => {
      put('.claude/skills/a/SKILL.md')
      put('.claude/commands/b.md')
      lock('.claude/skills', 0o755)
      const seen: string[] = []
      const unreadable: [string, string | undefined][] = []
      walkProjectFiles(
        dir,
        ['.claude'],
        (r) => seen.push(r),
        undefined,
        (rel, error) => unreadable.push([rel, code(error)]),
      )
      expect(seen).toEqual(['.claude/commands/b.md'])
      expect(unreadable).toEqual([['.claude/skills', 'EACCES']])
    })

    test('without a callback the error propagates, as it always did', () => {
      put('.claude/skills/a/SKILL.md')
      lock('.claude/skills', 0o755)
      expect(() => walkProjectFiles(dir, ['.claude'], () => {})).toThrow(/EACCES/)
    })

    test('a root below a directory nobody may search reports that directory, once', () => {
      put('.agents/skills/a/SKILL.md')
      lock('.agents', 0o755)
      const unreadable: string[] = []
      walkProjectFiles(
        dir,
        ['.agents', '.agents/skills'],
        () => {},
        undefined,
        (rel) => unreadable.push(rel),
      )
      // `.agents` is itself a root that cannot be listed; `.agents/skills` is reported as the
      // directory above it that nothing may search, so one directory is named twice at most.
      expect(new Set(unreadable)).toEqual(new Set(['.agents']))
    })
  },
)

// A note can tell a loop from a path out of the project (codex-link-self-delete): `placementOf`
// answers what `resolvesInsideProject` answers, with the loop told apart.
describe.skipIf(process.platform === 'win32')('placementOf', () => {
  let dir: string
  let outside: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cospec-placement-'))
    outside = mkdtempSync(join(tmpdir(), 'cospec-placement-out-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  })

  test('inside, outside, a loop, a dangling link, and a missing tail', () => {
    mkdirSync(join(dir, 'a'))
    symlinkSync(outside, join(dir, 'out'))
    symlinkSync('loop', join(dir, 'loop'))
    symlinkSync('nowhere', join(dir, 'dangling'))
    const cases: [string, Placement][] = [
      ['a/new/file.md', 'inside'],
      ['out/file.md', 'outside'],
      ['loop/file.md', 'loop'],
      ['loop', 'loop'],
      ['dangling/file.md', 'outside'],
    ]
    for (const [rel, placed] of cases) {
      expect({ rel, placed: placementOf(dir, join(dir, rel)) }).toEqual({ rel, placed })
      expect(resolvesInsideProject(dir, join(dir, rel))).toBe(placed === 'inside')
    }
    expect(loopSentence('loop')).toBe('loop is, or runs through, a link loop')
    expect(new LinkLoopError('loop').message).toBe(`refused: ${loopSentence('loop')}`)
  })
})
