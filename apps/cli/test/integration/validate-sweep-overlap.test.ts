// A bulk validation asks OpenSpec for every change in one run (change `validate-changes-in-one-run`)
// and runs the living-spec sweep beside it (change `validate-all-overlaps-specs`). Every delegated
// `validate` run is answered by a stub on `Bun.spawn` that ends only when the test ends it, so the
// rows read which runs are made and which are in flight together, never a time.

import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { run } from '../../src/cli.ts'
import * as meta from '../../src/core/rules/meta.ts'
import { cleanupAll, mkTempRepo, writeFiles } from '../fixtures/support.ts'
import { fromBinPath } from '../fixtures/wrapped-argv.ts'

// `run` loads the command through a dynamic import; named so `bun test --changed` selects this file.
import '../../src/commands/validate.ts'

afterAll(cleanupAll)

const SPEC =
  '# cap\n\n## Purpose\n\nA capability the rows validate.\n\n## Requirements\n\n### Requirement: It works\n\nThe system SHALL work.\n\n#### Scenario: Works\n\n- **WHEN** used\n- **THEN** it works\n'

/**
 * A planning root with `changes` legacy changes `c1`, `c2`, ... and living specs `s1` and `s2`,
 * and `extra` files. OpenSpec validates every legacy change, and never one of schema `chore`.
 */
function repo(changes: number, extra: Record<string, string> = {}): string {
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
  writeFiles(dir, { ...files, ...extra })
  return dir
}

/** The files of a legacy change in the folder `name`. */
const legacy = (name: string): Record<string, string> => ({
  [`openspec/changes/${name}/.openspec.yaml`]: 'schema: spec-driven\ncreated: 2026-01-01\n',
})

interface Answer {
  stdout?: string
  stderr?: string
  exitCode: number
  /** The run itself fails with this, and gives no exit code. */
  fails?: Error
}

const CLEAN: Answer = { stdout: '{"items":[]}', exitCode: 0 }
const refusal = (reason: string): Answer => ({ stderr: `${reason}\n`, exitCode: 1 })
/** A failure document, which `validate` answers by asking for each item alone. */
const REFUSED: Answer = {
  stdout: '{"status":[{"severity":"error","code":"x","message":"no sweep"}]}',
  exitCode: 1,
}

type Finding = { level: string; path: string; message: string }

/** What the `--changes` run prints for `items`, `c1`, `c2`, ... each with its findings. */
const all = (items: Record<string, Finding[]>): Answer => ({
  stdout: JSON.stringify({
    items: Object.entries(items).map(([id, issues]) => ({
      id,
      type: 'change',
      valid: true,
      issues,
    })),
  }),
  exitCode: 0,
})
const TWO = all({ c1: [], c2: [] })

interface Bulk {
  /** What each delegated run validates (`c1`, `--changes`, `--specs`), in start order. */
  started: string[]
  /** The delegated runs' argvs, in the same order. */
  argvs: string[][]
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
  onStart: (what: string) => void = () => {},
): Promise<{ code: number; stdout: string; stderr: string; runs: Bulk }> {
  let peak = 0
  let ended = false
  const out = { stdout: '', stderr: '' }
  const runs: Bulk = {
    started: [],
    argvs: [],
    running: new Map(),
    peak: () => peak,
    ended: () => ended,
  }
  const original = { spawn: Bun.spawn, out: process.stdout.write, err: process.stderr.write }
  const concurrency = process.env.OPENSPEC_CONCURRENCY
  delete process.env.OPENSPEC_CONCURRENCY
  // @ts-expect-error: a test-only override of Bun.spawn's overloaded signature.
  Bun.spawn = (cmd: string[], opts: unknown) => {
    const args = fromBinPath(cmd).slice(2)
    if (args[0] !== 'validate') return original.spawn(cmd, opts as never)
    const what = args.includes('--type')
      ? args[args.indexOf('--type') - 1]!
      : args.find((arg) => arg === '--changes' || arg === '--specs')!
    const { promise, resolve } = Promise.withResolvers<Answer>()
    onStart(what)
    runs.started.push(what)
    runs.argvs.push(args)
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
      exited: promise.then((answer) => {
        if (answer.fails) throw answer.fails
        return answer.exitCode
      }),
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

/** Ends every run as it starts, each with what `answer` gives for it. */
const answering =
  (answer: (what: string) => Answer = () => CLEAN) =>
  async ({ running, ended }: Bulk): Promise<void> => {
    while (!ended()) {
      for (const [what, end] of running) end(answer(what))
      await Bun.sleep(1)
    }
  }

/** Runs `seen` as cospec's own check of each legacy change takes its name. */
function onCheck(seen: (id: string) => void) {
  const { nameKebabIssues } = meta
  return spyOn(meta, 'nameKebabIssues').mockImplementation((id) => {
    seen(id)
    return nameKebabIssues(id)
  })
}

describe('OpenSpec validates every change in one run', () => {
  for (const argv of [['--all'], [], ['--changes', '--specs']])
    test(`${['validate', ...argv].join(' ')}: one run for the changes, beside the specs' run`, async () => {
      const { code, stdout, stderr, runs } = await bulk(
        repo(3),
        [...argv, '--json'],
        async ({ started, running }) => {
          await until(() => started.length === 2)
          expect([...running.keys()]).toEqual(['--specs', '--changes'])
          // The last to be reported ends first: the report keeps its order.
          running.get('--specs')!(CLEAN)
          running.get('--changes')!(all({ c3: [], c1: [], c2: [] }))
        },
      )
      expect(stderr).toBe('')
      expect(ids(stdout)).toEqual(['c1', 'c2', 'c3', 's1', 's2'])
      expect(runs.started).toEqual(['--specs', '--changes'])
      expect(code).toBe(0)
    })

  test('each change gets its own findings, and a change OpenSpec is not asked for none', async () => {
    const finding = { level: 'ERROR', path: 'x/spec.md', message: 'a defect' }
    const { code, stdout, runs } = await bulk(
      repo(2, {
        'openspec/changes/a-chore/.openspec.yaml': 'schema: chore\ncreated: 2026-01-01\n',
      }),
      ['--changes', '--json'],
      answering(() => all({ 'a-chore': [finding], c1: [], c2: [finding] })),
    )
    const items = (JSON.parse(stdout) as { items: { id: string; issues: { message: string }[] }[] })
      .items
    const found = items.filter((item) => item.issues.some((i) => i.message === 'a defect'))
    expect(found.map((item) => item.id)).toEqual(['c2'])
    expect(runs.started).toEqual(['--changes'])
    expect(code).toBe(1)
  })

  test('one change to ask for is asked for alone, none is not asked for', async () => {
    const chore = {
      'openspec/changes/a-chore/.openspec.yaml': 'schema: chore\ncreated: 2026-01-01\n',
    }
    const one = await bulk(repo(1, chore), ['--all'], answering())
    expect(one.runs.started).toEqual(['--specs', 'c1'])
    const none = await bulk(repo(0, chore), ['--all'], answering())
    expect(none.runs.started).toEqual(['--specs'])
  })

  for (const [flags, bound] of [
    [[], '6'],
    [['--concurrency', '2'], '2'],
    [['--concurrency', 'abc'], '6'],
  ] as const)
    test(`${['validate', ...flags].join(' ')}: OpenSpec validates ${bound} changes at once`, async () => {
      const { runs } = await bulk(
        repo(2),
        [...flags],
        answering(() => TWO),
      )
      const argv = runs.argvs.find((args) => args.includes('--changes'))!
      expect(argv.slice(-3)).toEqual(['--changes', '--concurrency', bound])
      expect(runs.peak()).toBe(2)
    })

  test('the one run starts when a second change needs it, before the later checks', async () => {
    const events: string[] = []
    const spy = onCheck((id) => events.push(`check ${id}`))
    try {
      await bulk(repo(4), ['--changes'], answering(), (what) => events.push(`run ${what}`))
    } finally {
      spy.mockRestore()
    }
    expect(events.slice(0, 5)).toEqual([
      'check c1',
      'check c2',
      'run --changes',
      'check c3',
      'check c4',
    ])
  })

  test('a later check that throws leaves no run in flight', async () => {
    const spy = onCheck((id) => {
      if (id === 'c3') throw new TypeError('a defect in cospec')
    })
    try {
      const command = bulk(repo(3), ['--changes'], async ({ running, ended }) => {
        await until(() => running.size === 1)
        await settle()
        expect(ended()).toBe(false)
        running.get('--changes')?.(TWO)
      })
      await expect(command).rejects.toThrow('a defect in cospec')
    } finally {
      spy.mockRestore()
    }
  })

  test('--concurrency 1 runs the changes, then the specs', async () => {
    const { runs } = await bulk(repo(2), ['--all', '--concurrency', '1'], async ({ running }) => {
      await until(() => running.size > 0)
      await settle()
      running.get('--changes')?.(TWO)
    })
    expect(runs.started).toEqual(['--changes', '--specs'])
    expect(runs.peak()).toBe(1)
  })
})

describe('a change the one run does not answer for is asked for alone', () => {
  const thrown = { level: 'ERROR', path: 'file', message: 'EACCES: permission denied, scandir x' }
  // The validator's own `file` ERRORs: each is a finding, not a change it could not read past.
  const noDeltas = {
    level: 'ERROR',
    path: 'file',
    message: 'Change must have at least one delta. No deltas found. Ensure x',
  }
  const skipSpecsConflict = {
    level: 'ERROR',
    path: 'file',
    message: 'skip_specs is set in .openspec.yaml but spec files exist under specs/. Remove x',
  }
  const errno = Object.assign(new Error('spawn EAGAIN'), {
    code: 'EAGAIN',
    syscall: 'posix_spawn',
  })
  const rows: [string, Answer, string[]][] = [
    ['a refusal', REFUSED, ['c1', 'c2', 'c3']],
    ['a failure in text', refusal('Error: no'), ['c1', 'c2', 'c3']],
    ['a killed run', { stdout: '{"items":[', exitCode: 137 }, ['c1', 'c2', 'c3']],
    ['no report', { stdout: '{}', exitCode: 0 }, ['c1', 'c2', 'c3']],
    ['a spawn error', { fails: errno, exitCode: 1 }, ['c1', 'c2', 'c3']],
    ['a change it leaves out', all({ c1: [], c3: [] }), ['c2']],
    [
      'a change it could not read past',
      all({ c1: [skipSpecsConflict], c2: [thrown], c3: [noDeltas] }),
      ['c2'],
    ],
  ]
  for (const [what, answer, alone] of rows)
    test(`${what}: ${alone.join(', ')}, one at a time`, async () => {
      const { code, stdout, stderr, runs } = await bulk(
        repo(3),
        ['--changes', '--json'],
        answering((asked) => (asked === '--changes' ? answer : CLEAN)),
      )
      expect(runs.started).toEqual(['--changes', ...alone])
      expect(runs.peak()).toBe(1)
      expect(ids(stdout)).toEqual(['c1', 'c2', 'c3'])
      expect(stderr).toBe('')
      expect(code).toBe(what === 'a change it could not read past' ? 1 : 0)
    })

  test('an error that is no failure of the run is not taken for one', async () => {
    const asked: string[] = []
    const command = bulk(
      repo(2),
      ['--changes'],
      answering((what) => {
        asked.push(what)
        return { fails: new TypeError('a defect in cospec'), exitCode: 1 }
      }),
    )
    await expect(command).rejects.toThrow('a defect in cospec')
    expect(asked).toEqual(['--changes'])
  })

  test('a name OpenSpec refuses alone', async () => {
    const { runs } = await bulk(
      repo(2, { ...legacy('-dash'), ...legacy('back\\slash') }),
      ['--changes'],
      answering((asked) =>
        asked === '--changes' ? all({ '-dash': [], 'back\\slash': [], c1: [], c2: [] }) : CLEAN,
      ),
    )
    expect(runs.started).toEqual(['--changes', '-dash', 'back\\slash'])
  })

  test('every change, when OpenSpec cannot list the living specs', async () => {
    // Asked for one change it lists them first, and refuses; asked for all it does not.
    const dir = repo(2)
    mkdirSync(join(dir, 'openspec/specs/s3'))
    symlinkSync('spec.md', join(dir, 'openspec/specs/s3/spec.md'))
    const { runs } = await bulk(dir, ['--changes'], answering())
    expect(runs.started).toEqual(['c1', 'c2'])
  })

  test('beside a refused sweep: never more runs than the bound', async () => {
    const { runs } = await bulk(
      repo(2),
      ['--all', '--concurrency', '2'],
      async ({ running, ended }) => {
        while (!ended()) {
          await until(() => running.size === 2 || ended())
          await settle()
          for (const [what, end] of running) end(what.startsWith('--') ? REFUSED : CLEAN)
        }
      },
    )
    expect(runs.started.toSorted()).toEqual(['--changes', '--specs', 'c1', 'c2', 's1', 's2'])
    expect(runs.peak()).toBe(2)
  })
})

describe('a bulk validation that fails', () => {
  /** The one run for the changes and `c1`'s own both fail in text. */
  const failing = (what: string): Answer | undefined =>
    what === '--changes'
      ? refusal('Error: the changes failed')
      : what === 'c1'
        ? refusal('Error: the change failed')
        : undefined

  test("a change's failure is the answer, whatever the sweep's was", async () => {
    const { code, stdout, stderr, runs } = await bulk(
      repo(2),
      ['--all'],
      answering((what) => failing(what) ?? refusal('Error: the sweep failed')),
    )
    expect(runs.started).toEqual(['--specs', '--changes', 'c1'])
    expect(stderr).toBe('Error: the change failed\n')
    expect(stdout).toBe('')
    expect(code).toBe(1)
  })

  test("the sweep's failure is reported after the changes have been validated", async () => {
    const { code, stdout, stderr, runs } = await bulk(
      repo(2),
      ['--all'],
      async ({ running, ended }) => {
        await until(() => running.size === 2)
        running.get('--specs')?.(refusal('Error: the sweep failed'))
        await settle()
        expect(ended()).toBe(false)
        running.get('--changes')?.(TWO)
      },
    )
    expect(runs.started).toEqual(['--specs', '--changes'])
    expect(stderr).toBe('Error: the sweep failed\n')
    expect(stdout).toBe('')
    expect(code).toBe(1)
  })

  test("after a change's failure nothing starts, and the command waits for the sweep", async () => {
    const { stderr, runs } = await bulk(repo(3), ['--all'], async ({ running, ended }) => {
      await until(() => running.size === 2)
      running.get('--changes')?.(failing('--changes')!)
      await until(() => running.has('c1'))
      running.get('c1')?.(failing('c1')!)
      await settle()
      expect(ended()).toBe(false)
      // The sweep refuses, and no spec is then asked for alone.
      running.get('--specs')?.(REFUSED)
    })
    expect(runs.started).toEqual(['--specs', '--changes', 'c1'])
    expect(stderr).toBe('Error: the change failed\n')
  })

  test('at a bound of 1 a failed change costs no sweep', async () => {
    const { stderr, runs } = await bulk(
      repo(2),
      ['--all', '--concurrency', '1'],
      answering((what) => failing(what) ?? CLEAN),
    )
    expect(runs.started).toEqual(['--changes', 'c1'])
    expect(stderr).toBe('Error: the change failed\n')
  })
})
