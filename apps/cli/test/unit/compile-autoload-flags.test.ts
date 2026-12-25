// Nothing from the invocation directory is auto-loaded by a Bun runtime cospec runs on: a
// compiled binary reads `.env` and `bunfig.toml` from the working directory unless it was built
// with `--no-compile-autoload-*`, and `bun <entry>` reads them, installs an unresolved import
// from the registry its `.npmrc` names and reads its `tsconfig.json`,
// unless started with `--no-env-file --config=<an empty bunfig> --no-install
// --tsconfig-override=<an empty tsconfig>`. These are static scans over the build and release
// scripts, the workflows, every way of running cospec from source and every spawn of Bun in the
// tests, scripts and harnesses, so a new platform target or a new spawn cannot drop the flags
// unnoticed. The behaviour the flags buy is proved by
// `test/contract/no-cwd-autoload.test.ts` and `test/integration/pack-standalone.test.ts`.

import { describe, expect, test } from 'bun:test'
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { BUN_VALUE_FLAGS, THREE_FLAG_DIR, UNISOLATED_BUN_ENV } from '../fixtures/bun-spawn-guard.ts'

const ROOT = resolve(import.meta.dir, '../../../..')
const SELF = 'apps/cli/test/unit/compile-autoload-flags.test.ts'

const COMPILE_FLAGS = [
  '--no-compile-autoload-dotenv',
  '--no-compile-autoload-bunfig',
  '--no-compile-autoload-tsconfig',
  '--no-compile-autoload-package-json',
] as const

/** A full-line comment in shell, YAML, TOML or TypeScript: prose may name `--compile`. */
const COMMENT = /^\s*(#|\/\/|\*|\/\*)/

const withoutComments = (text: string): string =>
  text
    .split('\n')
    .map((line) => (COMMENT.test(line) ? '' : line))
    .join('\n')

/** The `[ ... ]` literal that encloses `index`, or the whole text when none does. */
function enclosingArray(text: string, index: number): string {
  let depth = 0
  let start = -1
  for (let i = index; i >= 0; i--) {
    const c = text[i]
    if (c === ']') depth++
    else if (c === '[') {
      if (depth === 0) {
        start = i
        break
      }
      depth--
    }
  }
  if (start === -1) return text
  depth = 0
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (c === '[') depth++
    else if (c === ']' && --depth === 0) return text.slice(start, i + 1)
  }
  return text.slice(start)
}

/** The logical command line (backslash continuations joined) that holds `index`. */
function logicalLine(text: string, index: number): string {
  let start = index
  while (start > 0) {
    const prev = text.lastIndexOf('\n', start - 1)
    if (prev === -1) {
      start = 0
      break
    }
    if (text[prev - 1] === '\\') start = prev
    else {
      start = prev + 1
      break
    }
  }
  let end = index
  for (;;) {
    const next = text.indexOf('\n', end)
    if (next === -1) return text.slice(start).replaceAll(/\\\n/g, ' ')
    if (text[next - 1] === '\\') end = next + 1
    else return text.slice(start, next).replaceAll(/\\\n/g, ' ')
  }
}

const COMPILE = /--compile(?![\w-])/g

/** Every `--compile` invocation in `text` (comments ignored), as the command that carries it. */
function compileInvocations(file: string, text: string): string[] {
  const code = withoutComments(text)
  const typescript = /\.[cm]?[jt]s$/.test(file)
  return [...code.matchAll(COMPILE)].map((m) =>
    typescript ? enclosingArray(code, m.index) : logicalLine(code, m.index),
  )
}

/** The flags `invocation` leaves out. */
const missingFlags = (invocation: string): string[] =>
  COMPILE_FLAGS.filter((flag) => !invocation.includes(flag))

/** The files a compile invocation could live in, relative to the repository root. */
const COMPILE_SOURCES = [
  '.github/**/*.yml',
  'mise.toml',
  'apps/*/mise.toml',
  'packages/*/mise.toml',
  'e2e/mise.toml',
  'package.json',
  'apps/*/package.json',
  'packages/*/package.json',
  'flake.nix',
  'nix/**/*.nix',
  'scripts/**/*',
  'apps/cli/test/**/*.ts',
  'packages/*/src/**/*.ts',
  'e2e/**/*.ts',
]

function sourceFiles(globs: readonly string[]): string[] {
  const files = new Set<string>()
  for (const pattern of globs)
    for (const file of new Bun.Glob(pattern).scanSync({ cwd: ROOT, dot: true }))
      if (!file.includes('node_modules/') && file !== SELF) files.add(file)
  return [...files].toSorted()
}

const read = (file: string): string => readFileSync(resolve(ROOT, file), 'utf8')

describe('the scan itself', () => {
  const all = COMPILE_FLAGS.join(' ')

  test('a shell command with every flag passes', () => {
    const text = `bun build --compile --target="$T" ${all} src/index.ts --outfile "$OUT"\n`
    const found = compileInvocations('release.yml', text)
    expect(found).toHaveLength(1)
    expect(missingFlags(found[0]!)).toEqual([])
  })

  test('a command missing one flag is reported with that flag, whichever it is', () => {
    for (const dropped of COMPILE_FLAGS) {
      const flags = COMPILE_FLAGS.filter((flag) => flag !== dropped).join(' ')
      const found = compileInvocations('mise.toml', `run = "bun build --compile ${flags} x.ts"\n`)
      expect(found.map(missingFlags)).toEqual([[dropped]])
    }
  })

  test('a continued shell command is one invocation, and the next command is another', () => {
    const text = `bun build --compile \\\n  ${all} \\\n  src/index.ts\nbun build --compile src/other.ts\n`
    expect(compileInvocations('script.sh', text).map(missingFlags)).toEqual([
      [],
      [...COMPILE_FLAGS],
    ])
  })

  test('a TypeScript argv array is one invocation, bounded by its brackets', () => {
    const text = [
      `const a = ['bun', 'build', '--compile', ${COMPILE_FLAGS.map((f) => `'${f}'`).join(', ')}, 'x.ts']`,
      `const b = ['bun', 'build', '--compile', 'y.ts']`,
    ].join('\n')
    expect(compileInvocations('t.ts', text).map(missingFlags)).toEqual([[], [...COMPILE_FLAGS]])
  })

  test('a multi-line argv array with nested brackets is read whole', () => {
    const text = `run(\n  [\n    'bun',\n    '--compile',\n    ...(x ? [] : ['--no-compile-autoload-dotenv']),\n    'y.ts',\n  ],\n  { cwd },\n)\n`
    expect(compileInvocations('t.ts', text).map(missingFlags)).toEqual([
      COMPILE_FLAGS.filter((flag) => flag !== '--no-compile-autoload-dotenv'),
    ])
  })

  test('prose in a comment is not an invocation, and a flag spelling is not --compile', () => {
    const text = `# bun build --compile x.ts\n// \`bun build --compile\`\nbun x --compile-exec-argv y\n`
    expect(compileInvocations('a.sh', text)).toEqual([])
  })
})

describe('every compile invocation carries the four autoload flags', () => {
  const files = sourceFiles(COMPILE_SOURCES)

  test('the scan reaches the invocations that exist', () => {
    const where = new Map(
      files.map((file) => [file, compileInvocations(file, read(file)).length] as const),
    )
    for (const file of [
      '.github/workflows/release.yml',
      'apps/cli/mise.toml',
      'apps/cli/test/fixtures/compiled-binary.ts',
    ])
      expect(where.get(file), file).toBeGreaterThan(0)
  })

  test('none omits one', () => {
    const offenders = files.flatMap((file) =>
      compileInvocations(file, read(file))
        .map((invocation) => ({ file, missing: missingFlags(invocation) }))
        .filter(({ missing }) => missing.length > 0),
    )
    expect(offenders).toEqual([])
  })

  test('release.yml compiles every target through the one flagged command', () => {
    const release = read('.github/workflows/release.yml')
    const invocations = compileInvocations('release.yml', release)
    expect(invocations).toHaveLength(1)
    expect(invocations[0]).toContain('--target="${TARGET}"')
    expect(release).toContain('bun-linux-x64-musl')
    expect(release).toContain('bun-windows-arm64')
  })
})

/** The flags a source run of the entry carries, and the empty files two of them name. */
const RUN_FLAGS = ['--no-env-file', '--config=', '--no-install', '--tsconfig-override=']
const EMPTY_BUNFIG = 'bunfig.empty.toml'
const EMPTY_TSCONFIG = 'tsconfig.empty.json'

/** Whether `file` must name `--tsconfig-override` too: `packages/bench` builds its argv without. */
const needsTsconfig = (file: string): boolean => !file.startsWith(THREE_FLAG_DIR)

/** Each place cospec is started from `apps/cli/src/index.ts`, with the text that must hold the flags. */
function sourceEntrySpawns(file: string): { at: number; text: string }[] {
  const code = withoutComments(read(file))
  return [...code.matchAll(/apps\/cli\/src\/index\.ts/g)].map((m) => ({
    at: m.index,
    // The flags come before the entry on the argv: the 400 characters up to it.
    text: code.slice(Math.max(0, m.index - 400), m.index),
  }))
}

describe('every source run of the entry carries the runtime flags', () => {
  // Every file outside the CLI's own tree that starts cospec from `apps/cli/src/index.ts`.
  const spawners = sourceFiles(['scripts/**/*', 'packages/*/src/**/*.ts', 'e2e/**/*.ts']).filter(
    (file) => sourceEntrySpawns(file).length > 0,
  )

  test('the scan reaches the spawns that exist', () => {
    for (const file of [
      'scripts/generate-self',
      'e2e/eval/agent.ts',
      'e2e/eval/context.ts',
      'packages/bench/src/sandbox.ts',
      'packages/bench/src/complete-timing.ts',
    ])
      expect(spawners, file).toContain(file)
  })

  test('every spawn of the entry names --no-env-file and the empty files', () => {
    for (const file of spawners)
      for (const { text } of sourceEntrySpawns(file)) {
        for (const flag of RUN_FLAGS.slice(0, 3)) expect(text, file).toContain(flag)
        expect(text, file).toContain(EMPTY_BUNFIG)
        if (needsTsconfig(file)) expect(text, file).toContain(EMPTY_TSCONFIG)
      }
  })

  test.each([
    ['mise.toml', 'cospec'],
    ['apps/cli/mise.toml', 'dev'],
  ])('%s: the %s task runs the entry under every flag', (file, task) => {
    const parsed = Bun.TOML.parse(read(file)) as {
      tasks: Record<string, { run: string }>
    }
    const run = parsed.tasks[task]?.run
    expect(run, `${file} has no ${task} task`).toBeDefined()
    for (const flag of RUN_FLAGS) expect(run).toContain(flag)
    expect(run).toContain(EMPTY_BUNFIG)
    expect(run).toContain(EMPTY_TSCONFIG)
    // mise runs a task with the config root as its working directory, so the paths are relative
    // and need no interpolation: nothing in the command depends on where the checkout lives.
    expect(run, `${file}'s ${task} task must not interpolate a path`).not.toContain('{{')
    expect(run, `${file}'s ${task} task must not quote a path`).not.toMatch(/['"]/)
    expect(run).toMatch(/--config=(\.\.\/)*bunfig\.empty\.toml(?=\s)/)
    expect(run).toMatch(/--tsconfig-override=(\.\.\/)*tsconfig\.empty\.json(?=\s)/)
  })

  // The task as mise runs it: the string handed to `sh -c` with the config root as the working
  // directory, here a checkout whose path holds a space, an apostrophe, or both. The entry and
  // the empty bunfig are the repository's, reached by relative path through symlinks.
  test.skipIf(process.platform === 'win32').each([
    ['mise.toml', 'cospec', '', 'sp ace'],
    ['mise.toml', 'cospec', '', "ap'ostrophe"],
    ['mise.toml', 'cospec', '', `it's a "mixed" path`],
    ['apps/cli/mise.toml', 'dev', 'apps/cli', 'sp ace'],
    ['apps/cli/mise.toml', 'dev', 'apps/cli', "ap'ostrophe"],
  ])('%s: the %s task runs from a checkout path named %s', (file, task, root, dirName) => {
    const parsed = Bun.TOML.parse(read(file)) as {
      tasks: Record<string, { run: string }>
    }
    const run = parsed.tasks[task]!.run
    const checkout = join(mkdtempSync(join(tmpdir(), 'cospec-path-')), dirName)
    const configRoot = join(checkout, root)
    mkdirSync(join(checkout, 'apps/cli'), { recursive: true })
    copyFileSync(join(ROOT, EMPTY_BUNFIG), join(checkout, EMPTY_BUNFIG))
    copyFileSync(join(ROOT, EMPTY_TSCONFIG), join(checkout, EMPTY_TSCONFIG))
    symlinkSync(join(ROOT, 'apps/cli/src'), join(checkout, 'apps/cli/src'), 'dir')
    const res = Bun.spawnSync(['sh', '-c', `${run} --version`], { cwd: configRoot })
    expect(new TextDecoder().decode(res.stderr), run).not.toContain('bunfig')
    expect(res.exitCode, new TextDecoder().decode(res.stderr)).toBe(0)
    expect(new TextDecoder().decode(res.stdout).trim().length).toBeGreaterThan(0)
  })

  test('the committed empty bunfig and tsconfig exist at the repository root and configure nothing', () => {
    expect(Bun.TOML.parse(read(EMPTY_BUNFIG))).toEqual({})
    expect(JSON.parse(read(EMPTY_TSCONFIG))).toEqual({})
  })
})

// Every spawn of Bun, whatever its entry is called. A source run of the entry is `bun`, then
// `SOURCE_RUN_FLAGS`, then a path, so the scan looks at the program that starts an argv or a
// command line, not at the name of the entry. It reads the TypeScript under `apps/cli/test`,
// `packages` and `e2e`, and every file under `scripts`. A spawn whose program is Bun must name the
// four flags (three under `packages/bench`) among Bun's own arguments, before the script path, or
// sit in `BUN_SPAWNS` with the reason it needs none and how many such spawns each file holds.
//
// The program is Bun when it is spelled `'bun'`, `process.execPath`, `process.argv0`,
// `Bun.argv[0]`, `process.argv[0]` or `Bun.which('bun')`, with or without a `!`, an `as <type>`,
// a `?? <fallback>` or a template literal around it, or when it is a name assigned from one, in
// the file or exported by another scanned file. A text scan cannot follow everything, and these
// are out of its reach: a command line assembled in a variable and handed to a shell later
// (`exec(cmd)`, `Bun.$` with `${{ raw: cmd }}`), a runtime that is a later element of a shell
// wrapper's argv (`['sh', '-c', '"$@"', 'sh', process.execPath, ...]`), a runtime held in an
// object property (`{ file: process.execPath }`, `[o.program, entry]`) and an argv built by
// mutation (`argv.unshift('bun')`). Under `bun test`, the spawn-time guard
// (`test/fixtures/bun-spawn-guard.ts`) refuses the ones among them that run the entry or the
// wrapped binary through `Bun.spawn` or `node:child_process`; a run through a shell is out of
// reach of both. A `fork` is read as a spawn callee, but its first argument is a script, so only a
// runtime named there is seen: the guard is what refuses a forked entry.

/** The ways a test, script or harness spells the Bun executable as the program of a spawn. */
const RUNTIME_SPELLINGS = [
  "'bun'",
  '"bun"',
  '`bun`',
  'process.execPath',
  'process.argv0',
  'Bun.argv[0]',
  'process.argv[0]',
] as const

/** The quoted spellings, which `Bun.which(...)` takes. */
const QUOTED_BUN = ["'bun'", '"bun"', '`bun`'] as const

/** Node's spelling of a spawn that takes the program and its arguments apart. */
const SPAWN_CALLEES = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork'] as const

/** The arguments before which a shell runs the next string as a command line. */
const SHELL_COMMAND_FLAGS = ['-c', '-lc', '-ec'] as const

/** The words that, straight before `[`, still open an array literal and not an index. */
const BEFORE_LITERAL = ['return', 'yield', 'await', 'default', 'case'] as const

/** A word before `bun` that makes it the command: `exec bun x`, `then bun x`. */
const COMMAND_LEADS = ['exec', 'then', 'do', 'else', 'time', 'nohup', 'command'] as const

/** The longest first element read as a possible runtime: a spelling with a suffix fits. */
const MAX_PROGRAM_LENGTH = 120

const isIdentChar = (c: string | undefined): boolean => c !== undefined && /[\w$]/.test(c)

/** Every index at which `needle` starts in `text`. */
function indexesOf(text: string, needle: string): number[] {
  const found: number[] = []
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length))
    found.push(i)
  return found
}

/** The index of the last character before `index` that is not whitespace, or -1. */
function lastSolid(text: string, index: number): number {
  let i = index - 1
  while (i >= 0 && /\s/.test(text[i]!)) i--
  return i
}

/** The index of the first character from `index` on that is not whitespace. */
function nextSolid(text: string, index: number): number {
  let i = index
  while (i < text.length && /\s/.test(text[i]!)) i++
  return i
}

/** The spelling of the runtime that starts at `index`, if one does. */
function spellingAt(code: string, index: number): string | undefined {
  for (const spelling of RUNTIME_SPELLINGS) {
    if (!code.startsWith(spelling, index)) continue
    if (/^[a-z]/i.test(spelling)) {
      if (isIdentChar(code[index - 1]) || code[index - 1] === '.') continue
      if (isIdentChar(code[index + spelling.length])) continue
    }
    return spelling
  }
  return undefined
}

/**
 * The elements of the bracketed list that opens at `open` (`[` or `(`), split at its own commas
 * and no deeper, with strings and nested brackets kept whole, and the index of its closer.
 */
function splitList(code: string, open: number): { elements: string[]; end: number } {
  const elements: string[] = []
  let depth = 0
  let quote = ''
  let start = open + 1
  const push = (to: number): void => {
    const element = code.slice(start, to).trim()
    if (element !== '') elements.push(element)
  }
  for (let i = open; i < code.length; i++) {
    const c = code[i]!
    if (quote !== '') {
      if (c === '\\') i++
      else if (c === quote) quote = ''
    } else if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '[' || c === '(' || c === '{') depth++
    else if (c === ']' || c === ')' || c === '}') {
      if (--depth === 0) {
        push(i)
        return { elements, end: i }
      }
    } else if (c === ',' && depth === 1) {
      push(i)
      start = i + 1
    }
  }
  push(code.length)
  return { elements, end: code.length }
}

/**
 * The first element of the list that opens at `open`, as written, or `''` when it runs past
 * `MAX_PROGRAM_LENGTH`: an element that long is no spelling of the runtime.
 */
function firstElement(code: string, open: number): string {
  let depth = 0
  let quote = ''
  const limit = Math.min(code.length, open + 1 + MAX_PROGRAM_LENGTH)
  for (let i = open + 1; i < limit; i++) {
    const c = code[i]!
    if (quote !== '') {
      if (c === '\\') i++
      else if (c === quote) quote = ''
    } else if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '[' || c === '(' || c === '{') depth++
    else if (c === ']' || c === ')' || c === '}') {
      if (depth === 0) return code.slice(open + 1, i).trim()
      depth--
    } else if (c === ',' && depth === 0) return code.slice(open + 1, i).trim()
  }
  return ''
}

/**
 * The expressions an element may evaluate to as a program, without the wrapping that leaves the
 * value alone: parentheses, a template literal around one interpolation, `!`, `as <type>`, and
 * each side of `??` or `||`.
 */
function programExpressions(element: string): string[] {
  let text = element.trim()
  if (text.startsWith('(') && text.endsWith(')')) text = text.slice(1, -1).trim()
  if (text.startsWith('`${') && text.endsWith('}`') && !text.includes('${', 3))
    text = text.slice(3, -2).trim()
  return text
    .split('??')
    .flatMap((part) => part.split('||'))
    .map((part) => {
      let expression = part.trim()
      const cast = expression.indexOf(' as ')
      if (cast !== -1) expression = expression.slice(0, cast).trim()
      while (expression.endsWith('!')) expression = expression.slice(0, -1).trim()
      return expression
    })
}

/** The text of a string literal element without its quotes, or the element as written. */
function unquote(element: string): string {
  const first = element[0]
  const quoted = first === "'" || first === '"' || first === '`'
  return (quoted && element.length > 1 && element.endsWith(first) ? element.slice(1, -1) : element)
    .split(/\s+/)
    .join(' ')
}

/** `bun` and the two elements after it (fewer at a spread or the end): what a row is keyed by. */
function headOf(rest: readonly string[]): string {
  const head: string[] = []
  for (const element of rest) {
    head.push(unquote(element).slice(0, 28))
    if (element.startsWith('...') || head.length === 2) break
  }
  return ['bun', ...head].join(' ')
}

/**
 * Whether `text` holds a `flag=` whose value names `file`. The value runs to the first space,
 * quote or comma outside a `${...}`, so `--config=${join(root, 'bunfig.empty.toml')}` is read
 * whole.
 */
function namesFile(text: string, flag: '--config' | '--tsconfig-override', file: string): boolean {
  for (const at of indexesOf(text, `${flag}=`)) {
    let depth = 0
    let end = at + flag.length + 1
    for (; end < text.length; end++) {
      const c = text[end]!
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (depth <= 0 && /[\s'"`,\]]/.test(c)) break
    }
    if (text.slice(at, end).includes(file)) return true
  }
  return false
}

/**
 * The flags of a source run, spelled out or through the helpers that carry them. A `--config=`
 * counts only when it names the empty bunfig, and a `--tsconfig-override=` the empty tsconfig:
 * another file does not count. `file` is where the spawn is written.
 */
function carriesFlags(text: string, file: string): boolean {
  return (
    text.includes('SOURCE_RUN_FLAGS') ||
    text.includes('bunIsolationFlags(') ||
    (text.includes('--no-env-file') &&
      text.includes('--no-install') &&
      namesFile(text, '--config', EMPTY_BUNFIG) &&
      (!needsTsconfig(file) || namesFile(text, '--tsconfig-override', EMPTY_TSCONFIG)))
  )
}

/**
 * Whether the flags sit among Bun's own arguments in `rest` (the argv after the runtime):
 * the flags, a flag's value, `run`, and a spread of the flag helpers or of a flagged argv, up to
 * the first other element, which is the script. After the script they are its arguments.
 */
function flagsBeforeScript(
  file: string,
  rest: readonly string[],
  flaggedArray: (name: string) => boolean = () => false,
): boolean {
  const own: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const element = rest[i]!
    if (element.startsWith('...')) {
      const name = element.slice(3).trim()
      if (name !== 'SOURCE_RUN_FLAGS' && !name.startsWith('bunIsolationFlags(')) {
        if (!flaggedArray(name)) break
      }
      own.push('SOURCE_RUN_FLAGS')
      continue
    }
    const word = unquote(element)
    const previous = i > 0 ? unquote(rest[i - 1]!) : ''
    if (word.startsWith('-') || word === 'run' || BUN_VALUE_FLAGS.has(previous)) own.push(word)
    else break
  }
  return carriesFlags(own.join(' '), file)
}

/** The names an `=` assignment on the text before `index` gives the value that starts there. */
function assignedNames(code: string, index: number, between: (text: string) => boolean): string[] {
  let end = lastSolid(code, index)
  const lineStart = code.lastIndexOf('\n', index - 1) + 1
  let eq = -1
  for (let i = end; i >= lineStart; i--) {
    if (code[i] !== '=') continue
    const before = code[i - 1]
    if (before === '=' || before === '!' || before === '<' || before === '>' || code[i + 1] === '>')
      continue
    eq = i
    break
  }
  if (eq === -1) {
    // `const x =\n  value`: the value is alone on its line and the line before ends with `=`.
    if (code.slice(lineStart, index).trim() !== '') return []
    eq = end
    if (code[eq] !== '=' || code[eq - 1] === '=') return []
  }
  if (!between(code.slice(eq + 1, index))) return []
  const names: string[] = []
  end = lastSolid(code, eq)
  let from = end
  while (from >= 0 && isIdentChar(code[from])) from--
  if (from === end) return []
  names.push(code.slice(from + 1, end + 1))
  // `name: type = value` (a parameter default): the name is before the annotation's colon.
  const colon = lastSolid(code, from + 1)
  if (code[colon] === ':') {
    const nameEnd = lastSolid(code, colon)
    let nameFrom = nameEnd
    while (nameFrom >= 0 && isIdentChar(code[nameFrom])) nameFrom--
    if (nameFrom !== nameEnd) names.push(code.slice(nameFrom + 1, nameEnd + 1))
  }
  return names
}

/** Each name a file assigns a spelling of the runtime to: `const bun = process.execPath`. */
function runtimeNames(code: string, exportedOnly = false): Set<string> {
  const names = new Set<string>()
  for (const spelling of RUNTIME_SPELLINGS)
    for (const index of indexesOf(code, spelling)) {
      if (spellingAt(code, index) !== spelling) continue
      if (exportedOnly) {
        const line = code.slice(code.lastIndexOf('\n', index - 1) + 1, index).trimStart()
        if (!line.startsWith('export const ') && !line.startsWith('export let ')) continue
      }
      // `x = process.execPath`, `x = Bun.which('bun')`, `x = a ?? 'bun'`, never `x = f([bun`.
      for (const name of assignedNames(code, index, (text) => !/[[{]/.test(text))) names.add(name)
    }
  return names
}

/** Whether the `[` at `index` opens an array literal, not an index into something. */
function opensLiteral(code: string, index: number): boolean {
  const prev = lastSolid(code, index)
  if (prev < 0) return true
  const c = code[prev]!
  if (c === ')' || c === ']') return false
  if (!isIdentChar(c)) return true
  let from = prev
  while (from >= 0 && isIdentChar(code[from])) from--
  return (BEFORE_LITERAL as readonly string[]).includes(code.slice(from + 1, prev + 1))
}

/** One spawn of Bun, found by the program that starts its argv or command line. */
export interface BunSpawn {
  file: string
  line: number
  head: string
  flagged: boolean
}

const lineOf = (code: string, index: number): number => code.slice(0, index).split('\n').length

/** The Bun spawns of one TypeScript or JavaScript file; `exported` are other files' runtime names. */
function scriptSpawns(file: string, code: string, exported: ReadonlySet<string>): BunSpawn[] {
  const spawns: BunSpawn[] = []
  const add = (index: number, rest: readonly string[], flagged: boolean): void => {
    spawns.push({ file, line: lineOf(code, index), head: headOf(rest), flagged })
  }
  // Names that hold the runtime (`const bun = process.execPath`) or an argv that starts with it
  // (`const base = [bun, '--preload', p]`), found to a fixed point so a use before its definition
  // in the file still counts.
  const scalars = new Set([...exported, ...runtimeNames(code)])
  const arrays = new Map<string, boolean>()
  const flaggedArray = (name: string): boolean => arrays.get(name) === true
  const isRuntime = (element: string): boolean =>
    programExpressions(element).some(
      (expression) =>
        spellingAt(expression, 0) === expression ||
        scalars.has(expression) ||
        (expression.endsWith('()') && scalars.has(expression.slice(0, -2))) ||
        QUOTED_BUN.some((quoted) => expression.startsWith(`Bun.which(${quoted}`)),
    )
  /** Each array literal whose first element is the runtime, or a spread of an argv that starts with it. */
  const argvLiterals = (): {
    index: number
    elements: string[]
    spread: string | undefined
  }[] => {
    const found: { index: number; elements: string[]; spread: string | undefined }[] = []
    for (const index of indexesOf(code, '[')) {
      if (!opensLiteral(code, index)) continue
      const first = firstElement(code, index)
      if (first === '') continue
      const spread = first.startsWith('...') ? first.slice(3).trim() : undefined
      if (spread === undefined ? !isRuntime(first) : !arrays.has(spread)) continue
      found.push({ index, elements: splitList(code, index).elements, spread })
    }
    return found
  }
  /** Whether an argv literal carries the flags before its script. */
  const literalFlagged = (elements: readonly string[], spread: string | undefined): boolean =>
    spread === undefined
      ? flagsBeforeScript(file, elements.slice(1), flaggedArray)
      : flaggedArray(spread) || flagsBeforeScript(file, elements.slice(1), flaggedArray)
  for (let pass = 0; pass < 3; pass++)
    for (const { index, elements, spread } of argvLiterals())
      for (const name of assignedNames(code, index, (text) => text.trim() === ''))
        arrays.set(name, literalFlagged(elements, spread))
  // An argv literal that starts with the runtime, a name that holds it, or a spread of an argv that does.
  for (const { index, elements, spread } of argvLiterals())
    add(
      index,
      spread === undefined ? elements.slice(1) : elements,
      literalFlagged(elements, spread),
    )
  // `spawn(process.execPath, [entry, ...])`: the program and its arguments given apart.
  for (const callee of SPAWN_CALLEES)
    for (const at of indexesOf(code, `${callee}(`)) {
      if (isIdentChar(code[at - 1])) continue
      const { elements } = splitList(code, at + callee.length)
      if (elements[0] === undefined || !isRuntime(elements[0])) continue
      const args = elements[1]
      const rest = args?.startsWith('[') ? splitList(args, 0).elements : elements.slice(1, 2)
      add(at, rest, flagsBeforeScript(file, rest, flaggedArray))
    }
  // An SDK option that names the runtime it will spawn: `executable: 'bun'`.
  for (const spelling of RUNTIME_SPELLINGS)
    for (const index of indexesOf(code, spelling)) {
      if (spellingAt(code, index) !== spelling) continue
      const colon = lastSolid(code, index)
      if (code[colon] !== ':') continue
      const key = lastSolid(code, colon)
      if (code.slice(Math.max(0, key - 9), key + 1) === 'executable')
        add(index, [], carriesFlags(code.slice(index, index + 200), file))
    }
  // A command line a shell runs: Bun's shell, the first argument of an exec-style call, `sh -c`.
  for (const { at, quote } of shellCommandStrings(code)) {
    const end = code.indexOf(quote, at + 1)
    const content = code.slice(at + 1, end === -1 ? code.length : end)
    for (const found of commandWords(content, isRuntime))
      add(at + 1 + found.at, found.rest, flagsBeforeScript(file, found.rest))
  }
  return spawns
}

/** The opening quote of each string a shell would run: `$\`…\``, `exec('…')`, `'-c', '…'`. */
function shellCommandStrings(code: string): { at: number; quote: string }[] {
  const found: { at: number; quote: string }[] = []
  const quoteAt = (index: number): void => {
    const c = code[index]
    if (c === "'" || c === '"' || c === '`') found.push({ at: index, quote: c })
  }
  for (const index of indexesOf(code, '$`')) found.push({ at: index + 1, quote: '`' })
  for (const callee of [...SPAWN_CALLEES, 'exec', 'execSync'])
    for (const index of indexesOf(code, `${callee}(`)) {
      if (isIdentChar(code[index - 1])) continue
      quoteAt(nextSolid(code, index + callee.length + 1))
    }
  for (const flag of SHELL_COMMAND_FLAGS)
    for (const quoted of [`'${flag}'`, `"${flag}"`])
      for (const index of indexesOf(code, quoted)) {
        const comma = nextSolid(code, index + quoted.length)
        if (code[comma] === ',') quoteAt(nextSolid(code, comma + 1))
      }
  return found
}

/** The text from `from` to the end of its logical command line, continuations joined. */
function restOfCommand(text: string, from: number): string {
  let end = from
  for (;;) {
    const next = text.indexOf('\n', end)
    if (next === -1) return text.slice(from).replaceAll(/\\\n/g, ' ')
    if (text[next - 1] === '\\') end = next + 1
    else return text.slice(from, next).replaceAll(/\\\n/g, ' ')
  }
}

/** Whether the command word at `at` stands where a shell reads a command. */
function atCommandPosition(text: string, at: number): boolean {
  let prev = at - 1
  while (prev >= 0 && (text[prev] === ' ' || text[prev] === '\t')) prev--
  const c = text[prev]
  if (prev < 0 || c === '\n' || c === '&' || c === ';' || c === '|' || c === '(') return true
  if (c === '`' || c === '"' || c === "'" || c === '{') return true
  if (c === '-' && text[prev - 1] === '-') return true
  if (!isIdentChar(c)) return false
  let from = prev
  while (from >= 0 && isIdentChar(text[from])) from--
  return (COMMAND_LEADS as readonly string[]).includes(text.slice(from + 1, prev + 1))
}

/**
 * Each `bun` in `text` that a shell would run as a command, with the words after it: the first
 * word of the text, or the one after `&&`, `||`, `;`, `|`, `(`, a backtick, `--`, or a command
 * lead such as `exec`. In a script's string, an interpolated runtime (`${process.execPath}`) in
 * that position counts too.
 */
function commandWords(
  text: string,
  isRuntime: (expression: string) => boolean = () => false,
): { at: number; rest: string[] }[] {
  const words: { at: number; length: number }[] = []
  for (const at of indexesOf(text, 'bun')) {
    const before = text[at - 1]
    // Not `--bun`, `@types/bun`, `.bun`, `xbun`; and followed by a word, not `bun:`, `bun-types`.
    if (before !== undefined && !/[\s'"`(;&|{]/.test(before)) continue
    if (text[at + 3] !== ' ' && text[at + 3] !== '\t') continue
    words.push({ at, length: 3 })
  }
  for (const at of indexesOf(text, '${')) {
    const close = text.indexOf('}', at)
    if (close === -1 || !isRuntime(text.slice(at + 2, close))) continue
    if (text[close + 1] !== ' ' && text[close + 1] !== '\t') continue
    words.push({ at, length: close + 1 - at })
  }
  const found: { at: number; rest: string[] }[] = []
  for (const { at, length } of words.toSorted((a, b) => a.at - b.at)) {
    if (!atCommandPosition(text, at)) continue
    const rest = restOfCommand(text, at + length)
      .replaceAll(/["'`]/g, '')
      .split(/\s+/)
      .filter((word) => word !== '')
    found.push({ at, rest })
  }
  return found
}

/** The Bun spawns of one shell, PowerShell or other command file. */
function shellSpawns(file: string, code: string): BunSpawn[] {
  return commandWords(code).map(({ at, rest }) => ({
    file,
    line: lineOf(code, at),
    head: headOf(rest),
    flagged: flagsBeforeScript(file, rest),
  }))
}

/** The files whose Bun spawns are classified, relative to `root`. */
const SPAWN_SOURCES = ['scripts/**/*', 'apps/cli/test/**/*.ts', 'packages/**/*.ts', 'e2e/**/*.ts']

const isScript = (file: string): boolean => /\.[cm]?[jt]s$/.test(file)

/** Every spawn of Bun under `root`, with where it is and whether it carries the flags. */
export function bunSpawns(root: string): BunSpawn[] {
  const files = new Set<string>()
  for (const pattern of SPAWN_SOURCES)
    for (const file of new Bun.Glob(pattern).scanSync({ cwd: root, dot: true }))
      if (!file.includes('node_modules/') && file !== SELF) files.add(file)
  const sorted = [...files].toSorted()
  const code = new Map(
    sorted.map((file) => [file, withoutComments(readFileSync(resolve(root, file), 'utf8'))]),
  )
  // A runtime one file exports (`export const BUN = process.execPath`) is a runtime in every file.
  const exported = new Set<string>()
  for (const file of sorted.filter(isScript))
    for (const name of runtimeNames(code.get(file)!, true)) exported.add(name)
  return sorted.flatMap((file) =>
    isScript(file)
      ? scriptSpawns(file, code.get(file)!, exported)
      : shellSpawns(file, code.get(file)!),
  )
}

/** A spawn of Bun that is not a source run of the entry, and why it needs none of the flags. */
interface BunSpawnRow {
  /** Each file that makes such a spawn, and how many it makes. */
  files: Readonly<Record<string, number>>
  /** `bun` and the two elements after it, as `bunSpawns` spells them. */
  head: string
  reason: string
}

const scenarios = (names: readonly string[]): Record<string, number> =>
  Object.fromEntries(names.map((name) => [`packages/bench/scenarios/${name}.ts`, 1]))

/** Rows for the spawn-time guard's own test, one per head, with the number of each. */
const guardTestRows = (heads: Readonly<Record<string, number>>): BunSpawnRow[] =>
  Object.entries(heads).map(([head, count]) => ({
    files: { 'apps/cli/test/unit/support-machine-isolation.test.ts': count },
    head,
    reason:
      'the spawn-time guard’s own test: a run it must refuse (no child starts), a spawn or argv ' +
      'it must leave alone, or the one run through its opt-out',
  }))

/**
 * Every spawn of Bun the repository makes without the isolation flags. A source run of the entry is
 * never a row: it carries them (`entryArgv`, `SOURCE_RUN_FLAGS`, `bunIsolationFlags()`). A row is
 * a run of something else, or a run that leaves them out on purpose, and says which. Its count
 * per file is exact, so a second spawn with the same head fails until the row says so.
 */
const BUN_SPAWNS: readonly BunSpawnRow[] = [
  ...guardTestRows({
    'bun entry --version': 1,
    'bun CLI_ENTRY_PATH --version': 9,
    'bun CLI_ENTRY_PATH': 2,
    'bun ...flags': 2,
    'bun ...SOURCE_RUN_FLAGS.slice(0,': 1,
    'bun script --version': 2,
    'bun script': 1,
    'bun ...rest': 1,
    'bun run src/index.ts': 1,
    'bun openspecBinPath() --version': 1,
    'bun embedded --version': 1,
    'bun --preload readdirPreload()': 1,
    'bun CLI_ENTRY_PATH ...SOURCE_RUN_FLAGS': 1,
    'bun --version': 1,
    'bun build --no-bundle': 1,
    'bun test CLI_ENTRY_PATH': 1,
    'bun --preload p.ts': 1,
    'bun ${CLI_ENTRY_PATH}': 1,
  }),
  {
    files: {
      'apps/cli/test/contract/handover-prevalidation.test.ts': 1,
      'apps/cli/test/unit/core/handover-preload.test.ts': 1,
      'apps/cli/test/unit/json-envelope.test.ts': 1,
    },
    head: 'bun --preload preload',
    reason:
      'a probe script the test writes, run behind the one preload it observes: not cospec’s entry',
  },
  {
    files: { 'apps/cli/test/unit/core/readdir-preload.test.ts': 2 },
    head: 'bun --preload readdirPreload()',
    reason: 'a consumer script run behind the readdir preload it observes: not cospec’s entry',
  },
  {
    files: { 'apps/cli/test/unit/core/readdir-preload.test.ts': 1 },
    head: 'bun recursive dir',
    reason: 'the same consumer script without the preload, as the control: not cospec’s entry',
  },
  {
    files: { 'apps/cli/test/unit/read-site-inventory.test.ts': 1 },
    head: "bun new Set(['file', 'Glob'])",
    reason:
      'the module name `bun` as a key of the scan’s read-module map, not a program: nothing is spawned',
  },
  {
    files: { 'apps/cli/test/unit/json-envelope.test.ts': 1 },
    head: 'bun script',
    reason: 'a probe script the test writes, run without any preload: not cospec’s entry',
  },
  {
    files: { 'apps/cli/test/unit/core/openspec.test.ts': 1 },
    head: 'bun --preload readdirPreload()',
    reason: 'an argv the test compares with `wrappedBunArgv`’s head; nothing is spawned',
  },
  {
    files: { 'apps/cli/test/unit/core/bun-isolation.test.ts': 1 },
    head: 'bun ...argv',
    reason:
      'the flags under test arrive as `argv`: the test runs a probe script once without them, to prove they matter',
  },
  {
    files: { 'apps/cli/test/unit/core/bun-isolation.test.ts': 2 },
    head: 'bun ...flags',
    reason: 'the flags under test arrive as `flags`; the script run is a probe, not the entry',
  },
  {
    files: { 'apps/cli/test/unit/support-env.test.ts': 1 },
    head: 'bun -e console.log(Intl.DateTimeFor',
    reason: 'an inline one-line probe of the time zone Bun reports: not cospec’s entry',
  },
  {
    files: { 'apps/cli/test/unit/support-machine-isolation.test.ts': 4 },
    head: 'bun test probe',
    reason:
      'a `bun test` run, which reads the `bunfig.toml` of the directory it runs from: that is what the test checks',
  },
  {
    files: { 'apps/cli/test/unit/support-test-scope.test.ts': 1 },
    head: "bun cli('test/fixtures/run-chang --push",
    reason: 'the test runner `test/fixtures/run-changed.ts`: not cospec’s entry',
  },
  {
    files: { 'apps/cli/test/fixtures/run-changed.ts': 1 },
    head: 'bun ...bunTestArgs(parsed, targe',
    reason: 'a `bun test` run of the selected test files: not cospec’s entry',
  },
  {
    files: { 'apps/cli/test/integration/verification-format.test.ts': 1 },
    head: 'bun fmt --cwd=${REPO_ROOT}',
    reason: 'the formatter, run on a verification.md: not cospec’s entry',
  },
  {
    files: { 'apps/cli/test/fixtures/compiled-binary.ts': 1 },
    head: 'bun build --compile',
    reason: 'a compile, which carries the four `--no-compile-autoload-*` flags (scanned above)',
  },
  {
    files: {
      'apps/cli/test/integration/pack-standalone.test.ts': 1,
      'apps/cli/test/integration/pack.test.ts': 1,
    },
    head: 'bun pm pack',
    reason: 'packs the package to a tarball: not a run of the entry',
  },
  {
    files: { 'apps/cli/test/integration/pack.test.ts': 1 },
    head: 'bun add --omit=optional',
    reason: 'installs the packed tarball into a consumer directory: not a run of the entry',
  },
  {
    files: {
      ...scenarios(['docs', 'feat', 'feat-hard', 'fix', 'fix-hard', 'perf', 'perf-hard']),
      ...scenarios(['refactor', 'refactor-hard', 'revert', 'revert-hard', 'style', 'test']),
      'packages/bench/test/unit/mechanical.test.ts': 2,
    },
    head: 'bun test',
    reason: 'scores a benchmark scenario’s own tests in its scratch sandbox: not cospec’s entry',
  },
  {
    files: { 'packages/bench/scenarios/hidden/test/test.test.ts': 1 },
    head: 'bun test NEW_TEST_FILE',
    reason: 'runs the test file the benchmarked agent wrote, in its sandbox: not cospec’s entry',
  },
  {
    files: { 'packages/bench/src/mechanical.ts': 2 },
    head: 'bun test .',
    reason: 'runs a scenario’s held-out tests in its sandbox: not cospec’s entry',
  },
  {
    files: {
      'packages/bench/scenarios/build.ts': 1,
      'packages/bench/scenarios/hidden/build/build.test.ts': 1,
    },
    head: 'bun run build',
    reason: 'runs the build script of the sandbox project the benchmark scores: not cospec’s entry',
  },
  {
    files: { 'packages/bench/scenarios/perf.ts': 1, 'packages/bench/scenarios/perf-hard.ts': 1 },
    head: 'bun bench/measure.ts',
    reason: 'the measuring script of a performance scenario’s sandbox: not cospec’s entry',
  },
  {
    files: { 'scripts/mise-tasks/agents/sync': 1 },
    head: 'bun fmt --cwd=$REPO_ROOT',
    reason: 'the formatter, run on a generated file: not cospec’s entry',
  },
  {
    files: { 'scripts/mise-tasks/release/set-version': 1 },
    head: 'bun fmt --cwd=$SCRIPT_REPO_ROOT',
    reason: 'the formatter, run on a rewritten file: not cospec’s entry',
  },
  {
    files: { 'scripts/mise-tasks/vendor/openspec': 1 },
    head: 'bun -e console.log(require(node:pat',
    reason: 'an inline probe that resolves the pinned package’s directory: not cospec’s entry',
  },
  {
    files: { 'scripts/mise-tasks/vendor/openspec': 1 },
    head: 'bun run ${BUNDLE_GEN}',
    reason: 'the vendor task’s bundle generator script: not cospec’s entry',
  },
  {
    files: { 'scripts/mise-tasks/vendor/openspec': 1 },
    head: 'bun run ${SCHEMAS_GEN}',
    reason: 'the vendor task’s schema document generator script: not cospec’s entry',
  },
  {
    files: { 'scripts/mise-tasks/vendor/openspec': 1 },
    head: 'bun run ${NOTICES_GEN}',
    reason: 'the vendor task’s third-party notices generator script: not cospec’s entry',
  },
  {
    files: { 'scripts/mise-tasks/vendor/openspec': 1 },
    head: 'bun run ${TABLE_GEN}',
    reason: 'the vendor task’s fingerprint table generator script: not cospec’s entry',
  },
]

/** The unflagged spawns of `spawns` that no row accounts for: past a row's count, or in none. */
function unclassified(spawns: readonly BunSpawn[]): BunSpawn[] {
  const seen = new Map<string, number>()
  return spawns.filter((spawn) => {
    if (spawn.flagged) return false
    const key = `${spawn.file}\n${spawn.head}`
    const nth = (seen.get(key) ?? 0) + 1
    seen.set(key, nth)
    const allowed = BUN_SPAWNS.filter((row) => row.head === spawn.head).reduce(
      (sum, row) => sum + (row.files[spawn.file] ?? 0),
      0,
    )
    return nth > allowed
  })
}

/** The spawns under `root` that carry no flags and no row accounts for, as `file:line head`. */
const unclassifiedSpawns = (root: string): string[] =>
  unclassified(bunSpawns(root)).map((spawn) => `${spawn.file}:${spawn.line} ${spawn.head}`)

/**
 * Every file that opts a spawn out of the spawn-time guard (`UNISOLATED_BUN_ENV`), and why. The
 * guard's own module names it to read it, and the preload names it to delete it from
 * `process.env`: neither is a row.
 */
const UNISOLATED_RUNS: Readonly<Record<string, string>> = {
  'apps/cli/test/unit/support-machine-isolation.test.ts':
    'the guard’s own test: one run of the entry with the opt-out proves the opt-out lets it through',
}

describe('every spawn of Bun carries the runtime flags or is classified', () => {
  test('every spawn found in the repository carries them or sits in a row', () => {
    expect(unclassifiedSpawns(ROOT)).toEqual([])
  })

  test('every row counts the spawns that exist, and says why they need no flags', () => {
    const spawns = bunSpawns(ROOT).filter((spawn) => !spawn.flagged)
    for (const row of BUN_SPAWNS) {
      expect(row.reason.length, row.head).toBeGreaterThan(20)
      for (const [file, count] of Object.entries(row.files))
        expect(
          spawns.filter((spawn) => spawn.file === file && spawn.head === row.head).length,
          `${file}: ${row.head}`,
        ).toBe(count)
    }
  })

  test('the scan reaches the spawns that carry the flags', () => {
    const flagged = new Set(
      bunSpawns(ROOT)
        .filter((s) => s.flagged)
        .map((s) => s.file),
    )
    for (const file of [
      'scripts/generate-self',
      'e2e/eval/agent.ts',
      'e2e/eval/context.ts',
      'packages/bench/src/sandbox.ts',
      'packages/bench/src/complete-timing.ts',
      'apps/cli/test/fixtures/support.ts',
      'apps/cli/test/contract/support/upstream-oracle.ts',
      'apps/cli/test/contract/profiles-init.test.ts',
      'apps/cli/test/contract/doctor-parity.test.ts',
      'apps/cli/test/integration/opt-out-switches.test.ts',
    ])
      expect(flagged, file).toContain(file)
  })

  test('every file that opts a spawn out of the spawn-time guard is listed, with its reason', () => {
    const users = sourceFiles(SPAWN_SOURCES).filter(
      (file) =>
        file !== 'apps/cli/test/fixtures/bun-spawn-guard.ts' &&
        file !== 'apps/cli/test/fixtures/isolate-machine-state.ts' &&
        (read(file).includes(UNISOLATED_BUN_ENV) || read(file).includes('UNISOLATED_BUN_ENV')),
    )
    expect(users).toEqual(Object.keys(UNISOLATED_RUNS).toSorted())
    for (const reason of Object.values(UNISOLATED_RUNS)) expect(reason.length).toBeGreaterThan(20)
  })

  test('a spawn planted in a copy of the tree is found, whatever its entry is called', () => {
    const copy = mkdtempSync(join(tmpdir(), 'cospec-bun-spawns-'))
    try {
      cpSync(join(ROOT, 'scripts'), join(copy, 'scripts'), { recursive: true })
      cpSync(join(ROOT, 'e2e'), join(copy, 'e2e'), { recursive: true })
      expect(unclassifiedSpawns(copy)).toEqual([])
      mkdirSync(join(copy, 'apps/cli/test/unit'), { recursive: true })
      mkdirSync(join(copy, 'apps/cli/test/fixtures'), { recursive: true })
      writeFileSync(join(copy, 'apps/cli/test/unit/planted.test.ts'), PLANTED)
      writeFileSync(join(copy, 'apps/cli/test/fixtures/planted-runtime.ts'), PLANTED_EXPORT)
      writeFileSync(join(copy, 'scripts/planted-run'), PLANTED_SHELL)
      const found = unclassifiedSpawns(copy)
        .map((site) => site.slice(site.indexOf(' ') + 1))
        .toSorted()
      expect(found).toEqual(PLANTED_HEADS.toSorted())
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  })

  test('a second spawn with the head of a row fails until the row counts it', () => {
    const copy = mkdtempSync(join(tmpdir(), 'cospec-bun-spawns-'))
    const file = 'apps/cli/test/unit/core/readdir-preload.test.ts'
    try {
      mkdirSync(join(copy, 'apps/cli/test/unit/core'), { recursive: true })
      writeFileSync(join(copy, file), read(file))
      expect(unclassifiedSpawns(copy)).toEqual([])
      writeFileSync(
        join(copy, file),
        `${read(file)}\nBun.spawnSync(['bun', '--preload', readdirPreload(), CLI_ENTRY_PATH])\n`,
      )
      expect(unclassifiedSpawns(copy).map((site) => site.slice(site.indexOf(' ') + 1))).toEqual([
        'bun --preload readdirPreload()',
      ])
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  })

  test("the tests' spawner passes every flag the tasks do", () => {
    const support = withoutComments(read('apps/cli/test/fixtures/support.ts'))
    const flags = support.slice(support.indexOf('export const SOURCE_RUN_FLAGS'))
    for (const flag of RUN_FLAGS) expect(flags.slice(0, 300), flag).toContain(flag)
    expect(support).toContain('export function entryArgv')
    expect(support).toContain("spawn(entryArgv(args, 'bun', opts.preloads)")
  })
})

// A test file that spawns Bun in every spelling the scan reads, and the shapes it must leave
// alone. The heads of the first group are what the scan must report, one each.
const PLANTED = [
  "import { execSync, spawnSync } from 'node:child_process'",
  "import { entryArgv, SOURCE_RUN_FLAGS } from '../fixtures/support.ts'",
  "import { PLANTED_RUNTIME } from '../fixtures/planted-runtime.ts'",
  // Spawns that start with the runtime and name no flags.
  "Bun.spawnSync(['bun', entry, 'update'], { cwd })",
  "run(['bun', FLOOR_ENTRY, ...args])",
  'const a = [process.execPath, someEntry]',
  "const b = [Bun.argv[0], viaArgv, 'x']",
  "const c = ['bun',\n  nextLineEntry]",
  // The runtime with a suffix that leaves its value alone, or in a template literal.
  'Bun.spawnSync([Bun.argv[0]!, bangEntry])',
  'Bun.spawnSync([process.execPath as string, asEntry])',
  "Bun.spawnSync([Bun.argv[0] ?? 'bun', orEntry])",
  "Bun.spawnSync([Bun.which('bun')!, whichBangEntry])",
  'Bun.spawnSync([`${process.execPath}`, templateHeadEntry])',
  'Bun.spawnSync([process.argv0, argv0Entry])',
  // The flags after the script path: they are the script's arguments, not Bun's.
  "Bun.spawnSync(['bun', lateEntry, '--no-env-file', '--config=x', '--no-install'])",
  // A `--config` that names some other bunfig, which may run a `preload`.
  "Bun.spawnSync(['bun', '--no-env-file', '--config=/real/bunfig.toml', '--no-install', realConfigEntry])",
  "Bun.spawnSync(['bun', '--no-env-file', `--config=${join(root, 'bunfig.toml')}`, '--no-install', tplConfigEntry])",
  // Every flag but `--tsconfig-override`, and one that names a project's tsconfig.
  "Bun.spawnSync(['bun', '--no-env-file', '--config=bunfig.empty.toml', '--no-install', threeFlagEntry])",
  "Bun.spawnSync(['bun', '--no-env-file', '--config=bunfig.empty.toml', '--no-install', '--tsconfig-override=tsconfig.json', entry])",
  // The runtime in a variable, an argv in a variable, a parameter default, a spread.
  'const runtime = process.execPath',
  'const viaVariable = [runtime, helperEntry]',
  "const base = ['bun', '--preload', basePreload]",
  'const viaBase = [...base, baseEntry]',
  'function run2(rt: string = process.execPath) { return [rt, defaultEntry] }',
  "const found = Bun.which('bun') ?? 'bun'",
  'const viaWhich = [found, whichEntry]',
  // A runtime another scanned file exports.
  'Bun.spawnSync([PLANTED_RUNTIME, exportedEntry])',
  // Program and arguments given apart, a variable as the program, an SDK option, a pty argv.
  "spawnSync(process.execPath, [callEntry, 'x'])",
  "execFileSync('bun', callArgs)",
  'spawnSync(runtime, [rtEntry])',
  "const bunBin = 'bun'",
  'execFileSync(bunBin, [binEntry])',
  "const sdk = { executable: 'bun' }",
  "ptyRun(sb, ['bun', ptyEntry], opts)",
  // A command line a shell runs, with `bun` or an interpolated runtime as its command.
  'execSync(`bun ${templateEntry} update`)',
  'await Bun.$`bun ${shellEntry} x`',
  'await Bun.$`${process.execPath} ${dollarEntry} y`',
  'execSync(`${runtime} ${execEntry}`)',
  "const sh = ['sh', '-c', 'cd /tmp && bun dashCEntry y']",
  "const lc = ['/bin/sh', '-lc', 'bun lcEntry']",
  "const ec = ['sh', '-ec', \"bun ecEntry\"]",
  // `fork` is read as a spawn callee, with the runtime as its first argument.
  'fork(process.execPath, [forkEntry])',
  // A bare `bun --version` is a spawn too, so it needs a row.
  "spawnSync(['bun', '--version'])",
  // What must pass: the helper, the flags spelled out or spread, a variable that carries them.
  "const ok1 = entryArgv(['x'])",
  "const ok2 = ['bun', ...SOURCE_RUN_FLAGS, entry]",
  "const ok3 = [process.execPath, '--no-env-file', `--config=${root}/bunfig.empty.toml`, '--no-install', `--tsconfig-override=${root}/tsconfig.empty.json`, entry]",
  "const ok7 = ['bun', '--no-env-file', `--config=${join(root, 'bunfig.empty.toml')}`, '--no-install', `--tsconfig-override=${join(root, 'tsconfig.empty.json')}`, entry]",
  "const ok4 = [process.execPath, '--preload', p, ...bunIsolationFlags(), entry]",
  "const okBase = ['bun', ...SOURCE_RUN_FLAGS]",
  'const ok5 = [...okBase, entry]',
  'execSync(`bun --no-env-file --config=${root}/bunfig.empty.toml --no-install --tsconfig-override=${root}/tsconfig.empty.json ${entry}`)',
  'Bun.spawnSync([Bun.argv[0]!, ...SOURCE_RUN_FLAGS, entry])',
  'spawnSync(runtime, [...SOURCE_RUN_FLAGS, entry])',
  "const ok6 = ['bun', '--preload', p, '--no-env-file', '--config=bunfig.empty.toml', '--no-install', '--tsconfig-override=tsconfig.empty.json', 'run', entry]",
  // What is no spawn: a lookup, a path, a comparison, a message, a comment, an index.
  "const n1 = Bun.which('bun', { PATH })",
  "const n2 = join(bin, 'bun')",
  'expect(cmd[0]).toBe(process.execPath)',
  "const n3 = 'not a bun test summary'",
  "const n4 = 'bun test from every root'",
  "// const n5 = ['bun', commentedEntry]",
  'const n6 = table[process.execPath]',
  "const n7 = ['git', 'bun']",
  "const n8 = '@types/bun'",
  'const n9 = `${process.execPath}`',
].join('\n')

/** A helper file that exports the runtime under a name of its own. */
const PLANTED_EXPORT = 'export const PLANTED_RUNTIME = process.execPath\n'

const PLANTED_HEADS = [
  'bun entry update',
  'bun FLOOR_ENTRY ...args',
  'bun someEntry',
  'bun viaArgv x',
  'bun nextLineEntry',
  'bun bangEntry',
  'bun asEntry',
  'bun orEntry',
  'bun whichBangEntry',
  'bun templateHeadEntry',
  'bun argv0Entry',
  'bun lateEntry --no-env-file',
  'bun --no-env-file --config=/real/bunfig.toml',
  "bun --no-env-file --config=${join(root, 'bunfi",
  'bun --no-env-file --config=bunfig.empty.toml',
  'bun --no-env-file --config=bunfig.empty.toml',
  'bun forkEntry',
  'bun helperEntry',
  'bun --preload basePreload',
  'bun ...base',
  'bun defaultEntry',
  'bun whichEntry',
  'bun exportedEntry',
  'bun callEntry x',
  'bun callArgs',
  'bun rtEntry',
  'bun binEntry',
  'bun',
  'bun ptyEntry',
  'bun ${templateEntry} update',
  'bun ${shellEntry} x',
  'bun ${dollarEntry} y',
  'bun ${execEntry}',
  'bun dashCEntry y',
  'bun lcEntry',
  'bun ecEntry',
  'bun --version',
  // The shell file below.
  'bun run apps/cli/src/index.ts',
  'bun apps/cli/src/index.ts',
]

const PLANTED_SHELL = [
  '#!/usr/bin/env bash',
  'set -e',
  '# bun run commented.ts',
  'bun run apps/cli/src/index.ts -- "$@"',
  'mise exec -- bun apps/cli/src/index.ts',
  'bun --no-env-file --config="$ROOT/bunfig.empty.toml" --no-install --tsconfig-override="$ROOT/tsconfig.empty.json" run apps/cli/src/index.ts',
  'bunx --bun commitlint --edit "$1"',
  'echo "see @types/bun and bun-types"',
  '',
].join('\n')
