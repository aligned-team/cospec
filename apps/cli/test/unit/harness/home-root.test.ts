// The home directory a home-relative skills root resolves against, and the containment rule for
// removing a skill there (tool-matrix design decision 8).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { resolveContainedPath } from '../../../src/core/managed-files.ts'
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

// edit-aware-leftover-cleanup, design U: `init` and `update` ask for evidence before they write
// anything, so a skill that cannot be read must not be answered for (it would let them write what
// the scan before edit-aware cleanup never let them write); it propagates, whoever wrote it.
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

    for (const name of ['openspec-explore', 'cospec-explore']) {
      test(`${name}: the failure propagates, for either author asked`, () => {
        plant(name)
        expect(() => hasHomeSkillEvidence(MINIMAX, ['cospec', 'openspec'])).toThrow(/EACCES/)
        expect(() => hasHomeSkillEvidence(MINIMAX, ['cospec'])).toThrow(/EACCES/)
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
