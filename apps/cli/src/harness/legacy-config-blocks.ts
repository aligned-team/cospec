// The pre-opsx OpenSpec block in a project-root config file (workflow-profiles design D9),
// ported from the pinned binary's `core/legacy-cleanup.js` and `utils/file-system.js`. The
// binary never deletes such a file: it strips the block and writes the rest back, empty when
// nothing else was there. `init --remove-opsx` (or `--yes`) does the same, through the one
// deleter (`leftover-remove.ts`, `stripReleasedBlock`); without consent the files are only
// listed. This module finds and parses blocks and writes nothing.

import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { detectLineEnding } from '../core/lines.ts'
import {
  containmentOf,
  isInsideNestedCheckout,
  keepIfUnreadable,
  recordRead,
  resolvesInsideProject,
  type ScanReads,
  scanReads,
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

/** The two markers that bound the block older releases wrote into a root config file. */
export const OPENSPEC_MARKERS = {
  start: '<!-- OPENSPEC:START -->',
  end: '<!-- OPENSPEC:END -->',
}

/** `hasOpenSpecMarkers`: both markers present anywhere, inline mentions included. */
export function hasOpenSpecMarkers(content: string): boolean {
  return content.includes(OPENSPEC_MARKERS.start) && content.includes(OPENSPEC_MARKERS.end)
}

/** Whether only blanks (and a stray CR) share the marker's line. */
export function isMarkerOnOwnLine(
  content: string,
  markerIndex: number,
  markerLength: number,
): boolean {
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

/** The first own-line occurrence of `marker` at or after `fromIndex`, or -1. */
export function findMarkerIndex(content: string, marker: string, fromIndex = 0): number {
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
  const startIndex = findMarkerIndex(content, OPENSPEC_MARKERS.start)
  const endIndex =
    startIndex !== -1
      ? findMarkerIndex(content, OPENSPEC_MARKERS.end, startIndex + OPENSPEC_MARKERS.start.length)
      : findMarkerIndex(content, OPENSPEC_MARKERS.end)
  if (startIndex === -1 || endIndex === -1 || endIndex <= startIndex) return content
  let lineStart = startIndex
  while (lineStart > 0 && content[lineStart - 1] !== '\n') lineStart--
  let lineEnd = endIndex + OPENSPEC_MARKERS.end.length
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
  /** The file's bytes, `text` being their lenient UTF-8 reading: what decides a released block. */
  bytes: Uint8Array
}

/**
 * The root config files holding a legacy block, in the binary's order. A file that is a link
 * leaving the project, or inside a nested checkout, is not this project's to edit and is
 * skipped, as the opsx scan skips it; one that is not a regular file is not read.
 *
 * What cannot be read goes to `reads` (design U), by what the scan before edit-aware cleanup did:
 * a link loop, or a file it could not read, is a listed failure; a file it could not even look at
 * (another errno from `stat`) is one it ended the run on, so it stops the removals too. A file
 * that is no link but whose real path cannot be taken (Bun answers `EACCES` for a mode 000 file
 * on macOS) was skipped as if it were outside: it is the project's, so it is kept as unread.
 * Without `reads`, a listed failure propagates.
 */
export function findLegacyConfigBlocks(
  cwd: string,
  reads: ScanReads = scanReads(true),
): LegacyConfigBlock[] {
  const cwdReal = realpathSync(cwd)
  const out: LegacyConfigBlock[] = []
  for (const relpath of LEGACY_CONFIG_FILES) {
    const abs = join(cwd, relpath)
    let isFile: boolean
    try {
      isFile = statSync(abs).isFile()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      recordRead(
        reads,
        (error as NodeJS.ErrnoException).code === 'ELOOP' ? 'fails' : 'stops',
        relpath,
        error,
      )
      continue
    }
    if (!isFile) continue
    // A file whose real path cannot be taken for a permission (`containmentOf`'s `unreadable`) was
    // skipped as outside by the scan before edit-aware cleanup: it is kept as unread (design U).
    if (containmentOf(cwdReal, abs) !== 'inside') {
      if (resolvesInsideProject(cwd, abs) && !isInsideNestedCheckout(cwd, cwdReal, abs)) {
        keepIfUnreadable(reads, relpath, abs)
      }
      continue
    }
    if (isInsideNestedCheckout(cwd, cwdReal, abs)) continue
    let bytes: Buffer
    try {
      bytes = readFileSync(abs)
    } catch (error) {
      recordRead(reads, 'fails', relpath, error)
      continue
    }
    const text = bytes.toString('utf8')
    if (hasOpenSpecMarkers(text)) {
      out.push({ relpath, text, bytes, stripped: removeMarkerBlock(text) })
    }
  }
  return out
}

/** `op`'s answer, or undefined when an errno keeps it from looking; any other error propagates. */
function probe<T>(op: () => T): T | undefined {
  try {
    return op()
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === undefined) throw error
    return undefined
  }
}

/** One file's names among some root config files, and the hard links it has. */
export interface ConfigFileNames {
  names: string[]
  /** How many of the names are hard links of the file, not symbolic links to it (at least 1). */
  links: number
  /** How many hard links the file has; undefined when it cannot be looked at. */
  nlink: bigint | undefined
}

/**
 * `relpaths` (root config files) grouped by the file they name (`CLAUDE.md -> AGENTS.md`, or two
 * hard links of one file), in first-seen order. A name an errno keeps from being looked at stands
 * alone; any other error propagates. A file with more hard links than `links` has a name
 * elsewhere, possibly outside the project, that the real path of these names cannot show.
 */
export function configFileNames(cwd: string, relpaths: readonly string[]): ConfigFileNames[] {
  const groups = new Map<string, { names: string[]; nlink: bigint | undefined }>()
  for (const relpath of relpaths) {
    const stat = probe(() => statSync(join(cwd, relpath), { bigint: true }))
    const key = stat === undefined ? `name:${relpath}` : `file:${stat.dev}:${stat.ino}`
    const group = groups.get(key) ?? { names: [], nlink: stat?.nlink }
    group.names.push(relpath)
    groups.set(key, group)
  }
  return [...groups.values()].map(({ names, nlink }) => ({
    names,
    nlink,
    links: Math.max(
      1,
      names.filter((name) => probe(() => lstatSync(join(cwd, name)).isSymbolicLink()) === false)
        .length,
    ),
  }))
}
