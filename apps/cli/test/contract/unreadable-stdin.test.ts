// cospec's prompts with a stdin nothing can read (change `config-reset-unreadable-input`): a
// directory, a file, pipe or terminal opened for writing only, and an input that fails while it is
// read. Each run must end by itself, reset nothing, leave no process, and say once what failed. The
// exit code and stdout are the binary's under Node, whose own answer to a failed read is a crash.

import { afterAll, describe, expect, test } from 'bun:test'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createConnection, createServer, type Socket } from 'node:net'
import { dirname, join } from 'node:path'

import { spawnOpenspec } from '../../src/core/openspec.ts'
import { errnoShape } from '../fixtures/errno.ts'
import { cleanupAll, cospec, entryArgv, mkTempRepo, openspecBinPath } from '../fixtures/support.ts'
import { ptyRun, terminalText } from './support/pty.ts'
import { oracleEnv } from './support/upstream-oracle.ts'

import '../../src/commands/completion.ts'
import '../../src/commands/config.ts'
import '../../src/commands/workset.ts'

afterAll(cleanupAll)

const RESET = ['config', 'reset', '--all']
const CUSTOM_CONFIG = '{\n  "profile": "custom",\n  "featureFlags": {}\n}\n'
const CANCELLED = 'Reset cancelled.\n'

/** How long a run may take before it counts as hung. */
const HUNG_MS = 15_000

function configFile(root: string): string {
  return join(root, '.oracle-home', '.config', 'openspec', 'config.json')
}

function seededRoot(): string {
  const root = mkTempRepo()
  mkdirSync(dirname(configFile(root)), { recursive: true })
  writeFileSync(configFile(root), CUSTOM_CONFIG)
  return root
}

function env(root: string): Record<string, string> {
  return { ...oracleEnv(root), OPENSPEC_NO_COMPLETIONS: '1' }
}

/** Whether any process of the group `pid` leads is still there. */
function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0)
    return true
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ESRCH') return false
    // macOS answers for a killed group that is not yet reaped.
    if (code === 'EPERM') return true
    throw error
  }
}

interface Run {
  stdout: string
  stderr: string
  /** `hung` when the run had to be killed. */
  exitCode: number | 'hung'
  childLeft: boolean
}

/** `cmd` run by the shell line `script` (`"$@"` is `cmd`), in a process group of its own. */
async function run(script: string, cmd: string[], root: string): Promise<Run> {
  const [out, err, code] = ['out', 'err', 'code'].map((name) => join(root, name)) as [
    string,
    string,
    string,
  ]
  const line = `{ { ${script}; } 2>err; echo $? >code; } | cat >out`
  const proc = Bun.spawn(['sh', '-c', line, 'sh', ...cmd], {
    cwd: root,
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'inherit',
    env: env(root),
    detached: true,
  })
  let hung = false
  const timer = setTimeout(() => {
    hung = true
    process.kill(-proc.pid, 'SIGKILL')
  }, HUNG_MS)
  await proc.exited
  clearTimeout(timer)
  return {
    stdout: readFileSync(out, 'utf8'),
    stderr: readFileSync(err, 'utf8'),
    exitCode: hung || !existsSync(code) ? 'hung' : Number(readFileSync(code, 'utf8')),
    childLeft: groupAlive(proc.pid),
  }
}

/** The errno of the one line cospec prints on stderr. */
function failure(stderr: string): string {
  const [, message] = /^cospec: cannot read stdin: (.*)\n$/.exec(stderr) ?? []
  if (message === undefined) throw new Error(`not the one line: ${JSON.stringify(stderr)}`)
  return errnoShape(message).code
}

/**
 * `cmd` with a TCP socket its peer has reset as stdin. `spawnSync` straight after the reset: the
 * event loop here must not run in between, or it reads the socket and takes the error.
 */
async function onResetSocket(cmd: string[], root: string) {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  const accepted = once(server, 'connection')
  const client = createConnection({ port, host: '127.0.0.1' })
  client.pause()
  await once(client, 'connect')
  const [peer] = (await accepted) as [Socket]
  // `net` names no descriptor; its handle does.
  const { fd } = Reflect.get(client, '_handle') as { fd: number }
  peer.resetAndDestroy()
  const proc = Bun.spawnSync(cmd, {
    cwd: root,
    stdin: fd,
    stdout: 'pipe',
    stderr: 'pipe',
    env: env(root),
    timeout: HUNG_MS,
  })
  client.destroy()
  server.close()
  return {
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
    exitCode: proc.exitCode,
  }
}

describe('config reset --all with a stdin nothing can read', () => {
  const cases: [label: string, script: string, errno: string, exitCode: number][] = [
    ['a directory', '"$@" </', 'EISDIR', 130],
    ['a file opened for writing only', '"$@" 0>write-only', 'EBADF', 1],
    ['the write end of a pipe', '"$@" 0>&1', 'EBADF', 1],
  ]
  for (const [label, script, errno, exitCode] of cases) {
    test(`${label}: ends with the binary's exit code and says why`, async () => {
      const [upRoot, coRoot] = [seededRoot(), seededRoot()]
      const up = await run(script, ['node', openspecBinPath(), ...RESET], upRoot)
      const co = await run(script, entryArgv(RESET), coRoot)
      expect(up.exitCode, JSON.stringify(up)).toBe(exitCode)
      expect(co.exitCode, JSON.stringify(co)).toBe(exitCode)
      // A crashing binary prints its prompt only sometimes (seen on Linux), so only its cancel
      // has a stdout to match.
      expect(co.stdout).toBe(exitCode === 130 ? up.stdout : '')
      expect(failure(co.stderr)).toBe(errno)
      expect(co.childLeft).toBe(false)
      expect(readFileSync(configFile(coRoot), 'utf8')).toBe(CUSTOM_CONFIG)
    }, 40_000)
  }

  // The kernel reports a socket's pending error to one read only, so a second test of the same
  // stdin would take it for an ended one.
  test('a socket reset before the run: exit 1 as the binary, one line, nothing reset', async () => {
    const [upRoot, coRoot] = [seededRoot(), seededRoot()]
    const up = await onResetSocket(['node', openspecBinPath(), ...RESET], upRoot)
    const co = await onResetSocket(entryArgv(RESET), coRoot)
    expect(up.exitCode, JSON.stringify(up)).toBe(1)
    expect(co.exitCode, JSON.stringify(co)).toBe(1)
    expect(co.stdout).toBe('')
    expect(failure(co.stderr)).toBe('ECONNRESET')
    expect(readFileSync(configFile(coRoot), 'utf8')).toBe(CUSTOM_CONFIG)
  }, 40_000)

  test('a closed stdin is an ended one', async () => {
    const root = seededRoot()
    const co = await run('"$@" <&-', entryArgv(RESET), root)
    expect(co).toMatchObject({ exitCode: 130, stderr: '', childLeft: false })
    expect(co.stdout).toEndWith(CANCELLED)
    expect(readFileSync(configFile(root), 'utf8')).toBe(CUSTOM_CONFIG)
  }, 40_000)

  test('an answer in a regular file is taken', async () => {
    const root = seededRoot()
    writeFileSync(join(root, 'answer'), 'y\n')
    const co = await run('"$@" <answer', entryArgv(RESET), root)
    expect(co).toMatchObject({ exitCode: 0, stderr: '', childLeft: false })
    expect(co.stdout).toEndWith('Configuration reset to defaults\n')
    expect(readFileSync(configFile(root), 'utf8')).not.toBe(CUSTOM_CONFIG)
  }, 40_000)
})

describe('an input that fails while it is forwarded', () => {
  const broken = Object.assign(new Error('ECONNRESET: connection reset by peer, recv'), {
    code: 'ECONNRESET',
  })
  /** `text`, then the failure. */
  const failingAfter = (text: string): ReadableStream<Uint8Array> => {
    let sent = false
    return new ReadableStream({
      pull(controller) {
        if (sent || text === '') controller.error(broken)
        else controller.enqueue(new TextEncoder().encode(text))
        sent = true
      },
    })
  }
  const forward = (root: string, input: ReadableStream<Uint8Array>) =>
    spawnOpenspec(RESET, root, { prompts: true, input, env: env(root) })

  for (const text of ['', 'x', 'y'])
    test(`after ${JSON.stringify(text)}: the prompt is cancelled and the failure returned`, async () => {
      const root = seededRoot()
      const result = await forward(root, failingAfter(text))
      expect(result.exitCode).toBe(130)
      expect(result.inputError).toBe(broken)
      expect(readFileSync(configFile(root), 'utf8')).toBe(CUSTOM_CONFIG)
    }, 30_000)

  test('after a whole answer: the answer stands', async () => {
    const root = seededRoot()
    const result = await forward(root, failingAfter('y\n'))
    expect(result.exitCode).toBe(0)
    expect(readFileSync(configFile(root), 'utf8')).not.toBe(CUSTOM_CONFIG)
  }, 30_000)

  // The second chunk is larger than any pipe, so its write breaks when the child exits, and the
  // input has failed by then: nothing reads the failure before the cancel does.
  test('after a write to the exited child broke: the answer stands', async () => {
    const root = seededRoot()
    let pulls = 0
    const input = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (pulls++ === 0) return controller.enqueue(new TextEncoder().encode('y\n'))
          controller.enqueue(new Uint8Array(64 << 20))
          controller.error(broken)
        },
      },
      // One pull per read, so the failure never discards a chunk still queued.
      { highWaterMark: 0 },
    )
    const result = await forward(root, input)
    expect(pulls).toBe(2)
    expect(result.exitCode).toBe(0)
    // Undefined only if the forwarding stopped at the broken write.
    expect(result.inputError).toBeUndefined()
    expect(readFileSync(configFile(root), 'utf8')).not.toBe(CUSTOM_CONFIG)
  }, 30_000)

  test('a cancel that fails for its own reason is not dropped', async () => {
    const root = seededRoot()
    const refusal = new Error('cancel broke')
    // A whole answer, then an input that stays open until spawnOpenspec cancels it.
    const input = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode('y\n')),
      cancel: () => {
        throw refusal
      },
    })
    await expect(forward(root, input)).rejects.toBe(refusal)
  }, 30_000)

  test('a stream that refuses to be read at all is the same failure', async () => {
    const root = seededRoot()
    const input = failingAfter('')
    input.getReader()
    const result = await forward(root, input)
    expect(result.exitCode).toBe(130)
    expect(result.inputError).toBeInstanceOf(TypeError)
  }, 30_000)
})

describe('a prompt on a terminal, its stdin unreadable', () => {
  // `CI` or `OPEN_SPEC_INTERACTIVE` runs `workset open` piped whatever its stdin is, and `CI` is
  // set on every CI runner.
  const terminalEnv = (root: string): Record<string, string> => {
    const vars: Record<string, string> = { ...env(root), TERM: 'xterm-256color' }
    delete vars.CI
    delete vars.OPEN_SPEC_INTERACTIVE
    return vars
  }
  const onTerminal = (
    redirect: string,
    argv: string[],
    root: string,
    cmd: string[] = entryArgv(argv),
    vars: Record<string, string> = terminalEnv(root),
  ) =>
    ptyRun(['sh', '-c', `exec "$@" ${redirect}`, 'sh', ...cmd], {
      cwd: root,
      env: vars,
      deadlineMs: HUNG_MS,
    })
  async function createWorkset(root: string, ...flags: string[]): Promise<void> {
    mkdirSync(join(root, 'member'))
    const created = await spawnOpenspec(
      ['workset', 'create', 'w1', '--member', join(root, 'member'), ...flags],
      root,
      { env: env(root) },
    )
    expect(created.exitCode, created.stderr).toBe(0)
  }
  async function endsAndSaysWhy(
    root: string,
    argv: string[],
    redirect: string,
    errno: string,
    exitCode: number,
  ): Promise<void> {
    const shown = await onTerminal(redirect, argv, root)
    expect(shown.exitCode, shown.output).toBe(exitCode)
    const lines = terminalText(shown.output)
      .split('\n')
      .filter((l) => l.startsWith('cospec: '))
    const errnos = lines.map((l) => failure(`${l.trimEnd()}\n`))
    expect(errnos, shown.output).toEqual([errno])
    expect(JSON.parse(readFileSync(configFile(root), 'utf8')).profile).toBe('custom')
  }

  const cases: [argv: string[], redirect: string, errno: string, exitCode: number][] = [
    [['config', 'profile'], '</', 'EISDIR', 130],
    [['config', 'profile'], '0>/dev/tty', 'EBADF', 1],
    [RESET, '0>/dev/tty', 'EBADF', 1],
  ]
  for (const [argv, redirect, errno, exitCode] of cases)
    test(`${argv.join(' ')} ${redirect}: ends and says why`, async () => {
      await endsAndSaysWhy(seededRoot(), argv, redirect, errno, exitCode)
    }, 40_000)

  test('completion uninstall bash 0>/dev/tty: ends, says why and removes nothing', async () => {
    const root = seededRoot()
    const installed = await cospec(['completion', 'install', 'bash'], {
      cwd: root,
      env: env(root),
      // The suite's own opt-out would keep the rc block from being written.
      unset: ['OPENSPEC_NO_AUTO_CONFIG'],
    })
    expect(installed.exitCode, installed.stderr).toBe(0)
    const home = join(root, '.oracle-home')
    const wired = [
      join(home, '.local', 'share', 'bash-completion', 'completions', 'cospec'),
      join(home, '.bashrc'),
    ]
    const read = (): string[] => wired.map((file) => readFileSync(file, 'utf8'))
    const before = read()
    await endsAndSaysWhy(root, ['completion', 'uninstall', 'bash'], '0>/dev/tty', 'EBADF', 1)
    expect(read()).toEqual(before)
  }, 40_000)

  test('workset open 0>/dev/tty, no tool: answered as with no terminal to prompt on', async () => {
    const root = seededRoot()
    await createWorkset(root)
    const shown = await onTerminal('0>/dev/tty', ['workset', 'open', 'w1'], root)
    expect(shown.exitCode, shown.output).toBe(1)
    expect(terminalText(shown.output)).toContain('cospec workset open w1 --tool <id>')
  }, 40_000)

  // Nothing is asked, so the tool gets the terminal and its exit code is the run's.
  const tools: [label: string, saved: string[], argv: string[]][] = [
    ['--tool', [], ['workset', 'open', 'w1', '--tool', 'code']],
    ['a saved tool', ['--tool', 'code'], ['workset', 'open', 'w1']],
  ]
  for (const [label, saved, argv] of tools)
    test(`workset open 0>/dev/tty with ${label}: opened as the binary opens it`, async () => {
      const root = seededRoot()
      // A `code` of this test's own, first on PATH: it says whether it has a terminal.
      const bin = join(root, 'bin')
      mkdirSync(bin)
      writeFileSync(
        join(bin, 'code'),
        '#!/bin/sh\n[ -t 1 ] && t=tty || t=notty\necho "TOOL RAN stdout=$t"\nexit 3\n',
      )
      chmodSync(join(bin, 'code'), 0o755)
      await createWorkset(root, ...saved)
      const vars = terminalEnv(root)
      vars.PATH = `${bin}:${vars.PATH}`
      const open = (cmd: string[]) => onTerminal('0>/dev/tty', argv, root, cmd, vars)
      const up = await open(['node', openspecBinPath(), ...argv])
      const co = await open(entryArgv(argv))
      expect(terminalText(up.output)).toContain('TOOL RAN stdout=tty')
      expect(up.exitCode, up.output).toBe(3)
      expect(co.exitCode, co.output).toBe(3)
      expect(terminalText(co.output)).toBe(terminalText(up.output))
    }, 40_000)
})
