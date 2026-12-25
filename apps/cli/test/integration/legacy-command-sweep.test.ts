// Pre-opsx leftovers are found for every tool (design decision 12, verification 9.1): every
// entry of the pinned binary's `LEGACY_SLASH_COMMAND_PATHS` that belongs to a harness row, so
// directory entries with their `managedFileNames`, `.opencode/command/` and
// `.qwen/commands/*.toml` included. Driven through doctor, `init --json` and `--remove-opsx`.

import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { HARNESS_NAMES } from '../../src/harness/adapters.ts'
import { isReleasedPath } from '../../src/harness/released-output.ts'
import { newSandbox, pinnedInit, readTree } from '../contract/support/released-projects.ts'
import { openspecPackageDir } from '../fixtures/openspec-package.ts'
import { corpusHomeFile, tryCorpusFile } from '../fixtures/released-leftovers.ts'
import { cleanupAll, cospec, mkTempRepo, oracleEnv } from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'

afterAll(cleanupAll)

type UpstreamEntry =
  | { type: 'directory'; path: string; managedFileNames: string[] }
  | { type: 'files'; pattern: string | string[] }

const { LEGACY_SLASH_COMMAND_PATHS } = (await import(
  join(openspecPackageDir(), 'dist/core/legacy-cleanup.js')
)) as { LEGACY_SLASH_COMMAND_PATHS: Record<string, UpstreamEntry> }

/** Upstream's entries, every one of which belongs to a row. */
const ENTRIES = Object.entries(LEGACY_SLASH_COMMAND_PATHS)

// A file at the exact name OpenSpec used, carrying its markers but not a name it wrote there: the
// user's (the decoy of the folder test).
const MARKED = '<!-- OPENSPEC:START -->\nOpenSpec instructions\n<!-- OPENSPEC:END -->\n'

const USER_TEXT = '# My notes\n\nNot OpenSpec.\n'

// The pinned binary's own `init` output for the tools whose opsx-era commands sit at the entries
// below, run once. Its bytes are what a release wrote (the pinned release is recognised).
const pinned = await (async () => {
  const sandbox = newSandbox()
  await pinnedInit(sandbox, 'kilocode,opencode,qwen')
  return readTree(sandbox.project)
})()

const pinnedText = (rel: string): string | undefined => pinned.get(rel)?.toString('utf8')

/**
 * Real release bytes for a leftover at `rel`, never a hand-written file:
 * - the 0.23.0 tree's own file when it holds one at that path;
 * - the pinned binary's output for an opsx-era command: Kilo Code's from `.kilo/command/`, where
 *   it now writes, OpenCode's from `commands/`, and Qwen's Markdown command, copied to the
 *   `.kilocode/workflows/`, `command/` and `.toml` names earlier releases gave them;
 * - where no capture of the exact file is kept, the bytes of a real file of the same kind: a Cline
 *   flat rule from its workflow, a Qwen Markdown command from a Markdown one, a Kiro prompt from
 *   the Copilot `.prompt.md` one, Codex's prompt from the 0.23.0 HOME.
 */
function releasedBytes(rel: string): string {
  const name = rel.split('/').at(-1)!
  const found = ((): string | undefined => {
    if (rel.startsWith('.kilocode/workflows/opsx-')) return pinnedText(`.kilo/command/${name}`)
    if (rel.startsWith('.opencode/command/opsx-')) return pinnedText(`.opencode/commands/${name}`)
    if (/^\.qwen\/commands\/opsx-.*\.toml$/.test(rel)) {
      return pinnedText(`.qwen/commands/${name.replace(/\.toml$/, '.md')}`)
    }
    const own = tryCorpusFile(rel)
    if (own !== undefined) return own
    if (rel.startsWith('.clinerules/openspec-'))
      return tryCorpusFile(`.clinerules/workflows/${name}`)
    if (/^\.qwen\/commands\/openspec-.*\.md$/.test(rel)) {
      return tryCorpusFile(`.cursor/commands/${name}`)
    }
    if (rel.startsWith('.kiro/prompts/openspec-')) return tryCorpusFile(`.github/prompts/${name}`)
    if (rel.startsWith('.codex/prompts/openspec-')) return corpusHomeFile(rel)
    return undefined
  })()
  if (found === undefined) throw new Error(`legacy-command-sweep: no release bytes for ${rel}`)
  return found
}

interface Planted {
  /** Files that carry OpenSpec's own content, so a leftover. */
  leftovers: Map<string, string>
  /** Same-shaped files without it, so the user's. */
  decoys: Map<string, string>
  /** Directory entries holding nothing but what OpenSpec wrote. */
  folders: string[]
}

/** The file a wildcard names, spelled as a release spelled it where one did. */
function instance(pattern: string): string {
  const named = pattern.replaceAll('*', 'proposal')
  const alternate = pattern.replaceAll('*', 'propose')
  return !isReleasedPath(named) && isReleasedPath(alternate) ? alternate : named
}

function plantEntries(): Planted {
  const planted: Planted = { leftovers: new Map(), decoys: new Map(), folders: [] }
  for (const [, entry] of ENTRIES) {
    if (entry.type === 'directory') {
      planted.folders.push(entry.path)
      for (const name of entry.managedFileNames) {
        const rel = `${entry.path}/${name}`
        planted.leftovers.set(rel, releasedBytes(rel))
      }
      continue
    }
    for (const pattern of [entry.pattern].flat()) {
      const rel = instance(pattern)
      planted.leftovers.set(rel, releasedBytes(rel))
      // An exact-name pattern (Kilo's) has no same-shaped user file to plant beside it.
      if (pattern.includes('*')) planted.decoys.set(pattern.replaceAll('*', 'notes'), USER_TEXT)
    }
  }
  return planted
}

function write(dir: string, rel: string, text: string): void {
  mkdirSync(dirname(join(dir, rel)), { recursive: true })
  writeFileSync(join(dir, rel), text)
}

function repoWith(planted: Planted): { dir: string; env: Record<string, string> } {
  const dir = mkTempRepo({ git: true })
  write(dir, 'openspec/config.yaml', 'schema: feat\n')
  for (const [rel, text] of [...planted.leftovers, ...planted.decoys]) write(dir, rel, text)
  for (const folder of planted.folders) mkdirSync(join(dir, folder), { recursive: true })
  return { dir, env: oracleEnv(mkTempRepo()) }
}

interface DoctorJson {
  findings: { check: string; message: string }[]
}

describe('pre-opsx leftovers at every LEGACY_SLASH_COMMAND_PATHS entry that has a row', () => {
  test('every entry the pinned binary lists belongs to a row we ship', () => {
    for (const [id] of ENTRIES) expect(HARNESS_NAMES as readonly string[]).toContain(id)
  })

  test('doctor and init --json report each marker-carrying file and no other', async () => {
    const planted = plantEntries()
    const { dir, env } = repoWith(planted)
    const expected = [...planted.leftovers.keys()].toSorted()

    const doctor = await cospec(['doctor', '--json'], { cwd: dir, env })
    const all = (JSON.parse(doctor.stdout) as DoctorJson).findings
    // Release output at a path a release wrote is what `--remove-opsx` deletes (`opsx-leftover`);
    // at a legacy name no release wrote it stays (`opsx-leftover-kept`).
    const pathOf = (message: string): string | undefined => /: (\S+?)(?: —|;|$)/.exec(message)?.[1]
    const at = (check: string): string[] =>
      all
        .filter((f) => f.check === check)
        .map((f) => pathOf(f.message) ?? '')
        .toSorted()
    expect(at('opsx-leftover')).toEqual(expected.filter((rel) => isReleasedPath(rel)))
    expect(at('opsx-leftover-kept')).toEqual(expected.filter((rel) => !isReleasedPath(rel)))
    expect(at('opsx-leftover-kept').length).toBeGreaterThan(0)

    const run = await cospec(['init', '--harness', 'none', '--no-gate', '--json'], {
      cwd: dir,
      env,
    })
    expect(run.exitCode).toBe(0)
    const doc = JSON.parse(run.stdout) as { opsx: { found: string[]; removed: boolean } }
    expect(doc.opsx.found.toSorted()).toEqual(expected)
  }, 120_000)

  test('--remove-opsx removes exactly those, empties each folder and keeps the user files', async () => {
    const planted = plantEntries()
    const { dir, env } = repoWith(planted)
    const run = await cospec(
      ['init', '--harness', 'none', '--no-gate', '--remove-opsx', '--json'],
      {
        cwd: dir,
        env,
      },
    )
    expect(run.exitCode).toBe(0)
    // A file at a path a release wrote goes. One at a legacy name no release wrote (Kiro's
    // prompt, Codex's project-level one: the plant borrows real release bytes for them) is still
    // listed above, but release output at a path where no release put it stays: kept, not deleted.
    for (const [rel, text] of planted.leftovers) {
      if (isReleasedPath(rel)) expect(existsSync(join(dir, rel))).toBe(false)
      else expect(readFileSync(join(dir, rel), 'utf8')).toBe(text)
    }
    for (const [rel, text] of planted.decoys)
      expect(readFileSync(join(dir, rel), 'utf8')).toBe(text)
    // A folder is removed once nothing is left in it, the empty `.lingma` one included.
    for (const folder of planted.folders) expect(existsSync(join(dir, folder))).toBe(false)
  }, 120_000)

  test('a legacy folder holding a user file keeps the folder and the file', async () => {
    const planted: Planted = { leftovers: new Map(), decoys: new Map(), folders: [] }
    for (const name of ['proposal.md', 'apply.md', 'archive.md']) {
      const rel = `.claude/commands/openspec/${name}`
      planted.leftovers.set(rel, releasedBytes(rel))
    }
    // Carries the markers but is not a name OpenSpec wrote there, so it is the user's.
    planted.decoys.set('.claude/commands/openspec/mine.md', MARKED)
    const { dir, env } = repoWith(planted)

    const run = await cospec(
      ['init', '--harness', 'none', '--no-gate', '--remove-opsx', '--json'],
      {
        cwd: dir,
        env,
      },
    )
    expect(run.exitCode).toBe(0)
    expect((JSON.parse(run.stdout) as { opsx: { found: string[] } }).opsx.found.toSorted()).toEqual(
      [...planted.leftovers.keys()].toSorted(),
    )
    expect(readdirSync(join(dir, '.claude/commands/openspec'))).toEqual(['mine.md'])
    expect(readFileSync(join(dir, '.claude/commands/openspec/mine.md'), 'utf8')).toBe(MARKED)
  }, 60_000)

  test('Cline and Qwen exact-named files: only the marker-carrying ones are leftovers', async () => {
    const planted: Planted = { leftovers: new Map(), decoys: new Map(), folders: [] }
    for (const rel of ['.clinerules/openspec-proposal.md', '.qwen/commands/openspec-apply.md']) {
      planted.leftovers.set(rel, releasedBytes(rel))
    }
    // A legacy name without OpenSpec's markers is the user's own rule, and so is any other file.
    planted.decoys.set('.clinerules/openspec-archive.md', USER_TEXT)
    planted.decoys.set('.clinerules/own-rules.md', USER_TEXT)
    const expected = [...planted.leftovers.keys()].toSorted()
    const { dir, env } = repoWith(planted)

    const doctor = await cospec(['doctor', '--json'], { cwd: dir, env })
    const findings = (JSON.parse(doctor.stdout) as DoctorJson).findings.filter(
      (f) => f.check === 'opsx-leftover',
    )
    expect(findings).toHaveLength(expected.length)
    for (const rel of expected)
      expect(findings.some((f) => f.message.includes(` ${rel} `))).toBe(true)
    for (const rel of planted.decoys.keys()) {
      expect(findings.some((f) => f.message.includes(rel))).toBe(false)
    }

    const listed = await cospec(['init', '--harness', 'none', '--no-gate', '--json'], {
      cwd: dir,
      env,
    })
    expect(listed.exitCode).toBe(0)
    expect(
      (JSON.parse(listed.stdout) as { opsx: { found: string[] } }).opsx.found.toSorted(),
    ).toEqual(expected)
    for (const rel of expected) expect(existsSync(join(dir, rel))).toBe(true)

    const removed = await cospec(
      ['init', '--harness', 'none', '--no-gate', '--remove-opsx', '--json'],
      { cwd: dir, env },
    )
    expect(removed.exitCode).toBe(0)
    for (const rel of expected) expect(existsSync(join(dir, rel))).toBe(false)
    for (const [rel, text] of planted.decoys) {
      expect(readFileSync(join(dir, rel), 'utf8')).toBe(text)
    }
  }, 120_000)
})
