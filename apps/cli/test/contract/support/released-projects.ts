// Shared scaffolding for the released-output contract tests: a project tree as a plain
// `{ relpath: bytes }` record, the pinned binary's own `init` and `update` run in a private
// sandbox, and the helpers both differentials use to compare what two tools did to one tree.
//
// Nothing here knows cospec's classifier: the tests built on it compare cospec to the pinned
// OpenSpec binary (the oracle), and the expectations they compute come from the pinned dist's
// own functions, never from cospec's.

import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

import { mkTempRepo, oracleEnv } from '../../fixtures/support.ts'
import { CAPTURE_GLOBAL_CONFIG } from './upstream-init-capture.ts'
import { oracle, oracleSpawn } from './upstream-oracle.ts'

/** A project tree: project-relative path to the bytes the file holds. */
export type Tree = Map<string, Buffer>

/** One sandbox: a git project, and the private HOME the pinned binary and cospec share. */
export interface Sandbox {
  root: string
  project: string
  home: string
  env: Record<string, string>
}

/** A fresh sandbox with an empty git project, never inside a tree that has openspec installed. */
export function newSandbox(): Sandbox {
  const root = mkTempRepo()
  const project = join(root, 'project')
  mkdirSync(project)
  if (Bun.spawnSync(['git', 'init', '-q'], { cwd: project }).exitCode !== 0) {
    throw new Error('released-projects: git init failed')
  }
  const env = oracleEnv(root)
  return { root, project, home: env.HOME!, env }
}

/** Every file under `root` (skipping `.git`), as bytes. */
export function readTree(root: string): Tree {
  const tree: Tree = new Map()
  const walk = (abs: string): void => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (entry.name === '.git') continue
      const full = join(abs, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile())
        tree.set(relative(root, full).split(sep).join('/'), readFileSync(full))
    }
  }
  walk(root)
  return new Map([...tree].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/** Write `files` under `root`, creating directories. */
export function writeTree(root: string, files: ReadonlyMap<string, Buffer | string>): void {
  for (const [rel, bytes] of files) {
    const abs = join(root, rel)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, bytes)
  }
}

export const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/** What an operation did to a tree, by path. */
export interface TreeDiff {
  /** In `before`, absent from `after`. */
  deleted: string[]
  /** In both, with different bytes. */
  changed: string[]
  /** Absent from `before`, in `after`. */
  added: string[]
}

export function diffTrees(before: Tree, after: Tree): TreeDiff {
  const deleted = [...before.keys()].filter((p) => !after.has(p))
  const changed = [...before.keys()].filter(
    (p) => after.has(p) && sha(before.get(p)!) !== sha(after.get(p)!),
  )
  const added = [...after.keys()].filter((p) => !before.has(p))
  return { deleted, changed, added }
}

/**
 * The deleted paths whose bytes reappear verbatim at an added path: a file a tool moved. A
 * move is not a removal, so a differential must not count it as one.
 */
export function movedAway(before: Tree, after: Tree, diff: TreeDiff): Set<string> {
  const added = new Set(diff.added.map((p) => sha(after.get(p)!)))
  return new Set(diff.deleted.filter((p) => added.has(sha(before.get(p)!))))
}

/** Run the pinned binary's `init --tools <tools>` into `sandbox.project`, as the captures do. */
export async function pinnedInit(
  sandbox: Sandbox,
  tools: string,
  globalConfig: object = CAPTURE_GLOBAL_CONFIG,
): Promise<void> {
  const configDir = join(sandbox.env.XDG_CONFIG_HOME!, 'openspec')
  mkdirSync(configDir, { recursive: true })
  writeFileSync(join(configDir, 'config.json'), JSON.stringify(globalConfig, null, 2))
  const spawn = oracleSpawn(['--no-color', 'init', '--tools', tools], sandbox.root, {
    runtime: 'node',
    cwd: sandbox.project,
  })
  const proc = Bun.spawn(spawn.cmd, {
    cwd: spawn.cwd,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...spawn.env, USERPROFILE: sandbox.home },
  })
  const [stderr, exitCode] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
  if (exitCode !== 0) throw new Error(`pinned init --tools ${tools} failed: ${stderr}`)
}

/**
 * The pinned binary's non-interactive `update` over the sandbox's project (`CI=1`, no TTY). It
 * removes only what it proves unedited release output, all or nothing, unless `force`.
 */
export async function pinnedUpdate(sandbox: Sandbox, force = false): Promise<void> {
  const run = await oracle(['--no-color', 'update', ...(force ? ['--force'] : [])], sandbox.root, {
    runtime: 'node',
    cwd: sandbox.project,
    env: { CI: '1', USERPROFILE: sandbox.home },
  })
  if (run.exitCode !== 0) {
    throw new Error(`pinned update${force ? ' --force' : ''} exited ${run.exitCode}\n${run.stderr}`)
  }
}

/** Strict UTF-8 validity, as cospec decodes a file it judges. */
export function isValidUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    return true
  } catch (err) {
    if (err instanceof TypeError) return false
    throw err
  }
}

/** The lenient text the pinned binary reads a file as (`readFileSync(path, 'utf8')`). */
export const lenientText = (bytes: Uint8Array): string => Buffer.from(bytes).toString('utf8')
