// OpenSpec runs inside the compiled cospec, as a second entry of the same executable. A program that
// OpenSpec starts finds a normal cospec, only the built-in schema files reach the cache, and only a
// cospec process can start the second entry.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
} from 'node:fs'
import { delimiter, join } from 'node:path'

import { PINNED_OPENSPEC_VERSION } from '../../src/core/openspec.ts'
import { compiledCospec } from '../fixtures/compiled-binary.ts'
import {
  cleanupAll,
  cospec,
  cospecBin,
  hashTree,
  homeSandbox,
  listTree,
  mkTempRepo,
  type SpawnResult,
  writeFiles,
} from '../fixtures/support.ts'

// Runs the whole compiled CLI: cli.ts's command registry reaches every module, so
// `bun test --changed` selects this file whatever changes in src.
import '../../src/cli.ts'

setDefaultTimeout(60_000)

/** The variable that marks the one spawn of the second entry. */
const MARKER = 'COSPEC_OPENSPEC_CALL'

/** Bun's variable for where it keeps the transpiled copies of what it runs. */
const TRANSPILER_CACHE = 'BUN_RUNTIME_TRANSPILER_CACHE_PATH'

let binary = ''

beforeAll(() => {
  if (process.platform !== 'win32') binary = compiledCospec()
}, 180_000)

afterAll(cleanupAll)

/** A sandbox home with a cache and a temp dir of its own. */
function machine() {
  const box = homeSandbox()
  const cache = join(box.root, 'cache')
  const tmp = join(box.root, 'tmp')
  mkdirSync(tmp)
  const env: Record<string, string> = { ...box.env, XDG_CACHE_HOME: cache, TMPDIR: tmp }
  return { root: box.root, cache, env }
}

/** A project with no change. */
function project(): string {
  const dir = mkTempRepo({ git: true })
  writeFiles(dir, {
    'openspec/config.yaml': 'schema: spec-driven\n',
    'openspec/changes/.gitkeep': '',
    'openspec/specs/.gitkeep': '',
  })
  return dir
}

function run(
  args: readonly string[],
  env: Record<string, string>,
  cwd: string,
): Promise<SpawnResult> {
  return cospecBin(binary, [...args], { cwd, env })
}

/** Every file under `dir`, none when it is not there. */
const filesUnder = (dir: string): string[] => (existsSync(dir) ? listTree(dir) : [])

/** What a program OpenSpec started found: `cospec version`'s answer and its variables' names. */
interface Recorded {
  readonly version: SpawnResult
  readonly variables: readonly string[]
}

/**
 * A shell script at `dir/name` that records the names of its variables, never a value, and
 * `cospec version`. It exits 0 whatever cospec answers, so the command that started it ends as
 * usual.
 */
function recorder(dir: string, name: string): { path: string; read: () => Recorded } {
  const out = join(dir, `${name}-out`)
  mkdirSync(out, { recursive: true })
  const path = join(dir, name)
  writeFiles(dir, {
    [name]:
      `#!/bin/sh\n` +
      `env | sed -n 's/^\\([A-Za-z_][A-Za-z0-9_]*\\)=.*/\\1/p' > '${out}/variables'\n` +
      `'${binary}' version > '${out}/stdout' 2> '${out}/stderr'\n` +
      `echo $? > '${out}/status'\n` +
      `exit 0\n`,
  })
  chmodSync(path, 0o755)
  const text = (file: string): string => readFileSync(join(out, file), 'utf8')
  return {
    path,
    read: () => ({
      version: {
        stdout: text('stdout'),
        stderr: text('stderr'),
        exitCode: Number(text('status')),
      },
      variables: text('variables').split('\n'),
    }),
  }
}

describe.skipIf(process.platform === 'win32')('a program OpenSpec starts', () => {
  interface Started {
    readonly outer: SpawnResult
    readonly program: () => Recorded
  }
  let editor: Started
  let hook: Started
  let tool: Started
  let direct: SpawnResult

  beforeAll(async () => {
    const box = machine()
    const cwd = project()
    direct = await run(['version'], box.env, cwd)

    const edit = recorder(box.root, 'editor')
    editor = {
      outer: await run(['config', 'edit'], { ...box.env, EDITOR: edit.path }, cwd),
      program: edit.read,
    }

    const preCommit = recorder(join(box.root, 'hooks'), 'pre-commit')
    writeFiles(box.root, {
      gitconfig:
        '[user]\n\tname = cospec test\n\temail = cospec-test@example.invalid\n' +
        `[core]\n\thooksPath = ${join(box.root, 'hooks')}\n`,
    })
    const git = { GIT_CONFIG_GLOBAL: join(box.root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' }
    const setup = ['store', 'setup', 's1', '--path', join(box.root, 'store'), '--init-git']
    hook = {
      outer: await run([...setup, '--no-cospec-init'], { ...box.env, ...git }, cwd),
      program: preCommit.read,
    }

    const bin = join(box.root, 'bin')
    const code = recorder(bin, 'code')
    const path = { PATH: `${bin}${delimiter}${process.env.PATH}` }
    const member = join(box.root, 'member')
    mkdirSync(member)
    const created = await run(['workset', 'create', 'w1', '--member', member], box.env, cwd)
    expect(created.exitCode, created.stderr).toBe(0)
    tool = {
      outer: await run(['workset', 'open', 'w1', '--tool', 'code'], { ...box.env, ...path }, cwd),
      program: code.read,
    }
  }, 120_000)

  test.each([
    ['the editor of config edit', () => editor],
    ['a git hook of store setup --init-git', () => hook],
    ['the tool of a piped workset open', () => tool],
  ])('%s: cospec version answers as cospec', (_, started) => {
    const { outer, program } = started()
    expect(outer.exitCode, outer.stderr).toBe(0)
    expect(direct.exitCode, direct.stderr).toBe(0)
    expect(program().version).toEqual(direct)
  })

  test('its environment holds neither BUN_BE_BUN nor the marker', () => {
    for (const { program } of [editor, hook, tool]) {
      const { variables } = program()
      expect(variables.includes('HOME')).toBe(true)
      expect(variables.filter((name) => name === 'BUN_BE_BUN' || name === MARKER)).toEqual([])
    }
  })
})

describe.skipIf(process.platform === 'win32')('only the schema files are written', () => {
  test('a command that needs no schema path writes nothing to the cache', async () => {
    const cwd = project()
    const commands = [
      ['config', 'path'],
      ['workset', 'list'],
      ['store', 'list'],
      ['context'],
      ['list'],
    ]
    const written = await Promise.all(
      commands.map(async (args) => {
        const box = machine()
        const res = await run(args, box.env, cwd)
        expect(res.exitCode, res.stderr).toBe(0)
        return [args.join(' '), filesUnder(box.cache)]
      }),
    )
    expect(Object.fromEntries(written)).toEqual({
      'config path': [],
      'workset list': [],
      'store list': [],
      context: [],
      list: [],
    })
  })

  test('schemas writes the schema files and nothing else', async () => {
    const box = machine()
    const res = await run(['schemas'], box.env, project())
    expect(res.exitCode, res.stderr).toBe(0)
    const files = filesUnder(box.cache)
    const version = PINNED_OPENSPEC_VERSION.replaceAll('.', '\\.')
    const schema = new RegExp(`^cospec/openspec-${version}-[0-9a-f]{16}/schemas/`)
    expect(files.filter((file) => !schema.test(file))).toEqual([])
    expect(files.some((file) => file.endsWith('/schemas/spec-driven/schema.yaml'))).toBe(true)
  })

  test('config path answers when neither the cache nor the temp dir can be written', async () => {
    const box = machine()
    const cwd = project()
    const want = await run(['config', 'path'], box.env, cwd)
    expect(want.exitCode, want.stderr).toBe(0)
    writeFiles(box.root, { file: '' })
    const nowhere = {
      ...box.env,
      XDG_CACHE_HOME: join(box.root, 'file'),
      TMPDIR: join(box.root, 'missing'),
    }
    expect(await run(['config', 'path'], nowhere, cwd)).toEqual(want)
  })

  /** The path `schema which spec-driven` prints for the project at `target`, run from `from`. */
  async function schemaPath(
    env: Record<string, string>,
    from: string,
    target: string,
  ): Promise<string> {
    const res = await run(['schema', 'which', 'spec-driven', '--json', '--cwd', target], env, from)
    expect(res.exitCode, res.stderr).toBe(0)
    return (JSON.parse(res.stdout) as { path: string }).path
  }

  /** The end of a built-in schema's path under a cache. */
  const BUILT_IN = /^\/cospec\/openspec-[\d.]+-[0-9a-f]{16}\/schemas\/spec-driven$/

  test('a symlinked cache is printed as its real path', async () => {
    const box = machine()
    const real = join(box.root, 'real')
    mkdirSync(real)
    symlinkSync(real, box.cache)
    const target = project()
    const before = hashTree(target)
    const path = await schemaPath(box.env, mkTempRepo(), target)
    expect(path).toStartWith(realpathSync(real))
    expect(path.slice(realpathSync(real).length)).toMatch(BUILT_IN)
    expect(hashTree(target)).toEqual(before)
  })

  test('a relative cache is the invocation directory`s, and --cwd gets nothing', async () => {
    const box = machine()
    const from = mkTempRepo()
    const target = project()
    const before = readdirSync(target, { recursive: true }).toSorted()
    const path = await schemaPath({ ...box.env, XDG_CACHE_HOME: 'relcache' }, from, target)
    const cache = join(realpathSync(from), 'relcache')
    expect(path).toStartWith(cache)
    expect(path.slice(cache.length)).toMatch(BUILT_IN)
    expect(readdirSync(target, { recursive: true }).toSorted()).toEqual(before)
  })

  test('from source too, a relative cache puts nothing in --cwd', async () => {
    const box = machine()
    const from = mkTempRepo()
    const target = project()
    const before = readdirSync(target, { recursive: true }).toSorted()
    const res = await cospec(['schemas', '--cwd', target], {
      cwd: from,
      env: { ...box.env, XDG_CACHE_HOME: 'relcache' },
      unset: [TRANSPILER_CACHE],
    })
    expect(res.exitCode, res.stderr).toBe(0)
    expect(existsSync(join(from, 'relcache/cospec'))).toBe(true)
    expect(readdirSync(target, { recursive: true }).toSorted()).toEqual(before)
  })

  test.each([
    ['unset', undefined],
    ['set', 'own-bun-cache'],
  ])('from source, the editor finds the transpiler cache variable %s', async (_, value) => {
    const box = machine()
    const cwd = project()
    const seen = join(box.root, 'seen')
    const editor = join(box.root, 'editor')
    writeFiles(box.root, {
      editor: `#!/bin/sh\nprintf '%s' "\${${TRANSPILER_CACHE}-unset}" > '${seen}'\n`,
    })
    chmodSync(editor, 0o755)
    const res = await cospec(['config', 'edit'], {
      cwd,
      env: {
        ...box.env,
        EDITOR: editor,
        ...(value === undefined ? {} : { [TRANSPILER_CACHE]: join(box.root, value) }),
      },
      unset: value === undefined ? [TRANSPILER_CACHE, 'VISUAL'] : ['VISUAL'],
    })
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    expect(readFileSync(seen, 'utf8')).toBe(value === undefined ? 'unset' : join(box.root, value))
  })

  test('the folder of an earlier version is left byte for byte', async () => {
    const box = machine()
    const root = join(box.cache, 'cospec')
    const older = ['openspec-1.16.0-0123456789abcdef', `openspec-${PINNED_OPENSPEC_VERSION}-0000`]
    for (const folder of older)
      writeFiles(join(root, folder), {
        'cli/package.json': '{}\n',
        'cli/vendor/bin/openspec.js': '// earlier\n',
        'schemas/spec-driven/schema.yaml': 'name: earlier\n',
      })
    const before = older.map((folder) => hashTree(join(root, folder)))
    const res = await run(['schemas'], box.env, project())
    expect(res.exitCode, res.stderr).toBe(0)
    expect(readdirSync(root).filter((name) => name.startsWith('openspec-')).length).toBe(3)
    expect(older.map((folder) => hashTree(join(root, folder)))).toEqual(before)
  })
})

describe.skipIf(process.platform === 'win32')('what OpenSpec lists', () => {
  test('schema validate lists schema folders by the bytes of each name', async () => {
    const box = machine()
    const cwd = project()
    // Made in this order, which is not the order of their names.
    for (const name of ['zeta', 'b2', 'mid_x', 'Alpha', 'b10', 'mid-x'])
      writeFiles(join(cwd, 'openspec/schemas', name), {
        'schema.yaml':
          `name: ${name}\nversion: 1\nartifacts:\n  - id: a\n    generates: a.md\n` +
          '    description: a\n    template: a.md\n    requires: []\n',
        'templates/a.md': '## A\n',
      })
    const res = await run(['schema', 'validate', '--json'], box.env, cwd)
    expect(res.exitCode, res.stdout + res.stderr).toBe(0)
    const { schemas } = JSON.parse(res.stdout) as { schemas: { name: string }[] }
    expect(schemas.map(({ name }) => name)).toEqual([
      'Alpha',
      'b10',
      'b2',
      'mid-x',
      'mid_x',
      'zeta',
    ])
  })
})

describe.skipIf(process.platform === 'win32')('only cospec starts the OpenSpec entry', () => {
  /** A well-formed marker that names a process other than the one that spawns: never its parent. */
  const elsewhere = (): string => {
    const box = machine()
    return JSON.stringify({
      parent: process.pid + 1,
      prompts: false,
      places: { cache: join(box.cache, 'cospec'), temp: join(box.root, 'tmp') },
    })
  }

  test.each([
    ['with no marker', (): Record<string, string> => ({})],
    ["with another process's marker", () => ({ [MARKER]: elsewhere() })],
    ['with a marker that is no JSON', () => ({ [MARKER]: '{' })],
  ])('__openspec %s is an unknown command', async (_, marker) => {
    const box = machine()
    const cwd = project()
    const res = await run(['__openspec', 'list'], { ...box.env, ...marker() }, cwd)
    expect(res.exitCode, res.stderr).toBe(1)
    expect(res.stdout).toBe('')
    expect(res.stderr).toContain("unknown command '__openspec'")
    const plain = await run(['list', '--json'], box.env, cwd)
    expect(plain.exitCode, plain.stderr).toBe(0)
    expect(await run(['list', '--json'], { ...box.env, ...marker() }, cwd)).toEqual(plain)
  })
})

describe.skipIf(process.platform === 'win32')('the executable holds its modules parsed', () => {
  /** Bun's count of the modules it started from the stored form, and of those it parsed. */
  async function loads(args: readonly string[]) {
    const box = machine()
    const env = { ...box.env, BUN_JSC_verboseDiskCache: '1' }
    const { stdout, stderr, exitCode } = await run(args, env, project())
    const count = (line: string): number => `${stdout}${stderr}`.split(line).length - 1
    return { exitCode, stored: count('Cache hit for'), parsed: count('Cache miss for') }
  }

  // The one module each process parses is Bun's own: a program of one line has it too.
  test.each([
    ['cospec alone', ['--version'], 1],
    ['cospec and the OpenSpec it starts', ['schemas'], 2],
  ] as const)('%s', async (_name, args, processes) => {
    const { exitCode, stored, parsed } = await loads(args)
    expect(exitCode).toBe(0)
    expect(parsed).toBe(processes)
    expect(stored).toBeGreaterThan(processes)
  })
})
