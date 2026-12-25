// The compiled binary on OpenSpec's built-in `spec-driven` schema (issue #141). The projects have
// no OpenSpec install and `PATH` holds no node and no bun, so the schema files can only come out
// of the binary. The reference is a source run in a twin project, which reads them from the
// installed package: the two answer alike once each run's own paths are named the same way.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { dirname, join, sep } from 'node:path'

import { compiledCospec } from '../fixtures/compiled-binary.ts'
import {
  cleanupAll,
  cospecBin,
  entryArgv,
  hashTree,
  type HomeSandbox,
  homeSandbox,
  openspecBinPath,
  ptyRun,
  type SpawnResult,
  writeFiles,
} from '../fixtures/support.ts'

// Runs the whole compiled CLI: cli.ts's command registry reaches every module, so
// `bun test --changed` selects this file whatever changes in src.
import '../../src/cli.ts'

setDefaultTimeout(60_000)

/** The installed package a source run reads the built-in schemas from. */
const PACKAGE_DIR = dirname(dirname(openspecBinPath()))

let binary = ''
/** The whole `PATH` of every run: `git`, `true` (the editor) and the `code` stub. */
let tools = ''
/** Where the `code` stub writes the arguments it was started with. */
let opened = ''

beforeAll(() => {
  // Windows has neither the links nor the shell stub.
  if (process.platform === 'win32') return
  binary = compiledCospec()
  const box = homeSandbox()
  tools = join(box.root, 'tools')
  opened = join(box.root, 'opened')
  mkdirSync(tools)
  for (const name of ['git', 'true']) {
    const found = Bun.which(name)
    if (found === null) throw new Error(`no ${name} on PATH`)
    symlinkSync(found, join(tools, name))
  }
  writeFiles(tools, { code: `#!/bin/sh\nprintf '%s\\n' "$@" >> '${opened}'\n` })
  chmodSync(join(tools, 'code'), 0o755)
}, 180_000)

afterAll(cleanupAll)

/** One project and the home, config and cache its runs use, all under `box.root`. */
interface Side {
  readonly box: HomeSandbox
  readonly project: string
  readonly env: Record<string, string>
  /** `args` as this side runs cospec: the compiled binary, or the entry from source. */
  readonly argv: (args: readonly string[]) => string[]
}

interface Twins {
  readonly compiled: Side
  readonly source: Side
}

function side(argv: Side['argv'], files: Record<string, string>): Side {
  const box = homeSandbox()
  const project = join(box.root, 'project')
  mkdirSync(project)
  Bun.spawnSync(['git', 'init', '-q'], { cwd: project })
  writeFiles(project, files)
  return { box, project, argv, env: { ...box.env, PATH: tools, OPENSPEC_TELEMETRY: '0' } }
}

/** Two projects holding the same `files`. */
function twins(files: Record<string, string>): Twins {
  return {
    compiled: side((args) => [binary, ...args], files),
    source: side((args) => entryArgv(args), files),
  }
}

function run(on: Side, args: readonly string[]): Promise<SpawnResult> {
  const [program, ...rest] = on.argv(args)
  return cospecBin(program!, rest, { cwd: on.project, env: on.env })
}

/** `text` with what differs between the twins named alike: paths, times and durations. */
function normalized(text: string, on: Side): string {
  return (
    text
      // The resolved spelling first: on macOS it holds the other one.
      .replaceAll(realpathSync(on.box.root), '<box>')
      .replaceAll(on.box.root, '<box>')
      .replaceAll(PACKAGE_DIR, '<pkg>')
      .replace(/<box>\/home\/\.cache\/cospec\/openspec-\d+\.\d+\.\d+-[0-9a-f]{16}/g, '<pkg>')
      .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '<time>')
      .replace(/\d{4}-\d{2}-\d{2}/g, '<date>')
      .replace(/"durationMs": \d+/g, '"durationMs": 0')
  )
}

const settled = (result: SpawnResult, on: Side): SpawnResult => ({
  exitCode: result.exitCode,
  stdout: normalized(result.stdout, on),
  stderr: normalized(result.stderr, on),
})

/**
 * Runs `args` on both sides. The source run exits `code`, and the compiled binary gives its exit
 * code and output. Returns the compiled run's answer as it was printed.
 */
async function expectAsSource(
  pair: Twins,
  args: readonly string[],
  code: number = 0,
): Promise<SpawnResult> {
  const [got, want] = await Promise.all([run(pair.compiled, args), run(pair.source, args)])
  expect(want.exitCode, `${want.stdout}${want.stderr}`).toBe(code)
  expect(settled(got, pair.compiled), args.join(' ')).toEqual(settled(want, pair.source))
  return got
}

const livingSpec = (on: Side): string =>
  readFileSync(join(on.project, 'openspec/specs/cap/spec.md'), 'utf8')

const forkedSchema = (on: Side): Record<string, string> =>
  hashTree(join(on.project, 'openspec/schemas/mine'))

/** A change OpenSpec left in flight: a `spec-driven` project with `demo` ready to archive. */
const IN_FLIGHT: Record<string, string> = {
  'openspec/config.yaml': 'schema: spec-driven\n',
  'openspec/specs/.gitkeep': '',
  'openspec/changes/demo/.openspec.yaml': 'schema: spec-driven\ncreated: 2026-01-05\n',
  'openspec/changes/demo/proposal.md':
    '## Why\n\nBecause a reader needs a longer explanation of this change than one short line.\n\n' +
    '## What Changes\n\n- one\n\n## Capabilities\n\n### New Capabilities\n\n- `cap`: a thing\n\n' +
    '## Impact\n\nnone\n',
  'openspec/changes/demo/design.md': '## Context\n\nc\n\n## Decisions\n\nd\n',
  'openspec/changes/demo/specs/cap/spec.md':
    '## ADDED Requirements\n\n### Requirement: R\n\nThe system SHALL do it.\n\n' +
    '#### Scenario: S\n\n- **WHEN** a\n- **THEN** b\n',
  'openspec/changes/demo/tasks.md': '## 1. T\n\n- [x] 1.1 done\n',
}

/** A project on OpenSpec's own default schema, with no change yet. */
const SPEC_DRIVEN: Record<string, string> = { 'openspec/config.yaml': 'schema: spec-driven\n' }

/** What an in-flight change goes through, in order: `sync-specs` writes before `archive` runs. */
const LIFECYCLE: readonly (readonly string[])[] = [
  ['status', '--change', 'demo'],
  ['status', '--change', 'demo', '--json'],
  ['instructions', 'proposal', '--change', 'demo'],
  ['instructions', 'specs', '--change', 'demo'],
  ['instructions', 'design', '--change', 'demo'],
  ['instructions', 'tasks', '--change', 'demo'],
  ['instructions', 'apply', '--change', 'demo', '--json'],
  ['validate', 'demo'],
  ['validate', 'demo', '--strict'],
  ['validate', 'demo', '--json'],
  ['apply', 'demo'],
  ['sync-specs', 'demo'],
  ['list', '--json'],
]

describe.skipIf(process.platform === 'win32')('the compiled binary and built-in schemas', () => {
  test('its runs reach no OpenSpec package, no node and no bun', () => {
    expect(Bun.which('node', { PATH: tools })).toBeNull()
    expect(Bun.which('bun', { PATH: tools })).toBeNull()
    for (const name of ['git', 'true', 'code'])
      expect(Bun.which(name, { PATH: tools })).toBe(join(tools, name))
    const { compiled } = twins({})
    // The places cospec looks for an installed copy: above the project and above the binary.
    for (const start of [realpathSync(compiled.project), realpathSync(dirname(binary))])
      for (let dir = start; dir !== dirname(dir); dir = dirname(dir))
        expect(existsSync(join(dir, 'node_modules/@fission-ai/openspec'))).toBe(false)
  })

  describe.each([
    ['before init', false],
    ['after init', true],
  ])('an in-flight spec-driven change, %s', (_, initialized) => {
    let pair: Twins

    beforeAll(async () => {
      pair = twins(IN_FLIGHT)
      if (!initialized) return
      const inits = await Promise.all(
        [pair.compiled, pair.source].map((on) =>
          run(on, ['init', '--harness', 'claude', '--no-gate']),
        ),
      )
      for (const init of inits) expect(init.exitCode, init.stderr).toBe(0)
    })

    test.each(LIFECYCLE.map((args) => [args.join(' '), args] as const))(
      'cospec %s',
      async (_name, args) => {
        await expectAsSource(pair, args)
      },
    )

    // One finding may differ: only the binary reports that it runs the embedded copy.
    test('cospec doctor --json resolves the schema', async () => {
      const [got, want] = await Promise.all(
        [pair.compiled, pair.source].map(async (on) => {
          const res = await run(on, ['doctor', '--json'])
          const doc = JSON.parse(normalized(res.stdout, on)) as {
            findings: { check: string; message: string }[]
          }
          return {
            exitCode: res.exitCode,
            findings: doc.findings.filter((finding) => finding.check !== 'openspec-resolve'),
          }
        }),
      )
      expect(got!.findings.map((f) => f.message).join('\n')).not.toContain('resolves nowhere')
      // Before `init` the managed files are missing, which is an error on both sides.
      expect(want!.exitCode).toBe(initialized ? 0 : 1)
      expect(got).toEqual(want!)
    })

    test('cospec archive demo --yes moves the change and leaves the living spec', async () => {
      await expectAsSource(pair, ['archive', 'demo', '--yes'])
      for (const { project } of [pair.compiled, pair.source]) {
        expect(existsSync(join(project, 'openspec/changes/demo'))).toBe(false)
        expect(readdirSync(join(project, 'openspec/changes/archive'))).toEqual([
          expect.stringMatching(/^\d{4}-\d{2}-\d{2}-demo$/),
        ])
      }
      expect(livingSpec(pair.compiled)).toContain('### Requirement: R')
      expect(livingSpec(pair.compiled)).toBe(livingSpec(pair.source))
    })
  })

  describe('the schema commands', () => {
    let pair: Twins

    beforeAll(() => {
      pair = twins(SPEC_DRIVEN)
    })

    /** Each path is a file or folder the binary extracted, inside its versioned folder. */
    function expectExtracted(paths: readonly string[]): void {
      const cache = realpathSync(join(pair.compiled.box.env.XDG_CACHE_HOME!, 'cospec'))
      for (const path of paths) {
        expect(existsSync(path), path).toBe(true)
        const [version, folder] = realpathSync(path)
          .slice(cache.length + 1)
          .split(sep)
        expect(realpathSync(path).startsWith(cache + sep), path).toBe(true)
        expect(version).toMatch(/^openspec-\d+\.\d+\.\d+-[0-9a-f]{16}$/)
        expect(folder).toBe('schemas')
      }
    }

    test('templates --json names templates that exist in the versioned folder', async () => {
      const got = await expectAsSource(pair, ['templates', '--schema', 'spec-driven', '--json'])
      const templates = Object.values(JSON.parse(got.stdout) as Record<string, { path: string }>)
      expect(templates).toHaveLength(4)
      expectExtracted(templates.map((template) => template.path))
    })

    test('schema which --json names a folder that exists in the versioned folder', async () => {
      const got = await expectAsSource(pair, ['schema', 'which', 'spec-driven', '--json'])
      expectExtracted([(JSON.parse(got.stdout) as { path: string }).path])
    })

    test.each(
      [
        ['templates', '--schema', 'spec-driven'],
        ['schema', 'which', 'spec-driven'],
        ['schema', 'validate', 'spec-driven'],
        ['schema', 'validate', 'spec-driven', '--json'],
        ['schemas'],
        ['schemas', '--json'],
      ].map((args) => [args.join(' '), args] as const),
    )('cospec %s', async (_, args) => {
      await expectAsSource(pair, args)
    })

    test('schema fork spec-driven copies the tree a source run copies', async () => {
      await expectAsSource(pair, ['schema', 'fork', 'spec-driven', 'mine'])
      expect(Object.keys(forkedSchema(pair.source))).toContain('schema.yaml')
      expect(forkedSchema(pair.compiled)).toEqual(forkedSchema(pair.source))
    })
  })

  describe('a new spec-driven change', () => {
    let pair: Twins

    beforeAll(() => {
      pair = twins(SPEC_DRIVEN)
    })

    test.each([
      ['new spec-driven a', 'a', ['new', 'spec-driven', 'a']],
      ['new change b --schema spec-driven', 'b', ['new', 'change', 'b', '--schema', 'spec-driven']],
      ['new change c, from the config default', 'c', ['new', 'change', 'c']],
    ])('cospec %s', async (_, slug, args) => {
      await expectAsSource(pair, args)
      const written = (on: Side) =>
        normalized(
          readFileSync(join(on.project, 'openspec/changes', slug, '.openspec.yaml'), 'utf8'),
          on,
        )
      expect(written(pair.compiled)).toContain('schema: spec-driven')
      expect(written(pair.compiled)).toBe(written(pair.source))
    })
  })

  // The bundle's package tier is inside the versioned folder, so nothing beside that folder in the
  // cache is a built-in schema.
  test('a schema planted at <cache>/cospec/schemas is neither listed nor resolved', async () => {
    const pair = twins(SPEC_DRIVEN)
    writeFiles(join(pair.compiled.box.env.XDG_CACHE_HOME!, 'cospec/schemas/decoy'), {
      'schema.yaml':
        'name: decoy\nversion: 1\nartifacts:\n  - id: proposal\n    generates: proposal.md\n' +
        '    template: proposal.md\n    description: d\n    requires: []\n',
      'templates/proposal.md': '## Why\n',
    })
    const listed = await run(pair.compiled, ['schemas', '--json'])
    expect(listed.stdout).not.toContain('decoy')
    await expectAsSource(pair, ['schemas', '--json'])
    await expectAsSource(pair, ['schema', 'which', 'decoy', '--json'], 1)
    await expectAsSource(pair, ['templates', '--schema', 'decoy', '--json'], 1)
  })

  // The binary finds a built-in schema by path, so a name reads as a path does: a `./` drops out
  // on every system, and another case names the schema where the volume folds case (macOS and
  // Windows by default) and nowhere else. cospec's own readers answer the same way.
  describe('a built-in name written another way', () => {
    /** 0 where this volume finds `spec-driven` by another case, 1 where it does not. */
    const otherCase = existsSync(join(PACKAGE_DIR, 'schemas/Spec-Driven/schema.yaml')) ? 0 : 1

    test.each(
      [
        ['status', '--change', 'demo', '--schema', 'Spec-Driven'],
        ['status', '--change', 'demo', '--schema', 'Spec-Driven', '--json'],
        ['status', '--all', '--schema', 'Spec-Driven'],
        ['status', '--all', '--schema', 'Spec-Driven', '--json'],
      ].map((args) => [args.join(' '), args] as const),
    )('cospec %s', async (_, args) => {
      await expectAsSource(twins(IN_FLIGHT), args, otherCase)
    })

    describe.each([
      ['Spec-Driven', otherCase],
      ['./spec-driven', 0],
      ['../schemas/spec-driven', 0],
    ])('a change whose schema is %s', (name, code) => {
      let pair: Twins

      beforeAll(() => {
        pair = twins({
          ...IN_FLIGHT,
          'openspec/changes/demo/.openspec.yaml': `schema: ${name}\ncreated: 2026-01-05\n`,
        })
      })

      test('cospec validate, sync-specs and archive', async () => {
        await expectAsSource(pair, ['validate', 'demo', '--strict'], code)
        await expectAsSource(pair, ['sync-specs', 'demo'], code)
        await expectAsSource(pair, ['archive', 'demo', '--yes'], code)
      })
    })
  })

  // An installed copy is read as it always was: `validate`, `sync-specs` and `archive` take its
  // schema for present when the file is there, a link that leaves its folder included.
  test('a project copy whose schema.yaml is a link out of the package', async () => {
    const on = side((args) => [binary, ...args], IN_FLIGHT)
    const modules = join(on.project, 'node_modules')
    const copy = join(modules, '@fission-ai/openspec')
    cpSync(PACKAGE_DIR, copy, { recursive: true })
    // Its dependencies, from beside the installed package.
    const beside = dirname(dirname(realpathSync(PACKAGE_DIR)))
    for (const name of readdirSync(beside))
      if (name !== '@fission-ai') symlinkSync(join(beside, name), join(modules, name))
    const outside = join(on.box.root, 'schema.yaml')
    const linked = join(copy, 'schemas/spec-driven/schema.yaml')
    cpSync(linked, outside)
    rmSync(linked)
    symlinkSync(outside, linked)

    // The control: the project's copy is the one in use.
    const which = await run(on, ['schema', 'which', 'spec-driven', '--json'])
    expect((JSON.parse(which.stdout) as { path: string }).path).toBe(
      realpathSync(join(copy, 'schemas/spec-driven')),
    )
    for (const args of [
      ['validate', 'demo'],
      ['sync-specs', 'demo'],
      ['archive', 'demo', '--yes', '--force-incomplete'],
    ]) {
      const res = await run(on, args)
      expect(res.exitCode, `${args.join(' ')}\n${res.stdout}${res.stderr}`).toBe(0)
    }
  })

  // Guards: the two handovers start their program with no other runtime in reach.
  describe('a handover command', () => {
    let on: Side

    beforeAll(async () => {
      on = side((args) => [binary, ...args], {})
      const created = await run(on, ['workset', 'create', 'w', '--member', '.', '--tool', 'code'])
      expect(created.exitCode, `${created.stdout}${created.stderr}`).toBe(0)
    })

    /** What the `code` stub was started with since the last call. */
    function takeOpened(): string {
      const args = readFileSync(opened, 'utf8')
      rmSync(opened)
      return args
    }

    test('workset open --tool code, with no terminal', async () => {
      const res = await run(on, ['workset', 'open', 'w', '--tool', 'code'])
      expect(res.exitCode, `${res.stdout}${res.stderr}`).toBe(0)
      expect(takeOpened()).toContain('w.code-workspace')
    })

    test('workset open --tool code, handed the terminal', async () => {
      const res = await ptyRun(on.box, on.argv(['workset', 'open', 'w', '--tool', 'code']), {
        cwd: on.project,
        env: on.env,
      })
      expect(res.exitCode, res.output).toBe(0)
      expect(takeOpened()).toContain('w.code-workspace')
    })

    test('config edit with EDITOR=true', async () => {
      const res = await cospecBin(binary, ['config', 'edit'], {
        cwd: on.project,
        env: { ...on.env, EDITOR: 'true' },
      })
      expect(res.exitCode, `${res.stdout}${res.stderr}`).toBe(0)
    })

    // `config edit` makes no wrapped call before the handover, so only the handover's own version
    // assertion stops a project copy out of the accepted range.
    test('config edit starts no project copy out of the accepted range', async () => {
      const project = join(on.box.root, 'out-of-range')
      writeFiles(join(project, 'node_modules/@fission-ai/openspec'), {
        'package.json': '{ "version": "2.0.0" }\n',
        'bin/openspec.js': "console.log('started')\n",
      })
      const res = await cospecBin(binary, ['config', 'edit'], {
        cwd: project,
        env: { ...on.env, EDITOR: 'true' },
      })
      expect(res.exitCode, `${res.stdout}${res.stderr}`).toBe(1)
      expect(res.stderr).toContain('wrapped openspec is 2.0.0')
      expect(res.stdout).toBe('')
    })
  })
})
