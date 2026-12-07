// Which files a legacy-root move looks at (upstream's `migrateSkillDirs` and
// `migrateCommandFiles` file names), where each one goes, and the cospec file that replaces it.
// Pure path arithmetic over the table: `legacy-skills.ts` moves the files, and the leftover
// classifier asks it which file a legacy copy would move to, and which copy would move to a file.

import { type HarnessAdapter, SKILL_FILE } from './adapters.ts'
import { OPENSPEC_COMMAND_IDS } from './global-prompts.ts'
import { OPENSPEC_SKILL_DIRS } from './released-output.ts'

/** cospec's command id for an upstream one (cospec spells `sync` as `sync-specs`). */
const cospecCommandId = (id: string): string => (id === 'sync' ? 'sync-specs' : id)

/** One file a legacy-root move looks at: where it was, where it goes, and its cospec replacement. */
export interface LegacyMoveFile {
  kind: 'skill' | 'command'
  from: string
  to: string
  /** After generation, the file moves only once this repo-relative path was emitted. */
  replacement: string
}

/**
 * Every file the move of `row`'s legacy root `legacyRoot` looks at, in the order it looks: each of
 * upstream's skills, then each of upstream's commands that sits under the row's skills dir.
 */
export function legacyMoveFiles(row: HarnessAdapter, legacyRoot: string): LegacyMoveFile[] {
  const skillsDir = row.skillsDir
  if (skillsDir === undefined) return []
  const skills = OPENSPEC_SKILL_DIRS.map((dirName): LegacyMoveFile => ({
    kind: 'skill',
    from: `${legacyRoot}/skills/${dirName}/${SKILL_FILE}`,
    to: `${skillsDir}/skills/${dirName}/${SKILL_FILE}`,
    replacement: `${skillsDir}/skills/${dirName.replace(/^openspec-/, 'cospec-')}/${SKILL_FILE}`,
  }))
  const commands = commandPaths(row).flatMap(([upstreamPath, cospecPath]): LegacyMoveFile[] => {
    const legacyPath = swapRoot(upstreamPath, skillsDir, legacyRoot)
    return legacyPath === undefined
      ? []
      : [{ kind: 'command', from: legacyPath, to: upstreamPath, replacement: cospecPath }]
  })
  return [...skills, ...commands]
}

/**
 * Where a legacy-root move of any row in `table` would move the project file `relpath`: the
 * repo-relative destinations of every move that looks at it (none for a file no move looks at).
 */
export function legacyMoveDestinations(
  relpath: string,
  table: readonly HarnessAdapter[],
): string[] {
  const out: string[] = []
  for (const row of table) {
    for (const legacy of row.legacyToolRoots ?? []) {
      if (legacy.root === row.skillsDir || !relpath.startsWith(`${legacy.root}/`)) continue
      for (const file of legacyMoveFiles(row, legacy.root)) {
        if (file.from === relpath) out.push(file.to)
      }
    }
  }
  return out
}

/**
 * The legacy copies a legacy-root move of any row in `table` would move to the project file
 * `relpath`: the inverse of {@link legacyMoveDestinations} (none for a path no move writes).
 */
export function legacyMoveSources(relpath: string, table: readonly HarnessAdapter[]): string[] {
  const out: string[] = []
  for (const row of table) {
    if (row.skillsDir === undefined || !relpath.startsWith(`${row.skillsDir}/`)) continue
    for (const legacy of row.legacyToolRoots ?? []) {
      if (legacy.root === row.skillsDir) continue
      for (const file of legacyMoveFiles(row, legacy.root)) {
        if (file.to === relpath) out.push(file.from)
      }
    }
  }
  return out
}

/**
 * Each upstream command path for a row (`opsx` for `cospec` in its file template, upstream's
 * command ids) beside the cospec path that replaces it.
 */
function commandPaths(row: HarnessAdapter): [string, string][] {
  const c = row.commands
  if (c === undefined) return []
  const upstreamFile = c.file.replace(/^cospec/, 'opsx')
  return OPENSPEC_COMMAND_IDS.map((id) => [
    `${c.dir}/${upstreamFile.replace('{command}', id)}${c.extension}`,
    `${c.dir}/${c.file.replace('{command}', cospecCommandId(id))}${c.extension}`,
  ])
}

/** Upstream's `legacyCommandPath`: undefined when the path does not start at the tool root. */
function swapRoot(path: string, currentRoot: string, legacyRoot: string): string | undefined {
  const segments = path.split('/')
  if (segments[0] !== currentRoot) return undefined
  segments[0] = legacyRoot
  return segments.join('/')
}
