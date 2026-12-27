// The console and closed-input half of an OpenSpec run that may prompt
// (`core/handover-preload.ts`): importing it does nothing, `answerClosedInput` routes the console
// through the process streams, and `spellConsole` spells what an unrelayed run says on stderr. That a handover spawn asks for it, and that a prompt whose input has
// closed is then answered, is `../json-envelope.test.ts`'s.

import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CONSOLE_ROUTES } from '../../../src/core/handover-preload.ts'
import { SOURCE_RUN_FLAGS } from '../../fixtures/support.ts'

const MODULE = Bun.fileURLToPath(import.meta.resolve('../../../src/core/handover-preload.ts'))

/** A script file holding `source`, run after `answerClosedInput`. */
function answering(source: string): string {
  const script = join(mkdtempSync(join(tmpdir(), 'cospec-prompts-')), 'probe.mjs')
  writeFileSync(
    script,
    `const { answerClosedInput } = await import(${JSON.stringify(MODULE)})
answerClosedInput()
${source}
`,
  )
  return script
}

describe('importing the module', () => {
  test('leaves the console and the process alone until answerClosedInput is called', () => {
    const script = join(mkdtempSync(join(tmpdir(), 'cospec-prompts-')), 'probe.mjs')
    writeFileSync(
      script,
      `const methods = ${JSON.stringify(Object.keys(CONSOLE_ROUTES))}
const before = methods.map((name) => console[name])
const listeners = () => process.listenerCount('beforeExit')
const start = listeners()
const { answerClosedInput } = await import(${JSON.stringify(MODULE)})
const imported = [methods.every((name, at) => console[name] === before[at]), listeners() - start]
answerClosedInput()
const called = [methods.every((name, at) => console[name] !== before[at]), listeners() - start]
process.stdout.write(JSON.stringify({ imported, called }))
`,
    )
    const proc = Bun.spawnSync([process.execPath, ...SOURCE_RUN_FLAGS, script], {
      stdout: 'pipe',
      stderr: 'pipe',
    })
    expect(proc.stderr.toString()).toBe('')
    expect(JSON.parse(proc.stdout.toString())).toEqual({ imported: [true, 0], called: [true, 1] })
  })
})

describe('the preload keeps every console line behind a backlogged stream', () => {
  // Under Bun the console writes past `process.stdout`'s queue: once inquirer's
  // redraws have backlogged a pipe (a `yes` feeder makes one per `y`), a line
  // the binary then `console.log`s is lost at exit on Linux, while everything
  // written through the stream arrives (issue #58). Under Node the console
  // writes through the stream. Each run backlogs both pipes, then prints its
  // answer through every console method the binary calls, interleaved; every
  // run must end with each line, in order.
  const backlog = `const redraw = '\\u001b[43G\\u001b[44G'
for (let i = 0; i < 20000; i++) { process.stdout.write(redraw); process.stderr.write(redraw) }
console.log('answer %s', 'line')
console.error('failure %s', 'line')
console.info('info')
console.warn('warn')
console.debug('debug')
console.error('failure')`
  test('20 runs of a Bun child that backlogs stdout and stderr, then answers', async () => {
    const script = answering(backlog)
    const ends: string[] = []
    for (let run = 0; run < 20; run++) {
      const proc = Bun.spawn([process.execPath, ...SOURCE_RUN_FLAGS, script], {
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ])
      ends.push(`${exitCode} ${stdout.slice(-23)} ${stderr.slice(-26)}`)
    }
    expect(ends).toEqual(
      Array(20).fill('0 answer line\ninfo\ndebug\n failure line\nwarn\nfailure\n'),
    )
  }, 30_000)
})

/**
 * A Bun child that waits until the reader of its `closed` stream has exited,
 * prints twice there, then says it is still alive on the other stream and sets
 * its own exit code.
 */
function closedStreamChild(closed: 'stdout' | 'stderr'): string {
  const [gone, alive] = closed === 'stdout' ? ['log', 'error'] : ['error', 'log']
  return `await new Promise((resolve) => setTimeout(resolve, 300))
console.${gone}('lost %s', 1)
console.${gone}('lost %s', 2)
console.${alive}('still alive')
process.exitCode = 7`
}

/**
 * `sh` gives the child's closed stream a pipe to `true`, and its other stream
 * (and its exit code) the captured stdout, through fd 3.
 */
const CLOSED_STREAM_SHELL = {
  stdout: '{ { "$@" 2>&3; echo "rc=$?" >&3; } | true; } 3>&1',
  stderr: '{ { "$@" 2>&1 1>&3; echo "rc=$?" >&3; } | true; } 3>&1',
}

describe('the preload ignores a console write whose reader has gone, as Node does', () => {
  // A handover's stdout or stderr is whatever the user gave it: `cospec
  // workset open w1 | head -0` hands over with stdout a pipe whose reader has
  // exited. A write there fails with EPIPE, delivered as the stream's `error`
  // event (on Bun and Node alike, never thrown); Node's console swallows it,
  // as Bun's native console does, and the binary carries on.
  for (const closed of ['stdout', 'stderr'] as const)
    test(`console.${closed === 'stdout' ? 'log' : 'error'} to a ${closed} whose reader has exited`, async () => {
      const proc = Bun.spawn(
        [
          'sh',
          '-c',
          CLOSED_STREAM_SHELL[closed],
          'sh',
          process.execPath,
          ...SOURCE_RUN_FLAGS,
          answering(closedStreamChild(closed)),
        ],
        { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
      )
      const [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ])
      expect({ stdout, stderr }).toEqual({ stdout: 'still alive\nrc=7\n', stderr: '' })
    }, 10_000)
})

describe('spellConsole, for a run nobody relays', () => {
  const REMEDY = 'Create it first: openspec workset create w1'
  const SPELLED = 'Create it first: cospec workset create w1'

  /** A run that loads both halves, then does `source`. */
  function spelling(source: string): { stdout: string; stderr: string; exitCode: number } {
    const script = answering(`const { spellConsole } = await import(${JSON.stringify(MODULE)})
spellConsole()
${source}`)
    const proc = Bun.spawnSync([process.execPath, ...SOURCE_RUN_FLAGS, script], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    })
    return {
      stdout: proc.stdout.toString(),
      stderr: proc.stderr.toString(),
      exitCode: proc.exitCode,
    }
  }

  test('a stderr line is spelled; stdout and what a child prints are not', () => {
    const run = spelling(`console.error(${JSON.stringify(REMEDY)})
console.log(${JSON.stringify(REMEDY)})
const { spawnSync } = await import('node:child_process')
spawnSync('sh', ['-c', 'printf "%s\\n" "$0"; printf "%s\\n" "$0" >&2', ${JSON.stringify(REMEDY)}], {
  stdio: 'inherit',
})`)
    expect(run.stderr).toBe(`${SPELLED}\n${REMEDY}\n`)
    expect(run.stdout).toBe(`${REMEDY}\n${REMEDY}\n`)
    expect(run.exitCode).toBe(0)
  })

  test('a `%s` in a path stays', () => {
    const run = spelling(`console.error('  Workspace file: %s', '/tmp/a%sb%d')
console.warn('/tmp/%s/%o')`)
    expect(run.stderr).toBe('  Workspace file: /tmp/a%sb%d\n/tmp/%s/%o\n')
  })

  for (const [code, ended] of [
    [0, 1],
    [3, 3],
  ] as const) {
    const line = `cospec: the OpenSpec run exited ${code} without saying what it did\n`
    test(`a silent exit ${code} ends ${ended}, with a line`, () => {
      expect(spelling(`process.exitCode = ${code}`)).toEqual({
        stdout: '',
        stderr: line,
        exitCode: ended,
      })
    })
    test(`a silent process.exit(${code}) ends ${ended}, with a line`, () => {
      expect(spelling(`process.exit(${code})`)).toEqual({
        stdout: '',
        stderr: line,
        exitCode: ended,
      })
    })
  }

  test('a run that spoke keeps its code and adds nothing', () => {
    expect(spelling(`console.log('Opening')\nprocess.exitCode = 3`)).toEqual({
      stdout: 'Opening\n',
      stderr: '',
      exitCode: 3,
    })
  })
})
