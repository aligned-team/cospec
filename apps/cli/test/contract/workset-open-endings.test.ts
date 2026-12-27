// `cospec workset open` ends as the tool it launched ends (change `workset-open-exit-code`). The
// binary gives its own stdio to the tool, so with no terminal on stdin, or with `CI` set, the exit
// code, both streams byte for byte and stdin must be the binary's under Node. OpenSpec's own lines
// still read `cospec`, a signal that the tool handles does not end cospec before the tool, and a
// signal that ends the run before any tool ends cospec by that signal.
//
// The tool is a shell script named `code` (the built-in VS Code opener), alone on a PATH of this
// file's own, so no editor installed on the machine can be launched. `T` picks how it ends.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  openSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import { respellRemedies } from '../../src/core/remedies.ts'
import { cleanupAll, entryArgv, mkTempRepo, ptyAvailable } from '../fixtures/support.ts'
import { CTRL_C, type PtyKey, ptyRun, terminalText } from './support/pty.ts'
import { oracleEnv, oracleSpawn } from './support/upstream-oracle.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/workset.ts'

afterAll(cleanupAll)

const OPENING = "Opening 'w1' in VS Code (a window opens; this command returns).\n"

/**
 * A tool that is to be signalled says it is ready after a pause. The process that started it listens
 * for signals only once its spawn call returns, which a loaded machine can put after the tool runs.
 */
const SETTLE = 'sleep 0.5'

/** A tool waits this many tenths of a second for a file, so a failing run never leaves it behind. */
const WAIT = 100
// stderr is dropped: a shell reports a signalled `sleep` there only if the signal lands during one.
const waitFor = (file: string): string =>
  `{ n=0; while [ ! -e "${file}" ] && [ $n -lt ${WAIT} ]; do sleep 0.1; n=$((n+1)); done; } 2>/dev/null`

const TOOL = `#!/bin/sh
: > "$MARKS/launched"
case "$T" in
  0) echo to-stdout; echo to-stderr >&2 ;;
  0q) ;;
  1q) exit 1 ;;
  1o) echo only-stdout; exit 1 ;;
  1e) echo only-stderr >&2; exit 1 ;;
  2 | 126 | 127 | 255) echo to-stdout; echo to-stderr >&2; exit "$T" ;;
  3) echo to-stdout; echo to-stderr >&2; exit 3 ;;
  3e) echo only-stderr >&2; exit 3 ;;
  KILL | TERM | INT) echo before-the-signal; kill -"$T" $$ ;;
  nonl) printf 'no newline'; printf 'none here either' >&2; exit 3 ;;
  bytes)
    printf '\\357\\273\\277bom \\377\\376\\000 end\\n'
    printf '\\357\\273\\277bom \\377\\376\\000 end\\n' >&2
    exit 3 ;;
  remedy)
    echo 'Fix: openspec workset open w1 --tool <id>'
    echo 'Fix: openspec workset open w1 --tool <id>' >&2
    exit 1 ;;
  big) head -c 300000 /dev/zero | tr '\\0' x; exit 6 ;;
  stdin) cat; exit 3 ;;
  background)
    ( ${waitFor('$MARKS/release')}; : > "$MARKS/background-done" ) &
    exit 3 ;;
  trap)
    trap 'exit 3' INT TERM
    ${SETTLE}
    echo ready
    : > "$MARKS/ready"
    ${waitFor('$MARKS/release')}
    exit 9 ;;
  outlive)
    ${SETTLE}
    : > "$MARKS/ready"
    ${waitFor('$MARKS/release')}
    echo released
    exit 3 ;;
  tty)
    [ -t 0 ] && i=tty || i=notty
    [ -t 1 ] && o=tty || o=notty
    echo "stdin=$i stdout=$o"
    exit 3 ;;
  *) echo "unknown T=$T" >&2; exit 99 ;;
esac
`

interface Sandbox {
  root: string
  /** Where the tool and the test leave each other files. */
  marks: string
  path: string
}

function script(dir: string, name: string, body: string, mode = 0o755): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), body)
  chmodSync(join(dir, name), mode)
}

function env(box: Sandbox, vars: Record<string, string> = {}): Record<string, string> {
  return { PATH: box.path, MARKS: box.marks, ...vars }
}

/** The pinned binary under Node, and cospec from source, for one argv in one environment. */
function both(box: Sandbox, argv: string[], vars: Record<string, string>) {
  const node = oracleSpawn(argv, box.root, { runtime: 'node', env: env(box, vars) })
  return {
    node,
    cospec: {
      cmd: entryArgv(argv),
      cwd: box.root,
      env: { ...oracleEnv(box.root), OPENSPEC_NO_COMPLETIONS: '1', ...env(box, vars) },
    },
  }
}

interface Run {
  exitCode: number
  /** A shell tells a signal from an exit with 128 plus its number, so both are compared. */
  signalCode: Bun.Subprocess['signalCode']
  /** The stream's bytes, one character per byte. */
  stdout: string
  stderr: string
}

const latin1 = async (stream: ReadableStream<Uint8Array>): Promise<string> =>
  Buffer.from(await new Response(stream).bytes()).toString('latin1')

async function exec(
  spawn: { cmd: string[]; cwd: string; env: Record<string, string | undefined> },
  stdin: 'ignore' | Buffer = 'ignore',
): Promise<Run> {
  const proc = Bun.spawn(spawn.cmd, {
    cwd: spawn.cwd,
    env: spawn.env,
    stdin,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    latin1(proc.stdout),
    latin1(proc.stderr),
    proc.exited,
  ])
  return { exitCode, signalCode: proc.signalCode, stdout, stderr }
}

/** A root with the fake `code` first on PATH, and `w1` saved to open in it. */
async function sandbox(): Promise<Sandbox> {
  const root = mkTempRepo()
  const marks = join(root, 'marks')
  const bin = join(root, 'bin')
  mkdirSync(marks)
  mkdirSync(join(root, 'member'))
  script(bin, 'code', TOOL)
  const box = { root, marks, path: `${bin}:/usr/bin:/bin` }
  await create(box, 'w1', '--tool', 'code')
  return box
}

async function create(box: Sandbox, name: string, ...flags: string[]): Promise<void> {
  const argv = ['workset', 'create', name, '--member', join(box.root, 'member'), ...flags]
  const created = await exec(oracleSpawn(argv, box.root, { runtime: 'node', env: env(box) }))
  expect(created.exitCode, created.stderr).toBe(0)
}

/** Whether a run is still going. One ended by a signal keeps a null `exitCode`. */
const running = (proc: Pick<Bun.Subprocess, 'exitCode' | 'signalCode'>): boolean =>
  proc.exitCode === null && proc.signalCode === null

/** Waits for the tool's `ready` file, or for the run to end without one. */
async function ready(box: Sandbox, proc: Parameters<typeof running>[0]): Promise<void> {
  while (!existsSync(join(box.marks, 'ready')) && running(proc)) await Bun.sleep(50)
}

const OPEN = ['workset', 'open', 'w1']

describe.skipIf(process.platform === 'win32')('workset open with no terminal', () => {
  let box: Sandbox

  beforeAll(async () => {
    box = await sandbox()
  }, 60_000)

  async function same(vars: Record<string, string>, stdin?: Buffer): Promise<Run> {
    const runs = both(box, OPEN, vars)
    const up = await exec(runs.node, stdin)
    const co = await exec(runs.cospec, stdin)
    expect(co).toEqual(up)
    return up
  }

  const endings: [label: string, ending: string, exitCode: number][] = [
    ['exit 0 with output', '0', 0],
    ['exit 0, silent', '0q', 0],
    ['exit 1, silent', '1q', 1],
    ['exit 1, stdout only', '1o', 1],
    ['exit 1, stderr only', '1e', 1],
    ['exit 2', '2', 2],
    ['exit 3', '3', 3],
    ['exit 3, stderr only', '3e', 3],
    ['exit 126', '126', 126],
    ['exit 127', '127', 127],
    ['exit 255', '255', 255],
    ['SIGKILL', 'KILL', 137],
    ['SIGTERM', 'TERM', 143],
    ['SIGINT', 'INT', 130],
    ['output with no newline', 'nonl', 3],
    ['bytes that are not UTF-8, and a BOM', 'bytes', 3],
    ['a remedy of the allowlist on both streams', 'remedy', 1],
    ['300 kB of output', 'big', 6],
  ]
  for (const [label, ending, exitCode] of endings)
    test(`${label}: exit code and both streams are the binary's`, async () => {
      const up = await same({ T: ending })
      expect(up.exitCode).toBe(exitCode)
      expect(up.stdout.startsWith(OPENING)).toBe(true)
    }, 40_000)

  test("the tool reads cospec's stdin", async () => {
    const up = await same({ T: 'stdin' }, Buffer.from('typed into cospec\n'))
    expect(up).toMatchObject({ exitCode: 3, stdout: `${OPENING}typed into cospec\n` })
  }, 40_000)

  test('a background child that holds the streams does not hold cospec', async () => {
    const { cospec } = both(box, OPEN, { T: 'background' })
    const release = join(box.marks, 'release')
    const done = join(box.marks, 'background-done')
    rmSync(release, { force: true })
    rmSync(done, { force: true })
    const proc = Bun.spawn(cospec.cmd, {
      cwd: cospec.cwd,
      env: cospec.env,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const exitCode = await proc.exited
    const childEnded = existsSync(done)
    writeFileSync(release, '')
    await Promise.all([latin1(proc.stdout), latin1(proc.stderr)])
    expect({ exitCode, childEnded }).toEqual({ exitCode: 3, childEnded: false })
  }, 40_000)

  // The signal is sent once the tool is running. `outlive` never gets it (cospec alone is
  // signalled, and the binary ignores it while a tool runs), so it ends only when released.
  async function signalled(
    spawn: { cmd: string[]; cwd: string; env: Record<string, string | undefined> },
    signal: NodeJS.Signals,
    to: 'group' | 'process',
  ): Promise<Run> {
    for (const mark of ['ready', 'release']) rmSync(join(box.marks, mark), { force: true })
    const proc = Bun.spawn(spawn.cmd, {
      cwd: spawn.cwd,
      env: spawn.env,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      detached: true,
    })
    const output = Promise.all([latin1(proc.stdout), latin1(proc.stderr)])
    await ready(box, proc)
    process.kill(to === 'group' ? -proc.pid : proc.pid, signal)
    if (to === 'process') {
      await Bun.sleep(500)
      writeFileSync(join(box.marks, 'release'), '')
    }
    const exitCode = await proc.exited
    const [stdout, stderr] = await output
    return { exitCode, signalCode: proc.signalCode, stdout, stderr }
  }

  const signals: [signal: NodeJS.Signals, to: 'group' | 'process', ending: string][] = [
    ['SIGINT', 'group', 'trap'],
    ['SIGTERM', 'group', 'trap'],
    ['SIGTERM', 'process', 'outlive'],
    ['SIGINT', 'process', 'outlive'],
  ]
  for (const [signal, to, ending] of signals)
    test(`${signal} to the ${to}: cospec waits and keeps the tool's exit code`, async () => {
      const runs = both(box, OPEN, { T: ending })
      const up = await signalled(runs.node, signal, to)
      const co = await signalled(runs.cospec, signal, to)
      expect(up.exitCode, JSON.stringify(up)).toBe(3)
      expect(co).toEqual(up)
    }, 40_000)
})

/** Opens `fifo` for writing once a reader has it open; `undefined` if the run ends first. */
async function readerOf(
  fifo: string,
  proc: Parameters<typeof running>[0],
): Promise<number | undefined> {
  while (running(proc)) {
    try {
      return openSync(fifo, constants.O_WRONLY | constants.O_NONBLOCK)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENXIO') throw err
      await Bun.sleep(50)
    }
  }
  return undefined
}

// The run reads the global config before it starts a tool. As a pipe nobody writes to, that file
// holds the run there, so the signal cannot arrive too early or too late.
describe.skipIf(process.platform === 'win32')('a signal before workset open starts a tool', () => {
  let box: Sandbox
  let config: string

  beforeAll(async () => {
    box = await sandbox()
    config = join(oracleEnv(box.root).XDG_CONFIG_HOME!, 'openspec', 'config.json')
    mkdirSync(dirname(config), { recursive: true })
    rmSync(config, { force: true })
    expect(Bun.spawnSync(['mkfifo', config]).exitCode).toBe(0)
  }, 60_000)

  async function signalledEarly(
    spawn: { cmd: string[]; cwd: string; env: Record<string, string | undefined> },
    signal: NodeJS.Signals,
    to: 'group' | 'process',
  ): Promise<Run> {
    const proc = Bun.spawn(spawn.cmd, {
      cwd: spawn.cwd,
      env: spawn.env,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      detached: true,
    })
    const output = Promise.all([latin1(proc.stdout), latin1(proc.stderr)])
    // A run that outlives its signal is killed, so it never reads the pipe into the next row.
    const deadline = setTimeout(() => process.kill(-proc.pid, 'SIGKILL'), 10_000)
    const writer = await readerOf(config, proc)
    expect(writer, 'the run ended before it read the config').toBeDefined()
    process.kill(to === 'group' ? -proc.pid : proc.pid, signal)
    const exitCode = await proc.exited
    clearTimeout(deadline)
    closeSync(writer!)
    const [stdout, stderr] = await output
    return { exitCode, signalCode: proc.signalCode, stdout, stderr }
  }

  // No SIGINT to cospec alone: it is not passed on. A terminal's Ctrl-C goes to the group.
  const early: [signal: NodeJS.Signals, to: 'group' | 'process', code: number][] = [
    ['SIGINT', 'group', 130],
    ['SIGTERM', 'group', 143],
    ['SIGTERM', 'process', 143],
  ]
  for (const [signal, to, code] of early)
    test(`${signal} to the ${to}: cospec ends by that signal, as the binary does`, async () => {
      const runs = both(box, OPEN, { T: '0' })
      const up = await signalledEarly(runs.node, signal, to)
      const co = await signalledEarly(runs.cospec, signal, to)
      expect(up).toMatchObject({ exitCode: code, signalCode: signal })
      expect(co).toEqual(up)
      expect(existsSync(join(box.marks, 'launched'))).toBe(false)
    }, 40_000)
})

const spelled = (run: Run): Run => ({
  ...run,
  stdout: respellRemedies(run.stdout),
  stderr: respellRemedies(run.stderr),
})

describe.skipIf(process.platform === 'win32')('workset open that launches nothing', () => {
  let box: Sandbox
  let gone: string

  beforeAll(async () => {
    box = await sandbox()
    await create(box, 'w2')
    // A workset whose one member folder is removed after it is saved.
    gone = join(box.root, 'gone')
    mkdirSync(gone)
    const argv = ['workset', 'create', 'w3', '--member', gone, '--tool', 'code']
    const created = await exec(oracleSpawn(argv, box.root, { runtime: 'node', env: env(box) }))
    expect(created.exitCode, created.stderr).toBe(0)
    rmdirSync(gone)
    script(join(box.root, 'noexec'), 'cursor', TOOL, 0o644)
  }, 60_000)

  const refusals: [label: string, args: string[], noexec: boolean][] = [
    ['an unsaved workset', ['nope'], false],
    ['no member folder left', ['w3'], false],
    ['no saved tool', ['w2'], false],
    ['an unknown tool', ['w2', '--tool', 'zzz'], false],
    ['a tool that is not on PATH', ['w2', '--tool', 'cursor'], false],
    ['a tool that is not executable', ['w2', '--tool', 'cursor'], true],
    ['a disabled agent tool', ['w2', '--tool', 'claude'], false],
  ]
  for (const [label, args, noexec] of refusals)
    test(`${label}: the binary's refusal spelled through cospec`, async () => {
      rmSync(join(box.marks, 'launched'), { force: true })
      const path = noexec ? `${join(box.root, 'noexec')}:${box.path}` : box.path
      const runs = both(box, ['workset', 'open', ...args], { T: '0', PATH: path })
      const up = await exec(runs.node)
      const co = await exec(runs.cospec)
      expect(up.exitCode, up.stderr).toBe(1)
      expect(co).toEqual(spelled(up))
      expect(co.stderr).toContain('Error: ')
      expect(existsSync(join(box.marks, 'launched'))).toBe(false)
    }, 40_000)

  // The errno sentence is the runtime's own: Node and Bun word a failed spawn differently.
  test('a launch that fails keeps its respelled Fix line', async () => {
    const broken = join(box.root, 'broken')
    script(broken, 'cursor', '#!/no/such/interpreter\n')
    const runs = both(box, ['workset', 'open', 'w2', '--tool', 'cursor'], {
      PATH: `${broken}:${box.path}`,
    })
    const up = await exec(runs.node)
    const co = await exec(runs.cospec)
    const [upFirst = '', ...upRest] = up.stderr.split('\n')
    const [coFirst = '', ...coRest] = co.stderr.split('\n')
    const prefix = 'Error: Could not launch Cursor: '
    expect(up.exitCode, up.stderr).toBe(1)
    expect(co.exitCode, co.stderr).toBe(1)
    expect(co.stdout).toBe(up.stdout)
    expect(upFirst.startsWith(prefix)).toBe(true)
    expect(coFirst.startsWith(prefix)).toBe(true)
    expect(coRest).toEqual(respellRemedies(upRest.join('\n')).split('\n'))
    expect(coRest.join('\n')).toContain('Fix: Run: cospec workset open w2 --tool code')
  }, 40_000)
})

describe.skipIf(!ptyAvailable())('workset open on a terminal', () => {
  let box: Sandbox

  beforeAll(async () => {
    box = await sandbox()
    await create(box, 'w2')
  }, 60_000)

  async function onTerminal(vars: Record<string, string>, key?: PtyKey, argv: string[] = OPEN) {
    const runs = both(box, argv, { TERM: 'xterm-256color', ...vars })
    const run = async (spawn: typeof runs.node | typeof runs.cospec) => {
      const own: Record<string, string | undefined> = { ...spawn.env }
      // The suite's own `CI` (every runner sets it) is not the row's.
      for (const name of ['CI', 'OPEN_SPEC_INTERACTIVE']) if (!(name in vars)) delete own[name]
      const shown = await ptyRun(spawn.cmd, {
        cwd: spawn.cwd,
        env: own as Record<string, string>,
        ...(key === undefined ? {} : { key }),
      })
      const { exitCode, signalCode } = shown
      return { exitCode, signalCode, text: terminalText(shown.output) }
    }
    return { up: await run(runs.node), co: await run(runs.cospec) }
  }

  test('with CI set the tool keeps the terminal and its exit code', async () => {
    const { up, co } = await onTerminal({ CI: '1', T: 'tty' })
    expect(up.text).toContain('stdin=tty stdout=tty')
    expect(up.exitCode, up.text).toBe(3)
    expect(co).toEqual(up)
  }, 60_000)

  const ctrlC: [label: string, vars: Record<string, string>][] = [
    ['', {}],
    [' with CI set', { CI: '1' }],
  ]
  for (const [label, vars] of ctrlC)
    test(`Ctrl-C${label} to a tool that handles it keeps the tool's exit code`, async () => {
      for (const mark of ['ready', 'release']) rmSync(join(box.marks, mark), { force: true })
      const { up, co } = await onTerminal({ ...vars, T: 'trap' }, { after: 'ready', send: CTRL_C })
      expect(up.exitCode, up.text).toBe(3)
      expect(co).toEqual(up)
    }, 60_000)

  // `w2` has no saved tool, so the run waits at the picker with no tool started. The terminal's
  // text is not compared: the picker's redraws depend on when the signal lands. SIGINT goes to
  // the group, as a terminal sends it; SIGTERM to cospec alone, as a `kill` does.
  const atPicker: [signal: NodeJS.Signals, to: 'group' | 'cospec', code: number][] = [
    ['SIGINT', 'group', 130],
    ['SIGTERM', 'cospec', 143],
  ]
  for (const [signal, to, code] of atPicker)
    test(`${signal} to the ${to} at the tool picker ends cospec by that signal`, async () => {
      rmSync(join(box.marks, 'launched'), { force: true })
      const key: PtyKey = { after: 'VS Code', signal, group: to === 'group' }
      const { up, co } = await onTerminal({ T: '0' }, key, ['workset', 'open', 'w2'])
      expect(up, up.text).toMatchObject({ exitCode: code, signalCode: signal })
      expect(co, co.text).toMatchObject({ exitCode: code, signalCode: signal })
      expect(existsSync(join(box.marks, 'launched'))).toBe(false)
    }, 60_000)
})
