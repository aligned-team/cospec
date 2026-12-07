// The tests-owned regenerator for `test/fixtures/released-corpus/v0.23.0.json`: a real
// OpenSpec release's own `init --tools all` output (project tree and the throwaway HOME),
// the one historical capture the edit-aware leftover cleanup is tested against. It holds
// the pre-opsx layouts no 1.17.0 init writes: every legacy command format, all the root
// config blocks, `openspec/AGENTS.md` and the home Codex prompts.
//
// The shape is content-addressed and deduplicated so the file stays small:
//   { version, files: { <project relpath>: <blob id> },
//     home: { <home relpath>: <blob id> }, blobs: { <blob id>: <text> } }
// A blob id is the first 16 hex digits of the file's sha256; the capture refuses a
// collision. Every file is valid UTF-8 text (checked), so a blob is stored as a string.
//
// The corpus never changes on a pin bump: it is a historical release. Re-take it only on
// purpose:
//   COSPEC_FIXTURE_WRITE=1 bun test/contract/support/released-corpus-capture.ts
// (run in apps/cli). The release is installed with `npm install --ignore-scripts` into a
// cache outside the repository, then run under Node in a private HOME/XDG sandbox, the
// capture environment of `upstream-init-capture.ts`. The cache directory is
// `$COSPEC_RELEASE_CACHE`, else `<tmpdir>/cospec-release-cache`; it holds one directory per
// version, and `installRelease` is reused by the manual all-releases differential.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'

import { cleanup, mkTempRepo, oracleEnv } from '../../fixtures/support.ts'

export const CORPUS_DIR = join(import.meta.dir, '../../fixtures/released-corpus')

/** Upstream's own released-output fixtures, byte for byte (see its `SOURCE.md`). */
export const RELEASED_OUTPUT_DIR = join(import.meta.dir, '../../fixtures/released-output')

/** One of those six files, as the raw bytes upstream committed. */
export function readReleasedOutput(name: string): Buffer {
  return readFileSync(join(RELEASED_OUTPUT_DIR, name))
}

/** The release the committed corpus captures. */
export const CORPUS_VERSION = '0.23.0'

export interface ReleasedCorpus {
  version: string
  files: Record<string, string>
  home: Record<string, string>
  blobs: Record<string, string>
}

export function corpusPath(version: string = CORPUS_VERSION): string {
  return join(CORPUS_DIR, `v${version}.json`)
}

export function readCorpus(version: string = CORPUS_VERSION): ReleasedCorpus {
  return JSON.parse(readFileSync(corpusPath(version), 'utf8')) as ReleasedCorpus
}

/** Write a corpus's project tree under `project` and its HOME tree under `home`. */
export function materializeCorpus(corpus: ReleasedCorpus, project: string, home: string): void {
  for (const [root, tree] of [
    [project, corpus.files],
    [home, corpus.home],
  ] as const) {
    for (const [rel, id] of Object.entries(tree)) {
      const text = corpus.blobs[id]
      if (text === undefined) throw new Error(`corpus: ${rel} names the missing blob ${id}`)
      const abs = join(root, rel)
      mkdirSync(dirname(abs), { recursive: true })
      writeFileSync(abs, text)
    }
  }
}

/** Where releases are installed: outside the repository, one directory per version. */
export function releaseCacheDir(): string {
  return process.env.COSPEC_RELEASE_CACHE ?? join(tmpdir(), 'cospec-release-cache')
}

/**
 * Install `@fission-ai/openspec@<version>` into the cache (a no-op when it is already
 * there) and return its `bin/openspec.js`. `--ignore-scripts`: a release's install scripts
 * never run.
 */
export function installRelease(version: string): string {
  const prefix = join(releaseCacheDir(), version)
  const bin = join(prefix, 'node_modules', '@fission-ai', 'openspec', 'bin', 'openspec.js')
  if (existsSync(bin)) return bin
  mkdirSync(prefix, { recursive: true })
  const install = Bun.spawnSync(
    [
      'npm',
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--prefix',
      prefix,
      `@fission-ai/openspec@${version}`,
    ],
    { cwd: prefix, stdout: 'pipe', stderr: 'pipe' },
  )
  if (install.exitCode !== 0 || !existsSync(bin)) {
    throw new Error(`capture: npm install of openspec@${version} failed\n${install.stderr}`)
  }
  return bin
}

function walkFiles(root: string, skip: (rel: string) => boolean): string[] {
  const out: string[] = []
  const walk = (abs: string): void => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const full = join(abs, entry.name)
      const rel = relative(root, full).split(sep).join('/')
      if (skip(rel)) continue
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) out.push(rel)
    }
  }
  walk(root)
  return out.toSorted()
}

const sortedEntries = <T>(record: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(record).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

/** Run a release's `init --tools all` in a fresh sandbox and describe what it wrote. */
export async function captureRelease(version: string): Promise<ReleasedCorpus> {
  const bin = installRelease(version)
  const sandbox = mkTempRepo()
  try {
    const project = join(sandbox, 'project')
    mkdirSync(project)
    if (Bun.spawnSync(['git', 'init', '-q'], { cwd: project }).exitCode !== 0) {
      throw new Error('capture: git init failed')
    }
    const env = oracleEnv(sandbox)
    const home = env.HOME!
    const homeBefore = new Set(walkFiles(home, () => false))
    const proc = Bun.spawn(['node', bin, '--no-color', 'init', '--tools', 'all'], {
      cwd: project,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...env, CI: '1' },
    })
    const [stderr, exitCode] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    await new Response(proc.stdout).text()
    if (exitCode !== 0)
      throw new Error(`capture: openspec@${version} init exited ${exitCode}\n${stderr}`)

    // The sandbox's own XDG/Codex dirs are not a release's output; a tool's home files are.
    const xdgDirs = new Set(['.config', '.local', '.cache'])
    const blobs: Record<string, string> = {}
    const take = (root: string, rels: string[]): Record<string, string> => {
      const tree: Record<string, string> = {}
      for (const rel of rels) {
        const buf = readFileSync(join(root, rel))
        const text = new TextDecoder('utf-8', { fatal: true }).decode(buf)
        if (Buffer.from(text, 'utf8').compare(buf) !== 0) {
          throw new Error(`capture: ${rel} is not byte-identical as UTF-8 text`)
        }
        const id = createHash('sha256').update(buf).digest('hex').slice(0, 16)
        if (blobs[id] !== undefined && blobs[id] !== text) {
          throw new Error(`capture: blob id ${id} collides`)
        }
        blobs[id] = text
        tree[rel] = id
      }
      return sortedEntries(tree)
    }
    const files = take(
      project,
      walkFiles(project, (rel) => rel === '.git'),
    )
    const homeTree = take(
      home,
      walkFiles(home, (rel) => xdgDirs.has(rel)).filter((rel) => !homeBefore.has(rel)),
    )
    return { version, files, home: homeTree, blobs: sortedEntries(blobs) }
  } finally {
    cleanup(sandbox)
  }
}

if (import.meta.main) {
  if (process.env.COSPEC_FIXTURE_WRITE !== '1') {
    throw new Error('released-corpus-capture: set COSPEC_FIXTURE_WRITE=1 to re-take the corpus')
  }
  const corpus = await captureRelease(CORPUS_VERSION)
  mkdirSync(CORPUS_DIR, { recursive: true })
  writeFileSync(corpusPath(), `${JSON.stringify(corpus, null, 2)}\n`)
  const bytes = statSync(corpusPath()).size
  console.log(
    `captured openspec@${CORPUS_VERSION}: ${Object.keys(corpus.files).length} project files, ` +
      `${Object.keys(corpus.home).length} home files, ${Object.keys(corpus.blobs).length} blobs, ${bytes} bytes`,
  )
}
