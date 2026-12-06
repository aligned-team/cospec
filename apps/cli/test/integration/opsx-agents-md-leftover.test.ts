// The pre-opsx `openspec/AGENTS.md` is a leftover (harness-write-safety, verification 5): the
// pinned binary's legacy cleanup deletes it, and cospec lists it in `init --json`'s `opsx.found`
// and `doctor`, and removes it under the same explicit consent as every other leftover. The
// binary is the oracle for what is deleted. The file is the `agentsTemplate` the 0.x releases
// wrote whole, captured from the published packages (it never carried a marker pair). One
// difference is deliberate and pinned below: the binary deletes a file at that path whatever it
// holds, cospec only one that opens as the released template does, so a user's own file there
// survives.

import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import {
  OPENSPEC_AGENTS_0_16_0,
  OPENSPEC_AGENTS_0_23_0,
} from '../fixtures/openspec-released-agents-md.ts'
import { cleanupAll, listTree, openspec } from '../fixtures/support.ts'
import {
  AGENTS_MD,
  CLAUDE_MD,
  OPENSPEC_BLOCK,
  type Project,
  project,
  run,
  runJson,
  scratch,
  write,
} from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'

afterAll(cleanupAll)

const AGENTS = 'openspec/AGENTS.md'
const USER_AGENTS = '# My agents notes\n\nNot OpenSpec.\n'

interface InitDoc {
  opsx: { found: unknown[]; removed: boolean }
  failed: unknown[]
}

interface DoctorDoc {
  findings: { check: string; message: string }[]
}

/** A pre-opsx project: the managed block in `openspec/AGENTS.md` and in `CLAUDE.md`, and a project.md. */
function preOpsx(agents: string = AGENTS_MD): Project {
  const p = project()
  write(p.dir, 'openspec/config.yaml', 'schema: feat\n')
  write(p.dir, AGENTS, agents)
  write(p.dir, 'openspec/project.md', '# Project\n')
  write(p.dir, 'CLAUDE.md', CLAUDE_MD)
  return p
}

const INIT = ['init', '--harness', 'none', '--no-gate']

function removedBy(before: string[], after: string[]): string[] {
  return before.filter((rel) => !after.includes(rel)).toSorted()
}

async function leftovers(p: Project): Promise<string[]> {
  const { doc } = await runJson<DoctorDoc>(p, ['doctor'])
  return doc.findings.filter((f) => f.check === 'opsx-leftover').map((f) => f.message)
}

describe('the released openspec/AGENTS.md is listed, and removed only with consent', () => {
  test('doctor and init --json list it, and nothing is removed without consent', async () => {
    const p = preOpsx()

    const messages = await leftovers(p)
    expect(messages.some((m) => m.includes(` ${AGENTS} `))).toBe(true)

    const listed = await runJson<InitDoc>(p, INIT)
    expect(listed.exitCode).toBe(0)
    expect(listed.doc.opsx.found).toContain(AGENTS)
    expect(listed.doc.opsx.removed).toBe(false)
    expect(readFileSync(join(p.dir, AGENTS), 'utf8')).toBe(AGENTS_MD)

    const text = await run(p, INIT)
    expect(text.stdout).toContain(`  ${AGENTS}`)
    expect(text.stdout).toContain('--remove-opsx')
    expect(existsSync(join(p.dir, AGENTS))).toBe(true)
  }, 120_000)

  for (const flag of ['--remove-opsx', '--yes']) {
    test(`${flag} removes it, keeps project.md, and strips the CLAUDE.md block`, async () => {
      const p = preOpsx()

      const run1 = await runJson<InitDoc>(p, [...INIT, flag])

      expect(run1.exitCode).toBe(0)
      expect(run1.doc.opsx.found).toContain(AGENTS)
      expect(run1.doc.opsx.removed).toBe(true)
      expect(existsSync(join(p.dir, AGENTS))).toBe(false)
      expect(existsSync(join(p.dir, 'openspec/project.md'))).toBe(true)
      expect(readFileSync(join(p.dir, 'CLAUDE.md'), 'utf8')).not.toContain('OPENSPEC:START')
      expect(await leftovers(p)).toEqual([])
    }, 120_000)
  }

  test('the 0.16.0 release’s template is a leftover as well', async () => {
    const p = preOpsx(OPENSPEC_AGENTS_0_16_0)
    expect((await leftovers(p)).some((m) => m.includes(` ${AGENTS} `))).toBe(true)
    const listed = await runJson<InitDoc>(p, [...INIT, '--remove-opsx'])
    expect(listed.doc.opsx.found).toContain(AGENTS)
    expect(existsSync(join(p.dir, AGENTS))).toBe(false)
  }, 120_000)

  test('a CRLF checkout, with or without a BOM, of the released template is a leftover', async () => {
    for (const text of [
      OPENSPEC_AGENTS_0_23_0.replaceAll('\n', '\r\n'),
      `\uFEFF${OPENSPEC_AGENTS_0_23_0}`,
    ]) {
      const p = preOpsx(text)
      // eslint-disable-next-line no-await-in-loop
      const listed = await runJson<InitDoc>(p, [...INIT, '--remove-opsx'])
      expect(listed.doc.opsx.found).toContain(AGENTS)
      expect(existsSync(join(p.dir, AGENTS))).toBe(false)
    }
  }, 120_000)

  test('the released template is not the marker-wrapped block of the root config files', () => {
    expect(OPENSPEC_AGENTS_0_23_0).not.toContain('OPENSPEC:START')
    expect(OPENSPEC_AGENTS_0_16_0).not.toContain('OPENSPEC:START')
  })
})

describe('agrees with the pinned binary about what its legacy cleanup deletes', () => {
  test('both delete openspec/AGENTS.md and nothing else of a pre-opsx project', async () => {
    const twin = preOpsx()
    const before = listTree(twin.dir)
    const binary = await openspec(['init', '--tools', 'none'], twin.dir)
    expect(binary.exitCode).toBe(0)
    const binaryRemoved = removedBy(before, listTree(twin.dir))

    const p = preOpsx()
    const ours = await run(p, [...INIT, '--remove-opsx'])
    expect(ours.exitCode).toBe(0)
    const cospecRemoved = removedBy(before, listTree(p.dir))

    expect(binaryRemoved).toEqual([AGENTS])
    expect(cospecRemoved).toEqual(binaryRemoved)
    // The binary strips the block from CLAUDE.md and keeps the file, project.md included.
    for (const dir of [twin.dir, p.dir]) {
      expect(existsSync(join(dir, 'CLAUDE.md'))).toBe(true)
      expect(existsSync(join(dir, 'openspec/project.md'))).toBe(true)
    }
  }, 120_000)

  test('every file cospec lists as a leftover is one the binary deletes', async () => {
    const twin = preOpsx()
    const before = listTree(twin.dir)
    await openspec(['init', '--tools', 'none'], twin.dir)
    const binaryRemoved = removedBy(before, listTree(twin.dir))

    const listed = await runJson<InitDoc>(preOpsx(), INIT)

    const files = listed.doc.opsx.found.filter((f): f is string => typeof f === 'string')
    // `found` also names the root config files whose block is stripped (CLAUDE.md), which the
    // binary keeps; every other entry is a file it deletes.
    expect(files.filter((f) => f !== 'CLAUDE.md').toSorted()).toEqual(binaryRemoved)
  }, 120_000)
})

describe('a file at that path that is not OpenSpec’s survives', () => {
  test('a file that does not open as the released template is neither listed nor removed (the binary deletes it)', async () => {
    const twin = preOpsx(USER_AGENTS)
    await openspec(['init', '--tools', 'none'], twin.dir)
    // The recorded difference: the binary deletes a file at this path whatever it holds.
    expect(existsSync(join(twin.dir, AGENTS))).toBe(false)

    const p = preOpsx(USER_AGENTS)
    expect((await leftovers(p)).some((m) => m.includes(AGENTS))).toBe(false)
    const listed = await runJson<InitDoc>(p, [...INIT, '--remove-opsx'])
    expect(listed.exitCode).toBe(0)
    expect(listed.doc.opsx.found).not.toContain(AGENTS)
    expect(readFileSync(join(p.dir, AGENTS), 'utf8')).toBe(USER_AGENTS)
  }, 120_000)

  test('a block of OpenSpec markers alone is not the released template', async () => {
    const p = preOpsx(OPENSPEC_BLOCK)
    const listed = await runJson<InitDoc>(p, [...INIT, '--remove-opsx'])
    expect(listed.doc.opsx.found).not.toContain(AGENTS)
    expect(existsSync(join(p.dir, AGENTS))).toBe(true)
  }, 120_000)

  test('no other file under openspec/ is read or listed for it', async () => {
    const p = preOpsx(USER_AGENTS)
    write(p.dir, 'openspec/notes.md', AGENTS_MD)
    write(p.dir, 'openspec/specs/billing/AGENTS.md', AGENTS_MD)
    write(p.dir, 'openspec/changes/archive/old/AGENTS.md', AGENTS_MD)
    write(p.dir, 'docs/AGENTS.md', AGENTS_MD)

    expect((await leftovers(p)).filter((m) => /AGENTS\.md|notes\.md/.test(m))).toEqual([])
    const listed = await runJson<InitDoc>(p, [...INIT, '--remove-opsx'])
    expect(listed.doc.opsx.found).toEqual(['CLAUDE.md'])
    for (const rel of [
      'openspec/notes.md',
      'openspec/specs/billing/AGENTS.md',
      'openspec/changes/archive/old/AGENTS.md',
      'docs/AGENTS.md',
    ]) {
      expect(readFileSync(join(p.dir, rel), 'utf8'), rel).toBe(AGENTS_MD)
    }
  }, 120_000)
})

describe('a link at that path is never followed out of the project', () => {
  test('a marked file behind a symlink is left alone, as the binary leaves it', async () => {
    const outsideTwin = scratch()
    write(outsideTwin, 'AGENTS.md', AGENTS_MD)
    const twin = preOpsx()
    unlinkSync(join(twin.dir, AGENTS))
    symlinkSync(join(outsideTwin, 'AGENTS.md'), join(twin.dir, AGENTS))
    await openspec(['init', '--tools', 'none'], twin.dir)
    expect(readFileSync(join(outsideTwin, 'AGENTS.md'), 'utf8')).toBe(AGENTS_MD)

    const outside = scratch()
    write(outside, 'AGENTS.md', AGENTS_MD)
    const p = preOpsx()
    unlinkSync(join(p.dir, AGENTS))
    symlinkSync(join(outside, 'AGENTS.md'), join(p.dir, AGENTS))

    const result = await runJson<InitDoc>(p, [...INIT, '--remove-opsx'])

    expect(result.exitCode).toBe(0)
    expect(result.doc.opsx.found).not.toContain(AGENTS)
    expect(readFileSync(join(outside, 'AGENTS.md'), 'utf8')).toBe(AGENTS_MD)
    expect(existsSync(join(p.dir, AGENTS))).toBe(true)
    expect((await leftovers(p)).some((m) => m.includes(AGENTS))).toBe(false)
  }, 120_000)
})

/** A pre-opsx project whose `openspec/` is a link to `realspec/`, which holds the file. */
function linkedOpenspec(): Project {
  const p = project()
  write(p.dir, 'realspec/config.yaml', 'schema: feat\n')
  write(p.dir, `realspec/AGENTS.md`, AGENTS_MD)
  symlinkSync('realspec', join(p.dir, 'openspec'))
  return p
}

describe('a linked openspec/ is never read for it, even one resolving inside the project', () => {
  test('the binary keeps the file behind a linked openspec/, and so does cospec', async () => {
    const twin = linkedOpenspec()
    const binary = await openspec(['init', '--tools', 'none'], twin.dir)
    expect(binary.exitCode).toBe(0)
    expect(readFileSync(join(twin.dir, 'realspec/AGENTS.md'), 'utf8')).toBe(AGENTS_MD)

    const p = linkedOpenspec()
    expect((await leftovers(p)).some((m) => m.includes(AGENTS))).toBe(false)
    const result = await runJson<InitDoc>(p, [...INIT, '--remove-opsx'])

    expect(result.exitCode).toBe(0)
    expect(result.doc.opsx.found).not.toContain(AGENTS)
    expect(readFileSync(join(p.dir, 'realspec/AGENTS.md'), 'utf8')).toBe(AGENTS_MD)
  }, 120_000)
})
