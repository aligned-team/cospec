// The reads that decide which harnesses and workflows are installed (unreadable-managed-files
// design D2): a skill, a command or a legacy-root skill that cannot be read counts as evidence and
// is recorded; a path a directory nothing may search hides is no evidence (design D13), and is
// told as not measured where a manifest entry names it. `chmod` really denies here (the suite never
// runs as root).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { homeSkillLeftovers } from '../../../src/commands/init.ts'
import { detectHarnesses, generate, installedWorkflowIds } from '../../../src/commands/update.ts'
import { readManifest } from '../../../src/core/managed-files.ts'
import { ReadFailures } from '../../../src/core/managed-read.ts'
import { adapterFor } from '../../../src/harness/adapters.ts'
import { findGlobalPromptLeftovers } from '../../../src/harness/global-prompts.ts'
import { scanReads } from '../../../src/harness/scan-walk.ts'
import { cleanup, makeRepo } from './helpers.ts'

const CAN_LOCK = process.platform !== 'win32' && process.getuid?.() !== 0

let dir: string
const restore: (() => void)[] = []
beforeEach(() => {
  dir = makeRepo()
})
afterEach(() => {
  for (const undo of restore.splice(0).toReversed()) undo()
  cleanup(dir)
})

const lock = (rel: string, back = 0o644): void => {
  chmodSync(join(dir, rel), 0)
  restore.push(() => {
    if (existsSync(join(dir, rel))) chmodSync(join(dir, rel), back)
  })
}
const entries = (reads: ReadFailures): [string, boolean][] =>
  reads.entries().map((e) => [e.path, e.blocks])

describe.skipIf(!CAN_LOCK)('an unreadable skill or command is evidence, and is recorded', () => {
  test('the first skill of the workflow list: the harness is selected, the file recorded', () => {
    generate(dir, { harnesses: ['claude'] })
    const manifest = readManifest(dir)
    // Every skill and command but one is gone: the harness has one file, and it cannot be read.
    for (const name of readdirSync(join(dir, '.claude/skills'))) {
      if (name !== 'cospec-explore') rmSync(join(dir, '.claude/skills', name), { recursive: true })
    }
    rmSync(join(dir, '.claude/commands'), { recursive: true })
    lock('.claude/skills/cospec-explore/SKILL.md')
    const reads = new ReadFailures()
    expect(detectHarnesses(dir, undefined, reads)).toEqual(['claude'])
    expect(entries(reads)).toEqual([['.claude/skills/cospec-explore/SKILL.md', true]])
    expect(manifest).toBeDefined()
  })

  test('a later skill, under a profile: the installed-set read meets it and records it', () => {
    generate(dir, { harnesses: ['claude'] })
    lock('.claude/skills/cospec-onboard/SKILL.md')
    const reads = new ReadFailures()
    const ids = installedWorkflowIds(dir, adapterFor('claude'), {}, undefined, reads)
    // The unreadable skill counts as installed: `update` never removes an installed workflow.
    expect(ids.has('onboard')).toBe(true)
    expect(entries(reads)).toEqual([['.claude/skills/cospec-onboard/SKILL.md', true]])
  })

  test('a markdown command', () => {
    generate(dir, { harnesses: ['claude'] })
    rmSync(join(dir, '.claude/skills'), { recursive: true })
    for (const name of readdirSync(join(dir, '.claude/commands/cospec'))) {
      if (name !== 'explore.md') rmSync(join(dir, '.claude/commands/cospec', name))
    }
    lock('.claude/commands/cospec/explore.md')
    const reads = new ReadFailures()
    expect(detectHarnesses(dir, undefined, reads)).toEqual(['claude'])
    expect(entries(reads)).toEqual([['.claude/commands/cospec/explore.md', true]])
  })

  test('a legacy-root skill is what a migration removes, so its failure blocks nothing', () => {
    generate(dir, { harnesses: ['codex'] })
    mkdirSync(join(dir, '.codex/skills/cospec-explore'), { recursive: true })
    writeFileSync(
      join(dir, '.codex/skills/cospec-explore/SKILL.md'),
      '---\nname: x\nmetadata:\n  author: cospec\n  contentHash: sha256:0\n---\nbody\n',
    )
    lock('.codex/skills/cospec-explore/SKILL.md')
    const reads = new ReadFailures()
    expect(detectHarnesses(dir, undefined, reads)).toEqual(['codex'])
    expect(entries(reads)).toEqual([['.codex/skills/cospec-explore/SKILL.md', false]])
  })

  test('a directory where the skill belongs is recorded the same way', () => {
    generate(dir, { harnesses: ['claude'] })
    rmSync(join(dir, '.claude/skills/cospec-explore/SKILL.md'))
    mkdirSync(join(dir, '.claude/skills/cospec-explore/SKILL.md'))
    const reads = new ReadFailures()
    installedWorkflowIds(dir, adapterFor('claude'), {}, undefined, reads)
    expect(reads.entries().map((e) => [e.path, e.error.split(':')[0]])).toEqual([
      ['.claude/skills/cospec-explore/SKILL.md', 'EISDIR'],
    ])
  })

  test('a readable project records nothing', () => {
    generate(dir, { harnesses: ['claude', 'gemini'] })
    const reads = new ReadFailures()
    expect(detectHarnesses(dir, undefined, reads)).toEqual(['claude', 'gemini'])
    expect(reads.entries()).toEqual([])
  })
})

describe.skipIf(!CAN_LOCK)('a directory nothing may search', () => {
  test('.gemini is no evidence, and is told once as not measured where the manifest names a file below it', () => {
    generate(dir, { harnesses: ['gemini'] })
    expect(Object.keys(readManifest(dir)!.files).some((p) => p.startsWith('.gemini/'))).toBe(true)
    lock('.gemini', 0o755)
    const reads = new ReadFailures()
    expect(detectHarnesses(dir, undefined, reads)).toEqual([])
    expect(reads.entries()).toEqual([])
    expect(reads.unmeasured().map((u) => u.path)).toEqual(['.gemini'])
  })

  test('.claude is not reported when no manifest entry lies under it', () => {
    generate(dir, { harnesses: ['claude'] })
    expect(Object.keys(readManifest(dir)!.files).some((p) => p.startsWith('.claude/'))).toBe(false)
    lock('.claude', 0o755)
    const reads = new ReadFailures()
    expect(detectHarnesses(dir, undefined, reads)).toEqual([])
    expect(reads.entries()).toEqual([])
  })

  test('the Codex rules file, tracked, behind an unsearchable directory is told there, not guessed', () => {
    generate(dir, { harnesses: ['codex'] })
    expect(readManifest(dir)!.files['.codex/rules/cospec.rules']).toBeDefined()
    // The rules file is the harness's only evidence left.
    rmSync(join(dir, '.agents'), { recursive: true })
    lock('.codex', 0o755)
    const reads = new ReadFailures()
    expect(detectHarnesses(dir, undefined, reads)).not.toContain('codex')
    expect(reads.entries()).toEqual([])
    expect(reads.unmeasured().map((u) => u.path)).toEqual(['.codex'])
  })
})

describe.skipIf(!CAN_LOCK)('the manifest itself', () => {
  test('missing, unparseable and unreadable are three answers', () => {
    generate(dir, { harnesses: ['claude'] })
    const manifest = join(dir, 'openspec/.cospec-manifest.json')
    const reads = new ReadFailures()
    // Parseable: records.
    expect(readManifest(dir, reads)).toBeDefined()
    // Missing and unparseable read as no manifest, with nothing recorded.
    writeFileSync(manifest, '{ not json')
    expect(readManifest(dir, reads)).toBeUndefined()
    rmSync(manifest)
    expect(readManifest(dir, reads)).toBeUndefined()
    expect(reads.entries()).toEqual([])
    // Unreadable reads as no manifest too, and is recorded.
    writeFileSync(manifest, '{}\n')
    lock('openspec/.cospec-manifest.json')
    expect(readManifest(dir, reads)).toBeUndefined()
    expect(entries(reads)).toEqual([['openspec/.cospec-manifest.json', true]])
  })

  test('a directory where the manifest belongs is no manifest to read, and is not recorded here', () => {
    generate(dir, { harnesses: ['claude'] })
    rmSync(join(dir, 'openspec/.cospec-manifest.json'))
    mkdirSync(join(dir, 'openspec/.cospec-manifest.json'))
    const reads = new ReadFailures()
    expect(readManifest(dir, reads)).toBeUndefined()
    expect(reads.entries()).toEqual([])
  })
})

// A home skill or a global prompt a directory nothing may search hides is an OpenSpec leftover
// candidate, not one of cospec's own files: what the leftover scan does with it is
// edit-aware-leftover-cleanup's decision U, and design D13's "not measured" is not told for it. It
// is no leftover and no failure here: a skill folder at one of upstream's names is kept as unread
// by the classification (`classifyLeftovers`), and a hidden skills or prompts dir hides nothing.
describe.skipIf(!CAN_LOCK)('a hidden home leftover is no leftover and no failure', () => {
  const OPSX_HOME_SKILL =
    '---\nname: openspec-explore\ndescription: Explore\nmetadata:\n  author: openspec\n  generatedBy: "1.15.0"\n---\n\nRun `openspec list --json`.\n'
  let home: string
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  beforeEach(() => {
    home = join(dir, 'home')
    process.env.HOME = home
    delete process.env.USERPROFILE
  })
  afterEach(() => {
    process.env.HOME = saved.HOME
    if (saved.USERPROFILE !== undefined) process.env.USERPROFILE = saved.USERPROFILE
  })
  const lockAbs = (abs: string): void => {
    chmodSync(abs, 0)
    restore.push(() => chmodSync(abs, 0o755))
  }

  for (const [what, hide] of [
    ['its own folder', '.minimax/skills/openspec-explore'],
    ['a directory above the skills dir', '.minimax'],
  ] as const) {
    test(`an OpenSpec home skill hidden by ${what}`, () => {
      mkdirSync(join(home, '.minimax/skills/openspec-explore'), { recursive: true })
      writeFileSync(join(home, '.minimax/skills/openspec-explore/SKILL.md'), OPSX_HOME_SKILL)
      // Readable, it is a leftover: the baseline the hidden case differs from.
      expect(homeSkillLeftovers(['minimax-code']).map((l) => l.path)).toEqual([
        join(home, '.minimax/skills/openspec-explore/SKILL.md'),
      ])
      lockAbs(join(home, hide))
      const reads = scanReads(false)
      expect(homeSkillLeftovers(['minimax-code'], undefined, reads)).toEqual([])
      expect(reads.failed).toEqual([])
      expect(reads.unread).toEqual([])
      expect(reads.stopped).toBe(false)
      // Without a recorder it is still nothing: the floor's `existsSync` saw nothing there.
      expect(homeSkillLeftovers(['minimax-code'])).toEqual([])
    })
  }

  test('a global OpenSpec prompt hidden by its folder', () => {
    const codexHome = join(dir, 'codex-home')
    mkdirSync(join(codexHome, 'prompts'), { recursive: true })
    writeFileSync(join(codexHome, 'prompts/opsx-explore.md'), '# prompt\n')
    const env = { CODEX_HOME: codexHome }
    expect(findGlobalPromptLeftovers(['codex'], { env }).map((l) => l.path)).toEqual([
      join(codexHome, 'prompts/opsx-explore.md'),
    ])
    lockAbs(join(codexHome, 'prompts'))
    expect(findGlobalPromptLeftovers(['codex'], { env })).toEqual([])
  })
})
