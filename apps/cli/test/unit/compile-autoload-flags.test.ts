// Nothing from the invocation directory is auto-loaded by a Bun runtime cospec runs on: a
// compiled binary reads `.env` and `bunfig.toml` from the working directory unless it was built
// with `--no-compile-autoload-*`, and `bun <entry>` reads them — and installs an unresolved
// import from the registry its `.npmrc` names — unless started with
// `--no-env-file --config=<an empty bunfig> --no-install`. These are static scans over the build
// and release scripts, the workflows, every way of running cospec from source and every test that
// spawns the entry, so a new platform target or a new spawn cannot drop the flags unnoticed. The behaviour the flags buy is proved by
// `test/contract/no-cwd-autoload.test.ts` and `test/integration/pack-standalone.test.ts`.

import { describe, expect, test } from 'bun:test'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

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
      'apps/cli/test/integration/pack-standalone.test.ts',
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

/** The flags a source run of the entry carries, and the empty bunfig one of them names. */
const RUN_FLAGS = ['--no-env-file', '--config=', '--no-install']
const EMPTY_BUNFIG = 'bunfig.empty.toml'

/**
 * Where a test spells the runtime straight before the entry, so no `SOURCE_RUN_FLAGS` can sit
 * between them: `[process.execPath, CLI_ENTRY, ...]` or `['bun', CLI_ENTRY, ...]`. The entry
 * is spawned through `entryArgv` (`test/fixtures/support.ts`), which adds them.
 */
const RAW_ENTRY_SPAWN =
  /(?:process\.execPath|'bun'|"bun")\s*,\s*(?:CLI_ENTRY(?![\w])|cliEntry\(\))/g

const rawEntrySpawns = (text: string): string[] =>
  [...withoutComments(text).matchAll(RAW_ENTRY_SPAWN)].map((m) => m[0])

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

  test('every spawn of the entry names --no-env-file and the empty bunfig', () => {
    for (const file of spawners)
      for (const { text } of sourceEntrySpawns(file)) {
        for (const flag of RUN_FLAGS) expect(text, file).toContain(flag)
        expect(text, file).toContain(EMPTY_BUNFIG)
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
    // mise runs a task with the config root as its working directory, so the paths are relative
    // and need no interpolation: nothing in the command depends on where the checkout lives.
    expect(run, `${file}'s ${task} task must not interpolate a path`).not.toContain('{{')
    expect(run, `${file}'s ${task} task must not quote a path`).not.toMatch(/['"]/)
    expect(run).toMatch(/--config=(\.\.\/)*bunfig\.empty\.toml(?=\s)/)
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
    symlinkSync(join(ROOT, 'apps/cli/src'), join(checkout, 'apps/cli/src'), 'dir')
    const res = Bun.spawnSync(['sh', '-c', `${run} --version`], { cwd: configRoot })
    expect(new TextDecoder().decode(res.stderr), run).not.toContain('bunfig')
    expect(res.exitCode, new TextDecoder().decode(res.stderr)).toBe(0)
    expect(new TextDecoder().decode(res.stdout).trim().length).toBeGreaterThan(0)
  })

  test('the committed empty bunfig exists, relative to the repository root, and configures nothing', () => {
    expect(Bun.TOML.parse(read(EMPTY_BUNFIG))).toEqual({})
  })
})

describe('no test spawns the entry without the runtime flags', () => {
  const tests = sourceFiles(['apps/cli/test/**/*.ts'])

  test('the scan sees the raw spellings it exists to refuse', () => {
    const raw = [
      '[process.execPath, CLI_ENTRY, ...argv]',
      "['bun', CLI_ENTRY, ...args]",
      '[process.execPath,\n  cliEntry(), "schemas"]',
    ]
    for (const text of raw) expect(rawEntrySpawns(text), text).toHaveLength(1)
  })

  test('it leaves alone the helper, the path constant and prose in a comment', () => {
    const fine = [
      'entryArgv(argv)',
      "entryArgv(args, 'bun')",
      '[process.execPath, CLI_ENTRY_PATH, ...args]',
      '// [process.execPath, CLI_ENTRY, ...argv]',
      'probes.find((p) => p.argv[0] === CLI_ENTRY)',
    ]
    for (const text of fine) expect(rawEntrySpawns(text), text).toEqual([])
  })

  test('the scan reaches the tests that spawn the entry', () => {
    for (const file of [
      'apps/cli/test/contract/handover-prevalidation.test.ts',
      'apps/cli/test/integration/completion-install.test.ts',
      'apps/cli/test/integration/zero-width-pty.test.ts',
    ])
      expect(tests, file).toContain(file)
  })

  test('every spawn goes through entryArgv', () => {
    const offenders = tests
      .map((file) => ({ file, raw: rawEntrySpawns(read(file)) }))
      .filter(({ raw }) => raw.length > 0)
    expect(offenders).toEqual([])
  })

  test("the tests' spawner passes every flag the tasks do", () => {
    const support = withoutComments(read('apps/cli/test/fixtures/support.ts'))
    const flags = support.slice(support.indexOf('export const SOURCE_RUN_FLAGS'))
    for (const flag of RUN_FLAGS) expect(flags.slice(0, 300), flag).toContain(flag)
    expect(support).toContain('export function entryArgv')
    expect(support).toContain("spawn(entryArgv(args, 'bun')")
  })
})
