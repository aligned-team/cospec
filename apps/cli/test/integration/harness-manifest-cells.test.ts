// The manifest, cell by cell (harness-write-safety design, "The manifest, cell by cell"): every
// state of `openspec/.cospec-manifest.json` × every checkout × what else a run has to do × every
// mode, through the real CLI. Each expected cell is `main`'s (taken from `main` on the same
// input) except where the design table names the plan's sentence that changes it. The rule
// behind the cells: a plan (`--check`, `--dry-run`) consults whether the manifest can be written
// only when a removal would follow it; with nothing pending it keeps `main`'s verdict, and a real
// run that has to write a manifest it cannot lists it under `Failed:` and exits 1.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import {
  cleanup,
  cleanupAll,
  mkTempRepo,
  oracleEnv,
  type SpawnResult,
} from '../fixtures/support.ts'
import { CAN_LOCK, outputOf, type Project, run, snapshot } from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

const MANIFEST = 'openspec/.cospec-manifest.json'
const ORPHAN = '.claude/commands/cospec/zz-orphan.md'
const MISSING = '.claude/skills/cospec-explore/SKILL.md'

type State = 'absent' | 'identical' | 'crlf' | 'bom' | 'stale' | 'new-records' | 'gone-records'
type Checkout = 'writable' | 'ro-dir' | 'ro-file' | 'dir' | 'loop' | 'linked'
type Pending = 'none' | 'writes' | 'removals'
type Mode = 'update' | 'check' | 'dry-run' | 'init'
const MODES: readonly Mode[] = ['update', 'check', 'dry-run', 'init']

// Tokens: X0/X1 the exit code; F the manifest listed under `Failed:` (`Failures:` in a dry run);
// B `Cleanup skipped`; D (a plan) the orphan's removal planned; K (a run) the orphan still there;
// M (a run) the manifest path changed on disk (rewritten, or a link replaced by a file).
type Row = [State, Checkout, Pending, update: string, check: string, dryRun: string, init: string]

// prettier-ignore
const CELLS: readonly Row[] = [
  // state, checkout, also pending; then update, update --check, update --dry-run, init
  ['absent', 'writable', 'none', 'X0 M', 'X1', 'X0', 'X0 M'],
  ['absent', 'writable', 'writes', 'X0 M', 'X1', 'X0', 'X0 M'],
  ['absent', 'writable', 'removals', 'X0 M', 'X1 D', 'X0 D', 'X0 M'],
  ['absent', 'ro-dir', 'none', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['absent', 'ro-dir', 'writes', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['absent', 'ro-dir', 'removals', 'X1 F B K', 'X1 F B', 'X1 F B', 'X1 F B K'],
  ['absent', 'dir', 'none', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['absent', 'dir', 'writes', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['absent', 'dir', 'removals', 'X1 F B K', 'X1 F B', 'X1 F B', 'X1 F B K'],
  ['absent', 'loop', 'none', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['absent', 'loop', 'writes', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['absent', 'loop', 'removals', 'X1 F B K', 'X1 F B', 'X1 F B', 'X1 F B K'],
  ['identical', 'writable', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['identical', 'writable', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['identical', 'writable', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['identical', 'ro-dir', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['identical', 'ro-dir', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['identical', 'ro-dir', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['identical', 'ro-file', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['identical', 'ro-file', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['identical', 'ro-file', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['identical', 'linked', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['identical', 'linked', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['identical', 'linked', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['crlf', 'writable', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['crlf', 'writable', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['crlf', 'writable', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['crlf', 'ro-dir', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['crlf', 'ro-dir', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['crlf', 'ro-dir', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['crlf', 'ro-file', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['crlf', 'ro-file', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['crlf', 'ro-file', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['crlf', 'linked', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['crlf', 'linked', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['crlf', 'linked', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['bom', 'writable', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['bom', 'writable', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['bom', 'writable', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['bom', 'ro-dir', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['bom', 'ro-dir', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['bom', 'ro-dir', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['bom', 'ro-file', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['bom', 'ro-file', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['bom', 'ro-file', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['bom', 'linked', 'none', 'X0', 'X0', 'X0', 'X0'],
  ['bom', 'linked', 'writes', 'X0', 'X1', 'X0', 'X0'],
  ['bom', 'linked', 'removals', 'X0', 'X1 D', 'X0 D', 'X0'],
  ['stale', 'writable', 'none', 'X0 M', 'X0', 'X0', 'X0 M'],
  ['stale', 'writable', 'writes', 'X0 M', 'X1', 'X0', 'X0 M'],
  ['stale', 'writable', 'removals', 'X0 M', 'X1 D', 'X0 D', 'X0 M'],
  ['stale', 'ro-dir', 'none', 'X1 F', 'X0', 'X0', 'X1 F'],
  ['stale', 'ro-dir', 'writes', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['stale', 'ro-dir', 'removals', 'X1 F B K', 'X1 F B', 'X1 F B', 'X1 F B K'],
  ['stale', 'ro-file', 'none', 'X0 M', 'X0', 'X0', 'X0 M'],
  ['stale', 'ro-file', 'writes', 'X0 M', 'X1', 'X0', 'X0 M'],
  ['stale', 'ro-file', 'removals', 'X0 M', 'X1 D', 'X0 D', 'X0 M'],
  ['stale', 'linked', 'none', 'X1 F', 'X0', 'X0', 'X1 F'],
  ['stale', 'linked', 'writes', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['stale', 'linked', 'removals', 'X1 F B K', 'X1 F B', 'X1 F B', 'X1 F B K'],
  ['new-records', 'writable', 'none', 'X0 M', 'X1', 'X0', 'X0 M'],
  ['new-records', 'writable', 'writes', 'X0 M', 'X1', 'X0', 'X0 M'],
  ['new-records', 'writable', 'removals', 'X0 M', 'X1 D', 'X0 D', 'X0 M'],
  ['new-records', 'ro-dir', 'none', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['new-records', 'ro-dir', 'writes', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['new-records', 'ro-dir', 'removals', 'X1 F B K', 'X1 F B', 'X1 F B', 'X1 F B K'],
  ['new-records', 'ro-file', 'none', 'X0 M', 'X1', 'X0', 'X0 M'],
  ['new-records', 'ro-file', 'writes', 'X0 M', 'X1', 'X0', 'X0 M'],
  ['new-records', 'ro-file', 'removals', 'X0 M', 'X1 D', 'X0 D', 'X0 M'],
  ['new-records', 'linked', 'none', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['new-records', 'linked', 'writes', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['new-records', 'linked', 'removals', 'X1 F B K', 'X1 F B', 'X1 F B', 'X1 F B K'],
  ['gone-records', 'writable', 'none', 'X0 M', 'X0', 'X0', 'X0 M'],
  ['gone-records', 'writable', 'writes', 'X0 M', 'X1', 'X0', 'X0 M'],
  ['gone-records', 'writable', 'removals', 'X0 M', 'X1 D', 'X0 D', 'X0 M'],
  ['gone-records', 'ro-dir', 'none', 'X1 F', 'X0', 'X0', 'X1 F'],
  ['gone-records', 'ro-dir', 'writes', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['gone-records', 'ro-dir', 'removals', 'X1 F B K', 'X1 F B', 'X1 F B', 'X1 F B K'],
  ['gone-records', 'ro-file', 'none', 'X0 M', 'X0', 'X0', 'X0 M'],
  ['gone-records', 'ro-file', 'writes', 'X0 M', 'X1', 'X0', 'X0 M'],
  ['gone-records', 'ro-file', 'removals', 'X0 M', 'X1 D', 'X0 D', 'X0 M'],
  ['gone-records', 'linked', 'none', 'X1 F', 'X0', 'X0', 'X1 F'],
  ['gone-records', 'linked', 'writes', 'X1 F', 'X1', 'X0', 'X1 F'],
  ['gone-records', 'linked', 'removals', 'X1 F B K', 'X1 F B', 'X1 F B', 'X1 F B K'],
]

let template: string

beforeAll(async () => {
  template = mkTempRepo({ git: true })
  const made = await run({ dir: template, env: oracleEnv(mkTempRepo()) }, [
    'init',
    '--harness',
    'claude,gemini',
    '--no-gate',
    '--yes',
  ])
  expect(made.exitCode).toBe(0)
}, 120_000)

/**
 * A copy of the template in the given state, with its pending work, not yet locked; `roots` are
 * the temporary directories it made, which the walk removes once its cell is read.
 */
function prepare(
  state: State,
  pending: Pending,
): { p: Project; outside: string; harness: string; roots: string[] } {
  const dir = join(mkTempRepo(), 'project')
  cpSync(template, dir, { recursive: true, verbatimSymlinks: true })
  const outside = mkTempRepo()
  const home = mkTempRepo()
  const manifest = join(dir, MANIFEST)
  const text = (): string => readFileSync(manifest, 'utf8')
  let harness = 'claude,gemini'
  switch (state) {
    case 'absent':
      rmSync(manifest)
      break
    case 'identical':
      break
    case 'crlf':
      writeFileSync(manifest, text().replaceAll('\n', '\r\n'))
      break
    case 'bom':
      writeFileSync(manifest, `﻿${text().replaceAll('\n', '\r\n')}`)
      break
    case 'stale': {
      const doc = JSON.parse(text()) as Record<string, unknown>
      writeFileSync(
        manifest,
        `${JSON.stringify({ ...doc, cospecVersion: 'cospec@0.0.1' }, null, 2)}\n`,
      )
      break
    }
    case 'new-records': {
      // A record is added only beside a write: here, the schema it records is missing.
      const doc = JSON.parse(text()) as { files: Record<string, string> }
      delete doc.files['openspec/schemas/feat/schema.yaml']
      rmSync(join(dir, 'openspec/schemas/feat/schema.yaml'))
      writeFileSync(manifest, `${JSON.stringify(doc, null, 2)}\n`)
      break
    }
    case 'gone-records':
      // A harness folder deleted by hand: the manifest still records its TOML commands.
      rmSync(join(dir, '.gemini'), { recursive: true })
      rmSync(join(dir, 'GEMINI.md'), { force: true })
      harness = 'claude'
      break
  }
  if (pending === 'writes') rmSync(join(dir, MISSING))
  if (pending === 'removals')
    cpSync(join(dir, '.claude/commands/cospec/explore.md'), join(dir, ORPHAN))
  return {
    p: { dir, env: oracleEnv(home) },
    outside,
    harness,
    roots: [dirname(dir), outside, home],
  }
}

function lock(dir: string, outside: string, checkout: Checkout): () => void {
  const manifest = join(dir, MANIFEST)
  switch (checkout) {
    case 'writable':
      return () => {}
    case 'ro-dir':
      chmodSync(join(dir, 'openspec'), 0o555)
      return () => chmodSync(join(dir, 'openspec'), 0o755)
    case 'ro-file':
      chmodSync(manifest, 0o444)
      return () => {
        if (existsSync(manifest)) chmodSync(manifest, 0o644)
      }
    case 'dir':
      rmSync(manifest, { force: true })
      mkdirSync(join(manifest, 'keep'), { recursive: true })
      writeFileSync(join(manifest, 'keep/file'), 'kept\n')
      return () => {}
    case 'loop':
      // The path is a link to itself: nothing can be read there, and nothing written through it.
      rmSync(manifest, { force: true })
      symlinkSync('.cospec-manifest.json', manifest)
      return () => {}
    case 'linked':
      renameSync(manifest, join(outside, 'manifest.json'))
      symlinkSync(join(outside, 'manifest.json'), manifest)
      return () => {}
  }
}

/** What stands at the manifest path: a link, a directory, the file's bytes, or nothing. */
function manifestOnDisk(dir: string): string {
  const path = join(dir, MANIFEST)
  try {
    const stats = lstatSync(path)
    if (stats.isSymbolicLink()) return 'link'
    if (stats.isDirectory()) return 'dir'
  } catch {
    return 'none'
  }
  return readFileSync(path, 'latin1')
}

const PLANNED_ORPHAN = /^\s+(removed|delete)\s+\.claude\/commands\/cospec\/zz-orphan\.md/m
const MANIFEST_FAILED = /^ {2}openspec\/\.cospec-manifest\.json {2}\S/m

function tokens(
  mode: Mode,
  pending: Pending,
  result: SpawnResult,
  dir: string,
  before: string,
): string {
  const out = outputOf(result)
  const t = [`X${result.exitCode}`]
  if (MANIFEST_FAILED.test(out)) t.push('F')
  if (out.includes('Cleanup skipped')) t.push('B')
  if (mode === 'check' || mode === 'dry-run') {
    if (PLANNED_ORPHAN.test(out)) t.push('D')
  } else {
    if (pending === 'removals' && existsSync(join(dir, ORPHAN))) t.push('K')
    if (manifestOnDisk(dir) !== before) t.push('M')
  }
  return t.join(' ')
}

const ARGS: Record<Exclude<Mode, 'init'>, string[]> = {
  update: ['update'],
  check: ['update', '--check'],
  'dry-run': ['update', '--dry-run'],
}

/** Run one mode on a fresh copy and return its tokens, checking what every cell must hold. */
async function walk(
  state: State,
  checkout: Checkout,
  pending: Pending,
  mode: Mode,
): Promise<string> {
  const { p, outside, harness, roots } = prepare(state, pending)
  const unlock = lock(p.dir, outside, checkout)
  try {
    const before = manifestOnDisk(p.dir)
    const outsideBefore = snapshot(outside)
    const tree = snapshot(p.dir)
    const args = mode === 'init' ? ['init', '--harness', harness, '--no-gate', '--yes'] : ARGS[mode]
    const result = await run(p, args)
    // Never a bare errno, and nothing outside the project is written.
    expect(result.stderr).not.toMatch(/^cospec: E[A-Z]+:/m)
    expect(snapshot(outside)).toEqual(outsideBefore)
    // A plan writes nothing.
    if (mode === 'check' || mode === 'dry-run') expect(snapshot(p.dir)).toEqual(tree)
    return tokens(mode, pending, result, p.dir, before)
  } finally {
    unlock()
    // Removed with its cell, so the suite's last hook has only the template left to remove.
    for (const root of roots) cleanup(root)
  }
}

const GROUPS = [...new Set(CELLS.map(([state, checkout]) => `${state} ${checkout}`))]

describe.skipIf(!CAN_LOCK)('the manifest, cell by cell', () => {
  test('the table covers every reachable cell', () => {
    const states: State[] = [
      'absent',
      'identical',
      'crlf',
      'bom',
      'stale',
      'new-records',
      'gone-records',
    ]
    const checkouts: Checkout[] = ['writable', 'ro-dir', 'ro-file', 'dir', 'loop', 'linked']
    const pendings: Pending[] = ['none', 'writes', 'removals']
    const expected: string[] = []
    for (const state of states) {
      for (const checkout of checkouts) {
        // No file to lock or link when there is none; a directory or a link loop at the path holds
        // no manifest.
        if (state === 'absent' && (checkout === 'ro-file' || checkout === 'linked')) continue
        if (state !== 'absent' && (checkout === 'dir' || checkout === 'loop')) continue
        for (const pending of pendings) expected.push(`${state} ${checkout} ${pending}`)
      }
    }
    expect(CELLS.map(([s, c, p]) => `${s} ${c} ${p}`)).toEqual(expected)
  })

  for (const group of GROUPS) {
    test(
      group,
      async () => {
        const rows = CELLS.filter(([state, checkout]) => `${state} ${checkout}` === group)
        const actual = await Promise.all(
          // Every cell runs on its own copy of the template, so they can run side by side.
          rows.map(async ([state, checkout, pending]) => [
            state,
            checkout,
            pending,
            ...(await Promise.all(MODES.map((mode) => walk(state, checkout, pending, mode)))),
          ]),
        )
        expect(actual).toEqual(rows)
      },
      300_000,
    )
  }
})
