// Callers that read a `--json` passthrough's answer after a failure (change
// `schema-which-missing-name`, ledger 2.2). `passthroughOpenspec` now returns a
// failure the binary answered in text (non-zero exit, nothing on stdout, a
// reason on stderr) instead of throwing, so each caller that used to catch the
// throw — or never saw it — relays the reason instead of indexing into an empty
// stdout. The real binary has no such non-parse failure for these commands, so
// the wrapped call is answered by a stub on `Bun.spawn` (everything else runs
// the real binary), in-process.

import { afterAll, describe, expect, test } from 'bun:test'
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { run } from '../../src/cli.ts'
import { COSPEC_TYPES } from '../../src/core/change.ts'
import { cleanupAll, mkTempRepo, REPO_ROOT } from '../fixtures/support.ts'
import { fromBinPath } from '../fixtures/wrapped-argv.ts'

afterAll(cleanupAll)

const REASON = 'Error: the binary refused in plain text'

function planningRepo(): string {
  const dir = mkTempRepo()
  mkdirSync(join(dir, 'openspec', 'changes', 'archive'), { recursive: true })
  mkdirSync(join(dir, 'openspec', 'specs'), { recursive: true })
  writeFileSync(join(dir, 'openspec', 'config.yaml'), 'schema: feat\n')
  return dir
}

/** A planning root holding change `c1` on the binary's own `spec-driven` schema (a legacy change to cospec). */
function legacyChangeRepo(): string {
  const dir = planningRepo()
  const change = join(dir, 'openspec', 'changes', 'c1')
  mkdirSync(change, { recursive: true })
  writeFileSync(join(change, '.openspec.yaml'), 'schema: spec-driven\ncreated: 2026-01-01\n')
  writeFileSync(join(change, 'proposal.md'), '## Why\n\nA reason.\n\n## What Changes\n\n- x\n')
  const spec = join(dir, 'openspec', 'specs', 'cap')
  mkdirSync(spec, { recursive: true })
  writeFileSync(
    join(spec, 'spec.md'),
    '# cap\n\n## Purpose\n\nA capability.\n\n## Requirements\n\n### Requirement: It works\n\nThe system SHALL work.\n\n#### Scenario: Works\n\n- **WHEN** used\n- **THEN** it works\n',
  )
  return dir
}

/** A planning root with every cospec type installed as a project schema, as `cospec init` leaves it. */
function cospecRepo(): string {
  const dir = planningRepo()
  for (const type of COSPEC_TYPES)
    cpSync(join(REPO_ROOT, 'openspec/schemas', type), join(dir, 'openspec/schemas', type), {
      recursive: true,
    })
  return dir
}

/**
 * A cospec planning root holding spec-bearing change `c1` of type `fix` (a proposal and a delta
 * spec), the shape `validateChange` delegates to the binary for, which `apply` reaches only on a
 * cospec-typed change (a legacy one goes to the binary's own instructions first).
 */
function cospecChangeRepo(): string {
  const dir = cospecRepo()
  const change = join(dir, 'openspec', 'changes', 'c1')
  mkdirSync(join(change, 'specs', 'cap'), { recursive: true })
  writeFileSync(
    join(change, '.openspec.yaml'),
    'schema: fix\ncreated: 2026-01-01\nx-cospec-schema-version: 2\n',
  )
  writeFileSync(join(change, 'proposal.md'), '## Why\n\nA reason.\n\n## What Changes\n\n- x\n')
  writeFileSync(
    join(change, 'specs', 'cap', 'spec.md'),
    '## ADDED Requirements\n\n### Requirement: It works\n\nThe system SHALL work.\n\n#### Scenario: Works\n\n- **WHEN** used\n- **THEN** it works\n',
  )
  return dir
}

/** What a stubbed wrapped call prints and exits with. */
interface Answer {
  stdout?: string
  stderr?: string
  exitCode: number
}

/**
 * `cospec <argv>` in-process, the wrapped call whose argv starts with `command` answered
 * in text (exit 1, `reason` on stderr, nothing on stdout), everything else spawned for real.
 */
function withTextFailure(
  command: string[],
  argv: string[],
  reason: string = REASON,
): Promise<{ code: number; stdout: string; stderr: string; stubbed: number }> {
  return withAnswers(
    (args) =>
      command.every((token, i) => args[i] === token)
        ? { stderr: `${reason}\n`, exitCode: 1 }
        : undefined,
    argv,
  )
}

/** `cospec <argv>` in-process, each wrapped call `answer` returns an answer for stubbed, the rest spawned for real. */
async function withAnswers(
  answer: (args: string[]) => Answer | undefined,
  argv: string[],
): Promise<{ code: number; stdout: string; stderr: string; stubbed: number }> {
  let stubbed = 0
  let stdout = ''
  let stderr = ''
  const originalSpawn = Bun.spawn
  const originalOut = process.stdout.write
  const originalErr = process.stderr.write
  // @ts-expect-error — test-only override of Bun.spawn's overloaded signature.
  Bun.spawn = (cmd: string[], opts: unknown) => {
    const args = fromBinPath(cmd).slice(2)
    const stub = answer(args)
    if (stub !== undefined) {
      stubbed++
      return {
        stdout: new Response(stub.stdout ?? '').body,
        stderr: new Response(stub.stderr ?? '').body,
        exited: Promise.resolve(stub.exitCode),
      } as never
    }
    return originalSpawn(cmd, opts as never)
  }
  process.stdout.write = ((chunk: unknown) => {
    stdout += String(chunk)
    return true
  }) as typeof process.stdout.write
  process.stderr.write = ((chunk: unknown) => {
    stderr += String(chunk)
    return true
  }) as typeof process.stderr.write
  try {
    const code = await run(argv)
    return { code, stdout, stderr, stubbed }
  } finally {
    Bun.spawn = originalSpawn
    process.stdout.write = originalOut
    process.stderr.write = originalErr
  }
}

describe('a failure the binary answers in text is relayed by every caller of the passthrough', () => {
  for (const sub of [
    ['list'],
    ['ls'],
    ['doctor'],
    ['setup', 'x'],
    ['register', 'x'],
    ['unregister', 'x'],
    ['remove', 'x'],
  ]) {
    test(`store ${sub.join(' ')} --json`, async () => {
      const dir = planningRepo()
      // `ls` is spelled `list` on the wrapped call.
      const wrapped = sub[0] === 'ls' ? 'list' : sub[0]!
      const out = await withTextFailure(
        ['store', wrapped],
        ['store', ...sub, '--json', '--cwd', dir],
      )
      expect(out.stubbed).toBe(1)
      expect(out.code).toBe(1)
      expect(out.stdout).toBe('')
      expect(out.stderr).toBe(`${REASON}\n`)
    }, 30_000)
  }

  for (const json of [true, false]) {
    test(`instructions proposal${json ? ' --json' : ''}`, async () => {
      const dir = planningRepo()
      const out = await withTextFailure(
        ['instructions'],
        ['instructions', 'proposal', '--change', 'x', ...(json ? ['--json'] : []), '--cwd', dir],
      )
      expect(out.stubbed).toBeGreaterThan(0)
      expect(out.code).toBe(1)
      expect(out.stdout).toBe('')
      expect(out.stderr).toBe(`${REASON}\n`)
    }, 30_000)
  }

  for (const json of [true, false]) {
    test(`list --specs${json ? ' --json' : ''}`, async () => {
      const dir = planningRepo()
      const out = await withTextFailure(
        ['list'],
        ['list', '--specs', ...(json ? ['--json'] : []), '--cwd', dir],
      )
      expect(out.stubbed).toBe(1)
      expect(out.code).toBe(1)
      expect(out.stdout).toBe('')
      expect(out.stderr).toBe(`${REASON}\n`)
    }, 30_000)
  }

  test('context --json', async () => {
    const dir = planningRepo()
    const out = await withTextFailure(['context'], ['context', '--json', '--cwd', dir])
    expect(out.stubbed).toBeGreaterThan(0)
    expect(out.code).toBe(1)
    expect(out.stdout).toBe('')
    expect(out.stderr).toBe(`${REASON}\n`)
  }, 30_000)

  for (const argv of [
    ['schemas', '--json'],
    ['show', 'x', '--json'],
    ['templates', '--json'],
    ['config', 'list', '--json'],
  ]) {
    test(
      argv.join(' '),
      async () => {
        const dir = planningRepo()
        const out = await withTextFailure([argv[0]!], [...argv, '--cwd', dir])
        expect(out.stubbed).toBeGreaterThan(0)
        expect(out.code).toBe(1)
        expect(out.stdout).toBe('')
        expect(out.stderr).toBe(`${REASON}\n`)
      },
      30_000,
    )
  }
})

// --- the delegated reads (status, list, view, validate, apply, doctor, workset) --

/** One row: the wrapped call to answer in text, the cospec argv, and the root it runs in. */
interface Row {
  name: string
  wrapped: string[]
  argv: string[]
  repo?: () => string
}

function expectRelayed(
  out: { code: number; stdout: string; stderr: string; stubbed: number },
  name: string,
): void {
  expect(out.stubbed, name).toBeGreaterThan(0)
  expect(out.code, name).toBe(1)
  expect(out.stdout, name).toBe('')
  expect(out.stderr, name).toBe(`${REASON}\n`)
}

describe('the delegated reads relay a failure the binary answers in text', () => {
  const rows: Row[] = [
    { name: 'list --json', wrapped: ['list'], argv: ['list', '--json'] },
    { name: 'list', wrapped: ['list'], argv: ['list'] },
    { name: 'list --all --json', wrapped: ['list'], argv: ['list', '--all', '--json'] },
    {
      name: 'status --change c1 --json',
      wrapped: ['status'],
      argv: ['status', '--change', 'c1', '--json'],
      repo: legacyChangeRepo,
    },
    {
      name: 'status --change c1',
      wrapped: ['status'],
      argv: ['status', '--change', 'c1'],
      repo: legacyChangeRepo,
    },
    {
      name: 'status --json (the one active change)',
      wrapped: ['status'],
      argv: ['status', '--json'],
      repo: legacyChangeRepo,
    },
    {
      name: 'status --all --json',
      wrapped: ['status'],
      argv: ['status', '--all', '--json'],
      repo: legacyChangeRepo,
    },
    {
      name: 'status --all',
      wrapped: ['status'],
      argv: ['status', '--all'],
      repo: legacyChangeRepo,
    },
    {
      name: 'view (the untyped-schema status sweep)',
      wrapped: ['status'],
      argv: ['view'],
      repo: legacyChangeRepo,
    },
    { name: 'view (the spec listing)', wrapped: ['list'], argv: ['view'], repo: legacyChangeRepo },
    {
      name: 'validate c1 --json (delegated change validation)',
      wrapped: ['validate'],
      argv: ['validate', 'c1', '--json'],
      repo: legacyChangeRepo,
    },
    {
      name: 'validate --all --json',
      wrapped: ['validate'],
      argv: ['validate', '--all', '--json'],
      repo: legacyChangeRepo,
    },
    {
      name: 'validate --specs --json',
      wrapped: ['validate'],
      argv: ['validate', '--specs', '--json'],
      repo: legacyChangeRepo,
    },
    {
      name: 'archive c1 (its revalidation delegates the change)',
      wrapped: ['validate'],
      argv: ['archive', 'c1'],
      repo: legacyChangeRepo,
    },
    {
      name: 'archive c1 --json',
      wrapped: ['validate'],
      argv: ['archive', 'c1', '--json'],
      repo: legacyChangeRepo,
    },
    {
      name: 'sync-specs c1 (its revalidation delegates the change)',
      wrapped: ['validate'],
      argv: ['sync-specs', 'c1'],
      repo: legacyChangeRepo,
    },
    {
      name: 'apply c1 (a cospec change: the fast validation delegates it)',
      wrapped: ['validate'],
      argv: ['apply', 'c1'],
      repo: cospecChangeRepo,
    },
    {
      name: 'apply c1 --json (a cospec change: the fast validation delegates it)',
      wrapped: ['validate'],
      argv: ['apply', 'c1', '--json'],
      repo: cospecChangeRepo,
    },
    {
      name: 'validate --archived --json',
      wrapped: ['validate'],
      argv: ['validate', '--archived', '--json'],
    },
    { name: 'validate --archived', wrapped: ['validate'], argv: ['validate', '--archived'] },
    {
      name: 'apply c1 --json (a legacy change: the binary writes the instructions)',
      wrapped: ['instructions'],
      argv: ['apply', 'c1', '--json'],
      repo: legacyChangeRepo,
    },
    {
      name: 'apply c1',
      wrapped: ['instructions'],
      argv: ['apply', 'c1'],
      repo: legacyChangeRepo,
    },
    {
      name: 'instructions proposal --change c1 (the schema-source probe)',
      wrapped: ['schema', 'which'],
      argv: ['instructions', 'proposal', '--change', 'c1'],
      repo: legacyChangeRepo,
    },
    {
      name: 'a --store selection (the store registry read)',
      wrapped: ['store', 'ls'],
      argv: ['list', '--json', '--store', 's1'],
    },
    { name: 'context', wrapped: ['context'], argv: ['context'] },
    {
      name: 'context --code-workspace w.code-workspace',
      wrapped: ['context'],
      argv: ['context', '--code-workspace', 'w.code-workspace'],
    },
    {
      name: 'workset list --json',
      wrapped: ['workset', 'list'],
      argv: ['workset', 'list', '--json'],
    },
    { name: 'workset list', wrapped: ['workset', 'list'], argv: ['workset', 'list'] },
    {
      name: 'workset open x --json',
      wrapped: ['workset', 'open'],
      argv: ['workset', 'open', 'x', '--json'],
    },
    { name: 'workset open x', wrapped: ['workset', 'open'], argv: ['workset', 'open', 'x'] },
  ]
  for (const row of rows) {
    test(
      row.name,
      async () => {
        const dir = (row.repo ?? planningRepo)()
        const out = await withTextFailure(row.wrapped, [...row.argv, '--cwd', dir])
        expectRelayed(out, row.name)
      },
      30_000,
    )
  }

  // The three signals cannot tell a refusal from a crash: an uncaught exception's stack trace is
  // relayed as the binary printed it, exit 1, nothing on stdout.
  test('a crash on stderr with nothing on stdout is relayed like any text failure', async () => {
    const stack =
      "TypeError: Cannot read properties of undefined (reading 'path')\n    at x (y.js:1:2)"
    const dir = legacyChangeRepo()
    const out = await withTextFailure(
      ['status'],
      ['status', '--change', 'c1', '--json', '--cwd', dir],
      stack,
    )
    expect(out.code).toBe(1)
    expect(out.stdout).toBe('')
    expect(out.stderr).toBe(`${stack}\n`)
  }, 30_000)

  // The registry read a store mutation's post-condition makes after the mutation succeeded.
  test('a store registry read that fails in text after a successful unregister is relayed', async () => {
    const dir = planningRepo()
    const out = await withAnswers(
      (args) => {
        if (args[0] === 'store' && args[1] === 'unregister')
          return { stdout: JSON.stringify({ store: { id: 'x' }, status: [] }), exitCode: 0 }
        if (args[0] === 'store' && args[1] === 'ls') return { stderr: `${REASON}\n`, exitCode: 1 }
        return undefined
      },
      ['store', 'unregister', 'x', '--json', '--cwd', dir],
    )
    expectRelayed(out, 'store unregister, then store ls')
  }, 30_000)

  // `new`'s wrapped call is relayed like every other `--json` caller's when the binary answers in
  // text; the refusals `new` owns (below) and a refusal the binary answers with a document stay
  // cospec's own.
  for (const json of [true, false]) {
    test(`new fix a-fix${json ? ' --json' : ''} relays the binary's text answer`, async () => {
      const dir = cospecRepo()
      const out = await withTextFailure(
        ['new', 'change'],
        ['new', 'fix', 'a-fix', ...(json ? ['--json'] : []), '--cwd', dir],
      )
      expectRelayed(out, `new fix a-fix${json ? ' --json' : ''}`)
    }, 30_000)

    test(`new fix a-fix${json ? ' --json' : ''}: a refusal the binary answers with a document stays cospec's refusal`, async () => {
      const dir = cospecRepo()
      const doc = JSON.stringify({ status: [{ severity: 'error', code: 'x', message: REASON }] })
      const out = await withAnswers(
        (args) =>
          args[0] === 'new' && args[1] === 'change' ? { stdout: doc, exitCode: 1 } : undefined,
        ['new', 'fix', 'a-fix', ...(json ? ['--json'] : []), '--cwd', dir],
      )
      expect(out.stubbed).toBeGreaterThan(0)
      expect(out.code).toBe(1)
      expect(`${out.stdout}${out.stderr}`).toContain(REASON)
      expect(`${out.stdout}${out.stderr}`).toContain(json ? '"error"' : 'cospec new')
    }, 30_000)
  }

  // cospec's own refusal of a slug is not the binary's: it never reaches the wrapped call.
  test('new fix Bad_Slug is cospec’s own refusal and spawns nothing', async () => {
    const dir = cospecRepo()
    const out = await withTextFailure(['new', 'change'], ['new', 'fix', 'Bad_Slug', '--cwd', dir])
    expect(out.stubbed).toBe(0)
    expect(out.code).toBe(1)
    expect(out.stderr).toContain('invalid slug')
  }, 30_000)

  // `__complete` is silent on every failure by contract: nothing on either stream.
  for (const [source, wrapped] of [
    ['changes', ['list']],
    ['specs', ['list']],
    ['schemas', ['schemas']],
  ] as const) {
    test(`__complete ${source} stays silent`, async () => {
      const dir = planningRepo()
      const out = await withTextFailure([...wrapped], ['__complete', source, '--cwd', dir])
      expect(out.stubbed).toBeGreaterThan(0)
      expect(out.code).toBe(1)
      expect(out.stdout).toBe('')
      expect(out.stderr).toBe('')
    }, 30_000)
  }
})
