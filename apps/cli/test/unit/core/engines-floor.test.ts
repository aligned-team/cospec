// cospec's published `engines.node` must not promise a Node older than the one the wrapped
// @fission-ai/openspec package requires (npm prints EBADENGINE for the dependency otherwise), and
// the tests-only node pin in mise.toml must satisfy both. Read from the installed package, through
// the resolver the product uses, so a pin bump that raises the wrapped floor fails here first.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { openspecPackageDir } from '../../../src/core/openspec.ts'

type Version = readonly [number, number, number]

const CLI_DIR = join(import.meta.dir, '../../..')
const MISE_TOML = join(CLI_DIR, '../../mise.toml')

/** The minimum of a `>=X[.Y[.Z]]` range; anything else is a shape this test does not know. */
function minimumOf(range: string): Version {
  const m = /^>=\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(range.trim())
  if (m === null) throw new Error(`unsupported engines range: ${range}`)
  return [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)]
}

function compare(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i]! !== b[i]!) return a[i]! - b[i]!
  return 0
}

/** Why `ours` is not high enough, or undefined when it is. */
function floorProblem(ours: string, wrapped: string): string | undefined {
  return compare(minimumOf(ours), minimumOf(wrapped)) >= 0
    ? undefined
    : `cospec engines.node "${ours}" is lower than the wrapped package's "${wrapped}"`
}

function enginesNode(path: string): string {
  const pkg = JSON.parse(readFileSync(path, 'utf-8')) as { engines?: { node?: string } }
  const node = pkg.engines?.node
  if (node === undefined) throw new Error(`${path} declares no engines.node`)
  return node
}

const ours = enginesNode(join(CLI_DIR, 'package.json'))
const wrapped = enginesNode(join(openspecPackageDir(), 'package.json'))

describe('the Node floor', () => {
  test("cospec's engines.node is at least the wrapped package's", () => {
    expect(floorProblem(ours, wrapped)).toBeUndefined()
  })

  test('a higher wrapped floor fails, naming both ranges', () => {
    expect(floorProblem('>=22.12.0', '>=24.0.0')).toBe(
      `cospec engines.node ">=22.12.0" is lower than the wrapped package's ">=24.0.0"`,
    )
    expect(floorProblem('>=18', '>=22.12.0')).toContain('">=18"')
  })

  test("mise.toml's tests-only node pin satisfies both floors", () => {
    const toml = readFileSync(MISE_TOML, 'utf-8')
    const pin = /^node\s*=\s*"(\d+\.\d+\.\d+)"/m.exec(toml)?.[1]
    expect(pin).toBeDefined()
    const version = pin!.split('.').map(Number) as unknown as Version
    expect(compare(version, minimumOf(ours))).toBeGreaterThanOrEqual(0)
    expect(compare(version, minimumOf(wrapped))).toBeGreaterThanOrEqual(0)
  })
})
