// The pre-opsx OpenSpec block in a project-root config file (workflow-profiles design D9),
// ported from the pinned binary's `core/legacy-cleanup.js` and `utils/file-system.js`. The
// binary never deletes such a file: it strips the block and writes the rest back, empty when
// nothing else was there. `init --remove-opsx` (or `--yes`) does the same; without consent the
// files are only listed.

import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { isolatedWriteFailure } from '../core/errno.ts'
import { detectLineEnding } from '../core/lines.ts'
import {
  assertInsideProject,
  isInsideNestedCheckout,
  isOutsideProject,
  LinkLoopError,
} from './scan-walk.ts'

/** `LEGACY_CONFIG_FILES`, in the binary's order. */
export const LEGACY_CONFIG_FILES: readonly string[] = [
  'CLAUDE.md',
  'CLINE.md',
  'CODEBUDDY.md',
  'COSTRICT.md',
  'QODER.md',
  'IFLOW.md',
  'AGENTS.md',
  'QWEN.md',
]

const MARKERS = { start: '<!-- OPENSPEC:START -->', end: '<!-- OPENSPEC:END -->' }

/** `hasOpenSpecMarkers`: both markers present anywhere, inline mentions included. */
export function hasOpenSpecMarkers(content: string): boolean {
  return content.includes(MARKERS.start) && content.includes(MARKERS.end)
}

function isMarkerOnOwnLine(content: string, markerIndex: number, markerLength: number): boolean {
  let left = markerIndex - 1
  while (left >= 0 && content[left] !== '\n') {
    const char = content[left]
    if (char !== ' ' && char !== '\t' && char !== '\r') return false
    left--
  }
  let right = markerIndex + markerLength
  while (right < content.length && content[right] !== '\n') {
    const char = content[right]
    if (char !== ' ' && char !== '\t' && char !== '\r') return false
    right++
  }
  return true
}

function findMarkerIndex(content: string, marker: string, fromIndex = 0): number {
  let current = content.indexOf(marker, fromIndex)
  while (current !== -1) {
    if (isMarkerOnOwnLine(content, current, marker.length)) return current
    current = content.indexOf(marker, current + marker.length)
  }
  return -1
}

/**
 * `removeMarkerBlock` (1.13.2+): the whole start-to-end line range goes when both markers stand
 * alone on their lines, runs of three or more newlines collapse to two, and the rest is trimmed
 * at the end. Every ending it writes — the collapse separator and the final newline — is the
 * file's dominant one, so a CRLF file stays CRLF. A file that is only the block becomes empty.
 */
export function removeMarkerBlock(content: string): string {
  const startIndex = findMarkerIndex(content, MARKERS.start)
  const endIndex =
    startIndex !== -1
      ? findMarkerIndex(content, MARKERS.end, startIndex + MARKERS.start.length)
      : findMarkerIndex(content, MARKERS.end)
  if (startIndex === -1 || endIndex === -1 || endIndex <= startIndex) return content
  let lineStart = startIndex
  while (lineStart > 0 && content[lineStart - 1] !== '\n') lineStart--
  let lineEnd = endIndex + MARKERS.end.length
  while (lineEnd < content.length && content[lineEnd] !== '\n') lineEnd++
  if (lineEnd < content.length && content[lineEnd] === '\n') lineEnd++
  // Dominant, not "any CRLF": one stray CRLF in an LF file must not pull it to CRLF.
  const newline = detectLineEnding(content) ?? '\n'
  const result = (content.substring(0, lineStart) + content.substring(lineEnd)).replace(
    /(\r?\n){3,}/g,
    newline + newline,
  )
  if (result.trimEnd() === '') return ''
  return result.trimEnd() + newline
}

export interface LegacyConfigBlock {
  relpath: string
  /** What stripping the block leaves; equal to the file's text when no marker stands alone. */
  stripped: string
  text: string
}

/**
 * The root config files holding a legacy block, in the binary's order. A file that is a link
 * leaving the project, or inside a nested checkout, is not this project's to edit and is
 * skipped, as the opsx scan skips it; one that is not a regular file is not read. One that
 * cannot be read for a permission, or is a link loop, is recorded in `unreadable` when the caller
 * passes it, so it is reported rather than hidden; without it, the error propagates.
 */
export function findLegacyConfigBlocks(
  cwd: string,
  unreadable?: { path: string; error: string }[],
): LegacyConfigBlock[] {
  const cwdReal = realpathSync(cwd)
  const out: LegacyConfigBlock[] = []
  for (const relpath of LEGACY_CONFIG_FILES) {
    const abs = join(cwd, relpath)
    let isFile: boolean
    try {
      isFile = statSync(abs).isFile()
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') continue
      // A link loop cannot be read either: recorded as the refusal every other loop is, where a
      // file that cannot be read is recorded; without the list, it propagates as that one does.
      if (code === 'ELOOP' && unreadable !== undefined) {
        unreadable.push({ path: relpath, error: new LinkLoopError(relpath).message })
        continue
      }
      throw error
    }
    if (!isFile || isOutsideProject(cwdReal, abs) || isInsideNestedCheckout(cwd, cwdReal, abs)) {
      continue
    }
    let text: string
    try {
      text = readFileSync(abs, 'utf8')
    } catch (error) {
      const message = unreadable === undefined ? undefined : isolatedWriteFailure(error)
      if (message === undefined) throw error
      unreadable?.push({ path: relpath, error: message })
      continue
    }
    if (hasOpenSpecMarkers(text)) out.push({ relpath, text, stripped: removeMarkerBlock(text) })
  }
  return out
}

/**
 * Writes each file back without its block, never deleting one (an empty result is written
 * empty). A file whose markers are only inline mentions comes back byte-identical and is left
 * unwritten; the returned list names the files whose content changed. The path is checked
 * again right before its write: one that now resolves outside the project, or whose write
 * fails, is left as it is and handed to `onFailure`, which records a refusal or a permission or
 * path-type failure and rethrows anything else, as the binary collects each cleanup error and
 * carries on. Without a callback the error propagates.
 */
export function stripLegacyConfigBlocks(
  cwd: string,
  blocks: readonly LegacyConfigBlock[],
  onFailure?: (relpath: string, error: unknown) => void,
): string[] {
  const changed: string[] = []
  for (const block of blocks) {
    if (block.stripped === block.text) continue
    const abs = join(cwd, block.relpath)
    try {
      assertInsideProject(cwd, abs)
      writeFileSync(abs, block.stripped)
    } catch (error) {
      if (onFailure === undefined) throw error
      onFailure(block.relpath, error)
      continue
    }
    changed.push(block.relpath)
  }
  return changed
}
