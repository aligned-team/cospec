// Relayed remedies never name bare `openspec` (change `unknown-option-contract`,
// ledger 1.42, 1.43): `show` and `view` relay the pinned binary's own text, and the
// binary writes its remedies as `openspec <command>` — `show` for a change
// with no proposal.md (text and `--json`) and for an id that is both a change
// and a spec, `view` in its dashboard footer. cospec relays the binary's
// answer with each such remedy spelled as the cospec command of the same
// shape, and drops a remedy cospec has no command for (upstream's noun-form
// `change show` / `spec show`), keeping upstream's own store-root wording
// ("Pass --type change|spec."). Everything else stays byte-for-byte the
// binary's, read at test time.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { basename, delimiter, dirname, join } from 'node:path'

import { renderJsonDocument } from '../../src/core/passthrough-command.ts'
import { respellRemedies, respellSchemaLines } from '../../src/core/remedies.ts'
import {
  cleanupAll,
  cospec,
  mkTempRepo,
  openspecBinPath,
  type SpawnResult,
} from '../fixtures/support.ts'
import { documentCount } from './support/parse-class.ts'
import { oracle, oracleEnv, scaffoldOracleRoot } from './support/upstream-oracle.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/archive.ts'
import '../../src/commands/context.ts'
import '../../src/commands/doctor.ts'
import '../../src/commands/instructions.ts'
import '../../src/commands/list.ts'
import '../../src/commands/schema.ts'
import '../../src/commands/schemas.ts'
import '../../src/commands/show.ts'
import '../../src/commands/status.ts'
import '../../src/commands/validate.ts'
import '../../src/commands/view.ts'

afterAll(cleanupAll)

let template: string

beforeAll(async () => {
  template = await scaffoldOracleRoot()
}, 60_000)

/** A bare `openspec` command a user could copy and run outside cospec. */
const BARE_OPENSPEC = /\bopenspec [a-z-]/

const PROPOSAL = '## Why\nx\n\n## What Changes\n- x\n'
const SPEC =
  '# dup\n\n## Purpose\nx\n\n## Requirements\n\n### Requirement: A\nThe system SHALL x.\n\n' +
  '#### Scenario: s\n- **WHEN** a\n- **THEN** b\n'

/**
 * A copy of the scaffolded root holding `bare` (a change with no proposal.md),
 * `dup` (a change and a spec of the same name), `done` (a change with a
 * proposal) and `sd1` (a change on OpenSpec's own `spec-driven` schema, which
 * cospec treats as legacy), each tool running in its own copy.
 */
function fixtureRoot(name?: string): string {
  const dir = name === undefined ? mkTempRepo() : join(mkTempRepo(), name)
  mkdirSync(dir, { recursive: true })
  cpSync(join(template, 'openspec'), join(dir, 'openspec'), { recursive: true })
  const changes = join(dir, 'openspec', 'changes')
  mkdirSync(join(changes, 'bare'), { recursive: true })
  writeFileSync(join(changes, 'bare', 'tasks.md'), '## Tasks\n- [ ] 1.1 x\n')
  for (const id of ['dup', 'done']) {
    mkdirSync(join(changes, id), { recursive: true })
    writeFileSync(join(changes, id, 'proposal.md'), PROPOSAL)
  }
  mkdirSync(join(dir, 'openspec', 'specs', 'dup'), { recursive: true })
  writeFileSync(join(dir, 'openspec', 'specs', 'dup', 'spec.md'), SPEC)
  mkdirSync(join(changes, 'sd1'), { recursive: true })
  writeFileSync(join(changes, 'sd1', '.openspec.yaml'), 'schema: spec-driven\n')
  writeFileSync(join(changes, 'sd1', 'proposal.md'), PROPOSAL)
  return dir
}

/**
 * A directory with no `openspec/` tree; with `store`, its sandboxed registry
 * lists a store `st1`, which turns the binary's no-root answer into the one
 * naming the registered stores.
 */
function rootless(store: boolean): string {
  const dir = mkTempRepo()
  if (store) {
    const storeDir = join(dir, 'store')
    mkdirSync(join(storeDir, '.openspec-store'), { recursive: true })
    writeFileSync(join(storeDir, '.openspec-store', 'store.yaml'), 'version: 1\nid: st1\n')
    cpSync(join(template, 'openspec'), join(storeDir, 'openspec'), { recursive: true })
    const registry = join(dir, '.oracle-home', '.local', 'share', 'openspec', 'stores')
    mkdirSync(registry, { recursive: true })
    writeFileSync(
      join(registry, 'registry.yaml'),
      `version: 1\nstores:\n  st1:\n    backend:\n      type: git\n      local_path: ${storeDir}\n`,
    )
  }
  return dir
}

/**
 * `rootless(true)` made a git repository whose `origin` names the registered
 * store `st1`, so the binary's no-root answer suggests that store (change
 * `store-suggestion`; the registry lists `st1`, and the name comes from the URL).
 */
function rootlessMatching(): string {
  const dir = rootless(true)
  const env = oracleEnv(dir)
  for (const args of [
    ['init', '-q'],
    ['remote', 'add', 'origin', 'git@github.com:team/st1.git'],
  ]) {
    const res = Bun.spawnSync(['git', ...args], { cwd: dir, env })
    if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr.toString()}`)
  }
  return dir
}

/** The binary's `run openspec init` remedy, as cospec relays it. */
function viaCospecInit(text: string): string {
  return text
    .replaceAll('run openspec init', 'run cospec init')
    .replaceAll('Run openspec init', 'Run cospec init')
}

async function both(argv: string[]): Promise<{ co: SpawnResult; up: SpawnResult }> {
  const coRoot = fixtureRoot()
  const upRoot = fixtureRoot()
  const [co, up] = await Promise.all([
    cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) }),
    oracle(argv, upRoot, { runtime: 'node' }),
  ])
  return { co, up }
}

function detail(co: SpawnResult): string {
  return `cospec exit ${co.exitCode}\nstdout: ${co.stdout}\nstderr: ${co.stderr}`
}

describe('show relays its remedies through cospec', () => {
  test('a change with no proposal.md, text', async () => {
    const { co, up } = await both(['show', 'bare'])
    expect(up.stderr).toContain('Run "openspec status --change bare"')
    expect(co.exitCode, detail(co)).toBe(up.exitCode)
    expect(co.stdout).toBe(up.stdout)
    expect(co.stderr, detail(co)).toBe(
      up.stderr.replace('Run "openspec status --change bare"', 'Run "cospec status --change bare"'),
    )
    expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
  }, 30_000)

  test('a change with no proposal.md, --json: one document, the message respelled', async () => {
    const { co, up } = await both(['show', 'bare', '--json'])
    const upDoc = JSON.parse(up.stdout) as { status: { message: string }[] }
    expect(upDoc.status[0]!.message).toContain('Run "openspec status --change bare"')
    expect(co.exitCode, detail(co)).toBe(up.exitCode)
    expect(documentCount(co.stdout), detail(co)).toBe(1)
    upDoc.status[0]!.message = upDoc.status[0]!.message.replace(
      'Run "openspec status',
      'Run "cospec status',
    )
    expect(JSON.parse(co.stdout)).toEqual(upDoc)
    expect(co.stderr).toBe(up.stderr)
    expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
  }, 30_000)

  test('an id that is both a change and a spec, text: no noun-form remedy', async () => {
    const { co, up } = await both(['show', 'dup'])
    expect(up.stderr).toContain('or use: openspec change show / openspec spec show')
    expect(co.exitCode, detail(co)).toBe(up.exitCode)
    expect(co.stdout).toBe(up.stdout)
    expect(co.stderr, detail(co)).toBe(
      up.stderr.replace(
        'Pass --type change|spec, or use: openspec change show / openspec spec show',
        'Pass --type change|spec.',
      ),
    )
    expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
  }, 30_000)

  test('an id that is both a change and a spec, --json: the binary document as is', async () => {
    const { co, up } = await both(['show', 'dup', '--json'])
    expect(co.exitCode, detail(co)).toBe(up.exitCode)
    expect(co.stdout, detail(co)).toBe(up.stdout)
    expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
  }, 30_000)

  test("a change's own text that names openspec is shown untouched", async () => {
    const coRoot = fixtureRoot()
    const upRoot = fixtureRoot()
    const text = '## Why\nRun openspec status --change done by hand.\n\n## What Changes\n- x\n'
    for (const root of [coRoot, upRoot])
      writeFileSync(join(root, 'openspec', 'changes', 'done', 'proposal.md'), text)
    const co = await cospec(['show', 'done'], { cwd: coRoot, env: oracleEnv(coRoot) })
    const up = await oracle(['show', 'done'], upRoot, { runtime: 'node' })
    expect(up.stdout).toContain('Run openspec status --change done by hand.')
    expect(co.exitCode, detail(co)).toBe(up.exitCode)
    expect(co.stdout, detail(co)).toBe(up.stdout)
  }, 30_000)
})

describe('show with an empty item name answers itself, never the binary screen', () => {
  // An empty token (`""`, after `--` too) is no item: the binary answers it
  // with its "Nothing to show" screen, whose remedies are bare `openspec`
  // commands, so cospec gives its own item-name error instead — text on
  // stderr, or under `--json` one document on stdout — exit 1 either way.
  const REQUIRED = 'cospec show: an item name is required (cospec show <change-or-spec>)\n'
  const cases: { argv: string[]; store: boolean }[] = [
    { argv: ['show', ''], store: false },
    { argv: ['show', '--', ''], store: false },
    { argv: ['show', '--store', 'st1', ''], store: true },
  ]
  for (const { argv, store } of cases) {
    test(
      argv.map((a) => (a === '' ? '""' : a)).join(' '),
      async () => {
        const coRoot = store ? rootless(true) : fixtureRoot()
        const upRoot = store ? rootless(true) : fixtureRoot()
        const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
        const up = await oracle(argv, upRoot, { runtime: 'node' })
        expect(up.exitCode).toBe(1)
        expect(up.stderr).toContain('Nothing to show. Try one of:')
        expect(up.stderr).toMatch(BARE_OPENSPEC)
        expect(co.exitCode, detail(co)).toBe(1)
        expect(co.stdout, detail(co)).toBe('')
        expect(co.stderr, detail(co)).toBe(REQUIRED)
      },
      30_000,
    )
  }

  for (const argv of [
    ['show', '', '--json'],
    ['show', '--json'],
  ]) {
    test(`${argv.map((a) => (a === '' ? '""' : a)).join(' ')}: one document`, async () => {
      const root = fixtureRoot()
      const co = await cospec(argv, { cwd: root, env: oracleEnv(root) })
      expect(co.exitCode, detail(co)).toBe(1)
      expect(documentCount(co.stdout), detail(co)).toBe(1)
      expect(JSON.parse(co.stdout)).toEqual({
        status: [
          {
            severity: 'error',
            code: 'missing_item',
            message: 'an item name is required (cospec show <change-or-spec>)',
          },
        ],
      })
      expect(co.stderr, detail(co)).toBe('')
    }, 30_000)
  }

  // `-r` takes a value, so commander gives it the rest of the token
  // (`-r1`, `-r=1` as `=1`, `-rr` as `r`): no item, the same screen.
  const ATTACHED = [
    ['show', '-r1'],
    ['show', '-r=1'],
    ['show', '-rr'],
    ['show', '--no-scenarios', '-r1'],
  ]
  for (const argv of ATTACHED) {
    test(`${argv.join(' ')}: an attached short value is no item`, async () => {
      const coRoot = fixtureRoot()
      const upRoot = fixtureRoot()
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.exitCode).toBe(1)
      expect(up.stderr).toContain('Nothing to show. Try one of:')
      expect(co.exitCode, detail(co)).toBe(1)
      expect(co.stdout, detail(co)).toBe('')
      expect(co.stderr, detail(co)).toBe(REQUIRED)
    }, 30_000)
    test(`${argv.join(' ')} --json: one missing_item document`, async () => {
      const root = fixtureRoot()
      const co = await cospec([...argv, '--json'], { cwd: root, env: oracleEnv(root) })
      expect(co.exitCode, detail(co)).toBe(1)
      expect(documentCount(co.stdout), detail(co)).toBe(1)
      expect(JSON.parse(co.stdout)).toEqual({
        status: [
          {
            severity: 'error',
            code: 'missing_item',
            message: 'an item name is required (cospec show <change-or-spec>)',
          },
        ],
      })
      expect(co.stderr, detail(co)).toBe('')
    }, 30_000)
  }

  test('an empty token before an item still reaches the binary', async () => {
    const { co, up } = await both(['show', '', 'done'])
    expect(up.stderr).toContain('too many arguments')
    expect(co.exitCode, detail(co)).toBe(up.exitCode)
    expect(co.stderr, detail(co)).toContain('too many arguments')
  }, 30_000)
})

// `view` is cospec's own dashboard since openspec-1-15-parity (design decision 3): nothing
// of the binary's dashboard is relayed, and its footer names cospec's commands itself.
describe('view names cospec for the detailed views', () => {
  test("the dashboard's footer names cospec list, never a bare openspec command", async () => {
    const { co, up } = await both(['view'])
    expect(up.stdout).toContain('Use openspec list --changes or openspec list --specs')
    expect(co.exitCode, detail(co)).toBe(up.exitCode)
    expect(co.stdout, detail(co)).toContain(
      'Use cospec list --all, cospec list --specs or cospec status --change <id> for detailed views',
    )
    expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
  }, 30_000)
})

describe("status of a legacy-schema change renders the binary's status through cospec", () => {
  /** The absolute change root each tool prints, which differs between the two copies. */
  function rootless_(text: string, root: string): string {
    return text.replaceAll(realpathSync(root), '<root>').replaceAll(root, '<root>')
  }

  // cli-surface-parity: rendered from the binary's `status --json` document
  // (a port of its text printer), the `Next:` line from cospec's own next-step
  // decision — nothing the binary printed as prose is relayed.
  test('text: the binary status, its Next line naming cospec instructions', async () => {
    const coRoot = fixtureRoot()
    const upRoot = fixtureRoot()
    const co = await cospec(['status', '--change', 'sd1'], {
      cwd: coRoot,
      env: oracleEnv(coRoot),
    })
    const up = await oracle(['status', '--change', 'sd1'], upRoot, { runtime: 'node' })
    expect(up.stdout).toContain('Next: openspec instructions specs --change "sd1" --json')
    expect(co.exitCode, detail(co)).toBe(up.exitCode)
    expect(rootless_(co.stdout, coRoot), detail(co)).toBe(
      rootless_(up.stdout, upRoot).replace(
        'Next: openspec instructions specs --change "sd1" --json',
        'Next: cospec instructions specs --change sd1',
      ),
    )
    // The binary's only stderr line is its spinner, which a rendered document has not.
    expect(up.stderr).toBe('- Loading change status...\n')
    expect(co.stderr).toBe('')
    expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
  }, 30_000)

  test("--json keeps its legacy keys beside the binary's", async () => {
    const root = fixtureRoot()
    const co = await cospec(['status', '--change', 'sd1', '--json'], {
      cwd: root,
      env: oracleEnv(root),
    })
    expect(co.exitCode, detail(co)).toBe(0)
    expect(JSON.parse(co.stdout)).toMatchObject({
      change: 'sd1',
      type: 'spec-driven',
      legacy: true,
      next: 'cospec instructions specs --change sd1',
      changeName: 'sd1',
      schemaName: 'spec-driven',
    })
  }, 30_000)

  test("--all renders a legacy change's real status", async () => {
    const root = fixtureRoot()
    const co = await cospec(['status', '--all'], { cwd: root, env: oracleEnv(root) })
    expect(co.stdout, detail(co)).toContain('Change: sd1\nSchema: spec-driven\n')
    expect(co.stdout).toContain('Next: cospec instructions specs --change sd1\n')
    expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
  }, 30_000)
})

describe("the binary's no-root answer names cospec init", () => {
  // With no store registered, cospec's resolver hands the command an implicit
  // root and the binary's own no-root answer is relayed, respelled.
  for (const argv of [['context'], ['context', '--json']]) {
    test(
      argv.join(' '),
      async () => {
        const coRoot = rootless(false)
        const upRoot = rootless(false)
        const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
        const up = await oracle(argv, upRoot, { runtime: 'node' })
        expect(up.stdout + up.stderr).toMatch(/[Rr]un openspec init/)
        expect(co.exitCode, detail(co)).toBe(up.exitCode)
        expect(documentCount(co.stdout)).toBe(documentCount(up.stdout))
        const paths = (text: string, root: string): string => text.replaceAll(root, '<root>')
        expect(paths(co.stdout, coRoot), detail(co)).toBe(viaCospecInit(paths(up.stdout, upRoot)))
        expect(paths(co.stderr, coRoot), detail(co)).toBe(viaCospecInit(paths(up.stderr, upRoot)))
        expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
      },
      30_000,
    )
  }
})

describe('with a store registered, the resolver gives the no-root answer', () => {
  // root-resolution-parity ports upstream's `no_root_with_registered_stores`
  // into cospec's resolver, so the command fails before any spawn: in human
  // mode with the binary's message and Fix line after `cospec: ` (where the
  // binary prints `Error: ` or `✖ Error: `), and under --json as the one
  // `{"status": [diagnostic]}` document (design D12) — byte-for-byte the
  // binary's own where its document is that envelope alone.
  const human = [['context'], ['show', 'x'], ['instructions', 'proposal', '--change', 'x']]
  for (const argv of human) {
    test(`${argv.join(' ')} (a store registered)`, async () => {
      const coRoot = rootless(true)
      const upRoot = rootless(true)
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.stdout + up.stderr).toMatch(/[Rr]un openspec init/)
      expect(co.exitCode, detail(co)).toBe(up.exitCode)
      expect(co.stdout, detail(co)).toBe(up.stdout)
      expect(co.stderr, detail(co)).toBe(
        viaCospecInit(up.stderr.replace(/^(?:✖ )?Error: /, 'cospec: ')),
      )
      expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
    }, 30_000)
  }

  const json = [
    ['show', 'x', '--json'],
    ['instructions', 'proposal', '--change', 'x', '--json'],
  ]
  for (const argv of json) {
    test(`${argv.join(' ')} (a store registered)`, async () => {
      const coRoot = rootless(true)
      const upRoot = rootless(true)
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.stdout + up.stderr).toMatch(/[Rr]un openspec init/)
      expect(co.exitCode, detail(co)).toBe(up.exitCode)
      expect(Object.keys(JSON.parse(up.stdout) as object)).toEqual(['status'])
      expect(co.stdout, detail(co)).toBe(viaCospecInit(up.stdout))
      expect(co.stderr, detail(co)).toBe(up.stderr)
      expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
    }, 30_000)
  }

  // `context` and `schemas` print their command's empty payload ahead of the
  // `status` envelope (`w4`'s `failurePayload`, keys first), for every
  // resolver failure: main relayed that document, and cospec's is the binary's
  // byte-for-byte with its remedies spelled through cospec.
  const payloads: readonly (readonly [argv: string[], keys: string[]])[] = [
    [
      ['context', '--json'],
      ['root', 'members', 'status'],
    ],
    [
      ['schemas', '--json'],
      ['schemas', 'root', 'status'],
    ],
    [
      ['context', '--json', '--store', 'nope'],
      ['root', 'members', 'status'],
    ],
    [
      ['schemas', '--json', '--store', 'nope'],
      ['schemas', 'root', 'status'],
    ],
    [
      ['context', '--json', '--store='],
      ['root', 'members', 'status'],
    ],
    [
      ['schemas', '--json', '--store='],
      ['schemas', 'root', 'status'],
    ],
  ]
  for (const [argv, keys] of payloads) {
    test(`${argv.join(' ')} (a store registered) carries its command's payload`, async () => {
      const coRoot = rootless(true)
      const upRoot = rootless(true)
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(co.exitCode, detail(co)).toBe(up.exitCode)
      expect(up.exitCode).toBe(1)
      expect(co.stderr, detail(co)).toBe(up.stderr)
      const upDoc = JSON.parse(up.stdout) as { status: { code: string }[] }
      expect(Object.keys(upDoc)).toEqual(keys)
      const coDoc = JSON.parse(co.stdout) as { status: unknown[] }
      expect(Object.keys(coDoc), detail(co)).toEqual(keys)
      // Every key but `status` is the binary's own, and `status` is its
      // diagnostic with the remedies spelled through cospec.
      const { status: upStatus, ...upPayload } = upDoc
      const { status: coStatus, ...coPayload } = coDoc
      expect(coPayload).toEqual(upPayload)
      expect(coStatus).toHaveLength(1)
      expect(coStatus[0]).toMatchObject({
        severity: 'error',
        code: upStatus[0]!.code,
      })
      expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
    }, 30_000)
  }

  for (const argv of [
    ['context', '--json'],
    ['schemas', '--json'],
  ]) {
    test(`${argv.join(' ')} (a store registered) is the binary's document byte-for-byte`, async () => {
      const coRoot = rootless(true)
      const upRoot = rootless(true)
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.stdout + up.stderr).toMatch(/[Rr]un openspec init/)
      expect(co.exitCode, detail(co)).toBe(up.exitCode)
      expect(co.stdout, detail(co)).toBe(viaCospecInit(up.stdout))
      expect(co.stderr, detail(co)).toBe(up.stderr)
    }, 30_000)
  }
})

describe('with a store registered and an origin that names it, the resolver names the store', () => {
  // Change `store-suggestion` ports upstream's origin-name suggestion into
  // cospec's resolver (#2077): the failure is still the resolver's, before any
  // spawn, with the binary's suggestion message and fix. Neither sentence names
  // a bare `openspec` command, so cospec prints both as the binary does.
  const SUGGESTS = 'matches the registered store "st1"'
  // The same sentence inside a JSON string.
  const SUGGESTS_JSON = 'matches the registered store \\"st1\\"'

  const human = [['context'], ['show', 'x'], ['instructions', 'proposal', '--change', 'x']]
  for (const argv of human) {
    test(`${argv.join(' ')} (a matching origin)`, async () => {
      const coRoot = rootlessMatching()
      const upRoot = rootlessMatching()
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.stderr).toContain(SUGGESTS)
      expect(co.exitCode, detail(co)).toBe(up.exitCode)
      expect(co.stdout, detail(co)).toBe(up.stdout)
      expect(co.stderr, detail(co)).toBe(up.stderr.replace(/^(?:✖ )?Error: /, 'cospec: '))
      expect(co.stderr).toContain('\nFix: Rerun with --store st1, or add "store: st1" to')
      expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
    }, 30_000)
  }

  const json = [
    ['show', 'x', '--json'],
    ['instructions', 'proposal', '--change', 'x', '--json'],
    ['context', '--json'],
    ['schemas', '--json'],
  ]
  for (const argv of json) {
    test(`${argv.join(' ')} (a matching origin) is the binary's document byte-for-byte`, async () => {
      const coRoot = rootlessMatching()
      const upRoot = rootlessMatching()
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.stdout).toContain(SUGGESTS_JSON)
      expect(co.exitCode, detail(co)).toBe(up.exitCode)
      expect(documentCount(co.stdout)).toBe(documentCount(up.stdout))
      expect(co.stdout, detail(co)).toBe(up.stdout)
      expect(co.stderr, detail(co)).toBe(up.stderr)
      expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
    }, 30_000)
  }

  test("doctor --json carries the binary's suggestion unchanged beside the one initialized error", async () => {
    const coRoot = rootlessMatching()
    const upRoot = rootlessMatching()
    const co = await cospec(['doctor', '--json'], { cwd: coRoot, env: oracleEnv(coRoot) })
    const up = await oracle(['doctor', '--json'], upRoot, { runtime: 'node' })
    expect(up.stdout).toContain(SUGGESTS_JSON)
    expect(co.exitCode, detail(co)).toBe(up.exitCode)
    expect(co.exitCode).toBe(1)
    const upDoc = JSON.parse(up.stdout) as { status: unknown[] }
    const coDoc = JSON.parse(co.stdout) as {
      status: unknown[]
      findings: { level: string; check: string }[]
    }
    expect(coDoc.status, detail(co)).toEqual(upDoc.status)
    expect(coDoc.findings).toHaveLength(1)
    expect(coDoc.findings[0]).toMatchObject({ level: 'ERROR', check: 'initialized' })
  }, 30_000)

  // `openspec doctor` prints the no-root diagnostic (message and Fix) in human mode;
  // cospec's own `initialized` ERROR must not hide the store it names.
  test("doctor (text) prints the binary's suggestion and its fix beside the initialized error", async () => {
    const coRoot = rootlessMatching()
    const upRoot = rootlessMatching()
    const co = await cospec(['doctor'], { cwd: coRoot, env: oracleEnv(coRoot) })
    const up = await oracle(['doctor'], upRoot, { runtime: 'node' })
    expect(up.exitCode).toBe(1)
    expect(up.stderr).toContain(SUGGESTS)
    expect(co.exitCode, detail(co)).toBe(1)
    const [message, fix] = up.stderr
      .replace(/^(?:✖ )?Error: /, '')
      .trimEnd()
      .split('\n')
    expect(co.stdout).toContain(`ERROR  initialized: no openspec/ directory at`)
    expect(co.stdout).toContain(viaCospecInit(message!))
    expect(co.stdout).toContain(viaCospecInit(fix!))
    expect(co.stdout).toContain('1 error(s), 0 warning(s), 0 info')
    expect(co.stdout).not.toMatch(BARE_OPENSPEC)
  }, 30_000)

  test("doctor (text) with no matching origin prints the binary's registered-stores diagnostic", async () => {
    const coRoot = rootless(true)
    const upRoot = rootless(true)
    const co = await cospec(['doctor'], { cwd: coRoot, env: oracleEnv(coRoot) })
    const up = await oracle(['doctor'], upRoot, { runtime: 'node' })
    expect(up.exitCode).toBe(1)
    expect(up.stderr).toContain('Registered stores: st1.')
    expect(co.exitCode, detail(co)).toBe(1)
    const [message, fix] = up.stderr
      .replace(/^(?:✖ )?Error: /, '')
      .trimEnd()
      .split('\n')
    expect(co.stdout).toContain(viaCospecInit(message!))
    expect(co.stdout).toContain(viaCospecInit(fix!))
    expect(co.stdout).not.toMatch(BARE_OPENSPEC)
  }, 30_000)
})

// Doctor carries cospec's own no-root diagnostic, whose selection probed `origin`: the
// wrapped `openspec doctor` would probe a second time (and under Bun), so it is not run
// for this failure.
describe.skipIf(process.platform === 'win32')('the origin is probed once per run', () => {
  /** A `git` first on PATH that logs each call, then runs `body` (default: the real git). */
  function fakeGitEnv(dir: string, body?: string): { env: Record<string, string>; log: string } {
    const bin = join(dir, 'fake-git-bin')
    const log = join(dir, 'git-calls.log')
    mkdirSync(bin, { recursive: true })
    const real = Bun.which('git')
    if (real === null) throw new Error('git is not on PATH')
    writeFileSync(
      join(bin, 'git'),
      `#!/bin/sh\necho "$@" >> '${log}'\n${body ?? `exec '${real}' "$@"`}\n`,
    )
    chmodSync(join(bin, 'git'), 0o755)
    const env = oracleEnv(dir)
    return { env: { ...env, PATH: `${bin}${delimiter}${env['PATH'] ?? ''}` }, log }
  }
  const originCalls = (log: string): string[] =>
    (existsSync(log) ? readFileSync(log, 'utf8') : '')
      .split('\n')
      .filter((line) => line.includes('remote get-url origin'))

  test('one `git remote get-url origin` call per run, text and --json', async () => {
    for (const argv of [['doctor'], ['doctor', '--json']]) {
      const dir = rootlessMatching()
      const { env, log } = fakeGitEnv(dir)
      const co = await cospec(argv, { cwd: dir, env })
      expect(co.exitCode, detail(co)).toBe(1)
      expect(originCalls(log), argv.join(' ')).toHaveLength(1)
    }
  }, 30_000)

  // A forward row (`schemas`, `context`) also asks the binary for a parse refusal in a
  // scratch directory; that run has an empty store registry, so it never probes `origin`
  // a second time (a wedged git would cost two timeouts, where the binary costs one).
  test('one `git remote get-url origin` call per run for the forward rows', async () => {
    for (const argv of [['schemas'], ['schemas', '--json'], ['context'], ['show', 'x']]) {
      const dir = rootlessMatching()
      const { env, log } = fakeGitEnv(dir)
      const co = await cospec(argv, { cwd: dir, env })
      expect(co.exitCode, detail(co)).toBe(1)
      expect(co.stdout + co.stderr, argv.join(' ')).toContain('matches the registered store')
      expect(originCalls(log), argv.join(' ')).toHaveLength(1)
    }
  }, 60_000)

  // The binary parses its argv before it selects a root, so a refusal of the argv never
  // reaches the probe: behind a logging git a refused argv makes no `get-url` call, an argv
  // that parses makes exactly one, and a wedged git cannot delay the refusal.
  test("a forward row's parse refusal is decided before the probe: no git call", async () => {
    const refusals: readonly [argv: string[], text: string][] = [
      [['schemas', '--bogus'], "unknown option '--bogus'"],
      [['schemas', '--json', '--bogus'], "unknown option '--bogus'"],
      [['show', 'x', 'y'], "too many arguments for 'show'"],
    ]
    for (const [argv, text] of refusals) {
      const dir = rootlessMatching()
      const { env, log } = fakeGitEnv(dir)
      const co = await cospec(argv, { cwd: dir, env })
      const up = await oracle(argv, rootlessMatching(), { runtime: 'node' })
      expect(up.exitCode, argv.join(' ')).toBe(1)
      expect(up.stderr).toContain(text)
      expect(co.exitCode, detail(co)).toBe(1)
      expect(co.stdout, detail(co)).toBe(up.stdout)
      expect(co.stderr, detail(co)).toBe(up.stderr)
      expect(originCalls(log), argv.join(' ')).toHaveLength(0)
    }
  }, 60_000)

  test('the refusal does not wait for a wedged git, and prints no probe warning', async () => {
    const dir = rootlessMatching()
    const { env, log } = fakeGitEnv(dir, 'sleep 30')
    const started = Date.now()
    const co = await cospec(['schemas', '--bogus'], { cwd: dir, env })
    expect(co.exitCode, detail(co)).toBe(1)
    expect(co.stderr).toContain("unknown option '--bogus'")
    expect(co.stderr).not.toContain('OpenSpecGitProbeWarning')
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(originCalls(log)).toHaveLength(0)
  }, 60_000)

  // Main folded the binary's stderr into `openspec-stderr` WARNING findings, so the
  // degraded-probe warning is one finding here too, and still one line on stderr: nothing
  // main reported is lost, and nothing is reported twice (one probe, one warning).
  test('a probe that overflows its buffer warns once, on stderr and as one WARNING finding', async () => {
    const dir = rootlessMatching()
    const { env, log } = fakeGitEnv(dir, `head -c 20000000 /dev/zero | tr '\\0' x; sleep 1`)
    const co = await cospec(['doctor', '--json'], { cwd: dir, env })
    expect(co.exitCode, detail(co)).toBe(1)
    const warnings = (text: string): number => text.split('OpenSpecGitProbeWarning').length - 1
    expect(warnings(co.stderr), detail(co)).toBe(1)
    const doc = JSON.parse(co.stdout) as {
      findings: { level: string; check: string; message: string }[]
      summary: { errors: number; warnings: number }
    }
    expect(doc.findings.map((f) => `${f.level} ${f.check}`)).toEqual([
      'ERROR initialized',
      'WARNING openspec-stderr',
    ])
    expect(doc.findings[1]?.message).toStartWith(
      'OpenSpecGitProbeWarning: git remote get-url origin',
    )
    expect(doc.findings[1]?.message).toContain('did not complete in')
    expect(doc.summary).toMatchObject({ errors: 1, warnings: 1 })
    expect(originCalls(log)).toHaveLength(1)
  }, 60_000)

  test('the text report prints the degraded-probe warning too', async () => {
    const dir = rootlessMatching()
    const { env } = fakeGitEnv(dir, `head -c 20000000 /dev/zero | tr '\\0' x; sleep 1`)
    const co = await cospec(['doctor'], { cwd: dir, env })
    expect(co.exitCode, detail(co)).toBe(1)
    expect(co.stdout).toContain('WARNING  openspec-stderr: OpenSpecGitProbeWarning: git remote')
    expect(co.stdout).toContain('1 error(s), 1 warning(s), 0 info')
  }, 60_000)
})

// The binary's `OpenSpecGitProbeWarning` is `process.emitWarning`, which prints on a later tick.
// A command whose root-failure path ends in `process.exit(1)` (`list`, `view`, `show`, `status`,
// `instructions`, `schemas`, `validate`, `archive`, `new change`) loses it in text mode and
// prints it with `--json`, where the document is printed and the process ends on its own;
// `context` and `doctor` end on their own in text mode too. cospec prints it for exactly those
// commands and cases (design D3), checked here against the binary behind a `git` whose answer
// overflows the probe's buffer, and behind one that never answers.
describe.skipIf(process.platform === 'win32')(
  'the degraded-probe warning, command by command',
  () => {
    const OVERFLOW = `head -c 20000000 /dev/zero | tr '\\0' x; sleep 1`

    function shimmed(dir: string, body: string): Record<string, string> {
      const bin = join(dir, 'shim-git-bin')
      mkdirSync(bin, { recursive: true })
      const real = Bun.which('git')
      if (real === null) throw new Error('git is not on PATH')
      writeFileSync(
        join(bin, 'git'),
        `#!/bin/sh\ncase "$*" in *get-url*) ${body};; *) exec '${real}' "$@";; esac\n`,
      )
      chmodSync(join(bin, 'git'), 0o755)
      return { PATH: `${bin}${delimiter}${oracleEnv(dir)['PATH'] ?? ''}` }
    }

    const warnings = (text: string): number => text.split('OpenSpecGitProbeWarning').length - 1
    /** The warning's line and the runtime's `--trace-warnings` hint are the runtime's own wording. */
    const withoutWarning = (text: string): string =>
      text
        .split('\n')
        .filter((line) => !/OpenSpecGitProbeWarning|--trace-warnings/.test(line))
        .join('\n')
    const warningText = (text: string): string | undefined =>
      text.split('\n').find((line) => line.includes('OpenSpecGitProbeWarning'))
    const cospecText = (text: string): string =>
      viaCospecInit(text.replace(/^(?:✖ )?Error: /, 'cospec: '))

    /** [argv, whether the binary's stderr carries the warning]. */
    const rows: readonly [argv: string[], printed: boolean][] = [
      [['list'], false],
      [['list', '--json'], true],
      [['list', '--specs'], false],
      [['view'], false],
      [['show', 'x'], false],
      [['show', 'x', '--json'], true],
      [['status'], false],
      [['status', '--json'], true],
      [['instructions', 'proposal', '--change', 'x'], false],
      [['schemas'], false],
      [['schemas', '--json'], true],
      [['validate', 'x'], false],
      [['validate', 'x', '--json'], true],
      [['archive', 'x', '--yes'], false],
      [['archive', 'x', '--yes', '--json'], true],
      [['context'], true],
      [['context', '--json'], true],
      [['doctor'], true],
      [['doctor', '--json'], true],
    ]

    for (const [argv, printed] of rows)
      test(`overflowing git: \`${argv.join(' ')}\` prints the warning ${printed ? 'once' : 'never'}, as the binary does`, async () => {
        const upDir = rootlessMatching()
        const coDir = rootlessMatching()
        const [up, co] = await Promise.all([
          oracle(argv, upDir, { env: shimmed(upDir, OVERFLOW), runtime: 'node' }),
          cospec(argv, { cwd: coDir, env: { ...oracleEnv(coDir), ...shimmed(coDir, OVERFLOW) } }),
        ])
        expect(up.exitCode, argv.join(' ')).toBe(1)
        expect(warnings(up.stderr), `binary: ${up.stderr}`).toBe(printed ? 1 : 0)
        expect(co.exitCode, detail(co)).toBe(1)
        expect(warnings(co.stderr), detail(co)).toBe(printed ? 1 : 0)
        if (printed) {
          const text = (line: string | undefined): string | undefined =>
            line?.slice(line.indexOf('OpenSpecGitProbeWarning'))
          expect(text(warningText(co.stderr))?.replaceAll(coDir, '<dir>')).toBe(
            text(warningText(up.stderr))?.replaceAll(upDir, '<dir>'),
          )
        }
        // Whatever else it says, the stderr is the binary's with cospec's prefix (the two
        // commands that print a report keep their own: doctor's stdout, the json documents).
        if (!argv.includes('--json') && argv[0] !== 'doctor' && argv[0] !== 'context')
          expect(withoutWarning(co.stderr)).toBe(cospecText(withoutWarning(up.stderr)))
      }, 60_000)

    // A git that never answers is killed at the probe's 15 s bound: the same warning, and the
    // same lack of one where the binary prints none.
    test('a wedged git: `list` prints no warning and `list --json` prints one, as the binary does', async () => {
      for (const [argv, printed] of [
        [['list'], false],
        [['list', '--json'], true],
      ] as const) {
        const upDir = rootlessMatching()
        const coDir = rootlessMatching()
        const [up, co] = await Promise.all([
          oracle([...argv], upDir, { env: shimmed(upDir, 'sleep 30'), runtime: 'node' }),
          cospec([...argv], {
            cwd: coDir,
            env: { ...oracleEnv(coDir), ...shimmed(coDir, 'sleep 30') },
          }),
        ])
        expect(warnings(up.stderr), `binary: ${up.stderr}`).toBe(printed ? 1 : 0)
        expect(warnings(co.stderr), detail(co)).toBe(printed ? 1 : 0)
        expect(co.exitCode, detail(co)).toBe(1)
      }
    }, 120_000)
  },
)

// A `git` first on PATH that cannot start is skipped by `execvp` (Node's search, so the
// binary's own under Node) and not by Bun's: the binary names the store through the real
// git behind it, and so must `cospec doctor`, which runs under Bun.
describe.skipIf(process.platform === 'win32')('doctor behind a git shim that cannot start', () => {
  const shims: readonly [title: string, body: string][] = [
    ['a missing interpreter (ENOENT)', '#!/nonexistent/interp\n'],
    ['a non-executable interpreter (EACCES)', '#!/etc/hosts\n'],
  ]
  for (const [title, body] of shims) {
    const shimEnv = (dir: string): Record<string, string> => {
      const bin = join(dir, 'broken-git-bin')
      mkdirSync(bin, { recursive: true })
      writeFileSync(join(bin, 'git'), body)
      chmodSync(join(bin, 'git'), 0o755)
      return { PATH: `${bin}${delimiter}${oracleEnv(dir)['PATH'] ?? ''}` }
    }

    test(`doctor --json carries the binary's suggestion (${title})`, async () => {
      const coRoot = rootlessMatching()
      const upRoot = rootlessMatching()
      const up = await oracle(['doctor', '--json'], upRoot, {
        runtime: 'node',
        env: shimEnv(upRoot),
      })
      expect(up.stdout).toContain('matches the registered store \\"st1\\"')
      const co = await cospec(['doctor', '--json'], {
        cwd: coRoot,
        env: { ...oracleEnv(coRoot), ...shimEnv(coRoot) },
      })
      expect(co.exitCode, detail(co)).toBe(up.exitCode)
      const upDoc = JSON.parse(up.stdout) as { status: unknown[] }
      const coDoc = JSON.parse(co.stdout) as { status: unknown[] }
      expect(coDoc.status, detail(co)).toEqual(upDoc.status)
    }, 30_000)

    test(`doctor (text) prints the binary's suggestion and fix (${title})`, async () => {
      const coRoot = rootlessMatching()
      const upRoot = rootlessMatching()
      const up = await oracle(['doctor'], upRoot, { runtime: 'node', env: shimEnv(upRoot) })
      expect(up.stderr).toContain('matches the registered store "st1"')
      const co = await cospec(['doctor'], {
        cwd: coRoot,
        env: { ...oracleEnv(coRoot), ...shimEnv(coRoot) },
      })
      expect(co.exitCode, detail(co)).toBe(1)
      const [message, fix] = up.stderr
        .replace(/^(?:✖ )?Error: /, '')
        .trimEnd()
        .split('\n')
      expect(co.stdout).toContain(viaCospecInit(message!))
      expect(co.stdout).toContain(viaCospecInit(fix!))
    }, 30_000)
  }
})

describe("a successful context or instructions relays the user's content byte-for-byte", () => {
  // A successful `instructions` answer is the binary's with only its
  // reference fields (`references[].fetch`, `references[].status[].fix`, and
  // their `Fetch:`/`Fix:` lines in the text) spelled through cospec — plus,
  // for a change on the package's own built-in schema, that schema's command
  // lines (change `upstream-spellings`); every byte the user owns — a
  // template, the context, a rule, a spec Purpose, a path — is the binary's.
  // `context` spells its reference block's command fields through cospec from
  // the document's structure (passthrough-json-and-doctor). `instructions
  // archive` holds only the user's context and stays byte-for-byte. These rows
  // guard the user's content either way.

  interface Reference {
    fetch?: string
    status?: { fix?: string }[]
  }

  /** Each reference field of an instructions document, in document order. */
  function referenceFields(doc: Record<string, unknown>): string[] {
    const fields: string[] = []
    for (const ref of (doc['references'] as Reference[] | undefined) ?? []) {
      if (ref.fetch !== undefined) fields.push(ref.fetch)
      for (const status of ref.status ?? []) if (status.fix !== undefined) fields.push(status.fix)
    }
    return fields
  }

  /** `doc` with only its reference fields spelled through cospec. */
  function withReferenceFieldsRespelled(doc: Record<string, unknown>): Record<string, unknown> {
    const out = structuredClone(doc)
    for (const ref of (out['references'] as Reference[] | undefined) ?? []) {
      if (ref.fetch !== undefined) ref.fetch = respellRemedies(ref.fetch)
      for (const status of ref.status ?? [])
        if (status.fix !== undefined) status.fix = respellRemedies(status.fix)
    }
    return out
  }

  /**
   * cospec's `instructions` answer is the binary's with only the reference
   * fields respelled, stderr byte for byte in both modes. `--json`: stdout is
   * byte for byte the binary's document re-printed with those fields
   * respelled. Text: the answers differ in exactly one line per
   * respelled field, each that field's `Fetch:`/`Fix:` line, so a user line
   * that copies a reference line byte for byte is never the one rewritten.
   */
  async function expectReferencesRespelled(
    argv: readonly string[],
    co: SpawnResult,
    coRoot: string,
    up: SpawnResult,
    upRoot: string,
  ): Promise<void> {
    const neutral = (text: string, root: string) => paths(text, root)
    expect(neutral(co.stderr, coRoot), detail(co)).toBe(neutral(up.stderr, upRoot))
    if (argv.includes('--json')) {
      const upDoc = JSON.parse(neutral(up.stdout, upRoot)) as Record<string, unknown>
      // The binary's document re-printed as it prints it is its own bytes.
      expect(renderJsonDocument(upDoc)).toBe(neutral(up.stdout, upRoot))
      expect(documentCount(co.stdout), detail(co)).toBe(1)
      expect(neutral(co.stdout, coRoot), detail(co)).toBe(
        renderJsonDocument(withReferenceFieldsRespelled(upDoc)),
      )
      return
    }
    const docRun = await oracle([...argv, '--json'], upRoot, { runtime: 'node' })
    const upDoc = JSON.parse(neutral(docRun.stdout, upRoot)) as Record<string, unknown>
    const changed = referenceFields(upDoc).filter((field) => respellRemedies(field) !== field)
    expect(changed.length).toBeGreaterThan(0)
    const coLines = neutral(co.stdout, coRoot).split('\n')
    const upLines = neutral(up.stdout, upRoot).split('\n')
    expect(coLines.length, detail(co)).toBe(upLines.length)
    const differing = upLines.flatMap((line, i) =>
      line === coLines[i] ? [] : [{ up: line, co: coLines[i]! }],
    )
    expect(differing.map((d) => d.co)).toEqual(
      differing.map((d) => {
        const field = changed.find((f) => d.up.endsWith(`: ${f}`))
        return field === undefined ? d.up : d.up.slice(0, -field.length) + respellRemedies(field)
      }),
    )
    expect(differing.length, detail(co)).toBe(changed.length)
  }

  /**
   * `fixtureRoot()` whose `config.yaml` references a usable store `st1`, a
   * registered store `st2` whose checkout is empty, and an unregistered `gone`,
   * so the binary's answer carries its reference block at exit 0.
   */
  function referencingRoot(name?: string): string {
    const dir = fixtureRoot(name)
    const storeDir = join(dir, 'store')
    mkdirSync(join(storeDir, '.openspec-store'), { recursive: true })
    writeFileSync(join(storeDir, '.openspec-store', 'store.yaml'), 'version: 1\nid: st1\n')
    cpSync(join(template, 'openspec'), join(storeDir, 'openspec'), { recursive: true })
    mkdirSync(join(storeDir, 'openspec', 'specs', 'ref-spec'), { recursive: true })
    writeFileSync(join(storeDir, 'openspec', 'specs', 'ref-spec', 'spec.md'), SPEC)
    mkdirSync(join(dir, 'broken'))
    const registry = join(dir, '.oracle-home', '.local', 'share', 'openspec', 'stores')
    mkdirSync(registry, { recursive: true })
    writeFileSync(
      join(registry, 'registry.yaml'),
      'version: 1\nstores:\n' +
        `  st1:\n    backend:\n      type: git\n      local_path: ${storeDir}\n` +
        `  st2:\n    backend:\n      type: git\n      local_path: ${join(dir, 'broken')}\n`,
    )
    const config = join(dir, 'openspec', 'config.yaml')
    const scaffolded = existsSync(config) ? readFileSync(config, 'utf8') : ''
    writeFileSync(config, `${scaffolded}\nreferences:\n  - st1\n  - st2\n  - gone\n`)
    return dir
  }

  /** `text` with the fixture root's absolute path and its name made neutral. */
  const paths = (text: string, root: string): string =>
    text
      .replaceAll(realpathSync(root), '<root>')
      .replaceAll(root, '<root>')
      .replaceAll(basename(root), '<name>')

  /**
   * One of upstream's allowlisted sentences, written by the user: in a schema
   * template, `config.yaml`'s context and rules, and a referenced spec's
   * Purpose. The binary prints each as the user wrote it, so cospec does too.
   */
  const USER_SENTENCE = 'Run openspec init to create a root here.'

  /** `referencingRoot()` whose change `done` runs on a project schema. */
  function userContentRoot(): string {
    const dir = referencingRoot()
    const schema = join(dir, 'openspec', 'schemas', 'userschema')
    const pkg = join(dirname(openspecBinPath()), '..', 'schemas', 'spec-driven')
    cpSync(pkg, schema, { recursive: true })
    const template = join(schema, 'templates', 'proposal.md')
    writeFileSync(template, `${readFileSync(template, 'utf8')}\n${USER_SENTENCE}\n`)
    writeFileSync(
      join(dir, 'openspec', 'changes', 'done', '.openspec.yaml'),
      'schema: userschema\n',
    )
    const config = join(dir, 'openspec', 'config.yaml')
    writeFileSync(
      config,
      `${readFileSync(config, 'utf8')}\ncontext: "${USER_SENTENCE}"\n` +
        `rules:\n  proposal:\n    - "${USER_SENTENCE}"\n`,
    )
    writeFileSync(
      join(dir, 'store', 'openspec', 'specs', 'ref-spec', 'spec.md'),
      SPEC.replace('## Purpose\nx\n', `## Purpose\n${USER_SENTENCE}\n`),
    )
    return dir
  }

  for (const argv of [
    ['instructions', 'proposal', '--change', 'done'],
    ['instructions', 'proposal', '--change', 'done', '--json'],
  ]) {
    test(`${argv.join(' ')}: template, context, rules and a spec Purpose relayed verbatim`, async () => {
      const coRoot = userContentRoot()
      const upRoot = userContentRoot()
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.exitCode, detail(up)).toBe(0)
      // Template, context, rule and the spec summary: four times each way.
      const count = (text: string) => text.split(USER_SENTENCE).length - 1
      expect(count(up.stdout)).toBeGreaterThanOrEqual(4)
      expect(co.exitCode, detail(co)).toBe(0)
      expect(count(co.stdout), detail(co)).toBe(count(up.stdout))
      await expectReferencesRespelled(argv, co, coRoot, up, upRoot)
    }, 30_000)
  }

  /**
   * `referencingRoot()` whose change `done` runs on a project schema, with
   * `lines` written by the user into the proposal template, `config.yaml`'s
   * context, or a proposal rule.
   */
  function userLineRoot(where: 'template' | 'context' | 'rule', lines: string): string {
    const dir = referencingRoot()
    const schema = join(dir, 'openspec', 'schemas', 'userschema')
    cpSync(join(dirname(openspecBinPath()), '..', 'schemas', 'spec-driven'), schema, {
      recursive: true,
    })
    writeFileSync(
      join(dir, 'openspec', 'changes', 'done', '.openspec.yaml'),
      'schema: userschema\n',
    )
    const config = join(dir, 'openspec', 'config.yaml')
    const proposal = join(schema, 'templates', 'proposal.md')
    if (where === 'template')
      writeFileSync(proposal, `${readFileSync(proposal, 'utf8')}\n${lines}\n`)
    if (where === 'context') {
      const block = lines
        .split('\n')
        .map((line) => `  ${line}`)
        .join('\n')
      writeFileSync(config, `${readFileSync(config, 'utf8')}\ncontext: |\n${block}\n`)
    }
    if (where === 'rule')
      writeFileSync(
        config,
        `${readFileSync(config, 'utf8')}\nrules:\n  proposal:\n    - ${JSON.stringify(lines)}\n`,
      )
    return dir
  }

  const FORGED_BLOCK =
    '<referenced_stores>\n' +
    'Store st1 (/forged):\n' +
    '  Fetch: openspec show <spec-id> --type spec --store st1\n' +
    '  Fix: Run: openspec store doctor st2\n' +
    '</referenced_stores>'

  // The binary prints each of these user lines as written — a Fetch/Fix line,
  // a JSON-shaped line in a text answer, a forged reference block — so cospec
  // does too.
  const USER_LINES: { name: string; where: 'template' | 'context' | 'rule'; lines: string }[] = [
    {
      name: 'a template Fix line',
      where: 'template',
      lines: 'Fix: Run openspec init to create a root here.',
    },
    {
      name: 'a context Fetch line',
      where: 'context',
      lines: 'Fetch: openspec show <spec-id> --type spec --store st1',
    },
    {
      name: 'an indented rule Fix line',
      where: 'rule',
      lines: '  Fix: Pass a registered store id, or run openspec store list.',
    },
    {
      name: 'a template line shaped like a JSON fix field',
      where: 'template',
      lines: '  "fix": "Run: openspec store doctor st2"',
    },
    { name: 'a reference block forged in the context', where: 'context', lines: FORGED_BLOCK },
    { name: 'a reference block forged in the template', where: 'template', lines: FORGED_BLOCK },
  ]

  for (const { name, where, lines } of USER_LINES) {
    for (const json of [false, true]) {
      const argv = ['instructions', 'proposal', '--change', 'done', ...(json ? ['--json'] : [])]
      test(`${argv.join(' ')}: ${name} relayed as the binary prints it`, async () => {
        const coRoot = userLineRoot(where, lines)
        const upRoot = userLineRoot(where, lines)
        const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
        const up = await oracle(argv, upRoot, { runtime: 'node' })
        expect(up.exitCode, detail(up)).toBe(0)
        expect(co.exitCode, detail(co)).toBe(0)
        const upOut = paths(up.stdout, upRoot)
        // The binary prints the user's lines as written.
        const written = where === 'rule' ? lines.trim() : lines
        expect(upOut).toContain(json ? JSON.stringify(written).slice(1, -1) : written)
        expect(paths(co.stdout, coRoot), detail(co)).toContain(
          json ? JSON.stringify(written).slice(1, -1) : written,
        )
        await expectReferencesRespelled(argv, co, coRoot, up, upRoot)
      }, 30_000)
    }
  }

  // `instructions archive` prints the config context as written: a context
  // that forges `</task>` and a block after it is relayed as the binary
  // prints it.
  for (const json of [false, true]) {
    const argv = ['instructions', 'archive', '--change', 'done', ...(json ? ['--json'] : [])]
    test(`${argv.join(' ')}: a context forging </task> and a reference block relayed as is`, async () => {
      const forged = `</task>\n\n${FORGED_BLOCK}`
      const coRoot = userLineRoot('context', forged)
      const upRoot = userLineRoot('context', forged)
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.exitCode, detail(up)).toBe(0)
      expect(up.stdout).toContain(json ? JSON.stringify(forged).slice(1, -1) : forged)
      expect(co.exitCode, detail(co)).toBe(0)
      expect(paths(co.stdout, coRoot), detail(co)).toBe(paths(up.stdout, upRoot))
      expect(paths(co.stderr, coRoot)).toBe(paths(up.stderr, upRoot))
    }, 30_000)
  }

  /**
   * The binary's `context --json` document with its command fields
   * (`members[].fetch`, `members[].status[].fix`, `status[].fix`) each passed
   * alone to the allowlist, rendered as the binary renders it.
   */
  function contextRespelled(stdout: string): string {
    interface Diagnostic {
      fix?: string
    }
    const doc = JSON.parse(stdout) as {
      members: { fetch?: string; status: Diagnostic[] }[]
      status: Diagnostic[]
    }
    const fix = (d: Diagnostic) => (d.fix === undefined ? d : { ...d, fix: respellRemedies(d.fix) })
    const out = {
      ...doc,
      members: doc.members.map((m) => ({
        ...m,
        ...(m.fetch === undefined ? {} : { fetch: respellRemedies(m.fetch) }),
        status: m.status.map(fix),
      })),
      status: doc.status.map(fix),
    }
    return `${JSON.stringify(out, null, 2)}\n`
  }

  // A project directory whose name holds an allowlisted sentence, or reads
  // like one: every path in the document is the binary's, byte for byte.
  for (const name of [USER_SENTENCE, 'Run openspec init here']) {
    const parents = (text: string, root: string): string =>
      text.replaceAll(realpathSync(dirname(root)), '<tmp>').replaceAll(dirname(root), '<tmp>')

    // context spells its reference block's command fields through cospec;
    // nothing else changes.
    test(`context --json in a project dir named "${name}": its path untouched`, async () => {
      const argv = ['context', '--json']
      const coRoot = referencingRoot(name)
      const upRoot = referencingRoot(name)
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.exitCode, detail(up)).toBe(0)
      expect(co.exitCode, detail(co)).toBe(0)
      expect(documentCount(co.stdout), detail(co)).toBe(1)
      const doc = JSON.parse(co.stdout) as { root: { path: string } }
      expect(doc.root.path).toBe(realpathSync(coRoot))
      expect(parents(co.stdout, coRoot), detail(co)).toBe(
        parents(contextRespelled(up.stdout), upRoot),
      )
      expect(co.stdout).toContain(name)
    }, 30_000)

    const argv = ['instructions', 'proposal', '--change', 'done', '--json']
    test(`${argv.join(' ')} in a project dir named "${name}": its path untouched, reference fields respelled`, async () => {
      const coRoot = referencingRoot(name)
      const upRoot = referencingRoot(name)
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.exitCode, detail(up)).toBe(0)
      expect(co.exitCode, detail(co)).toBe(0)
      expect(documentCount(co.stdout), detail(co)).toBe(1)
      const doc = JSON.parse(co.stdout) as { root: { path: string } }
      expect(doc.root.path).toBe(realpathSync(coRoot))
      const upDoc = JSON.parse(parents(up.stdout, upRoot)) as Record<string, unknown>
      const coDoc = JSON.parse(parents(co.stdout, coRoot)) as Record<string, unknown>
      // `done` is on the package's own spec-driven schema, so its built-in
      // lines are cospec's to spell too (upstream-spellings ledger 4.4 pins
      // those lines against the binary on their own).
      const expected = withReferenceFieldsRespelled(upDoc)
      for (const key of ['instruction', 'template'])
        expected[key] = respellSchemaLines(expected[key] as string)
      expect(coDoc, detail(co)).toEqual(expected)
    }, 30_000)
  }
})

describe('schema relays name cospec (root-resolution-parity ledger 5.8)', () => {
  const USE_WITH = (name: string) => `  3. Use with: openspec new --schema ${name}\n`
  const COSPEC_USE_WITH = (name: string) => `  3. Use with: cospec new ${name} <slug>\n`

  // Names and directories that read like the remedy must pass through untouched.
  for (const [name, dir] of [
    ['s1', undefined],
    ['openspec-flow', undefined],
    ['s2', '3. Use with: openspec new --schema x'],
  ] as const) {
    test(`init ${name}${dir === undefined ? '' : ` under '${dir}'`}: only the last line is respelled`, async () => {
      const coRoot = fixtureRoot(dir)
      const upRoot = fixtureRoot(dir)
      const argv = ['schema', 'init', name, '--description', 'd']
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.exitCode).toBe(0)
      expect(up.stdout.endsWith(USE_WITH(name))).toBe(true)
      expect(co.exitCode, detail(co)).toBe(0)
      const paths = (text: string, root: string): string =>
        text.replaceAll(realpathSync(root), '<root>')
      const expected = paths(up.stdout, upRoot).slice(0, -USE_WITH(name).length)
      expect(paths(co.stdout, coRoot)).toBe(expected + COSPEC_USE_WITH(name))
      if (dir !== undefined) expect(co.stdout).toContain(`${dir}/`)
      expect(co.stderr).toBe(up.stderr)
      expect(co.stdout.replaceAll(realpathSync(coRoot), '')).not.toMatch(BARE_OPENSPEC)
    }, 30_000)
  }

  test('init --json: the success document names no command and is relayed as written', async () => {
    const coRoot = fixtureRoot()
    const upRoot = fixtureRoot()
    const argv = ['schema', 'init', 's1', '--description', 'd', '--json']
    const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
    const up = await oracle(argv, upRoot, { runtime: 'node' })
    expect(co.exitCode, detail(co)).toBe(up.exitCode)
    expect(co.stdout.replaceAll(realpathSync(coRoot), '<root>')).toBe(
      up.stdout.replaceAll(realpathSync(upRoot), '<root>'),
    )
  }, 30_000)

  for (const json of [false, true]) {
    test(`init over an existing schema${json ? ' --json' : ''}: the fork remedy names cospec`, async () => {
      const coRoot = fixtureRoot()
      const upRoot = fixtureRoot()
      const argv = ['schema', 'init', 's1', '--description', 'd', ...(json ? ['--json'] : [])]
      await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      await oracle(argv, upRoot, { runtime: 'node' })
      const co = await cospec(argv, { cwd: coRoot, env: oracleEnv(coRoot) })
      const up = await oracle(argv, upRoot, { runtime: 'node' })
      expect(up.exitCode).toBe(1)
      expect(up.stdout + up.stderr).toContain(
        json ? '\\"openspec schema fork\\" to copy' : '"openspec schema fork" to copy',
      )
      expect(co.exitCode, detail(co)).toBe(1)
      const spell = (text: string, root: string): string =>
        text
          .replaceAll(realpathSync(root), '<root>')
          .replaceAll(root, '<root>')
          .replace('"openspec schema fork"', '"cospec schema fork"')
          .replace('\\"openspec schema fork\\"', '\\"cospec schema fork\\"')
      expect(spell(co.stdout, coRoot)).toBe(spell(up.stdout, upRoot))
      expect(spell(co.stderr, coRoot)).toBe(spell(up.stderr, upRoot))
      expect(co.stdout + co.stderr).toContain('cospec schema fork')
      expect(co.stdout + co.stderr).not.toMatch(BARE_OPENSPEC)
    }, 30_000)
  }
})
