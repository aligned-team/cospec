// `cospec config profile` changes the machine-global profile and nothing in the
// project (issue #146, change `config-profile-handover`). The pinned binary's
// picker looks for `openspec/` in its own working directory, asks to apply and
// runs its own `update` there, so cospec starts it in an empty private one.
//
// The project holds OpenSpec's files beside cospec's: the binary's `update`
// writes nothing without its own. Each run has a sandbox with the project, a
// private home and a `TMPDIR` in that home.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'

import '../../src/commands/init.ts'
import { planConfigCall, precedenceNotes, runHandover } from '../../src/commands/config.ts'
import {
  cleanupAll,
  cospec,
  entryArgv,
  hashTree,
  mkTempRepo,
  openspecBinPath,
} from '../fixtures/support.ts'
import { CTRL_C, CTRL_D, type PtyKey, type PtyRun, ptyRun, terminalText } from './support/pty.ts'
import { oracle, oracleEnv } from './support/upstream-oracle.ts'

interface Sandbox {
  /** The directory the run is in: the project, or a plain directory outside one. */
  cwd: string
  env: Record<string, string>
  /** The run's `TMPDIR`. */
  tmp: string
  /** The global config the run's `XDG_CONFIG_HOME` names. */
  configFile: string
}

function sandbox(): Sandbox {
  const root = mkTempRepo()
  const env = oracleEnv(root)
  // A user's terminal has neither; either one changes what the binary asks.
  delete env.CI
  delete env.OPEN_SPEC_INTERACTIVE
  const tmp = join(env.HOME!, 'tmp')
  mkdirSync(tmp)
  env.TMPDIR = tmp
  // A cache of the box's own: rows read what cospec leaves there.
  env.XDG_CACHE_HOME = join(env.HOME!, '.cache')
  const cwd = join(root, 'project')
  mkdirSync(cwd)
  return { cwd, env, tmp, configFile: join(env.XDG_CONFIG_HOME!, 'openspec', 'config.json') }
}

let template: string

beforeAll(async () => {
  const root = mkTempRepo()
  template = join(root, 'project')
  mkdirSync(template)
  const upstream = await oracle(['init', '--tools', 'claude', '--no-animation'], root, {
    cwd: template,
  })
  expect(upstream.exitCode, upstream.stderr).toBe(0)
  const own = await cospec(['init', '--harness', 'claude'], {
    cwd: template,
    env: oracleEnv(root),
  })
  expect(own.exitCode, own.stderr).toBe(0)
}, 60_000)

afterAll(cleanupAll)

function projectSandbox(): Sandbox {
  const box = sandbox()
  cpSync(template, box.cwd, { recursive: true })
  return box
}

function delivery(configFile: string): unknown {
  if (!existsSync(configFile)) return undefined
  return (JSON.parse(readFileSync(configFile, 'utf8')) as { delivery?: unknown }).delivery
}

/** A config the project's installed files do not match: skills only, with commands installed. */
function writeDrift(box: Sandbox): void {
  mkdirSync(dirname(box.configFile), { recursive: true })
  writeFileSync(box.configFile, '{ "delivery": "skills" }\n')
}

const PICKER = 'What do you want to configure?'
const APPLY = 'Apply changes to this project now?'
const DRIFT = 'Global config is not applied to this project'
const DOWN = `${String.fromCharCode(0x1b)}[B`

/** "Delivery only", then "Skills only". */
const TO_SKILLS: readonly PtyKey[] = [
  { after: PICKER, send: `${DOWN}\r` },
  { after: 'Delivery mode', send: `${DOWN}\r` },
]

/** "Keep current settings (exit)". */
const KEEP: PtyKey = { after: PICKER, send: `${DOWN}${DOWN}${DOWN}\r` }

/** The pinned binary's picker under Node, as a user runs `openspec`. */
function upstreamPicker(box: Sandbox, key: PtyKey | readonly PtyKey[]): Promise<PtyRun> {
  return ptyRun([Bun.which('node') ?? 'node', openspecBinPath(), 'config', 'profile'], {
    cwd: box.cwd,
    env: { ...box.env, OPENSPEC_NO_COMPLETIONS: '1' },
    key,
  })
}

function cospecPicker(
  box: Sandbox,
  key: PtyKey | readonly PtyKey[],
  deadlineMs?: number,
): Promise<PtyRun> {
  return ptyRun(entryArgv(['config', 'profile']), {
    cwd: box.cwd,
    env: box.env,
    key,
    deadlineMs,
  })
}

/** cospec's cache directory for a run in `box`. */
function cacheOf(box: Sandbox): string {
  return join(box.env.XDG_CACHE_HOME!, 'cospec')
}

/** The picker directories left in `dir`. */
function pickerDirectories(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.startsWith('cospec-profile-'))
}

function detail(pty: PtyRun): string {
  return `exit ${pty.exitCode}\noutput: ${JSON.stringify(terminalText(pty.output))}`
}

/** cospec's own stderr lines; the binary prints no `note:`. */
function notes(pty: PtyRun): string[] {
  return terminalText(pty.output)
    .split('\n')
    .filter((line) => line.startsWith('note: '))
}

describe.skipIf(process.platform === 'win32')('the profile picker on a terminal', () => {
  // Without this row the next one would pass for nothing once a pin stops asking.
  test('the pinned binary itself asks to apply, and yes rewrites the project', async () => {
    const box = projectSandbox()
    const before = hashTree(box.cwd)
    const up = await upstreamPicker(box, [...TO_SKILLS, { after: APPLY, send: '\r' }])
    expect(up.exitCode, detail(up)).toBe(0)
    expect(terminalText(up.output), detail(up)).toContain(APPLY)
    const after = hashTree(box.cwd)
    const removed = Object.keys(before).filter((path) => !(path in after))
    expect(
      removed.filter((path) => path.startsWith('.claude/commands/opsx/')),
      detail(up),
    ).not.toEqual([])
  }, 60_000)

  test('cospec asks nothing, leaves the project alone and changes the global config', async () => {
    const box = projectSandbox()
    const before = hashTree(box.cwd)
    const co = await cospecPicker(box, TO_SKILLS)
    expect(co.exitCode, detail(co)).toBe(0)
    expect(terminalText(co.output), detail(co)).not.toContain(APPLY)
    expect(hashTree(box.cwd), detail(co)).toEqual(before)
    expect(delivery(box.configFile), detail(co)).toBe('skills')
    expect(notes(co), detail(co)).toHaveLength(1)
    for (const part of ['cospec canon', 'machine-global', "'cospec update'", 'this project'])
      expect(notes(co)[0], detail(co)).toContain(part)
    expect(readdirSync(box.tmp), detail(co)).toEqual([])
  }, 60_000)

  test('keeping an unapplied profile prints no drift warning', async () => {
    const [upBox, coBox] = [projectSandbox(), projectSandbox()]
    writeDrift(upBox)
    writeDrift(coBox)
    const up = await upstreamPicker(upBox, KEEP)
    expect(terminalText(up.output), detail(up)).toContain(DRIFT)
    const before = hashTree(coBox.cwd)
    const co = await cospecPicker(coBox, KEEP)
    expect(co.exitCode, detail(co)).toBe(0)
    expect(terminalText(co.output), detail(co)).toContain('No config changes.')
    expect(terminalText(co.output), detail(co)).not.toContain(DRIFT)
    expect(hashTree(coBox.cwd), detail(co)).toEqual(before)
    expect(notes(co), detail(co)).toHaveLength(1)
    expect(notes(co)[0], detail(co)).toContain("'cospec update'")
  }, 60_000)

  const endings: [
    label: string,
    key: PtyKey,
    exitCode: number,
    limits?: { deadlineMs: number; timeout: number },
  ][] = [
    ['Ctrl-C', { after: PICKER, send: CTRL_C }, 130],
    ['Ctrl-D', { after: PICKER, send: CTRL_D }, 130],
    ['SIGTERM to cospec', { after: PICKER, signal: 'SIGTERM' }, 143],
    // GitHub's Ubuntu runners write a core dump of the Bun child before SIGQUIT ends it.
    [
      'SIGQUIT to cospec',
      { after: PICKER, signal: 'SIGQUIT' },
      131,
      { deadlineMs: 90_000, timeout: 120_000 },
    ],
  ]
  for (const [label, key, exitCode, limits] of endings)
    test(
      `${label} at the menu exits ${exitCode} and leaves TMPDIR empty`,
      async () => {
        const box = projectSandbox()
        const co = await cospecPicker(box, key, limits?.deadlineMs)
        expect(co.exitCode, detail(co)).toBe(exitCode)
        expect(readdirSync(box.tmp), detail(co)).toEqual([])
      },
      limits?.timeout ?? 60_000,
    )

  test('a missing TMPDIR: the picker starts in a directory of the cache', async () => {
    const box = projectSandbox()
    box.env.TMPDIR = join(box.tmp, 'missing')
    const before = hashTree(box.cwd)
    const co = await cospecPicker(box, TO_SKILLS)
    expect(co.exitCode, detail(co)).toBe(0)
    expect(terminalText(co.output), detail(co)).not.toContain(APPLY)
    expect(hashTree(box.cwd), detail(co)).toEqual(before)
    expect(delivery(box.configFile), detail(co)).toBe('skills')
    expect(pickerDirectories(cacheOf(box)), detail(co)).toEqual([])
  }, 60_000)

  test('a relative XDG_CONFIG_HOME names the same file', async () => {
    const box = sandbox()
    box.env.XDG_CONFIG_HOME = 'relconf'
    const co = await cospecPicker(box, TO_SKILLS)
    expect(co.exitCode, detail(co)).toBe(0)
    expect(delivery(join(box.cwd, 'relconf', 'openspec', 'config.json')), detail(co)).toBe('skills')
    expect(readdirSync(box.tmp), detail(co)).toEqual([])
  }, 60_000)

  // The child is handed cospec's cache files by path, and starts in a directory
  // that is not cospec's. With a cache that cannot be written they are under
  // `TMPDIR`.
  const relativePaths: [label: string, set: (box: Sandbox) => void][] = [
    ['a relative XDG_CACHE_HOME', (box) => (box.env.XDG_CACHE_HOME = '../cache')],
    [
      'a relative TMPDIR and an unwritable cache',
      (box) => {
        const file = join(box.tmp, '..', 'not-a-directory')
        writeFileSync(file, '')
        box.env.XDG_CACHE_HOME = file
        mkdirSync(join(box.cwd, '..', 'scratch'))
        box.env.TMPDIR = '../scratch'
      },
    ],
  ]
  for (const [label, set] of relativePaths)
    test(`${label}: the picker still starts`, async () => {
      const box = sandbox()
      set(box)
      const co = await cospecPicker(box, TO_SKILLS)
      expect(co.exitCode, detail(co)).toBe(0)
      expect(delivery(box.configFile), detail(co)).toBe('skills')
    }, 60_000)

  test('outside a project the machine-wide note is printed once', async () => {
    const box = sandbox()
    const co = await cospecPicker(box, TO_SKILLS)
    expect(co.exitCode, detail(co)).toBe(0)
    expect(notes(co), detail(co)).toEqual(precedenceNotes('profile', []))
    expect(notes(co).join(), detail(co)).not.toContain('this project')
  }, 60_000)
})

/** What the handover child was given, read when it was spawned. */
interface Handover {
  cwd: string
  pwd: string | undefined
  /** cospec's own `PWD` at that moment. */
  ownPwd: string | undefined
  entries: string[]
}

/**
 * `runHandover` for `cospec config <argv>` in-process, in `box`, with stdout a
 * TTY: the piped spawns run for real, and the handover (the one spawn that
 * inherits stdin) is recorded and answered by `child`, never started.
 */
async function handOver(
  argv: string[],
  box: Sandbox,
  child: () => number,
  handovers: Handover[],
): Promise<number> {
  const call = planConfigCall(argv, { json: false })
  if (call.kind !== 'handover') throw new Error(`config ${argv.join(' ')} did not hand over`)
  const originalSpawn = Bun.spawn
  const originalOut = process.stdout.write
  const originalErr = process.stderr.write
  const originalEnv = { ...process.env }
  Object.assign(process.env, box.env)
  // @ts-expect-error — test-only override of Bun.spawn's overloaded signature.
  Bun.spawn = (
    cmd: string[],
    opts: { stdin?: unknown; cwd: string; env: Record<string, string> },
  ) => {
    if (opts.stdin !== 'inherit') return originalSpawn(cmd, opts as never)
    handovers.push({
      cwd: opts.cwd,
      pwd: opts.env.PWD,
      ownPwd: process.env.PWD,
      entries: readdirSync(opts.cwd),
    })
    const exitCode = child()
    return { exited: Promise.resolve(exitCode), kill: () => {} }
  }
  process.stdout.write = (() => true) as typeof process.stdout.write
  process.stderr.write = (() => true) as typeof process.stderr.write
  try {
    return await runHandover(
      { args: argv, flags: { json: false, noColor: false, cwd: box.cwd }, cwd: box.cwd },
      call,
      { stdoutIsTTY: true },
    )
  } finally {
    Bun.spawn = originalSpawn
    process.stdout.write = originalOut
    process.stderr.write = originalErr
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key]
    Object.assign(process.env, originalEnv)
  }
}

const signalListeners = (): number[] =>
  (['SIGINT', 'SIGQUIT', 'SIGTERM', 'SIGHUP'] as const).map((signal) =>
    process.listenerCount(signal),
  )

/** An empty directory outside the project, named by `PWD` too, and gone afterwards. */
function expectPrivateDirectory(handover: Handover, project: string): void {
  expect(handover.cwd).not.toBe(project)
  expect(relative(project, handover.cwd).startsWith('..')).toBe(true)
  expect(handover.entries).toEqual([])
  expect(handover.pwd).toBe(handover.cwd)
  expect(existsSync(handover.cwd)).toBe(false)
}

describe('what the handover child is given', () => {
  for (const exitCode of [0, 1, 130])
    test(`config profile: a private directory, removed, and the child’s exit ${exitCode}`, async () => {
      const box = projectSandbox()
      const handovers: Handover[] = []
      const listeners = signalListeners()
      expect(await handOver(['profile'], box, () => exitCode, handovers)).toBe(exitCode)
      expect(handovers).toHaveLength(1)
      expectPrivateDirectory(handovers[0]!, box.cwd)
      expect(signalListeners()).toEqual(listeners)
    }, 60_000)

  test('config profile: the directory is removed when the spawn throws', async () => {
    const box = projectSandbox()
    const handovers: Handover[] = []
    const listeners = signalListeners()
    const run = handOver(
      ['profile'],
      box,
      () => {
        throw new Error('spawn failed')
      },
      handovers,
    )
    await expect(run).rejects.toThrow('spawn failed')
    expect(handovers).toHaveLength(1)
    expectPrivateDirectory(handovers[0]!, box.cwd)
    expect(signalListeners()).toEqual(listeners)
  }, 60_000)

  // The picker needs no temp dir, so one that cannot take a directory must not
  // stop it. Each sets `TMPDIR` to such a path.
  const badTmpdirs: [label: string, unsupported: boolean, tmpdir: (box: Sandbox) => string][] = [
    ['missing', false, (box) => join(box.tmp, 'missing')],
    [
      'a file',
      false,
      (box) => {
        const file = join(box.tmp, 'file')
        writeFileSync(file, '')
        return file
      },
    ],
    ['too long a name', process.platform === 'win32', (box) => join(box.tmp, 'x'.repeat(300))],
    [
      'a link to itself',
      process.platform === 'win32',
      (box) => {
        const link = join(box.tmp, 'loop')
        symlinkSync(link, link)
        return link
      },
    ],
    [
      'unwritable',
      process.platform === 'win32' || process.getuid?.() === 0,
      (box) => {
        const dir = join(box.tmp, 'unwritable')
        mkdirSync(dir, { mode: 0o500 })
        return dir
      },
    ],
  ]
  for (const [label, unsupported, tmpdirOf] of badTmpdirs)
    test.skipIf(unsupported)(
      `config profile: TMPDIR is ${label}, so the directory is in the cache`,
      async () => {
        const box = projectSandbox()
        box.env.TMPDIR = tmpdirOf(box)
        // Windows reads the temp dir from these two instead.
        box.env.TEMP = box.env.TMPDIR
        box.env.TMP = box.env.TMPDIR
        const handovers: Handover[] = []
        expect(await handOver(['profile'], box, () => 0, handovers)).toBe(0)
        expect(handovers).toHaveLength(1)
        expect(dirname(handovers[0]!.cwd)).toBe(cacheOf(box))
        expectPrivateDirectory(handovers[0]!, box.cwd)
      },
      60_000,
    )

  test('config edit: the invocation directory and an untouched PWD', async () => {
    const box = projectSandbox()
    const handovers: Handover[] = []
    expect(await handOver(['edit'], box, () => 0, handovers)).toBe(0)
    expect(handovers).toHaveLength(1)
    expect(handovers[0]!.cwd).toBe(box.cwd)
    expect(handovers[0]!.pwd).toBe(handovers[0]!.ownPwd)
  }, 60_000)
})
