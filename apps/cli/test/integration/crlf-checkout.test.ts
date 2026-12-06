// A Windows checkout (`core.autocrlf`) or an editor that adds a BOM changes the bytes of every
// committed generated file and nothing a user wrote (harness-write-safety, verification 4):
// through the real CLI, `update --check` finds no drift, `update` rewrites nothing and writes no
// sidecar, and `doctor` has no drift or stale-sidecar finding.

import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanupAll, listTree } from '../fixtures/support.ts'
import { type Project, project, run, runJson, snapshot } from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

const GENERATED = ['.claude/', '.clinerules/', '.cline/', '.gemini/', 'openspec/schemas/']

async function installed(): Promise<Project> {
  const p = project()
  const init = await run(p, ['init', '--harness', 'claude,cline,gemini', '--no-gate'])
  expect(init.exitCode).toBe(0)
  return p
}

/** Rewrite every generated file the way `transform` says; returns how many it touched. */
function checkout(dir: string, transform: (text: string) => string): number {
  const files = listTree(dir).filter(
    (rel) => GENERATED.some((prefix) => rel.startsWith(prefix)) && rel !== '.claude/settings.json',
  )
  for (const rel of files) {
    writeFileSync(join(dir, rel), transform(readFileSync(join(dir, rel), 'utf8')))
  }
  return files.length
}

const CHECKOUTS: [string, (text: string) => string][] = [
  ['CRLF line endings', (text) => text.replaceAll('\n', '\r\n')],
  ['a BOM', (text) => `﻿${text}`],
  ['a BOM and CRLF', (text) => `﻿${text.replaceAll('\n', '\r\n')}`],
]

describe('a checkout that changes only line endings or adds a BOM is not drift', () => {
  for (const [name, transform] of CHECKOUTS) {
    test(`${name}: update --check, update and doctor agree nothing changed`, async () => {
      const p = await installed()
      expect(checkout(p.dir, transform)).toBeGreaterThan(100)
      const before = snapshot(p.dir)

      const check = await runJson<{ files: { path: string; outcome: string }[] }>(p, [
        'update',
        '--check',
      ])
      expect(check.exitCode).toBe(0)
      expect(check.doc.files.filter((f) => f.outcome !== 'unchanged')).toEqual([])

      const update = await run(p, ['update'])
      expect(update.exitCode).toBe(0)
      expect(update.stdout).toContain('everything up to date')
      expect(update.stdout).not.toContain('.cospec-new')
      expect(snapshot(p.dir)).toEqual(before)

      const doctor = await runJson<{ findings: { check: string; message: string }[] }>(p, [
        'doctor',
      ])
      expect(
        doctor.doc.findings.filter((f) =>
          ['drift', 'stale-sidecar', 'schema-missing'].includes(f.check),
        ),
      ).toEqual([])
    }, 120_000)
  }

  test('a real edit in a CRLF checkout is still kept with its sidecar', async () => {
    const p = await installed()
    checkout(p.dir, CHECKOUTS[0]![1])
    const file = join(p.dir, '.claude/skills/cospec-propose/SKILL.md')
    writeFileSync(file, `${readFileSync(file, 'utf8')}Our team step.\r\n`)

    const update = await run(p, ['update'])

    expect(update.exitCode).toBe(0)
    expect(listTree(p.dir).filter((rel) => rel.endsWith('.cospec-new'))).toEqual([
      '.claude/skills/cospec-propose/SKILL.md.cospec-new',
    ])
  }, 120_000)
})
