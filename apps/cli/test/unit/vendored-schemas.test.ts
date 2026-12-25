// The built-in schema files the compiled binary carries (issue #141): the committed
// `vendor/openspec-schemas.json` and the generator `vendor:openspec` writes it with.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { schemasDocument } from '../../../../scripts/mise-tasks/vendor/openspec-schemas.ts'
import {
  cleanupAll,
  mkTempRepo,
  openspecBinPath,
  REPO_ROOT,
  writeFiles,
} from '../fixtures/support.ts'

afterAll(cleanupAll)

test('the committed document equals a fresh generation from the pinned package', () => {
  const committed = readFileSync(join(REPO_ROOT, 'apps/cli/src/vendor/openspec-schemas.json'))
  expect(committed.toString('utf8')).toBe(schemasDocument(dirname(dirname(openspecBinPath()))))
})

/** A package folder holding `files` under `schemas/`. */
function packageWith(files: Record<string, string>): string {
  const dir = mkTempRepo()
  mkdirSync(join(dir, 'schemas'))
  writeFiles(join(dir, 'schemas'), files)
  return dir
}

describe('the generator', () => {
  test('carries every file, sorted, with `/` paths and its text as it is', () => {
    const dir = packageWith({
      'b/templates/t.md': 'crlf\r\n',
      'b/schema.yaml': '\uFEFFname: b\n',
      'a/schema.yaml': 'name: a',
    })
    const document = schemasDocument(dir)
    expect(Object.entries(JSON.parse(document) as Record<string, string>)).toEqual([
      ['a/schema.yaml', 'name: a'],
      ['b/schema.yaml', '\uFEFFname: b\n'],
      ['b/templates/t.md', 'crlf\r\n'],
    ])
    expect(document).toEndWith('\n}\n')
  })

  test('throws on a file that is not UTF-8', () => {
    const dir = packageWith({ 'a/schema.yaml': 'name: a\n' })
    writeFileSync(join(dir, 'schemas/a/bytes'), Buffer.from([0xff, 0xfe, 0x00]))
    expect(() => schemasDocument(dir)).toThrow('bytes is not UTF-8')
  })

  // Windows needs a privilege to make a link.
  test.skipIf(process.platform === 'win32')('throws on a link', () => {
    const dir = packageWith({ 'a/schema.yaml': 'name: a\n' })
    symlinkSync('schema.yaml', join(dir, 'schemas/a/link'))
    expect(() => schemasDocument(dir)).toThrow('link is neither a file nor a directory')
  })

  test.each([
    ['an empty folder', {}],
    ['no schema.yaml', { 'a/templates/t.md': '' }],
    ['a schema.yaml only at another depth', { 'schema.yaml': '', 'a/b/schema.yaml': '' }],
  ] as [string, Record<string, string>][])('throws on %s', (_, files) => {
    expect(() => schemasDocument(packageWith(files))).toThrow('no <name>/schema.yaml')
  })
})
