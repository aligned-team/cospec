import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'

import { withExtractionRoot } from '../../../src/core/extraction-root.ts'
import {
  type EmbeddedFile,
  embeddedFiles,
  embeddedSchemaNames,
  embeddedSchemaText,
  extractEmbeddedSchemas,
  extractEmbeddedSchemasInto,
  versionFolderName,
} from '../../../src/core/openspec-embedded.ts'
import { PINNED_OPENSPEC_VERSION } from '../../../src/core/openspec.ts'
import { hashTree, openspecBinPath } from '../../fixtures/support.ts'

/** Whether a mode can stop a write here: not for root, not on Windows. */
const CAN_LOCK = process.platform !== 'win32' && process.getuid?.() !== 0

/** The installed package's built-in schemas: what the embedded copy must hold. */
const PACKAGE_SCHEMAS = join(dirname(dirname(openspecBinPath())), 'schemas')

/** A fresh directory under `tmpdir()`, by its real path: an extraction answers a real path. */
const folder = (name: string): string => realpathSync(mkdtempSync(join(tmpdir(), name)))

/** The version folder of an extracted schemas folder: `<version folder>/schemas`. */
const versionFolder = (schemas: string): string => dirname(schemas)

/** Sets the mode of `dir` and every directory under it. */
function chmodDirs(dir: string, mode: number): void {
  chmodSync(dir, mode)
  for (const entry of readdirSync(dir, { withFileTypes: true }))
    if (entry.isDirectory()) chmodDirs(join(dir, entry.name), mode)
}

const extractInto = (root: string, opts?: { asItIs?: boolean }): string =>
  extractEmbeddedSchemasInto(root, PINNED_OPENSPEC_VERSION, opts)

describe('extractEmbeddedSchemas', () => {
  // Point XDG_CACHE_HOME at a temp dir, and restore it afterward so the mutation
  // doesn't leak into other test files sharing this process.
  const cache = folder('cospec-embed-')
  const originalXdgCacheHome = process.env.XDG_CACHE_HOME

  beforeAll(() => {
    process.env.XDG_CACHE_HOME = cache
  })

  afterAll(() => {
    if (originalXdgCacheHome === undefined) delete process.env.XDG_CACHE_HOME
    else process.env.XDG_CACHE_HOME = originalXdgCacheHome
  })

  const extractCached = (): string => extractEmbeddedSchemas(PINNED_OPENSPEC_VERSION)

  test('writes a content-addressed, version-scoped folder that holds the schemas alone', () => {
    const schemas = extractCached()
    const verDir = versionFolder(schemas)
    expect(schemas).toBe(join(verDir, 'schemas'))
    expect(verDir).toMatch(
      new RegExp(
        `${cache}/cospec/openspec-${PINNED_OPENSPEC_VERSION.replace(/\./g, '\\.')}-[0-9a-f]{16}$`,
      ),
    )
    expect(readdirSync(verDir)).toEqual(['schemas'])
  })

  test('is idempotent — a second call returns the same path', () => {
    expect(extractCached()).toBe(extractCached())
  })

  // Test files share a process in CI, and one may name its own cache and remove it afterwards.
  test('follows the cache folder, and writes a removed copy again', () => {
    const other = folder('cospec-embed-other-')
    process.env.XDG_CACHE_HOME = other
    const there = extractCached()
    expect(dirname(versionFolder(there))).toBe(join(other, 'cospec'))
    rmSync(other, { recursive: true, force: true })
    process.env.XDG_CACHE_HOME = cache
    const back = extractCached()
    expect(dirname(versionFolder(back))).toBe(join(cache, 'cospec'))
    rmSync(cache, { recursive: true, force: true })
    expect(existsSync(extractCached())).toBe(true)
  })

  test('writes into the places it is given, not the environment’s', () => {
    const given = folder('cospec-embed-given-')
    const places = { cache: join(given, 'cospec'), temp: join(given, 'tmp') }
    const schemas = extractEmbeddedSchemas(PINNED_OPENSPEC_VERSION, places)
    expect(dirname(versionFolder(schemas))).toBe(places.cache)
  })
})

describe('extractEmbeddedSchemasInto', () => {
  test('returns an absolute path for a relative root', () => {
    const root = folder('cospec-embed-relative-')
    const schemas = extractInto(relative(process.cwd(), root))
    expect(isAbsolute(schemas)).toBe(true)
    expect(dirname(versionFolder(schemas))).toBe(root)
  })

  test.skipIf(process.platform === 'win32')('returns the real path of a linked root', () => {
    const real = folder('cospec-embed-real-')
    const link = join(folder('cospec-embed-link-'), 'cache')
    symlinkSync(real, link)
    expect(dirname(versionFolder(extractInto(link)))).toBe(real)
  })
})

/** A fresh extraction. */
function extract() {
  const root = folder('cospec-embed-schemas-')
  return { root, schemas: extractInto(root) }
}

describe('the built-in schema files', () => {
  test('the extracted schemas/ equals the installed package’s, file for file', () => {
    const { schemas } = extract()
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

    extractInto(root)
    expect(hashTree(schemas)).toEqual(hashTree(PACKAGE_SCHEMAS))
  })

  test('the folder is named after every file, so a change to any one file renames it', () => {
    const files = embeddedFiles()
    const name = versionFolderName(PINNED_OPENSPEC_VERSION, files)
    expect(basename(versionFolder(extract().schemas))).toBe(name)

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
    const { root, schemas } = extract()
    const files = Object.keys(hashTree(schemas))
    for (const file of files) chmodSync(join(schemas, file), 0o444)

    extractInto(root)

    for (const file of files) expect(statSync(join(schemas, file)).mode & 0o200, file).toBe(0o200)
    expect(hashTree(schemas)).toEqual(hashTree(PACKAGE_SCHEMAS))
  })

  test.skipIf(!CAN_LOCK)('asked to take the files as they are, a read-only one is kept', () => {
    const { root, schemas } = extract()
    const file = join(schemas, 'spec-driven', 'schema.yaml')
    chmodSync(file, 0o444)
    const before = statSync(file).ino
    extractInto(root, { asItIs: true })
    expect(statSync(file).ino).toBe(before)
    expect(statSync(file).mode & 0o777).toBe(0o444)
  })
})

describe('the schemas and the extraction root', () => {
  test('a file where the cache directory belongs: the private folder holds the schemas', () => {
    const file = join(folder('cospec-embed-file-'), 'file')
    writeFileSync(file, '')
    const previous = process.env.XDG_CACHE_HOME
    process.env.XDG_CACHE_HOME = file
    try {
      const schemas = withExtractionRoot((root) => extractInto(root))
      expect(dirname(dirname(versionFolder(schemas)))).toBe(realpathSync(resolve(tmpdir())))
      expect(hashTree(schemas)).toEqual(hashTree(PACKAGE_SCHEMAS))
    } finally {
      if (previous === undefined) delete process.env.XDG_CACHE_HOME
      else process.env.XDG_CACHE_HOME = previous
    }
  })

  test.skipIf(!CAN_LOCK)('a warm read-only root is used as it is', () => {
    const root = folder('cospec-embed-readonly-')
    const schemas = extractInto(root)
    const file = join(schemas, 'spec-driven', 'schema.yaml')
    mkdirSync(join(root, 'kept'))
    chmodDirs(root, 0o555)
    try {
      const before = statSync(file).ino
      expect(extractInto(root)).toBe(schemas)
      expect(statSync(file).ino).toBe(before)
      expect(readdirSync(dirname(file)).filter((name) => name.endsWith('.tmp'))).toEqual([])
    } finally {
      chmodDirs(root, 0o755)
    }
  })
})
