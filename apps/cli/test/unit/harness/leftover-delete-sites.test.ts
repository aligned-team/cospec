// One deleter (change edit-aware-leftover-cleanup, S2): `harness/leftover-remove.ts` is the only
// module that removes or rewrites another tool's file. Every other use of a file-system function
// that is not a plain read, of Bun's runtime API beyond its read-only members, or of the
// child-process module, in `commands/{init,doctor,update}.ts` and `harness/*.ts`, is listed
// below by file, enclosing top-level declaration and function, with how many times it appears and
// why. The list is checked both ways: a new site fails until it is listed, and a listed site that
// is gone fails until its entry goes. The pure modules hold none, no removal in that set (the
// deleter included) is recursive, the modules that decide cannot reach the deleter, and `doctor`
// reaches it only through `update.ts` (the one command that also moves legacy files), by names
// that never move or delete. Comments are not code, so the scan reads the transpiled source,
// which drops them.

import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative, resolve } from 'node:path'

const APP = resolve(import.meta.dir, '../../..')
const HARNESS = 'src/harness'
const DELETER = `${HARNESS}/leftover-remove.ts`

/** The modules that decide or scan, and write or delete nothing at all. */
const PURE = [
  `${HARNESS}/leftover-classify.ts`,
  `${HARNESS}/released-output.ts`,
  `${HARNESS}/released-fingerprints.ts`,
  `${HARNESS}/released-fingerprints-pinned.ts`,
  `${HARNESS}/legacy-config-blocks.ts`,
  `${HARNESS}/opencode-opsx.ts`,
  `${HARNESS}/scan-walk.ts`,
]

/**
 * The file-system functions that only read or describe. Anything else a module imports from the
 * file system (a removal, a write, a rename, a copy, a link, a new folder, a mode change, a handle
 * that could write) is a site this test must find listed, so a newly imported function is never
 * missed for not being on a list of dangerous ones.
 */
const READ_ONLY = new Set([
  'access',
  'accessSync',
  'BigIntStats',
  'close',
  'closeSync',
  'constants',
  'Dirent',
  'exists',
  'existsSync',
  'fstat',
  'fstatSync',
  'lstat',
  'lstatSync',
  'opendir',
  'opendirSync',
  'read',
  'readdir',
  'readdirSync',
  'readFile',
  'readFileSync',
  'readlink',
  'readlinkSync',
  'readSync',
  'realpath',
  'realpathSync',
  'stat',
  'Stats',
  'statSync',
])

const FS_MODULE = /^(?:node:)?fs(?:\/promises)?$/

/**
 * The members of Bun's runtime API (`Bun.<name>`, or a named import from `bun`) that only parse or
 * read. Any other (`Bun.write`, `Bun.file`, whose handle can `delete`, `Bun.$`, `Bun.spawn`, …), and
 * `Bun` itself passed or destructured, is a site, as an unlisted file-system function is.
 */
const BUN_READ_ONLY = new Set(['TOML'])

/** A string literal naming the child-process module: importing it at all is a site. */
const CHILD_PROCESS = /["'`](?:node:)?child_process["'`]/

/** A string literal naming Bun's own module, outside a named import (read through its names). */
const BUN_MODULE = /["'`]bun["'`]/

/** `Bun`, or `globalThis.Bun`, as a value: then the member it is read through, if any. */
const BUN_GLOBAL = /(?<![\w$.])Bun(?![\w$])|(?<![\w$])globalThis\s*\.\s*Bun(?![\w$])/g

/**
 * `globalThis` as a value other than the `globalThis.Bun` above (`const G: any = globalThis`,
 * then `G.Bun.file(p).delete()`), and `getBuiltinModule` (`process.getBuiltinModule('node:fs')`
 * hands out the file system without an import): each defeats the per-name scan, so each is a site.
 */
const GLOBAL_THIS = /(?<![\w$.])globalThis(?![\w$])/g
const GLOBAL_THIS_BUN = /^\s*\.\s*Bun(?![\w$])/
const BUILTIN_MODULE = /(?<![\w$])getBuiltinModule(?![\w$])/g
const BUN_MEMBER = /^\s*\??\.\s*([\w$]+)|^\s*(?:\?\.\s*)?\[\s*["'`]([^"'`]+)["'`]\s*\]/

/** Removals (and the copy) whose `recursive` option reaches a folder's contents. */
const RECURSIVE_CAPABLE = new Set(['rm', 'rmSync', 'rmdir', 'rmdirSync', 'cp', 'cpSync'])

export interface Site {
  file: string
  /** The enclosing top-level declaration, or `<module>`. */
  fn: string
  /** The file-system function, or `*` for a whole-module or default import, or a `require`. */
  api: string
  count: number
  /** How many of those uses pass a `recursive` option. */
  recursive?: number
}

const transpiler = new Bun.Transpiler({ loader: 'ts' })

/**
 * Every non-read file-system use in `source`, grouped by top-level declaration and function: a
 * file-system function that does not only read, Bun's runtime API but its read-only members (so
 * `Bun.write`, `Bun.file(…).delete()` and `Bun.$` are sites), and any import of the child-process
 * module (`api: 'child_process'`), through which a spawned `rm` could delete.
 */
export function scanSites(file: string, source: string): Site[] {
  const locals = new Map<string, string>()
  const sites = new Map<string, Site>()
  const add = (fn: string, api: string, recursive: boolean): void => {
    const key = `${fn}\0${api}`
    const site = sites.get(key) ?? { file, fn, api, count: 0 }
    site.count++
    if (recursive) site.recursive = (site.recursive ?? 0) + 1
    sites.set(key, site)
  }
  const transpiled = transpiler.transformSync(source)
  // Each named import list is read for its bindings, then blanked (newlines kept, so its lines
  // still match `transpiled`'s) so its names are not counted as uses.
  const code = transpiled.replace(
    /import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["'];?/g,
    (all, names: string, from: string) => {
      const fromFs = FS_MODULE.test(from)
      if (fromFs || from === 'bun') {
        for (const part of names.split(',')) {
          const [name, alias] = part.trim().split(/\s+as\s+/)
          if (name === undefined || name === '') continue
          if (fromFs && !READ_ONLY.has(name)) locals.set(alias ?? name, name)
          if (!fromFs && !BUN_READ_ONLY.has(name)) locals.set(alias ?? name, `Bun.${name}`)
        }
      }
      if (CHILD_PROCESS.test(`"${from}"`)) add('<module>', 'child_process', false)
      return all.replace(/[^\n]/g, ' ')
    },
  )
  const lines = code.split('\n')
  let fn = '<module>'
  for (const [i, line] of lines.entries()) {
    const declaration =
      /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var)\s+([\w$]+)/.exec(
        line,
      )
    if (declaration !== null) fn = declaration[1]!
    // A whole module, a default binding or a `require` defeats the per-function scan: a site.
    for (const whole of line.matchAll(
      /import\s+(?:\*\s+as\s+)?[\w$]+\s+from\s*["']([^"']+)["']|(?:require|import)\(\s*["']([^"']+)["']\s*\)/g,
    )) {
      if (FS_MODULE.test(whole[1] ?? whole[2]!)) add(fn, '*', false)
    }
    // The child-process module named anywhere else (a default, namespace or dynamic import, a
    // `require`, a re-export), or Bun's own module outside a named import, is a site.
    if (CHILD_PROCESS.test(line)) add(fn, 'child_process', false)
    if (BUN_MODULE.test(line)) add(fn, 'Bun', false)
    for (const m of line.matchAll(BUN_GLOBAL)) {
      const member = BUN_MEMBER.exec(line.slice(m.index + m[0].length))
      const name = member?.[1] ?? member?.[2]
      if (name !== undefined && BUN_READ_ONLY.has(name)) continue
      add(fn, name === undefined ? 'Bun' : `Bun.${name}`, false)
    }
    for (const m of line.matchAll(GLOBAL_THIS)) {
      if (!GLOBAL_THIS_BUN.test(line.slice(m.index + m[0].length))) add(fn, 'globalThis', false)
    }
    for (const _ of line.matchAll(BUILTIN_MODULE)) add(fn, 'getBuiltinModule', false)
    for (const [local, api] of locals) {
      const use = new RegExp(`(?<![\\w$.])${local.replaceAll('$', '\\$')}(?![\\w$])`, 'g')
      for (const m of line.matchAll(use)) {
        const call = callArguments([line.slice(m.index), ...lines.slice(i + 1)].join('\n'))
        add(fn, api, RECURSIVE_CAPABLE.has(api) && /\brecursive\b/.test(call))
      }
    }
  }
  return [...sites.values()]
}

/** The argument text of a call written right after the name at the start of `text`, if any. */
function callArguments(text: string): string {
  const open = /^[\w$]+\s*\(/.exec(text)
  if (open === null) return ''
  let depth = 0
  for (let i = open[0].length - 1; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')' && --depth === 0) return text.slice(open[0].length, i)
  }
  return text.slice(open[0].length)
}

/** `commands/{init,doctor,update}.ts` and every `harness/*.ts`. */
function scopeFiles(): string[] {
  const harness = readdirSync(join(APP, HARNESS))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `${HARNESS}/${f}`)
  return [...['init', 'doctor', 'update'].map((c) => `src/commands/${c}.ts`), ...harness].toSorted()
}

const scanFile = (file: string): Site[] => scanSites(file, readFileSync(join(APP, file), 'utf8'))

type Listed = Site & { why: string }

/** The non-read uses outside the deleter that never remove or rewrite another tool's file. */
const ALLOWED: readonly Listed[] = [
  {
    file: 'src/commands/init.ts',
    fn: 'scaffoldGate',
    api: 'writeFileSync',
    count: 3,
    why: "cospec's own gate snippets and the mise.toml it creates or merges",
  },
  {
    file: 'src/commands/init.ts',
    fn: 'run',
    api: 'mkdirSync',
    count: 2,
    why: "the folders of init's own setup files",
  },
  {
    file: 'src/commands/init.ts',
    fn: 'run',
    api: 'writeFileSync',
    count: 2,
    why: "init's own openspec/config.yaml and the .claude/settings.json permission merge",
  },
  {
    file: 'src/commands/update.ts',
    fn: 'atomicWrite',
    api: 'mkdirSync',
    count: 1,
    why: 'the folder of a generated cospec file',
  },
  {
    file: 'src/commands/update.ts',
    fn: 'atomicWrite',
    api: 'writeFileSync',
    count: 1,
    why: 'the staging file a generated cospec file is written through',
  },
  {
    file: 'src/commands/update.ts',
    fn: 'atomicWrite',
    api: 'renameSync',
    count: 1,
    why: 'the staging file renamed onto the generated cospec file',
  },
  {
    file: 'src/commands/update.ts',
    fn: 'atomicWrite',
    api: 'rmSync',
    count: 1,
    why: 'the staging file left by a failed rename',
  },
  {
    file: 'src/commands/update.ts',
    fn: 'drop',
    api: 'rmSync',
    count: 1,
    why: "a manifest-tracked cospec file no longer generated (cospec's own, by its stamp)",
  },
  {
    file: 'src/harness/copilot-cloud.ts',
    fn: 'persistCopilotCloudOptIn',
    api: 'writeFileSync',
    count: 1,
    why: 'the one githubCopilot.cloudAgent key cospec keeps in openspec/config.yaml',
  },
  {
    file: 'src/harness/legacy-skills.ts',
    fn: 'migrateLegacySkills',
    api: 'rmSync',
    count: 1,
    why: "cospec's own legacy .codex/skills/cospec-* copy, by its author stamp and content hash",
  },
  {
    file: 'src/harness/legacy-skills.ts',
    fn: 'rmdirIfEmpty',
    api: 'rmdirSync',
    count: 1,
    why: 'a folder a move or the migration emptied; rmdir alone fails on one holding anything',
  },
  {
    file: 'src/harness/legacy-skills.ts',
    fn: 'moveOne',
    api: 'mkdirSync',
    count: 1,
    why: "a legacy-root move: the folder at the tool's current root",
  },
  {
    file: 'src/harness/legacy-skills.ts',
    fn: 'moveOne',
    api: 'renameSync',
    count: 1,
    why: "a legacy-root move relocates OpenSpec's file whole, unchanged; it deletes nothing",
  },
]

const key = (s: Site): string => `${s.file} ${s.fn} ${s.api}`
const shape = ({ file, fn, api, count, recursive }: Site): Site =>
  recursive === undefined ? { file, fn, api, count } : { file, fn, api, count, recursive }
const sorted = (sites: readonly Site[]): Site[] =>
  sites.map(shape).toSorted((a, b) => key(a).localeCompare(key(b)))

/** A module's static and dynamic imports of app modules (`import type` is erased). */
function appImports(file: string): string[] {
  const code = transpiler.transformSync(readFileSync(file, 'utf8'))
  const specs = [
    ...code.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s*["']([^"']+)["']/g),
    ...code.matchAll(/(?:^|\n)\s*import\s*["']([^"']+)["']/g),
    ...code.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g),
  ].map((m) => m[1]!)
  return specs.filter((s) => s.startsWith('.'))
}

/** The names `file` imports from the module written `from` (sorted; a type import is erased). */
function importedNames(file: string, from: string): string[] {
  const code = transpiler.transformSync(readFileSync(join(APP, file), 'utf8'))
  const names: string[] = []
  for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
    if (m[2] !== from) continue
    for (const part of m[1]!.split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0]
      if (name !== undefined && name !== '') names.push(name)
    }
  }
  return names.toSorted()
}

/** The top-level declarations of `file` (sorted) whose code, imports aside, uses one of `names`. */
function declarationsMentioning(file: string, names: readonly string[]): string[] {
  const code = transpiler
    .transformSync(readFileSync(join(APP, file), 'utf8'))
    .replace(/import\s*\{[^}]*\}\s*from\s*["'][^"']+["'];?/g, (all) => all.replace(/[^\n]/g, ' '))
  const found = new Set<string>()
  let fn = '<module>'
  for (const line of code.split('\n')) {
    const declaration =
      /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var)\s+([\w$]+)/.exec(
        line,
      )
    if (declaration !== null) fn = declaration[1]!
    for (const name of names) {
      if (new RegExp(`(?<![\\w$.])${name}(?![\\w$])`).test(line)) found.add(fn)
    }
  }
  return [...found].toSorted()
}

/**
 * Every app module reachable from `entry` through imports, static or dynamic; a module in
 * `boundary` is listed when reached but not entered.
 */
function closure(entry: string, boundary: readonly string[] = []): string[] {
  const seen = new Set<string>()
  const stop = new Set(boundary.map((b) => join(APP, b)))
  const stack = [join(APP, entry)]
  while (stack.length > 0) {
    const file = stack.pop()!
    if (seen.has(file) || !file.endsWith('.ts')) continue
    seen.add(file)
    if (stop.has(file)) continue
    for (const spec of appImports(file)) {
      const target = normalize(join(dirname(file), spec))
      if (!existsSync(target)) throw new Error(`${relative(APP, file)}: unresolved import ${spec}`)
      stack.push(target)
    }
  }
  return [...seen].map((f) => relative(APP, f).split('\\').join('/'))
}

describe('the site scan', () => {
  test('finds a stray removal, an aliased one and a whole-module import, and ignores mentions', () => {
    const source = [
      "import { readFileSync, rmSync, unlinkSync as drop } from 'node:fs'",
      "import * as fs from 'node:fs/promises'",
      '// rmSync(x) in a comment is not a use',
      'export function cleanup(p: string): void {',
      '  readFileSync(p)',
      '  rmSync(p, {',
      '    recursive: true,',
      '  })',
      '  other.rmSync(p)',
      '}',
      'const remove = (p: string) => drop(p)',
      "function later() { return require('fs') }",
    ].join('\n')
    expect(sorted(scanSites('x.ts', source))).toEqual([
      { file: 'x.ts', fn: '<module>', api: '*', count: 1 },
      { file: 'x.ts', fn: 'cleanup', api: 'rmSync', count: 1, recursive: 1 },
      { file: 'x.ts', fn: 'later', api: '*', count: 1 },
      { file: 'x.ts', fn: 'remove', api: 'unlinkSync', count: 1 },
    ])
  })

  test('a reference passed as a value is a use; a recursive mkdir is not a recursive removal', () => {
    const source = [
      "import { mkdirSync, rmSync } from 'node:fs'",
      'export const attempt = (p: string) => run(p, rmSync)',
      'export function make(p: string) { mkdirSync(p, { recursive: true }) }',
    ].join('\n')
    expect(sorted(scanSites('x.ts', source))).toEqual([
      { file: 'x.ts', fn: 'attempt', api: 'rmSync', count: 1 },
      { file: 'x.ts', fn: 'make', api: 'mkdirSync', count: 1 },
    ])
  })

  test("Bun's runtime writes and deletes, a child process, and Bun passed whole are sites", () => {
    const source = [
      "import { $ as sh, TOML } from 'bun'",
      "import { spawnSync } from 'node:child_process'",
      'export async function a(p: string) { await Bun.write(p, "") }',
      'export async function b(p: string) { await Bun.file(p).delete() }',
      'export async function c(p: string) { const f = Bun.file(p); await f.unlink() }',
      'export async function d(p: string) { await Bun.$`rm -f ${p}` }',
      'export async function e(p: string) { await sh`rm -f ${p}` }',
      "export function f(p: string) { spawnSync('rm', ['-f', p]) }",
      "export async function g() { return import('child_process') }",
      "export function h() { return require('node:child_process') }",
      'export function i(p: string) { return globalThis.Bun.spawnSync(["rm", p]) }',
      'export function j() { const { write } = Bun; return write }',
      "export function k(t: string) { return [Bun.TOML.parse(t), Bun?.['TOML'], TOML.parse(t)] }",
      'export async function l(p: string) { const G: any = globalThis; await G.Bun.file(p).delete() }',
      "export function m(p: string) { process.getBuiltinModule('node:fs').rmSync(p) }",
    ].join('\n')
    expect(sorted(scanSites('x.ts', source))).toEqual([
      { file: 'x.ts', fn: '<module>', api: 'child_process', count: 1 },
      { file: 'x.ts', fn: 'a', api: 'Bun.write', count: 1 },
      { file: 'x.ts', fn: 'b', api: 'Bun.file', count: 1 },
      { file: 'x.ts', fn: 'c', api: 'Bun.file', count: 1 },
      { file: 'x.ts', fn: 'd', api: 'Bun.$', count: 1 },
      { file: 'x.ts', fn: 'e', api: 'Bun.$', count: 1 },
      { file: 'x.ts', fn: 'g', api: 'child_process', count: 1 },
      { file: 'x.ts', fn: 'h', api: 'child_process', count: 1 },
      { file: 'x.ts', fn: 'i', api: 'Bun.spawnSync', count: 1 },
      { file: 'x.ts', fn: 'j', api: 'Bun', count: 1 },
      { file: 'x.ts', fn: 'l', api: 'globalThis', count: 1 },
      { file: 'x.ts', fn: 'm', api: 'getBuiltinModule', count: 1 },
    ])
  })

  // The two strays a reviewer added to init.ts that the scan before this one let through.
  for (const [label, stray, site] of [
    [
      'a Bun-native delete',
      'export async function stray2(p) { await Bun.file(p).delete() }',
      { fn: 'stray2', api: 'Bun.file' },
    ],
    [
      'a delete through an aliased globalThis',
      'export async function stray4(p) { const G: any = globalThis; await G.Bun.file(p).delete() }',
      { fn: 'stray4', api: 'globalThis' },
    ],
    [
      'a removal through getBuiltinModule',
      "export function stray5(p) { process.getBuiltinModule('node:fs').rmSync(p) }",
      { fn: 'stray5', api: 'getBuiltinModule' },
    ],
    [
      'a spawned rm',
      "import { spawnSync } from 'node:child_process'\nexport function stray3(p) { spawnSync('rm', ['-f', p]) }",
      { fn: '<module>', api: 'child_process' },
    ],
  ] as const) {
    test(`${label} added to init.ts is one more site`, () => {
      const file = 'src/commands/init.ts'
      const real = readFileSync(join(APP, file), 'utf8')
      const before = new Set(scanSites(file, real).map((s) => JSON.stringify(shape(s))))
      const added = scanSites(file, `${real}\n${stray}\n`).filter(
        (s) => !before.has(JSON.stringify(shape(s))),
      )
      expect(added.map(shape)).toEqual([{ file, ...site, count: 1 }])
    })
  }

  test('a stray rmSync added to a scoped module is one more site', () => {
    const file = 'src/commands/doctor.ts'
    const real = readFileSync(join(APP, file), 'utf8')
    const stray = `import { rmSync } from 'node:fs'\n${real}\nexport const oops = () => rmSync('x')\n`
    const before = new Set(scanSites(file, real).map((s) => JSON.stringify(shape(s))))
    const added = scanSites(file, stray).filter((s) => !before.has(JSON.stringify(shape(s))))
    expect(added.map(shape)).toEqual([{ file, fn: 'oops', api: 'rmSync', count: 1 }])
  })
})

describe('one deleter of another tool’s files', () => {
  const found = scopeFiles()
    .filter((file) => file !== DELETER)
    .flatMap(scanFile)

  test('every non-read file-system use outside the deleter is listed, and every listed one exists', () => {
    expect(sorted(found)).toEqual(sorted(ALLOWED))
  })

  test("no scoped module writes or deletes through Bun's runtime API or starts a child process", () => {
    const native = [...found, ...scanFile(DELETER)].filter(
      (s) =>
        s.api === 'child_process' ||
        s.api === 'globalThis' ||
        s.api === 'getBuiltinModule' ||
        s.api === 'Bun' ||
        s.api.startsWith('Bun.'),
    )
    expect(native.map(shape)).toEqual([])
  })

  test('no site is listed twice', () => {
    const keys = ALLOWED.map(key)
    expect(keys.length).toBe(new Set(keys).size)
  })

  test('the pure modules write and delete nothing', () => {
    expect(PURE.flatMap(scanFile).map(shape)).toEqual([])
  })

  test('no removal in scope is recursive, the deleter included', () => {
    const recursive = [...found, ...scanFile(DELETER)].filter((s) => s.recursive !== undefined)
    expect(recursive.map(shape)).toEqual([])
  })

  test('the deleter is where the removals are', () => {
    const apis = new Set(scanFile(DELETER).map((s) => s.api))
    for (const api of ['unlinkSync', 'rmdirSync', 'openSync', 'writeSync']) {
      expect(apis.has(api)).toBe(true)
    }
    expect(apis.has('rmSync')).toBe(false)
  })

  test('the modules that decide cannot reach the deleter', () => {
    for (const entry of PURE) {
      if (!existsSync(join(APP, entry))) throw new Error(`${entry} is missing`)
      expect({ entry, reaches: closure(entry).includes(DELETER) }).toEqual({
        entry,
        reaches: false,
      })
    }
  })

  // `doctor` imports five functions from `update.ts`, and `update.ts` is where a real run moves
  // legacy files through the deleter. The reachability is therefore exactly this: doctor reaches
  // the deleter through no other module, takes from `update.ts` only the five names below (none of
  // them mentions a mover: `shownPath` names a path, `workflowPresence` reads), and
  // `update.ts` makes its moves from `run` and `afterGenerationMoves` alone, which doctor does
  // not import.
  test('doctor reaches the deleter only through update.ts, by names that never move or delete', () => {
    const doctor = 'src/commands/doctor.ts'
    const update = 'src/commands/update.ts'
    expect(closure(doctor, [update]).includes(DELETER)).toBe(false)
    expect(importedNames(doctor, './update.ts')).toEqual([
      'detectHarnesses',
      'generate',
      'installedWorkflowIds',
      'shownPath',
      'workflowPresence',
    ])
    expect(importedNames(doctor, './init.ts')).toEqual([])
    expect(
      declarationsMentioning(update, [
        'moveLegacyToolRoots',
        'consentLegacyMoves',
        'dropLegacyCopy',
        'removeLeftover',
        'stripReleasedBlock',
        'stripReleasedBlocks',
        'pruneLeftoverDirs',
      ]),
    ).toEqual(['afterGenerationMoves', 'run'])
    expect(declarationsMentioning(update, ['afterGenerationMoves'])).toEqual([
      'afterGenerationMoves',
      'run',
    ])
  })
})
