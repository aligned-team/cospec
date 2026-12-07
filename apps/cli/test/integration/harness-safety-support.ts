// Shared helpers for the harness write-safety rows (harness-write-safety): a temp project with a
// sandboxed home, links and locked directories, and the OpenSpec leftovers a pre-opsx project holds.

import { createHash } from 'node:crypto'
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import { OPENSPEC_AGENTS_0_23_0 } from '../fixtures/openspec-released-agents-md.ts'
import { releasedBlock, releasedOpsx } from '../fixtures/released-leftovers.ts'
import { cospec, mkTempRepo, oracleEnv, type SpawnResult } from '../fixtures/support.ts'

export interface Project {
  dir: string
  /** HOME, the XDG dirs and CODEX_HOME all under a private temp dir (the home sandbox). */
  env: Record<string, string>
}

/** A fresh git work tree with a sandboxed home; removed by `cleanupAll()`. */
export function project(): Project {
  return { dir: mkTempRepo({ git: true }), env: oracleEnv(mkTempRepo()) }
}

/** A fresh temp directory outside every project, for a link target. */
export function scratch(): string {
  return mkTempRepo()
}

export function write(dir: string, rel: string, text: string): void {
  mkdirSync(dirname(join(dir, rel)), { recursive: true })
  writeFileSync(join(dir, rel), text)
}

export function run(p: Project, args: string[]): Promise<SpawnResult> {
  return cospec(args, { cwd: p.dir, env: p.env })
}

/** Run, expecting one `--json` document on stdout. */
export async function runJson<T>(
  p: Project,
  args: string[],
): Promise<{ exitCode: number; stderr: string; doc: T }> {
  const result = await run(p, [...args, '--json'])
  return { exitCode: result.exitCode, stderr: result.stderr, doc: JSON.parse(result.stdout) as T }
}

/** The machine-global `delivery` the project's runs honour (the sandbox's config file). */
export function setDelivery(p: Project, delivery: 'skills' | 'commands' | 'both'): void {
  const dir = join(p.env.XDG_CONFIG_HOME!, 'openspec')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'config.json'), `${JSON.stringify({ delivery })}\n`)
}

/**
 * Move the directory at `rel` to a fresh folder under `target` and leave a symlink in its
 * place, so the files an earlier run wrote now live behind a link. Returns the moved folder.
 */
export function relink(dir: string, rel: string, target: string): string {
  const moved = join(target, 'moved')
  renameSync(join(dir, rel), moved)
  symlinkSync(moved, join(dir, rel))
  return moved
}

/** Whether a directory can be made unreadable and unwritable here (not for root, not on Windows). */
export const CAN_LOCK = process.platform !== 'win32' && process.getuid?.() !== 0

/** An empty directory no run can write into; restore it with `unlock` before the temp dir goes. */
export function lock(dir: string, rel: string): void {
  mkdirSync(join(dir, rel), { recursive: true })
  chmodSync(join(dir, rel), 0)
}

export function unlock(dir: string, rel: string): void {
  chmodSync(join(dir, rel), 0o755)
}

/**
 * Every file under `dir` mapped to the sha256 of its bytes, skipping `.git` and the top-level
 * names in `skip` (a locked directory cannot be listed).
 */
export function snapshot(dir: string, skip: readonly string[] = []): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (rel: string): void => {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.name === '.git' || (rel === '' && skip.includes(entry.name))) continue
      if (entry.isDirectory()) walk(child)
      else if (entry.isFile()) {
        out[child] = createHash('sha256')
          .update(readFileSync(join(dir, child)))
          .digest('hex')
      }
    }
  }
  walk('')
  return out
}

/**
 * Make `openspec/.cospec-manifest.json` one an older cospec wrote (its `cospecVersion`), so the
 * next run has to rewrite it: a run leaves an up-to-date manifest as it is. `at` is the file to
 * edit when the manifest lives elsewhere (behind a link).
 */
export function staleManifest(dir: string, at = join(dir, 'openspec/.cospec-manifest.json')): void {
  const manifest = JSON.parse(readFileSync(at, 'utf8')) as Record<string, unknown>
  writeFileSync(at, `${JSON.stringify({ ...manifest, cospecVersion: 'cospec@0.0.1' }, null, 2)}\n`)
}

export function read(dir: string, rel: string): string {
  return readFileSync(join(dir, rel), 'utf8')
}

export interface FailedEntry {
  path: string
  error: string
}

/** What `init --json` and `update --json` carry of a run's failures. */
export interface FailedDoc {
  failed: FailedEntry[]
}

/** The text of a run: both streams, since a refusal may be told on either. */
export function outputOf(result: SpawnResult): string {
  return `${result.stdout}\n${result.stderr}`
}

// What the pinned binary's opsx-era and pre-opsx releases leave behind, byte for byte as they
// wrote it (`released-leftovers.ts`): a Claude skill and command of the pinned binary's own `init`
// output, and the OpenSpec block 0.23.0 wrote into a root config file.
export const OPSX_SKILL = releasedOpsx('.claude/skills/openspec-explore/SKILL.md')

export const OPSX_COMMAND = releasedOpsx('.claude/commands/opsx/explore.md')

export const OPENSPEC_BLOCK = `${releasedBlock()}\n`

export const CLAUDE_MD = `# Project rules\n\nKeep tests fast.\n\n${OPENSPEC_BLOCK}`

/**
 * A pre-opsx `openspec/AGENTS.md`: the `agentsTemplate` of the 0.23.0 release, written whole by
 * `openspec init` and `openspec update` (no marker pair), as captured from the published package.
 */
export const AGENTS_MD = OPENSPEC_AGENTS_0_23_0

/** The leftover files `--remove-opsx` would delete or strip in a project built by `opsxLeftovers`. */
export const OPSX_LEFTOVER_PATHS = [
  '.claude/skills/openspec-explore/SKILL.md',
  '.claude/commands/opsx/explore.md',
  'CLAUDE.md',
  'openspec/AGENTS.md',
] as const

/** Plant every kind of OpenSpec leftover a project can hold (each under `OPSX_LEFTOVER_PATHS`). */
export function opsxLeftovers(dir: string): void {
  write(dir, 'openspec/config.yaml', 'schema: feat\n')
  write(dir, '.claude/skills/openspec-explore/SKILL.md', OPSX_SKILL)
  write(dir, '.claude/commands/opsx/explore.md', OPSX_COMMAND)
  write(dir, 'CLAUDE.md', CLAUDE_MD)
  write(dir, 'openspec/AGENTS.md', AGENTS_MD)
}
