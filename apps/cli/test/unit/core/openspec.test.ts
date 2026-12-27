import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

import { cacheRoot, ExtractionRootError } from '../../../src/core/extraction-root.ts'
import {
  OPENSPEC_CALL_ENV,
  OPENSPEC_ENTRY,
  TRANSPILER_CACHE_ENV,
} from '../../../src/core/openspec-child.ts'
import {
  buildWrappedSpawnEnv,
  COLOR_FORCING_ENV_KEYS,
  enforceExpectation,
  localRoot,
  makeWrappedScratchDir,
  openspecApplyInstructions,
  openspecArtifactInstructions,
  OpenspecCallError,
  openspecHandover,
  openspecList,
  type OpenspecResult,
  openspecSpawn,
  openspecStatus,
  PINNED_OPENSPEC_VERSION,
  runOpenspec,
  spawnOpenspec,
  threadedArgv,
  WITHHELD_BUN_ENV_KEYS,
  withoutWithheldBunEnv,
  WRAPPED_ENV,
  wrappedCallLabel,
} from '../../../src/core/openspec.ts'
import { CLI_ENTRY, SOURCE_RUN_FLAGS } from '../../fixtures/support.ts'

// The wrapped calls run the whole source entry: cli.ts's registry keeps this file selected.
import '../../../src/cli.ts'

function result(partial: Partial<OpenspecResult>): OpenspecResult {
  return { stdout: '', stderr: '', exitCode: 0, ...partial }
}

describe('WRAPPED_ENV — the env every wrapped spawn forces', () => {
  test('silences openspec first-run stdout/stderr notices and its update check', () => {
    // Deterministic, parseable output.
    expect(WRAPPED_ENV.NO_COLOR).toBe('1')
    // The telemetry notice goes to STDOUT and would corrupt every --json read;
    // the same key is what openspec's own update check reads to stay offline.
    expect(WRAPPED_ENV.OPENSPEC_TELEMETRY).toBe('0')
    // 1.10.0's completion tip goes to STDERR, which runPassthrough relays
    // verbatim — cospec must never tell a user to run bare `openspec`.
    expect(WRAPPED_ENV.OPENSPEC_NO_COMPLETIONS).toBe('1')
  })

  // The opt-out switches (core/opt-out.ts) are read by cospec, never forced on the binary: it is
  // never asked to check for an update, and its rc edit is only reached through `cospec`, which
  // does its own. The set is exactly what it was before the switches took two prefixes.
  test('is exactly three keys, and no opt-out switch beyond NO_COMPLETIONS', () => {
    expect(WRAPPED_ENV).toEqual({
      NO_COLOR: '1',
      OPENSPEC_TELEMETRY: '0',
      OPENSPEC_NO_COMPLETIONS: '1',
    })
    for (const key of Object.keys(WRAPPED_ENV))
      expect(key).not.toMatch(/^(?:COSPEC|OPENSPEC)_NO_(?:UPDATE_CHECK|AUTO_CONFIG)$/)
  })
})

describe('buildWrappedSpawnEnv — strips color-forcing env before applying WRAPPED_ENV', () => {
  test('deletes every COLOR_FORCING_ENV_KEYS entry even when the parent sets them', () => {
    const parentEnv: Record<string, string | undefined> = {
      HOME: '/home/x',
      FORCE_COLOR: '3',
      COLORTERM: 'truecolor',
      CLICOLOR: '1',
      CLICOLOR_FORCE: '1',
    }
    const built = buildWrappedSpawnEnv(parentEnv)
    for (const key of COLOR_FORCING_ENV_KEYS) expect(built).not.toHaveProperty(key)
    expect(built.HOME).toBe('/home/x')
  })

  test('still forces WRAPPED_ENV and leaves unrelated keys untouched', () => {
    const built = buildWrappedSpawnEnv({ FORCE_COLOR: '1', SOME_OTHER_VAR: 'kept' })
    expect(built.NO_COLOR).toBe('1')
    expect(built.OPENSPEC_TELEMETRY).toBe('0')
    expect(built.OPENSPEC_NO_COMPLETIONS).toBe('1')
    expect(built.SOME_OTHER_VAR).toBe('kept')
  })

  test('is a no-op on color keys when the parent sets none of them', () => {
    const built = buildWrappedSpawnEnv({ HOME: '/home/x' })
    expect(built.HOME).toBe('/home/x')
    for (const key of COLOR_FORCING_ENV_KEYS) expect(built).not.toHaveProperty(key)
  })

  test('deletes BUN_OPTIONS and BUN_INSPECT_PRELOAD', () => {
    expect(WITHHELD_BUN_ENV_KEYS).toEqual(['BUN_OPTIONS', 'BUN_INSPECT_PRELOAD'])
    const built = buildWrappedSpawnEnv({
      BUN_OPTIONS: './other.js',
      BUN_INSPECT_PRELOAD: './other.js',
      HOME: '/home/x',
    })
    for (const key of WITHHELD_BUN_ENV_KEYS) expect(built).not.toHaveProperty(key)
    expect(built.HOME).toBe('/home/x')
  })
})

describe('withoutWithheldBunEnv', () => {
  // Windows names variables without case, and a copy of `process.env` keeps the case given.
  test('matches a name in any case on Windows only', () => {
    const built = withoutWithheldBunEnv({ Bun_Options: './other.js' })
    expect(Object.keys(built)).toEqual(process.platform === 'win32' ? [] : ['Bun_Options'])
  })
})

describe('enforceExpectation', () => {
  test('accepts an allowed exit code', () => {
    expect(() => enforceExpectation('x', result({ exitCode: 0 }), { exitCodes: [0] })).not.toThrow()
  })

  test('rejects a disallowed exit code with OpenspecCallError', () => {
    expect(() => enforceExpectation('x', result({ exitCode: 2 }), { exitCodes: [0] })).toThrow(
      OpenspecCallError,
    )
  })

  test('rejects a forbidden stdout pattern even on exit 0', () => {
    expect(() =>
      enforceExpectation('x', result({ stdout: 'Aborted. No files were changed.' }), {
        exitCodes: [0],
        denyStdout: [/\bAborted\b/],
      }),
    ).toThrow(/forbidden pattern/)
  })
})

describe('wrapped calls against the real binary', () => {
  let cwd: string

  beforeAll(async () => {
    cwd = mkdtempSync(join(tmpdir(), 'cospec-openspec-'))
    await runOpenspec(['init', '--tools', 'none'], { cwd, expect: { exitCodes: [0] } })
    await runOpenspec(['new', 'change', 'try-it', '--description', 'try it'], {
      cwd,
      expect: { exitCodes: [0] },
    })
    const changeDir = join(cwd, 'openspec', 'changes', 'try-it')
    writeFileSync(
      join(changeDir, 'proposal.md'),
      '## Why\n\nBecause we must exercise the JSON parsers end to end here now.\n\n' +
        '## What Changes\n\n- a thing\n\n## Impact\n\n- files\n',
    )
    writeFileSync(join(changeDir, 'tasks.md'), '## 1. Group\n\n- [ ] 1.1 do\n- [x] 1.2 done\n')
    mkdirSync(join(changeDir, 'specs', 'widget'), { recursive: true })
    writeFileSync(
      join(changeDir, 'specs', 'widget', 'spec.md'),
      '## ADDED Requirements\n\n### Requirement: Widget works\nThe system SHALL widget.\n\n' +
        '#### Scenario: basic\n- **WHEN** x\n- **THEN** y\n',
    )
  })

  test('a wrapped call runs the pin', async () => {
    const res = await runOpenspec(['--version'], { cwd, expect: { exitCodes: [0] } })
    expect(res.stdout.trim()).toBe(PINNED_OPENSPEC_VERSION)
  }, 30_000)

  test('openspecStatus returns the typed status shape', async () => {
    const status = await openspecStatus(localRoot(cwd), 'try-it')
    expect(status.changeName).toBe('try-it')
    expect(status.schemaName).toBe('spec-driven')
    expect(Array.isArray(status.applyRequires)).toBe(true)
    const proposal = status.artifacts.find((a) => a.id === 'proposal')
    expect(proposal?.status).toBe('done')
  }, 30_000)

  test('openspecList returns the typed list shape', async () => {
    const list = await openspecList(localRoot(cwd))
    const entry = list.changes.find((c) => c.name === 'try-it')
    expect(entry?.totalTasks).toBe(2)
    expect(entry?.completedTasks).toBe(1)
  }, 30_000)

  test('openspecApplyInstructions returns state and contextFiles', async () => {
    const answer = await openspecApplyInstructions(localRoot(cwd), 'try-it')
    if (!('instructions' in answer)) throw new Error(JSON.stringify(answer))
    const apply = answer.instructions
    expect(apply.state).toBe('ready')
    expect(apply.progress).toEqual({ total: 2, complete: 1, remaining: 1 })
    expect(apply.contextFiles.proposal?.[0]).toContain('proposal.md')
  }, 30_000)

  test('openspecApplyInstructions answers a refusal with the failure document', async () => {
    const answer = await openspecApplyInstructions(localRoot(cwd), 'no-such-change')
    if (!('refused' in answer)) throw new Error(JSON.stringify(answer))
    expect(answer.refused.status[0]).toMatchObject({ severity: 'error', code: 'change_error' })
  }, 30_000)

  test('openspecArtifactInstructions returns template and instruction', async () => {
    const artifact = await openspecArtifactInstructions(localRoot(cwd), 'proposal', 'try-it')
    expect(artifact.artifactId).toBe('proposal')
    expect(typeof artifact.template).toBe('string')
    expect(artifact.template.length).toBeGreaterThan(0)
  }, 30_000)

  test('a disallowed exit code throws OpenspecCallError', async () => {
    await expect(openspecStatus(localRoot(cwd), 'does-not-exist-change')).rejects.toBeInstanceOf(
      OpenspecCallError,
    )
  }, 30_000)
})

describe('threading flags onto a wrapped call', () => {
  test('threaded flags land right after the command path, ahead of every user token', () => {
    expect(threadedArgv(['templates'], ['--json', '--no-color'])).toEqual([
      'templates',
      '--json',
      '--no-color',
    ])
    // A dangling value-taking flag stays dangling: the binary refuses it.
    expect(threadedArgv(['store', 'setup'], ['--json'], ['s1', '--path'])).toEqual([
      'store',
      'setup',
      '--json',
      's1',
      '--path',
    ])
    expect(threadedArgv(['show'], ['--store', 's'], ['c1', '--type'])).toEqual([
      'show',
      '--store',
      's',
      'c1',
      '--type',
    ])
  })

  test('threaded flags precede a user -- and never land among its operands', () => {
    expect(threadedArgv(['show'], ['--store', 's'], ['foo', '--', '--json', '--'])).toEqual([
      'show',
      '--store',
      's',
      'foo',
      '--',
      '--json',
      '--',
    ])
  })

  test('a wrapped-call label never spells a bare openspec command', () => {
    const label = wrappedCallLabel(['store', 'register', '--json', '.', '--id'])
    expect(label).toContain('store register --json . --id')
    expect(label).not.toMatch(/\bopenspec\b/)
  })
})

describe('openspecSpawn: the one place the OpenSpec entry is started from', () => {
  const places = () => ({ cache: cacheRoot(), temp: resolve(tmpdir()) })

  /** The call a spawn's environment carries. */
  const call = (env: Record<string, string | undefined>): unknown =>
    JSON.parse(env[OPENSPEC_CALL_ENV]!)

  test('from source: the entry under the four flags, then the hidden word', () => {
    const { cmd, env } = openspecSpawn(['config', 'edit'], { HOME: '/home/x' })
    expect(cmd).toEqual([
      process.execPath,
      ...SOURCE_RUN_FLAGS,
      CLI_ENTRY,
      OPENSPEC_ENTRY,
      'config',
      'edit',
    ])
    expect(env).toEqual({
      HOME: '/home/x',
      [TRANSPILER_CACHE_ENV]: '0',
      [OPENSPEC_CALL_ENV]: env[OPENSPEC_CALL_ENV],
    })
    expect(call(env)).toEqual({
      parent: process.pid,
      prompts: false,
      places: places(),
      transpilerCache: null,
    })
  })

  test('from source: the call carries the transpiler cache variable it turns off', () => {
    const { env } = openspecSpawn([], { [TRANSPILER_CACHE_ENV]: '/bun-cache' })
    expect(env[TRANSPILER_CACHE_ENV]).toBe('0')
    expect(call(env)).toMatchObject({ transpilerCache: '/bun-cache' })
  })

  test('compiled: the executable is the entry and takes no runtime flag', () => {
    const { cmd, env } = openspecSpawn(['list'], {}, { standalone: true, prompts: true })
    expect(cmd).toEqual([process.execPath, OPENSPEC_ENTRY, 'list'])
    expect(env).not.toHaveProperty(TRANSPILER_CACHE_ENV)
    expect(call(env)).toEqual({ parent: process.pid, prompts: true, places: places() })
  })

  test('withholds BUN_OPTIONS and BUN_INSPECT_PRELOAD, and replaces a leftover marker', () => {
    const { env } = openspecSpawn([], {
      BUN_OPTIONS: './other.js',
      BUN_INSPECT_PRELOAD: './other.js',
      [OPENSPEC_CALL_ENV]: 'leftover',
    })
    for (const key of WITHHELD_BUN_ENV_KEYS) expect(env).not.toHaveProperty(key)
    expect(call(env)).toMatchObject({ parent: process.pid })
  })

  test('resolves a relative cache against this directory, for a run that has another', () => {
    const previous = process.env.XDG_CACHE_HOME
    process.env.XDG_CACHE_HOME = 'relcache'
    try {
      const { places: sent } = call(openspecSpawn([], {}).env) as {
        places: { cache: string; temp: string }
      }
      expect(sent.cache).toBe(resolve('relcache', 'cospec'))
      expect(isAbsolute(sent.temp)).toBe(true)
    } finally {
      if (previous === undefined) delete process.env.XDG_CACHE_HOME
      else process.env.XDG_CACHE_HOME = previous
    }
  })

  test('openspecHandover: the invoking environment, telemetry and the tip off, prompts on', () => {
    const { cmd, env } = openspecHandover(['config', 'edit'], { PWD: '/elsewhere' })
    expect(cmd.slice(cmd.indexOf(OPENSPEC_ENTRY))).toEqual([OPENSPEC_ENTRY, 'config', 'edit'])
    expect(env).toEqual({
      ...withoutWithheldBunEnv(process.env),
      PWD: '/elsewhere',
      OPENSPEC_TELEMETRY: '0',
      OPENSPEC_NO_COMPLETIONS: '1',
      [TRANSPILER_CACHE_ENV]: '0',
      [OPENSPEC_CALL_ENV]: env[OPENSPEC_CALL_ENV],
    })
    expect(call(env)).toMatchObject({ parent: process.pid, prompts: true })
  })

  test('openspecHandover sets spelled only when asked', () => {
    expect(call(openspecHandover(['workset', 'open']).env)).not.toHaveProperty('spelled')
    const asked = openspecHandover(['workset', 'open'], {}, { spelled: true })
    expect(call(asked.env)).toMatchObject({ prompts: true, spelled: true })
  })

  test.each([
    ['a plain call', undefined, false],
    ['a call that may prompt', true, true],
  ])('%s is piped with --no-color ahead of its arguments', async (_, prompts, marked) => {
    const spawn = Bun.spawn
    let seen: { cmd: string[]; env: Record<string, string | undefined> } | undefined
    // @ts-expect-error — test-only override of Bun.spawn's overloaded signature.
    Bun.spawn = (cmd: string[], opts: { env: Record<string, string> }) => {
      seen = { cmd, env: opts.env }
      return {
        stdout: new Response('').body,
        stderr: new Response('').body,
        exited: Promise.resolve(0),
      }
    }
    try {
      await spawnOpenspec(['list', '--json'], '/repo', { prompts })
    } finally {
      Bun.spawn = spawn
    }
    const argv = seen!.cmd.slice(seen!.cmd.indexOf(OPENSPEC_ENTRY))
    expect(argv).toEqual([OPENSPEC_ENTRY, '--no-color', 'list', '--json'])
    expect(seen!.env).toMatchObject(WRAPPED_ENV)
    expect(call(seen!.env)).toMatchObject({ prompts: marked })
  })
})

describe.skipIf(process.platform === 'win32')(
  'when the schema files can be written nowhere',
  () => {
    const root = mkdtempSync(join(tmpdir(), 'cospec-nowhere-'))
    const file = join(root, 'file')
    writeFileSync(file, '')
    const KEYS = ['XDG_CACHE_HOME', 'TMPDIR'] as const
    const saved = KEYS.map((key) => [key, process.env[key]] as const)

    afterEach(() => {
      for (const [key, value] of saved)
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
    })

    const nowhere = (cache: string = file): void => {
      process.env.XDG_CACHE_HOME = cache
      process.env.TMPDIR = join(root, 'missing')
    }

    test('a wrapped call that needs them throws ExtractionRootError, as cospec’s own', async () => {
      nowhere()
      await expect(runOpenspec(['schemas'], { cwd: root })).rejects.toBeInstanceOf(
        ExtractionRootError,
      )
    }, 30_000)

    test('a wrapped call that needs none answers', async () => {
      nowhere()
      const res = await runOpenspec(['config', 'path'], { cwd: root })
      expect(res.stdout).toContain('config.json')
    }, 30_000)

    test('a scratch directory that cannot be made says why the files cannot be written', () => {
      nowhere()
      expect(() => makeWrappedScratchDir('cospec-x-')).toThrow(ExtractionRootError)
    })

    test('with a usable cache, a scratch directory fails with its own errno', () => {
      const cache = join(root, 'cache')
      nowhere(cache)
      expect(() => makeWrappedScratchDir('cospec-x-')).toThrow(
        expect.objectContaining({ code: 'ENOENT' }),
      )
      expect(existsSync(join(cache, 'cospec'))).toBe(true)
      rmSync(cache, { recursive: true, force: true })
    })
  },
)
