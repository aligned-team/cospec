import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'

import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'

import pkg from '../../package.json'
import { assertInsideProject } from '../harness/scan-walk.ts'
import { errnoCodeOf, type ReadFailures, readManaged } from './managed-read.ts'

// The managed-file protocol (DESIGN §6.3, §6.5). Every generated file carries
// provenance so `update` can tell an untouched managed file (rewrite freely)
// from a user-edited one (preserve, write a .cospec-new sidecar) from a foreign
// file (never clobber). Markdown-with-frontmatter files self-describe via a
// `metadata` block; frontmatter-less files (schemas) track hashes in the
// `openspec/.cospec-manifest.json` manifest. Outcomes are a frozen contract.

export const MANAGED_AUTHOR = 'cospec'
export const CONTENT_HASH_PREFIX = 'sha256:'
export const COSPEC_VERSION: string = pkg.version

/** The `generatedBy` provenance tag, e.g. `cospec@0.1.0`. */
export function generatedByTag(version: string = COSPEC_VERSION): string {
  return `cospec@${version}`
}

export const CURRENT_GENERATED_BY = generatedByTag()

/**
 * The text two renderings of one generated file are compared and hashed by: a leading BOM and
 * CRLF line endings are what a checkout or an editor changes without anyone editing the file,
 * so both are ignored, and nothing else is (the rule of the pinned binary's
 * `normalizeCommandContent`). LF text with no BOM is returned as it is, so every hash cospec
 * ever stamped still verifies.
 */
export function normalizeEquivalent(text: string): string {
  return text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')
}

/**
 * `sha256:<hex>` of the given content (body-only for frontmatter files), taken over
 * {@link normalizeEquivalent} of it.
 */
export function computeContentHash(content: string): string {
  return (
    CONTENT_HASH_PREFIX +
    createHash('sha256').update(normalizeEquivalent(content), 'utf8').digest('hex')
  )
}

export type WriteOutcome =
  | 'created'
  | 'updated'
  | 'unchanged'
  | 'preserved-foreign'
  | 'preserved-modified'
  | 'forced'
  | 'removed'

export interface WriteResult {
  path: string
  outcome: WriteOutcome
  /** Sidecar path written for `preserved-*` outcomes (`<path>.cospec-new`). */
  sidecar?: string
  /** `home` when `path` is an absolute path under the user's home directory, not the project. */
  scope?: 'home'
  /**
   * A `.codex/skills` copy the migration kept because this run left no current copy of it in
   * `.agents/skills` (its workflow was not rendered, or its replacement is held): there is nothing
   * it could differ from. Present only then.
   */
  noReplacement?: true
}

/**
 * A removal that left an edited file in place (`removeMarkdown`, `removeFrontmatterless`):
 * `preserved-modified` with no sidecar, because nothing is written beside a file cospec no
 * longer generates. No later run can reconcile it, so it is reported as kept and is never drift.
 */
export function isKeptEdited(result: WriteResult): boolean {
  return result.outcome === 'preserved-modified' && result.sidecar === undefined
}

interface SplitResult {
  frontmatter?: Record<string, unknown>
  body: string
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/

/** Split a `---`-delimited YAML frontmatter block from the body. */
export function splitFrontmatter(text: string): SplitResult {
  // A BOM in front of the opening fence is a checkout artefact, not a missing frontmatter.
  const match = FRONTMATTER.exec(text.replace(/^\uFEFF/, ''))
  if (match === null) return { body: text }
  let frontmatter: Record<string, unknown> | undefined
  try {
    const parsed = parseYaml(match[1]!) as unknown
    frontmatter =
      parsed !== null && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : undefined
  } catch {
    frontmatter = undefined
  }
  return { frontmatter, body: match[2]! }
}

interface ManagedMeta {
  author?: string
  generatedBy?: string
  contentHash?: string
}

function readMeta(frontmatter: Record<string, unknown> | undefined): ManagedMeta | undefined {
  if (frontmatter === undefined) return undefined
  const meta = frontmatter.metadata
  if (meta === null || typeof meta !== 'object') return undefined
  const record = meta as Record<string, unknown>
  return {
    author: typeof record.author === 'string' ? record.author : undefined,
    generatedBy: typeof record.generatedBy === 'string' ? record.generatedBy : undefined,
    contentHash: typeof record.contentHash === 'string' ? record.contentHash : undefined,
  }
}

export type ManagedState = 'managed' | 'modified' | 'foreign'

/**
 * Classify existing markdown by its own provenance, without writing: `managed` when the
 * `metadata` block names cospec and its `contentHash` still matches the body, `modified`
 * when it names cospec but the body changed since, `foreign` when it carries no provenance.
 */
export function classifyManagedMarkdown(text: string): ManagedState {
  const { frontmatter, body } = splitFrontmatter(text)
  const meta = readMeta(frontmatter)
  if (meta === undefined || meta.author !== MANAGED_AUTHOR || meta.contentHash === undefined) {
    return 'foreign'
  }
  return meta.contentHash === computeContentHash(body) ? 'managed' : 'modified'
}

/**
 * Classify an existing frontmatter-less file against the manifest hash `priorHash`: no hash
 * means cospec never wrote it (`foreign`), a differing hash means it was edited since.
 */
export function classifyManifestFile(text: string, priorHash: string | undefined): ManagedState {
  if (priorHash === undefined) return 'foreign'
  return computeContentHash(text) === priorHash ? 'managed' : 'modified'
}

export interface ManagedFrontmatter {
  /** Frontmatter fields excluding the injected `metadata` block (e.g. name, description). */
  fields: Record<string, unknown>
  body: string
}

/** Serialize a managed markdown file with the provenance `metadata` block injected. */
export function renderManaged(
  fm: ManagedFrontmatter,
  generatedBy: string = CURRENT_GENERATED_BY,
): string {
  const doc = {
    ...fm.fields,
    metadata: {
      author: MANAGED_AUTHOR,
      generatedBy,
      contentHash: computeContentHash(fm.body),
    },
  }
  const yamlText = stringifyYaml(doc, { lineWidth: 0 }).trimEnd()
  return `---\n${yamlText}\n---\n${fm.body}`
}

function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
  writeFileSync(tmp, content)
  try {
    renameSync(tmp, path)
  } catch (error) {
    // A target that cannot be replaced (a directory, an immutable file) fails the rename; do not
    // leave the staged copy behind.
    rmSync(tmp, { force: true })
    throw error
  }
}

export interface WriteManagedOptions {
  generatedBy?: string
  /** Treat a user-modified managed file as unmodified (explicit clobber). */
  force?: boolean
}

/**
 * The 6-outcome managed-write for a markdown-with-frontmatter file (DESIGN §6.5).
 * A version bump alone (same body, newer `generatedBy`) yields `updated` so the
 * one frontmatter line is refreshed.
 */
export function writeManaged(
  path: string,
  fm: ManagedFrontmatter,
  opts: WriteManagedOptions = {},
): WriteResult {
  const generatedBy = opts.generatedBy ?? CURRENT_GENERATED_BY
  const full = renderManaged(fm, generatedBy)
  const sidecar = `${path}.cospec-new`

  if (!existsSync(path)) {
    atomicWrite(path, full)
    return { path, outcome: 'created' }
  }

  const existing = readFileSync(path, 'utf8')
  const { frontmatter, body } = splitFrontmatter(existing)
  const meta = readMeta(frontmatter)

  if (meta === undefined || meta.author !== MANAGED_AUTHOR || meta.contentHash === undefined) {
    atomicWrite(sidecar, full)
    return { path, outcome: 'preserved-foreign', sidecar }
  }

  if (meta.contentHash === computeContentHash(body)) {
    // Unmodified managed file.
    if (normalizeEquivalent(body) === fm.body && meta.generatedBy === generatedBy) {
      return { path, outcome: 'unchanged' }
    }
    atomicWrite(path, full)
    return { path, outcome: 'updated' }
  }

  // User modified a managed file.
  if (opts.force) {
    atomicWrite(path, full)
    return { path, outcome: 'forced' }
  }
  atomicWrite(sidecar, full)
  return { path, outcome: 'preserved-modified', sidecar }
}

export interface WriteManifestOptions {
  /** The last generated hash for this path from the manifest, if tracked. */
  priorHash?: string
  force?: boolean
}

/**
 * The same 6-outcome protocol for a frontmatter-less file (schema.yaml,
 * templates) tracked by the manifest instead of an in-file metadata block.
 */
export function writeManagedManifestFile(
  path: string,
  content: string,
  opts: WriteManifestOptions = {},
): WriteResult {
  const sidecar = `${path}.cospec-new`

  if (!existsSync(path)) {
    atomicWrite(path, content)
    return { path, outcome: 'created' }
  }

  const existing = readFileSync(path, 'utf8')

  if (opts.priorHash === undefined) {
    // Exists but never tracked by us — foreign; never clobber.
    atomicWrite(sidecar, content)
    return { path, outcome: 'preserved-foreign', sidecar }
  }

  if (computeContentHash(existing) === opts.priorHash) {
    if (normalizeEquivalent(existing) === content) return { path, outcome: 'unchanged' }
    atomicWrite(path, content)
    return { path, outcome: 'updated' }
  }

  if (opts.force) {
    atomicWrite(path, content)
    return { path, outcome: 'forced' }
  }
  atomicWrite(sidecar, content)
  return { path, outcome: 'preserved-modified', sidecar }
}

/**
 * Resolve a manifest-supplied relative path to an absolute one, but only if it
 * stays strictly inside one of `roots` (each a directory cospec owns, expressed
 * relative to `cwd`). Manifest keys come from a committed `.cospec-manifest.json`
 * that may be attacker-controlled — you clone or pull an untrusted openspec repo
 * whose manifest is poisoned — so a crafted key like `../victim.txt`, an
 * absolute path, or a `foo/../../etc/hosts` traversal must never resolve to a
 * file outside the harness/openspec tree. Returns the absolute path when
 * `relpath` is an ordinary relative path contained by a root; otherwise
 * `undefined` (the caller must skip it, never join-and-delete). `absoluteRoots` are
 * absolute directories outside the project (the resolved home skills directory); an absolute
 * `relpath` inside one is contained, and no relative path ever is.
 */
export function resolveContainedPath(
  cwd: string,
  relpath: string,
  roots: readonly string[],
  absoluteRoots: readonly string[] = [],
): string | undefined {
  if (relpath === '') return undefined
  // An absolute path is one a home-scoped file is reported under: it resolves only inside an
  // absolute root the caller names (the resolved home skills directory), never `roots`.
  const absolute = isAbsolute(relpath)
  if (absolute && absoluteRoots.length === 0) return undefined
  // Reject any traversal/degenerate segment up front, independent of what `resolve` would
  // later collapse.
  const segments = absolute ? relpath.slice(sep.length).split(/[/\\]/) : relpath.split(/[/\\]/)
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) return undefined
  const abs = resolve(cwd, relpath)
  for (const root of absolute ? absoluteRoots : roots) {
    const rootAbs = resolve(cwd, root)
    // Must be a descendant of the root, never the root dir itself.
    if (abs !== rootAbs && abs.startsWith(rootAbs + sep)) return abs
  }
  return undefined
}

/**
 * Delete a managed file that the current version no longer emits — only when it
 * is unmodified (hash matches the manifest) or `force`; otherwise leave it and
 * report `preserved-modified`. An already-absent file reports `removed`.
 *
 * `relpath` is a manifest key and therefore untrusted: it is run through
 * {@link resolveContainedPath} against `roots` before any filesystem access, so
 * a poisoned manifest cannot make this delete outside the dirs cospec owns.
 * Returns `undefined` (no-op) when the path escapes containment.
 */
export function removeManagedFile(
  cwd: string,
  relpath: string,
  roots: readonly string[],
  priorHash: string | undefined,
  force = false,
): WriteResult | undefined {
  const path = resolveContainedPath(cwd, relpath, roots)
  if (path === undefined) return undefined
  if (!existsSync(path)) return { path: relpath, outcome: 'removed' }
  const existing = readFileSync(path, 'utf8')
  if (force || (priorHash !== undefined && computeContentHash(existing) === priorHash)) {
    // The lexical check above cannot see a link: re-check by realpath right before the delete.
    assertInsideProject(cwd, path)
    rmSync(path)
    return { path: relpath, outcome: 'removed' }
  }
  return { path: relpath, outcome: 'preserved-modified' }
}

export interface Manifest {
  cospecVersion: string
  /** repo-relative path → `sha256:<hex>` of the generated content. */
  files: Record<string, string>
  /**
   * Harnesses with a file the last run could not write. A harness none of whose files exist
   * leaves no other evidence for `update` to find, so this is how the next run retries it.
   * Absent when empty.
   */
  retry?: string[]
}

/** The manifest's project-relative path, as a report names it. */
export const MANIFEST_RELPATH = 'openspec/.cospec-manifest.json'

export function manifestPath(cwd: string): string {
  return join(cwd, 'openspec', '.cospec-manifest.json')
}

/**
 * Read `openspec/.cospec-manifest.json`; `undefined` when absent or unparseable. A manifest that
 * cannot be read for a permission is `undefined` too, but is recorded in `reads` as one failed
 * file: the files it tracks cannot be told from files cospec never wrote, so a caller that finds
 * it there measures none of them (design D5). A directory where the manifest belongs is no
 * manifest to read: the write of the manifest is what is refused and listed, as harness-write-safety
 * decided, and the plan rule it fixed for a manifest that cannot be written stays as it is.
 */
export function readManifest(cwd: string, reads?: ReadFailures): Manifest | undefined {
  const read = readManaged(manifestPath(cwd), { existenceTest: true })
  if (read.state === 'absent') return undefined
  if (read.state === 'unreadable') {
    if (errnoCodeOf(read.cause) !== 'EISDIR') reads?.add(MANIFEST_RELPATH, read.error)
    return undefined
  }
  let doc: unknown
  try {
    // A BOM a checkout or an editor put in front is not part of the document.
    doc = JSON.parse(normalizeEquivalent(read.text))
  } catch {
    return undefined
  }
  if (doc === null || typeof doc !== 'object') return undefined
  const record = doc as Record<string, unknown>
  const files = record.files
  const retry = Array.isArray(record.retry)
    ? record.retry.filter((id): id is string => typeof id === 'string')
    : []
  return {
    cospecVersion: typeof record.cospecVersion === 'string' ? record.cospecVersion : '',
    files: files !== null && typeof files === 'object' ? (files as Record<string, string>) : {},
    ...(retry.length > 0 ? { retry } : {}),
  }
}

function serializeManifest(manifest: Manifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`
}

/**
 * Whether `openspec/.cospec-manifest.json` already holds what writing `manifest` would put there,
 * compared through {@link normalizeEquivalent} as every generated file is: a CRLF or BOM checkout
 * of the same bytes is current. A manifest that is missing, or cannot be read for a permission, a
 * path type or a link loop, is not: the write that follows is refused or fails with its own error.
 */
export function manifestUpToDate(cwd: string, manifest: Manifest): boolean {
  try {
    return (
      normalizeEquivalent(readFileSync(manifestPath(cwd), 'utf8')) === serializeManifest(manifest)
    )
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (['ENOENT', 'ENOTDIR', 'EISDIR', 'EACCES', 'EPERM', 'ELOOP'].includes(code ?? '')) {
      return false
    }
    throw error
  }
}

export function writeManifest(cwd: string, manifest: Manifest): void {
  assertInsideProject(cwd, manifestPath(cwd))
  atomicWrite(manifestPath(cwd), serializeManifest(manifest))
}
