// The embedded copy of the pinned `@fission-ai/openspec`'s built-in `schemas/`. Its CLI is code of
// the executable (`openspec-entry.ts`); its schemas are files, because `schema fork` copies them
// and `schema which` and `templates` print their paths. `mise run vendor:openspec` generates them
// as one JSON document, so cospec can also read their texts from memory, and this module writes
// them to a content-addressed folder under the extraction root (`extraction-root.ts`).

import { createHash } from 'node:crypto'
import { existsSync, realpathSync, writeSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

import openspecSchemas from '../vendor/openspec-schemas.json' with { type: 'json' }
import {
  type ExtractionPlaces,
  extractionPlaces,
  ExtractionRootError,
  withExtractionRoot,
  writeExtracted,
} from './extraction-root.ts'

/** Each built-in schema file, `<name>/<path>` with `/`, and its text. */
const schemas: Readonly<Record<string, string>> = openspecSchemas

/** A file of the version folder: its `/`-separated path there, and its bytes. */
export type EmbeddedFile = readonly [path: string, bytes: Uint8Array]

/** Every file of the version folder. */
export function embeddedFiles(): EmbeddedFile[] {
  return Object.entries(schemas).map(([path, text]): EmbeddedFile => [
    `schemas/${path}`,
    Buffer.from(text),
  ])
}

/**
 * The version folder's name. It is keyed on every file's path and bytes, not the openspec version
 * alone: a re-vendored file at the same pinned version, or a moved one, gets a fresh folder.
 */
export function versionFolderName(version: string, files: readonly EmbeddedFile[]): string {
  const digest = createHash('sha256')
  // The length ends each file's bytes, so no two lists hash alike.
  for (const [path, bytes] of files) digest.update(`${path}\0${bytes.length}\0`).update(bytes)
  return `openspec-${version}-${digest.digest('hex').slice(0, 16)}`
}

/**
 * Writes the built-in schemas of `version` into `root` (an extraction root) and returns the real
 * path of `<root>/openspec-<version>-<hash>/schemas`. Content-addressed and self-healing, so it is
 * safe to call repeatedly: the primitive the unit tests exercise directly.
 *
 * Post-condition: every file holds exactly the expected bytes (`writeExtracted` compares each, so
 * length-preserving corruption is caught and a missing file is written again); otherwise this
 * throws.
 *
 * A schema file must also have its owner write bit: openspec's `schema fork` copies each with its
 * mode into the user's project and then rewrites `schema.yaml`. `asItIs` drops that, for a cache
 * that is the only place left.
 */
export function extractEmbeddedSchemasInto(
  root: string,
  version: string,
  { asItIs = false }: { asItIs?: boolean } = {},
): string {
  const files = embeddedFiles()
  const verDir = resolve(root, versionFolderName(version, files))
  // Staged in the version folder, never beside the target: `schema fork` copies a schema folder as
  // it finds it, so a staged file there could reach the user's project.
  for (const [path, bytes] of files) writeExtracted(join(verDir, path), bytes, verDir, !asItIs)
  // The real path, as the binary prints it for a schema it finds beside its own file.
  return join(realpathSync(verDir), 'schemas')
}

/**
 * `extractEmbeddedSchemasInto` under the extraction root. Not memoized: the root follows the
 * environment, and its folder can be removed while the process runs, so every call asks and
 * compares the files again.
 */
export function extractEmbeddedSchemas(
  version: string,
  places: ExtractionPlaces = extractionPlaces(),
): string {
  return withExtractionRoot(
    (root) => extractEmbeddedSchemasInto(root, version),
    (cache) => extractEmbeddedSchemasInto(cache, version, { asItIs: true }),
    places,
  )
}

/**
 * What the OpenSpec run gives `setPackageSchemasDir`: the schemas are written the first time
 * OpenSpec asks, into the places cospec resolved. When neither can hold them it prints why and
 * ends the run, since OpenSpec may catch and reword what is thrown there. cospec reads that line
 * back (`core/openspec.ts`), and a terminal handover shows it.
 */
export function schemasDirResolver(version: string, places: ExtractionPlaces): () => string {
  let written: string | undefined
  return () => {
    try {
      written ??= extractEmbeddedSchemas(version, places)
    } catch (error) {
      if (!(error instanceof ExtractionRootError)) throw error
      writeSync(2, `cospec: ${error.message}\n`)
      process.exit(1)
    }
    return written
  }
}

/** A schema's own file among the embedded ones; the group is the schema's name. */
const SCHEMA_FILE = /^([^/]+)\/schema\.yaml$/

/** The names of the built-in schemas. */
export function embeddedSchemaNames(): string[] {
  return Object.keys(schemas).flatMap((path) => SCHEMA_FILE.exec(path)?.[1] ?? [])
}

/** `path` as a volume that folds case may compare it. By way of upper case, so `ſ` is `s`. */
const folded = (path: string): string => path.toUpperCase().toLowerCase()

/**
 * The text of the built-in schema `name`'s `schema.yaml`, or undefined when there is none. The
 * binary finds that file in the extracted copy by path, so `name` is read as part of a path,
 * joined under `schemas/`: a `./` or a trailing `/` drops out, and `../schemas/` leads back in.
 * Whether another case names the file is the volume's answer, and only that question extracts
 * the copy. Every other answer comes from memory.
 */
export function embeddedSchemaText(name: string, version: string): string | undefined {
  const file = join('schemas', name, 'schema.yaml').split(sep).join('/')
  const paths = Object.keys(schemas)
  const exact = paths.find((path) => `schemas/${path}` === file)
  if (exact !== undefined) return schemas[exact]
  const twin = paths.find((path) => folded(`schemas/${path}`) === folded(file))
  if (twin === undefined) return undefined
  const written = extractEmbeddedSchemas(version)
  return existsSync(join(written, '..', file)) ? schemas[twin] : undefined
}
