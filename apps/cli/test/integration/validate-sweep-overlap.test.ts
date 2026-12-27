// A bulk validation runs the living-spec sweep beside the changes (change
// `validate-all-overlaps-specs`). Every delegated `validate` run is answered by a stub on
// `Bun.spawn` that ends only when the test ends it, so the rows read which runs are in flight
// together, never a time.

import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import { run } from '../../src/cli.ts'
import { cleanupAll, mkTempRepo, writeFiles } from '../fixtures/support.ts'
import { fromBinPath } from '../fixtures/wrapped-argv.ts'

afterAll(cleanupAll)

const SPEC =
  '# cap\n\n## Purpose\n\nA capability the rows validate.\n\n## Requirements\n\n### Requirement: It works\n\nThe system SHALL work.\n\n#### Scenario: Works\n\n- **WHEN** used\n- **THEN** it works\n'

/** A planning root with `changes` legacy changes `c1`, `c2`, ... and living specs `s1` and `s2`. */
function repo(changes: number): string {
  const dir = mkTempRepo()
  const files: Record<string, string> = {
    'openspec/config.yaml': 'schema: feat\n',
    'openspec/specs/s1/spec.md': SPEC,
    'openspec/specs/s2/spec.md': SPEC,
  }
  for (let n = 1; n <= changes; n++) {
    const change = join('openspec/changes', `c${n}`)
    files[join(change, '.openspec.yaml')] = 'schema: spec-driven\ncreated: 2026-01-01\n'
    files[join(change, 'proposal.md')] = '## Why\n\nA reason.\n\n## What Changes\n\n- x\n'
  }
  writeFiles(dir, files)
  return dir
}

interface Answer {
  stdout?: string
  stderr?: string
  exitCode: number
}

const CLEAN: Answer = { stdout: '{"items":[]}', exitCode: 0 }
const refusal = (reason: string): Answer => ({ stderr: `${reason}\n`, exitCode: 1 })
/** A failure document, which `validate` answers by asking for each item alone. */
const REFUSED: Answer = {
  stdout: '{"status":[{"severity":"error","code":"x","message":"no sweep"}]}',
  exitCode: 1,
}

interface Bulk {
  /** What each delegated run validates (`c1`, `--specs`), in start order. */
  started: string[]
  /** The runs in flight, by what they validate. */
  running: Map<string, (answer: Answer) => void>
  /** The most runs ever in flight at once. */
  peak(): number
  /** Whether the command has ended. */
  ended(): boolean
}

/**
 * Runs `cospec validate <argv>` in-process, `drive` ending its delegated runs. A row with no
 * `--concurrency` tests the default bound, so `OPENSPEC_CONCURRENCY` from the shell is removed.
 */
async function bulk(
  dir: string,
  argv: string[],
  drive: (runs: Bulk) => Promise<void>,
): Promise<{ code: number; stdout: string; stderr: string; runs: Bulk }> {
  let peak = 0
  let ended = false
  const out = { stdout: '', stderr: '' }
  const runs: Bulk = { started: [], running: new Map(), peak: () => peak, ended: () => ended }
  const original = { spawn: Bun.spawn, out: process.stdout.write, err: process.stderr.write }
  const concurrency = process.env.OPENSPEC_CONCURRENCY
  delete process.env.OPENSPEC_CONCURRENCY
  // @ts-expect-error: a test-only override of Bun.spawn's overloaded signature.
  Bun.spawn = (cmd: string[], opts: unknown) => {
    const args = fromBinPath(cmd).slice(2)
    if (args[0] !== 'validate') return original.spawn(cmd, opts as never)
    const what = args.includes('--specs') ? '--specs' : args[args.indexOf('--type') - 1]!
    const { promise, resolve } = Promise.withResolvers<Answer>()
    runs.started.push(what)
    runs.running.set(what, (answer) => {
      runs.running.delete(what)
      resolve(answer)
    })
    peak = Math.max(peak, runs.running.size)
    const stream = (key: 'stdout' | 'stderr') =>
      new ReadableStream({
        async start(controller) {
          controller.enqueue(new TextEncoder().encode((await promise)[key] ?? ''))
          controller.close()
        },
      })
    return {
      stdout: stream('stdout'),
      stderr: stream('stderr'),
      exited: promise.then((answer) => answer.exitCode),
    } as never
  }
  const capture = (key: 'stdout' | 'stderr') =>
    ((chunk: unknown) => {
      out[key] += String(chunk)
      return true
    }) as typeof process.stdout.write
  process.stdout.write = capture('stdout')
  process.stderr.write = capture('stderr')
  try {
    const command = run(['validate', '--cwd', dir, ...argv]).finally(() => {
      ended = true
    })
    // A row reads the failure from `command` below.
    command.catch(() => {})
    try {
      await drive(runs)
    } finally {
      // Whatever the row left in flight, and what the command starts after it.
      while (!ended) {
        for (const end of runs.running.values()) end(CLEAN)
        await Bun.sleep(1)
      }
    }
    return { code: await command, ...out, runs }
  } finally {
    Bun.spawn = original.spawn
    process.stdout.write = original.out
    process.stderr.write = original.err
    if (concurrency !== undefined) process.env.OPENSPEC_CONCURRENCY = concurrency
  }
}

/** Waits until `ready`, or gives up and leaves the row's assertion to say what is missing. */
async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 5000 && !ready(); i++) await Bun.sleep(1)
}

/** Lets the command run on until it waits for a run the test holds. */
const settle = (): Promise<void> => Bun.sleep(50)

const ids = (stdout: string): string[] =>
  (JSON.parse(stdout) as { items: { id: string }[] }).items.map((item) => item.id)

describe('the living-spec sweep runs beside the changes', () => {
  for (const argv of [['--all'], [], ['--changes', '--specs']])
    test(`${['validate', ...argv].join(' ')}: the sweep starts before a change has ended`, async () => {
      const { code, stdout, stderr, runs } = await bulk(
        repo(2),
        [...argv, '--json'],
        async ({ started, running }) => {
          await until(() => started.length === 3)
          expect([...running.keys()].toSorted()).toEqual(['--specs', 'c1', 'c2'])
          // The last to be reported ends first: the report keeps its order.
          for (const what of ['--specs', 'c2', 'c1']) running.get(what)!(CLEAN)
        },
      )
      expect(stderr).toBe('')
      expect(ids(stdout)).toEqual(['c1', 'c2', 's1', 's2'])
      expect(runs.started).toHaveLength(3)
      expect(code).toBe(0)
    })

  test('--concurrency 2 bounds the sweep and the changes together', async () => {
    const { runs } = await bulk(
      repo(3),
      ['--all', '--concurrency', '2'],
      async ({ started, running, ended }) => {
        while (!ended()) {
          await until(() => running.size === 2 || started.length === 4 || ended())
          await settle()
          running.values().next().value?.(CLEAN)
        }
      },
    )
    expect(runs.started.toSorted()).toEqual(['--specs', 'c1', 'c2', 'c3'])
    expect(runs.peak()).toBe(2)
  })

  test('the sweep does not wait for the changes to be under way', async () => {
    await bulk(repo(3), ['--all', '--concurrency', '2'], async ({ started, running }) => {
      await until(() => started.length === 2)
      expect([...running.keys()].toSorted()).toEqual(['--specs', 'c1'])
    })
  })

  test('--concurrency 1 runs the changes in order, then the sweep', async () => {
    const { runs } = await bulk(repo(2), ['--all', '--concurrency', '1'], async () => {})
    expect(runs.started).toEqual(['c1', 'c2', '--specs'])
    expect(runs.peak()).toBe(1)
  })

  test('a refused sweep asks for each spec in the one slot it holds', async () => {
    const { runs } = await bulk(
      repo(3),
      ['--all', '--concurrency', '2'],
      async ({ started, running, ended }) => {
        while (!ended()) {
          await until(() => running.size === 2 || started.length === 6 || ended())
          await settle()
          for (const [what, end] of running) {
            end(what === '--specs' ? REFUSED : CLEAN)
            break
          }
        }
      },
    )
    expect(runs.started.toSorted()).toEqual(['--specs', 'c1', 'c2', 'c3', 's1', 's2'])
    expect(runs.peak()).toBe(2)
  })
})

describe('a bulk validation that fails', () => {
  test("a change's failure is the answer, whatever the sweep's was", async () => {
    const { code, stdout, stderr, runs } = await bulk(
      repo(1),
      ['--all'],
      async ({ started, running }) => {
        await until(() => started.length === 2)
        running.get('--specs')?.(refusal('Error: the sweep failed'))
        await settle()
        running.get('c1')!(refusal('Error: the change failed'))
      },
    )
    // Without the sweep's run there is no second failure for the change's to win over.
    expect(runs.started).toEqual(['--specs', 'c1'])
    expect(stderr).toBe('Error: the change failed\n')
    expect(stdout).toBe('')
    expect(code).toBe(1)
  })

  test("the sweep's failure is reported after every change has run", async () => {
    const { code, stdout, stderr, runs } = await bulk(
      repo(3),
      ['--all', '--concurrency', '2'],
      async ({ started, running, ended }) => {
        while (!ended()) {
          await until(() => running.size === 2 || started.length === 4 || ended())
          for (const [what, end] of running)
            end(what === '--specs' ? refusal('Error: the sweep failed') : CLEAN)
        }
      },
    )
    expect(runs.started.toSorted()).toEqual(['--specs', 'c1', 'c2', 'c3'])
    expect(stderr).toBe('Error: the sweep failed\n')
    expect(stdout).toBe('')
    expect(code).toBe(1)
  })

  test("after a change's failure a refused sweep asks for no further spec", async () => {
    const { stderr, runs } = await bulk(
      repo(2),
      ['--all', '--concurrency', '2'],
      async ({ started, running }) => {
        await until(() => started.length === 2)
        running.get('--specs')?.(REFUSED)
        await until(() => started.length === 3)
        running.get('c1')!(refusal('Error: the change failed'))
        await settle()
        running.get('s1')!(CLEAN)
      },
    )
    expect(runs.started).toEqual(['--specs', 'c1', 's1'])
    expect(stderr).toBe('Error: the change failed\n')
  })

  test("after a change's failure nothing starts, and the command waits for what runs", async () => {
    const { stderr, runs } = await bulk(
      repo(4),
      ['--all', '--concurrency', '2'],
      async ({ started, running, ended }) => {
        await until(() => started.length === 2)
        running.get('c1')!(refusal('Error: the change failed'))
        await settle()
        expect(ended()).toBe(false)
      },
    )
    expect(runs.started).toHaveLength(2)
    expect(stderr).toBe('Error: the change failed\n')
  })
})
