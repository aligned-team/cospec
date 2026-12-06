// Two fence rules, each in one place (spec-parsing-1-17, design decision 12).
//
// `buildCodeFenceMask` in `core/deltas.ts` is the fence rule of the documents the binary's
// validate and archive read (openspec 1.16.0, #2131): every reader of a delta spec or a living
// spec takes its mask from it and keeps no private toggle (a second rule is the drift openspec's
// own `code-fence.ts` exists to prevent). cospec's own artifacts keep the triple-backtick toggle
// their parsers always read, and only those three parsers hold it; their behaviour is pinned
// against main in `own-artifact-fences.test.ts`. This test pins the shape of the source.

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

// Reads every source file through fs: cli.ts reaches them, so `bun test --changed`
// selects this file when one changes.
import '../../../src/cli.ts'

const SRC = join(import.meta.dir, '../../../src')

function sources(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return entry.name.endsWith('.ts') ? [path] : []
  })
}

/**
 * A regular expression literal that tests for a literal triple-backtick opener (the helper's own
 * pattern is `{3,}`, so it does not match), or a fence-state flag.
 */
const OWN_FENCE_RULE = /\/\^\\s\*`{3}|\binFence\b/

const OWN_ARTIFACT_PARSERS = ['core/proposal.ts', 'core/tasks.ts', 'core/verification.ts']

describe('fence rules', () => {
  test('only the own-artifact parsers hold a triple-backtick toggle', () => {
    const own = sources()
      .filter((file) => OWN_FENCE_RULE.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file))
      .toSorted()
    expect(own).toEqual(OWN_ARTIFACT_PARSERS)
  })

  for (const file of OWN_ARTIFACT_PARSERS)
    test(`${file} does not read the spec documents' fence rule`, () => {
      expect(readFileSync(join(SRC, file), 'utf8')).not.toContain('buildCodeFenceMask')
    })

  for (const file of ['core/deltas.ts', 'core/rebuilt-spec.ts'])
    test(`${file} reads fences through buildCodeFenceMask`, () => {
      const text = readFileSync(join(SRC, file), 'utf8')
      expect(text).toContain('buildCodeFenceMask(')
      expect(OWN_FENCE_RULE.test(text)).toBe(false)
    })
})
