// The npm launcher (`bin/cospec.js`) ends as its platform binary ends. A signal does not end it
// first, and it passes on only SIGTERM and SIGHUP.
//
// The binary here is a shell script, so each row is about the launcher alone. The script, the
// launcher and the test tell each other what happened with files, so no row waits for a length of
// time.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { CTRL_C, ptyRun } from '../contract/support/pty.ts'
import { type NpmLayout, npmLayout } from '../fixtures/npm-layout.ts'
import { cleanupAll } from '../fixtures/support.ts'

afterAll(cleanupAll)

/** An npm install whose platform binary is `script`. */
function install(script: string, mode = 0o755): NpmLayout {
  const layout = npmLayout()
  writeFileSync(layout.binary, script)
  chmodSync(layout.binary, mode)
  return layout
}

/**
 * Loaded ahead of the launcher. It writes `spawned` (the binary's pid) and then `settled`, once
 * every listener is on. It also stands in for what a test cannot arrange from outside: a signal
 * at the instant of the spawn, a launcher that is PID 1, and a signal the runtime cannot send.
 */
const PRELOAD = `
import childProcess from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

const { spawn } = childProcess
const { BEFORE_SPAWN, AFTER_SPAWN, AS_PID_1, UNSENDABLE } = process.env
childProcess.spawn = (...args) => {
  if (BEFORE_SPAWN) process.kill(process.pid, BEFORE_SPAWN)
  const child = spawn(...args)
  writeFileSync('spawned', String(child.pid))
  if (AFTER_SPAWN) process.kill(process.pid, AFTER_SPAWN)
  setImmediate(() => writeFileSync('settled', ''))
  return child
}
syncBuiltinESMExports()
if (AS_PID_1) {
  Object.defineProperty(process, 'pid', { value: 1 })
  // Record instead of sending: pid 1 is not this process.
  process.kill = (pid) => (writeFileSync('sent', String(pid)), true)
}
if (UNSENDABLE)
  process.kill = () => {
    throw new TypeError('Unknown signal')
  }
`

/** Waits for the launcher to listen: a signal sent before that is another row's subject. */
const SETTLED = `n=0; while [ ! -e settled ] && [ $n -lt 100 ]; do sleep 0.1; n=$((n+1)); done 2>/dev/null
`

/** Writes each signal to `got`, and exits 3 once `release` exists, or 9 after a minute without it. */
const HANDLES = `#!/bin/sh
trap 'echo SIGINT >> got' INT
trap 'echo SIGQUIT >> got' QUIT
trap 'echo SIGHUP >> got' HUP
trap 'echo SIGTERM >> got' TERM
${SETTLED}echo $$ > ready
n=0; while [ ! -e release ] && [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done 2>/dev/null
[ -e release ] && exit 3
exit 9
`

/**
 * Handles no signal. The shell hands over to Node, which says it is ready itself: a shell ignores
 * or can lose a SIGINT or SIGQUIT that lands before its `exec`.
 */
const DIES = `#!/bin/sh
${SETTLED}exec '${Bun.which('node')}' -e 'require("fs").writeFileSync("ready", process.pid + "\\n"); setTimeout(() => {}, 60000)'
`

/** An install, and the command that runs its launcher behind the preload. */
function preloaded(script: string) {
  const { cmd, root } = install(script)
  const preload = join(root, 'preload.mjs')
  writeFileSync(preload, PRELOAD)
  const [node, launcher] = cmd as [string, string]
  return { cmd: [node, '--import', pathToFileURL(preload).href, launcher], root }
}

/** Runs the launcher as the leader of its own process group. */
function start(script: string, env: Record<string, string> = {}) {
  const { cmd, root } = preloaded(script)
  const proc = Bun.spawn(cmd, {
    cwd: root,
    env: { ...process.env, ...env },
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'pipe',
    detached: true,
  })
  const read = (name: string): string =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : ''
  const got = (): string[] => read('got').split('\n').filter(Boolean)
  /** Waits for what the binary writes, or for the launcher to end first. */
  const until = async (seen: () => boolean): Promise<void> => {
    while (!seen() && proc.exitCode === null && proc.signalCode === null) await Bun.sleep(20)
  }
  return {
    proc,
    read,
    got,
    until,
    ready: () => until(() => read('ready').endsWith('\n')),
    release: () => writeFileSync(join(root, 'release'), ''),
    /** The binary's process id, or 0 before there is one. */
    pid: (): number => Number(read('ready') || read('spawned')),
  }
}

/** How the launcher ended, and whether the binary outlived it. */
async function ended(run: ReturnType<typeof start>) {
  await run.proc.exited
  // 0 would name this test's own process group.
  if (!(run.pid() > 0)) throw new Error('the binary never started')
  // By its pid, never its group: macOS answers EPERM for a group of zombies.
  let left = true
  try {
    process.kill(run.pid(), 'SIGKILL')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err
    left = false
  }
  return { exitCode: run.proc.exitCode, signalCode: run.proc.signalCode, left }
}

describe.skipIf(process.platform === 'win32')('the npm launcher and a signal', () => {
  for (const [signal, to] of [
    ['SIGINT', 'group'],
    ['SIGQUIT', 'group'],
    ['SIGHUP', 'group'],
    ['SIGTERM', 'group'],
    ['SIGHUP', 'launcher'],
    ['SIGTERM', 'launcher'],
  ] as const)
    test(`${signal} to the ${to}: the binary gets it, and its exit code is kept`, async () => {
      const run = start(HANDLES)
      await run.ready()
      process.kill(to === 'group' ? -run.proc.pid : run.proc.pid, signal)
      await run.until(() => run.got().includes(signal))
      run.release()
      expect(await ended(run)).toEqual({ exitCode: 3, signalCode: null, left: false })
      expect(run.got()).toContain(signal)
    }, 60_000)

  test('SIGINT and SIGQUIT to the launcher alone are not passed on', async () => {
    const run = start(HANDLES)
    await run.ready()
    for (const signal of ['SIGINT', 'SIGQUIT', 'SIGTERM'] as const)
      process.kill(run.proc.pid, signal)
    // The shell runs its traps before it exits, so `got` is whole once the launcher has ended.
    await run.until(() => run.got().includes('SIGTERM'))
    run.release()
    expect(await ended(run)).toEqual({ exitCode: 3, signalCode: null, left: false })
    expect(run.got()).toEqual(['SIGTERM'])
  }, 60_000)

  for (const [signal, to] of [
    ['SIGINT', 'group'],
    ['SIGQUIT', 'group'],
    ['SIGHUP', 'launcher'],
    ['SIGTERM', 'launcher'],
  ] as const)
    test(`${signal} to the ${to}: a binary that dies of it takes the launcher with it`, async () => {
      const run = start(DIES)
      await run.ready()
      process.kill(to === 'group' ? -run.proc.pid : run.proc.pid, signal)
      expect(await ended(run)).toMatchObject({ signalCode: signal, left: false })
    }, 60_000)

  // Nothing passes these two on, so a launcher that listened before it had a binary dropped them.
  for (const signal of ['SIGINT', 'SIGQUIT'] as const)
    test(`${signal} before there is a binary ends the launcher`, async () => {
      const run = start('#!/bin/sh\nexit 5\n', { BEFORE_SPAWN: signal })
      await run.proc.exited
      expect(run.proc.signalCode).toBe(signal)
    }, 60_000)

  for (const signal of ['SIGHUP', 'SIGTERM'] as const)
    test(`${signal} while the binary starts is passed on to it`, async () => {
      const run = start('#!/bin/sh\nexec sleep 60\n', { AFTER_SPAWN: signal })
      expect(await ended(run)).toMatchObject({ signalCode: signal, left: false })
    }, 60_000)

  test('as PID 1, a binary that dies of a signal is exit 1, with no signal to itself', async () => {
    const run = start('#!/bin/sh\nkill -TERM $$\n', { AS_PID_1: '1' })
    await run.proc.exited
    expect({ code: run.proc.exitCode, sent: run.read('sent') }).toEqual({ code: 1, sent: '' })
  }, 60_000)

  test('a signal the runtime cannot send is exit 1 and no output', async () => {
    const run = start('#!/bin/sh\nkill -USR2 $$\n', { UNSENDABLE: '1' })
    await run.proc.exited
    const err = await new Response(run.proc.stderr).text()
    expect({ code: run.proc.exitCode, err }).toEqual({ code: 1, err: '' })
  }, 60_000)

  test('Ctrl-C on a terminal: the binary exits with its own code', async () => {
    const { cmd, root } = preloaded(
      `#!/bin/sh\ntrap 'exit 3' INT\n${SETTLED}echo ready\nwhile :; do sleep 0.1; done\n`,
    )
    const run = await ptyRun(cmd, {
      cwd: root,
      env: { HOME: root, PATH: '/usr/bin:/bin' },
      key: { after: 'ready', send: CTRL_C },
    })
    expect(run).toMatchObject({ exitCode: 3, signalCode: null })
  }, 60_000)
})

describe.skipIf(process.platform === 'win32')('the npm launcher and its binary', () => {
  test("argv, stdin, both streams and the exit code are the binary's", () => {
    const { cmd } = install('#!/bin/sh\nprintf \'[%s]\' "$@"; cat; echo to-stderr >&2; exit 7\n')
    const run = Bun.spawnSync([...cmd, 'a b', '--', '-x', ''], { stdin: Buffer.from('typed') })
    expect({
      code: run.exitCode,
      out: run.stdout.toString(),
      err: run.stderr.toString(),
    }).toEqual({ code: 7, out: '[a b][--][-x][]typed', err: 'to-stderr\n' })
  })

  // Linux runs a file with no `#!` line through `sh`, so only macOS fails to start it.
  const broken: [label: string, script: string, mode: number, runs: boolean][] = [
    ['not executable', '#!/bin/sh\n', 0o644, true],
    ['missing its interpreter', '#!/no/such/interpreter\n', 0o755, true],
    ['no program at all', 'not a program\n', 0o755, process.platform === 'darwin'],
  ]
  for (const [label, script, mode, runs] of broken)
    test.skipIf(!runs)(`a binary that is ${label} is one line and exit 1`, () => {
      const { cmd } = install(script, mode)
      const run = Bun.spawnSync(cmd)
      expect({ code: run.exitCode, out: run.stdout.toString() }).toEqual({ code: 1, out: '' })
      expect(run.stderr.toString()).toMatch(/^cospec: failed to launch \S+\/bin\/cospec: [^\n]+\n$/)
    })
})
