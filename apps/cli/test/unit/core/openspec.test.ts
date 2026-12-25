import { beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { bunIsolationFlags } from '../../../src/core/bun-isolation.ts'
import {
  assertOpenspecVersion,
  buildWrappedSpawnEnv,
  checkVersion,
  COLOR_FORCING_ENV_KEYS,
  enforceExpectation,
  localRoot,
  manifestVersion,
  openspecApplyInstructions,
  openspecArtifactInstructions,
  openspecBelow,
  OpenspecCallError,
  openspecList,
  openspecPackageDir,
  type OpenspecResult,
  openspecStatus,
  PINNED_OPENSPEC_VERSION,
  runOpenspec,
  satisfiesOpenspecRange,
  threadedArgv,
  WRAPPED_ENV,
  wrappedBunArgv,
  wrappedCallLabel,
  wrappedOpenspecVersion,
} from '../../../src/core/openspec.ts'
import { readdirPreload } from '../../../src/core/readdir-preload.ts'

function result(partial: Partial<OpenspecResult>): OpenspecResult {
  return { stdout: '', stderr: '', exitCode: 0, ...partial }
}

describe('openspecBelow', () => {
  test('a parseable version below the floor is below it', () => {
    expect(openspecBelow('1.8.9', '1.9.0')).toBe(true)
    expect(openspecBelow('1.0.0', '1.9.0')).toBe(true)
  })
  test('the floor and anything above it are not below it', () => {
    expect(openspecBelow('1.9.0', '1.9.0')).toBe(false)
    expect(openspecBelow('1.13.1', '1.9.0')).toBe(false)
    expect(openspecBelow('2.0.0-beta.1', '1.9.0')).toBe(false)
  })
  test('an unparseable version is never judged too old', () => {
    expect(openspecBelow('', '1.9.0')).toBe(false)
    expect(openspecBelow('dev', '1.9.0')).toBe(false)
  })
})

describe('satisfiesOpenspecRange', () => {
  test('accepts the floor, the pin, and everything up to the ceiling', () => {
    expect(satisfiesOpenspecRange('1.0.0')).toBe(true) // inclusive floor
    expect(satisfiesOpenspecRange('1.4.0')).toBe(true)
    expect(satisfiesOpenspecRange(PINNED_OPENSPEC_VERSION)).toBe(true) // the exact pin
    expect(satisfiesOpenspecRange('1.99.99')).toBe(true)
  })

  test('rejects below the floor and at/above the ceiling', () => {
    expect(satisfiesOpenspecRange('0.23.0')).toBe(false) // last 0.x, just below floor
    expect(satisfiesOpenspecRange('0.9.0')).toBe(false)
    expect(satisfiesOpenspecRange('2.0.0')).toBe(false) // exclusive ceiling
    expect(satisfiesOpenspecRange('2.1.0')).toBe(false)
  })

  test('fails closed on an unparseable version', () => {
    expect(satisfiesOpenspecRange('')).toBe(false)
    expect(satisfiesOpenspecRange('not-a-version')).toBe(false)
  })
})

describe('checkVersion', () => {
  test('passes on any in-range version, trimming trailing whitespace', () => {
    expect(() => checkVersion(`${PINNED_OPENSPEC_VERSION}\n`, false)).not.toThrow()
    expect(() => checkVersion('1.0.0', false)).not.toThrow()
  })

  test('throws the range-naming message below the floor', () => {
    expect(() => checkVersion('0.23.0', false)).toThrow(
      /wrapped openspec is 0\.23\.0, expected a version satisfying >=1\.0\.0 <2\.0\.0 — refusing to run/,
    )
  })

  test('throws at the 2.x ceiling', () => {
    expect(() => checkVersion('2.0.0', false)).toThrow(
      /expected a version satisfying >=1\.0\.0 <2\.0\.0/,
    )
  })

  test('drift override skips the check even for an out-of-range version', () => {
    expect(() => checkVersion('9.9.9', true)).not.toThrow()
  })
})

describe('wrappedOpenspecVersion', () => {
  test('answers the pin without starting a process', () => {
    const spawns = [spyOn(Bun, 'spawn'), spyOn(Bun, 'spawnSync')]
    try {
      expect(wrappedOpenspecVersion()).toBe(PINNED_OPENSPEC_VERSION)
      expect(() => assertOpenspecVersion()).not.toThrow()
      for (const spawn of spawns) expect(spawn).not.toHaveBeenCalled()
    } finally {
      for (const spawn of spawns) spawn.mockRestore()
    }
  })

  test('a manifest that states no version, or cannot be parsed, has none: the check refuses it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cospec-manifest-'))
    const at = (text: string): string => {
      const path = join(dir, 'package.json')
      writeFileSync(path, text)
      return manifestVersion(path)
    }
    try {
      expect(at('{"name":"x","version":"1.2.3"}')).toBe('1.2.3')
      for (const text of ['{"name":"x"}', '{"version":1}', 'null', '{ not json']) {
        expect(at(text), text).toBe('')
      }
      expect(() => checkVersion('', false)).toThrow(/wrapped openspec is <unknown>/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('an unreadable manifest is its own error, not an unknown version', () => {
    expect(() => manifestVersion('/nonexistent/package.json')).toThrow(/^ENOENT: /)
  })
})

describe('WRAPPED_ENV — the env every wrapped spawn forces', () => {
  test('silences openspec first-run stdout/stderr notices and its update check', () => {
    // Deterministic, parseable output.
    expect(WRAPPED_ENV.NO_COLOR).toBe('1')
    expect(WRAPPED_ENV.BUN_BE_BUN).toBe('1')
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
  test('is exactly the four keys it set before, and no opt-out switch beyond NO_COMPLETIONS', () => {
    expect(WRAPPED_ENV).toEqual({
      NO_COLOR: '1',
      BUN_BE_BUN: '1',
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
    expect(built.BUN_BE_BUN).toBe('1')
    expect(built.OPENSPEC_TELEMETRY).toBe('0')
    expect(built.OPENSPEC_NO_COMPLETIONS).toBe('1')
    expect(built.SOME_OTHER_VAR).toBe('kept')
  })

  test('is a no-op on color keys when the parent sets none of them', () => {
    const built = buildWrappedSpawnEnv({ HOME: '/home/x' })
    expect(built.HOME).toBe('/home/x')
    for (const key of COLOR_FORCING_ENV_KEYS) expect(built).not.toHaveProperty(key)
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

describe('binary resolution', () => {
  test('resolves the bundled openspec package by path', () => {
    const dir = openspecPackageDir()
    expect(dir).toContain('@fission-ai')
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

  test('version assertion passes so wrapped calls run', async () => {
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

describe('wrappedBunArgv — the argv of every piped wrapped call', () => {
  // The wrapped call runs in the project's directory under the executable's Bun, which reads
  // `.env` files and `bunfig.toml` there unless `--no-env-file` and `--config` say otherwise; the
  // readdir preload stays the first `--preload`, whatever else the argv carries.
  test('carries the runtime flags after the preload, ahead of the binary', () => {
    expect(wrappedBunArgv(['list', '--json'])).toEqual([
      process.execPath,
      '--preload',
      readdirPreload(),
      ...bunIsolationFlags(),
      join(openspecPackageDir(), 'bin', 'openspec.js'),
      '--no-color',
      'list',
      '--json',
    ])
  })

  test('keeps the readdir preload first and a handover preload second, the flags after both', () => {
    const argv = wrappedBunArgv(['config', 'reset'], '/p/handover.mjs')
    expect(argv.slice(0, 5)).toEqual([
      process.execPath,
      '--preload',
      readdirPreload(),
      '--preload',
      '/p/handover.mjs',
    ])
    expect(argv.slice(5, 5 + bunIsolationFlags().length)).toEqual(bunIsolationFlags())
  })
})
