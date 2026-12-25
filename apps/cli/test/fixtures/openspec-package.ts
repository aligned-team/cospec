// The installed `@fission-ai/openspec`, resolved for the tests themselves: the oracle they compare
// cospec with. No test asks `src` where it is. The preload's spawn guard imports this module, so it
// imports nothing from `src`.

import { dirname } from 'node:path'

/** The installed package's folder, by path. */
export function openspecPackageDir(): string {
  return dirname(Bun.resolveSync('@fission-ai/openspec/package.json', import.meta.dir))
}

/** An extracted copy's folder, in any cache: an absolute path ending `openspec-<version>-<hash>`. */
const EXTRACTED = /(?:[A-Za-z]:)?[\\/][^\s"'`]*?[\\/]openspec-\d+\.\d+\.\d+-[0-9a-f]{16}/g

/**
 * `text` with the installed package's folder and an extracted copy's folder both named
 * `<openspec>`, so a path cospec prints compares with the one the oracle prints.
 */
export function samePackage(text: string): string {
  return text.replaceAll(openspecPackageDir(), '<openspec>').replace(EXTRACTED, '<openspec>')
}
