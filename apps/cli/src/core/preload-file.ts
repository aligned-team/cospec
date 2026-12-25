// The files Bun preloads ahead of the wrapped binary (`--preload <file>`): the
// readdir preload on every wrapped call (`readdir-preload.ts`) and the handover
// preload wherever the binary may prompt (`handover-preload.ts`), and the empty
// bunfig and tsconfig the wrapped Bun reads instead of the project's
// (`bun-isolation.ts`).
// Each is a small file cospec writes content-addressed under the extraction root
// (`extraction-root.ts`), so a read-only cache never stops a wrapped call.

import { createHash } from 'node:crypto'
import { resolve } from 'node:path'

import { withExtractionRoot, writeExtracted } from './extraction-root.ts'

/** One file Bun is handed: what it is called, how Bun loads it, and its source. */
export interface PreloadFile {
  /** The file name's stem, e.g. `handover-preload`; the content digest follows it. */
  stem: string
  /** `mjs` for an ES module, `cjs` for CommonJS, `toml` for a bunfig, `json` for a tsconfig. */
  extension: 'mjs' | 'cjs' | 'toml' | 'json'
  source: string
}

/**
 * Writes `file` into `root` (content-addressed, atomic, self-healing like the
 * embedded bundle's extraction) and returns its path. Throws when the file on
 * disk does not hold the source afterwards.
 */
export function writePreloadInto(root: string, file: PreloadFile): string {
  const digest = createHash('sha256').update(file.source).digest('hex')
  // Absolute: Bun reads a relative path that starts with neither `./` nor `../` as a package name.
  const path = resolve(root, `${file.stem}-${digest.slice(0, 16)}.${file.extension}`)
  writeExtracted(path, Buffer.from(file.source))
  return path
}

/** `file`'s path under the extraction root: cospec's cache, or its fallback. */
export function materializePreload(file: PreloadFile): string {
  return withExtractionRoot((root) => writePreloadInto(root, file))
}
