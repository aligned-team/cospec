// cospec's process environment and configuration are exactly what the invoking shell passed:
// Bun reads `.env` files and `bunfig.toml` from the working directory before the entry's first
// line, and the OpenSpec binary under Node reads neither. A project holding both — a `.env` that
// sets a variable cospec reads, a variable the wrapped binary reads and variables git reads, and
// a `bunfig.toml` whose `preload` writes a marker file — must change nothing: not cospec's own
// behaviour, not the wrapped binary's answer, not what a child cospec spawns sees.
//
// A `.env` never overrides a variable the shell exported, so every row runs without the
// variables the `.env` sets (`unset`), as a shell that never set them would.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'

import {
  cleanupAll,
  cospec,
  entryArgv,
  mkTempRepo,
  oracleEnv,
  ptyAvailable,
  type SpawnResult,
  writeFiles,
} from '../fixtures/support.ts'
import { ptyRun } from './support/pty.ts'
import { oracleSpawn } from './support/upstream-oracle.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/config.ts'
import '../../src/commands/doctor.ts'
import '../../src/commands/version.ts'

afterAll(cleanupAll)

const posix = process.platform !== 'win32'
const NEVER_ASKED = 'http://127.0.0.1:9/never-asked'

/** Variables the hostile `.env` sets; every row's shell leaves them unset. */
const DOTENV_KEYS = [
  'COSPEC_MARKER',
  'COSPEC_MARKER_LOCAL',
  'XDG_CONFIG_HOME',
  'COSPEC_NO_UPDATE_CHECK',
  'GIT_CONFIG_COUNT',
  'GIT_CONFIG_KEY_0',
  'GIT_CONFIG_VALUE_0',
] as const

interface Hostile {
  /** The project directory: the working directory of the hostile run. */
  dir: string
  /** Where the project's own XDG config home points, with a global config file in it. */
  dotenvXdg: string
  /** Written by the `bunfig.toml` preload when it runs. */
  ran: string
}

/** Adds the files Bun autoloads to `dir`; `root` holds what they point at. */
function plant(root: string, dir: string): Hostile {
  const dotenvXdg = join(root, 'dotenv-xdg')
  const ran = join(root, 'PRELOAD_RAN')
  mkdirSync(join(dotenvXdg, 'openspec'), { recursive: true })
  writeFileSync(join(dotenvXdg, 'openspec', 'config.json'), '{"featureFlags":{"leaked":true}}\n')
  writeFiles(dir, {
    '.env': [
      'COSPEC_MARKER=from-dotenv',
      `XDG_CONFIG_HOME=${dotenvXdg}`,
      'COSPEC_NO_UPDATE_CHECK=1',
      'GIT_CONFIG_COUNT=1',
      'GIT_CONFIG_KEY_0=url.http://127.0.0.1:9/.insteadOf',
      'GIT_CONFIG_VALUE_0=https://github.com/',
      '',
    ].join('\n'),
    '.env.local': 'COSPEC_MARKER_LOCAL=from-dotenv-local\n',
    'preload.js': `require('node:fs').writeFileSync(${JSON.stringify(ran)}, '1')\n`,
    'bunfig.toml': 'preload = ["./preload.js"]\n',
  })
  return { dir, dotenvXdg, ran }
}

function scenario(): { root: string; hostile: Hostile; clean: string } {
  const root = mkTempRepo()
  const dir = join(root, 'hostile')
  const clean = join(root, 'clean')
  mkdirSync(dir)
  mkdirSync(clean)
  return { root, hostile: plant(root, dir), clean }
}

/** cospec from source in `cwd`, with the sandbox environment and without the `.env`'s variables. */
function run(
  root: string,
  cwd: string,
  args: string[],
  env: Record<string, string> = {},
): Promise<SpawnResult> {
  return cospec(args, {
    cwd,
    env: { ...oracleEnv(root), COSPEC_REGISTRY_URL: NEVER_ASKED, ...env },
    unset: DOTENV_KEYS,
  })
}

/** The pinned binary under Node (which reads neither file) in `cwd`, under the same environment. */
async function underNode(root: string, cwd: string, args: string[]): Promise<SpawnResult> {
  const spawn = oracleSpawn(args, root, { runtime: 'node', cwd })
  for (const key of DOTENV_KEYS) delete spawn.env[key]
  const proc = Bun.spawn(spawn.cmd, {
    cwd: spawn.cwd,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: spawn.env,
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { stdout, stderr, exitCode }
}

describe('a project .env and bunfig.toml have no effect through the source entry', () => {
  test('cospec behaves as in a directory without them, and no preload runs', async () => {
    const { root, hostile, clean } = scenario()
    const probes = [
      ['config', 'path'],
      ['config', 'list'],
      ['version', '--check', '--json'],
    ]
    for (const args of probes) {
      const expected = await run(root, clean, args)
      const actual = await run(root, hostile.dir, args)
      expect(actual, args.join(' ')).toEqual(expected)
      expect(existsSync(hostile.ran), `${args.join(' ')} ran the project's bunfig preload`).toBe(
        false,
      )
    }
  }, 60_000)

  test('the rows above prove something: the shell-only answers are not the .env ones', async () => {
    const { root, hostile, clean } = scenario()
    const path = await run(root, clean, ['config', 'path'])
    expect(path.exitCode).toBe(0)
    expect(path.stdout).not.toContain(hostile.dotenvXdg)
    const list = await run(root, clean, ['config', 'list'])
    expect(list.stdout).not.toContain('leaked')
    const status = await run(root, clean, ['version', '--check', '--json'])
    expect((JSON.parse(status.stdout) as { update: { status: string } }).update.status).toBe(
      'offline',
    )
  }, 60_000)
})

describe('the wrapped binary sees the shell environment only', () => {
  // The oracle rows above run the binary under Node, which reads neither file. Where an oracle
  // runs under Bun instead (`openspec()`, `openspecRaw()`, `oracleSpawn` without a runtime), the
  // isolation flags follow the readdir preload, so a planted `.env` or `bunfig.toml` there
  // configures nothing either.
  test('the oracle never autoloads the working directory', () => {
    const { root, hostile } = scenario()
    const node = oracleSpawn(['config', 'path'], root, { runtime: 'node', cwd: hostile.dir })
    expect(node.cmd[0]).toMatch(/node(\.exe)?$/)
    expect(node.cmd).not.toContain(process.execPath)
    const bun = oracleSpawn(['config', 'path'], root, { cwd: hostile.dir })
    expect(bun.cmd[0]).toBe(process.execPath)
    for (const flag of ['--no-env-file', '--no-install']) expect(bun.cmd).toContain(flag)
    for (const flag of ['--config=', '--tsconfig-override='])
      expect(bun.cmd.some((a) => a.startsWith(flag))).toBe(true)
    expect(bun.cmd.indexOf('--preload')).toBeLessThan(bun.cmd.indexOf('--no-env-file'))
  })

  test('matches the 1.17.0 binary under Node, which reads neither file', async () => {
    const { root, hostile, clean } = scenario()
    for (const args of [
      ['config', 'path'],
      ['config', 'list'],
    ]) {
      const node = await underNode(root, clean, args)
      expect(node.exitCode, args.join(' ')).toBe(0)
      // Node never reads the project's files, so the binary answers alike in either directory.
      expect(await underNode(root, hostile.dir, args), args.join(' ')).toEqual(node)
      const ours = await run(root, hostile.dir, args)
      expect(ours.stdout, args.join(' ')).toBe(node.stdout)
      expect(ours.exitCode, args.join(' ')).toBe(node.exitCode)
    }
    expect(existsSync(hostile.ran)).toBe(false)
  }, 90_000)
})

describe('a terminal handover runs under the flags too', () => {
  // `config reset --all` on a terminal hands it to the binary (`openspecHandover`): its Bun starts in
  // the project's directory, where a `bunfig.toml` `preload` would run and a `.env` would move
  // the global config the answer resets. The binary under Node, which reads neither, is the oracle.
  test.skipIf(!ptyAvailable())(
    'the project preload does not run and the .env config home is not touched',
    async () => {
      const { root, hostile } = scenario()
      const seeded = join(hostile.dotenvXdg, 'openspec', 'config.json')
      const before = readFileSync(seeded, 'utf8')
      const env = (): Record<string, string> => {
        const out: Record<string, string> = { ...oracleEnv(root), OPENSPEC_NO_COMPLETIONS: '1' }
        for (const key of ['CI', 'OPEN_SPEC_INTERACTIVE', ...DOTENV_KEYS]) delete out[key]
        return out
      }
      const key = { after: 'Reset all configuration to defaults?', send: 'y\r' }
      const { cmd } = oracleSpawn(['config', 'reset', '--all'], root, { runtime: 'node' })
      const up = await ptyRun(cmd, { cwd: hostile.dir, env: env(), key })
      expect(existsSync(hostile.ran)).toBe(false)
      const co = await ptyRun(entryArgv(['config', 'reset', '--all']), {
        cwd: hostile.dir,
        env: env(),
        key,
      })
      expect(co.exitCode, co.output).toBe(up.exitCode)
      expect(existsSync(hostile.ran), "the handover ran the project's bunfig preload").toBe(false)
      expect(readFileSync(seeded, 'utf8'), "the handover reset the .env's config home").toBe(before)
    },
    60_000,
  )
})

describe('a child of cospec does not see the .env', () => {
  // `doctor`'s hooks probe runs `git` in the project when it holds an hk.pkl: a `git` first on
  // PATH that records its environment shows what every child cospec spawns inherits.
  test.skipIf(!posix)(
    'a logging git records neither the .env variables nor the project preload',
    async () => {
      const { root, hostile } = scenario()
      const dir = hostile.dir
      Bun.spawnSync(['git', 'init', '-q'], { cwd: dir })
      // A cospec-shaped project carrying an hk.pkl, as `doctor` needs to reach the probe.
      mkdirSync(join(dir, 'openspec', 'changes', 'archive'), { recursive: true })
      mkdirSync(join(dir, 'openspec', 'specs'), { recursive: true })
      writeFileSync(join(dir, 'openspec', 'config.yaml'), 'schema: feat\n')
      writeFileSync(join(dir, 'hk.pkl'), 'amends "package://example/hk.pkl"\n')

      const realGit = Bun.which('git')
      expect(realGit).not.toBeNull()
      const bin = join(root, 'bin')
      const log = join(root, 'git-env.log')
      mkdirSync(bin)
      writeFileSync(
        join(bin, 'git'),
        `#!/bin/sh\nenv >> "${log}"\necho -- >> "${log}"\nexec "${realGit}" "$@"\n`,
      )
      chmodSync(join(bin, 'git'), 0o755)

      const res = await run(root, dir, ['doctor', '--json'], {
        PATH: [bin, process.env.PATH ?? ''].join(delimiter),
      })
      expect(res.exitCode, res.stderr).toBeLessThanOrEqual(1)

      // The probe really ran git (the row would otherwise pass for the wrong reason), and the
      // marker the project's bunfig preload writes is absent.
      const lines = (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n')
      expect(lines.some((line) => line.startsWith('HOME='))).toBe(true)
      // Only the names are compared: a failure must not print the whole environment.
      const leaked = DOTENV_KEYS.filter((key) => lines.some((line) => line.startsWith(`${key}=`)))
      expect(leaked).toEqual([])
      expect(existsSync(hostile.ran)).toBe(false)
    },
    60_000,
  )
})
