// `sanitizeInline` is a port: it must answer as the pinned binary's does.

import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import { sanitizeInline } from '../../../src/core/inline-text.ts'
import { openspecPackageDir } from '../../fixtures/openspec-package.ts'

const upstream = (await import(join(openspecPackageDir(), 'dist/core/references.js'))) as {
  sanitizeInline: (value: string, maxLength?: number) => string
}

describe('sanitizeInline', () => {
  test("flattens the binary's characters, every UTF-16 code unit", () => {
    const differing: string[] = []
    for (let code = 0; code <= 0xffff; code++) {
      const value = `a${String.fromCharCode(code, code)}b`
      if (sanitizeInline(value) !== upstream.sanitizeInline(value))
        differing.push(code.toString(16))
    }
    expect(differing).toEqual([])
  })

  test('trims and truncates as the binary does', () => {
    for (const value of [' \u2028a\u0085 ', 'k'.repeat(100), 'k'.repeat(101)])
      for (const max of [undefined, 100, Infinity])
        expect(sanitizeInline(value, max)).toBe(upstream.sanitizeInline(value, max))
  })
})
