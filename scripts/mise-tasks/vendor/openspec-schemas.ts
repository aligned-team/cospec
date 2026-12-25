// Generate apps/cli/src/vendor/openspec-schemas.json: every file of the pinned openspec's built-in
// `schemas/`, as `{ "<name>/<path>": "<text>" }`. The compiled binary embeds that document and
// writes the files out when OpenSpec asks for them (`core/openspec-embedded.ts`). One document, so
// a pin that adds a file needs no new import.
//
// Usage: bun run openspec-schemas.ts <package-dir> <outfile>
// `scripts/mise-tasks/vendor/openspec` runs it in both modes. No shebang: a test imports this
// module, and the scan that selects tests for a change cannot read one.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const FAIL = 'vendor:openspec (schemas)'

/**
 * The document for the openspec package at `packageDir`. Throws on anything it cannot carry byte
 * for byte, and when it finds no schema.
 */
export function schemasDocument(packageDir: string): string {
  const root = join(packageDir, 'schemas')
  const files: [string, string][] = []
  const walk = (folder: string): void => {
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
      // `/` on every platform: it is the key the document carries.
      const name = folder === '' ? entry.name : `${folder}/${entry.name}`
      const path = join(root, name)
      if (entry.isDirectory()) walk(name)
      else if (entry.isFile()) {
        const bytes = readFileSync(path)
        const text = bytes.toString('utf8')
        if (!Buffer.from(text).equals(bytes)) throw new Error(`${FAIL}: ${path} is not UTF-8`)
        files.push([name, text])
      } else throw new Error(`${FAIL}: ${path} is neither a file nor a directory`)
    }
  }
  walk('')
  if (!files.some(([name]) => /^[^/]+\/schema\.yaml$/.test(name)))
    throw new Error(`${FAIL}: no <name>/schema.yaml under ${root}`)
  const sorted = files.toSorted(([a], [b]) => (a < b ? -1 : 1))
  return `${JSON.stringify(Object.fromEntries(sorted), null, 2)}\n`
}

if (import.meta.main) {
  const [packageDir, outfile] = process.argv.slice(2)
  if (packageDir === undefined || outfile === undefined) {
    console.error('usage: openspec-schemas.ts <package-dir> <outfile>')
    process.exit(2)
  }
  writeFileSync(outfile, schemasDocument(packageDir))
}
