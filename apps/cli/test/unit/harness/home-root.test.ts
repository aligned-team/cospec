// The home directory a home-relative skills root resolves against, and the containment rule for
// removing a skill there (tool-matrix design decision 8).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { resolveContainedPath } from '../../../src/core/managed-files.ts'
import { ReadFailures } from '../../../src/core/managed-read.ts'
import { HARNESS_TABLE, type HarnessAdapter, SKILL_FILE } from '../../../src/harness/adapters.ts'
import {
  hasHomeSkillEvidence,
  homeSkillsDir,
  resolveHomeDir,
} from '../../../src/harness/home-root.ts'

describe('resolveHomeDir', () => {
  test('USERPROFILE wins over HOME', () => {
    expect(resolveHomeDir({ USERPROFILE: '/u/profile', HOME: '/u/home' })).toBe('/u/profile')
  })

  test('HOME is used when USERPROFILE is unset', () => {
    expect(resolveHomeDir({ HOME: '/u/home' })).toBe('/u/home')
  })

  test('the OS home directory is the last resort', () => {
    expect(resolveHomeDir({})).toBe(homedir())
  })

  test('an empty value counts as unset, never a path inside the project', () => {
    expect(resolveHomeDir({ USERPROFILE: '', HOME: '/u/home' })).toBe('/u/home')
    expect(resolveHomeDir({ USERPROFILE: '', HOME: '' })).toBe(homedir())
  })
})

describe('resolveContainedPath with an absolute root', () => {
  const root = '/h/.minimax/skills'
  const contain = (relpath: string): string | undefined =>
    resolveContainedPath('/project', relpath, ['openspec', '.claude'], [root])

  test('an absolute path inside the absolute root resolves', () => {
    expect(contain(join(root, 'cospec-x/SKILL.md'))).toBe(join(root, 'cospec-x/SKILL.md'))
  })

  test('the root itself, a sibling and a traversal out of it do not', () => {
    expect(contain(root)).toBeUndefined()
    expect(contain('/h/.minimax/other/cospec-x/SKILL.md')).toBeUndefined()
    expect(contain(`${root}/../../etc/passwd`)).toBeUndefined()
    expect(contain('/h/.minimax/skills-evil/x')).toBeUndefined()
  })

  test('an absolute path is never contained by the relative roots', () => {
    expect(resolveContainedPath('/project', '/project/openspec/x', ['openspec'])).toBeUndefined()
    expect(
      resolveContainedPath('/project', '/project/openspec/x', ['openspec'], [root]),
    ).toBeUndefined()
  })

  test('a relative path is never contained by an absolute root', () => {
    expect(resolveContainedPath('/project', 'cospec-x/SKILL.md', [], [root])).toBeUndefined()
    expect(contain('.claude/skills/x/SKILL.md')).toBe('/project/.claude/skills/x/SKILL.md')
  })
})

// edit-aware-leftover-cleanup, design U, left this read to unreadable-managed-files: a skill
// detection cannot read no longer ends the run on a bare errno (design D2 there).
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'hasHomeSkillEvidence with a skill it cannot read',
  () => {
    const table: readonly HarnessAdapter[] = HARNESS_TABLE
    const MINIMAX = table.find((r) => r.globalSkillsDir !== undefined)!
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
    let home: string
    beforeEach(() => {
      home = realpathSync(mkdtempSync(join(tmpdir(), 'cospec-home-evidence-')))
      process.env.HOME = home
      process.env.USERPROFILE = home
    })
    afterEach(() => {
      process.env.HOME = saved.HOME
      process.env.USERPROFILE = saved.USERPROFILE
      spawnSync('chmod', ['-R', 'u+rwx', home])
      rmSync(home, { recursive: true, force: true })
    })
    const plant = (name: string): string => {
      const file = join(homeSkillsDir(MINIMAX)!, name, SKILL_FILE)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, `---\nname: ${name}\nmetadata:\n  author: openspec\n---\n`)
      chmodSync(file, 0o000)
      return file
    }

    // The unreadable skill counts by its name's author (unreadable-managed-files design D2), which
    // owns this read since it landed: evidence when that author is asked about, recorded by its
    // absolute path; no evidence and no failure otherwise.
    for (const name of ['openspec-explore', 'cospec-explore']) {
      test(`${name}: evidence for its own author, recorded; nothing for the other`, () => {
        const file = plant(name)
        const both = new ReadFailures()
        expect(hasHomeSkillEvidence(MINIMAX, ['cospec', 'openspec'], both)).toBe(true)
        expect(both.entries().map((e) => e.path)).toEqual([file])
        const own = name.startsWith('cospec-') ? 'cospec' : 'openspec'
        const other = own === 'cospec' ? 'openspec' : 'cospec'
        const reads = new ReadFailures()
        expect(hasHomeSkillEvidence(MINIMAX, [other], reads)).toBe(false)
        expect(reads.entries()).toEqual([])
        expect(hasHomeSkillEvidence(MINIMAX, [own], reads)).toBe(true)
        expect(reads.entries().map((e) => e.path)).toEqual([file])
      })
    }

    test("one of cospec's own skills found first answers before the unreadable one is read", () => {
      const own = join(homeSkillsDir(MINIMAX)!, 'cospec-explore', SKILL_FILE)
      mkdirSync(dirname(own), { recursive: true })
      writeFileSync(own, '---\nname: cospec-explore\nmetadata:\n  author: cospec\n---\n')
      plant('openspec-explore')
      expect(hasHomeSkillEvidence(MINIMAX, ['cospec'])).toBe(true)
    })
  },
)

// A home-scoped skill this process cannot read is evidence the row is installed (as the binary's
// existence test would find it) and is listed by its absolute path; an unreadable skill of an
// author nobody asked about is neither (unreadable-managed-files design D2).
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'hasHomeSkillEvidence with a skill it cannot read',
  () => {
    const minimax = HARNESS_TABLE.find((r) => r.id === 'minimax-code')!
    let home: string
    const saved = process.env.USERPROFILE
    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), 'cospec-home-root-'))
      process.env.USERPROFILE = home
    })
    afterEach(() => {
      if (saved === undefined) delete process.env.USERPROFILE
      else process.env.USERPROFILE = saved
      rmSync(home, { recursive: true, force: true })
    })
    const skill = (name: string, mode: number): string => {
      const file = join(home, '.minimax/skills', name, 'SKILL.md')
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, '---\nname: x\nmetadata:\n  author: cospec\n---\nbody\n')
      chmodSync(file, mode)
      return file
    }

    test('the first skill unreadable: evidence, recorded by its absolute path', () => {
      const file = skill('cospec-propose', 0)
      const reads = new ReadFailures()
      expect(hasHomeSkillEvidence(minimax, ['cospec'], reads)).toBe(true)
      expect(reads.entries().map((e) => [e.path, e.blocks])).toEqual([[file, true]])
      chmodSync(file, 0o644)
    })

    test('a later skill unreadable, an earlier one readable and foreign: still evidence', () => {
      const earlier = skill('cospec-apply-change', 0o644)
      writeFileSync(earlier, '---\nname: x\nmetadata:\n  author: someone\n---\nbody\n')
      const file = skill('cospec-verify-change', 0)
      const reads = new ReadFailures()
      expect(hasHomeSkillEvidence(minimax, ['cospec'], reads)).toBe(true)
      expect(reads.entries().map((e) => e.path)).toEqual([file])
      chmodSync(file, 0o644)
    })

    test('an unreadable OpenSpec skill is no cospec evidence, and no failure of that read', () => {
      const file = skill('openspec-explore', 0)
      const reads = new ReadFailures()
      expect(hasHomeSkillEvidence(minimax, ['cospec'], reads)).toBe(false)
      expect(reads.entries()).toEqual([])
      // Asked about OpenSpec's, it is evidence and is recorded.
      expect(hasHomeSkillEvidence(minimax, ['openspec'], reads)).toBe(true)
      expect(reads.entries().map((e) => e.path)).toEqual([file])
      chmodSync(file, 0o644)
    })

    test('a directory where the skill belongs is recorded with EISDIR', () => {
      mkdirSync(join(home, '.minimax/skills/cospec-propose/SKILL.md'), { recursive: true })
      const reads = new ReadFailures()
      expect(hasHomeSkillEvidence(minimax, ['cospec'], reads)).toBe(true)
      expect(reads.entries().map((e) => e.error.split(':')[0])).toEqual(['EISDIR'])
    })
  },
)
