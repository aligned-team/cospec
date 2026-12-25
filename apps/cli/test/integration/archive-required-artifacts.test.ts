// `cospec archive` holds a stamped, cospec-typed change to the artifacts its type requires
// (issue #144): the set `apply` computes at the stamped version, skip-specs included. A change
// without a stamp, or on a schema cospec does not type, is not held to it.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { completeChange } from '../fixtures/complete-change.ts'
import { cleanupAll, cospec, mkTempRepo, writeFiles } from '../fixtures/support.ts'
import { TYPES } from './support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/apply.ts'
import '../../src/commands/archive.ts'
import '../../src/commands/init.ts'
import '../../src/commands/list.ts'
import '../../src/commands/new.ts'
import '../../src/commands/schema.ts'
import '../../src/commands/status.ts'
import '../../src/commands/sync-specs.ts'
import '../../src/commands/validate.ts'

afterAll(cleanupAll)

type Type = (typeof TYPES)[number]

const LIGHT = ['proposal.md', 'blocking-changes.md', 'tasks.md']
const LEDGER = ['proposal.md', 'blocking-changes.md', 'verification.md', 'tasks.md']

/** What each type requires, from the docs' matrix and not from the code under test. */
const REQUIRED: Record<Type, readonly string[]> = {
  build: LIGHT,
  chore: LIGHT,
  ci: LIGHT,
  docs: LIGHT,
  feat: ['proposal.md', 'blocking-changes.md', 'specs/**/*.md', 'verification.md', 'tasks.md'],
  fix: LEDGER,
  perf: LEDGER,
  refactor: ['proposal.md', 'blocking-changes.md', 'design.md', 'verification.md', 'tasks.md'],
  revert: LIGHT,
  style: LIGHT,
  test: LIGHT,
}

const LEDGER_TYPES = TYPES.filter((type) => REQUIRED[type].includes('verification.md'))

/** Every required artifact of every type but the ledger, which has its own gate. */
const HOLES = TYPES.flatMap((type) =>
  REQUIRED[type].filter((file) => file !== 'verification.md').map((file) => ({ type, file })),
)

const holeName = (type: Type, file: string): string =>
  `${type}-no-${file.startsWith('specs/') ? 'specs' : file.replace('.md', '')}`

/** `files` without the artifact `generates` names. */
function without(files: Record<string, string>, ...generates: string[]): Record<string, string> {
  const gone = (path: string): boolean =>
    generates.some((g) => (g === 'specs/**/*.md' ? path.startsWith('specs/') : path === g))
  return Object.fromEntries(Object.entries(files).filter(([path]) => !gone(path)))
}

/** Nothing but the yaml: a change that was never written. */
const unwritten = (files: Record<string, string>): Record<string, string> => ({
  '.openspec.yaml': files['.openspec.yaml']!,
})

const OPEN_TASKS = '## 1. Implementation\n\n- [ ] 1.1 Guard the widget parser\n'

/** `files` with the ledger row planned: written, valid, and unresolved. */
const planned = (files: Record<string, string>): Record<string, string> => ({
  ...files,
  'verification.md': files['verification.md']!.replace('- [x]', '- [ ]'),
})

const OFFER = 're-run with --force-incomplete to archive anyway.\n'
const NOT_LIFTED =
  '--force-incomplete does not lift verification.md; the ledger has to exist and be resolved.\n'

let template: string

beforeAll(async () => {
  template = mkTempRepo({ fixture: 'fresh', git: true })
  const init = await cospec(['init', '--harness', 'none', '--no-gate', '--yes'], { cwd: template })
  expect(init.exitCode).toBe(0)
})

/** An initialized repository of the test's own. */
function repo(): string {
  const root = mkTempRepo()
  cpSync(template, root, { recursive: true })
  return root
}

function writeChange(root: string, name: string, files: Record<string, string>): void {
  writeFiles(
    root,
    Object.fromEntries(
      Object.entries(files).map(([path, body]) => [`openspec/changes/${name}/${path}`, body]),
    ),
  )
}

// `chmod 000` denies neither root nor Windows, so a row that needs the denial is skipped there.
const CANNOT_LOCK = process.platform === 'win32' || process.getuid?.() === 0

const active = (root: string, name: string): boolean =>
  existsSync(join(root, 'openspec/changes', name))

function archiveEntries(root: string): string[] {
  const dir = join(root, 'openspec/changes/archive')
  return existsSync(dir) ? readdirSync(dir).toSorted() : []
}

/** The files a refusal lists on stderr. */
const listed = (stderr: string): string[] =>
  stderr
    .split('\n')
    .filter((line) => line.startsWith('  - '))
    .map((line) => line.slice(4))

async function archive(root: string, name: string, ...flags: string[]) {
  return cospec(['archive', name, ...flags], { cwd: root })
}

interface Document {
  change: string
  archived: boolean
  reason?: string
  archive: unknown
  status: { severity: string; code: string; message: string; fix?: string }[]
}

async function archiveDocument(root: string, name: string, ...flags: string[]) {
  const res = await archive(root, name, ...flags, '--json')
  return { exitCode: res.exitCode, doc: JSON.parse(res.stdout) as Document }
}

/** `archive` moved `name` into the archive. */
async function expectArchived(root: string, name: string, ...flags: string[]): Promise<void> {
  const res = await archive(root, name, ...flags)
  expect({ exit: res.exitCode, stderr: res.stderr }).toMatchObject({ exit: 0 })
  expect(active(root, name)).toBe(false)
  expect(archiveEntries(root).some((entry) => entry.endsWith(`-${name}`))).toBe(true)
}

/** `archive` refused `name` for exactly `files`, and nothing moved. */
async function expectMissing(
  root: string,
  name: string,
  files: readonly string[],
  ...flags: string[]
): Promise<string> {
  const before = archiveEntries(root)
  const res = await archive(root, name, ...flags)
  expect({ exit: res.exitCode, files: listed(res.stderr) }).toEqual({ exit: 1, files: [...files] })
  expect(res.stderr).toContain(
    `cospec archive: ${files.length} required artifact(s) were never written — refusing to archive:\n`,
  )
  expect(active(root, name)).toBe(true)
  expect(archiveEntries(root)).toEqual(before)
  return res.stderr
}

describe('a complete change of each type', () => {
  for (const type of TYPES)
    test(`${type}: validates strictly and archives`, async () => {
      const root = repo()
      writeChange(root, 'whole', completeChange(type))
      const valid = await cospec(['validate', 'whole', '--strict'], { cwd: root })
      expect({ exit: valid.exitCode, out: valid.stdout }).toMatchObject({ exit: 0 })
      await expectArchived(root, 'whole')
    })
})

describe('an unwritten change of each type', () => {
  for (const type of TYPES)
    test(`${type}: apply and archive both refuse it, archive naming every file`, async () => {
      const root = repo()
      writeChange(root, 'tidy', unwritten(completeChange(type)))
      expect((await cospec(['apply', 'tidy'], { cwd: root })).exitCode).toBe(2)
      const stderr = await expectMissing(root, 'tidy', REQUIRED[type])
      expect(stderr).toContain('next: cospec instructions proposal --change tidy\n')
      expect(stderr).toContain(
        REQUIRED[type].includes('verification.md') ? NOT_LIFTED : `or ${OFFER}`,
      )
      expect(stderr.includes('re-run with --skip-specs')).toBe(
        REQUIRED[type].includes('specs/**/*.md'),
      )
    })
})

describe('one required artifact missing', () => {
  for (const { type, file } of HOLES)
    test(`${type} without ${file}: only that file is named`, async () => {
      const root = repo()
      writeChange(root, 'hole', without(completeChange(type), file))
      await expectMissing(root, 'hole', [file])
    })
})

describe('the ledger alone is left to archive/verification-incomplete', () => {
  for (const type of LEDGER_TYPES)
    for (const flags of [[], ['--force-incomplete']])
      test([`${type} without verification.md`, ...flags].join(' '), async () => {
        const root = repo()
        writeChange(root, 'noledger', without(completeChange(type), 'verification.md'))
        const res = await archive(root, 'noledger', ...flags)
        expect(res.exitCode).toBe(1)
        expect(res.stderr).toContain('  verification.md does not exist yet\n')
        const { doc } = await archiveDocument(root, 'noledger', ...flags)
        expect(doc.reason).toBe('archive/verification-incomplete')
        expect(active(root, 'noledger')).toBe(true)
      })
})

describe('what lifts the gate', () => {
  test('--force-incomplete archives a chore with nothing written', async () => {
    const root = repo()
    writeChange(root, 'tidy', unwritten(completeChange('chore')))
    await expectArchived(root, 'tidy', '--force-incomplete')
  })

  test('--force-incomplete never lifts an absent enforced ledger', async () => {
    const root = repo()
    writeChange(root, 'r', without(completeChange('refactor'), 'design.md', 'verification.md'))
    const { exitCode, doc } = await archiveDocument(root, 'r', '--force-incomplete')
    expect({ exitCode, reason: doc.reason }).toEqual({
      exitCode: 1,
      reason: 'archive/verification-incomplete',
    })
    expect(active(root, 'r')).toBe(true)
  })

  for (const flags of [['--yes'], ['--no-validate'], ['--yes', '--no-validate']])
    test(`${flags.join(' ')} does not lift it`, async () => {
      const root = repo()
      writeChange(root, 'tidy', unwritten(completeChange('chore')))
      const stderr = await expectMissing(root, 'tidy', REQUIRED.chore, ...flags)
      expect(stderr.includes('the required-artifacts gate')).toBe(flags.includes('--no-validate'))
    })
})

describe('an unresolved ledger withdraws the --force-incomplete offer', () => {
  /** The refusal text and `--json` fix name the ledger, and the flag is indeed refused. */
  async function expectWithdrawn(root: string, name: string, fix: string): Promise<void> {
    const res = await archive(root, name)
    expect(res.exitCode).toBe(1)
    expect(res.stderr).toContain(NOT_LIFTED)
    expect(res.stderr).not.toContain(OFFER)
    const { doc } = await archiveDocument(root, name)
    expect(doc.status[0]!.fix).toBe(fix)
    const forced = await archiveDocument(root, name, '--force-incomplete')
    expect(forced.doc.reason).toBe('archive/verification-incomplete')
    expect(active(root, name)).toBe(true)
  }

  for (const type of LEDGER_TYPES)
    test(`${type}: a planned ledger beside a missing artifact`, async () => {
      const root = repo()
      writeChange(root, 'p', planned(without(completeChange(type), 'blocking-changes.md')))
      await expectWithdrawn(
        root,
        'p',
        'Write them, starting with cospec instructions blocking-changes --change p. --force-incomplete does not lift verification.md.',
      )
    })

  const TASKS_FIX = 'Complete the tasks. --force-incomplete does not lift verification.md.'

  test('a planned ledger beside an open task', async () => {
    const root = repo()
    writeChange(root, 'o', { ...planned(completeChange('feat')), 'tasks.md': OPEN_TASKS })
    await expectWithdrawn(root, 'o', TASKS_FIX)
  })

  test('an absent ledger beside an open task', async () => {
    const root = repo()
    const files = without(completeChange('fix'), 'verification.md')
    writeChange(root, 'o', { ...files, 'tasks.md': OPEN_TASKS })
    await expectWithdrawn(root, 'o', TASKS_FIX)
  })

  test.skipIf(CANNOT_LOCK)('a ledger that cannot be read keeps the tasks refusal', async () => {
    const root = repo()
    writeChange(root, 'o', { ...completeChange('feat'), 'tasks.md': OPEN_TASKS })
    const ledger = join(root, 'openspec/changes/o/verification.md')
    chmodSync(ledger, 0o000)
    try {
      const { exitCode, doc } = await archiveDocument(root, 'o', '--no-validate')
      expect({ exitCode, reason: doc.reason, fix: doc.status[0]!.fix }).toEqual({
        exitCode: 1,
        reason: 'tasks-incomplete',
        fix: TASKS_FIX,
      })
    } finally {
      chmodSync(ledger, 0o644)
    }
  })

  test('a resolved ledger beside an open task keeps the offer, and the flag archives', async () => {
    const root = repo()
    writeChange(root, 'o', { ...completeChange('feat'), 'tasks.md': OPEN_TASKS })
    const res = await archive(root, 'o')
    expect(res.stderr).toContain(OFFER)
    await expectArchived(root, 'o', '--force-incomplete')
  })

  test('an unstamped feat enforces no ledger and keeps the offer', async () => {
    const root = repo()
    const files = planned(completeChange('feat', { stamp: 'none' }))
    writeChange(root, 'u', { ...files, 'tasks.md': OPEN_TASKS })
    const res = await archive(root, 'u')
    expect(res.stderr).toContain(OFFER)
    expect(res.stderr).not.toContain('verification.md')
    await expectArchived(root, 'u', '--force-incomplete')
  })
})

describe('skip-specs', () => {
  test('--skip-specs satisfies specs', async () => {
    const root = repo()
    writeChange(root, 'f', without(completeChange('feat'), 'specs/**/*.md'))
    await expectArchived(root, 'f', '--skip-specs')
  })

  test('skip_specs: true satisfies specs', async () => {
    const root = repo()
    const files = completeChange('feat', { yamlExtra: 'skip_specs: true\n' })
    writeChange(root, 'f', without(files, 'specs/**/*.md'))
    await expectArchived(root, 'f')
  })

  test('--skip-specs satisfies nothing else', async () => {
    const root = repo()
    writeChange(root, 'f', without(completeChange('feat'), 'proposal.md', 'specs/**/*.md'))
    await expectMissing(root, 'f', ['proposal.md'], '--skip-specs')
  })
})

describe('changes the gate does not apply to', () => {
  test('an unstamped chore with nothing written archives', async () => {
    const root = repo()
    writeChange(root, 'tidy', unwritten(completeChange('chore', { stamp: 'none' })))
    await expectArchived(root, 'tidy')
  })

  test('an unstamped fix without a ledger archives', async () => {
    const root = repo()
    const files = completeChange('fix', { stamp: 'none' })
    writeChange(root, 'u', without(files, 'verification.md'))
    await expectArchived(root, 'u')
  })

  // Stamped, so only the schema keeps the gate off them. `skip_specs: true` is what `new` writes
  // for a schema with no specs artifact, and what lets the binary archive one with no delta.
  const STAMPED = 'x-cospec-schema-version: 2\n'

  test('a change on a project-local custom schema archives unwritten', async () => {
    const root = repo()
    const fork = await cospec(['schema', 'fork', 'chore', 'my-custom'], { cwd: root })
    expect(fork.exitCode).toBe(0)
    expect((await cospec(['new', 'my-custom', 'own'], { cwd: root })).exitCode).toBe(0)
    appendFileSync(join(root, 'openspec/changes/own/.openspec.yaml'), STAMPED)
    await expectArchived(root, 'own')
  })

  test("a change on OpenSpec's spec-driven schema archives unwritten", async () => {
    const root = repo()
    writeChange(root, 'upstream', {
      '.openspec.yaml': `schema: spec-driven\ncreated: 2026-07-06\nskip_specs: true\n${STAMPED}`,
    })
    await expectArchived(root, 'upstream')
  })
})

describe('legacy stamps and grandfathered versions', () => {
  test('a schemaVersion 1 fix without a ledger archives', async () => {
    const root = repo()
    const files = completeChange('fix', { stamp: 'legacy', version: 1 })
    writeChange(root, 'v1', without(files, 'verification.md'))
    await expectArchived(root, 'v1')
  })

  test('the same without tasks.md is refused, and the ledger is not named', async () => {
    const root = repo()
    const files = completeChange('fix', { stamp: 'legacy', version: 1 })
    writeChange(root, 'v1', without(files, 'verification.md', 'tasks.md'))
    const stderr = await expectMissing(root, 'v1', ['tasks.md'])
    expect(stderr).not.toContain('verification.md')
  })

  test('a schemaVersion 2 chore with nothing written is refused', async () => {
    const root = repo()
    writeChange(root, 'tidy', unwritten(completeChange('chore', { stamp: 'legacy' })))
    await expectMissing(root, 'tidy', REQUIRED.chore)
  })
})

describe('--json', () => {
  test('the refusal is one document with the keys of the tasks-gate refusal', async () => {
    const root = repo()
    writeChange(root, 'tidy', unwritten(completeChange('chore')))
    writeChange(root, 'open', { ...completeChange('chore'), 'tasks.md': OPEN_TASKS })
    const tasks = await archiveDocument(root, 'open')
    expect(tasks.doc.reason).toBe('tasks-incomplete')

    const { exitCode, doc } = await archiveDocument(root, 'tidy')
    expect(exitCode).toBe(1)
    expect(Object.keys(doc).toSorted()).toEqual(Object.keys(tasks.doc).toSorted())
    expect(doc).toMatchObject({
      change: 'tidy',
      archived: false,
      archive: null,
      reason: 'missing-artifacts',
    })
    expect(doc.status).toEqual([
      {
        severity: 'error',
        code: 'archive_artifacts_missing',
        message:
          "3 required artifact(s) were never written for change 'tidy': proposal.md, blocking-changes.md, tasks.md.",
        fix: 'Write them, starting with cospec instructions proposal --change tidy, or rerun with --force-incomplete.',
      },
    ])
    expect(active(root, 'tidy')).toBe(true)
  })

  test('with the ledger among the missing, the fix does not offer --force-incomplete', async () => {
    const root = repo()
    writeChange(root, 'f', unwritten(completeChange('fix')))
    const { doc } = await archiveDocument(root, 'f')
    expect(doc.status[0]!.fix).toContain('--force-incomplete does not lift verification.md.')
    expect(doc.status[0]!.fix).not.toContain('rerun with --force-incomplete')
  })
})

describe('a store', () => {
  test('is refused there, and the next command names the store', async () => {
    const workspace = mkTempRepo()
    const store = join(workspace, 'store')
    cpSync(template, store, { recursive: true })
    mkdirSync(join(store, '.openspec-store'), { recursive: true })
    writeFileSync(join(store, '.openspec-store', 'store.yaml'), 'version: 1\nid: pilot-store\n')
    const registry = join(workspace, 'xdg', 'openspec', 'stores')
    mkdirSync(registry, { recursive: true })
    writeFileSync(
      join(registry, 'registry.yaml'),
      `version: 1\nstores:\n  pilot-store:\n    backend:\n      type: git\n      local_path: ${store}\n`,
    )
    writeChange(store, 'tidy', unwritten(completeChange('chore')))

    const opts = { cwd: workspace, env: { XDG_DATA_HOME: join(workspace, 'xdg') } }
    const res = await cospec(['archive', 'tidy', '--store', 'pilot-store'], opts)
    expect({ exit: res.exitCode, files: listed(res.stderr) }).toEqual({
      exit: 1,
      files: [...REQUIRED.chore],
    })
    expect(res.stderr).toContain(
      'next: cospec instructions proposal --change tidy --store pilot-store\n',
    )
    const json = await cospec(['archive', 'tidy', '--store', 'pilot-store', '--json'], opts)
    expect((JSON.parse(json.stdout) as Document).status[0]!.fix).toContain(
      'cospec instructions proposal --change tidy --store pilot-store',
    )
    expect(active(store, 'tidy')).toBe(true)
  })
})

describe('the order of refusals', () => {
  test('a missing artifact is reported before an open task', async () => {
    const root = repo()
    const files = without(completeChange('refactor'), 'design.md')
    writeChange(root, 'r', { ...files, 'tasks.md': OPEN_TASKS })
    const stderr = await expectMissing(root, 'r', ['design.md'])
    expect(stderr).not.toContain('incomplete task')
  })

  test('a validation error is reported before a missing artifact', async () => {
    const root = repo()
    const files = without(completeChange('chore'), 'proposal.md')
    writeChange(root, 'c', { ...files, 'tasks.md': `${files['tasks.md']}- [] 1.2 untracked\n` })
    const { exitCode, doc } = await archiveDocument(root, 'c')
    expect({ exitCode, reason: doc.reason }).toEqual({ exitCode: 1, reason: 'validation' })
    expect(active(root, 'c')).toBe(true)
  })
})

describe('sync-specs archives nothing, so it has no artifact gate', () => {
  test('a change archive refuses as unwritten is still synced', async () => {
    const root = repo()
    writeChange(root, 'half', without(completeChange('feat'), 'proposal.md', 'tasks.md'))

    const synced = await cospec(['sync-specs', 'half'], { cwd: root })
    expect(synced.exitCode).toBe(0)
    expect(synced.stdout).toContain('Synced:')
    expect(active(root, 'half')).toBe(true)
    expect(archiveEntries(root)).toEqual([])

    const refused = await archive(root, 'half')
    expect(refused.exitCode).toBe(1)
    expect(listed(refused.stderr)).toEqual(['proposal.md', 'tasks.md'])
  })
})

describe('archiveReady reads the same required set', () => {
  interface Ready {
    change: string
    archiveReady: boolean
  }

  async function ready(root: string, args: string[]): Promise<Record<string, boolean>> {
    const res = await cospec([...args, '--json'], { cwd: root })
    const { changes } = JSON.parse(res.stdout) as { changes: Ready[] }
    return Object.fromEntries(changes.map((c) => [c.change, c.archiveReady]))
  }

  test('a complete feat that declares skip_specs is ready, and archives', async () => {
    const root = repo()
    const files = completeChange('feat', { yamlExtra: 'skip_specs: true\n' })
    writeChange(root, 'f', without(files, 'specs/**/*.md'))
    const one = await cospec(['status', '--change', 'f', '--json'], { cwd: root })
    expect({
      status: (JSON.parse(one.stdout) as Ready).archiveReady,
      all: (await ready(root, ['status', '--all'])).f,
      list: (await ready(root, ['list'])).f,
    }).toEqual({ status: true, all: true, list: true })
    await expectArchived(root, 'f')
  })

  test('text status marks the skipped specs, and does not wait on them', async () => {
    const root = repo()
    const files = completeChange('feat', { yamlExtra: 'skip_specs: true\n' })
    writeChange(root, 'f', without(files, 'specs/**/*.md', 'tasks.md'))
    for (const args of [
      ['status', '--change', 'f'],
      ['status', '--all'],
    ]) {
      const { stdout } = await cospec(args, { cwd: root })
      expect(stdout).toContain('  [~] specs            required  skipped (skip_specs)\n')
      expect(stdout).toContain('  [ ] tasks            required  ready\n')
    }
    const json = await cospec(['status', '--change', 'f', '--json'], { cwd: root })
    const { artifacts } = JSON.parse(json.stdout) as { artifacts: { id: string }[] }
    expect(artifacts.find((a) => a.id === 'specs')).toMatchObject({ done: false, required: true })
  })

  test('a change with a required artifact missing is not ready', async () => {
    const root = repo()
    for (const { type, file } of HOLES)
      writeChange(root, holeName(type, file), without(completeChange(type), file))
    const expected = Object.fromEntries(
      HOLES.map(({ type, file }) => [holeName(type, file), false]),
    )
    expect(await ready(root, ['status', '--all'])).toEqual(expected)
    expect(await ready(root, ['list'])).toEqual(expected)
  })
})
