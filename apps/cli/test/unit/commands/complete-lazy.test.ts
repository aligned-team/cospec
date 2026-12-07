// `cospec __complete` runs on every Tab press (change complete-startup-budget,
// task 2.1, the lazy startup guard): it must load only the modules completion
// needs and record no telemetry. The functional guarantee is checked here over
// the static import graph — what Bun loads before `run` is called. Main's
// support-test-scope tests already guard that the boot path reaches no command
// module but `completion` and that no command module reaches `cli.ts`, and that
// every command is registered by a literal lazy import; this file covers what
// those leave open: no renderer, rule or telemetry module on the boot path or in
// `complete.ts`'s closure, no other command imported by `complete.ts`, and only
// parser packages (no network or telemetry client). The startup budget itself is
// advisory and measured by the bench harness, never here.

import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative, resolve } from 'node:path'

const APP = resolve(import.meta.dir, '../../..')

/** A module's static value imports (`import type` is erased, dynamic `import()` is lazy). */
function staticImports(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const out: string[] = []
  for (const match of text.matchAll(/^import\s+(type\s+)?([\s\S]*?)\s+from\s+'([^']+)'/gm))
    if (match[1] === undefined) out.push(match[3]!)
  for (const match of text.matchAll(/^import\s+'([^']+)'/gm)) out.push(match[1]!)
  return out
}

/** Every app module and package the static graph from `entry` loads. */
function closure(entry: string): { modules: string[]; packages: string[] } {
  const seen = new Set<string>()
  const packages = new Set<string>()
  const stack = [join(APP, entry)]
  while (stack.length > 0) {
    const file = stack.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    if (!file.endsWith('.ts')) continue
    for (const spec of staticImports(file)) {
      if (!spec.startsWith('.')) {
        packages.add(spec)
        continue
      }
      const target = normalize(join(dirname(file), spec))
      if (!existsSync(target)) throw new Error(`${relative(APP, file)}: unresolved import ${spec}`)
      stack.push(target)
    }
  }
  return {
    modules: [...seen].map((file) => relative(APP, file).split('\\').join('/')).toSorted(),
    packages: [...packages].toSorted(),
  }
}

const ALLOWED_PACKAGES = new Set(['yaml', 'tinyglobby', 'picomatch', 'brace-expansion'])
const isAllowed = (p: string) => ALLOWED_PACKAGES.has(p.split('/')[0]!)

function heavy(modules: readonly string[], ownCommand: string): string[] {
  return modules.filter(
    (m) =>
      (m.startsWith('src/commands/') && m !== ownCommand) ||
      (m.startsWith('src/harness/') && m !== 'src/harness/adapters.ts') ||
      (m.startsWith('src/core/rules/') && m !== 'src/core/rules/type-facts.ts') ||
      /telemetry/i.test(m),
  )
}

// The released-output table (about 114 KB of source, change edit-aware-leftover-cleanup T2) is
// loaded only when a leftover is classified. `heavy` already rejects any `src/harness/` module but
// `adapters.ts`; these name the table's modules explicitly so moving them out of `src/harness/`
// cannot slip past that rule.
const RELEASED_TABLE_MODULES = [
  'src/harness/released-fingerprints.ts',
  'src/harness/released-fingerprints-pinned.ts',
  'src/harness/released-output.ts',
]

describe('__complete loads only what completion needs', () => {
  test('the entry point loads no renderer, rule or telemetry module before dispatch', () => {
    const { modules } = closure('src/index.ts')
    expect(heavy(modules, '')).toEqual([])
  })

  test('complete.ts loads no other command, no renderer, no rule but type facts', () => {
    const { modules } = closure('src/commands/complete.ts')
    expect(modules).toContain('src/commands/complete.ts')
    expect(heavy(modules, 'src/commands/complete.ts')).toEqual([])
  })

  // The origin probe only names a store in a no-root failure, which completion never prints:
  // `root.ts` loads it lazily, at the one place it probes, so a Tab press neither loads it nor
  // can reach a `git` through it (design D12; the contract test counts the calls).
  test('neither the entry point nor complete.ts loads the git probe module', () => {
    for (const entry of ['src/index.ts', 'src/commands/complete.ts'])
      expect(closure(entry).modules).not.toContain('src/core/git-origin.ts')
    expect(closure('src/commands/complete.ts').modules).toContain('src/core/root.ts')
  })

  test('the entry point does not load the released-output table', () => {
    const { modules } = closure('src/index.ts')
    for (const table of RELEASED_TABLE_MODULES) expect(modules).not.toContain(table)
  })

  test('complete.ts does not load the released-output table', () => {
    const { modules } = closure('src/commands/complete.ts')
    for (const table of RELEASED_TABLE_MODULES) expect(modules).not.toContain(table)
  })

  test('the generated table modules exist where the assertions above look for them', () => {
    // Guards those assertions against passing vacuously: were a generated module renamed or
    // moved, it would be absent from every closure and they would hold for the wrong reason.
    for (const module of RELEASED_TABLE_MODULES.slice(0, 2)) {
      expect(existsSync(join(APP, module))).toBe(true)
    }
  })

  test('the packages it loads are the parsers it reads with, never a network or telemetry client', () => {
    const { packages } = closure('src/commands/complete.ts')
    const foreign = packages.filter((p) => !p.startsWith('node:') && !isAllowed(p))
    expect(foreign).toEqual([])
    expect(packages.filter((p) => ['node:http', 'node:https', 'node:net'].includes(p))).toEqual([])
  })
})
