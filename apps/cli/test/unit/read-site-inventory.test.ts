// Every file-system read reachable from `generate()`, `init`, `update` (a run, `--check`,
// `--dry-run`) and `doctor` is classified (change `unreadable-managed-files`, design D14): each read,
// stat, existence test, listing, realpath, open and access check in the modules those commands use
// is a row that names what it reads and which measuring path it goes through (`readManaged`,
// `readEvidence`, `statEvidence`, the bounded walker with its unreadable callback, ...) or why it
// needs none. A new read fails here until its row is added, and a row whose read is gone fails too,
// so "what does this read answer when a directory hides the file" is decided where the read is
// written, not found by a review after the fact.
//
// The modules in scope are the import graph of `commands/update.ts`, `commands/init.ts`,
// `commands/doctor.ts` and every module under `harness/`: each module those import (at run time,
// transitively) that touches the file system is inventoried, or named in `OUT_OF_SCOPE` with the
// reason, so a helper module added anywhere on that graph is found by itself. A read the scanner
// cannot count is a failure of its own: an import form it cannot follow (a default import of
// `node:fs`, `require`, `process.getBuiltinModule`, a dynamic `import()` of it), and a use of an
// imported read that is not a call it counts (passed as a value, a call split across lines, a
// namespace member such as `fs.promises`).

import { afterAll, describe, expect, test } from 'bun:test'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, normalize } from 'node:path'

const REPO = join(import.meta.dir, '../../../..')

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

/** Where the import graph starts, repo-relative; a directory stands for every module under it. */
const ROOTS: readonly string[] = [
  'apps/cli/src/commands/update.ts',
  'apps/cli/src/commands/init.ts',
  'apps/cli/src/commands/doctor.ts',
  'apps/cli/src/harness',
]

/**
 * Modules on the graph that touch the file system and are not inventoried, each with the reason no
 * read of theirs is a read of a managed file on an update, init or doctor path.
 */
const OUT_OF_SCOPE: Readonly<Record<string, string>> = {
  'apps/cli/src/core/change.ts':
    'update and init use only `openspecDir`, a path join; doctor lists the change folders (`listChanges`, written by `cospec new`, never by generation) and names a change’s schema source by `existsSync`, or `hasPackageSchema` for a built-in one (`resolveSchema`); its other reads serve status, validate and archive',
  'apps/cli/src/core/change-metadata.ts':
    'reached through `core/change.ts`, for change metadata and schema loading that no update, init or doctor path calls; `resolveSchema`, which doctor calls, uses `userSchemasDir` (a path) and `hasPackageSchema` (the built-in schemas: the installed package’s folder, or texts cospec carries), never a project file',
  'apps/cli/src/core/git-hooks.ts':
    'doctor’s `gate-hooks` probe: the executable bit of a git hook, a file git owns and generation never writes',
  'apps/cli/src/core/extraction-root.ts':
    'the wrapped binary: reads back the files cospec itself writes to its cache or its private temp folder, never a project file',
  'apps/cli/src/core/init-language.ts':
    '`init --language`: whether `openspec/config.yaml` can be written, PR 6’s refusal (design D7 keeps it), never a read of a managed file’s content',
  'apps/cli/src/core/installation.ts':
    'which installations a run may act on: whether a project has an `openspec` folder (`existsSync`, as the binary asks it) and the global config’s path',
  'apps/cli/src/core/interactive.ts':
    'reads the terminal (`readSync` of the standard input) for a prompt’s answer, never a file',
  'apps/cli/src/core/openspec-embedded.ts':
    'the wrapped binary: reads the OpenSpec bundle embedded in cospec (the built-in schema texts are an import, not a read) and, for a schema name in another case, asks whether the extracted copy holds that file, never a project file',
  'apps/cli/src/core/root.ts':
    'root selection: the binary’s own resolver ported byte for byte (`RawSelectionError` relays its message), over the invocation directory, the pointer file and the global config, never a managed file',
  'apps/cli/src/canon/yaml.ts': "cospec's own embedded canon, never a project file",
  'apps/cli/src/core/schema-compose.ts': "cospec's own embedded canon, never a project file",
  'apps/cli/src/core/spec-paths.ts':
    '`init --language` contains its config write through `assertPathWithin` (PR 6’s refusal); its other reads discover spec files for validate and archive',
}

/** Modules on the graph whose named functions only are inventoried, with why the rest are not. */
const PARTIAL_SCOPE: Readonly<Record<string, { only: readonly string[]; rest: string }>> = {
  // The shared-root marker's containment check (`assertPathWithin`, through `isProjectPath`).
  'apps/cli/src/core/glob.ts': {
    only: ['assertPathWithin', 'canonicalizePotentialPath'],
    rest: 'its globbing serves change artifacts (`resolveArtifactOutputs`, through `core/change.ts`), which no update, init or doctor path reads',
  },
}

/** The modules whose imports a module reads through, by specifier, with the functions that read. */
const FS_SYNC_READS = [
  'readFileSync',
  'readdirSync',
  'statSync',
  'lstatSync',
  'fstatSync',
  'realpathSync',
  'existsSync',
  'accessSync',
  'opendirSync',
  'readlinkSync',
  'openSync',
  'readSync',
  'createReadStream',
  'copyFileSync',
  'cpSync',
  'globSync',
  'statfsSync',
  'watch',
  'watchFile',
]
const FS_ASYNC_READS = [
  'readFile',
  'readdir',
  'stat',
  'lstat',
  'realpath',
  'access',
  'opendir',
  'readlink',
  'exists',
  'open',
  'read',
  'copyFile',
  'cp',
  'glob',
  'statfs',
]
const READ_MODULES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['node:fs', new Set([...FS_SYNC_READS, ...FS_ASYNC_READS])],
  ['fs', new Set([...FS_SYNC_READS, ...FS_ASYNC_READS])],
  ['node:fs/promises', new Set(FS_ASYNC_READS)],
  ['fs/promises', new Set(FS_ASYNC_READS)],
  ['tinyglobby', new Set(['glob', 'globSync'])],
  ['bun', new Set(['file', 'Glob'])],
])
/**
 * The one helper every real path of what may be a file is taken through (change
 * `hard-link-realpath`): a call of it is the `realpathSync` it makes, counted where it is called,
 * under its own name.
 */
const REAL_PATH_MODULE = 'apps/cli/src/core/real-path.ts'
const REAL_PATH_HELPER = 'realPathByName'
/**
 * The module's other export, which builds the helper for a platform: `realPathOn('linux')` is the
 * runtime's bare call on macOS, so no module under `apps/cli/src` but its own may name it.
 */
const REAL_PATH_FACTORY = 'realPathOn'
/** Members of a read module that hand out reads by another name: never followed. */
const OPAQUE_MEMBERS = new Set(['promises', 'default'])
/** `Bun` members that read the file system, counted as calls of `Bun.<member>`. */
const BUN_READS = new Set(['file', 'Glob', 'resolveSync'])
/** `Bun` members known to read no file: any other member is a read the scan cannot count. */
const BUN_NON_READS = new Set(['spawn', 'spawnSync', 'which', 'TOML', 'FileSink'])

/** The measuring helpers of `core/managed-read.ts`, and the bounded walker of `harness/scan-walk.ts`. */
const MEASURING = [
  'readManaged',
  'readManagedBytes',
  'statManaged',
  'listManaged',
  'readEvidence',
  'statEvidence',
  'readManagedText',
  'nearestUnsearchable',
  'unsearchableFailure',
  'walkProjectFiles',
] as const
type Measuring = (typeof MEASURING)[number]

const isIdent = (c: string | undefined): boolean =>
  c !== undefined &&
  ((c >= 'a' && c <= 'z') ||
    (c >= 'A' && c <= 'Z') ||
    (c >= '0' && c <= '9') ||
    c === '_' ||
    c === '$')

const isSpace = (c: string | undefined): boolean =>
  c === ' ' || c === '\t' || c === '\n' || c === '\r'

function sourceFiles(root: string, rel: string): string[] {
  if (rel.endsWith('.ts')) return [rel]
  const out: string[] = []
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const child = `${rel}/${entry.name}`
    if (entry.isDirectory()) out.push(...sourceFiles(root, child))
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(child)
  }
  return out
}

/** A string literal of a module's text: where it starts (its opening quote) and its value. */
interface StringLiteral {
  start: number
  value: string
}

/** Keywords after which a `/` starts a regular expression rather than a division. */
const REGEX_AFTER_WORDS = new Set([
  'return',
  'typeof',
  'case',
  'do',
  'else',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'yield',
  'await',
])
const REGEX_AFTER_CHARS = '(,=:[!&|?{};+-*%<>~^'

/**
 * A module's text as code alone: comments, the text of string literals, template literals (all but
 * their `${…}` code) and regular expressions are blanked to spaces, newlines kept, so every offset
 * and line is the source's. One pass over the characters with a stack for nested templates, no
 * regex, so a name in a message or a comment is no call and a call is found on whatever line it
 * stands. The string literals are returned with their values, for the import specifiers.
 */
export function lex(text: string): { code: string; strings: StringLiteral[] } {
  const out = [...text]
  const strings: StringLiteral[] = []
  const blank = (from: number, to: number): void => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '
  }
  // The brace depth at which each open template interpolation returns to its template.
  const templates: number[] = []
  let depth = 0
  let lastChar = ''
  let lastWord = ''
  /** Scan template text from `i` (after a backtick or an interpolation's `}`); returns where code resumes. */
  const templateText = (i: number): number => {
    let k = i
    while (k < text.length) {
      const c = text[k]!
      if (c === '\\') {
        blank(k, k + 2)
        k += 2
        continue
      }
      if (c === '`') return k + 1
      if (c === '$' && text[k + 1] === '{') {
        templates.push(depth)
        depth++
        return k + 2
      }
      blank(k, k + 1)
      k++
    }
    return k
  }
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (c === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i)
      const stop = end === -1 ? text.length : end
      blank(i, stop)
      i = stop
      continue
    }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      const stop = end === -1 ? text.length : end + 2
      blank(i, stop)
      i = stop
      continue
    }
    if (c === "'" || c === '"') {
      let k = i + 1
      let value = ''
      while (k < text.length && text[k] !== c && text[k] !== '\n') {
        if (text[k] === '\\') {
          value += text[k + 1] ?? ''
          k += 2
          continue
        }
        value += text[k]
        k++
      }
      strings.push({ start: i, value })
      blank(i + 1, k)
      i = k + 1
      lastChar = c
      lastWord = ''
      continue
    }
    if (c === '`') {
      i = templateText(i + 1)
      lastChar = '`'
      lastWord = ''
      continue
    }
    if (c === '/' && (REGEX_AFTER_CHARS.includes(lastChar) || REGEX_AFTER_WORDS.has(lastWord))) {
      let k = i + 1
      let inClass = false
      while (k < text.length && text[k] !== '\n') {
        const d = text[k]
        if (d === '\\') {
          k += 2
          continue
        }
        if (d === '[') inClass = true
        else if (d === ']') inClass = false
        else if (d === '/' && !inClass) break
        k++
      }
      blank(i + 1, k)
      i = k + 1
      lastChar = '/'
      lastWord = ''
      continue
    }
    if (c === '{') depth++
    if (c === '}') {
      depth--
      if (templates.length > 0 && templates.at(-1) === depth) {
        templates.pop()
        i = templateText(i + 1)
        lastChar = '`'
        lastWord = ''
        continue
      }
    }
    if (isIdent(c)) {
      let k = i
      while (isIdent(text[k])) k++
      lastWord = text.slice(i, k)
      lastChar = 'a'
      i = k
      continue
    }
    if (!isSpace(c)) {
      lastChar = c
      lastWord = ''
    }
    i++
  }
  return { code: out.join(''), strings }
}

/**
 * Every offset at which `name` stands in `code` as a whole identifier, not a member (`x.name`)
 * unless `members` says a member counts too.
 */
function identifierAt(code: string, name: string, members = false): number[] {
  const out: number[] = []
  let at = 0
  for (;;) {
    const i = code.indexOf(name, at)
    if (i === -1) return out
    at = i + name.length
    if (isIdent(code[i - 1]) || isIdent(code[at])) continue
    // A member access names a property, not this binding.
    let b = i - 1
    while (isSpace(code[b])) b--
    if (!members && code[b] === '.' && code[b - 1] !== '.') continue
    out.push(i)
  }
}

/** The first non-space offset at or after `i`. */
function skipSpace(code: string, i: number): number {
  let k = i
  while (isSpace(code[k])) k++
  return k
}

/** One import of a module: where it stands in the text, what it names, and from where. */
interface ImportForm {
  /** Offsets of the statement, skipped when uses are counted. */
  start: number
  end: number
  specifier: string | undefined
  kind: 'named' | 'namespace' | 'default' | 'side-effect' | 'reexport' | 'dynamic' | 'require'
  /** `named`: local name to imported name. `namespace`: the namespace's local name. */
  names: Map<string, string>
  typeOnly: boolean
}

/** The string literal that starts at `offset`, if one does. */
const literalAt = (strings: readonly StringLiteral[], offset: number): StringLiteral | undefined =>
  strings.find((s) => s.start === offset)

/**
 * The value of the string literal at `offset` when it is the whole argument (directly followed by
 * `)`): `'node:' + 'fs'` has a leading literal and is a computed specifier, so it has none.
 */
function loneLiteralAt(
  code: string,
  strings: readonly StringLiteral[],
  offset: number,
): string | undefined {
  const literal = literalAt(strings, offset)
  if (literal === undefined) return undefined
  return code[skipSpace(code, literal.start + literal.value.length + 2)] === ')'
    ? literal.value
    : undefined
}

/**
 * Every import form of a module, from its lexed code (so no `import` in a string or a comment is
 * one): static imports with their clause, re-exports, dynamic `import(…)` and `require(…)`.
 */
function importForms(code: string, strings: readonly StringLiteral[]): ImportForm[] {
  const forms: ImportForm[] = []
  for (const at of identifierAt(code, 'import')) {
    const next = skipSpace(code, at + 'import'.length)
    if (code[next] === '.') continue // import.meta, whose `require` is found below
    if (code[next] === '(') {
      forms.push({
        start: at,
        end: next + 1,
        specifier: loneLiteralAt(code, strings, skipSpace(code, next + 1)),
        kind: 'dynamic',
        names: new Map(),
        typeOnly: false,
      })
      continue
    }
    const literal = strings.find((s) => s.start >= next)
    if (literal === undefined) continue
    const end = literal.start + literal.value.length + 2
    const clause = code.slice(next, literal.start).trim()
    if (clause === '') {
      forms.push({
        start: at,
        end,
        specifier: literal.value,
        kind: 'side-effect',
        names: new Map(),
        typeOnly: false,
      })
      continue
    }
    if (!clause.endsWith('from')) continue
    let body = clause.slice(0, -'from'.length).trim()
    const typeOnly = body.startsWith('type ')
    if (typeOnly) body = body.slice(5).trim()
    const names = new Map<string, string>()
    let kind: ImportForm['kind'] = 'named'
    if (body.startsWith('* as ')) {
      kind = 'namespace'
      names.set(body.slice(5).trim(), '*')
    } else if (!body.startsWith('{')) {
      // `x from` or `x, { … } from`: a default import, alone or beside named ones.
      kind = 'default'
    }
    const open = body.indexOf('{')
    const close = body.lastIndexOf('}')
    let allTypes = open !== -1
    if (open !== -1 && close !== -1) {
      for (const raw of body.slice(open + 1, close).split(',')) {
        const item = raw.trim()
        if (item === '') continue
        const isType = item.startsWith('type ')
        if (!isType) allTypes = false
        const part = isType ? item.slice(5).trim() : item
        const [imported, local] = part.split(' as ').map((p) => p.trim())
        if (!isType) names.set(local ?? imported!, imported!)
      }
    }
    forms.push({
      start: at,
      end,
      specifier: literal.value,
      kind,
      names,
      typeOnly: typeOnly || (kind === 'named' && allTypes),
    })
  }
  for (const at of identifierAt(code, 'export')) {
    const next = skipSpace(code, at + 'export'.length)
    if (code[next] !== '{' && code[next] !== '*') continue
    const close = code[next] === '{' ? code.indexOf('}', next) : next
    if (close === -1) continue
    const after = skipSpace(code, close + 1)
    let from = after
    if (code[next] === '*' && code.startsWith('as', after)) {
      from = skipSpace(code, after + 2)
      while (isIdent(code[from])) from++
      from = skipSpace(code, from)
    }
    if (!code.startsWith('from', from)) continue
    const literal = literalAt(strings, skipSpace(code, from + 4))
    forms.push({
      start: at,
      end: (literal?.start ?? from) + 1,
      specifier: literal?.value,
      kind: 'reexport',
      names: new Map(),
      typeOnly: false,
    })
  }
  for (const at of identifierAt(code, 'require')) {
    const next = skipSpace(code, at + 'require'.length)
    if (code[next] !== '(') continue
    forms.push({
      start: at,
      end: next + 1,
      specifier: loneLiteralAt(code, strings, skipSpace(code, next + 1)),
      kind: 'require',
      names: new Map(),
      typeOnly: false,
    })
  }
  return forms
}

const DECLARATION_LEADS = [
  'export default async function ',
  'export default function ',
  'export default class ',
  'export async function ',
  'export function ',
  'async function ',
  'function ',
  'export const ',
  'const ',
  'export let ',
  'let ',
  'export class ',
  'class ',
]

/** The name a top-level declaration line declares (column zero), or undefined. */
function declared(line: string): string | undefined {
  if (line.startsWith('export default ') && !DECLARATION_LEADS.some((l) => line.startsWith(l))) {
    return '(default export)'
  }
  for (const lead of DECLARATION_LEADS) {
    if (!line.startsWith(lead)) continue
    let end = lead.length
    while (isIdent(line[end])) end++
    return line.slice(lead.length, end) || '(default export)'
  }
  return undefined
}

interface Site {
  /** `file:declaration`, the top-level function, constant or class holding the call. */
  site: string
  /** The read function (by its imported name, `Bun.<member>` for Bun's) or the measuring helper called. */
  call: string
  count: number
}

/** What one module of the graph is to the scan. */
interface ModuleScan {
  file: string
  /** Its runtime imports of other modules under `apps/cli/src`, repo-relative. */
  imports: string[]
  /** Whether it imports a read module, requires one, or uses `Bun.file`/`Bun.Glob`/`getBuiltinModule`. */
  touchesFs: boolean
  /** Counted calls, by `declaration\0call`. */
  calls: Map<string, number>
  /** Reads the scanner cannot count, each with its line. */
  problems: string[]
}

const isReadModule = (specifier: string | undefined): boolean =>
  specifier !== undefined && READ_MODULES.has(specifier)

/** Scan one module: its imports, its counted read calls, and every read it cannot count. */
function scanModule(root: string, file: string): ModuleScan {
  const text = readFileSync(join(root, file), 'utf8')
  const { code, strings } = lex(text)
  const forms = importForms(code, strings)
  const lineStarts = [0]
  for (let i = 0; i < code.length; i++) if (code[i] === '\n') lineStarts.push(i + 1)
  const lineOf = (offset: number): number => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid]! <= offset) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  // The declaration each line belongs to, read from the lexed code at column zero.
  const lines = code.split('\n')
  const declOf: string[] = []
  let decl = '(top level)'
  for (const line of lines) {
    decl = declared(line) ?? decl
    declOf.push(decl)
  }
  const problems: string[] = []
  const problem = (offset: number, what: string): void => {
    problems.push(`${file}:${lineOf(offset) + 1} ${what}`)
  }
  const calls = new Map<string, number>()
  const count = (offset: number, call: string): void => {
    const key = `${declOf[lineOf(offset)]}\0${call}`
    calls.set(key, (calls.get(key) ?? 0) + 1)
  }
  const insideImport = (offset: number): boolean =>
    forms.some(
      (f) => f.kind !== 'dynamic' && f.kind !== 'require' && offset >= f.start && offset < f.end,
    )

  let touchesFs = false
  const imports: string[] = []
  // Local read names, and namespaces of read modules, with the reads each module offers.
  const readNames = new Map<string, string>()
  const namespaces = new Map<string, ReadonlySet<string>>()
  for (const form of forms) {
    const local = form.specifier?.startsWith('.') === true
    if (local && !form.typeOnly && form.kind !== 'reexport') {
      const target = normalize(join(dirname(file), form.specifier!))
      if (target.endsWith('.ts')) imports.push(target)
    }
    if (local && form.kind === 'reexport' && !form.typeOnly) {
      imports.push(normalize(join(dirname(file), form.specifier!)))
    }
    if (
      local &&
      !form.typeOnly &&
      normalize(join(dirname(file), form.specifier!)) === REAL_PATH_MODULE
    ) {
      // Only the helper leaves the module: any other import of it could take a raw real path.
      if (form.kind !== 'named') problem(form.start, `${form.kind} import of core/real-path.ts`)
      else {
        for (const [localName, imported] of form.names) {
          if (imported !== REAL_PATH_HELPER) {
            problem(form.start, `import of ${imported} from core/real-path.ts`)
            continue
          }
          touchesFs = true
          readNames.set(localName, REAL_PATH_HELPER)
        }
      }
    }
    if (form.kind === 'require' || form.kind === 'dynamic') {
      // A specifier the scan cannot read could be a read module: it is one until shown otherwise.
      if (form.specifier === undefined || isReadModule(form.specifier)) {
        touchesFs = true
        problem(form.start, `${form.kind} of ${form.specifier ?? 'a computed specifier'}`)
      }
      continue
    }
    if (!isReadModule(form.specifier) || form.typeOnly) continue
    touchesFs = true
    const reads = READ_MODULES.get(form.specifier!)!
    if (form.kind === 'default' || form.kind === 'reexport') {
      problem(form.start, `${form.kind} of ${form.specifier}`)
    }
    if (form.kind === 'namespace') {
      namespaces.set([...form.names.keys()][0]!, reads)
      continue
    }
    for (const [localName, imported] of form.names) {
      if (OPAQUE_MEMBERS.has(imported))
        problem(form.start, `import of ${form.specifier} ${imported}`)
      else if (reads.has(imported)) readNames.set(localName, imported)
    }
  }
  if (file !== REAL_PATH_MODULE) {
    // `members`: a namespace or a dynamic import of the module reaches it as a member.
    for (const at of identifierAt(code, REAL_PATH_FACTORY, true)) {
      if (!insideImport(at)) problem(at, `${REAL_PATH_FACTORY} used outside core/real-path.ts`)
    }
  }
  for (const at of identifierAt(code, 'getBuiltinModule', true)) {
    touchesFs = true
    problem(at, 'process.getBuiltinModule')
  }
  for (const at of identifierAt(code, 'createRequire', true)) {
    touchesFs = true
    problem(at, 'createRequire')
  }
  for (const at of identifierAt(code, 'import')) {
    const dot = skipSpace(code, at + 'import'.length)
    if (code[dot] !== '.') continue
    const meta = skipSpace(code, dot + 1)
    if (!code.startsWith('meta', meta)) continue
    const second = skipSpace(code, meta + 4)
    if (code[second] !== '.') continue
    const member = skipSpace(code, second + 1)
    if (code.startsWith('require', member) && !isIdent(code[member + 'require'.length])) {
      touchesFs = true
      problem(at, 'import.meta.require')
    }
  }

  /** Whether a call follows at `i`: `(`, or `.native(` for `realpathSync` and the helper. */
  const callAt = (i: number, name: string): boolean =>
    code[i] === '(' ||
    ((name === 'realpathSync' || name === REAL_PATH_HELPER) && code.startsWith('.native(', i))

  for (const [localName, imported] of readNames) {
    for (const at of identifierAt(code, localName)) {
      if (insideImport(at)) continue
      if (callAt(at + localName.length, imported)) count(at, imported)
      else problem(at, `${localName} used other than as a call`)
    }
  }
  for (const [ns, reads] of namespaces) {
    for (const at of identifierAt(code, ns)) {
      if (insideImport(at)) continue
      const dot = at + ns.length
      if (code[dot] !== '.') {
        problem(at, `${ns} used other than through a member`)
        continue
      }
      let end = dot + 1
      while (isIdent(code[end])) end++
      const member = code.slice(dot + 1, end)
      if (OPAQUE_MEMBERS.has(member)) problem(at, `${ns}.${member}`)
      else if (reads.has(member)) {
        if (callAt(end, member)) count(at, member)
        else problem(at, `${ns}.${member} used other than as a call`)
      }
    }
  }
  // `members`: `globalThis.Bun` is the same global.
  for (const at of identifierAt(code, 'Bun', true)) {
    if (code[at + 3] !== '.') {
      problem(at, 'Bun used other than through a member')
      continue
    }
    let end = at + 4
    while (isIdent(code[end])) end++
    const member = code.slice(at + 4, end)
    if (BUN_NON_READS.has(member)) continue
    touchesFs = true
    if (!BUN_READS.has(member)) {
      problem(at, `Bun.${member} is no known non-read member`)
      continue
    }
    if (code[end] === '(') count(at, `Bun.${member}`)
    else problem(at, `Bun.${member} used other than as a call`)
  }
  for (const helper of MEASURING) {
    for (const at of identifierAt(code, helper)) {
      if (insideImport(at)) continue
      // The helper's own definition is no call of it.
      if (code.slice(Math.max(0, at - 9), at) === 'function ') continue
      if (code[at + helper.length] === '(') count(at, helper)
    }
  }
  return { file, imports, touchesFs, calls, problems }
}

/** What the scan of a tree finds: the read sites in scope, what it cannot count, and the graph. */
export interface TreeScan {
  sites: Site[]
  problems: string[]
  /** `OUT_OF_SCOPE` or `PARTIAL_SCOPE` entries that are not on the graph or touch no file system. */
  stale: string[]
}

/** Scan the import graph of the roots under `root` (a repository checkout). */
export function scanTree(root: string): TreeScan {
  const modules = new Map<string, ModuleScan>()
  const pending = ROOTS.flatMap((rel) => sourceFiles(root, rel))
  while (pending.length > 0) {
    const file = pending.pop()!
    if (modules.has(file) || !file.startsWith('apps/cli/src/') || !existsSync(join(root, file))) {
      continue
    }
    const scan = scanModule(root, file)
    modules.set(file, scan)
    pending.push(...scan.imports)
  }
  const sites: Site[] = []
  const problems: string[] = []
  for (const scan of [...modules.values()].toSorted((a, b) => a.file.localeCompare(b.file))) {
    // Every module on the graph is inventoried but those named out of scope: one that calls a
    // measuring helper and imports no read module too.
    if (OUT_OF_SCOPE[scan.file] !== undefined) continue
    const only = PARTIAL_SCOPE[scan.file]?.only
    problems.push(...scan.problems)
    for (const [key, count] of scan.calls) {
      const [decl, call] = key.split('\0') as [string, string]
      if (only !== undefined && !only.includes(decl)) continue
      sites.push({ site: `${scan.file}:${decl}`, call, count })
    }
  }
  const stale = [...Object.keys(OUT_OF_SCOPE), ...Object.keys(PARTIAL_SCOPE)].filter(
    (file) => modules.get(file)?.touchesFs !== true,
  )
  return {
    sites: sites.toSorted((a, b) => `${a.site}\0${a.call}`.localeCompare(`${b.site}\0${b.call}`)),
    problems,
    stale,
  }
}

/** Every read site in scope under `root`, sorted. */
export function readSites(root: string): Site[] {
  return scanTree(root).sites
}

/**
 * Which measuring path a read goes through: a helper by name, the definition of one (`helper`),
 * the bounded walker's own reads (`walker`), or a named exemption with the reason it needs none.
 */
type Via = Measuring | 'helper' | 'walker' | { exempt: string }

interface Row extends Site {
  /** What the read reads. */
  reads: string
  via: Via
}

const SRC = 'apps/cli/src'

// Reasons shared by several rows, so each states the same fact the same way.
const CANON = "cospec's own embedded canon, never a project file"
const PROJECT_ROOT =
  'a path at the project root: nothing above it but the directory the run works in, so no directory can hide it'
const ROOT_REAL = 'the real path of the project root itself, for a containment comparison'
const MEASURED_FIRST =
  'runs only after `presentOnDisk` found the file, inside `attempt`/`attemptPlanned`, which list its errno as the file’s failure (PR 6)'
const REAL_PATH_CALLER =
  'the real path its caller asked for, read where its row says: every failure propagates to that caller, which answers it as it answered its own `realpath` failing'
const REAL_PATH_CHECK =
  'the check of an answer the runtime already gave, inside `checked`, which returns the runtime’s answer for anything thrown, of any shape: nothing in it reaches the caller, so it adds no failure. An errno (a string `code`) of a listing, an entry `lstat` or a folder name’s `lstat` leaves that fact undecided (design D1’s residual cases); anything else keeps the runtime’s answer, as the call alone returned it'
const CONTAINMENT =
  'containment: a permission failure propagates to the caller, which records the path as unreadable (`containmentOf`, D8); a missing or looping path is not inside'
const PROBE =
  'a plan’s probe of a write or removal: its errno is the failure the write itself would meet, listed by `attemptPlanned` (PR 6)'
const CLEANUP =
  'an empty-folder cleanup after cospec removed or moved a file out of it, inside the attempt that hands a failure to `onFailure`'
const R9 =
  '`openspec/config.yaml` (R9): absent when a directory hides it, as the binary’s `existsSync` answers (P, X, N); an unreadable file is the binary’s warning, or doctor’s one `config` ERROR'
const DESIGN_U =
  'the leftover scan’s read: what it cannot read goes to `ScanReads` through `recordRead` by what the scan before edit-aware cleanup did with it (edit-aware-leftover-cleanup design U: a listed failure, a stop, kept as `unreadable`, or passed over), never a bare errno; what it cannot read in a home skills directory or the global prompts folder is never told as not measured'
const DELETER =
  'a step of the one deleter, inside `at()`: `removalErrorOutcome` answers every errno (gone, kept, the refusal, or `failed` with its message; edit-aware-leftover-cleanup design R1), and a target reaches it only after the scan read it this run'

/** Every read site, classified. */
const ROWS: readonly Row[] = [
  // --- commands/doctor.ts ---
  {
    site: `${SRC}/commands/doctor.ts:checkDanglingRefs`,
    call: 'statManaged',
    count: 1,
    reads: 'the file a reference names',
    via: 'statManaged',
  },
  {
    site: `${SRC}/commands/doctor.ts:checkDanglingRefs`,
    call: 'unsearchableFailure',
    count: 1,
    reads: 'the directory that hides a reference’s target: told once, never `dangling-ref` (D8)',
    via: 'unsearchableFailure',
  },
  {
    site: `${SRC}/commands/doctor.ts:checkDrift`,
    call: 'unsearchableFailure',
    count: 3,
    reads: 'the directory that hides a file canon names (a failed, held or `created` file)',
    via: 'unsearchableFailure',
  },
  {
    site: `${SRC}/commands/doctor.ts:checkGateHooks`,
    call: 'existsSync',
    count: 2,
    reads: '`hk.pkl` and `.git` at the project root, to decide whether to probe the git hooks',
    via: { exempt: `${PROJECT_ROOT}; reads no managed file` },
  },
  {
    site: `${SRC}/commands/doctor.ts:checkOpenspecVersion`,
    call: 'readFileSync',
    count: 1,
    reads: 'the wrapped OpenSpec package’s `package.json`',
    via: { exempt: 'not a project file: the installed binary’s own manifest' },
  },
  {
    site: `${SRC}/commands/doctor.ts:checkStaleSidecars`,
    call: 'walkProjectFiles',
    count: 1,
    reads: 'sidecars under `openspec/` and the scan roots',
    via: 'walkProjectFiles',
  },
  {
    site: `${SRC}/commands/doctor.ts:harnessMarkdownFiles`,
    call: 'readManaged',
    count: 1,
    reads: 'each harness document the walk visits',
    via: 'readManaged',
  },
  {
    site: `${SRC}/commands/doctor.ts:harnessMarkdownFiles`,
    call: 'walkProjectFiles',
    count: 1,
    reads: 'the scan roots, for the stale, mixed-version and dangling-reference checks',
    via: 'walkProjectFiles',
  },
  {
    site: `${SRC}/commands/doctor.ts:projectConfigFile`,
    call: 'existsSync',
    count: 1,
    reads: 'which project config file exists',
    via: { exempt: R9 },
  },
  {
    site: `${SRC}/commands/doctor.ts:reportAbsentWorkflows`,
    call: 'statEvidence',
    count: 1,
    reads: 'each surface `update` would write a missing workflow to',
    via: 'statEvidence',
  },
  {
    site: `${SRC}/commands/doctor.ts:run`,
    call: 'existsSync',
    count: 1,
    reads: 'whether `openspec/` exists at the selected root',
    via: { exempt: 'the precondition for every check, answered as on the floor' },
  },
  // --- commands/init.ts ---
  {
    site: `${SRC}/commands/init.ts:detectState`,
    call: 'existsSync',
    count: 2,
    reads: '`openspec/` and `package.json`, for the repo state (A, B, C)',
    via: { exempt: PROJECT_ROOT },
  },
  {
    site: `${SRC}/commands/init.ts:gateAlreadyPresent`,
    call: 'readManaged',
    count: 1,
    reads: '`mise.toml`, for gate adoption (R13, D10)',
    via: 'readManaged',
  },
  {
    site: `${SRC}/commands/init.ts:isolatedRead`,
    call: 'readFileSync',
    count: 1,
    reads: 'init’s own setup files (`.claude/settings.json`, `mise.toml`)',
    via: {
      exempt:
        'a failure is a failed setup file, recorded here against the file (R12, R13, D10), as PR 6 pinned',
    },
  },
  {
    site: `${SRC}/commands/init.ts:printReceipt`,
    call: 'existsSync',
    count: 1,
    reads: 'whether `mise.toml` exists, for the receipt’s gate hint',
    via: { exempt: `${PROJECT_ROOT}; a receipt line only` },
  },
  {
    site: `${SRC}/commands/init.ts:run`,
    call: 'existsSync',
    count: 3,
    reads:
      '`.git` (receipt), `.claude/settings.json` (the merge, R12) and `openspec/project.md` (receipt)',
    via: {
      exempt:
        'receipt hints, and the settings merge: a hidden settings file reads as absent, so the merge writes and that write fails per file, as on the floor (D13: a write)',
    },
  },
  {
    site: `${SRC}/commands/init.ts:scaffoldGate`,
    call: 'existsSync',
    count: 2,
    reads: 'the gate files and `mise.toml`',
    via: { exempt: PROJECT_ROOT },
  },
  {
    site: `${SRC}/commands/init.ts:scaffoldGate`,
    call: 'readFileSync',
    count: 2,
    reads: 'the gate templates',
    via: { exempt: CANON },
  },
  // --- commands/update.ts ---
  {
    site: `${SRC}/commands/update.ts:askOnTerminal`,
    call: 'readSync',
    count: 1,
    reads: 'the terminal (file descriptor 0), for the answer to a legacy-move consent question',
    via: { exempt: 'the standard input, never a file: a closed one (`0` bytes) is no consent' },
  },
  {
    site: `${SRC}/commands/update.ts:commandPresence`,
    call: 'readEvidence',
    count: 1,
    reads: 'a markdown command, as evidence of a workflow or a harness',
    via: 'readEvidence',
  },
  {
    site: `${SRC}/commands/update.ts:commandPresence`,
    call: 'statEvidence',
    count: 1,
    reads: 'a frontmatter-less (TOML) command the manifest tracks',
    via: 'statEvidence',
  },
  {
    site: `${SRC}/commands/update.ts:dryRunPlan`,
    call: 'existsSync',
    count: 1,
    reads: 'a sidecar beside a file the plan measured, for its `add` or `update` label',
    via: {
      exempt:
        'the sidecar sits beside a file the plan just read, in a directory it searched; a label only',
    },
  },
  {
    site: `${SRC}/commands/update.ts:generate`,
    call: 'statEvidence',
    count: 1,
    reads: 'a tracked file no longer emitted, before its removal (D13: a removal)',
    via: 'statEvidence',
  },
  {
    site: `${SRC}/commands/update.ts:hasHarnessEvidence`,
    call: 'statEvidence',
    count: 1,
    reads: 'a row’s rules file, as evidence of the harness',
    via: 'statEvidence',
  },
  {
    site: `${SRC}/commands/update.ts:managedPresence`,
    call: 'readEvidence',
    count: 1,
    reads: 'a skill, as evidence of a workflow or a harness',
    via: 'readEvidence',
  },
  {
    site: `${SRC}/commands/update.ts:presentOnDisk`,
    call: 'statManaged',
    count: 1,
    reads: 'the file a write or removal measures (`WriteOpts.measure`)',
    via: 'statManaged',
  },
  {
    site: `${SRC}/commands/update.ts:putBeside`,
    call: 'readManaged',
    count: 1,
    reads: 'the side file a new version would replace, to tell whether cospec wrote its text',
    via: 'readManaged',
  },
  {
    site: `${SRC}/commands/update.ts:removeFrontmatterless`,
    call: 'readFileSync',
    count: 1,
    reads: 'a tracked file before its removal',
    via: { exempt: MEASURED_FIRST },
  },
  {
    site: `${SRC}/commands/update.ts:removeMarkdown`,
    call: 'readFileSync',
    count: 1,
    reads: 'an orphan skill or command before its removal',
    via: { exempt: MEASURED_FIRST },
  },
  {
    site: `${SRC}/commands/update.ts:removeOrphanMarkdown`,
    call: 'readdirSync',
    count: 2,
    reads: 'a sweep base: a skills root or a command folder',
    via: {
      exempt:
        'runs only on a base `statEvidence` just measured, inside `attempt`, which lists its errno (R21 sweeps)',
    },
  },
  {
    site: `${SRC}/commands/update.ts:removeOrphanMarkdown`,
    call: 'statEvidence',
    count: 2,
    reads:
      'a sweep base and each orphan: a hidden one is not measured (D13), but an OpenSpec skill folder a home skills directory hides is the leftover scan’s, told by nothing here',
    via: 'statEvidence',
  },
  {
    site: `${SRC}/commands/update.ts:removeOrphanMarkdown`,
    call: 'statManaged',
    count: 1,
    reads: 'whether a sweep base exists',
    via: 'statManaged',
  },
  {
    site: `${SRC}/commands/update.ts:run`,
    call: 'existsSync',
    count: 2,
    reads: '`openspec/` (the precondition) and the manifest (the receipt’s wording)',
    via: { exempt: 'the run’s precondition and a receipt line, answered as on the floor' },
  },
  {
    site: `${SRC}/commands/update.ts:updateReason`,
    call: 'readManaged',
    count: 1,
    reads: 'a planned file, for the plan’s reason',
    via: 'readManaged',
  },
  {
    site: `${SRC}/commands/update.ts:writeFrontmatterless`,
    call: 'readFileSync',
    count: 1,
    reads: 'a frontmatter-less file before it is rewritten',
    via: { exempt: MEASURED_FIRST },
  },
  {
    site: `${SRC}/commands/update.ts:writeMarkdown`,
    call: 'readFileSync',
    count: 1,
    reads: 'a skill or command before it is rewritten',
    via: { exempt: MEASURED_FIRST },
  },
  // --- core/glob.ts (the shared-root marker’s containment) ---
  {
    site: `${SRC}/core/glob.ts:canonicalizePotentialPath`,
    call: 'lstatSync',
    count: 2,
    reads: 'the shared-root marker’s path and its ancestors',
    via: {
      exempt:
        'the binary’s `assertPathWithin`: a permission failure propagates to `isProjectPath`, which records the marker as unreadable (D6)',
    },
  },
  {
    site: `${SRC}/core/glob.ts:canonicalizePotentialPath`,
    call: 'realPathByName',
    count: 1,
    reads: 'the shared-root marker’s nearest existing ancestor',
    via: {
      exempt:
        'the binary’s `assertPathWithin`: a permission failure propagates to `isProjectPath`, which records the marker as unreadable (D6)',
    },
  },
  // --- core/real-path.ts (hard-link-realpath) ---
  {
    site: `${SRC}/core/real-path.ts:realPathOn`,
    call: 'realpathSync',
    count: 4,
    reads:
      'the path a caller hands `realPathByName`, by the call it made before (`.native`: the runtime’s other form), once for macOS and once for every other system',
    via: { exempt: REAL_PATH_CALLER },
  },
  ...(
    [
      ['byName', 'statSync', 1, 'whether the path reaches a file of several hard links'],
      ['finalTarget', 'lstatSync', 1, 'each link at the end of the path'],
      ['finalTarget', 'readlinkSync', 1, 'each link at the end of the path'],
      ['walk', 'lstatSync', 1, 'each name on the way of a link’s relative text'],
      ['walk', 'readlinkSync', 1, 'each link on the way of a link’s relative text'],
      ['folderRealPath', 'realpathSync', 1, 'the real path of a folder a link is in or leads into'],
      ['folderRealPath', 'lstatSync', 1, 'a folder Bun would not resolve, and its link'],
      ['folderRealPath', 'readlinkSync', 1, 'a folder Bun would not resolve, and its link'],
      ['entryOpenedBy', 'readdirSync', 1, 'the entries of the folder the path leads into'],
      [
        'isFile',
        'lstatSync',
        1,
        'an entry of that folder equal to the name under folding, or each entry where none is, or the runtime’s answer’s name there when no entry is found',
      ],
      [
        'sameFolder',
        'lstatSync',
        2,
        'each name of the folder the runtime named that is spelled otherwise than in the folder the path leads into, and that name there',
      ],
    ] as const
  ).map(([decl, call, count, reads]): Row => ({
    site: `${SRC}/core/real-path.ts:${decl}`,
    call,
    count,
    reads: `${reads}, on macOS, for a file of several hard links whose real path the runtime already answered`,
    via: { exempt: REAL_PATH_CHECK },
  })),
  // --- core/managed-files.ts ---
  {
    site: `${SRC}/core/managed-files.ts:manifestUpToDate`,
    call: 'readFileSync',
    count: 1,
    reads: 'the manifest, to skip a write of the same bytes',
    via: {
      exempt:
        'any failure means "write it", and that write fails with its own error (D5: its swallow is left)',
    },
  },
  {
    site: `${SRC}/core/managed-files.ts:readManifest`,
    call: 'readManaged',
    count: 1,
    reads: 'the manifest (R8, D5)',
    via: 'readManaged',
  },
  // --- core/managed-read.ts: the measuring helpers themselves ---
  {
    site: `${SRC}/core/managed-read.ts:listManaged`,
    call: 'readdirSync',
    count: 1,
    reads: 'a directory',
    via: 'helper',
  },
  {
    site: `${SRC}/core/managed-read.ts:nearestUnsearchable`,
    call: 'accessSync',
    count: 1,
    reads: 'each directory from the root down, for search permission',
    via: 'helper',
  },
  {
    site: `${SRC}/core/managed-read.ts:nearestUnsearchable`,
    call: 'statSync',
    count: 1,
    reads: 'each directory from the root down',
    via: 'helper',
  },
  {
    site: `${SRC}/core/managed-read.ts:passesExistenceTest`,
    call: 'statSync',
    count: 1,
    reads: 'the file an existence test stands in for',
    via: 'helper',
  },
  {
    site: `${SRC}/core/managed-read.ts:readEvidence`,
    call: 'nearestUnsearchable',
    count: 1,
    reads: 'the directory that hides an evidence file',
    via: 'nearestUnsearchable',
  },
  {
    site: `${SRC}/core/managed-read.ts:readEvidence`,
    call: 'readManaged',
    count: 1,
    reads: 'an evidence file',
    via: 'readManaged',
  },
  {
    site: `${SRC}/core/managed-read.ts:readManaged`,
    call: 'readFileSync',
    count: 1,
    reads: 'a managed file',
    via: 'helper',
  },
  {
    site: `${SRC}/core/managed-read.ts:readManagedBytes`,
    call: 'readFileSync',
    count: 1,
    reads: 'a managed file, as bytes',
    via: 'helper',
  },
  {
    site: `${SRC}/core/managed-read.ts:readManagedText`,
    call: 'readManaged',
    count: 1,
    reads: 'a managed file',
    via: 'readManaged',
  },
  {
    site: `${SRC}/core/managed-read.ts:statEvidence`,
    call: 'statManaged',
    count: 1,
    reads: 'an evidence path',
    via: 'statManaged',
  },
  {
    site: `${SRC}/core/managed-read.ts:statManaged`,
    call: 'statSync',
    count: 1,
    reads: 'a managed path',
    via: 'helper',
  },
  {
    site: `${SRC}/core/managed-read.ts:unmeasuredAt`,
    call: 'nearestUnsearchable',
    count: 1,
    reads: 'the directory that hides a path',
    via: 'nearestUnsearchable',
  },
  {
    site: `${SRC}/core/managed-read.ts:unsearchableFailure`,
    call: 'nearestUnsearchable',
    count: 1,
    reads: 'the directory that hides a file canon names',
    via: 'nearestUnsearchable',
  },
  {
    site: `${SRC}/core/managed-read.ts:unsearchableFailure`,
    call: 'statManaged',
    count: 1,
    reads: 'the file canon names, through that directory',
    via: 'statManaged',
  },
  // --- core/nested-checkout.ts ---
  {
    site: `${SRC}/core/nested-checkout.ts:isNestedWorktreeRoot`,
    call: 'existsSync',
    count: 1,
    reads: 'a `.git` entry in a directory the walk listed: the nested-worktree boundary',
    via: 'walker',
  },
  // --- core/openspec.ts ---
  {
    site: `${SRC}/core/openspec.ts:manifestVersion`,
    call: 'readFileSync',
    count: 1,
    reads: 'the version in the wrapped OpenSpec package’s `package.json`',
    via: { exempt: 'not a project file: the installed binary’s own manifest' },
  },
  {
    site: `${SRC}/core/openspec.ts:openspecPackageDir`,
    call: 'Bun.resolveSync',
    count: 1,
    reads: 'the wrapped OpenSpec package’s `package.json`, resolved from the install locations',
    via: { exempt: 'not a project file: the installed binary’s own manifest' },
  },
  // --- core/project-config-read.ts ---
  {
    site: `${SRC}/core/project-config-read.ts:readConfigFile`,
    call: 'existsSync',
    count: 1,
    reads: 'the project config',
    via: { exempt: R9 },
  },
  {
    site: `${SRC}/core/project-config-read.ts:readConfigFile`,
    call: 'readFileSync',
    count: 1,
    reads: 'the project config',
    via: { exempt: R9 },
  },
  // --- harness/copilot-cloud.ts ---
  {
    site: `${SRC}/harness/copilot-cloud.ts:assertCreatableFilePath`,
    call: 'statSync',
    count: 1,
    reads: 'the nearest existing ancestor of a cloud file',
    via: {
      exempt:
        'a cloud path guard: its errno is the guard’s failure, listed by `expectedCloudFailure` (R6)',
    },
  },
  {
    site: `${SRC}/harness/copilot-cloud.ts:assertMissingOrRegularFile`,
    call: 'statSync',
    count: 1,
    reads: 'a cloud file',
    via: {
      exempt:
        'a cloud path guard: its errno is the guard’s failure, listed by `expectedCloudFailure` (R6)',
    },
  },
  {
    site: `${SRC}/harness/copilot-cloud.ts:classifyCloudFile`,
    call: 'existsSync',
    count: 1,
    reads: 'a path that is not one of the two cloud files',
    via: {
      exempt:
        'every caller passes a cloud path; any other path is only ever "foreign" or "absent", never read, written or removed',
    },
  },
  {
    site: `${SRC}/harness/copilot-cloud.ts:classifyCloudFile`,
    call: 'readManaged',
    count: 1,
    reads: 'a cloud file (R6)',
    via: 'readManaged',
  },
  {
    site: `${SRC}/harness/copilot-cloud.ts:classifyCloudFile`,
    call: 'statManaged',
    count: 1,
    reads: 'a cloud file’s existence (R6)',
    via: 'statManaged',
  },
  {
    site: `${SRC}/harness/copilot-cloud.ts:classifyCopilotAgentReconciliation`,
    call: 'existsSync',
    count: 1,
    reads: '`.github/agents/cospec.md`, the alternate agent profile',
    via: {
      exempt:
        'a hidden alternate reads as absent, so the run writes the agent file in the same directory and that write fails per file, as on the floor (D13: a write)',
    },
  },
  {
    site: `${SRC}/harness/copilot-cloud.ts:copilotAgentFrontmatter`,
    call: 'readFileSync',
    count: 1,
    reads: 'the agent template',
    via: { exempt: CANON },
  },
  {
    site: `${SRC}/harness/copilot-cloud.ts:copilotSetupStepsContent`,
    call: 'readFileSync',
    count: 1,
    reads: 'the setup-steps template',
    via: { exempt: CANON },
  },
  {
    site: `${SRC}/harness/copilot-cloud.ts:persistCopilotCloudOptIn`,
    call: 'readManaged',
    count: 1,
    reads: '`openspec/config.yaml`, before the opt-in is saved (R9, D7)',
    via: 'readManaged',
  },
  {
    site: `${SRC}/harness/copilot-cloud.ts:readCopilotCloudOptIn`,
    call: 'readManaged',
    count: 1,
    reads: '`openspec/config.yaml`, for the opt-in (R9, D7)',
    via: 'readManaged',
  },
  {
    site: `${SRC}/harness/copilot-cloud.ts:resolveConfigFilePath`,
    call: 'existsSync',
    count: 1,
    reads: 'which project config file exists',
    via: { exempt: R9 },
  },
  // --- harness/home-root.ts ---
  {
    site: `${SRC}/harness/home-root.ts:hasHomeSkillEvidence`,
    call: 'readEvidence',
    count: 1,
    reads: 'a home skill, as evidence of a home-scoped row (R5)',
    via: 'readEvidence',
  },
  // --- harness/legacy-config-blocks.ts ---
  {
    site: `${SRC}/harness/legacy-config-blocks.ts:findLegacyConfigBlocks`,
    call: 'realpathSync',
    count: 1,
    reads: 'the project root',
    via: { exempt: ROOT_REAL },
  },
  {
    site: `${SRC}/harness/legacy-config-blocks.ts:findLegacyConfigBlocks`,
    call: 'statSync',
    count: 1,
    reads:
      'a root config file (`CLAUDE.md`, ...): absent skipped; a loop listed, any other errno a stop',
    via: { exempt: `${PROJECT_ROOT}; ${DESIGN_U}` },
  },
  {
    site: `${SRC}/harness/legacy-config-blocks.ts:findLegacyConfigBlocks`,
    call: 'readFileSync',
    count: 1,
    reads: 'a root config file found regular and inside: a listed failure (R16)',
    via: { exempt: DESIGN_U },
  },
  ...(['lstatSync', 'statSync'] as const).map((call): Row => ({
    site: `${SRC}/harness/legacy-config-blocks.ts:configFileNames`,
    call,
    count: 1,
    reads: 'the root config files the scan found blocks in, grouped by the file they name',
    via: {
      exempt:
        'an errno keeps a name alone (`probe`), which only keeps a block from being judged hard-linked; any other error propagates',
    },
  })),
  // --- harness/legacy-skills.ts ---
  {
    site: `${SRC}/harness/legacy-skills.ts:migrateLegacySkills`,
    call: 'listManaged',
    count: 1,
    reads: '`.codex/skills` (R10)',
    via: 'listManaged',
  },
  {
    site: `${SRC}/harness/legacy-skills.ts:migrateLegacySkills`,
    call: 'readEvidence',
    count: 1,
    reads: 'a `.codex/skills` copy (R10): a hidden one is not measured (D13)',
    via: 'readEvidence',
  },
  {
    site: `${SRC}/harness/legacy-skills.ts:migrateLegacySkills`,
    call: 'statEvidence',
    count: 1,
    reads: '`.codex/skills` itself: hidden, not measured (D13)',
    via: 'statEvidence',
  },
  {
    site: `${SRC}/harness/legacy-skills.ts:moveLegacyToolRoots`,
    call: 'statEvidence',
    count: 1,
    reads: 'a legacy tool root (R11): hidden, not measured (D13)',
    via: 'statEvidence',
  },
  {
    site: `${SRC}/harness/legacy-skills.ts:moveOne`,
    call: 'readManagedBytes',
    count: 2,
    reads:
      'a legacy file and its destination, to tell the same file from a different one by their bytes (R11, D9; edit-aware-leftover-cleanup R2)',
    via: 'readManagedBytes',
  },
  {
    site: `${SRC}/harness/legacy-skills.ts:moveOne`,
    call: 'statEvidence',
    count: 2,
    reads:
      'a legacy file (hidden: not measured, D13) and its destination (hidden: the move is a write and fails per file)',
    via: 'statEvidence',
  },
  {
    site: `${SRC}/harness/legacy-skills.ts:rmdirIfEmpty`,
    call: 'existsSync',
    count: 1,
    reads: 'a legacy folder a file was just removed or moved out of',
    via: { exempt: CLEANUP },
  },
  {
    site: `${SRC}/harness/legacy-skills.ts:rmdirIfEmpty`,
    call: 'readdirSync',
    count: 1,
    reads: 'a legacy folder a file was just removed or moved out of',
    via: { exempt: CLEANUP },
  },
  {
    site: `${SRC}/harness/legacy-skills.ts:rmdirIfEmpty`,
    call: 'lstatSync',
    count: 1,
    reads:
      'whether that emptied folder is a link, which is no folder to remove (codex-link-self-delete)',
    via: { exempt: CLEANUP },
  },
  {
    site: `${SRC}/harness/legacy-skills.ts:samePath`,
    call: 'existsSync',
    count: 2,
    reads: 'a legacy file `statEvidence` just found, and its destination',
    via: {
      exempt:
        'the binary’s linked-root check, asked before either file is read: a destination that is not there is not the same file, as on the floor',
    },
  },
  ...(['realPathByName', 'realpathSync'] as const).map((call): Row => ({
    site: `${SRC}/harness/legacy-skills.ts:realPathOf`,
    call,
    count: 1,
    reads:
      'the real path of a legacy file and of its destination, both found to exist (`realPathByName`), or the folder of one whose real path the platform would not take (`realpathSync`)',
    via: {
      exempt:
        'a permission failure (macOS cannot take the real path of a mode 000 file) is answered from the folder’s real path and the leaf’s own link, so both platforms agree (D12); anything else propagates as on the floor',
    },
  })),
  ...(['lstatSync', 'readlinkSync'] as const).map((call): Row => ({
    site: `${SRC}/harness/legacy-skills.ts:realPathOf`,
    call,
    count: 1,
    reads: 'a leaf whose real path the platform would not take: is it a link, and where to',
    via: {
      exempt:
        'reached only for a file found to exist whose real path failed for a permission: an `lstat` and a `readlink` need none on the file itself',
    },
  })),
  {
    site: `${SRC}/harness/legacy-skills.ts:fileIdentity`,
    call: 'statSync',
    count: 1,
    reads:
      'a legacy copy and its replacement, or a path a removal would take and each file this run generated: which file each resolves to (codex-link-self-delete)',
    via: {
      exempt:
        'it only tells one file under two names from two files: where the system cannot say (any errno), nothing is known to be the same file, and the caller goes on to the measured read it always made, which meets the errno as before',
    },
  },
  {
    site: `${SRC}/harness/legacy-skills.ts:linkedReplacement`,
    call: 'lstatSync',
    count: 2,
    reads: 'a legacy copy and the copy at its destination, both read this run',
    via: {
      exempt:
        'runs only on two files `moveOne` just read, or the deleter just kept: a destination gone since is not a link',
    },
  },
  // --- harness/global-prompts.ts, harness/leftover-classify.ts (edit-aware-leftover-cleanup) ---
  {
    site: `${SRC}/harness/global-prompts.ts:findGlobalPromptLeftovers`,
    call: 'lstatSync',
    count: 1,
    reads: 'a Codex global prompt, by name (R20)',
    via: {
      exempt: `a prompts folder it cannot search, or a loop, hides nothing ever listed and is passed over; ${DESIGN_U}`,
    },
  },
  {
    site: `${SRC}/harness/leftover-classify.ts:classifyLeftovers`,
    call: 'readFileSync',
    count: 1,
    reads: 'a global prompt’s bytes: one it cannot read is kept as `unreadable`',
    via: { exempt: DESIGN_U },
  },
  {
    site: `${SRC}/harness/leftover-classify.ts:homeSkillFiles`,
    call: 'existsSync',
    count: 1,
    reads: 'a selected home row’s skills folder',
    via: {
      exempt: `the floor’s existence gate: a folder it cannot look at was passed over, and still is; ${DESIGN_U}`,
    },
  },
  ...(['lstatSync', 'readdirSync', 'readFileSync'] as const).map((call): Row => ({
    site: `${SRC}/harness/leftover-classify.ts:homeSkillFiles`,
    call,
    count: 1,
    reads:
      'the home skills folder and each skill in it (R17): a folder at one of OpenSpec’s names it cannot search is kept as `unreadable`',
    via: { exempt: DESIGN_U },
  })),
  {
    site: `${SRC}/harness/leftover-classify.ts:leftoverScanFiles`,
    call: 'walkProjectFiles',
    count: 2,
    reads:
      'the scan roots, the legacy command roots, `.agents/skills` and the released paths’ roots',
    via: 'walkProjectFiles',
  },
  {
    site: `${SRC}/harness/leftover-classify.ts:scanned`,
    call: 'readFileSync',
    count: 1,
    reads: 'a leftover candidate the walk listed (R14)',
    via: { exempt: DESIGN_U },
  },
  {
    site: `${SRC}/harness/leftover-classify.ts:probeAgentsFile`,
    call: 'lstatSync',
    count: 1,
    reads: '`openspec/AGENTS.md` (R15)',
    via: { exempt: DESIGN_U },
  },
  {
    site: `${SRC}/harness/leftover-classify.ts:probeAgentsFile`,
    call: 'realpathSync',
    count: 1,
    reads: 'the project root',
    via: { exempt: ROOT_REAL },
  },
  {
    site: `${SRC}/harness/leftover-classify.ts:firstLinkOn`,
    call: 'lstatSync',
    count: 1,
    reads:
      'each segment of a legacy-move destination path (`legacyLink`, both directions through `legacyMoveDestinations` and `legacyMoveSources`), of a leftover the scan read: is it a link',
    via: {
      exempt: `absent means no link; a loop or a permission makes \`legacyLink\` answer \`unresolved\`, which the scan keeps as \`unreadable\` with that error (${DESIGN_U}), and the deleter's re-check (\`linkLeadingHere\`) throws it into its one error table (${DELETER}); any other errno propagates`,
    },
  },
  {
    site: `${SRC}/harness/leftover-classify.ts:resolvedOrMissing`,
    call: 'realPathByName',
    count: 1,
    reads:
      'a leftover the scan read and its legacy-move destination, once a link is on the destination path (`legacyLink`)',
    via: {
      exempt: `absent (a dangling link) means no link leads here; a loop or a permission makes \`legacyLink\` answer \`unresolved\`, kept as \`unreadable\` by the scan (${DESIGN_U}) and decided by the deleter's one error table on its re-check (${DELETER}); any other errno propagates`,
    },
  },
  ...(['lstatSync', 'readdirSync'] as const).map((call): Row => ({
    site: `${SRC}/harness/leftover-classify.ts:sharedSkillEntriesOnDisk`,
    call,
    count: 1,
    reads: '`.agents/skills` and each `openspec-*` skill path in it, for the marker’s verdict',
    via: {
      exempt:
        'runs only after the walk listed `.agents/skills` and read the marker this run; a skill path it cannot look at counts as a skill left, so the marker is kept, never removed on a guess',
    },
  })),
  // --- harness/leftover-remove.ts: the one deleter (edit-aware-leftover-cleanup design R) ---
  {
    site: `${SRC}/harness/leftover-remove.ts:containProject`,
    call: 'realpathSync',
    count: 1,
    reads: 'the project root',
    via: { exempt: ROOT_REAL },
  },
  ...(
    [
      ['dropLegacyCopy', 'lstatSync', 3],
      ['readHandle', 'fstatSync', 1],
      ['readHandle', 'openSync', 1],
      ['readHandle', 'readFileSync', 1],
      ['removeLeftover', 'lstatSync', 2],
      ['sharedSkillsLeft', 'lstatSync', 1],
      ['sharedSkillsLeft', 'readdirSync', 1],
      ['stripReleasedBlock', 'fstatSync', 1],
      ['stripReleasedBlock', 'openSync', 1],
      ['stripReleasedBlock', 'statSync', 1],
    ] as const
  ).map(([fn, call, count]): Row => ({
    site: `${SRC}/harness/leftover-remove.ts:${fn}`,
    call,
    count,
    reads:
      'a leftover (or a legacy copy and its replacement) right before it is deleted or stripped',
    via: { exempt: DELETER },
  })),
  {
    site: `${SRC}/harness/leftover-remove.ts:pruneLeftoverDirs`,
    call: 'lstatSync',
    count: 1,
    reads: 'a folder a deleted leftover sat in',
    via: {
      exempt:
        'an empty-folder cleanup after the deleter removed a file: absent or a loop passes, a permission or path type is listed (`isolatedWriteFailure`), anything else propagates (edit-aware-leftover-cleanup design R4)',
    },
  },
  ...(
    [
      ['realPathByName', 1],
      ['realpathSync', 2],
    ] as const
  ).map(([call, count]): Row => ({
    site: `${SRC}/harness/leftover-remove.ts:pruneLeftoverDirs`,
    call,
    count,
    reads:
      'the project root and a folder the prune would remove, to tell whether a kept link leads into it (`realpathSync`); where each kept `link-target` link leads (`keptLinks`, `realPathByName`)',
    via: {
      exempt: `the root: ${ROOT_REAL}; the rest are the prune's own guard after the deleter removed a file (edit-aware-leftover-cleanup design R4): a kept link that is absent, loops or cannot be resolved for a permission guards nothing, a folder that loops or cannot be resolved for a permission is kept (never removed on a guess), a missing one is passed over, and any other errno propagates`,
    },
  })),
  // --- harness/render.ts ---
  {
    site: `${SRC}/harness/render.ts:readWorkflowManifest`,
    call: 'readFileSync',
    count: 1,
    reads: 'the workflow manifest',
    via: { exempt: CANON },
  },
  {
    site: `${SRC}/harness/render.ts:renderHarnessFiles`,
    call: 'readFileSync',
    count: 2,
    reads: 'workflow bodies and fragments',
    via: { exempt: CANON },
  },
  // --- harness/scan-walk.ts ---
  {
    site: `${SRC}/harness/scan-walk.ts:assertInsideProject`,
    call: 'realpathSync',
    count: 1,
    reads: 'the project root',
    via: { exempt: ROOT_REAL },
  },
  {
    site: `${SRC}/harness/scan-walk.ts:isInsideNestedCheckout`,
    call: 'realPathByName',
    count: 1,
    reads: 'a path the walk or a removal already found',
    via: {
      exempt:
        'one that does not resolve is not reported: existence and containment are decided before it',
    },
  },
  {
    site: `${SRC}/harness/scan-walk.ts:keepIfUnreadable`,
    call: 'readFileSync',
    count: 1,
    reads:
      'a root config file or `openspec/AGENTS.md` whose real path macOS would not take (R15, R16): one it cannot read is kept as `unreadable`',
    via: { exempt: DESIGN_U },
  },
  {
    site: `${SRC}/harness/scan-walk.ts:isOutsideProject`,
    call: 'realPathByName',
    count: 1,
    reads: 'a path to judge',
    via: { exempt: CONTAINMENT },
  },
  {
    site: `${SRC}/harness/scan-walk.ts:probeExisting`,
    call: 'accessSync',
    count: 1,
    reads: 'an entry a write would replace or a removal unlink',
    via: { exempt: PROBE },
  },
  {
    site: `${SRC}/harness/scan-walk.ts:probeExisting`,
    call: 'lstatSync',
    count: 1,
    reads: 'an entry a write would replace or a removal unlink',
    via: { exempt: PROBE },
  },
  {
    site: `${SRC}/harness/scan-walk.ts:probeRemove`,
    call: 'accessSync',
    count: 1,
    reads: 'the folder of a file a removal would unlink',
    via: { exempt: PROBE },
  },
  ...(['accessSync', 'existsSync', 'statSync'] as const).map((call): Row => ({
    site: `${SRC}/harness/scan-walk.ts:probeWrite`,
    call,
    count: 1,
    reads: 'the nearest existing ancestor of a file a write would create',
    via: { exempt: PROBE },
  })),
  ...(['lstatSync', 'realpathSync'] as const).map((call): Row => ({
    site: `${SRC}/harness/scan-walk.ts:reachesWithoutLink`,
    call,
    count: 1,
    reads: 'each component of `openspec/AGENTS.md` (R15)',
    via: {
      exempt:
        'the binary’s `reachesWithoutLink`: a permission failure propagates to `probeAgentsFile`, which records it, as on the floor',
    },
  })),
  {
    site: `${SRC}/harness/scan-walk.ts:placementOf`,
    call: 'realpathSync',
    count: 1,
    reads: 'the project root',
    via: { exempt: ROOT_REAL },
  },
  ...(['lstatSync', 'realPathByName'] as const).map((call): Row => ({
    site: `${SRC}/harness/scan-walk.ts:resolveTarget`,
    call,
    count: 1,
    reads: 'a write or removal target and its ancestors',
    via: {
      exempt:
        'containment of a write: it walks up past a missing or unsearchable path, and the write that follows fails with its own error (PR 6)',
    },
  })),
  {
    site: `${SRC}/harness/scan-walk.ts:walkProjectFiles`,
    call: 'nearestUnsearchable',
    count: 1,
    reads: 'the directory that hides a scan root',
    via: 'nearestUnsearchable',
  },
  ...(['readdirSync', 'realpathSync', 'statSync'] as const).map((call): Row => ({
    site: `${SRC}/harness/scan-walk.ts:walkProjectFiles`,
    call,
    count: 1,
    reads: 'the scan roots and every directory below them',
    via: 'walker',
  })),
  // --- harness/shared-root.ts ---
  {
    site: `${SRC}/harness/shared-root.ts:availableHarnesses`,
    call: 'existsSync',
    count: 1,
    reads: 'each row’s detection paths, for init’s auto-selection',
    via: {
      exempt:
        'the binary’s `getAvailableTools` existence test: a hidden detection path is no evidence (D13 detection, cells `A`), and no manifest names it, so nothing is told',
    },
  },
  {
    site: `${SRC}/harness/shared-root.ts:projectFileExists`,
    call: 'statManaged',
    count: 1,
    reads: 'a shared-root evidence path',
    via: 'statManaged',
  },
  {
    site: `${SRC}/harness/shared-root.ts:readSharedSkillTarget`,
    call: 'nearestUnsearchable',
    count: 2,
    reads: 'the directory that hides the shared-root marker',
    via: 'nearestUnsearchable',
  },
  {
    site: `${SRC}/harness/shared-root.ts:readSharedSkillTarget`,
    call: 'readManaged',
    count: 1,
    reads: 'the shared-root marker (R4, D6)',
    via: 'readManaged',
  },
]

/** The files whose definitions are the measuring paths, so a raw read there is the path itself. */
const HELPER_FILES = new Set([`${SRC}/core/managed-read.ts`])
const WALKER_SITES = new Set([
  `${SRC}/harness/scan-walk.ts:walkProjectFiles`,
  `${SRC}/core/nested-checkout.ts:isNestedWorktreeRoot`,
])

const key = (s: Site): string => `${s.site} ${s.call} x${s.count}`

/** What a scan of `root` says beyond the rows: reads with no row, rows with no read, and the rest. */
function verdict(root: string): {
  unlisted: string[]
  gone: string[]
  problems: string[]
  stale: string[]
} {
  const scan = scanTree(root)
  const found = scan.sites.map(key)
  const rows = new Set(ROWS.map(key))
  return {
    unlisted: found.filter((k) => !rows.has(k)),
    gone: [...rows].filter((k) => !found.includes(k)),
    problems: scan.problems,
    stale: scan.stale,
  }
}

/** A copy of `apps/cli/src` in a fresh temporary directory, to change without touching the tree. */
function copyOfTree(): string {
  const copy = mkdtempSync(join(tmpdir(), 'cospec-read-inventory-'))
  dirs.push(copy)
  cpSync(join(REPO, SRC), join(copy, SRC), {
    recursive: true,
    filter: (src) => !src.includes(`${SRC}/vendor`),
  })
  return copy
}

describe('every read on a generate, init, update or doctor path is classified', () => {
  test('the read sites in scope are exactly the rows', () => {
    const found = readSites(REPO).map(key)
    const rows = ROWS.map(key).toSorted()
    // A read with no row, and a row whose read is gone, each fail by name.
    expect(found.filter((k) => !rows.includes(k))).toEqual([])
    expect(rows.filter((k) => !found.includes(k))).toEqual([])
  })

  test('the scanner counts every read it meets, and every module out of scope is on the graph', () => {
    const scan = scanTree(REPO)
    // An import form it cannot follow, or a read used other than as a call it counts.
    expect(scan.problems).toEqual([])
    // An entry naming a module the graph no longer reaches, or one that no longer touches the disk.
    expect(scan.stale).toEqual([])
  })

  test('each row names what it reads and a measuring path, or the reason it needs none', () => {
    const measuring = new Set<string>(MEASURING)
    for (const row of ROWS) {
      expect(row.reads.length, row.site).toBeGreaterThan(0)
      const via = row.via
      if (typeof via === 'object') {
        expect(via.exempt.length, `${row.site} ${row.call}`).toBeGreaterThan(20)
        continue
      }
      if (measuring.has(row.call)) {
        // A call of a measuring helper goes through that helper: nothing else can be claimed.
        expect(via as string, `${row.site} ${row.call}`).toBe(row.call)
      } else if (via === 'helper') {
        expect(HELPER_FILES.has(row.site.slice(0, row.site.lastIndexOf(':'))), row.site).toBe(true)
      } else {
        // A raw read claims the walker only inside the walker itself.
        expect(via, `${row.site} ${row.call}`).toBe('walker')
        expect(WALKER_SITES.has(row.site), row.site).toBe(true)
      }
    }
  })

  test('no row is listed twice', () => {
    const keys = ROWS.map((r) => `${r.site} ${r.call}`)
    expect(keys.length).toBe(new Set(keys).size)
  })

  test('a read added to a copy of the tree is found, a new harness module included, and so is a removed one', () => {
    const copy = copyOfTree()
    expect(readSites(copy).map(key)).toEqual(readSites(REPO).map(key))
    // A module a later change adds under harness/.
    writeFileSync(
      join(copy, SRC, 'harness/later-classifier.ts'),
      "import { existsSync, readFileSync as read } from 'node:fs'\n" +
        "import * as fs from 'node:fs'\n" +
        "import { readManaged } from '../core/managed-read.ts'\n" +
        'export function classify(path: string): string {\n' +
        "  if (!existsSync(path)) return 'absent'\n" +
        '  fs.lstatSync(path)\n' +
        '  readManaged(path)\n' +
        "  return read(path, 'utf8')\n" +
        '}\n' +
        '// existsSync(path) in a comment is not a read\n' +
        "export const note = 'call existsSync() first'\n",
    )
    // A second read in a function that already has a row changes its count.
    const update = join(copy, SRC, 'commands/update.ts')
    const text = readFileSync(update, 'utf8')
    const at = text.indexOf('function presentOnDisk(')
    expect(at).toBeGreaterThan(-1)
    const body = text.indexOf('{', at) + 1
    writeFileSync(update, `${text.slice(0, body)}\n  statManaged(abspath)${text.slice(body)}`)
    // A row whose read is gone: the evidence read of the migration, removed.
    const legacy = join(copy, SRC, 'harness/legacy-skills.ts')
    writeFileSync(
      legacy,
      readFileSync(legacy, 'utf8').replace('readEvidence(cwd, abspath', 'unknownRead(cwd, abspath'),
    )
    const found = readSites(copy)
    const rows = new Set(ROWS.map(key))
    const added = found.map(key).filter((k) => !rows.has(k))
    expect(added).toContain(`${SRC}/harness/later-classifier.ts:classify existsSync x1`)
    expect(added).toContain(`${SRC}/harness/later-classifier.ts:classify lstatSync x1`)
    expect(added).toContain(`${SRC}/harness/later-classifier.ts:classify readFileSync x1`)
    expect(added).toContain(`${SRC}/harness/later-classifier.ts:classify readManaged x1`)
    expect(added).toContain(`${SRC}/commands/update.ts:presentOnDisk statManaged x2`)
    // The comment and the string are no reads.
    expect(added.filter((k) => k.includes('later-classifier.ts')).length).toBe(4)
    const gone = [...rows].filter((k) => !found.map(key).includes(k))
    expect(gone).toContain(`${SRC}/harness/legacy-skills.ts:migrateLegacySkills readEvidence x1`)
    expect(gone).toContain(`${SRC}/commands/update.ts:presentOnDisk statManaged x1`)
  })

  // Each read form a review found the earlier scanner let through (wave 2g), appended to a module of
  // the graph: every one fails the inventory, by a read with no row or by a read it cannot count.
  // The control is the form the earlier scanner already caught.
  const HOME_ROOT = 'harness/home-root.ts'
  const escapes: {
    label: string
    /** What the inventory names for it: a read with no row, or a read it cannot count. */
    finds: string
    files: Record<string, string>
  }[] = [
    {
      label: 'control: a named import under an alias',
      finds: 'home-root.ts:probe1 existsSync x1',
      files: {
        [HOME_ROOT]:
          "import { existsSync as ex9 } from 'node:fs'\n" +
          'export const probe1 = (p: string): boolean => ex9(p)\n',
      },
    },
    {
      label: 'a default import of node:fs',
      finds: 'default of node:fs',
      files: {
        [HOME_ROOT]:
          "import fsd from 'node:fs'\n" +
          'export const probe2 = (p: string): boolean => fsd.existsSync(p)\n',
      },
    },
    {
      label: 'Bun.file',
      finds: 'home-root.ts:probe3 Bun.file x1',
      files: {
        [HOME_ROOT]:
          'export const probe3 = (p: string): Promise<boolean> => Bun.file(p).exists()\n',
      },
    },
    {
      label: 'a read passed as a value',
      finds: 'existsSync used other than as a call',
      files: {
        [HOME_ROOT]:
          "import { existsSync } from 'node:fs'\n" +
          'export const probe4 = (ps: string[]): string[] => ps.filter(existsSync)\n',
      },
    },
    {
      label: 'require of node:fs',
      finds: 'require of node:fs',
      files: {
        [HOME_ROOT]:
          "export const probe5 = (p: string): unknown => require('node:fs').statSync(p)\n",
      },
    },
    {
      label: 'a promises member through a namespace import',
      finds: 'nfs.promises',
      files: {
        [HOME_ROOT]:
          "import * as nfs from 'node:fs'\n" +
          'export const probe6 = (p: string): Promise<string> => nfs.promises.readFile(p, "utf8")\n',
      },
    },
    {
      label: 'a call split across lines',
      finds: 'readFileSync used other than as a call',
      files: {
        [HOME_ROOT]:
          "import { readFileSync } from 'node:fs'\n" +
          'export const probe7 = (p: string): string => readFileSync\n  (p, "utf8")\n',
      },
    },
    {
      label: 'openSync',
      finds: 'home-root.ts:probe8 openSync x1',
      files: {
        [HOME_ROOT]:
          "import { openSync } from 'node:fs'\n" +
          "export const probe8 = (p: string): number => openSync(p, 'r')\n",
      },
    },
    {
      label: 'tinyglobby globSync',
      finds: 'home-root.ts:probe9 globSync x1',
      files: {
        [HOME_ROOT]:
          "import { globSync } from 'tinyglobby'\n" +
          'export const probe9 = (p: string): string[] => globSync([p])\n',
      },
    },
    {
      label: 'a read inside an object-literal method',
      finds: 'home-root.ts:(default export) statSync x2',
      files: {
        [HOME_ROOT]:
          "import { statSync } from 'node:fs'\n" +
          'export default {\n' +
          '  *probe10(p: string) {\n' +
          '    yield statSync(p)\n' +
          '  },\n' +
          '  probe11(p: string) {\n' +
          '    return statSync(p)\n' +
          '  },\n' +
          '}\n',
      },
    },
    {
      label: 'a new core module whose read a harness module calls',
      finds: 'core/probe-helper.ts:probe12 existsSync x1',
      files: {
        'core/probe-helper.ts':
          "import { existsSync } from 'node:fs'\n" +
          'export function probe12(p: string): boolean {\n' +
          '  return existsSync(p)\n' +
          '}\n',
        [HOME_ROOT]:
          "import { probe12 } from '../core/probe-helper.ts'\n" +
          'export const probe13 = (p: string): boolean => probe12(p)\n',
      },
    },
    {
      label: 'process.getBuiltinModule',
      finds: 'process.getBuiltinModule',
      files: {
        [HOME_ROOT]:
          'export const probe14 = (p: string): unknown =>\n' +
          "  process.getBuiltinModule('node:fs').existsSync(p)\n",
      },
    },
    {
      label: 'a dynamic import of node:fs',
      finds: 'dynamic of node:fs',
      files: {
        [HOME_ROOT]:
          'export const probe15 = async (p: string): Promise<boolean> =>\n' +
          "  (await import('node:fs')).existsSync(p)\n",
      },
    },
    {
      label: 'a dynamic import of a computed specifier',
      finds: 'dynamic of a computed specifier',
      files: {
        [HOME_ROOT]:
          'export const probe16 = async (p: string): Promise<boolean> =>\n' +
          "  (await import('node:' + 'fs')).existsSync(p)\n",
      },
    },
    {
      label: 'a named import from bun',
      finds: 'home-root.ts:probe17 file x1',
      files: {
        [HOME_ROOT]:
          "import { file } from 'bun'\n" +
          'export const probe17 = (p: string): Promise<boolean> => file(p).exists()\n',
      },
    },
    {
      label: 'createRequire',
      finds: 'createRequire',
      files: {
        [HOME_ROOT]:
          "import { createRequire } from 'node:module'\n" +
          'export const probe18 = (p: string): unknown =>\n' +
          "  createRequire(import.meta.url)('node:fs').existsSync(p)\n",
      },
    },
    {
      label: 'Bun through globalThis',
      finds: 'home-root.ts:probe19 Bun.file x1',
      files: {
        [HOME_ROOT]:
          'export const probe19 = (p: string): Promise<boolean> => globalThis.Bun.file(p).exists()\n',
      },
    },
    {
      label: 'import.meta.require',
      finds: 'import.meta.require',
      files: {
        [HOME_ROOT]:
          "export const probe20 = (p: string): unknown => import.meta.require('node:fs').existsSync(p)\n",
      },
    },
  ]
  test.each(escapes)('$label fails the inventory', ({ finds, files }) => {
    const copy = copyOfTree()
    expect(verdict(copy)).toEqual({ unlisted: [], gone: [], problems: [], stale: [] })
    for (const [rel, appended] of Object.entries(files)) {
      const path = join(copy, SRC, rel)
      mkdirSync(dirname(path), { recursive: true })
      const before = existsSync(path) ? readFileSync(path, 'utf8') : ''
      writeFileSync(path, `${before}${appended}`)
    }
    const after = verdict(copy)
    const named = [...after.unlisted, ...after.problems]
    expect(
      named.some((n) => n.includes(finds)),
      JSON.stringify(after),
    ).toBe(true)
  })

  test('every module and function the scope names exists, with its reason', () => {
    for (const rel of [...ROOTS, ...Object.keys(OUT_OF_SCOPE), ...Object.keys(PARTIAL_SCOPE)]) {
      expect(existsSync(join(REPO, rel)), rel).toBe(true)
    }
    for (const [file, reason] of Object.entries(OUT_OF_SCOPE)) {
      expect(reason.length, file).toBeGreaterThan(20)
    }
    for (const [file, { only, rest }] of Object.entries(PARTIAL_SCOPE)) {
      expect(rest.length, file).toBeGreaterThan(20)
      const text = readFileSync(join(REPO, file), 'utf8')
      for (const fn of only) expect(text.includes(`function ${fn}(`), `${file}:${fn}`).toBe(true)
    }
  })
})

// Change `hard-link-realpath`: Bun on macOS can answer the real path of a file with several hard
// links with another of its names, so every real path of what may be a file is taken through
// `realPathByName` (`core/real-path.ts`). A real path taken any other way, anywhere under
// `apps/cli/src` (not only on the graph above), is one of these rows: a directory alone, or an
// answer nothing compares, each with the reason.
interface DirectoryRealPath {
  site: string
  call: 'realpathSync' | 'realpath'
  count: number
  /** Why what it resolves is always a directory, or why its answer decides nothing. */
  directoriesOnly: string
}

const DIRECTORY_REAL_PATHS: readonly DirectoryRealPath[] = [
  {
    site: `${SRC}/commands/archive.ts:run`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the folder the change was archived to',
  },
  {
    site: `${SRC}/commands/archive.ts:incompleteTrackedTasks`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the change folder',
  },
  {
    site: `${SRC}/commands/new.ts:cospecSchemaInstalled`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'a schema folder (its `schema.yaml` goes through `realPathByName`)',
  },
  {
    site: `${SRC}/core/change-metadata.ts:schemaCandidateDir`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'a schema folder (its `schema.yaml` goes through `realPathByName`)',
  },
  {
    site: `${SRC}/core/completions/install.ts:linkTarget`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the folder holding a link on the way to an rc file',
  },
  {
    site: `${SRC}/core/completions/install.ts:resolveParent`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the folder of the file a dangling rc link leads to',
  },
  {
    site: `${SRC}/core/glob.ts:assertPathWithinAllowingLinkedLeaf`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly:
      'a managed folder (`openspec/`, `changes`, `specs`) that is a link: only whether it resolves is asked, the answer is not kept',
  },
  {
    site: `${SRC}/core/installation.ts:canonical`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the invocation directory',
  },
  {
    site: `${SRC}/core/root.ts:canonicalize`,
    call: 'realpathSync',
    count: 2,
    directoriesOnly: 'the invocation directory and each project root the resolver finds',
  },
  {
    site: `${SRC}/core/scratch-root.ts:linkKey`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the folder holding a link',
  },
  {
    site: `${SRC}/harness/legacy-config-blocks.ts:findLegacyConfigBlocks`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the project root',
  },
  {
    site: `${SRC}/harness/legacy-skills.ts:realPathOf`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the folder of a file whose own real path the platform would not take',
  },
  {
    site: `${SRC}/harness/leftover-classify.ts:probeAgentsFile`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the project root',
  },
  {
    site: `${SRC}/harness/leftover-remove.ts:containProject`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the project root',
  },
  {
    site: `${SRC}/harness/leftover-remove.ts:pruneLeftoverDirs`,
    call: 'realpathSync',
    count: 2,
    directoriesOnly:
      'the project root, and a folder `lstatSync` just found to be a directory (not a link)',
  },
  {
    site: `${SRC}/harness/scan-walk.ts:assertInsideProject`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the project root',
  },
  {
    site: `${SRC}/harness/scan-walk.ts:placementOf`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the project root',
  },
  {
    site: `${SRC}/harness/scan-walk.ts:reachesWithoutLink`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the project root',
  },
  {
    site: `${SRC}/harness/scan-walk.ts:walkProjectFiles`,
    call: 'realpathSync',
    count: 1,
    directoriesOnly: 'the project root',
  },
]

/** Every real path taken under `apps/cli/src` of `root` other than in the helper, and what the scan could not count. */
function realPathSites(root: string): { sites: string[]; problems: string[] } {
  const sites: string[] = []
  const problems: string[] = []
  for (const file of sourceFiles(root, SRC)) {
    const scan = scanModule(root, file)
    // A `Bun` member the read inventory does not know (`Bun.stdin`) takes no real path unless it
    // says so by name; every other form the scan cannot count could hide one.
    problems.push(
      ...scan.problems.filter((p) => !p.includes(' Bun.') || p.toLowerCase().includes('realpath')),
    )
    if (file === REAL_PATH_MODULE) continue
    for (const [k, count] of scan.calls) {
      const [decl, call] = k.split('\0') as [string, string]
      if (call === 'realpathSync' || call === 'realpath')
        sites.push(`${file}:${decl} ${call} x${count}`)
    }
  }
  return { sites: sites.toSorted(), problems }
}

const directoryKey = (r: DirectoryRealPath): string => `${r.site} ${r.call} x${r.count}`

describe('every real path of what may be a file is taken through `realPathByName`', () => {
  test('the real paths taken any other way are exactly the directory rows', () => {
    const { sites, problems } = realPathSites(REPO)
    expect(problems).toEqual([])
    expect(sites).toEqual(DIRECTORY_REAL_PATHS.map(directoryKey).toSorted())
    for (const row of DIRECTORY_REAL_PATHS) {
      expect(row.directoriesOnly.length, row.site).toBeGreaterThan(10)
    }
  })

  test('a real path added anywhere under src, through `fs.promises` or through `realPathOn`, fails it', () => {
    const copy = copyOfTree()
    const added: [string, string, string][] = [
      [
        'core/kebab-id.ts',
        "\nimport { realpathSync as rp } from 'node:fs'\nexport function addedRealPath(p: string): string {\n  return rp.native(p)\n}\n",
        'core/kebab-id.ts:addedRealPath realpathSync x1',
      ],
      [
        'commands/view.ts',
        "\nimport { realpath } from 'node:fs/promises'\nexport async function addedAsync(p: string): Promise<string> {\n  return realpath(p)\n}\n",
        'commands/view.ts:addedAsync realpath x1',
      ],
      [
        'harness/render.ts',
        "\nimport * as fsAll from 'node:fs'\nexport const viaPromises = (p: string) => fsAll.promises.realpath(p)\n",
        'fsAll.promises',
      ],
      // The helper built for another platform is the runtime's bare call on macOS.
      [
        'core/spec-paths.ts',
        "\nimport { realPathOn } from './real-path.ts'\nexport const rawOnMacOS = (p: string): string => realPathOn('linux')(p)\n",
        'import of realPathOn from core/real-path.ts',
      ],
      ['core/spec-paths.ts', '', 'realPathOn used outside core/real-path.ts'],
      [
        'harness/legacy-config-blocks.ts',
        "\nimport * as realPaths from '../core/real-path.ts'\nexport const viaNamespace = (p: string): string => realPaths.realPathOn('linux')(p)\n",
        'namespace import of core/real-path.ts',
      ],
    ]
    for (const [rel, appended] of added) {
      const path = join(copy, SRC, rel)
      writeFileSync(path, `${readFileSync(path, 'utf8')}${appended}`)
    }
    const { sites, problems } = realPathSites(copy)
    for (const [, , finds] of added) {
      expect(
        [...sites, ...problems].some((n) => n.includes(finds)),
        finds,
      ).toBe(true)
    }
  })
})
