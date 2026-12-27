// `cospec apply` asks for its instructions while it validates. `run` is called in-process with
// `Bun.spawn` wrapped to log each wrapped run's start and end: every claim is about which runs
// are made and in what order, never about time.

import { afterAll, describe, expect, mock, spyOn, test } from 'bun:test'
import { cpSync } from 'node:fs'
import { join } from 'node:path'

import { run } from '../../src/cli.ts'
import { cleanupAll, mkTempRepo, REPO_ROOT, writeFiles } from '../fixtures/support.ts'
import { fromBinPath } from '../fixtures/wrapped-argv.ts'

// `run` loads the command through a dynamic import; named so `bun test --changed` selects this file.
import '../../src/commands/apply.ts'

afterAll(cleanupAll)
const CHANGE = 'openspec/changes/c1'

const delta = (heading: string, name: string, ...scenarios: string[]): string =>
  `## ${heading}\n\n### Requirement: ${name}\n\nThe system SHALL work.\n\n${scenarios
    .map((s) => `#### Scenario: ${s}\n\n- **WHEN** used\n- **THEN** it works\n`)
    .join('\n')}`

const blockers = (hard = 'None.'): string =>
  `# Dependencies\n\n## Blocked by\n\n${hard}\n\n## Soft-blocked by\n\nNone.\n`

/** A planning root holding change `c1` of `type`, with `files` written over its artifacts. */
function repo(type: 'fix' | 'ci', files: Record<string, string> = {}): string {
  const dir = mkTempRepo()
  const schema = join('openspec/schemas', type)
  cpSync(join(REPO_ROOT, schema), join(dir, schema), { recursive: true })
  writeFiles(dir, {
    'openspec/config.yaml': `schema: ${type}\n`,
    'openspec/specs/cap/spec.md': `# cap\n\n## Purpose\n\nA capability the change adds to.\n\n${delta('Requirements', 'It works', 'Works', 'Still works')}`,
    'openspec/changes/archive/.gitkeep': '',
    'openspec/changes/other/.openspec.yaml': 'schema: chore\ncreated: 2026-01-01\n',
    [`${CHANGE}/.openspec.yaml`]: `schema: ${type}\ncreated: 2026-01-01\nx-cospec-schema-version: 2\n`,
    [`${CHANGE}/proposal.md`]:
      '# c1\n\n## Why\n\nThe capability fails for its users today, and nothing they can do works around it.\n\n## What Changes\n\n- Make it work.\n\n## Capabilities\n\n### Modified Capabilities\n\n- cap\n\n## Impact\n\n- One capability.\n\n## Surfaces\n\n- [ ] interactive\n- [ ] deploy\n- [ ] integration\n- [ ] agent-behavior\n',
    [`${CHANGE}/blocking-changes.md`]: blockers(),
    [`${CHANGE}/tasks.md`]: '## 1. Work\n\n- [ ] 1.1 Make it work\n',
    [`${CHANGE}/verification.md`]:
      '## 1. It works [critical]\n\n- [ ] 1.1 @regression fails before, passes after -> it works\n',
    ...(type === 'fix' && {
      [`${CHANGE}/specs/cap/spec.md`]: delta('ADDED Requirements', 'It also works', 'Also works'),
    }),
    ...files,
  })
  return dir
}

/** What a stubbed `instructions apply` run prints and exits with. */
type Reply = { stdout?: string; stderr?: string; exitCode: number }

/** `cospec <argv>` in-process. Every wrapped run is real, except `instructions` given `reply`. */
async function cospecRun(argv: string[], reply?: () => Reply) {
  const out = { code: -1, stdout: '', stderr: '', log: [] as string[], argvs: [] as string[] }
  const { spawn } = Bun
  spyOn(Bun, 'spawn').mockImplementation(((cmd: string[], opts: never) => {
    const args = fromBinPath(cmd).slice(2)
    out.argvs.push(args.join(' '))
    out.log.push(`start ${args[0]}`)
    const stub = args[0] === 'instructions' ? reply?.() : undefined
    const child = stub
      ? {
          stdout: new Response(stub.stdout ?? '').body!,
          stderr: new Response(stub.stderr ?? '').body!,
          exited: Promise.resolve(stub.exitCode),
        }
      : spawn(cmd, opts)
    void child.exited.then(() => out.log.push(`end ${args[0]}`))
    return child
  }) as never)
  for (const name of ['stdout', 'stderr'] as const)
    spyOn(process[name], 'write').mockImplementation((chunk) => !!(out[name] += String(chunk)))
  try {
    out.code = await run([...argv, '--no-color'])
    // A rejection nobody awaits fails the test, once the next macrotask has run.
    await new Promise((resolve) => setImmediate(resolve))
    return out
  } finally {
    mock.restore()
  }
}

const apply = (dir: string): string[] => ['apply', 'c1', '--cwd', dir]
const starts = (log: string[]): string[] => log.filter((line) => line.startsWith('start '))

/** Both runs were under way at once, and there were no others. */
function expectOverlap(log: string[]): void {
  expect(log.slice(0, 2)).toEqual(['start validate', 'start instructions'])
  expect(log.slice(2).toSorted()).toEqual(['end instructions', 'end validate'])
}

describe('a clear gate asks for the instructions while it validates', () => {
  for (const flags of [[], ['--json']]) {
    test(
      flags[0] ?? 'text',
      async () => {
        const out = await cospecRun([...apply(repo('fix')), ...flags])
        expect(out.code).toBe(0)
        expect(out.stdout).toContain(flags.length > 0 ? '"state": "clear"' : 'apply gate: clear')
        expectOverlap(out.log)
      },
      30_000,
    )
  }

  test('--store', async () => {
    const dir = repo('fix', { '.openspec-store/store.yaml': 'version: 1\nid: s1\n' })
    const data = mkTempRepo()
    writeFiles(data, {
      'openspec/stores/registry.yaml': `version: 1\nstores:\n  s1:\n    backend:\n      type: git\n      local_path: ${dir}\n`,
    })
    const previous = process.env.XDG_DATA_HOME
    process.env.XDG_DATA_HOME = data
    try {
      const out = await cospecRun(['apply', 'c1', '--store', 's1', '--cwd', mkTempRepo()])
      expect(out.code).toBe(0)
      // The registry read that selects the store is over before either.
      expect(out.log.slice(0, 2)).toEqual(['start store', 'end store'])
      expectOverlap(out.log.slice(2))
      for (const args of out.argvs.slice(1)) expect(args).toContain('--store s1')
    } finally {
      if (previous === undefined) delete process.env.XDG_DATA_HOME
      else process.env.XDG_DATA_HOME = previous
    }
  }, 30_000)
})

test('a rewrite of blocking-changes.md asks again and prints the second answer', async () => {
  const stale = blockers('- [x] `other` - done by hand')
  const dir = repo('fix', { [`${CHANGE}/blocking-changes.md`]: stale })
  let asked = 0
  const out = await cospecRun(apply(dir), () => {
    const document = { instruction: `answer ${++asked}`, progress: {}, tasks: [], contextFiles: {} }
    return { stdout: JSON.stringify(document), exitCode: 0 }
  })
  expect(out.code).toBe(0)
  expect(starts(out.log)).toEqual(['start validate', 'start instructions', 'start instructions'])
  expect(out.log.lastIndexOf('start instructions')).toBeGreaterThan(out.log.indexOf('end validate'))
  expect(out.stdout).toContain('answer 2')
  expect(out.stdout).not.toContain('answer 1')
}, 30_000)

describe('an early run that fails', () => {
  const reason = 'Error: the binary refused'
  const status = [{ severity: 'error', code: 'change_error', message: reason }]
  const failures: [string, Reply, string][] = [
    ['in text', { stderr: `${reason}\n`, exitCode: 1 }, `${reason}\n`],
    [
      'with a document',
      { stdout: JSON.stringify({ status }), exitCode: 1 },
      `cospec apply: ${reason}\n`,
    ],
  ]

  for (const [kind, failure, relayed] of failures) {
    test(`${kind} is relayed where it is read on a clear gate`, async () => {
      const out = await cospecRun(apply(repo('fix')), () => failure)
      expect(out).toMatchObject({ code: 1, stdout: '', stderr: relayed })
      expect(starts(out.log)).toEqual(['start validate', 'start instructions'])
    }, 30_000)

    test(`${kind} is shown nowhere when validation refuses`, async () => {
      // A MODIFIED block that drops a scenario: only OpenSpec's validate refuses it.
      const dropped = delta('MODIFIED Requirements', 'It works', 'Works')
      const dir = repo('fix', { [`${CHANGE}/specs/cap/spec.md`]: dropped })
      const out = await cospecRun(apply(dir), () => failure)
      expect(out).toMatchObject({ code: 1, stderr: '' })
      expect(starts(out.log)).toEqual(['start validate', 'start instructions'])
      expect(out.stdout).toContain('Still works')
      expect(out.stdout).not.toContain(reason)
    }, 30_000)
  }
})

describe('nothing is started early', () => {
  const hard = { [`${CHANGE}/blocking-changes.md`]: blockers('- [ ] `other` — needed first') }
  const untracked = { [`${CHANGE}/tasks.md`]: '## 1. Work\n\nNothing to track.\n' }
  const rows: [string, () => string, number, string[]][] = [
    ['a change that is not delegated makes one run', () => repo('ci'), 0, ['start instructions']],
    ['and none when it is refused', () => repo('ci', hard), 2, []],
    ['an ERROR of cospec’s own', () => repo('fix', untracked), 1, ['start validate']],
  ]

  for (const [name, dir, code, started] of rows) {
    test(
      name,
      async () => {
        const out = await cospecRun(apply(dir()))
        expect(out.code).toBe(code)
        expect(starts(out.log)).toEqual(started)
      },
      30_000,
    )
  }
})
