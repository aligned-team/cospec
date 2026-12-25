// cospec runs the OpenSpec it ships and no other. A project that holds a copy of its own, in its
// `node_modules` or a parent's, beside the npm launcher or on `NODE_PATH`, gets the answers of a
// project that holds none, from every install. The wrapped runtime reads no `tsconfig.json` or
// `jsconfig.json` of the working directory and does not receive `BUN_OPTIONS` or
// `BUN_INSPECT_PRELOAD`, so a project or shell that has them gets the same answers.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cpSync, existsSync, linkSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { PINNED_OPENSPEC_VERSION } from '../../src/core/openspec.ts'
import { compiledCospec, hostPlatform } from '../fixtures/compiled-binary.ts'
import {
  cleanupAll,
  cospecBin,
  entryArgv,
  homeSandbox,
  REPO_ROOT,
  SOURCE_RUN_FLAGS,
  type SpawnResult,
  writeFiles,
} from '../fixtures/support.ts'

// Runs the whole compiled CLI: cli.ts's command registry reaches every module, so
// `bun test --changed` selects this file whatever changes in src.
import '../../src/cli.ts'

setDefaultTimeout(120_000)
afterAll(cleanupAll)

/** The file a project's copy adds a line to when it runs. */
let ran = ''

/** A `node_modules/@fission-ai/openspec` at `version` under `dir`, which records that it ran. */
function install(dir: string, version: string): void {
  writeFiles(join(dir, 'node_modules/@fission-ai/openspec'), {
    'package.json': JSON.stringify({ name: '@fission-ai/openspec', version, type: 'module' }),
    'bin/openspec.js':
      `import { appendFileSync } from 'node:fs'\n` +
      `appendFileSync(${JSON.stringify(ran)}, 'ran\\n')\nconsole.log('${version}')\n`,
    'schemas/own-copy/schema.yaml': 'name: own-copy\nversion: 1\nartifacts: []\n',
  })
}

/** A project copy's bin, from the directory that holds its `node_modules`. */
const COPY_BIN = 'node_modules/@fission-ai/openspec/bin/openspec.js'

/** A `file` in `dir` with a `paths` entry. */
function writePathsFile(dir: string, file: string): void {
  writeFiles(dir, {
    [file]: JSON.stringify({ compilerOptions: { paths: { '*': [`./${COPY_BIN}`] } } }),
  })
}

/** An npm layout: the launcher and the platform package under one `node_modules`. */
function npmLayout(binary: string, beside?: string): string[] {
  const { root } = homeSandbox()
  const { dir, binName } = hostPlatform()
  const packages = join(root, 'node_modules/@aligned-team')
  const cli = join(REPO_ROOT, 'apps/cli')
  mkdirSync(join(packages, `cospec-${dir}`, 'bin'), { recursive: true })
  cpSync(join(cli, 'bin'), join(packages, 'cospec/bin'), { recursive: true })
  cpSync(join(cli, 'package.json'), join(packages, 'cospec/package.json'))
  cpSync(join(cli, 'npm', dir, 'package.json'), join(packages, `cospec-${dir}`, 'package.json'))
  linkSync(binary, join(packages, `cospec-${dir}`, 'bin', binName))
  if (beside !== undefined) install(root, beside)
  const node = Bun.which('node')
  if (node === null) throw new Error('no node on PATH')
  return [node, join(packages, 'cospec/bin/cospec.js')]
}

/** A `spec-driven` project with one change ready to archive. */
const FILES: Record<string, string> = {
  'openspec/config.yaml': 'schema: spec-driven\n',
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

/** One command per route to OpenSpec: relayed, delegated, handed over, or only described. */
const COMMANDS: readonly (readonly string[])[] = [
  ['version'],
  ['version', '--json'],
  ['doctor', '--json'],
  ['schemas', '--json'],
  ['templates', '--schema', 'spec-driven', '--json'],
  ['list', '--all', '--json'],
  ['status', '--change', 'demo', '--json'],
  ['instructions', 'proposal', '--change', 'demo'],
  ['validate', 'demo', '--strict'],
  ['validate', '--archived'],
  ['config', 'edit'],
  ['config', 'reset', '--all'],
  ['feedback', 'x', '--json'],
  ['new', 'fix', 'one'],
  ['archive', 'demo', '--yes'],
]

interface Variant {
  readonly name: string
  /** Sets the variant up: `project` is the working directory, `root` its parent. */
  readonly setup: (project: string, root: string) => Record<string, string> | void
}

const VARIANTS: readonly Variant[] = [
  { name: 'its own 1.16.0', setup: (project) => install(project, '1.16.0') },
  { name: 'its own 2.0.0', setup: (project) => install(project, '2.0.0') },
  { name: "a parent's 1.16.0", setup: (_, root) => install(root, '1.16.0') },
  {
    name: 'its own 2.0.0 and the old drift setting',
    setup: (project) => {
      install(project, '2.0.0')
      return { COSPEC_ALLOW_OPENSPEC_DRIFT: '1' }
    },
  },
  {
    name: 'a copy on NODE_PATH',
    setup: (_, root) => {
      install(join(root, 'elsewhere'), '2.0.0')
      return { NODE_PATH: join(root, 'elsewhere/node_modules') }
    },
  },
  {
    name: 'a tsconfig.json of its own',
    setup: (project) => {
      install(project, '1.16.0')
      writePathsFile(project, 'tsconfig.json')
    },
  },
  {
    name: "a parent's jsconfig.json",
    setup: (_, root) => {
      install(root, '1.16.0')
      writePathsFile(root, 'jsconfig.json')
    },
  },
  {
    name: 'BUN_OPTIONS set',
    setup: (project) => {
      install(project, '1.16.0')
      return { BUN_OPTIONS: `./${COPY_BIN}` }
    },
  },
  {
    name: 'BUN_INSPECT_PRELOAD set',
    setup: (project) => {
      install(project, '1.16.0')
      return { BUN_INSPECT_PRELOAD: `./${COPY_BIN}` }
    },
  },
]

/** Every command of `COMMANDS` in a new project, in order, its own paths and times named alike. */
async function session(
  program: readonly string[],
  setup?: Variant['setup'],
): Promise<SpawnResult[]> {
  const box = homeSandbox()
  const project = join(box.root, 'project')
  mkdirSync(project)
  Bun.spawnSync(['git', 'init', '-q'], { cwd: project })
  writeFiles(project, FILES)
  const env = { ...box.env, EDITOR: 'true', PATH: '/usr/bin:/bin', ...setup?.(project, box.root) }
  const named = (text: string): string =>
    text
      .replaceAll(realpathSync(box.root), '<box>')
      .replaceAll(box.root, '<box>')
      .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '<time>')
      .replace(/"durationMs": \d+/g, '"durationMs": 0')
  const answers: SpawnResult[] = []
  for (const args of COMMANDS) {
    const [bin, ...rest] = [...program, ...args]
    const res = await cospecBin(bin!, rest, { cwd: project, env })
    answers.push({ ...res, stdout: named(res.stdout), stderr: named(res.stderr) })
  }
  return answers
}

describe.skipIf(process.platform === 'win32')('cospec runs only the OpenSpec it ships', () => {
  let binary = ''

  beforeAll(() => {
    ran = join(homeSandbox().root, 'ran')
    binary = compiledCospec()
  })

  test('control: a project copy records that it ran', () => {
    const { root } = homeSandbox()
    install(root, '1.16.0')
    const copy = join(root, COPY_BIN)
    Bun.spawnSync([process.execPath, ...SOURCE_RUN_FLAGS, copy])
    expect(readFileSync(ran, 'utf8')).toBe('ran\n')
  })

  const layouts: [name: string, program: () => string[], variants: readonly Variant[]][] = [
    ['the standalone binary', () => [binary], VARIANTS],
    [
      'an npm install',
      () => npmLayout(binary),
      VARIANTS.filter(({ name }) => /^its own 2\.0\.0$|^a tsconfig|^BUN_OPTIONS/.test(name)),
    ],
    ['an npm install with OpenSpec 1.16.0 beside it', () => npmLayout(binary, '1.16.0'), []],
  ]
  for (const [layout, program, variants] of layouts)
    test(`${layout}: every command runs the shipped OpenSpec`, async () => {
      const before = existsSync(ran) ? readFileSync(ran, 'utf8') : ''
      const run = program()
      const [plain, ...rest] = await Promise.all([
        session(run),
        ...variants.map((variant) => session(run, variant.setup)),
      ])
      for (const [at, args] of COMMANDS.entries()) {
        const want = plain![at]!
        expect(want.stdout + want.stderr, args.join(' ')).not.toContain('own-copy')
        for (const [i, variant] of variants.entries())
          expect(rest[i]![at]!, `${args.join(' ')}, with ${variant.name}`).toEqual(want)
      }
      const version = JSON.parse(plain![1]!.stdout) as { openspec: Record<string, unknown> }
      expect(version.openspec).toEqual({
        version: PINNED_OPENSPEC_VERSION,
        source: 'embedded',
        inRange: true,
        range: PINNED_OPENSPEC_VERSION,
      })
      const checks = (JSON.parse(plain![2]!.stdout) as { findings: { check: string }[] }).findings
      expect(checks.map((f) => f.check)).not.toContain('openspec-resolve')
      expect(checks.map((f) => f.check)).not.toContain('openspec-version')
      expect(existsSync(ran) ? readFileSync(ran, 'utf8') : '').toBe(before)
    })

  test('a source run reads no tsconfig.json of its working directory', async () => {
    const box = homeSandbox()
    install(box.root, '1.16.0')
    writePathsFile(box.root, 'tsconfig.json')
    const before = existsSync(ran) ? readFileSync(ran, 'utf8') : ''
    const [bin, ...args] = entryArgv(['schemas', '--json'])
    const res = await cospecBin(bin!, args, { cwd: box.root, env: box.env })
    expect(res.exitCode, res.stderr).toBe(0)
    expect(res.stdout).toContain('spec-driven')
    expect(existsSync(ran) ? readFileSync(ran, 'utf8') : '').toBe(before)
  })

  test('a source run runs the embedded copy too', async () => {
    const box = homeSandbox()
    const cache = join(box.root, 'cache')
    const [bin, ...args] = entryArgv(['schema', 'which', 'spec-driven', '--json'])
    const res = await cospecBin(bin!, args, {
      cwd: box.root,
      env: { ...box.env, XDG_CACHE_HOME: cache },
    })
    expect(res.exitCode, res.stderr).toBe(0)
    const { path } = JSON.parse(res.stdout) as { path: string }
    expect(dirname(dirname(dirname(path)))).toBe(join(realpathSync(cache), 'cospec'))
  })
})
