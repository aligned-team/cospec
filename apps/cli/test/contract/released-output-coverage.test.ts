// The pinned release's own output is recognised (design T6). The vendored released-output table
// is upstream's capture of every release it had shipped when it was written, so a binary that
// ships later is not in it until upstream captures it. This test runs the pinned binary's `init`
// over upstream's capture matrix and asks, of every non-empty file it wrote, the question the
// leftover cleanup asks: is this a file a release wrote?
//
//   - a tool-folder file (project, anywhere but the root and `openspec/`): at a released path
//     (P) and with released bytes (F);
//   - a home prompt or skill: released bytes under its name rule (`prompts/opsx-*.md`,
//     `skills/openspec-<name>/SKILL.md`);
//   - a root config file: its OpenSpec block is released (block-F);
//   - the shared-root ownership marker: exactly `<tool id>\n` for a shared-root tool.
//
// The matrix is the profiles `core` and `all` plus the former default workflow sets `ten`,
// `four`, `five` and `six`, each under deliveries `both`, `skills` and `commands`, always with
// `--tools all` (18 runs, each in a private HOME/XDG/CODEX_HOME sandbox).
//
// `src/harness/released-fingerprints-pinned.ts` is the pinned-release supplement, and this test
// is its one writer. In normal mode it asserts the file is exactly the minimal supplement: the
// fingerprints and tool-folder paths the pinned binary produced that upstream's table does not
// already hold, so it is empty at 1.17.0 and prunes itself once upstream captures the release.
// A pin bump that changes a template fails here until it is re-taken:
//   COSPEC_FIXTURE_WRITE=1 bun test test/contract/released-output-coverage.test.ts
// (run in apps/cli), then `mise run format:fix`. Only files cospec classifies feed it, never
// `openspec/config.yaml`.

import { afterAll, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { PINNED_OPENSPEC_VERSION } from '../../src/core/openspec.ts'
import {
  PINNED_SUPPLEMENT_FINGERPRINTS,
  PINNED_SUPPLEMENT_PATHS,
  PINNED_SUPPLEMENT_RELEASE,
} from '../../src/harness/released-fingerprints-pinned.ts'
import {
  RELEASED_GENERATED_FINGERPRINTS,
  RELEASED_GENERATED_PATHS,
} from '../../src/harness/released-fingerprints.ts'
import {
  decodeGenerated,
  extractOpenSpecBlock,
  fingerprintGeneratedContent,
  hasReleasedOpenSpecBlock,
  isReleasedContent,
  isReleasedPath,
  isSharedRootMarker,
} from '../../src/harness/released-output.ts'
import { cleanupAll } from '../fixtures/support.ts'
import { newSandbox, pinnedInit, readTree } from './support/released-projects.ts'
import { CAPTURE_GLOBAL_CONFIG } from './support/upstream-init-capture.ts'

afterAll(cleanupAll)

const SUPPLEMENT_FILE = join(import.meta.dir, '../../src/harness/released-fingerprints-pinned.ts')
const WRITE = process.env.COSPEC_FIXTURE_WRITE === '1'

type Workflow = (typeof CAPTURE_GLOBAL_CONFIG.workflows)[number]

/**
 * The workflow sets of upstream's capture matrix (`FORMER_DEFAULT_WORKFLOWS` in its
 * `scripts/capture-released-fingerprints.mjs`): `core` is a profile, the rest are custom. A
 * file's text depends on which workflows are installed beside it, so every set matters.
 */
const PROFILES: readonly [name: string, workflows: readonly Workflow[] | undefined][] = [
  ['core', undefined],
  ['all', CAPTURE_GLOBAL_CONFIG.workflows],
  [
    'ten',
    [
      'explore',
      'new',
      'continue',
      'apply',
      'ff',
      'sync',
      'archive',
      'bulk-archive',
      'verify',
      'onboard',
    ],
  ],
  ['four', ['propose', 'explore', 'apply', 'archive']],
  ['five', ['propose', 'explore', 'apply', 'sync', 'archive']],
  ['six', ['propose', 'explore', 'apply', 'update', 'sync', 'archive']],
]
const DELIVERIES = ['both', 'skills', 'commands'] as const

const CELLS = PROFILES.flatMap(([profile, workflows]) =>
  DELIVERIES.map((delivery) => ({
    name: `${profile} x ${delivery}`,
    config:
      workflows === undefined
        ? { profile: 'core', delivery }
        : { profile: 'custom', delivery, workflows },
  })),
)

const XDG_ROOTS = ['.config/', '.local/', '.cache/']
const HOME_PROMPT = /^\.codex\/prompts\/opsx-[a-z-]+\.md$/
const HOME_SKILL = /^\.[^/]+(?:\/[^/]+)*\/skills\/openspec-[a-z-]+\/SKILL\.md$/

/** One file the pinned binary wrote, in the class cospec judges it as. */
interface Produced {
  cell: string
  scope: 'project' | 'home'
  kind: 'tool-folder' | 'root-block' | 'shared-marker' | 'home-file'
  path: string
  text: string
}

const SHARED_MARKER = '.agents/skills/.openspec-target'

function classifyProject(rel: string, text: string): Produced['kind'] | undefined {
  if (rel === SHARED_MARKER) return 'shared-marker'
  // `openspec/` holds the project's own files (config.yaml), never a leftover.
  if (rel.startsWith('openspec/')) return undefined
  if (!rel.includes('/')) return extractOpenSpecBlock(text) === undefined ? undefined : 'root-block'
  return 'tool-folder'
}

const produced: Produced[] = []
const failures: string[] = []

await Promise.all(
  CELLS.map(async (cell) => {
    const sandbox = newSandbox()
    await pinnedInit(sandbox, 'all', cell.config)
    const decode = (rel: string, bytes: Buffer): string => {
      const text = decodeGenerated(bytes)
      if (text === undefined) failures.push(`${cell.name}: ${rel} is not valid UTF-8`)
      return text ?? ''
    }
    for (const [rel, bytes] of readTree(sandbox.project)) {
      if (bytes.length === 0) continue
      const text = decode(rel, bytes)
      const kind = classifyProject(rel, text)
      if (kind !== undefined) {
        produced.push({ cell: cell.name, scope: 'project', kind, path: rel, text })
      }
    }
    for (const [rel, bytes] of readTree(sandbox.home)) {
      if (bytes.length === 0 || XDG_ROOTS.some((root) => rel.startsWith(root))) continue
      const text = decode(rel, bytes)
      if (!HOME_PROMPT.test(rel) && !HOME_SKILL.test(rel)) {
        failures.push(`${cell.name}: ~/${rel} is a home file with no prompt or skill name rule`)
        continue
      }
      produced.push({ cell: cell.name, scope: 'home', kind: 'home-file', path: rel, text })
    }
  }),
)

/** The minimal supplement: what the pinned binary wrote that upstream's table lacks. */
function minimalSupplement(): { fingerprints: string[]; paths: string[] } {
  const upstreamFingerprints = new Set(RELEASED_GENERATED_FINGERPRINTS)
  const upstreamPaths = new Set(RELEASED_GENERATED_PATHS)
  const fingerprints = new Set<string>()
  const paths = new Set<string>()
  for (const file of produced) {
    if (file.kind === 'shared-marker') continue
    const judged = file.kind === 'root-block' ? extractOpenSpecBlock(file.text)! : file.text
    const fingerprint = fingerprintGeneratedContent(judged)
    if (!upstreamFingerprints.has(fingerprint)) fingerprints.add(fingerprint)
    if (file.kind === 'tool-folder' && !upstreamPaths.has(file.path)) paths.add(file.path)
  }
  return { fingerprints: [...fingerprints].toSorted(), paths: [...paths].toSorted() }
}

const list = (name: string, entries: readonly string[]): string =>
  entries.length === 0
    ? `export const ${name}: readonly string[] = []\n`
    : `export const ${name}: readonly string[] = [\n${entries.map((e) => `  '${e}',`).join('\n')}\n]\n`

if (WRITE) {
  const { fingerprints, paths } = minimalSupplement()
  writeFileSync(
    SUPPLEMENT_FILE,
    '// GENERATED by test/contract/released-output-coverage.test.ts under COSPEC_FIXTURE_WRITE=1.\n' +
      `export const PINNED_SUPPLEMENT_RELEASE = '${PINNED_OPENSPEC_VERSION}'\n` +
      list('PINNED_SUPPLEMENT_FINGERPRINTS', fingerprints) +
      list('PINNED_SUPPLEMENT_PATHS', paths),
  )
  console.log(
    `released-output-coverage: wrote ${fingerprints.length} fingerprints and ${paths.length} paths ` +
      `to ${SUPPLEMENT_FILE}; run \`mise run format:fix\` and re-run without COSPEC_FIXTURE_WRITE`,
  )
}

describe('the pinned release writes only what the cleanup recognises', () => {
  test('the matrix ran: 18 inits, each writing tool-folder files, and every class appears', () => {
    expect(CELLS).toHaveLength(18)
    expect(failures).toEqual([])
    for (const cell of CELLS) {
      const files = produced.filter((p) => p.cell === cell.name)
      expect(files.length, cell.name).toBeGreaterThan(0)
      expect(
        files.some((p) => p.kind === 'tool-folder'),
        cell.name,
      ).toBe(true)
    }
    // The marker and the home skills need skills delivery, so only the matrix as a whole has them.
    // No 1.17.0 init writes a root-block file (pre-opsx root config blocks end with 0.23.0), so
    // that class is judged by the 0.23.0 corpus in `released-output-differential.test.ts`.
    for (const kind of ['shared-marker', 'home-file'] as const) {
      expect(
        produced.some((p) => p.kind === kind),
        kind,
      ).toBe(true)
    }
  })

  test('every non-empty tool-folder file is at a released path with released bytes', () => {
    const bad = produced
      .filter((p) => p.kind === 'tool-folder')
      .filter((p) => !isReleasedPath(p.path) || !isReleasedContent(p.text))
      .map(
        (p) =>
          `${p.cell}: ${p.path} (path ${isReleasedPath(p.path)}, bytes ${isReleasedContent(p.text)})`,
      )
    expect(bad).toEqual([])
  })

  test('every home prompt and skill has released bytes', () => {
    const bad = produced
      .filter((p) => p.kind === 'home-file')
      .filter((p) => !isReleasedContent(p.text))
      .map((p) => `${p.cell}: ~/${p.path}`)
    expect(bad).toEqual([])
  })

  test('every root config file carries a released OpenSpec block', () => {
    const bad = produced
      .filter((p) => p.kind === 'root-block')
      .filter((p) => !hasReleasedOpenSpecBlock(p.text))
      .map((p) => `${p.cell}: ${p.path}`)
    expect(bad).toEqual([])
  })

  test('every shared-root ownership marker is one cospec recognises', () => {
    const bad = produced
      .filter((p) => p.kind === 'shared-marker')
      .filter((p) => !isSharedRootMarker(p.text))
      .map((p) => `${p.cell}: ${p.path} = ${JSON.stringify(p.text)}`)
    expect(bad).toEqual([])
  })

  test('the supplement is exactly the minimal one (empty when upstream has the release)', () => {
    expect(PINNED_SUPPLEMENT_RELEASE).toBe(PINNED_OPENSPEC_VERSION)
    const { fingerprints, paths } = minimalSupplement()
    const hint = 'COSPEC_FIXTURE_WRITE=1 bun test test/contract/released-output-coverage.test.ts'
    expect(PINNED_SUPPLEMENT_FINGERPRINTS, hint).toEqual(fingerprints)
    expect(PINNED_SUPPLEMENT_PATHS, hint).toEqual(paths)
  })
})
