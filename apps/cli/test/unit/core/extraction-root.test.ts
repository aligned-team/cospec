// The one place that decides where the files OpenSpec reads by path go (issue #143). A full disk needs a
// mount to produce, so `ENOSPC` is injected through the write callback.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import {
  cacheRoot,
  EXTRACTION_FAILURE_LEAD,
  extractionPlaces,
  ExtractionRootError,
  withExtractionRoot,
  writeExtracted,
} from '../../../src/core/extraction-root.ts'

/** Whether a mode can stop a read here: not for root, not on Windows. */
const CAN_LOCK = process.platform !== 'win32' && process.getuid?.() !== 0

const KEYS = ['XDG_CACHE_HOME', 'TMPDIR', 'TEMP', 'TMP'] as const
const saved = KEYS.map((key) => [key, process.env[key]] as const)

const scratch = mkdtempSync(join(tmpdir(), 'cospec-extraction-'))
/** The temp dir the module sees, empty until a row needs the private root. */
const temp = join(scratch, 'tmp')

beforeAll(() => {
  mkdirSync(temp)
  process.env.XDG_CACHE_HOME = join(scratch, 'cache')
  // POSIX reads TMPDIR, Windows TEMP and TMP.
  for (const key of ['TMPDIR', 'TEMP', 'TMP']) process.env[key] = temp
})

afterAll(() => {
  for (const [key, value] of saved)
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  rmSync(scratch, { recursive: true, force: true })
})

const BYTES = Buffer.from('the bytes\n')

/** A fresh directory for one row. */
const folder = (): string => mkdtempSync(join(scratch, 'row-'))

/** A full disk, as `writeFileSync` reports it. */
const enospc = (path: string): Error =>
  Object.assign(new Error(`ENOSPC: no space left on device, write '${path}'`), {
    code: 'ENOSPC',
    syscall: 'write',
  })

function thrownBy(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  throw new Error('nothing was thrown')
}

describe('cacheRoot', () => {
  test.each([
    ['an absolute value', join(scratch, 'abs'), join(scratch, 'abs', 'cospec')],
    ['a relative value', 'relcache', resolve('relcache', 'cospec')],
  ])('is absolute for %s', (_, value, expected) => {
    const previous = process.env.XDG_CACHE_HOME
    process.env.XDG_CACHE_HOME = value
    try {
      expect(cacheRoot()).toBe(expected)
    } finally {
      process.env.XDG_CACHE_HOME = previous
    }
  })
})

describe('writeExtracted', () => {
  test('writes the bytes under folders it creates, and stages nothing beside them', () => {
    const path = join(folder(), 'a', 'b', 'file')
    writeExtracted(path, BYTES)
    expect(readFileSync(path)).toEqual(BYTES)
    expect(readdirSync(dirname(path))).toEqual(['file'])
  })

  test('a file that already holds the bytes is not written', () => {
    const path = join(folder(), 'file')
    writeFileSync(path, BYTES)
    utimesSync(path, new Date(0), new Date(0))
    const before = statSync(path)
    writeExtracted(path, BYTES)
    const after = statSync(path)
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs])
  })

  test.skipIf(!CAN_LOCK)('asked for the owner write bit, a read-only file is written again', () => {
    const path = join(folder(), 'file')
    writeFileSync(path, BYTES, { mode: 0o444 })
    writeExtracted(path, BYTES)
    expect(statSync(path).mode & 0o200).toBe(0)
    writeExtracted(path, BYTES, dirname(path), true)
    expect(statSync(path).mode & 0o200).toBe(0o200)
    expect(readFileSync(path)).toEqual(BYTES)
  })

  test('a file that holds other bytes is replaced', () => {
    const path = join(folder(), 'file')
    writeFileSync(path, 'stale bytes')
    writeExtracted(path, BYTES)
    expect(readFileSync(path)).toEqual(BYTES)
  })

  test.skipIf(!CAN_LOCK)('a file it cannot read is replaced', () => {
    const path = join(folder(), 'file')
    writeFileSync(path, BYTES)
    chmodSync(path, 0o000)
    writeExtracted(path, BYTES)
    expect(readFileSync(path)).toEqual(BYTES)
  })

  test('with a staging folder, the file is staged there and renamed into its own', () => {
    const dir = folder()
    const path = join(dir, 'a', 'b', 'file')
    writeExtracted(path, BYTES, dir)
    expect(readFileSync(path)).toEqual(BYTES)
    expect(readdirSync(dirname(path))).toEqual(['file'])
    expect(readdirSync(dir)).toEqual(['a'])
  })

  // A killed or failed write must leave nothing in a folder that is copied whole.
  test('a write that fails in the staging folder leaves the target’s folder empty', () => {
    const dir = folder()
    const path = join(dir, 'target', 'file')
    expect(thrownBy(() => writeExtracted(path, BYTES, join(dir, 'missing')))).toMatchObject({
      code: 'ENOENT',
    })
    expect(readdirSync(dirname(path))).toEqual([])
  })

  test('a failed rename throws the errno and removes the staged file', () => {
    const dir = folder()
    const path = join(dir, 'file')
    mkdirSync(join(path, 'kept'), { recursive: true })
    expect(thrownBy(() => writeExtracted(path, BYTES))).toMatchObject({ syscall: 'rename' })
    expect(readdirSync(dir)).toEqual(['file'])
  })
})

// One private root is made per temp dir, so the rows that must see none in `temp` run first.
describe('withExtractionRoot', () => {
  test('a usable cache is the root, and nothing is made in the temp dir', () => {
    expect(withExtractionRoot((root) => root)).toBe(cacheRoot())
    expect(readdirSync(temp)).toEqual([])
  })

  test('an error that is not an errno failure propagates, and nothing is made', () => {
    const bug = new Error('a bug')
    let calls = 0
    const write = (): never => {
      calls += 1
      throw bug
    }
    expect(thrownBy(() => withExtractionRoot(write))).toBe(bug)
    expect(calls).toBe(1)
    expect(readdirSync(temp)).toEqual([])
  })

  /** `write` failing with a full disk on the cache, answering the root it then got. */
  const fallback = (): string =>
    withExtractionRoot((root) => {
      if (root === cacheRoot()) throw enospc(root)
      return root
    })

  test('a full disk on the cache: a private folder of this process under the temp dir', () => {
    const root = fallback()
    expect(dirname(root)).toBe(resolve(temp))
    expect(readdirSync(root)).toEqual([])
    if (process.platform !== 'win32') {
      const { mode, uid } = statSync(root)
      expect(mode & 0o777).toBe(0o700)
      expect(uid).toBe(process.getuid!())
    }
    expect(fallback()).toBe(root)
    expect(readdirSync(temp)).toHaveLength(1)
  })

  test('another temp dir gets a private folder of its own', () => {
    const first = fallback()
    const other = folder()
    for (const key of ['TMPDIR', 'TEMP', 'TMP']) process.env[key] = other
    try {
      expect(dirname(fallback())).toBe(resolve(other))
    } finally {
      for (const key of ['TMPDIR', 'TEMP', 'TMP']) process.env[key] = temp
    }
    expect(fallback()).toBe(first)
  })

  // A plain mkdir would bring the old name back, with the umask's mode.
  test('a private folder that was removed is replaced by a new one', () => {
    const first = fallback()
    rmSync(first, { recursive: true })
    const second = fallback()
    expect(second).not.toBe(first)
    expect(existsSync(first)).toBe(false)
    if (process.platform !== 'win32') expect(statSync(second).mode & 0o777).toBe(0o700)
  })

  test('a full disk on both: one line naming both paths, both reasons and the remedy', () => {
    const roots: string[] = []
    const error = thrownBy(() =>
      withExtractionRoot((root) => {
        roots.push(root)
        throw enospc(join(root, 'file'))
      }),
    )
    const [cache, private_] = roots as [string, string]
    expect(error).toBeInstanceOf(ExtractionRootError)
    expect(error).toMatchObject({ code: 'ENOSPC', syscall: 'write' })
    expect((error as Error).message).toStartWith(EXTRACTION_FAILURE_LEAD)
    expect((error as Error).message).toBe(
      `cannot write OpenSpec's built-in schema files: the cache directory ${cache} failed ` +
        `(${enospc(join(cache, 'file')).message}) and so did the temporary directory ${private_} ` +
        `(${enospc(join(private_, 'file')).message}). ` +
        'Set XDG_CACHE_HOME to a directory you can write to.',
    )
  })

  /** A `write` that fails with a full disk in both places. */
  const full = (root: string): never => {
    throw enospc(join(root, 'file'))
  }

  test('when both places fail, the last resort is given the cache', () => {
    expect(withExtractionRoot(full, (cache) => cache)).toBe(cacheRoot())
  })

  test('a last resort that fails too leaves the one line for both places', () => {
    const error = thrownBy(() => withExtractionRoot(full, full))
    expect(error).toBeInstanceOf(ExtractionRootError)
  })

  test('an error that is not an errno failure from the last resort propagates', () => {
    const bug = new Error('a bug')
    const lastResort = (): never => {
      throw bug
    }
    expect(thrownBy(() => withExtractionRoot(full, lastResort))).toBe(bug)
  })

  test('an error that is not an errno failure from the private root propagates', () => {
    const bug = new Error('a bug')
    const write = (root: string): never => {
      throw root === cacheRoot() ? enospc(root) : bug
    }
    expect(thrownBy(() => withExtractionRoot(write))).toBe(bug)
  })
})

describe('the places', () => {
  test('are the cache and the temp dir of the environment, both absolute', () => {
    expect(extractionPlaces()).toEqual({ cache: cacheRoot(), temp: resolve(temp) })
  })

  test('given ones are used instead of the environment’s', () => {
    const places = { cache: join(folder(), 'cache'), temp: folder() }
    expect(withExtractionRoot((root) => root, undefined, places)).toBe(places.cache)
    const fallen = withExtractionRoot(
      (root) => {
        if (root === places.cache) throw enospc(root)
        return root
      },
      undefined,
      places,
    )
    expect(dirname(fallen)).toBe(places.temp)
  })
})
