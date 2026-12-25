// A `--json` passthrough the binary fails in text is the binary's answer (change
// `schema-which-missing-name`, ledger 1.1, 1.2, 2.1). `openspec schema which
// --json` with no name prints `Error: Schema name is required …` on stderr,
// nothing on stdout, exit 1; cospec used to report its own "did not emit a
// single parseable JSON document" wrapper error for it, because the one-document
// check fired before anything knew the binary had refused rather than crashed.
// Every expected answer is the pinned binary's for the same argv on the same
// fixture, read at test time through the upstream oracle, with only the
// allowlisted respelling (`respellRemedies`) applied — never a hand-typed copy
// of upstream's text. A row per disciplined-passthrough command with a `--json`
// form pins the rule per command, not per mechanism. The answers cospec owns
// instead of relaying are named in their own describe block, each with the
// binary's exact output beside cospec's (design.md, "Existing differences, not
// changed here"). The callers the binary cannot be driven into a text failure on
// are `test/integration/passthrough-text-failure-callers.test.ts`.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { respellRemedies } from '../../src/core/remedies.ts'
import { samePackage } from '../fixtures/openspec-package.ts'
import { cleanupAll, cospec, mkTempRepo, type SpawnResult } from '../fixtures/support.ts'
import { oracle, oracleEnv, type OracleRun, scaffoldOracleRoot } from './support/upstream-oracle.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/config.ts'
import '../../src/commands/context.ts'
import '../../src/commands/instructions.ts'
import '../../src/commands/list.ts'
import '../../src/commands/schema.ts'
import '../../src/commands/schemas.ts'
import '../../src/commands/show.ts'
import '../../src/commands/status.ts'
import '../../src/commands/store.ts'
import '../../src/commands/templates.ts'
import '../../src/commands/workset.ts'

afterAll(cleanupAll)

let template: string

beforeAll(async () => {
  template = await scaffoldOracleRoot()
}, 60_000)

/** A bare `openspec` command a user could copy and run outside cospec. */
const BARE_OPENSPEC = /(^|[^/\w.-])openspec\s+[a-z]/

const WRAPPER_ERROR = 'did not emit a single parseable JSON document'

/** A copy of the scaffolded root, with `openspec/schemas` a regular file when `schemasFile`. */
function planningRoot(opts: { schemasFile?: boolean } = {}): string {
  const dir = mkTempRepo()
  cpSync(join(template, 'openspec'), join(dir, 'openspec'), { recursive: true })
  if (opts.schemasFile === true) {
    rmSync(join(dir, 'openspec', 'schemas'), { recursive: true, force: true })
    writeFileSync(join(dir, 'openspec', 'schemas'), 'not a directory\n')
  }
  mkdirSync(join(dir, 'openspec', 'changes'), { recursive: true })
  return dir
}

function runCospec(argv: string[], root: string): Promise<SpawnResult> {
  return cospec(argv, { cwd: root, env: oracleEnv(root) })
}

function detail(run: SpawnResult | OracleRun): string {
  return `exit ${run.exitCode}\nstdout: ${run.stdout}\nstderr: ${run.stderr}`
}

/** Asserts `co` is `up` with only the allowlisted respelling applied, and names no wrapper error. */
function expectRelay(co: SpawnResult, up: OracleRun): void {
  expect(co.exitCode, detail(co)).toBe(up.exitCode)
  expect(co.stdout, detail(co)).toBe(respellRemedies(up.stdout))
  expect(co.stderr, detail(co)).toBe(respellRemedies(up.stderr))
  expect(co.stderr, detail(co)).not.toContain(WRAPPER_ERROR)
  expect(BARE_OPENSPEC.test(co.stdout + co.stderr), detail(co)).toBe(false)
}

/** One argv run through the binary and cospec on the same fixture, answers compared. */
async function differential(
  argv: string[],
  root: string,
): Promise<{ up: OracleRun; co: SpawnResult }> {
  const up = await oracle(argv, root)
  const co = await runCospec(argv, root)
  return { up, co }
}

// --- 1. schema which --json: the binary's text answer (ledger 1.1, 1.2) ---------

describe('schema which --json relays the binary text answer (ledger 1.1, 1.2)', () => {
  const MISSING_NAME = 'Error: Schema name is required (or use --all to list all schemas)'

  for (const argv of [
    ['schema', 'which', '--json'],
    ['schema', 'which'],
  ]) {
    test(`${argv.join(' ')}: no name, exit 1, nothing on stdout, the binary's two lines`, async () => {
      const root = planningRoot()
      const { up, co } = await differential(argv, root)
      expect(up.exitCode).toBe(1)
      expect(up.stdout).toBe('')
      expect(up.stderr).toContain(MISSING_NAME)
      expectRelay(co, up)
      expect(co.stderr).toContain(MISSING_NAME)
    }, 30_000)
  }

  // The action's catch-all: `Error: <message>` on stderr with nothing on stdout,
  // reached when `openspec/schemas` is a regular file.
  for (const argv of [
    ['schema', 'which', '--all', '--json'],
    ['schema', 'which', '--json', '--all'],
    ['schema', 'which', '--all'],
  ]) {
    test(`${argv.join(' ')}: the catch-all ENOTDIR answer`, async () => {
      const root = planningRoot({ schemasFile: true })
      const { up, co } = await differential(argv, root)
      expect(up.exitCode).toBe(1)
      expect(up.stdout).toBe('')
      expect(up.stderr).toContain('Error: ENOTDIR: not a directory, scandir')
      expectRelay(co, up)
    }, 30_000)
  }

  test('a successful schema which --all --json is still one document, the binary’s', async () => {
    const root = planningRoot()
    const { up, co } = await differential(['schema', 'which', '--all', '--json'], root)
    expect(up.exitCode).toBe(0)
    expect(co.exitCode, detail(co)).toBe(0)
    expect(JSON.parse(samePackage(co.stdout))).toEqual(JSON.parse(samePackage(up.stdout)))
    expect(co.stderr).toBe(up.stderr)
  }, 30_000)
})

// --- 2. every sibling reports what the binary reports (ledger 2.1) ---------------

describe('every disciplined passthrough with a --json form answers as the binary does (ledger 2.1)', () => {
  // [argv, what the binary answers it with]
  const rows: [string[], 'text' | 'document'][] = [
    // schema <sub>: a failure document, or commander's refusal of the argv
    [['schema', 'which', 'nope', '--json'], 'document'],
    [['schema', 'validate', 'nope', '--json'], 'document'],
    [['schema', 'fork', 'nope', '--json'], 'document'],
    [['schema', 'fork', '--json'], 'text'],
    [['schema', 'init', '--json'], 'text'],
    [['schema', 'which', '--json', '--bogus'], 'text'],
    // schemas, templates: commander's refusal; templates also fails in text after the parse
    [['schemas', '--json', '--bogus'], 'text'],
    [['schemas', '--json', 'x'], 'text'],
    [['templates', '--schema', 'nope', '--json'], 'text'],
    [['templates', '--json', '--', 'x'], 'text'],
    // show, instructions: a failure document
    [['show', 'nope', '--json'], 'document'],
    [['instructions', 'proposal', '--change', 'nope', '--json'], 'document'],
    // workset, store: a failure document, or commander's refusal of the argv
    [['workset', '--json'], 'document'],
    [['workset', 'create', '--json'], 'document'],
    [['workset', 'list', 'nope', '--json'], 'text'],
    [['workset', 'list', '--json', '--bogus'], 'text'],
    [['store', '--json'], 'document'],
    [['store', 'setup', '--json'], 'document'],
    [['store', 'list', 'nope', '--json'], 'text'],
    [['store', 'doctor', '--json', '--bogus'], 'text'],
    [['store', 'setup', 'x', '--store-path', '/x', '--json'], 'text'],
    // config list: commander's refusal
    [['config', 'list', '--json', 'x'], 'text'],
  ]
  for (const [argv, kind] of rows) {
    test(`${argv.join(' ')}: ${kind}`, async () => {
      const root = planningRoot()
      const { up, co } = await differential(argv, root)
      expect(up.exitCode).toBe(1)
      if (kind === 'text') {
        expect(up.stdout).toBe('')
        expect(up.stderr.length).toBeGreaterThan(0)
      } else {
        expect(JSON.parse(up.stdout)).toBeTypeOf('object')
      }
      if (argv.includes('--store-path')) {
        // The binary's redirect names bare `openspec`; cospec answers with its own.
        expect(co.exitCode, detail(co)).toBe(1)
        expect(co.stderr, detail(co)).not.toContain(WRAPPER_ERROR)
        expect(BARE_OPENSPEC.test(co.stdout + co.stderr), detail(co)).toBe(false)
        return
      }
      expectRelay(co, up)
    }, 30_000)
  }
})

// --- 3. answers cospec owns, named (ledger 2.1) ----------------------------------

// Each row below is an answer that differs from the binary's today, named with both exact
// outputs (design.md, "Existing differences, not changed here"). They are pinned so a change
// to either side is seen; none is a text failure the passthrough relays.
describe('answers cospec owns instead of relaying (ledger 2.1)', () => {
  // `show --json` with no item: cospec's documented `missing_item` document; the
  // binary's screen names bare `openspec` commands (owned by `cli-option-contract`).
  test('show --json with no item is cospec’s missing_item document', async () => {
    const root = planningRoot()
    const up = await oracle(['show', '--json'], root)
    const co = await runCospec(['show', '--json'], root)
    expect(up.exitCode).toBe(1)
    expect(up.stdout).toBe('')
    expect(up.stderr).toBe(
      'Nothing to show. Try one of:\n  openspec show <item>\n  openspec change show\n  openspec spec show\nOr run in an interactive terminal.\n',
    )
    expect(co.exitCode, detail(co)).toBe(1)
    expect(co.stderr).toBe('')
    expect(JSON.parse(co.stdout)).toEqual({
      status: [
        {
          severity: 'error',
          code: 'missing_item',
          message: 'an item name is required (cospec show <change-or-spec>)',
        },
      ],
    })
  }, 30_000)

  // `list`, `status`, `context`, `instructions` and `config` parse their argv in the command
  // table. The exit code and streams are the binary's (exit 1, nothing on stdout); the refusal
  // is the table parser's own sentence: prefixed `cospec <command>: ` where the binary prints
  // `error: `, and, for a missing `--change` value, with `<slug>` where the binary has `<id>`.
  const refusals: { argv: string[]; binary: string; cospec: string }[] = [
    {
      argv: ['list', '--json', 'x'],
      binary: "error: too many arguments for 'list'. Expected 0 arguments but got 1.\n",
      cospec: 'cospec list: too many arguments. Expected 0 arguments but got 1.\n',
    },
    {
      argv: ['context', '--json', 'x'],
      binary: "error: too many arguments for 'context'. Expected 0 arguments but got 1.\n",
      cospec: 'cospec context: too many arguments. Expected 0 arguments but got 1.\n',
    },
    {
      argv: ['list', '--json', '--bogus'],
      binary: "error: unknown option '--bogus'\n",
      cospec: "cospec list: unknown option '--bogus'\n",
    },
    {
      argv: ['status', '--json', '--bogus'],
      binary: "error: unknown option '--bogus'\n",
      cospec: "cospec status: unknown option '--bogus'\n",
    },
    {
      argv: ['context', '--json', '--code-workspace'],
      binary: "error: option '--code-workspace <path>' argument missing\n",
      cospec: "cospec context: option '--code-workspace <path>' argument missing\n",
    },
    {
      argv: ['status', '--json', '--change'],
      binary: "error: option '--change <id>' argument missing\n",
      cospec: "cospec status: option '--change <slug>' argument missing\n",
    },
    {
      argv: ['instructions', 'proposal', '--json', '--change'],
      binary: "error: option '--change <id>' argument missing\n",
      cospec: "cospec instructions: option '--change <slug>' argument missing\n",
    },
    {
      argv: ['instructions', '--json', '--bogus'],
      binary: "error: unknown option '--bogus'\n",
      cospec: "cospec instructions: unknown option '--bogus'\n",
    },
    {
      argv: ['workset', 'open', '--json'],
      binary: "error: missing required argument 'name'\n",
      cospec:
        "cospec workset open: missing required argument 'name'\ncospec workset open: usage — cospec workset open <name>\n",
    },
    {
      argv: ['workset', 'open'],
      binary: "error: missing required argument 'name'\n",
      cospec:
        "cospec workset open: missing required argument 'name'\ncospec workset open: usage — cospec workset open <name>\n",
    },
    {
      argv: ['list', '--json', '--sort'],
      binary: "error: option '--sort <order>' argument missing\n",
      cospec: "cospec list: option '--sort <order>' argument missing\n",
    },
    {
      argv: ['config', 'list', '--json', '--scope'],
      binary: "error: option '--scope <scope>' argument missing\n",
      cospec: "cospec config: option '--scope <scope>' argument missing\n",
    },
  ]
  for (const { argv, binary, cospec } of refusals) {
    test(`${argv.join(' ')}: refused by the table parser, exit and streams as the binary's`, async () => {
      const root = planningRoot()
      const { up, co } = await differential(argv, root)
      expect(up.exitCode).toBe(1)
      expect(up.stdout).toBe('')
      expect(up.stderr, detail(up)).toBe(binary)
      expect(co.exitCode, detail(co)).toBe(1)
      expect(co.stdout, detail(co)).toBe('')
      expect(co.stderr, detail(co)).toBe(cospec)
    }, 30_000)
  }

  // `status extra` is a positional change name to cospec (an unknown one, as a document), where
  // the binary refuses the argument in text.
  test('status --json extra: a positional change to cospec, an excess argument to the binary', async () => {
    const root = planningRoot()
    const { up, co } = await differential(['status', '--json', 'extra'], root)
    expect(up.exitCode).toBe(1)
    expect(up.stdout).toBe('')
    expect(up.stderr).toBe(
      "error: too many arguments for 'status'. Expected 0 arguments but got 1.\n",
    )
    expect(co.exitCode, detail(co)).toBe(1)
    expect(co.stderr).toBe('')
    expect(JSON.parse(co.stdout)).toEqual({
      status: [{ severity: 'error', code: 'change_error', message: "unknown change 'extra'" }],
    })
  }, 30_000)

  // An unknown change: cospec's own sentence, the binary's code and exit code.
  test('status --json --change nope: cospec’s own unknown-change message', async () => {
    const root = planningRoot()
    mkdirSync(join(root, 'openspec', 'changes', 'c1'), { recursive: true })
    writeFileSync(
      join(root, 'openspec', 'changes', 'c1', '.openspec.yaml'),
      'schema: spec-driven\n',
    )
    const { up, co } = await differential(['status', '--json', '--change', 'nope'], root)
    expect(up.exitCode).toBe(1)
    expect(JSON.parse(up.stdout)).toEqual({
      status: [
        {
          severity: 'error',
          code: 'change_error',
          message: "Change 'nope' not found. Available changes:\n  c1",
        },
      ],
    })
    expect(co.exitCode, detail(co)).toBe(1)
    expect(JSON.parse(co.stdout)).toEqual({
      status: [{ severity: 'error', code: 'change_error', message: "unknown change 'nope'" }],
    })
  }, 30_000)

  // `list --specs --all` in text: cospec's `cospec list: ` prefix where the binary prints `✖ Error: `;
  // the `--json` form is the binary's document byte for byte.
  test('list --specs --all: the text refusal is prefixed by cospec, the document is the binary’s', async () => {
    const root = planningRoot()
    const text = await differential(['list', '--specs', '--all'], root)
    expect(text.up.exitCode).toBe(1)
    expect(text.up.stdout).toBe('')
    expect(text.up.stderr).toBe(
      '✖ Error: --archived and --all can only be used when listing changes.\n',
    )
    expect(text.co.exitCode, detail(text.co)).toBe(1)
    expect(text.co.stderr).toBe(
      'cospec list: --archived and --all can only be used when listing changes.\n',
    )
    const json = await differential(['list', '--specs', '--all', '--json'], root)
    expect(json.co.exitCode, detail(json.co)).toBe(json.up.exitCode)
    expect(json.co.stdout).toBe(json.up.stdout)
  }, 30_000)

  // `--store` on `schema`/`templates`: the binary declares no such option and refuses it in
  // text; cospec spawns in the resolved root and answers a failed explicit selection with its
  // own document (`store-awareness`: "A failed explicit --store still fails templates and schema").
  for (const argv of [
    ['schema', 'which', 'spec-driven', '--json', '--store', 'nope'],
    ['templates', '--json', '--store', 'nope'],
  ]) {
    test(`${argv.join(' ')}: an unregistered store is cospec’s document, not the binary’s refusal`, async () => {
      const root = planningRoot()
      const { up, co } = await differential(argv, root)
      expect(up.exitCode).toBe(1)
      expect(up.stdout).toBe('')
      expect(up.stderr).toBe("error: unknown option '--store'\n")
      expect(co.exitCode, detail(co)).toBe(1)
      expect(co.stderr).toBe('')
      const status = (JSON.parse(co.stdout) as { status: { code: string }[] }).status
      expect(status[0]!.code).toBe('no_registered_stores')
    }, 30_000)
  }
})
