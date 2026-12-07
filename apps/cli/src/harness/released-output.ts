// "Is this file one an OpenSpec release wrote?" — a port of the pinned binary's
// `core/shared/generated-fingerprint.js` (and the marker-block reads it makes through
// `utils/file-system.js`), over the vendored released-output table
// (`released-fingerprints.ts`, written by `vendor:openspec`) plus the pinned-release supplement
// (`released-fingerprints-pinned.ts`).
//
// Two independent keys decide that a leftover is unedited release output: the content's
// fingerprint (here, `isReleasedContent`) and the path it sits at (`isReleasedPath`). Nothing
// here reads or writes a file; the decision to delete lives in one other module.
//
// The normaliser is upstream's, character for character, and nothing wider: no trailing
// whitespace, final newline or lone-CR handling, since anything extra widens "unedited". Its
// line-ending and BOM step is the one function cospec already compares every generated file by
// (`normalizeEquivalent`).

import { createHash } from 'node:crypto'
import { basename } from 'node:path'

import { normalizeEquivalent } from '../core/managed-files.ts'
import { HARNESS_TABLE, type HarnessAdapter, SKILL_FILE } from './adapters.ts'
import { findMarkerIndex, OPENSPEC_MARKERS } from './legacy-config-blocks.ts'
import {
  PINNED_SUPPLEMENT_FINGERPRINTS,
  PINNED_SUPPLEMENT_PATHS,
} from './released-fingerprints-pinned.ts'
import {
  RELEASED_GENERATED_FINGERPRINTS,
  RELEASED_GENERATED_PATHS,
  RELEASED_TABLE_FIRST_RELEASE,
  RELEASED_TABLE_PIN,
} from './released-fingerprints.ts'

/** The OpenSpec releases whose output the table can recognise, as `first–last`. */
export const RECOGNIZED_RANGE = `${RELEASED_TABLE_FIRST_RELEASE}–${RELEASED_TABLE_PIN}`

/** Upstream's `WORKFLOW_TO_SKILL_DIR` values: the skill dirs OpenSpec writes. */
export const OPENSPEC_SKILL_DIRS = [
  'openspec-explore',
  'openspec-new-change',
  'openspec-continue-change',
  'openspec-apply-change',
  'openspec-update-change',
  'openspec-ff-change',
  'openspec-sync-specs',
  'openspec-archive-change',
  'openspec-bulk-archive-change',
  'openspec-verify-change',
  'openspec-onboard',
  'openspec-propose',
] as const

const GENERATED_VERSION =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

/**
 * Upstream's `normalizeGeneratedContent`: a BOM, checkout line endings and a valid generated
 * version inside the leading YAML frontmatter, the parts of a generated file that change between
 * releases or checkouts without anyone editing it. Only the first line that has the shape of a
 * version line is considered, and only a SemVer value is replaced: free-form `generatedBy` text
 * stays material.
 */
export function normalizeGeneratedContent(content: string): string {
  const normalized = normalizeEquivalent(content)
  const frontmatter = /^---\n[\s\S]*?\n---(?:\n|$)/.exec(normalized)?.[0]
  if (frontmatter === undefined) return normalized
  // `[ \t]` rather than `\s`, as upstream: a blank run can never cross a newline.
  const versionLine = /^([ \t]*generatedBy:[ \t]*)(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"'#]+))[ \t]*$/m
  const fm = frontmatter.replace(
    versionLine,
    (line, prefix: string, dq?: string, sq?: string, bare?: string) => {
      const version = dq ?? sq ?? bare
      return version !== undefined && GENERATED_VERSION.test(version)
        ? `${prefix}"<generated-version>"`
        : line
    },
  )
  return fm + normalized.slice(frontmatter.length)
}

/** Upstream's content fingerprint: sha256 of the normalised UTF-8, the first sixteen hex digits. */
export function fingerprintGeneratedContent(content: string): string {
  return createHash('sha256')
    .update(normalizeGeneratedContent(content), 'utf8')
    .digest('hex')
    .slice(0, 16)
}

// `ignoreBOM: true` is load-bearing: it keeps every BOM, so the normaliser strips exactly one, as
// upstream's `readFileSync(..., 'utf8')` path does (a default decoder would strip one itself).
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/**
 * The text of a file's bytes, or `undefined` when they are not valid UTF-8. A deliberate stricter
 * divergence: upstream decodes leniently (invalid bytes become U+FFFD), so distinct invalid files
 * could collapse to one string; strict decoding can only reduce matches.
 */
export function decodeGenerated(bytes: Uint8Array): string | undefined {
  try {
    return STRICT_UTF8.decode(bytes)
  } catch (error) {
    // `fatal: true` reports invalid input as a TypeError; anything else is not this question.
    if (error instanceof TypeError) return undefined
    throw error
  }
}

let fingerprints: ReadonlySet<string> | undefined
let paths: ReadonlySet<string> | undefined

/** Whether `content` is, once normalised, a file some released OpenSpec version generated. */
export function isReleasedContent(content: string): boolean {
  fingerprints ??= new Set([...RELEASED_GENERATED_FINGERPRINTS, ...PINNED_SUPPLEMENT_FINGERPRINTS])
  return fingerprints.has(fingerprintGeneratedContent(content))
}

/** Whether a project-relative, forward-slashed path is one a release wrote a generated file at. */
export function isReleasedPath(relpath: string): boolean {
  paths ??= new Set([...RELEASED_GENERATED_PATHS, ...PINNED_SUPPLEMENT_PATHS])
  return paths.has(relpath)
}

/**
 * Upstream's `findMarkerBlock`: the span `removeMarkerBlock` would cut, markers included, found by
 * the same own-line rules, or `undefined` when there is none. Built on the helpers the strip uses,
 * so the fingerprint and the strip cannot disagree on where a block is.
 */
function findMarkerBlock(content: string): string | undefined {
  const startIndex = findMarkerIndex(content, OPENSPEC_MARKERS.start)
  if (startIndex === -1) return undefined
  const endIndex = findMarkerIndex(
    content,
    OPENSPEC_MARKERS.end,
    startIndex + OPENSPEC_MARKERS.start.length,
  )
  if (endIndex === -1) return undefined
  return content.slice(startIndex, endIndex + OPENSPEC_MARKERS.end.length)
}

/** The OpenSpec block of a root config file (markers included), or `undefined` when none. */
export function extractOpenSpecBlock(content: string): string | undefined {
  return findMarkerBlock(content.replaceAll('\r\n', '\n'))
}

/** Whether the file's OpenSpec block is exactly one a release wrote. */
export function hasReleasedOpenSpecBlock(content: string): boolean {
  const block = extractOpenSpecBlock(content)
  return block !== undefined && isReleasedContent(block)
}

/**
 * The rows that share `.agents/skills` (codex, agents, amp, antigravity, gsd, zed): the ids the
 * pinned binary writes into `.agents/skills/.openspec-target`.
 */
export const SHARED_ROOT_IDS: readonly string[] = (HARNESS_TABLE as readonly HarnessAdapter[])
  .filter((row) => row.skillsDir === '.agents')
  .map((row) => row.id)

/**
 * Whether `content` is the shared-root ownership marker as the binary writes it: one of
 * {@link SHARED_ROOT_IDS} and a newline, and nothing else (no trailing blank, no second line).
 */
export function isSharedRootMarker(content: string): boolean {
  const normalized = normalizeEquivalent(content)
  return SHARED_ROOT_IDS.some((id) => normalized === `${id}\n`)
}

const OPENSPEC_SKILL_NAME_SET = new Set<string>(OPENSPEC_SKILL_DIRS)

/** Upstream's `isLegacyCodexSkillEquivalentToCurrent`. */
export function legacySkillEquivalent(legacy: string, current: string): boolean {
  const l = normalizeGeneratedContent(legacy)
  const c = normalizeGeneratedContent(current)
  const asLegacyRefs = c.replace(
    /\$(openspec-[a-z0-9-]+) \(Codex\) or \/\1 \(other agents\)/g,
    (match, name: string) => (OPENSPEC_SKILL_NAME_SET.has(name) ? `$${name}` : match),
  )
  return l === c || l === asLegacyRefs
}

/**
 * Upstream's `classifyManagedFile` equality, over bytes: whether the copy at `from` is redundant
 * beside the one at `to`, being the same bytes or the same generated skill. The one rule a legacy
 * move's plan and its real run (the deleter) both go by, so a plan never says "removed" where the
 * run keeps both.
 */
export function isRedundantCopy(from: string, a: Uint8Array, to: string, b: Uint8Array): boolean {
  if (Buffer.from(a).equals(Buffer.from(b))) return true
  if (basename(from) !== SKILL_FILE || basename(to) !== SKILL_FILE) return false
  const legacy = decodeGenerated(a)
  const current = decodeGenerated(b)
  return legacy !== undefined && current !== undefined && legacySkillEquivalent(legacy, current)
}
