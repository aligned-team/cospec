// The vendored released-output table against the pinned binary's own (design T5). The pinned
// OpenSpec ships `dist/core/shared/released-generated-fingerprints.js`: the fingerprints of every
// file `init --tools all` wrote in each release it captured, and the project paths those files
// sit at. cospec vendors both arrays verbatim in `src/harness/released-fingerprints.ts` (written
// only by `mise run vendor:openspec`), so a pin bump that changes upstream's table fails here
// until the vendored copy is regenerated.
//
// The vendored module does not exist yet: every row that reads it fails on the missing module,
// and the rows that describe upstream's own table (the shape the vendored copy must reproduce)
// pass. The module is loaded through a non-literal specifier so the file type-checks first.

import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import { PINNED_OPENSPEC_VERSION } from '../../src/core/openspec.ts'
import { openspecPackageDir } from '../fixtures/openspec-package.ts'

/** What `src/harness/released-fingerprints.ts` exports (design T1). */
interface VendoredTable {
  RELEASED_TABLE_PIN: string
  RELEASED_TABLE_FIRST_RELEASE: string
  RELEASED_GENERATED_FINGERPRINTS: readonly string[]
  RELEASED_GENERATED_PATHS: readonly string[]
}

/** What `src/harness/released-fingerprints-pinned.ts` exports (design T4). */
interface PinnedSupplement {
  PINNED_SUPPLEMENT_RELEASE: string
  PINNED_SUPPLEMENT_FINGERPRINTS: readonly string[]
  PINNED_SUPPLEMENT_PATHS: readonly string[]
}

interface UpstreamTable {
  RELEASED_GENERATED_FINGERPRINTS: readonly string[]
  RELEASED_GENERATED_PATHS: readonly string[]
}

const VENDORED_MODULE = '../../src/harness/released-fingerprints.ts'
const SUPPLEMENT_MODULE = '../../src/harness/released-fingerprints-pinned.ts'

const upstream = (await import(
  join(openspecPackageDir(), 'dist/core/shared/released-generated-fingerprints.js')
)) as UpstreamTable

const REFRESH =
  'run `mise run vendor:openspec` to regenerate src/harness/released-fingerprints.ts from the pinned ' +
  `openspec ${PINNED_OPENSPEC_VERSION}, then \`COSPEC_FIXTURE_WRITE=1 bun test ` +
  'test/contract/released-output-coverage.test.ts` in apps/cli and `mise run format:fix`'

/** Where two ordered lists first differ, as a message a person can act on. */
function firstDifference(
  name: string,
  vendored: readonly string[],
  pinned: readonly string[],
): string {
  if (vendored.length !== pinned.length) {
    const vendoredSet = new Set(vendored)
    const pinnedSet = new Set(pinned)
    const missing = pinned.filter((entry) => !vendoredSet.has(entry))
    const extra = vendored.filter((entry) => !pinnedSet.has(entry))
    return (
      `${name}: the vendored copy has ${vendored.length} entries, the pinned openspec ` +
      `${pinned.length} (${missing.length} missing, e.g. ${missing.slice(0, 3).join(', ') || 'none'}; ` +
      `${extra.length} extra, e.g. ${extra.slice(0, 3).join(', ') || 'none'})`
    )
  }
  const at = vendored.findIndex((entry, i) => entry !== pinned[i])
  return at === -1
    ? ''
    : `${name}: entry ${at} is ${JSON.stringify(vendored[at])} in the vendored copy, ` +
        `${JSON.stringify(pinned[at])} in the pinned openspec`
}

function assertSame(name: string, vendored: readonly string[], pinned: readonly string[]): void {
  const difference = firstDifference(name, vendored, pinned)
  if (difference !== '') throw new Error(`${difference} -- ${REFRESH}`)
}

let loaded: Promise<VendoredTable> | undefined
const vendored = (): Promise<VendoredTable> =>
  (loaded ??= import(VENDORED_MODULE) as Promise<VendoredTable>)

describe("the pinned binary's table has the shape the vendored copy reproduces", () => {
  test('fingerprints are sorted, unique, sixteen lowercase hex digits', () => {
    const fingerprints = upstream.RELEASED_GENERATED_FINGERPRINTS
    expect(fingerprints.length).toBeGreaterThan(2000)
    expect(fingerprints.every((f) => /^[0-9a-f]{16}$/.test(f))).toBe(true)
    expect(fingerprints).toEqual([...fingerprints].toSorted())
    expect(new Set(fingerprints).size).toBe(fingerprints.length)
  })

  test('paths are sorted, unique, project-relative and forward-slashed', () => {
    const paths = upstream.RELEASED_GENERATED_PATHS
    expect(paths.length).toBeGreaterThan(1000)
    expect(paths).toEqual([...paths].toSorted())
    expect(new Set(paths).size).toBe(paths.length)
    for (const path of paths) {
      expect(path.startsWith('/') || path.includes('\\') || path.split('/').includes('..')).toBe(
        false,
      )
    }
  })

  test('the module exports exactly the two arrays the vendored copy mirrors', () => {
    expect(Object.keys(upstream).toSorted()).toEqual([
      'RELEASED_GENERATED_FINGERPRINTS',
      'RELEASED_GENERATED_PATHS',
    ])
  })
})

describe('the vendored table equals the pinned binary, entry for entry and in order', () => {
  test('the fingerprints', async () => {
    const table = await vendored()
    assertSame(
      'RELEASED_GENERATED_FINGERPRINTS',
      table.RELEASED_GENERATED_FINGERPRINTS,
      upstream.RELEASED_GENERATED_FINGERPRINTS,
    )
    expect(table.RELEASED_GENERATED_FINGERPRINTS).toEqual([
      ...upstream.RELEASED_GENERATED_FINGERPRINTS,
    ])
  })

  test('the project paths', async () => {
    const table = await vendored()
    assertSame(
      'RELEASED_GENERATED_PATHS',
      table.RELEASED_GENERATED_PATHS,
      upstream.RELEASED_GENERATED_PATHS,
    )
    expect(table.RELEASED_GENERATED_PATHS).toEqual([...upstream.RELEASED_GENERATED_PATHS])
  })

  test('it names the pin it was generated from, and the first release it covers', async () => {
    const table = await vendored()
    expect(table.RELEASED_TABLE_PIN).toBe(PINNED_OPENSPEC_VERSION)
    expect(table.RELEASED_TABLE_FIRST_RELEASE).toBe('0.12.0')
  })

  test('it exports nothing that is not data (no function, no mutable array)', async () => {
    const table = await vendored()
    expect(Object.keys(table).toSorted()).toEqual([
      'RELEASED_GENERATED_FINGERPRINTS',
      'RELEASED_GENERATED_PATHS',
      'RELEASED_TABLE_FIRST_RELEASE',
      'RELEASED_TABLE_PIN',
    ])
    expect(Object.values(table).some((value) => typeof value === 'function')).toBe(false)
  })
})

describe("the pinned-release supplement adds only what the pinned binary writes and upstream's table lacks", () => {
  test('it is for the pinned release', async () => {
    const supplement = (await import(SUPPLEMENT_MODULE)) as PinnedSupplement
    expect(supplement.PINNED_SUPPLEMENT_RELEASE).toBe(PINNED_OPENSPEC_VERSION)
  })

  test("it repeats nothing upstream's table already holds, and has no duplicates", async () => {
    const supplement = (await import(SUPPLEMENT_MODULE)) as PinnedSupplement
    const fingerprints = new Set(upstream.RELEASED_GENERATED_FINGERPRINTS)
    const paths = new Set(upstream.RELEASED_GENERATED_PATHS)
    expect(supplement.PINNED_SUPPLEMENT_FINGERPRINTS.filter((f) => fingerprints.has(f))).toEqual([])
    expect(supplement.PINNED_SUPPLEMENT_PATHS.filter((p) => paths.has(p))).toEqual([])
    for (const list of [
      supplement.PINNED_SUPPLEMENT_FINGERPRINTS,
      supplement.PINNED_SUPPLEMENT_PATHS,
    ]) {
      expect(new Set(list).size).toBe(list.length)
    }
    expect(supplement.PINNED_SUPPLEMENT_FINGERPRINTS.every((f) => /^[0-9a-f]{16}$/.test(f))).toBe(
      true,
    )
  })
})
