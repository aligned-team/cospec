// Each opt-out switch is documented once, on the page that owns it, under both prefixes, with the
// two rules stated once (core/opt-out.ts): `OPENSPEC_<NAME>` behaves as OpenSpec 1.17.0 does
// (`NO_UPDATE_CHECK` on for any set value; `NO_AUTO_CONFIG` and `NO_COMPLETIONS` on for exactly
// `1`, `NO_AUTO_CONFIG` on bash and zsh only) and `COSPEC_<NAME>` is on when set, non-empty and not
// `0`. `NO_AUTO_CONFIG` and `NO_COMPLETIONS` live on the installation guide's completion section,
// which owns the rules, and `NO_UPDATE_CHECK` in the `version` row of the commands reference,
// which links to it.

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../../../../..')
const DOCS = join(ROOT, 'apps/docs')
const INSTALLATION = join(DOCS, 'guide/installation.md')
const COMMANDS = join(DOCS, 'reference/commands.md')

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (['node_modules', 'dist', 'cache', '.vitepress'].includes(name)) return []
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return pages(path)
    return name.endsWith('.md') ? [path] : []
  })
}

const text = (path: string): string => readFileSync(path, 'utf8')
/** The installation guide's "Opt-out switches" section, up to the next heading. */
function optOutSection(): string {
  const page = text(INSTALLATION)
  const start = page.indexOf('### Opt-out switches')
  const end = page.indexOf('\n### ', start + 1)
  return page.slice(start, end === -1 ? undefined : end)
}
const naming = (needle: RegExp): string[] =>
  pages(DOCS)
    .filter((page) => needle.test(text(page)))
    .map((page) => relative(DOCS, page))
    .toSorted()

describe('the switches are documented on their owning page, under both prefixes', () => {
  test.each(['NO_AUTO_CONFIG', 'NO_COMPLETIONS'])('%s on the installation guide', (name) => {
    const page = text(INSTALLATION)
    expect(page).toContain(`COSPEC_${name}`)
    expect(page).toContain(`OPENSPEC_${name}`)
  })

  test('NO_UPDATE_CHECK in the commands reference', () => {
    const page = text(COMMANDS)
    expect(page).toContain('COSPEC_NO_UPDATE_CHECK')
    expect(page).toContain('OPENSPEC_NO_UPDATE_CHECK')
  })

  test('the installation guide states the OPENSPEC_ rule per switch, as OpenSpec 1.17.0 reads them', () => {
    const section = optOutSection()
    expect(section).toMatch(/OPENSPEC_<NAME>[^]*behaves as it does in OpenSpec 1\.17\.0/)
    expect(section).toMatch(/`OPENSPEC_NO_UPDATE_CHECK` is on\s+for any value that is set/)
    expect(section).toMatch(/`0` and the empty string included/)
    expect(section).toMatch(
      /`OPENSPEC_NO_AUTO_CONFIG` and `OPENSPEC_NO_COMPLETIONS` are on only for\s+exactly `1`/,
    )
  })

  test('the installation guide states the COSPEC_ rule: set, non-empty and not 0', () => {
    const section = optOutSection()
    expect(section).toMatch(/`COSPEC_<NAME>` is on when its value is set, non-empty and not `0`/)
    expect(section).toMatch(/`false` and `no` included/)
  })

  test('the installation guide says OPENSPEC_NO_AUTO_CONFIG also covers PowerShell, which OpenSpec does not', () => {
    const page = text(INSTALLATION)
    expect(page).toMatch(
      /`OPENSPEC_NO_AUTO_CONFIG` spelling is accepted too and stops the edit on the\s+same three shells/,
    )
    expect(page).toMatch(/OpenSpec's own PowerShell installer does not read it/)
    expect(page).toMatch(/cospec\s+applies it to the PowerShell profile as well/)
  })

  test('the guide has one opt-out section', () => {
    expect(text(INSTALLATION).match(/^### Opt-out switches$/gm)).toHaveLength(1)
  })

  test('the commands reference links to the rule instead of restating it', () => {
    const row = text(COMMANDS)
      .split('\n')
      .find((line) => line.includes('OPENSPEC_NO_UPDATE_CHECK'))
    expect(row).toBeDefined()
    expect(row).toMatch(/\]\([^)]*installation[^)]*\)/)
  })
})

describe('no other page documents them, and none keeps the old wording', () => {
  test('NO_AUTO_CONFIG and NO_COMPLETIONS appear on the installation guide only', () => {
    expect(naming(/(?:COSPEC|OPENSPEC)_NO_(?:AUTO_CONFIG|COMPLETIONS)/)).toEqual([
      'guide/installation.md',
    ])
  })

  test('NO_UPDATE_CHECK appears in the commands reference, and elsewhere only on the page that owns the rule', () => {
    const named = naming(/(?:COSPEC|OPENSPEC)_NO_UPDATE_CHECK/)
    expect(named).toContain('reference/commands.md')
    expect(named.filter((page) => page !== 'reference/commands.md')).toEqual(
      named.filter((page) => page === 'guide/installation.md'),
    )
  })

  test('only the installation guide states a rule: no other page says "exactly `1`" or "non-empty and not `0`"', () => {
    expect(naming(/exactly\s+`1`|non-empty and not\s+`0`/)).toEqual(['guide/installation.md'])
  })

  test('no page claims one rule reads every switch', () => {
    expect(naming(/one rule (?:reads|for) (?:all|every)/i)).toEqual([])
    expect(naming(/export you already have for\s+OpenSpec keeps working/)).toEqual([])
  })
})
