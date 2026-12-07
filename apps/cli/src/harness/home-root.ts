import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { splitFrontmatter } from '../core/managed-files.ts'
import { readEvidence, type ReadFailures } from '../core/managed-read.ts'
import { type HarnessAdapter, SKILL_FILE, skillsRoot } from './adapters.ts'
import { OPENSPEC_SKILL_DIRS } from './released-output.ts'
import { readWorkflowManifest } from './render.ts'

/**
 * The home directory a home-relative skills root resolves against, by the pinned binary's
 * `resolveToolSkillsDir` rule: `USERPROFILE`, else `HOME`, else the OS home directory. An empty
 * value counts as unset, since `join('', '.x')` would land the files in the project; the result
 * is absolute. `env` is a test seam.
 */
export function resolveHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  const candidate = [env.USERPROFILE, env.HOME].find((v) => v !== undefined && v !== '')
  return resolve(candidate ?? homedir())
}

/** The absolute skills directory of a home-scoped row (`<home>/.minimax/skills`), else undefined. */
export function homeSkillsDir(row: HarnessAdapter): string | undefined {
  const { root, scope } = skillsRoot(row)
  return scope === 'home' ? join(resolveHomeDir(), root) : undefined
}

/**
 * Whether a home-scoped row's skills directory holds a skill one of `authors` wrote: one of
 * cospec's own skills or one of OpenSpec's, by its frontmatter `metadata.author`, never by name
 * alone. The pinned binary's `getAvailableTools` tests only that the skill file exists; a user's
 * skill that happens to share the name is not evidence here. A skill this process cannot read is
 * evidence the row is installed when its name is one of an author in `authors`, as the binary's
 * existence test would find it, and is recorded in `reads` (listed by its absolute path); an
 * unreadable skill of an author not asked about is no evidence and no failure of this read. A
 * skill behind a directory nothing may search is no evidence either: it cannot be measured.
 *
 * An unreadable cospec skill blocks cleanup, as every detection read does (design D4 of
 * unreadable-managed-files): it is a file the run measures and may rewrite. An unreadable OpenSpec
 * skill is recorded as blocking nothing: its name alone makes it evidence, so what it says decides
 * nothing the run writes, and it is a leftover candidate, which the home leftover scan decides
 * (edit-aware-leftover-cleanup design U). Which skill the search meets first therefore changes no
 * outcome.
 */
export function hasHomeSkillEvidence(
  row: HarnessAdapter,
  authors: readonly ('cospec' | 'openspec')[],
  reads?: ReadFailures,
): boolean {
  const dir = homeSkillsDir(row)
  if (dir === undefined) return false
  const names = [...readWorkflowManifest().workflows.map((w) => w.skill), ...OPENSPEC_SKILL_DIRS]
  return names.some((name) => {
    const file = join(dir, name, SKILL_FILE)
    // A skill a home directory nothing may search hides is no evidence, as `existsSync` answered
    // it: nothing written from that guess could be checked (design D13 of unreadable-managed-files).
    const read = readEvidence(resolveHomeDir(), file, file, undefined, { show: (abs) => abs })
    if (read.state === 'absent' || read.state === 'unmeasured') return false
    if (read.state === 'unreadable') {
      const author = (OPENSPEC_SKILL_DIRS as readonly string[]).includes(name)
        ? 'openspec'
        : 'cospec'
      if (!authors.includes(author)) return false
      reads?.add(file, read.error, author === 'cospec')
      return true
    }
    const author = (
      splitFrontmatter(read.text).frontmatter?.metadata as { author?: unknown } | null | undefined
    )?.author
    return typeof author === 'string' && (authors as readonly string[]).includes(author)
  })
}
