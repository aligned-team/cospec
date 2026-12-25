// Write the vendored single-file openspec bundle (called by
// scripts/mise-tasks/vendor/openspec). Usage: bun run openspec-bundle.ts <bin-entry> <outfile>
//
// `openspec-build.ts` builds it. This fails, and writes nothing, when the bundle looks a module up
// while it runs: a form the build does not rewrite, or a dependency that brings its own.

import { runtimeLookups } from './module-lookups.ts'
import { buildOpenspecBundle } from './openspec-build.ts'

const [binEntry, outfile] = process.argv.slice(2)
if (binEntry === undefined || outfile === undefined) {
  console.error('usage: openspec-bundle.ts <bin-entry> <outfile>')
  process.exit(2)
}

// Read unminified: it holds what the minified bundle holds, under names that do not move.
const readable = await buildOpenspecBundle(binEntry, { minify: false })
const left = runtimeLookups(await readable.text())
if (left.length > 0) {
  console.error('vendor:openspec: the bundle still looks a module up at run time:')
  for (const line of left) console.error(`  ${line}`)
  process.exit(1)
}
await Bun.write(outfile, await buildOpenspecBundle(binEntry, { minify: true }))
