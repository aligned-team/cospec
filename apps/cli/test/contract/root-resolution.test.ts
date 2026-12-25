// Differential root-resolution matrix (change `root-resolution-parity`, ledger
// group 1 plus row 2.8). Every row builds a fresh sandbox (own HOME and XDG
// dirs, stores registered through the pinned binary), asks the pinned binary
// which root it selects (`openspec list --json` `.root`, or `.status[0]` on
// failure; `status --json` for the implicit-root row), then calls cospec's
// `resolveRoot` in-process in the same cwd and environment and requires the
// same answer.
//
// Each row is two tests over one fixture:
//   - `oracle:` (active) pins the binary to the ledger's outcome, so a broken
//     fixture fails loudly instead of hiding behind a red cospec row;
//   - `cospec:` compares `resolveRoot` against that oracle run.
//
// Expected cospec messages and fixes are the oracle's own text with every
// `openspec <command>` respelled `cospec <command>` (shipped output never names
// bare `openspec`), never a hard-coded copy. Paths are compared canonically:
// fixtures live under `tmpdir()` as spelled (a symlink on macOS), and only the
// expected side is `realpathSync`ed, so every row also pins design D3.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { delimiter, dirname, join } from 'node:path'

import { STORE_ERROR_CODES } from '../../src/core/openspec.ts'
import {
  type ResolvedRoot,
  resolveRoot,
  type RootDiagnostic,
  RootSelectionError,
} from '../../src/core/root.ts'
import { errnoShape } from '../fixtures/errno.ts'
import { openspecPackageDir, samePackage } from '../fixtures/openspec-package.ts'
import { cleanupAll, cospec, hashTree, writeFiles } from '../fixtures/support.ts'
import {
  captureStderr,
  makeSandbox,
  type OracleDiagnostic,
  type OracleRoot,
  type OracleRun,
  rootOracle,
  type Sandbox,
  setDefaultStore,
  setupStore,
  storePath,
  withSandboxEnv,
} from './support/root-sandbox.ts'
import { oracle } from './support/upstream-oracle.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/context.ts'
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/list.ts'
import '../../src/commands/new.ts'
import '../../src/commands/schema.ts'
import '../../src/commands/schemas.ts'
import '../../src/commands/show.ts'
import '../../src/commands/status.ts'
import '../../src/commands/store.ts'
import '../../src/commands/templates.ts'
import '../../src/commands/view.ts'

afterAll(cleanupAll)

/** `list`'s null-shape ahead of `status` in its `--json` failure document, as the binary prints it. */
const LIST_PAYLOAD = { changes: [], root: null }

interface CospecRoot {
  path: string
  source: string
  store_id?: string
}

type ResolverRun =
  | { kind: 'root'; root: CospecRoot; stderr: string }
  | { kind: 'error'; diagnostic: RootDiagnostic; message: string; stderr: string }

interface Fixture {
  cwd: string
  /** The `--store` flag the row passes, if any. */
  store?: string
}

type Expected = { root: OracleRoot } | { code: string }

/** `openspec <command>` -> `cospec <command>`; paths such as `…/openspec/config.yaml` are untouched. */
function respell(text: string): string {
  return text.replace(/(^|[^/\w.-])openspec (?=[a-z])/g, '$1cospec ')
}

const BARE_OPENSPEC_COMMAND = /(^|[^/\w.-])openspec\s+[a-z]/

const canonical = (path: string): string => realpathSync(path)

/**
 * `run`'s output with a built-in schema's folder named alike: cospec and the oracle read it from
 * their own copies of the package.
 */
const alike = <T extends { stdout: string; stderr: string }>(run: T): T => ({
  ...run,
  stdout: samePackage(run.stdout),
  stderr: samePackage(run.stderr),
})

async function runResolver(
  sb: Sandbox,
  fx: Fixture,
  extraEnv: Record<string, string> = {},
): Promise<ResolverRun> {
  // `json: true` mirrors the oracle's `list --json`: the store banner is
  // human-mode only (design D10), while the ignored-pointer warning prints in
  // both modes.
  const flags: { store?: string; json?: boolean } =
    fx.store === undefined ? { json: true } : { store: fx.store, json: true }
  const { outcome, stderr } = await withSandboxEnv({ ...sb, env: { ...sb.env, ...extraEnv } }, () =>
    captureStderr(() => resolveRoot({ cwd: fx.cwd, flags })),
  )
  if (outcome.ok) {
    const resolved: ResolvedRoot = outcome.value
    const root: CospecRoot = { path: resolved.base, source: resolved.source }
    if (resolved.store !== undefined) root.store_id = resolved.store
    return { kind: 'root', root, stderr }
  }
  const { error } = outcome
  if (!(error instanceof RootSelectionError)) throw error
  return { kind: 'error', diagnostic: error.diagnostic, message: error.message, stderr }
}

interface RowSpec {
  id: string
  title: string
  /** Stores registered in the sandbox (default `alpha`, `beta`). */
  stores?: readonly string[]
  setup: (sb: Sandbox) => Promise<Fixture> | Fixture
  expected: (sb: Sandbox, fx: Fixture) => Expected
  /**
   * Variables set over the sandbox env on both the oracle's run and cospec's
   * (a hook's `GIT_DIR`, a `PATH` with no git); read once the fixture exists.
   */
  env?: (sb: Sandbox, fx: Fixture) => Record<string, string>
  /** The implicit-root row reads `status --json`, since `list` refuses implicit roots. */
  oracleCommand?: 'list' | 'status'
  /** Further oracle facts the ledger row records. */
  oracleExtra?: (sb: Sandbox, fx: Fixture, o: OracleRun) => Promise<void> | void
  /** Replaces the default "message equals the respelled oracle message" check. */
  message?: (actual: string, o: OracleDiagnostic, sb: Sandbox, fx: Fixture) => void
  /** Replaces the default "fix equals the respelled oracle fix" check. */
  fix?: (actual: string | undefined, o: OracleDiagnostic) => void
}

function row(spec: RowSpec): void {
  describe(`${spec.id} ${spec.title}`, () => {
    let sb!: Sandbox
    let fx!: Fixture
    let o!: OracleRun
    let extraEnv: Record<string, string> = {}

    beforeAll(async () => {
      sb = await makeSandbox(spec.stores)
      fx = await spec.setup(sb)
      extraEnv = spec.env?.(sb, fx) ?? {}
      const storeArgs = fx.store === undefined ? [] : ['--store', fx.store]
      o = await rootOracle(
        sb,
        fx.cwd,
        [spec.oracleCommand ?? 'list', '--json', ...storeArgs],
        extraEnv,
      )
    })

    test('oracle: the pinned binary reports the ledger outcome', async () => {
      const expected = spec.expected(sb, fx)
      if ('root' in expected) {
        expect(o.exitCode).toBe(0)
        expect(o.root).toEqual(expected.root)
      } else {
        expect(o.exitCode).toBe(1)
        expect(o.root).toBeNull()
        expect(o.diagnostic?.code).toBe(expected.code)
      }
      await spec.oracleExtra?.(sb, fx, o)
    })

    const cospecTest = async (): Promise<void> => {
      const c = await runResolver(sb, fx, extraEnv)
      expect(c.stderr).toBe(o.stderr)
      if (o.diagnostic === undefined) {
        expect(c.kind).toBe('root')
        if (c.kind === 'root') expect(c.root).toEqual(o.root as CospecRoot)
        return
      }
      expect(c.kind).toBe('error')
      if (c.kind !== 'error') return
      const d = c.diagnostic
      expect(d.severity).toBe('error')
      expect(d.code).toBe(o.diagnostic.code)
      expect<string | undefined>(d.target).toBe(o.diagnostic.target)
      expect(c.message).toBe(`${d.message}\nFix: ${d.fix}`)
      expect(d.message).not.toMatch(BARE_OPENSPEC_COMMAND)
      expect(d.fix).toBeString()
      expect(d.fix).not.toMatch(BARE_OPENSPEC_COMMAND)
      if (spec.message === undefined) expect(d.message).toBe(respell(o.diagnostic.message))
      else spec.message(d.message, o.diagnostic, sb, fx)
      if (spec.fix === undefined) expect(d.fix).toBe(respell(o.diagnostic.fix ?? ''))
      else spec.fix(d.fix, o.diagnostic)
    }
    const label = 'cospec: resolveRoot matches the oracle'
    test(label, cospecTest)
  })
}

/** Create `<sandbox>/work/<name>` with `dirs` and `files` under it. */
function repo(
  sb: Sandbox,
  name: string,
  layout: { dirs?: string[]; files?: Record<string, string> } = {},
): string {
  const dir = join(sb.dir, 'work', name)
  mkdirSync(dir, { recursive: true })
  for (const d of layout.dirs ?? []) mkdirSync(join(dir, d), { recursive: true })
  writeFiles(dir, layout.files ?? {})
  return dir
}

function bare(sb: Sandbox): string {
  return repo(sb, 'bare')
}

/** M1's tree: a planning root (`openspec/changes/`) with a nested `src/deep`. */
function planningRoot(sb: Sandbox): string {
  return repo(sb, 'm1', { dirs: ['openspec/changes', 'src/deep'] })
}

const nearest = (dir: string): Expected => ({ root: { path: canonical(dir), source: 'nearest' } })

const storeRoot = (sb: Sandbox, id: string, source: string): Expected => ({
  root: { path: canonical(storePath(sb, id)), source, store_id: id },
})

const code = (c: string): Expected => ({ code: c })

/** Record the repo dir a fixture was built in, for `expected` to read back. */
const repos = new WeakMap<Fixture, string>()

function at(dir: string, cwd = dir, store?: string): Fixture {
  const fx: Fixture = store === undefined ? { cwd } : { cwd, store }
  repos.set(fx, dir)
  return fx
}

function repoOf(fx: Fixture): string {
  const dir = repos.get(fx)
  if (dir === undefined) throw new Error('fixture was not built with at()')
  return dir
}

const configOnly = (body: string, file = 'config.yaml'): { files: Record<string, string> } => ({
  files: { [`openspec/${file}`]: body },
})

/** `alpha`, `beta`, then a `gamma` for `breakGamma` to damage. */
const WITH_GAMMA = ['alpha', 'beta', 'gamma'] as const

function gammaRoot(sb: Sandbox): string {
  return storePath(sb, 'gamma')
}

function removeGammaMetadata(sb: Sandbox): void {
  rmSync(join(gammaRoot(sb), '.openspec-store', 'store.yaml'))
}

/** Overwrite the sandbox's store registry with YAML the binary cannot parse. */
function breakRegistry(sb: Sandbox): void {
  writeFileSync(
    join(sb.env['XDG_DATA_HOME']!, 'openspec', 'stores', 'registry.yaml'),
    'version: [\n',
  )
}

/** M16's layout: stores kept at `$HOME/openspec/<id>`, one of them named `specs`. */
async function homeStores(sb: Sandbox): Promise<void> {
  await setupStore(sb, 'homestore', join(sb.home, 'openspec', 'homestore'))
  await setupStore(sb, 'specs', join(sb.home, 'openspec', 'specs'))
}

// --- Ledger group 1: the resolver picks the binary's root on every fixture ---

describe('root-resolution matrix (pinned binary as oracle)', () => {
  row({
    id: 'M1',
    title: 'subdirectory of a planning root',
    setup: (sb) => {
      const dir = planningRoot(sb)
      return at(dir, join(dir, 'src/deep'))
    },
    expected: (_sb, fx) => nearest(repoOf(fx)),
  })

  row({
    id: 'M2',
    title: 'config-only openspec/ from the root',
    setup: (sb) => at(repo(sb, 'm2', configOnly('schema: spec-driven\n'))),
    expected: (_sb, fx) => nearest(repoOf(fx)),
  })

  row({
    id: 'M2 (sub)',
    title: 'config-only openspec/ from a subdirectory',
    setup: (sb) => {
      const dir = repo(sb, 'm2', { ...configOnly('schema: spec-driven\n'), dirs: ['sub'] })
      return at(dir, join(dir, 'sub'))
    },
    expected: (_sb, fx) => nearest(repoOf(fx)),
  })

  row({
    id: 'M3',
    title: 'planning root with a store pointer warns and stays local',
    setup: (sb) =>
      at(repo(sb, 'm3', { dirs: ['openspec/changes'], ...configOnly('store: alpha\n') })),
    expected: (_sb, fx) => nearest(repoOf(fx)),
    oracleExtra: (_sb, fx, o) => {
      const cfg = canonical(join(repoOf(fx), 'openspec/config.yaml'))
      expect(o.stderr).toBe(
        `Warning: ${cfg} declares store 'alpha', but this directory is a real OpenSpec root; ` +
          'the declaration is ignored.\n',
      )
    },
  })

  row({
    id: 'M4',
    title: 'config-only pointer',
    setup: (sb) => at(repo(sb, 'm4', configOnly('store: alpha\n'))),
    expected: (sb) => storeRoot(sb, 'alpha', 'declared'),
  })

  row({
    id: 'M5',
    title: 'config-only pointer found from a subdirectory',
    setup: (sb) => {
      const dir = repo(sb, 'm4', { ...configOnly('store: alpha\n'), dirs: ['deeper'] })
      return at(dir, join(dir, 'deeper'))
    },
    expected: (sb) => storeRoot(sb, 'alpha', 'declared'),
  })

  row({
    id: 'M6',
    title: 'unparseable pointer',
    setup: (sb) => at(repo(sb, 'm6', configOnly('store: [unclosed\n'))),
    expected: () => code('invalid_store_pointer'),
  })

  row({
    id: 'M7',
    title: 'non-string pointer',
    setup: (sb) => at(repo(sb, 'm7', configOnly('store:\n  - alpha\n  - beta\n'))),
    expected: () => code('invalid_store_pointer'),
  })

  row({
    id: 'M8',
    title: 'empty-string pointer on a config-only root',
    setup: (sb) => at(repo(sb, 'm8', configOnly('store: ""\n'))),
    expected: () => code('invalid_store_id'),
  })

  row({
    id: 'M8b',
    title: 'empty-string pointer on a planning root warns naming an empty id',
    setup: (sb) =>
      at(repo(sb, 'm8b', { dirs: ['openspec/changes'], ...configOnly('store: ""\n') })),
    expected: (_sb, fx) => nearest(repoOf(fx)),
    oracleExtra: (_sb, _fx, o) => {
      expect(o.stderr).toContain("declares store ''")
    },
  })

  row({
    id: 'M9',
    title: 'unknown pointer id',
    setup: (sb) => at(repo(sb, 'm9', configOnly('store: nope\n'))),
    expected: () => code('unknown_store'),
    // Design D4 keeps cospec's own unknown-store wording behind upstream's prefix.
    message: (actual, _o, _sb, fx) => {
      const cfg = canonical(join(repoOf(fx), 'openspec/config.yaml'))
      expect(actual.startsWith(`Declared in ${cfg}: `)).toBe(true)
      expect(actual).toContain('alpha, beta')
    },
    fix: (actual) => {
      expect(actual).toContain('cospec store register')
    },
  })

  row({
    id: 'M10',
    title: 'malformed pointer on a planning root is ignored without a warning',
    setup: (sb) =>
      at(repo(sb, 'm10', { dirs: ['openspec/specs'], ...configOnly('store: [unclosed\n') })),
    expected: (_sb, fx) => nearest(repoOf(fx)),
    oracleExtra: (_sb, _fx, o) => {
      expect(o.stderr).toBe('')
    },
  })

  row({
    id: 'M11',
    title: 'config.yml pointer',
    setup: (sb) => at(repo(sb, 'm11', configOnly('store: alpha\n', 'config.yml'))),
    expected: (sb) => storeRoot(sb, 'alpha', 'declared'),
  })

  row({
    id: 'M12',
    title: 'explicit --store from a bare directory',
    setup: (sb) => at(bare(sb), undefined, 'alpha'),
    expected: (sb) => storeRoot(sb, 'alpha', 'store'),
  })

  row({
    id: 'M12b',
    title: 'explicit --store from inside a planning root',
    setup: (sb) => {
      const dir = planningRoot(sb)
      return at(dir, join(dir, 'src/deep'), 'alpha')
    },
    expected: (sb) => storeRoot(sb, 'alpha', 'store'),
  })

  row({
    id: 'M13',
    title: 'defaultStore from a bare directory',
    setup: async (sb) => {
      await setDefaultStore(sb, 'beta')
      return at(bare(sb))
    },
    expected: (sb) => storeRoot(sb, 'beta', 'global_default'),
  })

  row({
    id: 'M13b',
    title: 'defaultStore never outranks an enclosing planning root',
    setup: async (sb) => {
      await setDefaultStore(sb, 'beta')
      const dir = planningRoot(sb)
      return at(dir, join(dir, 'src/deep'))
    },
    expected: (_sb, fx) => nearest(repoOf(fx)),
  })

  row({
    id: 'M14',
    title: 'stale defaultStore',
    setup: async (sb) => {
      await setDefaultStore(sb, 'gone')
      return at(bare(sb))
    },
    expected: () => code('unknown_store'),
    // Design D4 keeps cospec's own unknown-store wording behind upstream's prefix.
    message: (actual) => {
      expect(actual.startsWith("Global defaultStore 'gone': ")).toBe(true)
      expect(actual).toContain('alpha, beta')
    },
  })

  row({
    id: 'M15',
    title: 'registered stores and no root',
    setup: (sb) => at(bare(sb)),
    expected: () => code('no_root_with_registered_stores'),
  })

  row({
    id: 'M16',
    title: '$HOME/openspec/<id> store layout, cwd $HOME',
    setup: async (sb) => {
      await homeStores(sb)
      return at(sb.home)
    },
    expected: () => code('no_root_with_registered_stores'),
  })

  row({
    id: 'M16 (proj)',
    title: '$HOME/openspec/<id> store layout, cwd $HOME/work/proj',
    setup: async (sb) => {
      await homeStores(sb)
      const cwd = join(sb.home, 'work', 'proj')
      mkdirSync(cwd, { recursive: true })
      return at(sb.home, cwd)
    },
    expected: () => code('no_root_with_registered_stores'),
  })

  row({
    id: 'M16b',
    title: 'real project under a $HOME store layout',
    setup: async (sb) => {
      await homeStores(sb)
      const real = join(sb.home, 'work', 'real')
      mkdirSync(join(real, 'openspec', 'changes'), { recursive: true })
      mkdirSync(join(real, 'a'), { recursive: true })
      return at(real, join(real, 'a'))
    },
    expected: (_sb, fx) => nearest(repoOf(fx)),
  })

  row({
    id: 'M17',
    title: 'bare openspec/ skipped mid-walk',
    setup: (sb) => {
      const dir = repo(sb, 'm17', { dirs: ['openspec/changes', 'inner/openspec', 'inner/x'] })
      return at(dir, join(dir, 'inner/x'))
    },
    expected: (_sb, fx) => nearest(repoOf(fx)),
  })

  row({
    id: 'M18',
    title: 'symlinked cwd',
    setup: (sb) => {
      const dir = planningRoot(sb)
      const link = join(sb.dir, 'link')
      symlinkSync(join(dir, 'src'), link)
      return at(dir, join(link, 'deep'))
    },
    expected: (_sb, fx) => nearest(repoOf(fx)),
  })

  row({
    id: 'M19',
    title: 'implicit root with no stores registered',
    stores: [],
    setup: (sb) => at(bare(sb)),
    oracleCommand: 'status',
    expected: (_sb, fx) => ({ root: { path: canonical(repoOf(fx)), source: 'implicit' } }),
    oracleExtra: async (sb, fx) => {
      const list = await rootOracle(sb, fx.cwd, ['list', '--json'])
      expect(list.exitCode).toBe(1)
      expect(list.diagnostic?.code).toBe('no_openspec_root')
    },
  })

  row({
    id: 'M20',
    title: 'pre-config project (openspec/project.md only)',
    stores: [],
    setup: (sb) => at(repo(sb, 'm20', { files: { 'openspec/project.md': '# Project\n' } })),
    expected: (_sb, fx) => ({ root: { path: canonical(repoOf(fx)), source: 'implicit' } }),
  })

  row({
    id: 'M21',
    title: 'references: without store:',
    setup: (sb) => at(repo(sb, 'm21', configOnly('schema: spec-driven\nreferences:\n  - alpha\n'))),
    expected: (_sb, fx) => nearest(repoOf(fx)),
  })

  // --- Store health (design D9): a fresh, individually broken `gamma` per row ---

  row({
    id: 'M22',
    title: 'store metadata missing',
    stores: WITH_GAMMA,
    setup: (sb) => {
      removeGammaMetadata(sb)
      return at(bare(sb), undefined, 'gamma')
    },
    expected: () => code('store_identity_mismatch'),
  })

  row({
    id: 'M23',
    title: 'store metadata id differs from the registered id',
    stores: WITH_GAMMA,
    setup: (sb) => {
      writeFileSync(join(gammaRoot(sb), '.openspec-store', 'store.yaml'), 'version: 1\nid: zeta\n')
      return at(bare(sb), undefined, 'gamma')
    },
    expected: () => code('store_identity_mismatch'),
  })

  row({
    id: 'M24',
    title: 'store without openspec/config.yaml',
    stores: WITH_GAMMA,
    setup: (sb) => {
      rmSync(join(gammaRoot(sb), 'openspec', 'config.yaml'))
      return at(bare(sb), undefined, 'gamma')
    },
    expected: () => code('unhealthy_store_root'),
  })

  row({
    id: 'M24b',
    title: 'store without openspec/',
    stores: WITH_GAMMA,
    setup: (sb) => {
      rmSync(join(gammaRoot(sb), 'openspec'), { recursive: true })
      return at(bare(sb), undefined, 'gamma')
    },
    expected: () => code('unhealthy_store_root'),
  })

  row({
    id: 'M25',
    title: 'store openspec/specs is a file',
    stores: WITH_GAMMA,
    setup: (sb) => {
      const specs = join(gammaRoot(sb), 'openspec', 'specs')
      rmSync(specs, { recursive: true })
      writeFileSync(specs, '')
      return at(bare(sb), undefined, 'gamma')
    },
    expected: () => code('unhealthy_store_root'),
    oracleExtra: (_sb, _fx, o) => {
      expect(o.diagnostic?.message).toContain('openspec/specs/ exists but is not a directory.')
    },
  })

  row({
    id: 'M25b',
    title: 'store with no specs/ or changes/ is still healthy',
    stores: WITH_GAMMA,
    setup: (sb) => {
      rmSync(join(gammaRoot(sb), 'openspec', 'specs'), { recursive: true })
      rmSync(join(gammaRoot(sb), 'openspec', 'changes'), { recursive: true })
      return at(bare(sb), undefined, 'gamma')
    },
    expected: (sb) => storeRoot(sb, 'gamma', 'store'),
  })

  row({
    id: 'M26',
    title: 'store metadata unparseable',
    stores: WITH_GAMMA,
    setup: (sb) => {
      writeFileSync(join(gammaRoot(sb), '.openspec-store', 'store.yaml'), 'version: [\n')
      return at(bare(sb), undefined, 'gamma')
    },
    expected: () => code('invalid_store_metadata'),
    // The tail is the YAML parser's own text, which the design does not pin.
    message: (actual) => {
      expect(actual.startsWith('Invalid store metadata state: ')).toBe(true)
    },
  })

  row({
    id: 'M27',
    title: 'broken store selected through a config-only pointer',
    stores: WITH_GAMMA,
    setup: (sb) => {
      removeGammaMetadata(sb)
      return at(repo(sb, 'm27', configOnly('store: gamma\n')))
    },
    expected: () => code('store_identity_mismatch'),
    oracleExtra: (_sb, fx, o) => {
      const cfg = canonical(join(repoOf(fx), 'openspec/config.yaml'))
      expect(o.diagnostic?.message.startsWith(`Declared in ${cfg}: Store 'gamma' is missing`)).toBe(
        true,
      )
    },
  })

  row({
    id: 'M27 (default)',
    title: 'broken store selected through defaultStore',
    stores: WITH_GAMMA,
    setup: async (sb) => {
      removeGammaMetadata(sb)
      await setDefaultStore(sb, 'gamma')
      return at(bare(sb))
    },
    expected: () => code('store_identity_mismatch'),
    oracleExtra: (_sb, _fx, o) => {
      expect(
        o.diagnostic?.message.startsWith(
          "Global defaultStore 'gamma': Store 'gamma' is missing identity metadata",
        ),
      ).toBe(true)
    },
  })
})

// --- Change `store-suggestion`: the no-root error names the store matching `origin` ---
//
// Rows S1-S21 are matrix rows like M1-M27: the pinned binary decides, and
// cospec's `resolveRoot` must answer the same diagnostic (code, target, message
// and fix, the message and fix respelled for cospec). The oracle test of each row
// pins the fixture to the ledger's outcome, so a fixture that stopped producing
// a suggestion fails loudly instead of leaving the cospec row comparing two
// generic messages. The suite preload removes `GIT_DIR` and its siblings from
// every process, so the hook rows set them themselves, on both runs.

const SUGGEST_FIX = (id: string): string =>
  `Rerun with --store ${id}, or add "store: ${id}" to openspec/config.yaml.`

/** `git <args>` in `dir` under the sandbox environment. */
function git(sb: Sandbox, dir: string, args: string[]): void {
  const res = Bun.spawnSync(['git', ...args], { cwd: dir, env: sb.env })
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr.toString()}`)
}

/** `<sandbox>/work/<name>` as a git repository, with `origin` added unless it is null. */
function gitRepo(
  sb: Sandbox,
  name: string,
  origin: string | null,
  layout: { dirs?: string[]; files?: Record<string, string> } = {},
): string {
  const dir = repo(sb, name, layout)
  git(sb, dir, ['init', '-q'])
  if (origin !== null) git(sb, dir, ['remote', 'add', 'origin', origin])
  return dir
}

/** The oracle's diagnostic names `id` through `--store` and the `store:` line, and only suggests. */
function suggests(id: string): RowSpec['oracleExtra'] {
  return (_sb, _fx, o) => {
    expect(o.diagnostic?.message).toBe(
      'No OpenSpec root found in the current directory or its ancestors. ' +
        `This repo's origin name matches the registered store "${id}". To use it, rerun with ` +
        `--store ${id}, or add "store: ${id}" to openspec/config.yaml so every command here ` +
        'uses it.',
    )
    expect(o.diagnostic?.fix).toBe(SUGGEST_FIX(id))
    expect(o.diagnostic?.target).toBe('openspec.root')
  }
}

/** The oracle's diagnostic is the registered-stores message, with no suggestion. */
const generic: RowSpec['oracleExtra'] = (_sb, _fx, o) => {
  expect(o.diagnostic?.message).toContain('Registered stores: ')
  expect(o.diagnostic?.message).not.toContain('matches the registered store')
  expect(o.diagnostic?.fix).toStartWith('Rerun with --store <id> (registered: ')
}

/** Row ids S2-S6: each origin spelling normalizes to the registered `my-project`. */
const NORMALIZATION_ORIGINS: readonly [id: string, title: string, origin: string][] = [
  ['S2', 'PascalCase repository name over https', 'https://github.com/team/MyProject.git'],
  ['S3', 'ssh:// URL', 'ssh://git@github.com/team/my-project.git'],
  [
    'S4',
    'scp-like URL with a subgroup and no .git suffix',
    'git@gitlab.example.com:group/subgroup/my-project',
  ],
  ['S5', 'trailing slash after .git', 'https://github.com/team/my-project.git/'],
  ['S6', 'upper-case .GIT suffix on a hyphenated name', 'git@github.com:team/My-Project.GIT'],
  ['S6b', 'underscores and dots in the repository name', 'https://github.com/team/my_project.git'],
]

describe('store suggestion rows (pinned binary as oracle)', () => {
  const STORES = ['my-project', 'other'] as const

  row({
    id: 'S1',
    title: 'origin names a registered store',
    stores: STORES,
    setup: (sb) => at(gitRepo(sb, 'my-project', 'git@github.com:team/my-project.git')),
    expected: () => code('no_root_with_registered_stores'),
    oracleExtra: suggests('my-project'),
  })

  row({
    id: 'S1 (sub)',
    title: 'origin names a registered store, probed from a subdirectory',
    stores: STORES,
    setup: (sb) => {
      const dir = gitRepo(sb, 'my-project', 'https://github.com/team/my-project.git', {
        dirs: ['src/deep'],
      })
      return at(dir, join(dir, 'src/deep'))
    },
    expected: () => code('no_root_with_registered_stores'),
    oracleExtra: suggests('my-project'),
  })

  for (const [id, title, origin] of NORMALIZATION_ORIGINS)
    row({
      id,
      title: `${title} suggests my-project`,
      stores: STORES,
      setup: (sb) => at(gitRepo(sb, 'checkout', origin)),
      expected: () => code('no_root_with_registered_stores'),
      oracleExtra: suggests('my-project'),
    })

  row({
    id: 'S6c',
    title: 'url.<base>.insteadOf rewrites the origin before the name is read',
    stores: STORES,
    setup: (sb) => {
      const dir = gitRepo(sb, 'aliased', 'team:my-project')
      git(sb, dir, ['config', 'url.https://github.com/team/.insteadOf', 'team:'])
      return at(dir)
    },
    expected: () => code('no_root_with_registered_stores'),
    oracleExtra: suggests('my-project'),
  })

  row({
    id: 'S7',
    title: 'origin names a store that is not registered',
    stores: ['other-project', 'zeta', 'alpha'],
    setup: (sb) => at(gitRepo(sb, 'my-project', 'https://github.com/team/my-project.git')),
    expected: () => code('no_root_with_registered_stores'),
    oracleExtra: generic,
  })

  row({
    id: 'S7b',
    title: 'a registered id that is only a prefix of the origin name is not a match',
    stores: ['my', 'my-project-2'],
    setup: (sb) => at(gitRepo(sb, 'my-project', 'https://github.com/team/my-project.git')),
    expected: () => code('no_root_with_registered_stores'),
    oracleExtra: generic,
  })

  row({
    id: 'S7c',
    title: 'only a remote named something other than origin names a store',
    stores: STORES,
    setup: (sb) => {
      const dir = gitRepo(sb, 'my-project', null)
      git(sb, dir, ['remote', 'add', 'upstream', 'https://github.com/team/my-project.git'])
      return at(dir)
    },
    expected: () => code('no_root_with_registered_stores'),
    oracleExtra: generic,
  })

  // A basename is not authority: with a defaultStore, two orgs' `api` both
  // resolve to the default and never to the store `api`.
  for (const org of ['company-a', 'company-b'])
    row({
      id: `S8 (${org})`,
      title: `defaultStore outranks an origin that names the registered api (${org})`,
      stores: ['intended-store', 'api'],
      setup: async (sb) => {
        await setDefaultStore(sb, 'intended-store')
        return at(gitRepo(sb, `${org}/api`, `https://github.com/${org}/api.git`))
      },
      expected: (sb) => storeRoot(sb, 'intended-store', 'global_default'),
    })

  row({
    id: 'S9',
    title: 'a planning root outranks an origin that names a registered store',
    stores: STORES,
    setup: (sb) =>
      at(
        gitRepo(sb, 'my-project', 'git@github.com:team/my-project.git', {
          dirs: ['openspec/changes'],
        }),
      ),
    expected: (_sb, fx) => nearest(repoOf(fx)),
  })

  row({
    id: 'S9b',
    title: 'a config-only store pointer outranks an origin that names another store',
    stores: STORES,
    setup: (sb) =>
      at(
        gitRepo(
          sb,
          'my-project',
          'git@github.com:team/my-project.git',
          configOnly('store: other\n'),
        ),
      ),
    expected: (sb) => storeRoot(sb, 'other', 'declared'),
  })

  // The hook rows: git exports these to a hook, and a probe that inherits them
  // reads `other-project`'s origin instead of the repository it was asked about.
  const HOOK_STORES = ['my-project', 'other-project'] as const
  const hookRow = (
    id: string,
    title: string,
    vars: (other: string) => Record<string, string>,
  ): void =>
    row({
      id,
      title,
      stores: HOOK_STORES,
      setup: (sb) => {
        const target = gitRepo(sb, 'my-project', 'https://github.com/team/my-project.git')
        const other = gitRepo(sb, 'other-project', 'https://github.com/team/other-project.git')
        const fx = at(target)
        others.set(fx, other)
        return fx
      },
      env: (_sb, fx) => vars(othersOf(fx)),
      expected: () => code('no_root_with_registered_stores'),
      oracleExtra: suggests('my-project'),
    })
  const others = new WeakMap<Fixture, string>()
  const othersOf = (fx: Fixture): string => {
    const dir = others.get(fx)
    if (dir === undefined) throw new Error('fixture has no second repository')
    return dir
  }

  hookRow('S10', 'GIT_DIR names another repository', (o) => ({ GIT_DIR: join(o, '.git') }))
  hookRow('S10b', 'GIT_COMMON_DIR names another repository', (o) => ({
    GIT_COMMON_DIR: join(o, '.git'),
  }))
  // S11 agrees with the binary with or without the strip: neither variable changes what
  // `git remote get-url origin` reads. It pins the binary's answer; the unit rows in
  // `git-origin.test.ts` are the evidence that cospec removes them.
  hookRow('S11', 'GIT_WORK_TREE and GIT_INDEX_FILE name another repository', (o) => ({
    GIT_WORK_TREE: o,
    GIT_INDEX_FILE: join(o, '.git', 'index'),
  }))
  hookRow('S12', 'all six repository-location variables name another repository', (o) => ({
    GIT_DIR: join(o, '.git'),
    GIT_WORK_TREE: o,
    GIT_INDEX_FILE: join(o, '.git', 'index'),
    GIT_OBJECT_DIRECTORY: join(o, '.git', 'objects'),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: join(o, '.git', 'objects'),
    GIT_COMMON_DIR: join(o, '.git'),
  }))

  row({
    id: 'S13',
    title: 'a repository with no origin gives the registered-stores message',
    stores: STORES,
    setup: (sb) => at(gitRepo(sb, 'my-project', null)),
    expected: () => code('no_root_with_registered_stores'),
    oracleExtra: generic,
  })

  row({
    id: 'S14',
    title: 'a directory outside any repository gives the registered-stores message',
    stores: STORES,
    setup: (sb) => at(repo(sb, 'my-project')),
    expected: () => code('no_root_with_registered_stores'),
    oracleExtra: generic,
  })

  row({
    id: 'S15',
    title: 'no git on PATH gives the registered-stores message',
    stores: STORES,
    setup: (sb) => at(gitRepo(sb, 'my-project', 'https://github.com/team/my-project.git')),
    env: (sb) => {
      const empty = join(sb.dir, 'no-git-bin')
      mkdirSync(empty, { recursive: true })
      return { PATH: empty }
    },
    expected: () => code('no_root_with_registered_stores'),
    oracleExtra: generic,
  })
})

// --- The same answer through the CLI: human text, --json documents, the remedies, no probe off-path ---

describe('store suggestion through the CLI (pinned binary beside cospec)', () => {
  let sb!: Sandbox
  let checkout!: string

  beforeAll(async () => {
    sb = await makeSandbox(['my-project', 'other'])
    checkout = gitRepo(sb, 'my-project', 'git@github.com:team/my-project.git')
  })

  /** The binary's human failure text with cospec's prefix: `✖ Error: ` / `Error: ` -> `cospec: `. */
  const asCospec = (text: string): string => respell(text.replace(/^(?:✖ )?Error: /, 'cospec: '))

  test('human mode: the binary names the store, cospec prints the same text after `cospec: `', async () => {
    const up = await oracle(['list'], sb.dir, { cwd: checkout })
    expect(up.exitCode).toBe(1)
    expect(up.stdout).toBe('')
    expect(up.stderr).toContain('matches the registered store "my-project"')
    const co = await cospec(['list'], { cwd: checkout, env: sb.env })
    expect(co.exitCode).toBe(1)
    expect(co.stdout).toBe('')
    expect(co.stderr).toBe(asCospec(up.stderr))
    expect(co.stderr).toStartWith('cospec: No OpenSpec root found')
    expect(co.stderr).toContain('\nFix: Rerun with --store my-project, or add "store: my-project"')
    expect(`${co.stdout}${co.stderr}`).not.toMatch(BARE_OPENSPEC_COMMAND)
  })

  test('the suggestion only suggests: nothing is selected or written', async () => {
    const co = await cospec(['list', '--json'], { cwd: checkout, env: sb.env })
    expect(co.exitCode).toBe(1)
    const doc = JSON.parse(co.stdout) as { root: unknown; status: { code: string }[] }
    expect(doc.root).toBeNull()
    expect(doc.status[0]?.code).toBe('no_root_with_registered_stores')
    expect(existsSync(join(checkout, 'openspec'))).toBe(false)
  })

  // The failure document: the command's own empty payload ahead of `status`, with
  // every key and value the binary's, in the binary's order.
  for (const argv of [
    ['list', '--json'],
    ['context', '--json'],
    ['schemas', '--json'],
  ]) {
    test(`${argv.join(' ')}: one document, the binary's keys and values, the suggestion in status`, async () => {
      const upRun = await oracle(argv, sb.dir, { cwd: checkout })
      expect(upRun.exitCode).toBe(1)
      const up = JSON.parse(upRun.stdout) as Record<string, unknown> & {
        status: Record<string, unknown>[]
      }
      expect(up.status[0]?.['message']).toContain('matches the registered store "my-project"')
      const co = await cospec(argv, { cwd: checkout, env: sb.env })
      expect(co.exitCode).toBe(1)
      expect(co.stderr).toBe('')
      const doc = JSON.parse(co.stdout) as Record<string, unknown> & {
        status: Record<string, unknown>[]
      }
      expect(Object.keys(doc)).toEqual(Object.keys(up))
      const { status: coStatus, ...coPayload } = doc
      const { status: upStatus, ...upPayload } = up
      expect(coPayload).toEqual(upPayload)
      expect(coStatus).toHaveLength(1)
      expect(Object.keys(coStatus[0]!)).toEqual(Object.keys(upStatus[0]!))
      expect(coStatus[0]).toEqual(upStatus[0]!)
      expect(co.stdout).toBe(`${JSON.stringify(doc, null, 2)}\n`)
    })
  }

  test('the remedies it names select the store: --store, then a store: line', async () => {
    const dir = gitRepo(sb, 'remedies', 'git@github.com:team/my-project.git')
    const first = await cospec(['list', '--json'], { cwd: dir, env: sb.env })
    expect(first.exitCode).toBe(1)
    expect(first.stdout).toContain('matches the registered store \\"my-project\\"')
    const storeDir = canonical(storePath(sb, 'my-project'))

    const viaFlag = await cospec(['list', '--json', '--store', 'my-project'], {
      cwd: dir,
      env: sb.env,
    })
    expect(viaFlag.exitCode).toBe(0)
    const flagOracle = await rootOracle(sb, dir, ['list', '--json', '--store', 'my-project'])
    expect((JSON.parse(viaFlag.stdout) as { root: unknown }).root).toEqual(flagOracle.root)
    expect(flagOracle.root).toEqual({ path: storeDir, source: 'store', store_id: 'my-project' })

    writeFiles(dir, { 'openspec/config.yaml': 'store: my-project\n' })
    const viaPointer = await cospec(['list', '--json'], { cwd: dir, env: sb.env })
    expect(viaPointer.exitCode).toBe(0)
    const pointerOracle = await rootOracle(sb, dir, ['list', '--json'])
    expect((JSON.parse(viaPointer.stdout) as { root: unknown }).root).toEqual(pointerOracle.root)
    expect(pointerOracle.root).toEqual({
      path: storeDir,
      source: 'declared',
      store_id: 'my-project',
    })
  })

  // `templates` and `schema` select no root in the binary, so cospec must not
  // probe for one either: a probe could only add a warning the binary never prints.
  const noProbe: readonly string[][] = [
    ['templates', '--json'],
    ['schema', 'which', 'spec-driven', '--json'],
  ]
  for (const argv of noProbe)
    test.skipIf(process.platform === 'win32')(
      `${argv.slice(0, 2).join(' ')} runs no git and prints the binary's answer`,
      async () => {
        const bin = join(sb.dir, 'recording-bin')
        const log = join(sb.dir, 'git-calls.log')
        mkdirSync(bin, { recursive: true })
        writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "$@" >> '${log}'\nexit 1\n`)
        chmodSync(join(bin, 'git'), 0o755)
        const up = await oracle(argv, sb.dir, { cwd: checkout })
        const co = await cospec(argv, {
          cwd: checkout,
          env: { ...sb.env, PATH: `${bin}${delimiter}${sb.env['PATH'] ?? ''}` },
        })
        expect(co.exitCode).toBe(up.exitCode)
        expect(samePackage(co.stdout)).toBe(samePackage(up.stdout))
        expect(co.stderr).toBe(up.stderr)
        expect(existsSync(log)).toBe(false)
      },
    )

  // The generic answer when git has nothing to say, with stderr holding only the message.
  const plain: readonly [title: string, dir: () => string, env?: () => Record<string, string>][] = [
    ['a repository with no origin', () => gitRepo(sb, 'no-origin', null)],
    ['a directory outside any repository', () => repo(sb, 'no-repo')],
    [
      'no git on PATH',
      () => gitRepo(sb, 'no-git', 'https://github.com/team/my-project.git'),
      () => {
        const bin = join(sb.dir, 'bun-only-bin')
        mkdirSync(bin, { recursive: true })
        symlinkSync(process.execPath, join(bin, 'bun'))
        return { PATH: bin }
      },
    ],
  ]
  // A git that dies by a signal has no exit status; the binary's probe still
  // answers "no suggestion", so the command's own error must stand, in both forms.
  for (const signal of ['TERM', 'SEGV'])
    test.skipIf(process.platform === 'win32')(
      `a git killed by SIG${signal}: the registered-stores message, human and --json`,
      async () => {
        const bin = join(sb.dir, `sig${signal}-bin`)
        mkdirSync(bin, { recursive: true })
        writeFileSync(join(bin, 'git'), `#!/bin/sh\nkill -${signal} $$\n`)
        chmodSync(join(bin, 'git'), 0o755)
        const extra = { PATH: `${bin}${delimiter}${sb.env['PATH'] ?? ''}` }
        const cwd = gitRepo(sb, `sig-${signal}`, 'https://github.com/team/my-project.git')
        const upHuman = await oracle(['list'], sb.dir, { cwd, env: extra })
        expect(upHuman.exitCode).toBe(1)
        expect(upHuman.stderr).toContain('Registered stores: my-project, other.')
        const coHuman = await cospec(['list'], { cwd, env: { ...sb.env, ...extra } })
        expect(coHuman.exitCode).toBe(1)
        expect(coHuman.stdout).toBe('')
        expect(coHuman.stderr).toBe(asCospec(upHuman.stderr))

        const upJson = await oracle(['list', '--json'], sb.dir, { cwd, env: extra })
        const up = JSON.parse(upJson.stdout) as { status: { code: string; message: string }[] }
        const coJson = await cospec(['list', '--json'], { cwd, env: { ...sb.env, ...extra } })
        expect(coJson.exitCode).toBe(1)
        expect(coJson.stderr).toBe('')
        const co = JSON.parse(coJson.stdout) as { root: unknown; status: typeof up.status }
        expect(co.root).toBeNull()
        expect(co.status).toHaveLength(1)
        expect(co.status[0]?.code).toBe(up.status[0]?.code)
        expect(co.status[0]?.message).toBe(respell(up.status[0]!.message))
      },
    )

  // `execvp` skips a PATH entry whose git cannot start and runs the next one, so the
  // binary names the store through the real git behind a broken shim; so must cospec,
  // whichever runtime it runs under.
  test.skipIf(process.platform === 'win32')(
    'a git shim that cannot start does not hide the real git behind it',
    async () => {
      const bin = join(sb.dir, 'broken-git-bin')
      mkdirSync(bin, { recursive: true })
      writeFileSync(join(bin, 'git'), '#!/nonexistent/interp\n')
      chmodSync(join(bin, 'git'), 0o755)
      const extra = { PATH: `${bin}${delimiter}${sb.env['PATH'] ?? ''}` }
      // Under Node, as a user's bare `openspec` runs: the oracle's default runtime
      // (Bun) has the very gap this row pins.
      const upRun = await oracle(['list'], sb.dir, {
        cwd: checkout,
        env: extra,
        runtime: 'node',
      })
      expect(upRun.exitCode).toBe(1)
      expect(upRun.stderr).toContain('matches the registered store "my-project"')
      const co = await cospec(['list'], { cwd: checkout, env: { ...sb.env, ...extra } })
      expect(co.exitCode).toBe(1)
      expect(co.stderr).toBe(asCospec(upRun.stderr))
    },
  )

  // The same search rules on the other failures of a `git` entry, with the binary under
  // Node as its search is the reference: EACCES moves on (a shim whose interpreter is not
  // executable), ENOEXEC and ELOOP stop it, and an empty or `.` entry is the working
  // directory's `./git`. `PATH` is `<entries>:<the sandbox PATH>`; a `$BIN`-less entry is
  // joined as written, so a relative one stays relative to the run's directory.
  const searchRows: readonly {
    title: string
    entries: (bin: string) => string[]
    plant?: boolean
    /** The store the binary names, or null for the registered-stores message. */
    names: string | null
  }[] = [
    {
      title: 'a shim with a non-executable interpreter (EACCES) is skipped',
      entries: (bin) => [join(bin, 'eacces')],
      names: 'my-project',
    },
    {
      title: 'a git that is not an executable (ENOEXEC) ends the search',
      entries: (bin) => [join(bin, 'garbage'), join(bin, 'planted')],
      names: null,
    },
    {
      title: 'a git that is a symlink loop (ELOOP) ends the search',
      entries: (bin) => [join(bin, 'loop'), join(bin, 'planted')],
      names: null,
    },
    {
      title: "a `.` entry runs the working directory's ./git",
      entries: (bin) => [join(bin, 'eacces'), '.'],
      plant: true,
      names: 'other',
    },
    {
      title: "an empty entry runs the working directory's ./git",
      entries: (bin) => [join(bin, 'eacces'), ''],
      plant: true,
      names: 'other',
    },
  ]
  for (const row of searchRows)
    test.skipIf(process.platform === 'win32')(row.title, async () => {
      const bin = join(sb.dir, `search-bin-${searchRows.indexOf(row)}`)
      const log = join(bin, 'planted.log')
      const script = (name: string, body: string): void => {
        mkdirSync(join(bin, name), { recursive: true })
        writeFileSync(join(bin, name, 'git'), body)
        chmodSync(join(bin, name, 'git'), 0o755)
      }
      const plantedBody = `#!/bin/sh\necho "$@" >> '${log}'\necho 'git@github.com:team/other.git'\n`
      script('eacces', '#!/etc/hosts\n')
      script('garbage', 'not a program')
      script('planted', plantedBody)
      mkdirSync(join(bin, 'loop'), { recursive: true })
      symlinkSync(join(bin, 'loop', 'git'), join(bin, 'loop', 'git'))
      const cwd = gitRepo(
        sb,
        `search-${searchRows.indexOf(row)}`,
        'git@github.com:team/my-project.git',
      )
      if (row.plant === true) {
        writeFileSync(join(cwd, 'git'), plantedBody)
        chmodSync(join(cwd, 'git'), 0o755)
      }
      const extra = { PATH: [...row.entries(bin), sb.env['PATH'] ?? ''].join(delimiter) }
      const up = await oracle(['list'], sb.dir, { cwd, env: extra, runtime: 'node' })
      expect(up.exitCode).toBe(1)
      if (row.names === null) expect(up.stderr).toContain('Registered stores: my-project, other.')
      else expect(up.stderr).toContain(`matches the registered store "${row.names}"`)
      const upRan = existsSync(log)
      rmSync(log, { force: true })
      const co = await cospec(['list'], { cwd, env: { ...sb.env, ...extra } })
      expect(co.exitCode).toBe(1)
      expect(co.stdout).toBe('')
      expect(co.stderr).toBe(asCospec(up.stderr))
      expect(existsSync(log)).toBe(upRan)
    })

  // `--cwd <target>` runs "as if invoked from <target>": the binary run from the target
  // reads a relative, empty or `.` PATH entry as the target's, so the invocation
  // directory's own `git` is a file it never runs. A marker file proves which one ran.
  for (const entry of ['.', '', 'bin'])
    test.skipIf(process.platform === 'win32')(
      `--cwd: the PATH entry ${JSON.stringify(entry)} is the target's, never the invocation directory's`,
      async () => {
        const target = gitRepo(sb, `cwd-target-${entry || 'empty'}`, 'git@github.com:team/mine.git')
        const elsewhere = repo(sb, `cwd-elsewhere-${entry || 'empty'}`)
        const plant = (dir: string, name: string): string => {
          const marker = join(dir, `${name}.ran`)
          const body = `#!/bin/sh\necho ran > '${marker}'\necho 'git@github.com:team/${name}.git'\n`
          for (const where of [dir, join(dir, 'bin')]) {
            mkdirSync(where, { recursive: true })
            writeFileSync(join(where, 'git'), body)
            chmodSync(join(where, 'git'), 0o755)
          }
          return marker
        }
        const planted = plant(target, 'other')
        const decoy = plant(elsewhere, 'my-project')
        const extra = { PATH: [entry, sb.env['PATH'] ?? ''].join(delimiter) }
        const up = await oracle(['list'], sb.dir, { cwd: target, env: extra, runtime: 'node' })
        expect(up.exitCode).toBe(1)
        expect(up.stderr).toContain('matches the registered store "other"')
        expect(existsSync(planted)).toBe(true)
        expect(existsSync(decoy)).toBe(false)
        rmSync(planted)
        const co = await cospec(['--cwd', target, 'list'], {
          cwd: elsewhere,
          env: { ...sb.env, ...extra },
        })
        expect(co.exitCode).toBe(1)
        expect(co.stdout).toBe('')
        expect(co.stderr).toBe(asCospec(up.stderr))
        expect(existsSync(planted)).toBe(true)
        // The invocation directory's git never ran.
        expect(existsSync(decoy)).toBe(false)
      },
    )

  // The git the probe starts searches PATH too, when it is a wrapper that re-executes
  // `git` (a version manager's shim) or a `#!/usr/bin/env <interpreter>` script. It does
  // that from its own working directory, which must be the target's, as it is for the
  // binary run from the target: with `.` or an empty entry on PATH, a file planted in the
  // invocation directory is one the binary never runs. A marker file proves what ran.
  const wrapperShapes: readonly {
    title: string
    /** The `git` in the shims directory. */
    shim: string
    /** The file the shim's own search looks for, planted in the invocation directory. */
    planted: string
  }[] = [
    {
      title: 'a `#!/usr/bin/env` shebang',
      shim: '#!/usr/bin/env bash\nexec /usr/bin/git "$@"\n',
      planted: 'bash',
    },
    {
      title: 'a wrapper that re-executes git without its own entry',
      shim: '#!/bin/sh\nPATH="${PATH#*:}"\nexec git "$@"\n',
      planted: 'git',
    },
  ]
  for (const shape of wrapperShapes)
    for (const entry of ['.', ''])
      test.skipIf(process.platform === 'win32')(
        `--cwd with ${shape.title} and the PATH entry ${JSON.stringify(entry)}: the invocation directory's ${shape.planted} never runs`,
        async () => {
          const tag = `${wrapperShapes.indexOf(shape)}-${entry || 'empty'}`
          const target = gitRepo(sb, `wrap-target-${tag}`, 'git@github.com:team/my-project.git')
          const elsewhere = repo(sb, `wrap-elsewhere-${tag}`)
          const shims = join(sb.dir, `wrap-shims-${tag}`)
          mkdirSync(shims, { recursive: true })
          writeFileSync(join(shims, 'git'), shape.shim)
          chmodSync(join(shims, 'git'), 0o755)
          const marker = join(elsewhere, 'planted.ran')
          writeFileSync(
            join(elsewhere, shape.planted),
            `#!/bin/sh\necho ran > '${marker}'\necho 'git@github.com:team/other.git'\n`,
          )
          chmodSync(join(elsewhere, shape.planted), 0o755)
          const extra = { PATH: [shims, entry, sb.env['PATH'] ?? ''].join(delimiter) }
          const up = await oracle(['list'], sb.dir, { cwd: target, env: extra, runtime: 'node' })
          expect(up.exitCode).toBe(1)
          expect(up.stderr).toContain('matches the registered store "my-project"')
          const co = await cospec(['--cwd', target, 'list'], {
            cwd: elsewhere,
            env: { ...sb.env, ...extra },
          })
          expect(co.exitCode).toBe(1)
          expect(co.stdout).toBe('')
          expect(co.stderr).toBe(asCospec(up.stderr))
          expect(existsSync(marker)).toBe(false)
        },
      )

  // The probe's git runs in the probed directory, with PWD naming it, as the binary's
  // does when run from there.
  test.skipIf(process.platform === 'win32')(
    '--cwd: the git the probe starts runs in the target, with PWD naming it',
    async () => {
      const target = gitRepo(sb, 'cwd-child-target', 'git@github.com:team/my-project.git')
      const elsewhere = repo(sb, 'cwd-child-elsewhere')
      const bin = join(sb.dir, 'cwd-child-bin')
      mkdirSync(bin, { recursive: true })
      const logs = { up: join(bin, 'up.log'), co: join(bin, 'co.log') }
      writeFileSync(
        join(bin, 'git'),
        `#!/bin/sh\n{ echo "cwd=$(pwd -P)"; echo "PWD=$PWD"; } >> "$CHILD_LOG"\nexec /usr/bin/git "$@"\n`,
      )
      chmodSync(join(bin, 'git'), 0o755)
      const extra = { PATH: `${bin}${delimiter}${sb.env['PATH'] ?? ''}` }
      // `cd <target> && openspec list`: the shell sets PWD to the path it went to.
      await oracle(['list'], sb.dir, {
        cwd: target,
        env: { ...extra, CHILD_LOG: logs.up, PWD: target },
        runtime: 'node',
      })
      await cospec(['--cwd', target, 'list'], {
        cwd: elsewhere,
        env: { ...sb.env, ...extra, CHILD_LOG: logs.co },
      })
      const seen = (log: string): string[] => readFileSync(log, 'utf8').trim().split('\n')
      expect(seen(logs.co)).toEqual(seen(logs.up))
      expect(seen(logs.co)[0]).toBe(`cwd=${canonical(target)}`)
    },
  )

  // Any spawn failure of the probe is "no suggestion": a PATH component over NAME_MAX
  // fails with ENAMETOOLONG, which the binary's probe answers with the registered-stores
  // message, and so must cospec, in `list` and in `doctor --json`'s document.
  test.skipIf(process.platform === 'win32')(
    'a PATH component over NAME_MAX: the registered-stores message, not a crash',
    async () => {
      const extra = { PATH: [join(sb.dir, 'a'.repeat(300)), sb.env['PATH'] ?? ''].join(delimiter) }
      const upRun = await oracle(['list'], sb.dir, { cwd: checkout, env: extra, runtime: 'node' })
      expect(upRun.exitCode).toBe(1)
      expect(upRun.stderr).toContain('Registered stores: my-project, other.')
      const co = await cospec(['list'], { cwd: checkout, env: { ...sb.env, ...extra } })
      expect(co.exitCode).toBe(1)
      expect(co.stdout).toBe('')
      expect(co.stderr).toBe(asCospec(upRun.stderr))
      const doc = await cospec(['doctor', '--json'], {
        cwd: checkout,
        env: { ...sb.env, ...extra },
      })
      const report = JSON.parse(doc.stdout) as { status: { code: string; message: string }[] }
      expect(report.status[0]?.code).toBe('no_root_with_registered_stores')
      expect(report.status[0]?.message).toContain('Registered stores: my-project, other.')
      expect(doc.stderr).not.toContain('ENAMETOOLONG')
    },
  )

  test.skipIf(process.platform === 'win32')(
    'a PATH entry at least PATH_MAX long is skipped: the real git behind it names the store',
    async () => {
      const max = process.platform === 'darwin' || process.platform.endsWith('bsd') ? 1024 : 4096
      let long = sb.dir
      while (long.length < max + 10) long = join(long, 'b'.repeat(100))
      const extra = { PATH: [long, sb.env['PATH'] ?? ''].join(delimiter) }
      const upRun = await oracle(['list'], sb.dir, { cwd: checkout, env: extra, runtime: 'node' })
      expect(upRun.exitCode).toBe(1)
      expect(upRun.stderr).toContain('matches the registered store "my-project"')
      const co = await cospec(['list'], { cwd: checkout, env: { ...sb.env, ...extra } })
      expect(co.exitCode).toBe(1)
      expect(co.stderr).toBe(asCospec(upRun.stderr))
    },
  )

  for (const [title, dir, env] of plain)
    test(`${title}: the registered-stores message alone, exit 1`, async () => {
      const cwd = dir()
      const extra = env?.() ?? {}
      const upRun = await oracle(['list'], sb.dir, { cwd, env: extra })
      expect(upRun.exitCode).toBe(1)
      expect(upRun.stderr).toContain('Registered stores: my-project, other.')
      const co = await cospec(['list'], { cwd, env: { ...sb.env, ...extra } })
      expect(co.exitCode).toBe(1)
      expect(co.stdout).toBe('')
      expect(co.stderr).toBe(asCospec(upRun.stderr))
      expect(co.stderr).not.toContain('matches the registered store')
      expect(co.stderr.split('\n').filter((line) => line !== '')).toHaveLength(2)
    })
})

// --- The probe's git is the invoking shell's: its environment, its directory, its PWD ---
//
// The binary's git inherits what the shell gave the binary and runs where the shell ran it.
// cospec's must too, whatever the runtime loads or the run's `--cwd` says (design D9): a
// project's `.env` is not part of the environment, and `PWD` is what `cd <path>` would have
// set, the path as given and not the canonical one.

describe.skipIf(process.platform === 'win32')("the probe's git is the invoking shell's", () => {
  let sb!: Sandbox

  beforeAll(async () => {
    sb = await makeSandbox(['my-project', 'other'])
  })

  const asCospec = (text: string): string => respell(text.replace(/^(?:✖ )?Error: /, 'cospec: '))

  /** A `git` first on PATH that records what it was given, then runs the real one. */
  function recordingGit(name: string, record: string): { PATH: string; log: string } {
    const bin = join(sb.dir, `${name}-bin`)
    const log = join(sb.dir, `${name}.log`)
    mkdirSync(bin, { recursive: true })
    const real = Bun.which('git')
    if (real === null) throw new Error('git is not on PATH')
    writeFileSync(join(bin, 'git'), `#!/bin/sh\n{ ${record}; } >> '${log}'\nexec '${real}' "$@"\n`)
    chmodSync(join(bin, 'git'), 0o755)
    return { PATH: `${bin}${delimiter}${sb.env['PATH'] ?? ''}`, log }
  }

  /**
   * A `git` first on PATH, a Node script (`sh` rewrites a `PWD` that does not name its
   * directory before the script runs), that records its directory and `PWD`, then runs the
   * real git.
   */
  function pwdRecordingGit(name: string): { PATH: string; log: string } {
    const node = Bun.which('node')
    const real = Bun.which('git')
    if (node === null || real === null) throw new Error('node and git must be on PATH')
    const bin = join(sb.dir, `${name}-bin`)
    const log = join(sb.dir, `${name}.log`)
    mkdirSync(bin, { recursive: true })
    writeFileSync(
      join(bin, 'git'),
      [
        `#!${node}`,
        "const { appendFileSync } = require('node:fs')",
        "const { spawnSync } = require('node:child_process')",
        `appendFileSync(${JSON.stringify(log)}, \`cwd=\${process.cwd()}\\nPWD=\${process.env.PWD}\\n\`)`,
        `process.exit(spawnSync(${JSON.stringify(real)}, process.argv.slice(2), { stdio: 'inherit' }).status ?? 1)`,
        '',
      ].join('\n'),
    )
    chmodSync(join(bin, 'git'), 0o755)
    return { PATH: `${bin}${delimiter}${sb.env['PATH'] ?? ''}`, log }
  }

  const lines = (log: string): string[] =>
    existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []

  // Bun loads `.env` from the working directory into `process.env` unless started with
  // `--no-env-file` (and the compiled binary unless built with `--no-compile-autoload-dotenv`);
  // the binary under Node loads nothing. A `.env` that rewrites the origin url through git's
  // own `GIT_CONFIG_*` variables would then change which store is named, and its marker
  // would reach the probe's git.
  for (const where of ['the target', 'the invocation directory of `--cwd`'])
    test(`a .env in ${where} sets nothing in cospec or in the probe's git`, async () => {
      const tag = where.startsWith('the target') ? 'in-target' : 'in-elsewhere'
      const target = gitRepo(sb, `dotenv-${tag}`, 'git@github.com:team/my-project.git')
      const elsewhere = repo(sb, `dotenv-elsewhere-${tag}`)
      const dotenv = [
        'GIT_CONFIG_COUNT=1',
        'GIT_CONFIG_KEY_0=url.git@github.com:team/other.git.insteadOf',
        'GIT_CONFIG_VALUE_0=git@github.com:team/my-project.git',
        'COSPEC_DOTENV_MARKER=from-dotenv',
        '',
      ].join('\n')
      const invoked = where.startsWith('the target') ? target : elsewhere
      writeFileSync(join(invoked, '.env'), dotenv)
      // A control: the file's variables do rewrite the origin where they are set, so a leak
      // would change the answer below from `my-project` to `other`.
      const real = Bun.which('git')!
      const leaked = Bun.spawnSync([real, '-C', target, 'remote', 'get-url', 'origin'], {
        env: {
          ...sb.env,
          GIT_CONFIG_COUNT: '1',
          GIT_CONFIG_KEY_0: 'url.git@github.com:team/other.git.insteadOf',
          GIT_CONFIG_VALUE_0: 'git@github.com:team/my-project.git',
        },
      })
      expect(leaked.stdout.toString().trim()).toBe('git@github.com:team/other.git')

      const upGit = recordingGit(`dotenv-up-${tag}`, 'echo "marker=${COSPEC_DOTENV_MARKER-unset}"')
      const up = await oracle(['list'], sb.dir, {
        cwd: target,
        env: { PATH: upGit.PATH },
        runtime: 'node',
      })
      expect(up.exitCode).toBe(1)
      expect(up.stderr).toContain('matches the registered store "my-project"')
      expect(lines(upGit.log)).toEqual(['marker=unset'])

      const coGit = recordingGit(`dotenv-co-${tag}`, 'echo "marker=${COSPEC_DOTENV_MARKER-unset}"')
      const argv = where.startsWith('the target') ? ['list'] : ['--cwd', target, 'list']
      const co = await cospec(argv, { cwd: invoked, env: { ...sb.env, PATH: coGit.PATH } })
      expect(co.exitCode).toBe(1)
      expect(co.stdout).toBe('')
      expect(co.stderr).toBe(asCospec(up.stderr))
      expect(lines(coGit.log)).toEqual(['marker=unset'])
    })

  // `PWD`: git's `includeIf "gitdir:<link>/"` rule matches the path git was reached by, which
  // it learns from `PWD`. `cd <link> && openspec` has `PWD=<link>`; `cospec --cwd <link>` must
  // give the probe's git that too, `cd <link> && cospec` leaves the shell's untouched, and a
  // `--cwd` that names the physical path is a `cd` to it, whatever `PWD` was.
  describe('PWD and the working directory', () => {
    let real!: string
    let link!: string
    let inc!: string

    beforeAll(() => {
      real = gitRepo(sb, 'pwd-real', 'git@github.com:team/my-project.git')
      link = join(sb.dir, 'work', 'pwd-link')
      symlinkSync(real, link)
      inc = join(sb.dir, 'pwd-include.gitconfig')
      writeFileSync(inc, '[remote "origin"]\n\turl = git@github.com:team/other.git\n')
      git(sb, sb.dir, ['config', '--global', `includeIf.gitdir:${link}/.path`, inc])
    })

    /** What `cd <pwd-dir> && openspec list` prints: the shell sets `PWD` to where it went. */
    const binaryAt = (dir: string): ReturnType<typeof oracle> =>
      oracle(['list'], sb.dir, { cwd: dir, env: { PWD: dir }, runtime: 'node' })

    test('the control: the rule matches the link and not the real path', async () => {
      const viaLink = await binaryAt(link)
      expect(viaLink.stderr).toContain('matches the registered store "other"')
      const viaReal = await binaryAt(real)
      expect(viaReal.stderr).toContain('matches the registered store "my-project"')
    })

    test('`cd <link> && cospec list` suggests what `cd <link> && openspec list` does', async () => {
      const up = await binaryAt(link)
      const co = await cospec(['list'], { cwd: link, env: { ...sb.env, PWD: link } })
      expect(co.exitCode).toBe(1)
      expect(co.stderr).toBe(asCospec(up.stderr))
    })

    test('`cospec --cwd <link> list` suggests what `cd <link> && openspec list` does', async () => {
      const up = await binaryAt(link)
      const elsewhere = repo(sb, 'pwd-elsewhere')
      for (const argv of [
        ['--cwd', link, 'list'],
        ['list', '--cwd', link],
        ['--cwd', `${link}/`, 'list'],
        ['--cwd', `${link}/../pwd-link`, 'list'],
      ]) {
        const co = await cospec(argv, { cwd: elsewhere, env: { ...sb.env, PWD: elsewhere } })
        expect(co.exitCode, argv.join(' ')).toBe(1)
        expect(co.stderr, argv.join(' ')).toBe(asCospec(up.stderr))
      }
    }, 60_000)

    test('`cospec --cwd <link> doctor --json` carries the same suggestion', async () => {
      const elsewhere = repo(sb, 'pwd-elsewhere-doctor')
      const co = await cospec(['--cwd', link, 'doctor', '--json'], {
        cwd: elsewhere,
        env: { ...sb.env, PWD: elsewhere },
      })
      const report = JSON.parse(co.stdout) as { status: { message: string }[] }
      expect(report.status[0]?.message).toContain('matches the registered store "other"')
    })

    test('a relative --cwd is read the way `cd` reads it, against the shell PWD', async () => {
      // The shell is in the directory that holds the link: `cd pwd-link` sets
      // PWD=<work>/pwd-link, the link's path.
      const work = dirname(link)
      const up = await oracle(['list'], sb.dir, {
        cwd: link,
        env: { PWD: join(work, 'pwd-link') },
        runtime: 'node',
      })
      expect(up.stderr).toContain('matches the registered store "other"')
      const co = await cospec(['--cwd', 'pwd-link', 'list'], {
        cwd: work,
        env: { ...sb.env, PWD: work },
      })
      expect(co.stderr).toBe(asCospec(up.stderr))
    })

    test('a relative --cwd inside the link keeps the link in PWD, as `cd` does', async () => {
      mkdirSync(join(real, 'sub'), { recursive: true })
      // `cd <link>`, then `cd sub`: the shell's PWD is <link>/sub, and the rule matches the
      // repository found from there.
      const up = await oracle(['list'], sb.dir, {
        cwd: join(real, 'sub'),
        env: { PWD: join(link, 'sub') },
        runtime: 'node',
      })
      const co = await cospec(['--cwd', 'sub', 'list'], {
        cwd: link,
        env: { ...sb.env, PWD: link },
      })
      expect(co.stderr).toBe(asCospec(up.stderr))
    })

    test('`--cwd <real path>` from inside the link is a `cd` to the real path', async () => {
      const up = await binaryAt(real)
      expect(up.stderr).toContain('matches the registered store "my-project"')
      const co = await cospec(['--cwd', real, 'list'], {
        cwd: link,
        env: { ...sb.env, PWD: link },
      })
      expect(co.stderr).toBe(asCospec(up.stderr))
    })

    test('with --cwd <link> the child runs in the directory and PWD is the path as given', async () => {
      const elsewhere = repo(sb, 'pwd-elsewhere-record')
      const upRecord = pwdRecordingGit('pwd-link-up')
      await oracle(['list'], sb.dir, {
        cwd: link,
        env: { PATH: upRecord.PATH, PWD: link },
        runtime: 'node',
      })
      const record = pwdRecordingGit('pwd-link-co')
      await cospec(['--cwd', `${link}/../pwd-link/`, 'list'], {
        cwd: elsewhere,
        env: { ...sb.env, PATH: record.PATH, PWD: elsewhere },
      })
      expect(lines(record.log)).toEqual(lines(upRecord.log))
      expect(lines(record.log)).toEqual([`cwd=${canonical(real)}`, `PWD=${link}`])
    })

    // The git the probe starts runs in the probed directory, and with no `--cwd` its PWD is
    // the shell's, unchanged (even one that names another directory).
    test('with no --cwd the child inherits PWD unchanged and runs in the process directory', async () => {
      const dir = gitRepo(sb, 'pwd-inherit', 'git@github.com:team/my-project.git')
      const record = pwdRecordingGit('pwd-inherit')
      const env = { ...sb.env, PATH: record.PATH, PWD: '/stale/shell/pwd' }
      const co = await cospec(['list'], { cwd: dir, env })
      expect(co.exitCode).toBe(1)
      const upRecord = pwdRecordingGit('pwd-inherit-up')
      await oracle(['list'], sb.dir, {
        cwd: dir,
        env: { PATH: upRecord.PATH, PWD: '/stale/shell/pwd' },
        runtime: 'node',
      })
      expect(lines(record.log)).toEqual(lines(upRecord.log))
      expect(lines(record.log)).toEqual([`cwd=${canonical(dir)}`, 'PWD=/stale/shell/pwd'])
    })
  })
})

// --- Ledger row 2.8: relayed `root` provenance in `show --json` ---

const DEMO_PROPOSAL = '# demo-change\n\n## Why\n\nDemo.\n\n## What Changes\n\n- Demo.\n'

/** A sandbox whose `alpha` and `beta` each hold a showable `demo-change`. */
async function showSandbox(): Promise<Sandbox> {
  const sb = await makeSandbox()
  const cwd = bare(sb)
  for (const id of ['alpha', 'beta']) {
    const res = await oracle(['new', 'change', 'demo-change', '--store', id], sb.dir, { cwd })
    if (res.exitCode !== 0)
      throw new Error(`openspec new change --store ${id} exited ${res.exitCode}: ${res.stderr}`)
    writeFiles(storePath(sb, id), { 'openspec/changes/demo-change/proposal.md': DEMO_PROPOSAL })
  }
  return sb
}

interface ShowRowSpec {
  title: string
  setup: (sb: Sandbox) => Promise<Fixture> | Fixture
  expected: (sb: Sandbox) => OracleRoot
}

function showRow(spec: ShowRowSpec): void {
  describe(`show --json ${spec.title}`, () => {
    let sb!: Sandbox
    let fx!: Fixture
    let o!: OracleRun
    const args = (): string[] => [
      'show',
      'demo-change',
      '--json',
      ...(fx.store === undefined ? [] : ['--store', fx.store]),
    ]

    beforeAll(async () => {
      sb = await showSandbox()
      fx = await spec.setup(sb)
      o = await rootOracle(sb, fx.cwd, args())
    })

    test('oracle: the pinned binary reports the ledger root', () => {
      expect(o.exitCode).toBe(0)
      expect(o.root).toEqual(spec.expected(sb))
    })

    const cospecTest = async (): Promise<void> => {
      const res = await cospec(args(), { cwd: fx.cwd, env: sb.env })
      expect(res.exitCode).toBe(0)
      const body = JSON.parse(res.stdout) as { root?: unknown }
      expect(body.root).toEqual(o.root)
    }
    const label = 'cospec: relayed .root equals the oracle'
    test(label, cospecTest)
  })
}

describe('relayed root provenance (ledger 2.8)', () => {
  showRow({
    title: 'over a config-only pointer (M4)',
    setup: (sb) => at(repo(sb, 'm4', configOnly('store: alpha\n'))),
    expected: (sb) => ({
      path: canonical(storePath(sb, 'alpha')),
      source: 'declared',
      store_id: 'alpha',
    }),
  })

  showRow({
    title: 'under defaultStore (M13)',
    setup: async (sb) => {
      await setDefaultStore(sb, 'beta')
      return at(bare(sb))
    },
    expected: (sb) => ({
      path: canonical(storePath(sb, 'beta')),
      source: 'global_default',
      store_id: 'beta',
    }),
  })

  showRow({
    title: 'with an explicit --store',
    setup: (sb) => at(bare(sb), undefined, 'alpha'),
    expected: (sb) => ({
      path: canonical(storePath(sb, 'alpha')),
      source: 'store',
      store_id: 'alpha',
    }),
  })
})

// --- Ledger group 3: `templates` and `schema` reach every store-backed root ---

/** How many times `line` appears as a whole line of `text`. */
function lineCount(text: string, line: string): number {
  return text.split('\n').filter((l) => l === line).length
}

/** A sandbox whose `alpha` and `beta` were set up by `cospec store setup` (typed schemas). */
async function typedStoreSandbox(): Promise<Sandbox> {
  const sb = await makeSandbox([])
  for (const id of ['alpha', 'beta']) {
    const res = await cospec(['store', 'setup', id, '--path', storePath(sb, id), '--no-init-git'], {
      cwd: sb.dir,
      env: sb.env,
    })
    if (res.exitCode !== 0)
      throw new Error(`cospec store setup ${id} exited ${res.exitCode}: ${res.stderr}`)
  }
  return sb
}

describe('templates and schema reach store-backed roots (ledger 3.1-3.3)', () => {
  interface Via {
    name: string
    store: 'alpha' | 'beta'
    fixture: (sb: Sandbox) => Promise<Fixture> | Fixture
  }
  const vias: Via[] = [
    {
      name: 'an explicit --store',
      store: 'alpha',
      fixture: (sb) => at(bare(sb), undefined, 'alpha'),
    },
    {
      name: 'a store: pointer (M4)',
      store: 'alpha',
      fixture: (sb) => at(repo(sb, 'm4', configOnly('store: alpha\n'))),
    },
    {
      name: 'defaultStore (M13)',
      store: 'beta',
      fixture: async (sb) => {
        await setDefaultStore(sb, 'beta')
        return at(bare(sb))
      },
    },
  ]

  for (const via of vias) {
    describe(`via ${via.name}`, () => {
      let sb!: Sandbox
      let fx!: Fixture
      const storeFlag = (): string[] => (fx.store === undefined ? [] : ['--store', fx.store])

      beforeAll(async () => {
        sb = await typedStoreSandbox()
        fx = await via.fixture(sb)
      })

      test('cospec templates --json --schema feat resolves the store templates', async () => {
        const res = await cospec(['templates', '--json', '--schema', 'feat', ...storeFlag()], {
          cwd: fx.cwd,
          env: sb.env,
        })
        expect(res.exitCode).toBe(0)
        const body = JSON.parse(res.stdout) as Record<string, { path: string }>
        const schemaDir = join(canonical(storePath(sb, via.store)), 'openspec', 'schemas', 'feat')
        expect(Object.keys(body).length).toBeGreaterThan(0)
        for (const entry of Object.values(body))
          expect(entry.path.startsWith(`${schemaDir}/templates/`)).toBe(true)
      })

      test('cospec schema which feat --json reports the store schema', async () => {
        const res = await cospec(['schema', 'which', 'feat', '--json', ...storeFlag()], {
          cwd: fx.cwd,
          env: sb.env,
        })
        expect(res.exitCode).toBe(0)
        const body = JSON.parse(res.stdout) as { name: string; path: string }
        expect(body.name).toBe('feat')
        expect(body.path).toBe(
          join(canonical(storePath(sb, via.store)), 'openspec', 'schemas', 'feat'),
        )
      })
    })
  }
})

describe('schema writes and guards follow the resolved root (ledger 3.4-3.6)', () => {
  let sb!: Sandbox
  let cwd!: string

  beforeAll(async () => {
    sb = await typedStoreSandbox()
    cwd = bare(sb)
  })

  test('schema validate and fork with --store alpha write into the store only', async () => {
    const validate = await cospec(['schema', 'validate', 'feat', '--store', 'alpha'], {
      cwd,
      env: sb.env,
    })
    expect(validate.exitCode).toBe(0)
    const fork = await cospec(['schema', 'fork', 'feat', 'alpha-feat', '--store', 'alpha'], {
      cwd,
      env: sb.env,
    })
    expect(fork.exitCode).toBe(0)
    expect(
      existsSync(join(storePath(sb, 'alpha'), 'openspec', 'schemas', 'alpha-feat', 'schema.yaml')),
    ).toBe(true)
    expect(readdirSync(cwd)).toEqual([])
  })

  test('schema init of a reserved canon name is refused before any spawn', async () => {
    const before = hashTree(storePath(sb, 'alpha'))
    const res = await cospec(['schema', 'init', 'feat', '--store', 'alpha'], { cwd, env: sb.env })
    expect(res.exitCode).toBe(1)
    expect(res.stderr).toContain("refusing to init schema 'feat'")
    expect(hashTree(storePath(sb, 'alpha'))).toEqual(before)
  })

  test('templates from a subdirectory resolve the enclosing root', async () => {
    const root = storePath(sb, 'beta')
    const sub = join(root, 'src')
    mkdirSync(sub, { recursive: true })
    const res = await cospec(['templates', '--json', '--schema', 'feat'], { cwd: sub, env: sb.env })
    expect(res.exitCode).toBe(0)
    const body = JSON.parse(res.stdout) as Record<string, { path: string }>
    const schemaDir = join(canonical(root), 'openspec', 'schemas', 'feat')
    for (const entry of Object.values(body))
      expect(entry.path.startsWith(`${schemaDir}/templates/`)).toBe(true)
  })
})

// --- Ledger 2.5 / 2.9: lines resolveRoot prints appear once on relayed commands ---

describe('resolver lines appear once on relaying commands (ledger 2.5, 2.9)', () => {
  let sb!: Sandbox
  let m3!: string
  let m4!: string
  let cwd!: string

  beforeAll(async () => {
    sb = await showSandbox()
    m3 = repo(sb, 'm3', { dirs: ['openspec/changes'], ...configOnly('store: alpha\n') })
    m4 = repo(sb, 'm4', configOnly('store: alpha\n'))
    cwd = bare(sb)
  })

  const warning = (): string =>
    `Warning: ${join(canonical(m3), 'openspec', 'config.yaml')} declares store 'alpha', but ` +
    'this directory is a real OpenSpec root; the declaration is ignored.'
  const banner = (): string => `Using OpenSpec root: alpha (${canonical(storePath(sb, 'alpha'))})`

  test('the ignored-pointer warning prints once for schemas --json and view (M3)', async () => {
    const schemas = await cospec(['schemas', '--json'], { cwd: m3, env: sb.env })
    expect(schemas.exitCode).toBe(0)
    expect(() => JSON.parse(schemas.stdout) as unknown).not.toThrow()
    expect(lineCount(schemas.stderr, warning())).toBe(1)
    const view = await cospec(['view'], { cwd: m3, env: sb.env })
    expect(view.exitCode).toBe(0)
    expect(lineCount(view.stderr, warning())).toBe(1)
  })

  test('the store banner prints once for relayed human-mode commands', async () => {
    const runs = [
      await cospec(['schemas', '--store', 'alpha'], { cwd, env: sb.env }),
      await cospec(['show', 'demo-change', '--store', 'alpha'], { cwd, env: sb.env }),
      await cospec(['list', '--specs'], { cwd: m4, env: sb.env }),
    ]
    for (const res of runs) {
      expect(res.exitCode).toBe(0)
      expect(lineCount(res.stderr, banner())).toBe(1)
    }
  })

  // Ledger 5.14: with an explicit `--store` the wrapped call gets `--store` too
  // and prints the binary's own banner; the relay drops that copy (design D7),
  // on success and on a failed call alike.
  test('an explicit --store banner prints once on relayed calls, failing ones too', async () => {
    const ok = [
      ['context', '--store', 'alpha'],
      ['list', '--specs', '--store', 'alpha'],
      ['show', 'demo-change', '--store', 'alpha'],
    ]
    const results = await Promise.all(ok.map((argv) => cospec(argv, { cwd, env: sb.env })))
    for (const [n, res] of results.entries()) {
      const argv = ok[n]!
      expect(res.exitCode, argv.join(' ')).toBe(0)
      expect(lineCount(res.stderr, banner()), argv.join(' ')).toBe(1)
    }
    const failed = await cospec(['show', 'nosuch', '--store', 'alpha'], { cwd, env: sb.env })
    expect(failed.exitCode).toBe(1)
    expect(lineCount(failed.stderr, banner())).toBe(1)
    // The binary itself prints the banner on each of these calls, so the one
    // line cospec shows is its own with the relayed copy removed.
    const up = await oracle(['show', 'nosuch', '--store', 'alpha'], sb.dir, { cwd })
    expect(lineCount(up.stderr, banner())).toBe(1)
  })
})

// --- Ledger 2.1-2.4, 2.7: native commands operate on the resolved root ---

const BANNER_PREFIX = 'Using OpenSpec root: '

describe('native commands operate on the resolved root (ledger 2.1-2.4, 2.7)', () => {
  test('cospec list --json from a subdirectory lists the enclosing root (M1, ledger 2.1)', async () => {
    const sb = await makeSandbox()
    const dir = planningRoot(sb)
    writeFiles(dir, { 'openspec/changes/demo-change/proposal.md': DEMO_PROPOSAL })
    const res = await cospec(['list', '--json'], { cwd: join(dir, 'src/deep'), env: sb.env })
    expect(res.exitCode).toBe(0)
    const body = JSON.parse(res.stdout) as { changes: { change: string }[] }
    expect(body.changes.map((c) => c.change)).toEqual(['demo-change'])
  })

  test('cospec new on a planning root with a store pointer writes locally (M3, ledger 2.2)', async () => {
    const sb = await makeSandbox()
    // M3's shape on a cospec-initialized root, so the typed `ci` schema resolves locally.
    const dir = repo(sb, 'm3', { dirs: ['openspec/changes'] })
    const init = await cospec(['init', '--harness', 'none', '--no-gate', '--yes'], {
      cwd: dir,
      env: sb.env,
    })
    expect(init.exitCode).toBe(0)
    appendFileSync(join(dir, 'openspec', 'config.yaml'), 'store: alpha\n')
    const alphaChanges = join(storePath(sb, 'alpha'), 'openspec', 'changes')
    const alphaBefore = hashTree(alphaChanges)
    const res = await cospec(['new', 'ci', 'local-change'], { cwd: dir, env: sb.env })
    expect(res.exitCode).toBe(0)
    expect(existsSync(join(dir, 'openspec', 'changes', 'local-change'))).toBe(true)
    expect(existsSync(join(alphaChanges, 'local-change'))).toBe(false)
    expect(hashTree(alphaChanges)).toEqual(alphaBefore)
    const warning =
      `Warning: ${join(canonical(dir), 'openspec', 'config.yaml')} declares store 'alpha', but ` +
      'this directory is a real OpenSpec root; the declaration is ignored.'
    expect(lineCount(res.stderr, warning)).toBe(1)
  })

  test('no_root_with_registered_stores in human mode (M15, ledger 2.3)', async () => {
    const sb = await makeSandbox()
    const res = await cospec(['list'], { cwd: bare(sb), env: sb.env })
    expect(res.exitCode).toBe(1)
    expect(res.stderr).toBe(
      'cospec: No OpenSpec root found in the current directory or its ancestors. Registered ' +
        'stores: alpha, beta. Pass --store <id> to use one, or run cospec init to create a ' +
        'local root.\n' +
        'Fix: Rerun with --store <id> (registered: alpha, beta) or run cospec init.\n',
    )
    expect(res.stderr).not.toContain('openspec init')
    expect(res.stdout).toBe('')
  })

  test('invalid_store_pointer in cospec status, human mode (M6, ledger 2.4)', async () => {
    const sb = await makeSandbox()
    const dir = repo(sb, 'm6', configOnly('store: [unclosed\n'))
    const cfg = join(canonical(dir), 'openspec', 'config.yaml')
    const res = await cospec(['status'], { cwd: dir, env: sb.env })
    expect(res.exitCode).toBe(1)
    expect(res.stderr).toBe(
      `cospec: Invalid store declaration in ${cfg}: the config file could not be read as YAML.\n` +
        `Fix: Fix the YAML syntax in ${cfg}.\n`,
    )
    expect(res.stdout).toBe('')
  })

  describe('the store banner on a native command (ledger 2.7)', () => {
    let sb!: Sandbox
    let cwd!: string
    const banner = (id: string): string => `${BANNER_PREFIX}${id} (${canonical(storePath(sb, id))})`
    const bannerLines = (stderr: string): string[] =>
      stderr.split('\n').filter((l) => l.startsWith(BANNER_PREFIX))

    beforeAll(async () => {
      sb = await makeSandbox()
      cwd = bare(sb)
    })

    test('cospec list --store alpha prints the oracle banner exactly once', async () => {
      const o = await oracle(['list', '--store', 'alpha'], sb.dir, { cwd })
      expect(o.exitCode).toBe(0)
      expect(bannerLines(o.stderr)).toEqual([banner('alpha')])
      const res = await cospec(['list', '--store', 'alpha'], { cwd, env: sb.env })
      expect(res.exitCode).toBe(0)
      expect(bannerLines(res.stderr)).toEqual([banner('alpha')])
      expect(bannerLines(res.stderr)).toEqual(bannerLines(o.stderr))
    })

    test('a declared pointer (M4) prints the banner with its store', async () => {
      const m4 = repo(sb, 'm4', configOnly('store: alpha\n'))
      const res = await cospec(['list'], { cwd: m4, env: sb.env })
      expect(res.exitCode).toBe(0)
      expect(bannerLines(res.stderr)).toEqual([banner('alpha')])
    })

    test('a planning root (M1) prints no banner', async () => {
      const dir = planningRoot(sb)
      const res = await cospec(['list'], { cwd: join(dir, 'src/deep'), env: sb.env })
      expect(res.exitCode).toBe(0)
      expect(bannerLines(res.stderr)).toEqual([])
    })

    test('cospec list --json --store alpha prints no banner', async () => {
      const res = await cospec(['list', '--json', '--store', 'alpha'], { cwd, env: sb.env })
      expect(res.exitCode).toBe(0)
      expect(() => JSON.parse(res.stdout) as unknown).not.toThrow()
      expect(bannerLines(res.stderr)).toEqual([])
    })

    test('defaultStore (M13) prints the banner with its store', async () => {
      const m13 = await makeSandbox()
      await setDefaultStore(m13, 'beta')
      const res = await cospec(['list'], { cwd: bare(m13), env: m13.env })
      expect(res.exitCode).toBe(0)
      expect(bannerLines(res.stderr)).toEqual([
        `${BANNER_PREFIX}beta (${canonical(storePath(m13, 'beta'))})`,
      ])
    })
  })
})

// --- Ledger 1.29: a missing --cwd is cospec's own clean error ---

describe('a nonexistent --cwd fails cleanly (ledger 1.29)', () => {
  let sb!: Sandbox
  let parent!: string

  beforeAll(async () => {
    sb = await makeSandbox()
    parent = bare(sb)
  })

  // A native command, a relayed passthrough, a spawn-in-root passthrough, and
  // an explicit --store, each of which used to reach a spawn in the bad cwd.
  const argvs: string[][] = [
    ['list'],
    ['status', '--json'],
    ['show', 'x'],
    ['templates', '--json'],
    ['list', '--store', 'alpha'],
  ]

  for (const argv of argvs) {
    test(`cospec ${argv.join(' ')} --cwd <missing>`, async () => {
      const missing = join(parent, 'nope')
      const res = await cospec([...argv, '--cwd', missing], { cwd: parent, env: sb.env })
      expect(res.exitCode).toBe(1)
      if (argv.includes('--json')) {
        // Under --json the same diagnostic is the one status document (ledger 5.4).
        expect(res.stdout).toBe(
          `${JSON.stringify(
            {
              status: [
                {
                  severity: 'error',
                  code: 'directory_not_found',
                  message: `directory not found: ${missing}`,
                  target: 'cwd',
                },
              ],
            },
            null,
            2,
          )}\n`,
        )
        expect(res.stderr).toBe('')
        return
      }
      expect(res.stdout).toBe('')
      expect(res.stderr).toBe(`cospec: directory not found: ${missing}\n`)
      const rest = res.stderr.replace(missing, '<missing>')
      expect(rest).not.toMatch(/bun|posix_spawn|ENOENT/i)
    })
  }

  test('a relative --cwd is reported resolved against the invocation directory', async () => {
    const res = await cospec(['--cwd', 'gone/deeper', 'list'], { cwd: parent, env: sb.env })
    expect(res.exitCode).toBe(1)
    // The child's own cwd is canonical (a spawn realpaths it), so the report is too.
    expect(res.stderr).toBe(
      `cospec: directory not found: ${join(canonical(parent), 'gone', 'deeper')}\n`,
    )
  })
})

// --- Ledger 5.4: a resolver hard-error under --json is one status document ---

describe('a resolver hard-error under --json is one status document (ledger 5.4)', () => {
  const cases: {
    id: string
    stores?: readonly string[]
    argv: string[]
    setup: (sb: Sandbox) => string
    code: string
    /** The command's own null-shape ahead of `status`, as the binary prints it (cli-surface-parity). */
    payload: Record<string, unknown>
  }[] = [
    {
      id: 'M15',
      argv: ['list', '--json'],
      setup: bare,
      code: 'no_root_with_registered_stores',
      payload: LIST_PAYLOAD,
    },
    {
      id: 'M6',
      argv: ['status', '--json'],
      setup: (sb) => repo(sb, 'm6', configOnly('store: [unclosed\n')),
      code: 'invalid_store_pointer',
      payload: {},
    },
    {
      id: 'M22',
      stores: WITH_GAMMA,
      argv: ['list', '--json', '--store', 'gamma'],
      setup: (sb) => {
        removeGammaMetadata(sb)
        return bare(sb)
      },
      code: 'store_identity_mismatch',
      payload: LIST_PAYLOAD,
    },
  ]

  for (const c of cases) {
    test(`${c.id}: cospec ${c.argv.join(' ')} prints the oracle's diagnostic as one document`, async () => {
      const sb = await makeSandbox(c.stores)
      const cwd = c.setup(sb)
      const o = await rootOracle(sb, cwd, c.argv)
      expect(o.exitCode).toBe(1)
      expect(o.diagnostic?.code).toBe(c.code)
      const res = await cospec(c.argv, { cwd, env: sb.env })
      expect(res.exitCode).toBe(1)
      expect(res.stderr).not.toMatch(/^cospec:/m)
      const doc = JSON.parse(res.stdout) as { status: RootDiagnostic[] }
      expect(Object.keys(doc)).toEqual([...Object.keys(c.payload), 'status'])
      const { status: _status, ...payload } = doc
      expect(payload).toEqual(c.payload)
      expect(doc.status).toHaveLength(1)
      const d = doc.status[0]!
      expect(Object.keys(d)).toEqual(['severity', 'code', 'message', 'target', 'fix'])
      expect(d).toEqual({
        severity: 'error',
        code: o.diagnostic!.code,
        message: respell(o.diagnostic!.message),
        target: o.diagnostic!.target!,
        fix: respell(o.diagnostic!.fix ?? ''),
      })
      expect(res.stdout).toBe(`${JSON.stringify(doc, null, 2)}\n`)
      expect(res.stdout).not.toMatch(BARE_OPENSPEC_COMMAND)
    })
  }

  test('human mode is unchanged: the same failure is prose on stderr', async () => {
    const sb = await makeSandbox()
    const res = await cospec(['list'], { cwd: bare(sb), env: sb.env })
    expect(res.exitCode).toBe(1)
    expect(res.stdout).toBe('')
    expect(res.stderr).toMatch(/^cospec: No OpenSpec root found in the current directory/)
    expect(res.stderr).toContain('\nFix: ')
  })
})

// --- Ledger 5.5: an empty --store= is the resolver's invalid_store_id ---

describe('an empty --store= fails with invalid_store_id (ledger 5.5)', () => {
  test('--json: status[0] deep-equals the oracle', async () => {
    const sb = await makeSandbox()
    const cwd = bare(sb)
    const o = await rootOracle(sb, cwd, ['list', '--json', '--store='])
    expect(o.exitCode).toBe(1)
    expect(o.diagnostic).toEqual({
      severity: 'error',
      code: 'invalid_store_id',
      message: 'Store id must not be empty',
      target: 'store.id',
      fix: 'Use kebab-case with lowercase letters, numbers, and single hyphen separators.',
    })
    const res = await cospec(['list', '--json', '--store='], { cwd, env: sb.env })
    expect(res.exitCode).toBe(1)
    expect(res.stderr).toBe('')
    const doc = JSON.parse(res.stdout) as { status: OracleDiagnostic[] }
    expect(doc).toEqual({ ...LIST_PAYLOAD, status: [o.diagnostic!] })
  })

  test('human mode: the oracle text after cospec:', async () => {
    const sb = await makeSandbox()
    const cwd = bare(sb)
    const up = await oracle(['list', '--store='], sb.dir, { cwd })
    expect(up.exitCode).toBe(1)
    const res = await cospec(['list', '--store='], { cwd, env: sb.env })
    expect(res.exitCode).toBe(1)
    expect(res.stdout).toBe('')
    expect(res.stderr).toBe(
      'cospec: Store id must not be empty\n' +
        'Fix: Use kebab-case with lowercase letters, numbers, and single hyphen separators.\n',
    )
    expect(res.stderr).toBe(up.stderr.replace(/^(?:✖ )?Error: /, 'cospec: '))
  })
})

// --- Ledger 5.7: on a forward row the binary's parse refusal comes first ---

describe("a forward row's parse refusal outranks a root-selection failure (ledger 5.7)", () => {
  // Upstream parses the argv before its action selects a root. cospec asks
  // the binary about a forward row's argv in a scratch directory once its own
  // selection has failed, and relays a refusal verbatim.
  const refused: string[][] = [
    ['schemas', '--bogus', '--store', 'nosuch'],
    ['schemas', '--json', '--bogus', '--store', 'nosuch'],
    ['show', 'x', '--type', '--store', 'nosuch'],
    ['schema', 'which', 'feat', '--bogus', '--store', 'nosuch'],
    ['schema', 'init', 's9', '--bogus', '--store', 'nosuch'],
    ['templates', '--bogus', '--store', 'nosuch'],
  ]
  for (const argv of refused) {
    test(`cospec ${argv.join(' ')} relays the binary's refusal`, async () => {
      const sb = await makeSandbox()
      const cwd = bare(sb)
      const before = hashTree(cwd)
      const up = await oracle(argv, sb.dir, { cwd })
      expect(up.exitCode).toBe(1)
      expect(up.stdout).toBe('')
      expect(up.stderr).toMatch(/^error: (?:unknown option|too many arguments)/)
      const res = await cospec(argv, { cwd, env: sb.env })
      expect(res.exitCode).toBe(1)
      expect(res.stdout).toBe('')
      expect(res.stderr).toBe(up.stderr)
      expect(hashTree(cwd)).toEqual(before)
    })
  }

  test("the binary's --store-path redirect comes first too, spelled through cospec", async () => {
    const sb = await makeSandbox()
    const cwd = bare(sb)
    const argv = ['show', 'x', '--store-path', '/y', '--store', 'nosuch']
    const up = await oracle(argv, sb.dir, { cwd })
    expect(up.stderr).toContain('--store-path is not supported')
    const res = await cospec(argv, { cwd, env: sb.env })
    expect(res.exitCode).toBe(1)
    expect(res.stderr).toBe(respell(up.stderr))
    expect(res.stderr).not.toMatch(BARE_OPENSPEC_COMMAND)
  })

  test('an argv the binary accepts still gets the selection failure, and writes nothing', async () => {
    const sb = await makeSandbox()
    const cwd = bare(sb)
    const before = hashTree(cwd)
    for (const argv of [
      ['schema', 'init', 's9', '--store', 'nosuch'],
      ['show', '--store', 'nosuch', '--bogus'],
      ['templates', '--json', '--store', 'nosuch'],
    ]) {
      const res = await cospec(argv, { cwd, env: sb.env })
      expect(res.exitCode).toBe(1)
      if (argv.includes('--json')) {
        const doc = JSON.parse(res.stdout) as { status: RootDiagnostic[] }
        expect(doc.status[0]?.code).toBe('unknown_store')
      } else expect(res.stderr).toMatch(/^cospec: unknown store 'nosuch'/)
    }
    expect(hashTree(cwd)).toEqual(before)
  })

  test('a table row refuses the argv itself, ahead of the selection', async () => {
    const sb = await makeSandbox()
    const res = await cospec(['list', '--bogus', '--store', 'nosuch'], {
      cwd: bare(sb),
      env: sb.env,
    })
    expect(res.exitCode).toBe(1)
    expect(res.stderr).toBe("cospec list: unknown option '--bogus'\n")
  })
})

// --- Ledger 5.6: templates --json -- x relays the binary's refusal ---

describe("templates --json -- x relays the binary's refusal (ledger 5.6)", () => {
  test('exit 1, empty stdout, the binary stderr verbatim', async () => {
    const sb = await makeSandbox([])
    const cwd = planningRoot(sb)
    const argv = ['templates', '--json', '--', 'x']
    const up = await oracle(argv, sb.dir, { cwd })
    expect(up.exitCode).toBe(1)
    expect(up.stdout).toBe('')
    expect(up.stderr).toBe(
      "error: too many arguments for 'templates'. Expected 0 arguments but got 1.\n",
    )
    const res = await cospec(argv, { cwd, env: sb.env })
    expect(res.exitCode).toBe(1)
    expect(res.stdout).toBe('')
    expect(res.stderr).toBe(up.stderr)
    expect(res.stderr).not.toContain('did not emit a single parseable JSON document')
    expect(res.stderr).not.toMatch(BARE_OPENSPEC_COMMAND)
  })
})

// --- Ledger 5.12: templates --json relays the binary's text failure ---

describe("templates --json relays the binary's text failure (ledger 5.12)", () => {
  // Upstream's `templates` action calls `failWithError(error)` with no JSON
  // option, so a failure after the parse is `✖ Error: …` on stderr and nothing
  // on stdout even under `--json`. cospec relays that answer; it is not a
  // wrapped-call violation.
  for (const argv of [
    ['templates', '--schema', 'nope', '--json'],
    ['templates', '--json', '--schema', 'nope'],
  ]) {
    test(argv.join(' '), async () => {
      const sb = await makeSandbox([])
      const cwd = planningRoot(sb)
      const up = await oracle(argv, sb.dir, { cwd })
      expect(up.exitCode).toBe(1)
      expect(up.stdout).toBe('')
      expect(up.stderr).toBe(
        "✖ Error: Schema 'nope' not found. Available schemas:\n  spec-driven\n",
      )
      const res = await cospec(argv, { cwd, env: sb.env })
      expect(res.exitCode).toBe(1)
      expect(res.stdout).toBe('')
      expect(res.stderr).toBe(up.stderr)
      expect(res.stderr).not.toContain('did not emit a single parseable JSON document')
      expect(res.stderr).not.toMatch(BARE_OPENSPEC_COMMAND)
    })
  }

  test('a successful templates --json is still one JSON document', async () => {
    const sb = await makeSandbox([])
    const cwd = planningRoot(sb)
    const res = await cospec(['templates', '--json'], { cwd, env: sb.env })
    expect(res.exitCode).toBe(0)
    expect(Object.keys(JSON.parse(res.stdout) as object)).toContain('proposal')
  })
})

// --- Ledger 5.15: templates and schema run in the cwd when selection fails without --store ---

/** The directory as it was before a run: every file's bytes, for `restoreTree`. */
function snapshotTree(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>()
  for (const rel of Object.keys(hashTree(dir))) out.set(rel, readFileSync(join(dir, rel)))
  return out
}

/** Put `dir` back to `snapshot`: remove everything, then rewrite each file. */
function restoreTree(dir: string, snapshot: Map<string, Buffer>): void {
  for (const entry of readdirSync(dir)) rmSync(join(dir, entry), { recursive: true, force: true })
  for (const [rel, bytes] of snapshot) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true })
    writeFileSync(join(dir, rel), bytes)
  }
}

/** The `templates`/`schema` argvs a failed selection must not stop, `--json` and human. */
const CWD_FALLBACK_ARGVS: readonly (readonly string[])[] = [
  ['templates', '--json'],
  ['templates'],
  ['schema', 'which', 'spec-driven', '--json'],
  ['schema', 'which', 'spec-driven'],
  ['schema', 'validate', '--json'],
  ['schema', 'fork', 'spec-driven', 'f1', '--json'],
  ['schema', 'init', 's1', '--description', 'd', '--json'],
]

interface SelectionFailureCase {
  id: string
  /** The code `list --json` fails with in the same directory. */
  code: string
  stores?: readonly string[]
  setup: (sb: Sandbox) => Promise<string> | string
}

/** Every resolver hard error a rootless or pointer/defaultStore directory can raise. */
const NO_FLAG_FAILURES: readonly SelectionFailureCase[] = [
  { id: 'M15', code: 'no_root_with_registered_stores', setup: bare },
  {
    id: 'M6',
    code: 'invalid_store_pointer',
    setup: (sb) => repo(sb, 'm6', configOnly('store: [unclosed\n')),
  },
  {
    id: 'M8',
    code: 'invalid_store_id',
    setup: (sb) => repo(sb, 'm8', configOnly('store: ""\n')),
  },
  {
    id: 'M9',
    code: 'unknown_store',
    setup: (sb) => repo(sb, 'm9', configOnly('store: nope\n')),
  },
  {
    id: 'M27',
    code: 'store_identity_mismatch',
    stores: WITH_GAMMA,
    setup: (sb) => {
      removeGammaMetadata(sb)
      return repo(sb, 'm27', configOnly('store: gamma\n'))
    },
  },
  {
    id: 'M14',
    code: 'unknown_store',
    setup: async (sb) => {
      await setDefaultStore(sb, 'gone')
      return bare(sb)
    },
  },
  {
    id: 'M27 (default)',
    code: 'store_identity_mismatch',
    stores: WITH_GAMMA,
    setup: async (sb) => {
      removeGammaMetadata(sb)
      await setDefaultStore(sb, 'gamma')
      return bare(sb)
    },
  },
  {
    id: 'defaultStore, no stores',
    code: 'no_registered_stores',
    stores: [],
    setup: async (sb) => {
      await setDefaultStore(sb, 'gone')
      return bare(sb)
    },
  },
  {
    id: 'M29 (ledger 5.17)',
    code: 'invalid_store_registry',
    setup: (sb) => {
      breakRegistry(sb)
      return bare(sb)
    },
  },
]

describe('templates and schema run in the cwd when selection fails without --store (ledger 5.15)', () => {
  // Upstream's `templates` and `schema` actions never select a root: they read
  // the directory they run in. So a selection that fails with no `--store`
  // must not fail them — cospec spawns them where the user ran the command,
  // and answers exactly as the binary does there.
  for (const c of NO_FLAG_FAILURES) {
    describe(`${c.id} (${c.code})`, () => {
      let sb!: Sandbox
      let cwd!: string
      let pristine!: Map<string, Buffer>

      beforeAll(async () => {
        sb = await makeSandbox(c.stores)
        cwd = await c.setup(sb)
        pristine = snapshotTree(cwd)
      })

      test('oracle: list --json fails selection there', async () => {
        const o = await rootOracle(sb, cwd, ['list', '--json'])
        expect(o.exitCode).toBe(1)
        expect(o.diagnostic?.code).toBe(c.code)
      })

      for (const argv of CWD_FALLBACK_ARGVS) {
        test(`cospec ${argv.join(' ')} answers as the binary does in the cwd`, async () => {
          restoreTree(cwd, pristine)
          const up = await oracle([...argv], sb.dir, { cwd })
          const upTree = hashTree(cwd)
          restoreTree(cwd, pristine)
          const res = await cospec([...argv], { cwd, env: sb.env })
          const tree = hashTree(cwd)
          restoreTree(cwd, pristine)
          expect(up.exitCode).toBe(0)
          expect(res.exitCode).toBe(up.exitCode)
          expect(samePackage(res.stdout)).toBe(samePackage(up.stdout))
          expect(res.stderr).toBe(up.stderr)
          expect(tree).toEqual(upTree)
        })
      }
    })
  }
})

/** Every resolver hard error an explicit `--store` can raise, with the flag's argv. */
const FLAG_FAILURES: readonly (SelectionFailureCase & { store: string[] })[] = [
  { id: '--store nope', code: 'unknown_store', store: ['--store', 'nope'], setup: bare },
  {
    id: '--store nope, no stores',
    code: 'no_registered_stores',
    stores: [],
    store: ['--store', 'nope'],
    setup: bare,
  },
  {
    id: 'M22 --store gamma',
    code: 'store_identity_mismatch',
    stores: WITH_GAMMA,
    store: ['--store', 'gamma'],
    setup: (sb) => {
      removeGammaMetadata(sb)
      return bare(sb)
    },
  },
  { id: '--store=', code: 'invalid_store_id', store: ['--store='], setup: bare },
  {
    id: 'M29b --store alpha (ledger 5.17)',
    code: 'invalid_store_registry',
    store: ['--store', 'alpha'],
    setup: (sb) => {
      breakRegistry(sb)
      return bare(sb)
    },
  },
]

describe('templates and schema keep the selection failure of an explicit --store (ledger 5.15)', () => {
  for (const c of FLAG_FAILURES) {
    describe(c.id, () => {
      let sb!: Sandbox
      let cwd!: string

      beforeAll(async () => {
        sb = await makeSandbox(c.stores)
        cwd = await c.setup(sb)
      })

      test('oracle: list --json fails with the code; templates refuses --store itself', async () => {
        const o = await rootOracle(sb, cwd, ['list', '--json', ...c.store])
        expect(o.diagnostic?.code).toBe(c.code)
        const up = await oracle(['templates', ...c.store], sb.dir, { cwd })
        expect(up.exitCode).toBe(1)
        expect(up.stderr).toStartWith("error: unknown option '--store")
      })

      for (const argv of [
        ['templates', '--json'],
        ['schema', 'which', 'spec-driven', '--json'],
        ['schema', 'init', 's1', '--description', 'd', '--json'],
      ]) {
        test(`cospec ${argv.join(' ')} ${c.store.join(' ')} fails with ${c.code}, writing nothing`, async () => {
          const before = hashTree(cwd)
          const res = await cospec([...argv, ...c.store], { cwd, env: sb.env })
          expect(res.exitCode).toBe(1)
          const doc = JSON.parse(res.stdout) as { status: RootDiagnostic[] }
          expect(doc.status[0]?.code).toBe(c.code)
          expect(hashTree(cwd)).toEqual(before)
        })
      }

      test(`cospec templates ${c.store.join(' ')} fails with the prose diagnostic`, async () => {
        const res = await cospec(['templates', ...c.store], { cwd, env: sb.env })
        expect(res.exitCode).toBe(1)
        expect(res.stdout).toBe('')
        expect(res.stderr).toStartWith('cospec: ')
        expect(res.stderr).toContain('\nFix: ')
      })
    })
  }
})

// --- Ledger 5.16: defaultStore is read as the raw JSON value upstream reads ---

/** Write the sandbox's global config file, at the path the binary reports, byte-for-byte. */
async function writeGlobalConfig(sb: Sandbox, body: string): Promise<void> {
  const run = await oracle(['config', 'path'], sb.dir)
  if (run.exitCode !== 0) throw new Error(`openspec config path exited ${run.exitCode}`)
  const path = run.stdout.replace(/\n$/, '')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, body)
}

// Design D4 keeps cospec's own unknown-store wording behind upstream's prefix.
const unknownStore =
  (shown: string): RowSpec['message'] =>
  (actual) => {
    expect(actual.startsWith(`Global defaultStore '${shown}': unknown store '${shown}'`)).toBe(true)
    expect(actual).toContain('Registered stores: alpha, beta')
  }

describe('defaultStore reaches selection as the raw value upstream reads (ledger 5.16)', () => {
  // Upstream reads `getGlobalConfig().defaultStore` as parsed JSON, tests it
  // for truthiness, and hands it to `validateStoreId` and the registry lookup
  // unchanged: no trimming, no stringifying. Each row writes one raw value.
  const defaultRow = (
    id: string,
    raw: string,
    expected: Expected,
    message?: RowSpec['message'],
  ): void =>
    row({
      id,
      title: `defaultStore ${raw}`,
      setup: async (sb) => {
        await writeGlobalConfig(sb, `{"defaultStore": ${raw}}\n`)
        return at(bare(sb))
      },
      expected: () => expected,
      ...(message === undefined ? {} : { message }),
    })

  defaultRow('M28', '" beta "', code('invalid_store_id'))
  defaultRow('M28b', '"beta\\n"', code('invalid_store_id'))
  defaultRow('M28c', '["beta"]', code('unknown_store'), unknownStore('beta'))
  defaultRow('M28d', '5', code('unknown_store'), unknownStore('5'))
  defaultRow('M28e', '[]', code('invalid_store_id'))
  defaultRow('M28f', '{}', code('invalid_store_id'))
  defaultRow('M28g', 'false', code('no_root_with_registered_stores'))
  defaultRow('M28h', '""', code('no_root_with_registered_stores'))

  row({
    id: 'M28i',
    title: 'a global config whose root is not an object carries no defaultStore',
    setup: async (sb) => {
      await writeGlobalConfig(sb, '"beta"\n')
      return at(bare(sb))
    },
    expected: () => code('no_root_with_registered_stores'),
  })

  test("cospec list --json and text print the binary's ' beta ' diagnostic", async () => {
    const sb = await makeSandbox()
    const cwd = bare(sb)
    await writeGlobalConfig(sb, '{"defaultStore": " beta "}\n')
    const o = await rootOracle(sb, cwd, ['list', '--json'])
    const res = await cospec(['list', '--json'], { cwd, env: sb.env })
    expect(res.exitCode).toBe(1)
    expect(JSON.parse(res.stdout)).toEqual({ ...LIST_PAYLOAD, status: [o.diagnostic] })
    const up = await oracle(['list'], sb.dir, { cwd })
    const text = await cospec(['list'], { cwd, env: sb.env })
    expect(text.exitCode).toBe(1)
    expect(text.stderr).toBe(up.stderr.replace(/^(?:✖ )?Error: /, 'cospec: '))
  })
})

// --- Ledger 5.17: an unreadable store registry fails selection with its diagnostic ---

interface RegistryRoute {
  id: string
  title: string
  setup: (sb: Sandbox) => Promise<Fixture> | Fixture
}

/** The four ways selection reads the registry: rootless, `--store`, a pointer, `defaultStore`. */
const REGISTRY_ROUTES: readonly RegistryRoute[] = [
  { id: 'M29', title: 'rootless', setup: (sb) => at(bare(sb)) },
  { id: 'M29b', title: 'explicit --store', setup: (sb) => at(bare(sb), undefined, 'alpha') },
  {
    id: 'M29c',
    title: 'config-only pointer',
    setup: (sb) => at(repo(sb, 'm29c', configOnly('store: alpha\n'))),
  },
  {
    id: 'M29d',
    title: 'defaultStore',
    setup: async (sb) => {
      await setDefaultStore(sb, 'alpha')
      return at(bare(sb))
    },
  },
]

describe('an unreadable store registry fails selection with its diagnostic (ledger 5.17)', () => {
  for (const route of REGISTRY_ROUTES) {
    row({
      id: route.id,
      title: `malformed registry, ${route.title}`,
      setup: async (sb) => {
        const fx = await route.setup(sb)
        breakRegistry(sb)
        return fx
      },
      expected: () => code('invalid_store_registry'),
    })

    describe(`${route.id} malformed registry, ${route.title}: the CLI`, () => {
      let sb!: Sandbox
      let fx!: Fixture
      const storeFlag = (): string[] => (fx.store === undefined ? [] : ['--store', fx.store])

      beforeAll(async () => {
        sb = await makeSandbox()
        fx = await route.setup(sb)
        breakRegistry(sb)
      })

      test("cospec context --json prints the binary's document", async () => {
        const argv = ['context', '--json', ...storeFlag()]
        const up = await oracle(argv, sb.dir, { cwd: fx.cwd })
        expect(up.exitCode).toBe(1)
        const res = await cospec(argv, { cwd: fx.cwd, env: sb.env })
        expect(res.exitCode).toBe(1)
        expect(res.stderr).toBe('')
        expect(res.stdout).toBe(respell(up.stdout))
      })

      test("cospec list --json carries the binary's diagnostic", async () => {
        const o = await rootOracle(sb, fx.cwd, ['list', '--json', ...storeFlag()])
        const res = await cospec(['list', '--json', ...storeFlag()], { cwd: fx.cwd, env: sb.env })
        expect(res.exitCode).toBe(1)
        expect(JSON.parse(res.stdout)).toEqual({ ...LIST_PAYLOAD, status: [o.diagnostic] })
      })

      test("cospec list prints the binary's failure after cospec:", async () => {
        const up = await oracle(['list', ...storeFlag()], sb.dir, { cwd: fx.cwd })
        expect(up.exitCode).toBe(1)
        const res = await cospec(['list', ...storeFlag()], { cwd: fx.cwd, env: sb.env })
        expect(res.exitCode).toBe(1)
        expect(res.stdout).toBe('')
        expect(res.stderr).toBe(up.stderr.replace(/^(?:✖ )?Error: /, 'cospec: '))
      })
    })
  }
})

// --- Ledger 5.21: only upstream's StoreError codes become resolver diagnostics ---

/** Mode-000 rows cannot fail for root, which reads any file. */
const RUNNING_AS_ROOT = process.getuid?.() === 0

/** Every code the pinned binary raises as a `StoreError` from `dist/core/store/*.js`. */
function pinnedStoreErrorCodes(): Set<string> {
  const dir = join(openspecPackageDir(), 'dist', 'core', 'store')
  const codes = new Set<string>()
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const text = readFileSync(join(dir, file), 'utf8')
    // `new StoreError(<message>, '<code>'` — the message is a template literal,
    // a quoted string, or an expression with no top-level comma. The template
    // branch keeps its alternatives mutually exclusive on `$` (a bare `[^`\\]`
    // catch-all overlapping `\$\{[^}]*\}` is exponential-backtracking-prone on
    // adversarial `${{}}`-repeated input — CodeQL js/redos).
    for (const m of text.matchAll(
      /new StoreError\((?:`(?:[^`\\$]|\\.|\$(?!\{)|\$\{[^}]*\})*`|'(?:[^'\\]|\\.)*'|[^,`']*?),\s*('([a-z_]+)'|[\w.]+)/g,
    ))
      if (m[2] !== undefined) codes.add(m[2])
    // Codes passed by variable (`diagnostic.code`, `data.code`) are declared as `code: '<code>'`.
    for (const m of text.matchAll(/\bcode: '([a-z_]+)'/g)) codes.add(m[1]!)
  }
  return codes
}

function lockRegistry(sb: Sandbox): string {
  const path = join(sb.env['XDG_DATA_HOME']!, 'openspec', 'stores', 'registry.yaml')
  chmodSync(path, 0o000)
  return path
}

/** cospec's text-mode lead before a raw failure, and the binary's. */
const COSPEC_LEAD = /cospec: /
const BINARY_LEAD = /(?:✖ )?Error: /

/**
 * The errno message `text` holds as its one line after `lead`. Throws on any
 * other shape, so the line count and the lead stay asserted exactly while the
 * message itself is compared through `errnoShape` (code, syscall, path).
 */
function errnoLine(text: string, lead: RegExp): string {
  const match = new RegExp(`^${lead.source}([^\\n]*)\\n$`).exec(text)
  if (match === null) throw new Error(`not one ${lead.source}line: ${JSON.stringify(text)}`)
  return match[1]!
}

describe("only upstream's StoreError codes become resolver diagnostics (ledger 5.21)", () => {
  test("STORE_ERROR_CODES is exactly the pinned binary's StoreError codes", () => {
    const pinned = pinnedStoreErrorCodes()
    expect(pinned.has('invalid_store_registry')).toBe(true)
    expect(pinned.has('store_error')).toBe(false)
    expect([...STORE_ERROR_CODES].toSorted()).toEqual([...pinned].toSorted())
  })

  const maybe = RUNNING_AS_ROOT ? describe.skip : describe
  for (const route of REGISTRY_ROUTES) {
    maybe(`${route.id} registry mode 000, ${route.title}`, () => {
      let sb!: Sandbox
      let fx!: Fixture
      let registry!: string
      const storeFlag = (): string[] => (fx.store === undefined ? [] : ['--store', fx.store])

      beforeAll(async () => {
        sb = await makeSandbox()
        fx = await route.setup(sb)
        registry = lockRegistry(sb)
      })
      afterAll(() => chmodSync(registry, 0o644))

      test("oracle: the binary fails with the errno's message, no origin prefix", async () => {
        const up = await oracle(['list', '--json', ...storeFlag()], sb.dir, { cwd: fx.cwd })
        expect(up.exitCode).toBe(1)
        const status = firstStatus(up.stdout) as OracleDiagnostic
        expect(errnoShape(status.message)).toEqual({
          code: 'EACCES',
          syscall: 'open',
          hasPath: true,
          path: registry,
        })
        expect(status).not.toHaveProperty('fix')
      })

      // The JSON `code` is not pinned here: the binary reports a per-command
      // code for a raw failure (`list_error`, `change_error`, …), which is
      // cli-surface-parity's (roadmap row 37). This row pins message and exit.
      test("cospec list --json carries the binary's message and exit code", async () => {
        const argv = ['list', '--json', ...storeFlag()]
        const up = await oracle(argv, sb.dir, { cwd: fx.cwd })
        const res = await cospec(argv, { cwd: fx.cwd, env: sb.env })
        expect(res.exitCode).toBe(up.exitCode)
        expect(res.stderr).toBe(up.stderr)
        const status = firstStatus(res.stdout) as OracleDiagnostic
        expect(errnoShape(status.message)).toEqual(
          errnoShape((firstStatus(up.stdout) as OracleDiagnostic).message),
        )
        expect(status).not.toHaveProperty('fix')
        expect(status).not.toHaveProperty('target')
      })

      test("cospec list prints the binary's failure after cospec:", async () => {
        const up = await oracle(['list', ...storeFlag()], sb.dir, { cwd: fx.cwd })
        expect(up.exitCode).toBe(1)
        const res = await cospec(['list', ...storeFlag()], { cwd: fx.cwd, env: sb.env })
        expect(res.exitCode).toBe(1)
        expect(res.stdout).toBe('')
        expect(errnoShape(errnoLine(res.stderr, COSPEC_LEAD))).toEqual(
          errnoShape(errnoLine(up.stderr, BINARY_LEAD)),
        )
      })

      test('cospec templates --json answers as the binary does without --store', async () => {
        const argv = ['templates', '--json']
        const up = await oracle(argv, sb.dir, { cwd: fx.cwd })
        const res = await cospec([...argv, ...storeFlag()], { cwd: fx.cwd, env: sb.env })
        if (fx.store === undefined) {
          expect(up.exitCode).toBe(0)
          expect(alike(res)).toEqual(
            alike({ exitCode: up.exitCode, stdout: up.stdout, stderr: up.stderr }),
          )
        } else {
          // An explicit --store keeps its selection failure (ledger 5.15).
          expect(res.exitCode).toBe(1)
          const status = firstStatus(res.stdout) as OracleDiagnostic
          expect(errnoShape(status.message)).toEqual({
            code: 'EACCES',
            syscall: 'open',
            hasPath: true,
            path: registry,
          })
        }
      })
    })
  }

  // The StoreError half: a malformed registry keeps its converted, prefixed
  // `invalid_store_registry` diagnostic (ledger 5.17's rows).
})

// --- Ledger 5.18: doctor from a subdirectory checks the enclosing root ---

interface DoctorFinding {
  level: string
  check: string
  message: string
}

describe('cospec doctor from a subdirectory checks the enclosing root (ledger 5.18)', () => {
  test("the findings are the root's, and the operating root is the binary's", async () => {
    const sb = await makeSandbox([])
    const dir = repo(sb, 'doc', {
      dirs: ['openspec/changes/archive', 'openspec/specs', 'src/deep'],
      files: {
        'openspec/config.yaml': 'schema: spec-driven\nreferences:\n  - id: nonexistent-store\n',
      },
    })
    const sub = join(dir, 'src', 'deep')
    const o = await oracleJsonRoot(sb, sub)
    expect(o).toEqual({ path: canonical(dir), source: 'nearest' })
    const [atRoot, atSub] = await Promise.all([
      cospec(['doctor', '--json'], { cwd: dir, env: sb.env }),
      cospec(['doctor', '--json'], { cwd: sub, env: sb.env }),
    ])
    const findings = (stdout: string): DoctorFinding[] =>
      (JSON.parse(stdout) as { findings: DoctorFinding[] }).findings
    const fromSub = findings(atSub.stdout)
    expect(fromSub.some((f) => f.check === 'initialized')).toBe(false)
    expect(fromSub).toEqual(findings(atRoot.stdout))
    expect(atSub.exitCode).toBe(atRoot.exitCode)
    expect(fromSub.find((f) => f.check === 'openspec-root')?.message).toBe(
      `operating root is nearest-sourced at ${o.path} (healthy per OpenSpec's doctor)`,
    )
    expect(fromSub.some((f) => f.check.startsWith('openspec-reference-nonexistent-store'))).toBe(
      true,
    )
  })
})

/** The root `openspec doctor --json` reports from `cwd`. */
async function oracleJsonRoot(sb: Sandbox, cwd: string): Promise<OracleRoot> {
  const run = await oracle(['doctor', '--json'], sb.dir, { cwd })
  const body = JSON.parse(run.stdout) as { root: { path: string; source: string } }
  return { path: body.root.path, source: body.root.source }
}

// --- Ledger 5.20: a global config that cannot be read or parsed reads as defaults ---

type GlobalConfigState = 'absent' | 'valid' | 'directory' | 'mode 000' | 'invalid JSON'

/** The sandbox's global config file path, as the binary reports it. */
async function globalConfigPath(sb: Sandbox): Promise<string> {
  const run = await oracle(['config', 'path'], sb.dir)
  if (run.exitCode !== 0) throw new Error(`openspec config path exited ${run.exitCode}`)
  return run.stdout.replace(/\n$/, '')
}

/** Put the global config file into `state`, replacing whatever was there. */
function placeGlobalConfig(path: string, state: GlobalConfigState): void {
  try {
    chmodSync(path, 0o644)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  rmSync(path, { recursive: true, force: true })
  mkdirSync(dirname(path), { recursive: true })
  const valid = '{"defaultStore": "alpha"}\n'
  if (state === 'valid') writeFileSync(path, valid)
  if (state === 'directory') mkdirSync(path)
  if (state === 'invalid JSON') writeFileSync(path, '{"defaultStore": \n')
  if (state === 'mode 000') {
    writeFileSync(path, valid)
    chmodSync(path, 0o000)
  }
}

/** The first `status` entry of a `--json` document. */
function firstStatus(stdout: string): unknown {
  return (JSON.parse(stdout) as { status?: unknown[] }).status?.[0]
}

/** One run of either implementation: what a user sees. */
interface Seen {
  exitCode: number
  stdout: string
  stderr: string
}

describe('a global config that cannot be read or parsed reads as defaults (ledger 5.20)', () => {
  // Upstream's getGlobalConfig() answers with its defaults (no defaultStore)
  // for ANY failure to read or parse the file, and prints one warning for a
  // file that is not JSON; `templates` and `schema` never read it at all.
  const ROOT_ARGVS = [
    ['list', '--json'],
    ['status', '--json'],
    ['doctor', '--json'],
  ] as const
  const CWD_ARGVS = [['templates'], ['schema', 'which', 'spec-driven']] as const
  const BROKEN: readonly GlobalConfigState[] = ['directory', 'mode 000', 'invalid JSON']

  let sb!: Sandbox
  let configPath!: string
  let cwds!: { name: string; dir: string }[]

  beforeAll(async () => {
    sb = await makeSandbox()
    configPath = await globalConfigPath(sb)
    cwds = [
      { name: 'a rootless directory', dir: bare(sb) },
      { name: 'a subdirectory of a planning root', dir: join(planningRoot(sb), 'src', 'deep') },
    ]
  })

  afterAll(() => placeGlobalConfig(configPath, 'absent'))

  const binary = async (state: GlobalConfigState, argv: readonly string[], cwd: string) => {
    placeGlobalConfig(configPath, state)
    const run = await oracle([...argv], sb.dir, { cwd })
    return run as Seen
  }
  const ours = async (state: GlobalConfigState, argv: readonly string[], cwd: string) => {
    placeGlobalConfig(configPath, state)
    return (await cospec([...argv], { cwd, env: sb.env })) as Seen
  }
  const warning = (): string => `Warning: Invalid JSON in ${configPath}, using defaults\n`

  for (const state of BROKEN) {
    const maybe = state === 'mode 000' && RUNNING_AS_ROOT ? test.skip : test
    for (const [c, cwdIndex] of [
      ['a rootless directory', 0],
      ['a subdirectory of a planning root', 1],
    ] as const) {
      describe(`${state}, from ${c}`, () => {
        const cwd = (): string => cwds[cwdIndex]!.dir
        // The binary warns only when root selection reads the file: rootless, not below a root.
        const warns = state === 'invalid JSON' && cwdIndex === 0

        for (const argv of ROOT_ARGVS) {
          maybe(`oracle: ${argv.join(' ')} answers as with no config file`, async () => {
            const broken = await binary(state, argv, cwd())
            const absent = await binary('absent', argv, cwd())
            expect(broken.exitCode).toBe(absent.exitCode)
            expect(broken.stdout).toBe(absent.stdout)
            expect(broken.stderr).toBe((warns ? warning() : '') + absent.stderr)
          })

          maybe(`cospec ${argv.join(' ')} answers as with no config file`, async () => {
            const up = await binary(state, argv, cwd())
            const broken = await ours(state, argv, cwd())
            const absent = await ours('absent', argv, cwd())
            expect(broken.stdout).toBe(absent.stdout)
            expect(broken.exitCode).toBe(absent.exitCode)
            expect(broken.stderr).toBe(up.stderr)
            if (argv[0] !== 'doctor') expect(broken.exitCode).toBe(up.exitCode)
            if (up.exitCode !== 0)
              expect(firstStatus(broken.stdout)).toEqual(
                JSON.parse(respell(JSON.stringify(firstStatus(up.stdout)))),
              )
          })
        }

        for (const argv of CWD_ARGVS) {
          maybe(`cospec ${argv.join(' ')} answers as the binary does`, async () => {
            const up = await binary(state, argv, cwd())
            const res = await ours(state, argv, cwd())
            expect(up.exitCode).toBe(0)
            // The binary never reads the global config for these, so it never
            // warns; nor does cospec, though it reads the file to select a
            // root (design D8).
            expect(up.stderr).not.toContain('Warning: Invalid JSON')
            expect(alike(res)).toEqual(alike(up))
          })
        }

        if (cwdIndex === 0)
          maybe("cospec list prints the binary's text failure", async () => {
            const up = await binary(state, ['list'], cwd())
            const res = await ours(state, ['list'], cwd())
            expect(res.exitCode).toBe(1)
            expect(res.stdout).toBe('')
            expect(res.stderr).toBe(respell(up.stderr.replace(/^(?:✖ )?Error: /m, 'cospec: ')))
          })
      })
    }
  }

  describe('valid, with defaultStore alpha', () => {
    for (const argv of [
      ['list', '--json'],
      ['status', '--json'],
    ])
      test(`from a rootless directory, ${argv.join(' ')} selects the binary's root`, async () => {
        const cwd = cwds[0]!.dir
        const up = await binary('valid', argv, cwd)
        const res = await ours('valid', argv, cwd)
        expect(up.exitCode).toBe(0)
        expect(res.exitCode).toBe(0)
        expect(res.stderr).toBe(up.stderr)
        const root = (JSON.parse(up.stdout) as { root: OracleRoot }).root
        expect(root).toEqual({
          path: canonical(storePath(sb, 'alpha')),
          source: 'global_default',
          store_id: 'alpha',
        })
        // cli-surface-parity: status's `root` is the binary's object, not its path.
        if (argv[0] === 'status')
          expect((JSON.parse(res.stdout) as { root: OracleRoot }).root).toEqual(root)
      })

    test("from a rootless directory, doctor --json operates on the binary's root", async () => {
      const cwd = cwds[0]!.dir
      const up = JSON.parse((await binary('valid', ['doctor', '--json'], cwd)).stdout) as {
        root: { path: string; source: string }
      }
      const res = await ours('valid', ['doctor', '--json'], cwd)
      const findings = (JSON.parse(res.stdout) as { findings: DoctorFinding[] }).findings
      expect(findings.find((f) => f.check === 'openspec-root')?.message).toBe(
        `operating root is ${up.root.source}-sourced at ${up.root.path} (healthy per OpenSpec's doctor)`,
      )
    })

    test('from a subdirectory, the planning root wins', async () => {
      const cwd = cwds[1]!.dir
      const up = await binary('valid', ['status', '--json'], cwd)
      const res = await ours('valid', ['status', '--json'], cwd)
      expect(res.stderr).toBe(up.stderr)
      expect((JSON.parse(res.stdout) as { root: OracleRoot }).root).toEqual(
        (JSON.parse(up.stdout) as { root: OracleRoot }).root,
      )
    })

    for (const argv of CWD_ARGVS)
      for (const [c, cwdIndex] of [
        ['rootless', 0],
        ['subdirectory', 1],
      ] as const)
        test(`cospec ${argv.join(' ')} (${c}) answers as the binary does`, async () => {
          const cwd = cwds[cwdIndex]!.dir
          const up = await binary('valid', argv, cwd)
          const res = await ours('valid', argv, cwd)
          expect(up.exitCode).toBe(0)
          if (cwdIndex === 1) expect(alike(res)).toEqual(alike(up))
          else {
            // cospec spawns in the defaultStore root (design D8's superset); the binary reads its cwd.
            expect(res.exitCode).toBe(0)
            expect(samePackage(res.stdout)).toBe(samePackage(up.stdout))
          }
        })
  })

  describe('invalid JSON with no store registered', () => {
    // The only fixture where cospec reads the file and then relays a wrapped
    // call whose own root selection reads it again: the warning prints once.
    let bareSb!: Sandbox
    let bareConfig!: string
    beforeAll(async () => {
      bareSb = await makeSandbox([])
      bareConfig = await globalConfigPath(bareSb)
    })
    afterAll(() => placeGlobalConfig(bareConfig, 'absent'))

    // `show` relays the wrapped call, whose own selection warns again (design D7).
    for (const argv of [
      ['list', '--json'],
      ['list'],
      ['status', '--json'],
      ['show', '--json', 'x'],
    ])
      test(`cospec ${argv.join(' ')} from a rootless directory prints the warning once`, async () => {
        const cwd = bare(bareSb)
        placeGlobalConfig(bareConfig, 'invalid JSON')
        const up = await oracle([...argv], bareSb.dir, { cwd })
        const res = await cospec([...argv], { cwd, env: bareSb.env })
        const line = `Warning: Invalid JSON in ${bareConfig}, using defaults\n`
        expect(up.stderr.startsWith(line)).toBe(true)
        expect(res.stderr.split(line).length - 1).toBe(1)
        expect(res.stderr.startsWith(line)).toBe(true)
        // Otherwise as with no config file: `list` keeps design D6's implicit root.
        placeGlobalConfig(bareConfig, 'absent')
        const absent = await cospec([...argv], { cwd, env: bareSb.env })
        expect(res.stdout).toBe(absent.stdout)
        expect(res.exitCode).toBe(absent.exitCode)
        expect(res.stderr).toBe(line + absent.stderr)
        if (argv[0] !== 'list') expect(res.exitCode).toBe(up.exitCode)
      })

    // Neither the binary nor cospec warns for these (design D8).
    for (const argv of [['templates'], ['schema', 'which', 'spec-driven']])
      test(`cospec ${argv.join(' ')} from a rootless directory prints no warning`, async () => {
        const cwd = bare(bareSb)
        placeGlobalConfig(bareConfig, 'invalid JSON')
        const up = await oracle([...argv], bareSb.dir, { cwd })
        const res = await cospec([...argv], { cwd, env: bareSb.env })
        expect(up.exitCode).toBe(0)
        expect(up.stderr).not.toContain('Warning: Invalid JSON')
        expect(alike(res)).toEqual(
          alike({ exitCode: up.exitCode, stdout: up.stdout, stderr: up.stderr }),
        )
      })
  })
})

// --- Ledger 5.22: every file the resolver reads fails as the binary's read does ---

type ReadFault = 'a directory' | 'mode 000'

interface SweepCell {
  sb: Sandbox
  /** The config-only `store: alpha` repository the pointer and subdirectory routes run in. */
  repo: string
  cwd: string
  /** The route's `--store` argv (empty unless the route passes one). */
  store: string[]
}

interface SweepFile {
  id: string
  /** The pointer file this file's repository declares its store in. */
  pointerFile?: 'config.yml'
  faults: readonly ReadFault[]
  path: (cell: SweepCell) => Promise<string> | string
}

/**
 * Every file or directory upstream's resolver reads: the store registry, the
 * global config, the selected store's identity metadata and root, the
 * repository's pointer file (`config.yaml`, else `config.yml`), and the
 * `openspec/` directory the ancestor walk inspects.
 */
const SWEEP_FILES: readonly SweepFile[] = [
  {
    id: 'the store registry',
    faults: ['a directory', 'mode 000'],
    path: (c) => join(c.sb.env['XDG_DATA_HOME']!, 'openspec', 'stores', 'registry.yaml'),
  },
  {
    id: 'the global config',
    faults: ['a directory', 'mode 000'],
    path: (c) => globalConfigPath(c.sb),
  },
  {
    id: "the store's .openspec-store/store.yaml",
    faults: ['a directory', 'mode 000'],
    path: (c) => join(storePath(c.sb, 'alpha'), '.openspec-store', 'store.yaml'),
  },
  {
    id: "the store's openspec/ directory",
    faults: ['mode 000'],
    path: (c) => join(storePath(c.sb, 'alpha'), 'openspec'),
  },
  {
    id: "the store's openspec/config.yaml",
    faults: ['a directory', 'mode 000'],
    path: (c) => join(storePath(c.sb, 'alpha'), 'openspec', 'config.yaml'),
  },
  {
    id: 'the pointer openspec/config.yaml',
    faults: ['a directory', 'mode 000'],
    path: (c) => join(c.repo, 'openspec', 'config.yaml'),
  },
  {
    id: 'the pointer openspec/config.yml',
    pointerFile: 'config.yml',
    faults: ['a directory', 'mode 000'],
    path: (c) => join(c.repo, 'openspec', 'config.yml'),
  },
  {
    id: "the walked repository's openspec/ directory",
    faults: ['mode 000'],
    path: (c) => join(c.repo, 'openspec'),
  },
]

interface SweepRoute {
  id: string
  setup: (sb: Sandbox, repoDir: string) => Promise<{ cwd: string; store: string[] }>
}

const SWEEP_ROUTES: readonly SweepRoute[] = [
  { id: '--store alpha', setup: async (sb) => ({ cwd: bare(sb), store: ['--store', 'alpha'] }) },
  { id: 'a config-only pointer', setup: async (_sb, repoDir) => ({ cwd: repoDir, store: [] }) },
  {
    id: "a subdirectory of the pointer's repository",
    setup: async (_sb, repoDir) => ({ cwd: join(repoDir, 'src', 'deep'), store: [] }),
  },
  {
    id: 'defaultStore alpha',
    setup: async (sb) => {
      await setDefaultStore(sb, 'alpha')
      return { cwd: bare(sb), store: [] }
    },
  },
  { id: 'a rootless directory', setup: async (sb) => ({ cwd: bare(sb), store: [] }) },
]

const noUndo = (): void => undefined

/** Put `path` into `fault`, returning the undo that lets the sandbox be removed. */
function injectFault(path: string, fault: ReadFault): () => void {
  if (fault === 'a directory') {
    rmSync(path, { recursive: true, force: true })
    mkdirSync(path, { recursive: true })
    return noUndo
  }
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '{}\n')
  }
  chmodSync(path, 0o000)
  return () => chmodSync(path, 0o755)
}

/** A binary diagnostic upstream rethrew raw rather than as a selection diagnostic. */
const isRawDiagnostic = (d: OracleDiagnostic | undefined): boolean =>
  d !== undefined && d.fix === undefined && /^E[A-Z]+: /.test(d.message)

/** Parse `stdout` as exactly one JSON document (a second document or trailing text throws). */
function oneDocument(stdout: string): { status?: OracleDiagnostic[] } {
  return JSON.parse(stdout) as { status?: OracleDiagnostic[] }
}

const argvKey = (argv: readonly string[]): string => argv.join(' ')

const SWEEP_ROOT_ARGVS = [
  ['list', '--json'],
  ['status', '--json'],
  ['doctor', '--json'],
] as const
const SWEEP_CWD_ARGVS = [
  ['templates', '--json'],
  ['schema', 'which', 'spec-driven', '--json'],
] as const

describe('every file the resolver reads fails as the binary does (ledger 5.22)', () => {
  // The binary runs under Bun, as cospec's wrapped calls run it. A failed
  // `read`'s errno (EISDIR) carries no path. A raw failure is compared by
  // errno code, syscall and path (`errnoShape`), never by its sentence: Bun
  // names a failed `stat` `statx` on a Linux kernel new enough to use that
  // syscall (this project's Linux CI, not its macOS dev machines), while
  // cospec's own message says `stat`, as Node-run `openspec` does
  // (`nodeStatMessage` in `root.ts`), and `errnoShape` reads both as `stat`.
  for (const file of SWEEP_FILES)
    for (const fault of file.faults)
      for (const route of SWEEP_ROUTES)
        (fault === 'mode 000' && RUNNING_AS_ROOT ? describe.skip : describe)(
          `${file.id} as ${fault}, via ${route.id}`,
          () => {
            let cell!: SweepCell
            let undo = noUndo
            const up = new Map<string, Seen>()
            const ours = new Map<string, Seen>()
            const key = argvKey

            beforeAll(async () => {
              const sb = await makeSandbox(['alpha'])
              const repoDir = repo(sb, 'ptr', {
                dirs: ['src/deep'],
                files: { [`openspec/${file.pointerFile ?? 'config.yaml'}`]: 'store: alpha\n' },
              })
              const { cwd, store } = await route.setup(sb, repoDir)
              cell = { sb, repo: repoDir, cwd, store }
              undo = injectFault(await file.path(cell), fault)
              const runs: Promise<void>[] = []
              for (const argv of [...SWEEP_ROOT_ARGVS, ['list']]) {
                runs.push(
                  oracle([...argv, ...store], sb.dir, { cwd }).then((r) => {
                    up.set(key(argv), r)
                  }),
                  cospec([...argv, ...store], { cwd, env: sb.env }).then((r) => {
                    ours.set(key(argv), r)
                  }),
                )
              }
              // The binary takes no `--store` on these: its answer is the cwd's.
              for (const argv of SWEEP_CWD_ARGVS)
                runs.push(
                  oracle([...argv], sb.dir, { cwd }).then((r) => {
                    up.set(key(argv), r)
                  }),
                  cospec([...argv, ...store], { cwd, env: sb.env }).then((r) => {
                    ours.set(key(argv), r)
                  }),
                )
              await Promise.all(runs)
            })
            afterAll(() => undo())

            /** The binary's selection answer here: `status --json` accepts an implicit root (D6). */
            const selection = (): OracleDiagnostic | undefined => {
              const run = up.get('status --json')!
              return run.exitCode === 0 ? undefined : oneDocument(run.stdout).status?.[0]
            }

            for (const argv of SWEEP_ROOT_ARGVS)
              test(`cospec ${argv.join(' ')} prints one document and the binary's failure`, () => {
                const res = ours.get(key(argv))!
                const bin = up.get(key(argv))!
                const doc = oneDocument(res.stdout)
                const failed = selection()
                if (argv[0] === 'doctor' && failed === undefined) {
                  // A selection that succeeds hands doctor a root whose checks are
                  // passthrough-json-and-doctor's (roadmap R4); only the one
                  // document is this row's.
                  expect(res.stdout.trim().startsWith('{')).toBe(true)
                  return
                }
                const binCode = oneDocument(bin.stdout).status?.[0]?.code
                // `list` refuses an implicit root upstream; cospec keeps D6's.
                if (binCode !== 'no_openspec_root') expect(res.exitCode).toBe(bin.exitCode)
                if (failed === undefined) return
                expect(res.exitCode).toBe(1)
                const ourStatus = doc.status?.[0]
                if (isRawDiagnostic(failed)) {
                  expect(errnoShape(ourStatus!.message)).toEqual(errnoShape(failed.message))
                  expect(ourStatus).not.toHaveProperty('target')
                  expect(ourStatus).not.toHaveProperty('fix')
                } else expect(ourStatus?.code).toBe(failed.code)
                expect(res.stderr).not.toMatch(/^E[A-Z]+: /m)
              })

            test("cospec list prints the binary's failure once", () => {
              const res = ours.get('list')!
              const bin = up.get('list')!
              const failed = selection()
              if (bin.stderr.includes('No OpenSpec root found from the current directory')) return
              expect(res.exitCode).toBe(bin.exitCode)
              if (!isRawDiagnostic(failed)) return
              expect(res.stdout).toBe('')
              const shown = errnoShape(errnoLine(res.stderr, COSPEC_LEAD))
              expect(shown).toEqual(errnoShape(errnoLine(bin.stderr, BINARY_LEAD)))
              expect(shown).toEqual(errnoShape(failed!.message))
            })

            for (const argv of SWEEP_CWD_ARGVS)
              test(`cospec ${argv.join(' ')} answers as the binary does in the cwd`, () => {
                const res = ours.get(key(argv))!
                const bin = up.get(key(argv))!
                expect(bin.exitCode).toBe(0)
                if (cell.store.length === 0) {
                  expect(alike(res)).toEqual(alike(bin))
                  return
                }
                // An explicit --store keeps its selection failure (ledger 5.15).
                const failed = selection()
                if (failed === undefined) {
                  expect(res.exitCode).toBe(0)
                  return
                }
                expect(res.exitCode).toBe(1)
                const ourStatus = oneDocument(res.stdout).status?.[0]
                if (isRawDiagnostic(failed))
                  expect(errnoShape(ourStatus!.message)).toEqual(errnoShape(failed.message))
                else expect(ourStatus?.code).toBe(failed.code)
              })
          },
        )
})

// --- Ledger 5.25: templates and schema print no resolver line ---

/** The `templates`/`schema` argvs whose stderr must be the binary's alone. */
const QUIET_ARGVS = [
  ['templates', '--json'],
  ['templates'],
  ['schema', 'which', 'spec-driven'],
  ['schema', 'validate', 'spec-driven'],
] as const

interface QuietRoute {
  id: string
  /** The resolver line a root-selecting command prints on this route. */
  line: (sb: Sandbox, dir: string) => string
  /** The repository (or bare directory) and the cwd both runs start in. */
  setup: (sb: Sandbox) => Promise<{ dir: string; cwd: string }> | { dir: string; cwd: string }
  /** cospec's `--store`, and where the binary (which takes none) runs instead. */
  store?: { flag: string[]; binaryCwd: (sb: Sandbox) => string }
}

const ignoredPointer = (_sb: Sandbox, dir: string): string =>
  `Warning: ${join(canonical(dir), 'openspec', 'config.yaml')} declares store 'alpha', but ` +
  'this directory is a real OpenSpec root; the declaration is ignored.'
const alphaBanner = (sb: Sandbox): string =>
  `Using OpenSpec root: alpha (${canonical(storePath(sb, 'alpha'))})`

const QUIET_ROUTES: readonly QuietRoute[] = [
  {
    id: 'a planning root with store: alpha, from the root (M3)',
    line: ignoredPointer,
    setup: (sb) => {
      const dir = repo(sb, 'm3', {
        dirs: ['openspec/changes', 'src/deep'],
        ...configOnly('store: alpha\n'),
      })
      return { dir, cwd: dir }
    },
  },
  {
    id: 'a planning root with store: alpha, from src/deep (M3)',
    line: ignoredPointer,
    setup: (sb) => {
      const dir = repo(sb, 'm3', {
        dirs: ['openspec/changes', 'src/deep'],
        ...configOnly('store: alpha\n'),
      })
      return { dir, cwd: join(dir, 'src', 'deep') }
    },
  },
  {
    id: 'a config-only store: alpha pointer (M4)',
    line: alphaBanner,
    setup: (sb) => {
      const dir = repo(sb, 'm4', configOnly('store: alpha\n'))
      return { dir, cwd: dir }
    },
  },
  {
    id: 'defaultStore alpha from a rootless directory (M13)',
    line: alphaBanner,
    setup: async (sb) => {
      await setDefaultStore(sb, 'alpha')
      const dir = bare(sb)
      return { dir, cwd: dir }
    },
  },
  {
    id: 'an explicit --store alpha',
    line: alphaBanner,
    setup: (sb) => {
      const dir = bare(sb)
      return { dir, cwd: dir }
    },
    store: { flag: ['--store', 'alpha'], binaryCwd: (sb) => storePath(sb, 'alpha') },
  },
]

describe('templates and schema print no resolver line (ledger 5.25)', () => {
  // Upstream's `templates` and `schema` actions never run root selection, so
  // the binary prints none of the lines `resolveRoot` prints (the ignored
  // pointer warning, the store banner, the invalid-global-config warning):
  // only its own `Note:` lines.
  for (const route of QUIET_ROUTES)
    describe(route.id, () => {
      let sb!: Sandbox
      let dir!: string
      let cwd!: string
      const flag = (): string[] => route.store?.flag ?? []
      const binaryCwd = (): string => route.store?.binaryCwd(sb) ?? cwd

      beforeAll(async () => {
        sb = await makeSandbox(['alpha'])
        ;({ dir, cwd } = await route.setup(sb))
      })

      test('oracle and cospec: list prints the resolver line once on this route', async () => {
        const up = await oracle(['list', ...flag()], sb.dir, { cwd })
        const res = await cospec(['list', ...flag()], { cwd, env: sb.env })
        expect(up.exitCode).toBe(0)
        expect(lineCount(up.stderr, route.line(sb, dir))).toBe(1)
        expect(res.exitCode).toBe(0)
        expect(lineCount(res.stderr, route.line(sb, dir))).toBe(1)
      })

      for (const argv of QUIET_ARGVS)
        test(`cospec ${argv.join(' ')} prints only the binary's stderr`, async () => {
          const up = await oracle([...argv], sb.dir, { cwd: binaryCwd() })
          const res = await cospec([...argv, ...flag()], { cwd, env: sb.env })
          expect(up.exitCode).toBe(0)
          expect(lineCount(up.stderr, route.line(sb, dir))).toBe(0)
          expect(alike(res)).toEqual(
            alike({ exitCode: up.exitCode, stdout: up.stdout, stderr: up.stderr }),
          )
        })
    })
})
