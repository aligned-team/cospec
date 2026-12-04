// Which installation `update` and `doctor` act on, and how they say so. `findInstallations`
// (root.ts) lists every qualifying root at or above the cwd, nearest first; this module chooses
// among them. It is separate from root.ts because root.ts must not import global-profile.ts,
// which imports root.ts.
//
// An explicit target (`update [path]`, `doctor --store`) never reaches the choice: the caller
// builds its `InstallationChoice` directly and no discovery runs. Otherwise one candidate is
// acted on; two or more get a numbered prompt where one may run (a terminal on both streams,
// neither `CI` nor `OPEN_SPEC_INTERACTIVE=0`, no `--json`, and for `update` neither `--check`
// nor `--dry-run`), else the nearest is acted on and the others are named on stderr — never
// silently. The machine-global config is a settings source, never a candidate.

import { existsSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { type GlobalProfile, settingsSource } from './global-profile.ts'
import { askLine, isInteractive } from './interactive.ts'
import type { Installation } from './root.ts'

export type ChosenBy = 'nearest' | 'prompt' | 'path' | 'store' | 'none'

export interface InstallationChoice {
  /** The installation acted on; `null` when there is none. */
  path: string | null
  chosenBy: ChosenBy
  /** Every candidate discovery listed, nearest first; empty when no discovery ran. */
  found: Installation[]
}

/** The settings the run reads, and the machine-global config file they come from. */
export interface InstallationSettings {
  global: GlobalProfile
  configPath: string
}

const OTHER_CHECKOUT = 'another git checkout'

/** Whether the numbered prompt may run (see the header). */
export function canPromptInstallation(
  opts: { json: boolean; check: boolean },
  env: Readonly<Record<string, string | undefined>> = process.env,
  tty: { stdin: boolean; stdout: boolean } = {
    stdin: process.stdin.isTTY === true,
    stdout: process.stdout.isTTY === true,
  },
): boolean {
  return !opts.json && !opts.check && tty.stdout && isInteractive(env, tty.stdin)
}

function canonical(path: string): string {
  try {
    return realpathSync.native(path)
  } catch (error) {
    // Only a path that is not there is expected; EACCES, ELOOP and the rest propagate.
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
    return resolve(path)
  }
}

function describe(candidate: Installation): string {
  return candidate.otherCheckout ? `${candidate.path}  (${OTHER_CHECKOUT})` : candidate.path
}

/** The global line under a prompt's candidates, or none when the global config sets nothing. */
function globalSettingsLine(settings: InstallationSettings): string | undefined {
  if (settingsSource(settings.global) !== 'global') return undefined
  return `Global settings: ${settings.configPath} (${settingParts(settings.global)}), not selectable`
}

function settingParts(global: GlobalProfile): string {
  const parts: string[] = []
  if (global.profile !== undefined) parts.push(`profile ${global.profile}`)
  if (global.delivery !== undefined) parts.push(`delivery ${global.delivery}`)
  return parts.join('; ')
}

/**
 * Choose among the discovered candidates. With none, the cwd is the installation when it holds
 * an `openspec/` directory of its own (a bare one root selection skips, which `update` and
 * `doctor` have always honoured), else there is none. `ask` and `write` are injectable for tests.
 */
export function chooseInstallation(opts: {
  cwd: string
  found: readonly Installation[]
  settings: InstallationSettings
  prompt: boolean
  ask?: (question: string) => string | undefined
  write?: (text: string) => void
}): InstallationChoice {
  const found = [...opts.found]
  const nearest = found[0]
  if (nearest === undefined) {
    const cwd = canonical(opts.cwd)
    return existsSync(join(cwd, 'openspec'))
      ? { path: cwd, chosenBy: 'nearest', found }
      : { path: null, chosenBy: 'none', found }
  }
  if (found.length === 1 || !opts.prompt) return { path: nearest.path, chosenBy: 'nearest', found }

  const ask = opts.ask ?? askLine
  const write = opts.write ?? ((text: string) => void process.stdout.write(text))
  write(`Found ${found.length} installations:\n`)
  found.forEach((candidate, i) => write(`  ${i + 1}) ${describe(candidate)}\n`))
  const globalLine = globalSettingsLine(opts.settings)
  if (globalLine !== undefined) write(`  ${globalLine}\n`)
  while (true) {
    const answer = ask('Which installation? [1]')
    if (answer === undefined) return { path: nearest.path, chosenBy: 'nearest', found }
    const text = answer.trim()
    if (text === '') return { path: nearest.path, chosenBy: 'prompt', found }
    const n = /^\d+$/u.test(text) ? Number(text) : 0
    const picked = found[n - 1]
    if (picked !== undefined) return { path: picked.path, chosenBy: 'prompt', found }
    write(`Enter a number from 1 to ${found.length}.\n`)
  }
}

/**
 * The stderr lines for a run that acted on the nearest of two or more candidates without being
 * asked; empty otherwise. `remedy` is the command that acts on another one.
 */
export function othersNotice(choice: InstallationChoice, remedy: string): string[] {
  if (choice.chosenBy !== 'nearest' || choice.found.length < 2) return []
  const others = choice.found.filter((candidate) => candidate.path !== choice.path)
  return [
    `cospec: ${choice.found.length} installations found; acting on the nearest, ${choice.path}. Also found:`,
    ...others.map((candidate) => `  ${describe(candidate)}`),
    `To act on another, run \`${remedy}\``,
  ]
}

/** The `Settings:` line's text. */
function settingsText(settings: InstallationSettings): string {
  return settingsSource(settings.global) === 'global'
    ? `machine-global config ${settings.configPath} (${settingParts(settings.global)})`
    : `project defaults (nothing set in ${settings.configPath})`
}

/** The two human-mode header lines, `Installation:` then `Settings:`. */
export function installationLines(
  choice: InstallationChoice,
  settings: InstallationSettings,
): string[] {
  const chosen = choice.found.find((candidate) => candidate.path === choice.path)
  const where =
    choice.path === null
      ? 'none (no openspec/ directory found)'
      : chosen?.otherCheckout === true
        ? `${choice.path} (${OTHER_CHECKOUT})`
        : choice.path
  return [`Installation: ${where}`, `Settings: ${settingsText(settings)}`]
}

/** The `installation` value appended to `update` and `doctor`'s `--json` documents. */
export function installationDocument(
  choice: InstallationChoice,
  settings: InstallationSettings,
): {
  path: string | null
  chosenBy: ChosenBy
  found: Installation[]
  settings: { source: 'project' | 'global'; config: string }
} {
  return {
    path: choice.path,
    chosenBy: choice.chosenBy,
    found: choice.found,
    settings: { source: settingsSource(settings.global), config: settings.configPath },
  }
}
