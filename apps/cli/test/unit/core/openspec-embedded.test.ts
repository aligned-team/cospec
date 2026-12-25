import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'

import { withExtractionRoot } from '../../../src/core/extraction-root.ts'
import {
  type EmbeddedFile,
  embeddedFiles,
  embeddedSchemaNames,
  embeddedSchemaText,
  extractEmbeddedOpenspec,
  extractEmbeddedOpenspecInto,
  versionFolderName,
} from '../../../src/core/openspec-embedded.ts'
import { PINNED_OPENSPEC_VERSION } from '../../../src/core/openspec.ts'
import { hashTree, openspecBinPath } from '../../fixtures/support.ts'

/** Whether a mode can stop a write here: not for root, not on Windows. */
const CAN_LOCK = process.platform !== 'win32' && process.getuid?.() !== 0

/** The installed package's built-in schemas: what the embedded copy must hold. */
const PACKAGE_SCHEMAS = join(dirname(dirname(openspecBinPath())), 'schemas')

/** The version folder of an extracted bundle: `<version folder>/cli/vendor/bin/openspec.js`. */
const versionFolder = (binPath: string): string => dirname(dirname(dirname(dirname(binPath))))

/** Sets the mode of `dir` and every directory under it. */
function chmodDirs(dir: string, mode: number): void {
  chmodSync(dir, mode)
  for (const entry of readdirSync(dir, { withFileTypes: true }))
    if (entry.isDirectory()) chmodDirs(join(dir, entry.name), mode)
}

describe('extractEmbeddedOpenspec', () => {
  // Point XDG_CACHE_HOME at a temp dir, and restore it afterward so the mutation
  // doesn't leak into other test files sharing this process.
  const cache = mkdtempSync(join(tmpdir(), 'cospec-embed-'))
  const originalXdgCacheHome = process.env.XDG_CACHE_HOME

  beforeAll(() => {
    process.env.XDG_CACHE_HOME = cache
  })

  afterAll(() => {
    if (originalXdgCacheHome === undefined) delete process.env.XDG_CACHE_HOME
    else process.env.XDG_CACHE_HOME = originalXdgCacheHome
  })

  test('extracts into a content-addressed, version-scoped layout with a synthesized manifest', () => {
    const binPath = extractEmbeddedOpenspec(PINNED_OPENSPEC_VERSION)

    // <cache>/cospec/openspec-<version>-<hash>/cli/vendor/bin/openspec.js
    const verDir = versionFolder(binPath)
    expect(binPath).toBe(join(verDir, 'cli', 'vendor', 'bin', 'openspec.js'))
    expect(verDir).toMatch(
      new RegExp(
        `${cache}/cospec/openspec-${PINNED_OPENSPEC_VERSION.replace(/\./g, '\\.')}-[0-9a-f]{16}$`,
      ),
    )
    // Bundle exists and is non-trivial (the whole openspec CLI).
    expect(statSync(binPath).size).toBeGreaterThan(100_000)

    // The synthesized manifest is 2 levels up from the bundle (openspec's
    // `getInstallDir` tests that it exists) and carries the pin.
    const manifest = JSON.parse(readFileSync(join(verDir, 'cli', 'package.json'), 'utf8')) as {
      name: string
      version: string
    }
    expect(manifest.name).toBe('@fission-ai/openspec')
    expect(manifest.version).toBe(PINNED_OPENSPEC_VERSION)
  })

  test('is idempotent — a second call returns the same path', () => {
    expect(extractEmbeddedOpenspec(PINNED_OPENSPEC_VERSION)).toBe(
      extractEmbeddedOpenspec(PINNED_OPENSPEC_VERSION),
    )
  })

  // Test files share a process in CI, and one may name its own cache and remove it afterwards.
  test('follows the cache folder, and writes a removed copy again', () => {
    const other = mkdtempSync(join(tmpdir(), 'cospec-embed-other-'))
    process.env.XDG_CACHE_HOME = other
    const there = extractEmbeddedOpenspec(PINNED_OPENSPEC_VERSION)
    expect(dirname(versionFolder(there))).toBe(join(other, 'cospec'))
    rmSync(other, { recursive: true, force: true })
    process.env.XDG_CACHE_HOME = cache
    const back = extractEmbeddedOpenspec(PINNED_OPENSPEC_VERSION)
    expect(dirname(versionFolder(back))).toBe(join(cache, 'cospec'))
    rmSync(cache, { recursive: true, force: true })
    expect(existsSync(extractEmbeddedOpenspec(PINNED_OPENSPEC_VERSION))).toBe(true)
  })
})

describe('extractEmbeddedOpenspecInto', () => {
  test('returns an absolute path for a relative root', () => {
    const root = mkdtempSync(join(tmpdir(), 'cospec-embed-relative-'))
    const binPath = extractEmbeddedOpenspecInto(
      relative(process.cwd(), root),
      PINNED_OPENSPEC_VERSION,
    )
    expect(isAbsolute(binPath)).toBe(true)
    expect(dirname(versionFolder(binPath))).toBe(root)
  })

  test('re-extracts when the cached bundle is corrupt but the same byte length', () => {
    const root = mkdtempSync(join(tmpdir(), 'cospec-embed-corrupt-'))
    const binPath = extractEmbeddedOpenspecInto(root, PINNED_OPENSPEC_VERSION)
    const good = readFileSync(binPath)

    // Length-preserving corruption — the exact class the old byte-length guard
    // silently accepted.
    writeFileSync(binPath, Buffer.alloc(good.length, 0x58))
    expect(statSync(binPath).size).toBe(good.length)

    const again = extractEmbeddedOpenspecInto(root, PINNED_OPENSPEC_VERSION)
    expect(again).toBe(binPath)
    expect(readFileSync(binPath).equals(good)).toBe(true)
  })

  test('repairs a missing manifest on a warm (bin-present) cache', () => {
    const root = mkdtempSync(join(tmpdir(), 'cospec-embed-manifest-'))
    const binPath = extractEmbeddedOpenspecInto(root, PINNED_OPENSPEC_VERSION)
    const manifestPath = join(versionFolder(binPath), 'cli', 'package.json')

    rmSync(manifestPath)
    expect(extractEmbeddedOpenspecInto(root, PINNED_OPENSPEC_VERSION)).toBe(binPath)

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { version: string }
    expect(manifest.version).toBe(PINNED_OPENSPEC_VERSION)
  })
})

/** A fresh extraction, and the folder `../../../schemas` reaches from its bundle. */
function extract() {
  const root = mkdtempSync(join(tmpdir(), 'cospec-embed-schemas-'))
  const binPath = extractEmbeddedOpenspecInto(root, PINNED_OPENSPEC_VERSION)
  return { root, binPath, schemas: join(dirname(binPath), '..', '..', '..', 'schemas') }
}

describe('the built-in schema files', () => {
  test('the extracted schemas/ equals the installed package’s, file for file', () => {
    const { binPath, schemas } = extract()
    expect(schemas).toBe(join(versionFolder(binPath), 'schemas'))
    expect(Object.keys(hashTree(schemas))).toContain('spec-driven/schema.yaml')
    expect(hashTree(schemas)).toEqual(hashTree(PACKAGE_SCHEMAS))
  })

  test.each([
    ['missing', (path: string) => rmSync(path)],
    ['corrupted', (path: string) => writeFileSync(path, 'x')],
    [
      'corrupted but the same byte length',
      (path: string) => writeFileSync(path, Buffer.alloc(statSync(path).size, 0x58)),
    ],
  ])('a %s schema file is repaired', (_, damage) => {
    const { root, schemas } = extract()
    for (const file of Object.keys(hashTree(schemas))) damage(join(schemas, file))
    expect(hashTree(schemas)).not.toEqual(hashTree(PACKAGE_SCHEMAS))

    extractEmbeddedOpenspecInto(root, PINNED_OPENSPEC_VERSION)
    expect(hashTree(schemas)).toEqual(hashTree(PACKAGE_SCHEMAS))
  })

  test('the folder is named after every file, so a change to any one file renames it', () => {
    const files = embeddedFiles(PINNED_OPENSPEC_VERSION)
    const name = versionFolderName(PINNED_OPENSPEC_VERSION, files)
    expect(basename(versionFolder(extract().binPath))).toBe(name)

    const renamed = (at: number, file: EmbeddedFile): string =>
      versionFolderName(PINNED_OPENSPEC_VERSION, files.with(at, file))
    for (const [at, [path, bytes]] of files.entries()) {
      expect(renamed(at, [path, Buffer.concat([bytes, Buffer.from('x')])]), path).not.toBe(name)
      expect(renamed(at, [`moved/${path}`, bytes]), path).not.toBe(name)
    }
  })

  /** The embedded text for `name`, as the pinned version answers it. */
  const textOf = (name: string): string | undefined =>
    embeddedSchemaText(name, PINNED_OPENSPEC_VERSION)

  /** What a file-system read of the installed package gives for `name`. */
  const installedText = (name: string): string | undefined => {
    const path = join(PACKAGE_SCHEMAS, name, 'schema.yaml')
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined
  }

  test('the embedded names and texts are the installed package’s', () => {
    expect(embeddedSchemaNames()).toEqual(readdirSync(PACKAGE_SCHEMAS))
    for (const name of embeddedSchemaNames()) expect(textOf(name)).toBe(installedText(name))
    // Own keys only: `constructor/schema.yaml` is no key, and neither is an inherited name.
    for (const name of ['feat', 'constructor', '__proto__', 'spec-driven/templates', ''])
      expect(textOf(name), name).toBeUndefined()
  })

  // The oracle is the installed package on this volume: macOS and Windows fold case by default
  // (`ſ` folds to `s` there too), Linux does not.
  test.each([
    './spec-driven',
    'spec-driven/',
    '/spec-driven',
    'spec-driven/../spec-driven',
    '../schemas/spec-driven',
    '../Schemas/spec-driven',
    '../spec-driven',
    '../cli/spec-driven',
    'Spec-Driven',
    'SPEC-DRIVEN',
    'ſpec-driven',
    './Spec-Driven',
    'spec-driven ',
    'spec_driven',
  ])('%p is read as the installed package reads it', (name) => {
    expect(textOf(name)).toBe(installedText(name))
  })

  // OpenSpec's `schema fork` copies each file with its mode, then rewrites one.
  test.skipIf(!CAN_LOCK)('a schema file without the owner write bit is written again', () => {
    const { root, binPath, schemas } = extract()
    const files = Object.keys(hashTree(schemas))
    for (const file of files) chmodSync(join(schemas, file), 0o444)
    chmodSync(binPath, 0o444)
    const bundle = statSync(binPath).ino

    extractEmbeddedOpenspecInto(root, PINNED_OPENSPEC_VERSION)

    for (const file of files) expect(statSync(join(schemas, file)).mode & 0o200, file).toBe(0o200)
    expect(hashTree(schemas)).toEqual(hashTree(PACKAGE_SCHEMAS))
    // Nothing copies the bundle, so its mode is left as it is.
    expect(statSync(binPath).ino).toBe(bundle)
  })

  test.skipIf(!CAN_LOCK)('asked to take the files as they are, a read-only one is kept', () => {
    const { root, schemas } = extract()
    const file = join(schemas, 'spec-driven', 'schema.yaml')
    chmodSync(file, 0o444)
    const before = statSync(file).ino
    extractEmbeddedOpenspecInto(root, PINNED_OPENSPEC_VERSION, { asItIs: true })
    expect(statSync(file).ino).toBe(before)
    expect(statSync(file).mode & 0o777).toBe(0o444)
  })
})

describe('the bundle and the extraction root', () => {
  test('a file where the cache directory belongs: the private folder holds the bundle', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cospec-embed-file-')), 'file')
    writeFileSync(file, '')
    const previous = process.env.XDG_CACHE_HOME
    process.env.XDG_CACHE_HOME = file
    try {
      const binPath = withExtractionRoot((root) =>
        extractEmbeddedOpenspecInto(root, PINNED_OPENSPEC_VERSION),
      )
      expect(dirname(dirname(versionFolder(binPath)))).toBe(tmpdir())
      expect(statSync(binPath).size).toBeGreaterThan(100_000)
    } finally {
      if (previous === undefined) delete process.env.XDG_CACHE_HOME
      else process.env.XDG_CACHE_HOME = previous
    }
  })

  test.skipIf(!CAN_LOCK)('a warm read-only root is used as it is', () => {
    const root = mkdtempSync(join(tmpdir(), 'cospec-embed-readonly-'))
    const binPath = extractEmbeddedOpenspecInto(root, PINNED_OPENSPEC_VERSION)
    chmodDirs(root, 0o555)
    try {
      const before = statSync(binPath).ino
      expect(extractEmbeddedOpenspecInto(root, PINNED_OPENSPEC_VERSION)).toBe(binPath)
      expect(statSync(binPath).ino).toBe(before)
      expect(readdirSync(dirname(binPath))).toEqual(['openspec.js'])
    } finally {
      chmodDirs(root, 0o755)
    }
  })
})
