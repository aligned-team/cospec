import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  computeContentHash,
  CURRENT_GENERATED_BY,
  type ManagedFrontmatter,
  type Manifest,
  readManifest,
  renderManaged,
  resolveContainedPath,
  splitFrontmatter,
  writeManifest,
} from '../../../src/core/managed-files.ts'
import { ReadFailures } from '../../../src/core/managed-read.ts'

const roots: string[] = []

function tmpRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cospec-managed-'))
  roots.push(dir)
  return dir
}

afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true })
})

const fm: ManagedFrontmatter = {
  fields: { name: 'cospec-apply-change', description: 'Implement tasks' },
  body: '\nBody line one.\nBody line two.\n',
}

describe('renderManaged / splitFrontmatter', () => {
  test('injects the provenance metadata block and round-trips', () => {
    const text = renderManaged(fm)
    const { frontmatter, body } = splitFrontmatter(text)
    expect(body).toBe(fm.body)
    const meta = (frontmatter as { metadata: Record<string, string> }).metadata
    expect(meta.author).toBe('cospec')
    expect(meta.generatedBy).toBe(CURRENT_GENERATED_BY)
    expect(meta.contentHash).toBe(computeContentHash(fm.body))
  })

  test('splitFrontmatter returns body as-is when no frontmatter', () => {
    const out = splitFrontmatter('name: x\nversion: 1\n')
    expect(out.frontmatter).toBeUndefined()
    expect(out.body).toBe('name: x\nversion: 1\n')
  })
})

describe('resolveContainedPath', () => {
  test('refuses a relative key that leaves the owned roots, and one that is a root', () => {
    const dir = tmpRoot()
    expect(resolveContainedPath(dir, '../victim.txt', ['owned'])).toBeUndefined()
    expect(resolveContainedPath(dir, 'owned/../../victim.txt', ['owned'])).toBeUndefined()
    expect(resolveContainedPath(dir, 'package.json', ['owned'])).toBeUndefined()
    expect(resolveContainedPath(dir, 'owned', ['owned'])).toBeUndefined()
    expect(resolveContainedPath(dir, 'owned/stale.yaml', ['owned'])).toBe(
      join(dir, 'owned/stale.yaml'),
    )
  })
})

describe('manifest read/write', () => {
  test('round-trips and reads undefined when absent', () => {
    const dir = tmpRoot()
    mkdirSync(join(dir, 'openspec'), { recursive: true })
    expect(readManifest(dir)).toBeUndefined()
    const manifest: Manifest = {
      cospecVersion: '0.1.0',
      files: { 'schemas/feat/schema.yaml': computeContentHash('x') },
    }
    writeManifest(dir, manifest)
    expect(readManifest(dir)).toEqual(manifest)
  })
})

describe('readManifest: missing, unparseable and unreadable are three answers', () => {
  test('missing and unparseable read as no manifest and record nothing', () => {
    const dir = tmpRoot()
    mkdirSync(join(dir, 'openspec'), { recursive: true })
    const reads = new ReadFailures()
    expect(readManifest(dir, reads)).toBeUndefined()
    writeFileSync(join(dir, 'openspec/.cospec-manifest.json'), '{ nope')
    expect(readManifest(dir, reads)).toBeUndefined()
    expect(reads.entries()).toEqual([])
  })

  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'unreadable reads as no manifest and is recorded as one failed file',
    () => {
      const dir = tmpRoot()
      mkdirSync(join(dir, 'openspec'), { recursive: true })
      const file = join(dir, 'openspec/.cospec-manifest.json')
      writeFileSync(file, '{"cospecVersion":"x","files":{}}\n')
      chmodSync(file, 0)
      try {
        const reads = new ReadFailures()
        expect(readManifest(dir, reads)).toBeUndefined()
        expect(reads.entries().map((e) => [e.path, e.blocks, e.error.split(':')[0]])).toEqual([
          ['openspec/.cospec-manifest.json', true, 'EACCES'],
        ])
        // Without a collector the answer is the same, and nothing throws.
        expect(readManifest(dir)).toBeUndefined()
      } finally {
        chmodSync(file, 0o644)
      }
    },
  )

  test('a directory where the manifest belongs is no manifest to read: the write reports it', () => {
    const dir = tmpRoot()
    mkdirSync(join(dir, 'openspec/.cospec-manifest.json'), { recursive: true })
    const reads = new ReadFailures()
    expect(readManifest(dir, reads)).toBeUndefined()
    expect(reads.entries()).toEqual([])
  })
})
