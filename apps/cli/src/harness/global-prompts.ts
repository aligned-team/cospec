// Global prompts: the `opsx-<workflow>.md` files an older OpenSpec release wrote outside the
// project, under a row's prompts directory (upstream `LEGACY_GLOBAL_SLASH_COMMAND_PATHS`, design
// decision 13). Kept apart from the legacy-root moves so the deleter (`leftover-remove.ts`), which
// the moves call, and the classification, which the deleter calls, share one module that imports
// neither.

import { lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { HARNESS_TABLE, type HarnessAdapter, SKILL_FILE } from './adapters.ts'
import { OPENSPEC_SKILL_DIRS } from './released-output.ts'

/** Upstream's `COMMAND_IDS`, index for index the workflow of `OPENSPEC_SKILL_DIRS`. */
export const OPENSPEC_COMMAND_IDS = [
  'explore',
  'new',
  'continue',
  'apply',
  'update',
  'ff',
  'sync',
  'archive',
  'bulk-archive',
  'verify',
  'onboard',
  'propose',
] as const

/** An OpenSpec prompt outside the project, and the cospec skill that replaces it. */
export interface GlobalPromptLeftover {
  /** Absolute. */
  path: string
  /** Repo-relative path of the replacement skill; the prompt goes only once it was emitted. */
  replacement: string
}

/** A global prompt candidate, with the id of the row whose prompts dir holds it. */
export interface GlobalPromptFile extends GlobalPromptLeftover {
  row: string
}

/**
 * Upstream's allowlisted global prompts for each selected row that has them: the twelve
 * `opsx-<workflow>.md` regular files in the resolved prompts dir, nothing else there. The names and
 * the directory are upstream's rule; content is not read here (the classification reads it). A
 * prompts dir that cannot be searched, or is a link loop, hides nothing that was ever listed (the
 * scan before edit-aware cleanup took every name there for absent) and is passed over the same way.
 */
export function findGlobalPromptLeftovers(
  harnesses: readonly string[],
  opts: { env?: NodeJS.ProcessEnv; table?: readonly HarnessAdapter[] } = {},
): GlobalPromptFile[] {
  const table: readonly HarnessAdapter[] = opts.table ?? HARNESS_TABLE
  const out: GlobalPromptFile[] = []
  for (const row of table) {
    const dir = rowGlobalPromptDir(row, opts.env ?? process.env)
    if (dir === undefined || !harnesses.includes(row.id)) continue
    for (const id of OPENSPEC_COMMAND_IDS) {
      const name = `opsx-${id}.md`
      const path = join(dir, name)
      const replacement = globalPromptReplacement(row, name)
      if (replacement === undefined) continue
      let isFile: boolean
      try {
        isFile = lstatSync(path).isFile()
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT' || code === 'ENOTDIR') continue
        if (code === 'EACCES' || code === 'EPERM' || code === 'ELOOP') break
        throw error
      }
      if (isFile) out.push({ path, replacement, row: row.id })
    }
  }
  return out
}

/**
 * The resolved directory a row's global prompts sit in (`$CODEX_HOME/prompts`), or undefined for
 * a row that has none or writes no skills to replace them.
 */
export function rowGlobalPromptDir(
  row: HarnessAdapter,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const prompts = row.legacyGlobalPrompts
  if (prompts === undefined || row.skillsDir === undefined) return undefined
  return globalPromptDir(prompts, env)
}

/**
 * The repo-relative cospec skill that replaces the global prompt `fileName` of `row`, or
 * undefined unless `fileName` is one of upstream's twelve `opsx-<workflow>.md` names and the row
 * has global prompts and writes skills.
 */
export function globalPromptReplacement(row: HarnessAdapter, fileName: string): string | undefined {
  if (row.legacyGlobalPrompts === undefined || row.skillsDir === undefined) return undefined
  const i = OPENSPEC_COMMAND_IDS.findIndex((id) => fileName === `opsx-${id}.md`)
  if (i === -1) return undefined
  const skillDir = OPENSPEC_SKILL_DIRS[i]!.replace(/^openspec-/, 'cospec-')
  return `${row.skillsDir}/skills/${skillDir}/${SKILL_FILE}`
}

/** Upstream's `getCodexPromptDir`, generalised over the row's variable and fallback. */
function globalPromptDir(
  prompts: { readonly env: string; readonly fallback: string },
  env: NodeJS.ProcessEnv,
): string {
  const fromEnv = env[prompts.env]?.trim()
  const home = fromEnv === undefined || fromEnv === '' ? join(homedir(), prompts.fallback) : fromEnv
  return join(resolve(home), 'prompts')
}
