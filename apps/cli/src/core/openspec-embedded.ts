// The compiled cospec binary embeds a self-contained, single-file bundle of the
// pinned `@fission-ai/openspec` CLI (built by `mise run vendor:openspec`). This
// module extracts that embedded bundle to a content-addressed folder and
// returns a runnable path, so a standalone install (mise / GitHub release — no
// node_modules, no bun, no npm) can still run every wrapped openspec call via
// the binary's own bun runtime (`process.execPath` + BUN_BE_BUN=1). The folder
// is under the extraction root (`extraction-root.ts`).
//
// The bundle is imported with `{ type: 'file' }` so `bun build --compile`
// embeds it into $bunfs (the established canon-embed pattern); `readFileSync`
// on the returned path works in both compiled and `bun run` modes.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import openspecBundlePath from '../vendor/openspec.bundle.js.tpl' with { type: 'file' }
import { withExtractionRoot, writeExtracted } from './extraction-root.ts'

function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

let extracted: string | undefined

/**
 * Extract the embedded openspec bundle into `root` (an extraction root) for
 * `version` and return the path to the runnable bundle file. Content-addressed
 * and self-healing; not memoized (the process-level cache lives in
 * `extractEmbeddedOpenspec`), so it is safe to call repeatedly: the primitive
 * the unit tests exercise directly.
 *
 * Layout:
 *   <root>/openspec-<version>-<hash>/package.json           synthesized manifest
 *   <root>/openspec-<version>-<hash>/vendor/bin/openspec.js  the bundle
 * The bundle carries every module it loads, openspec's `../../package.json`
 * among them, so it loads nothing beside itself. The synthesized manifest stays
 * because openspec's `getInstallDir` tests that `../../package.json` exists.
 * openspec's built-in `schemas/` are NOT needed: a cospec-managed project always
 * has project-local `openspec/schemas/`, which wins openspec's resolution order.
 *
 * The folder is keyed on the embedded bundle's content hash, not the openspec
 * version alone: a re-vendored bundle at the SAME pinned version (a bun-toolchain
 * bump, a bundled transitive-dep patch) lands in a fresh folder instead of
 * silently reusing a byte-length-equal stale copy. The manifest is written (and
 * repaired) independently of the bundle, so a bin-good/manifest-missing cache
 * from an interrupted first run self-heals.
 *
 * Post-condition: both files hold exactly the expected bytes (`writeExtracted`
 * compares them, so length-preserving corruption is caught); otherwise this
 * throws (the wrapped-call observable for the extraction step).
 */
export function extractEmbeddedOpenspecInto(root: string, version: string): string {
  const source = readFileSync(openspecBundlePath)
  // Absolute: Bun reads a relative path that starts with neither `./` nor `../` as a package name.
  const verDir = resolve(root, `openspec-${version}-${sha256(source).slice(0, 16)}`)
  const binPath = join(verDir, 'vendor', 'bin', 'openspec.js')
  const manifest = `${JSON.stringify({ name: '@fission-ai/openspec', version, type: 'module' })}\n`
  writeExtracted(join(verDir, 'package.json'), Buffer.from(manifest))
  writeExtracted(binPath, source)
  return binPath
}

/**
 * Extract the embedded openspec bundle for `version` and return the path to the
 * runnable bundle file. Memoized per process over `extractEmbeddedOpenspecInto`.
 */
export function extractEmbeddedOpenspec(version: string): string {
  extracted ??= withExtractionRoot((root) => extractEmbeddedOpenspecInto(root, version))
  return extracted
}
