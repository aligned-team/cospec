// The three opt-out switches (`NO_UPDATE_CHECK`, `NO_AUTO_CONFIG`, `NO_COMPLETIONS`, each under a
// `COSPEC_` and an `OPENSPEC_` prefix) are read in one place, `core/opt-out.ts`. So that a switch
// can never gain a second reader with a rule of its own, no other file in `src` may carry any of
// the six names in code at all, whatever shape a read takes: a member access, an index, a
// destructure, a helper call (`pick(env, 'NAME')`), `Reflect.get`, a parameter pattern, a probe.
//
// The scan reads the transpiled source, which drops comments, and flags every line that holds one
// of the six names as a string literal or identifier, and every line that builds one at runtime
// from a piece of it (`'OPENSPEC_' + 'NO_AUTO_CONFIG'`, a template `OPENSPEC_${name}`, a
// `'COSPEC_NO_' + n`, an `['OPENSPEC', 'NO', ...].join('_')`, a `k.endsWith('NO_...')` probe): a
// literal that is a prefix, a `NO_` stem or a bare switch name, outside the reader. The one
// call shape that names a switch, `optOut(env, 'NO_<NAME>')`, is the reader's own API. A runtime
// guard below backs the text scan for the three consumers. The only code allowed to name one:
//
// - the wrapped binary's environment, which sets `OPENSPEC_NO_COMPLETIONS: '1'` (`WRAPPED_ENV` in
//   `core/openspec.ts` and the two handover environments in `commands/config.ts` and
//   `commands/workset.ts`): writing a name is not reading it;
// - the `version --check` flag description in `core/command-table.ts`, which names both spellings.
//
// The vendored OpenSpec bundle is upstream's code, not cospec's, and is not scanned.

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'

import { registryUrl } from '../../../src/commands/version.ts'
import { offerCompletionTip } from '../../../src/core/completion-tip.ts'
import { installCompletion, type InstallShell } from '../../../src/core/completions/install.ts'

const SRC_DIR = resolve(import.meta.dir, '../../../src')
const READER = join(SRC_DIR, 'core/opt-out.ts')

const NAME = /\b(?:COSPEC|OPENSPEC)_NO_(?:UPDATE_CHECK|AUTO_CONFIG|COMPLETIONS)\b/

/**
 * The pieces a name can be built from at runtime, as the literals a transpiled line holds: a
 * prefix on its own or ahead of a template hole, a `NO_` stem, a bare switch name, a prefix word.
 */
const FRAGMENTS: readonly RegExp[] = [
  /["'`](?:COSPEC|OPENSPEC)_["'`]/,
  /\b(?:COSPEC|OPENSPEC)_\$\{/,
  /\b(?:COSPEC|OPENSPEC)_NO_["'`$]/,
  /["'`]_?NO_["'`]/,
  /["'`_]NO_\$\{/,
  /(?<![A-Za-z])NO_(?:UPDATE_CHECK|AUTO_CONFIG|COMPLETIONS)\b/,
  /["'`](?:COSPEC|OPENSPEC|NO|_NO|UPDATE_CHECK|AUTO_CONFIG|COMPLETIONS)["'`]/,
]

/** The reader's own API: `optOut(<env expression>, "NO_<NAME>")`, the one place a bare name is fine. */
const READER_CALL = /\boptOut\([^,()]*,\s*"NO_(?:UPDATE_CHECK|AUTO_CONFIG|COMPLETIONS)"/g

/** The only lines that may name a switch, per file (path relative to `src`, comments excluded). */
const ALLOWED: Readonly<Record<string, RegExp>> = {
  'core/openspec.ts': /^\s*OPENSPEC_NO_COMPLETIONS: "1",?$/,
  'commands/config.ts': /^\s*OPENSPEC_NO_COMPLETIONS: "1",?$/,
  'commands/workset.ts': /^\s*OPENSPEC_NO_COMPLETIONS: "1",?$/,
  'core/command-table.ts':
    /^\s*description: "Check the npm registry for a newer cospec \(COSPEC_NO_UPDATE_CHECK=1 or OPENSPEC_NO_UPDATE_CHECK=1 disables\)",?$/,
}

const transpiler = new Bun.Transpiler({ loader: 'ts' })

/** The lines of `source` (comments excluded) that name a switch and are not allowed in `file`. */
export function namingLines(source: string, file = ''): string[] {
  const allowed = ALLOWED[file]
  return transpiler
    .transformSync(source)
    .split('\n')
    .filter((line) => {
      if (allowed?.test(line)) return false
      const code = line.replace(READER_CALL, 'optOut(env)')
      return NAME.test(code) || FRAGMENTS.some((fragment) => fragment.test(code))
    })
    .map((line) => line.trim())
}

function sourceFiles(): string[] {
  return [...new Bun.Glob('**/*.ts').scanSync(SRC_DIR)]
    .map((file) => join(SRC_DIR, file))
    .filter((file) => file !== READER && !relative(SRC_DIR, file).startsWith('vendor/'))
    .toSorted()
}

describe('the scan', () => {
  test.each([
    ["if (env.COSPEC_NO_UPDATE_CHECK === '1') return"],
    ['const a = process.env.OPENSPEC_NO_COMPLETIONS'],
    ['const a = ctx.env?.OPENSPEC_NO_AUTO_CONFIG'],
    ["const a = env['OPENSPEC_NO_AUTO_CONFIG']"],
    ['const a = env["COSPEC_NO_COMPLETIONS"]'],
    ['const a = env[`COSPEC_NO_COMPLETIONS`]'],
    ['const { OPENSPEC_NO_COMPLETIONS: off } = process.env'],
    ["const has = 'COSPEC_NO_UPDATE_CHECK' in env"],
    ["Object.hasOwn(env, 'OPENSPEC_NO_COMPLETIONS')"],
    // The shapes a narrower scan missed.
    ["const v = pick(env, 'COSPEC_NO_UPDATE_CHECK')"],
    ["const v = Reflect.get(env, 'OPENSPEC_NO_AUTO_CONFIG')"],
    ["function f({ COSPEC_NO_COMPLETIONS }: Env) { return COSPEC_NO_COMPLETIONS === '1' }"],
    ['const f = ({ OPENSPEC_NO_UPDATE_CHECK }: Env) => OPENSPEC_NO_UPDATE_CHECK !== undefined'],
    ["const env = { OPENSPEC_NO_COMPLETIONS: '1', OPENSPEC_TELEMETRY: '0' }"],
    // A name built at runtime, in the reader's own style (round two).
    ["const v = env['OPENSPEC_' + 'NO_AUTO_CONFIG'] === '1'"],
    ["const n = 'NO_COMPLETIONS'; const v = env[`OPENSPEC_${n}`] === '1'"],
    ["const v = env['COSPEC_NO_' + n]"],
    ['const v = env[`COSPEC_NO_${n}`]'],
    ["const v = env[['OPENSPEC', 'NO', 'COMPLETIONS'].join('_')]"],
    ["const v = Object.entries(env).some(([k, x]) => k.endsWith('NO_UPDATE_CHECK') && x)"],
    ['const v = env[`${prefix}_NO_AUTO_CONFIG`]'],
    ["const prefixes = ['COSPEC_', 'OPENSPEC_']"],
    ["const stem = 'NO_'"],
    ["const v = Object.keys(env).filter((k) => k.startsWith('COSPEC_NO_'))"],
  ])('flags %s', (source) => {
    expect(namingLines(source).length).toBeGreaterThan(0)
  })

  test('flags a write in a file that is not on the allowlist, and a read in one that is', () => {
    const write = "export const WRAPPED = {\n  OPENSPEC_NO_COMPLETIONS: '1',\n}"
    expect(namingLines(write, 'core/other.ts')).toHaveLength(1)
    expect(namingLines(write, 'core/openspec.ts')).toEqual([])
    expect(
      namingLines("const v = env.OPENSPEC_NO_COMPLETIONS === '1'", 'core/openspec.ts'),
    ).toHaveLength(1)
    expect(namingLines("env.OPENSPEC_NO_COMPLETIONS = '1'", 'core/openspec.ts')).toHaveLength(1)
  })

  test('ignores a comment and a name that only looks like one', () => {
    expect(namingLines('// env.COSPEC_NO_UPDATE_CHECK is read in opt-out.ts\nconst a = 1')).toEqual(
      [],
    )
    expect(namingLines('/* process.env.OPENSPEC_NO_AUTO_CONFIG */ const a = 1')).toEqual([])
    expect(namingLines('/** `COSPEC_NO_COMPLETIONS` */\nexport const a = 1')).toEqual([])
    expect(namingLines('env.COSPEC_REGISTRY_URL; env.OPENSPEC_TELEMETRY')).toEqual([])
    expect(namingLines("optOut(env, 'NO_UPDATE_CHECK')")).toEqual([])
    expect(namingLines("if (optOut(ctx.env, 'NO_AUTO_CONFIG') || x) return")).toEqual([])
    expect(namingLines("const a = optOut(input.env, 'NO_COMPLETIONS')")).toEqual([])
    expect(namingLines("const a = env.NO_COLOR; const b = 'NO_PROXY'.length")).toEqual([])
    expect(namingLines("env.COSPEC_REGISTRY_URL; const p = 'COSPEC_REGISTRY_URL'")).toEqual([])
    expect(namingLines('env.XCOSPEC_NO_UPDATE_CHECKS; env.OPENSPEC_NO_COMPLETIONS_X')).toEqual([])
  })
})

describe('one reader for the opt-out switches', () => {
  test('core/opt-out.ts exists and is the reader', () => {
    expect(existsSync(READER)).toBe(true)
    expect(readFileSync(READER, 'utf8')).toMatch(/export\s+(?:function|const)\s+optOut\b/)
  })

  test('no other file in src names one of the six variables in code, outside the allowlist', () => {
    const found: string[] = []
    for (const file of sourceFiles()) {
      const rel = relative(SRC_DIR, file)
      for (const line of namingLines(readFileSync(file, 'utf8'), rel)) found.push(`${rel}: ${line}`)
    }
    expect(found).toEqual([])
  })

  test('every allowlisted line is still present, so the allowlist cannot go stale', () => {
    const stale = Object.keys(ALLOWED).filter((rel) => {
      const code = transpiler.transformSync(readFileSync(join(SRC_DIR, rel), 'utf8'))
      return !code.split('\n').some((line) => ALLOWED[rel]!.test(line))
    })
    expect(stale).toEqual([])
  })

  test('every consumer calls the reader: version, the completion tip and the completion install', () => {
    const consumers = [
      'commands/version.ts',
      'core/completion-tip.ts',
      'core/completions/install.ts',
    ]
    const missing = consumers.filter(
      (file) =>
        !/\boptOut\(/.test(transpiler.transformSync(readFileSync(join(SRC_DIR, file), 'utf8'))),
    )
    expect(missing).toEqual([])
  })
})

// The text scan cannot see a name assembled by code it does not recognise, so the three consumers
// also run against an environment that records every read of a switch key and where it came from.
// Each key is defined in the target, so any enumeration (`Object.entries`, a spread, a loop) reads
// it through the `get` trap too. A read is legitimate only with `core/opt-out.ts` on its stack.

const SWITCH_KEY = /^(?:COSPEC|OPENSPEC)_NO_(?:UPDATE_CHECK|AUTO_CONFIG|COMPLETIONS)$/

interface Spy {
  readonly env: Record<string, string | undefined>
  /** Reads of a switch key made from inside the reader, and from anywhere else. */
  readonly inside: string[]
  readonly outside: string[]
}

function spyEnv(extra: Record<string, string> = {}): Spy {
  const target: Record<string, string | undefined> = { ...extra }
  for (const prefix of ['COSPEC', 'OPENSPEC'])
    for (const name of ['NO_UPDATE_CHECK', 'NO_AUTO_CONFIG', 'NO_COMPLETIONS'])
      target[`${prefix}_${name}`] = '0'
  const inside: string[] = []
  const outside: string[] = []
  const note = (key: string | symbol): void => {
    if (typeof key !== 'string' || !SWITCH_KEY.test(key)) return
    const stack = new Error().stack ?? ''
    ;(stack.includes(READER) ? inside : outside).push(key)
  }
  const env = new Proxy(target, {
    get(t, key, receiver) {
      note(key)
      return Reflect.get(t, key, receiver)
    },
    has(t, key) {
      note(key)
      return Reflect.has(t, key)
    },
    getOwnPropertyDescriptor(t, key) {
      note(key)
      return Reflect.getOwnPropertyDescriptor(t, key)
    },
  })
  return { env, inside, outside }
}

describe('the runtime guard', () => {
  test('sees a read made outside the reader, however the key was assembled', () => {
    const spy = spyEnv()
    const name = ['NO', 'AUTO', 'CONFIG'].join('_')
    void spy.env[`OPENSPEC_${name}`]
    expect(spy.outside).toEqual(['OPENSPEC_NO_AUTO_CONFIG'])
  })

  test('sees an enumeration, an `in` probe and a descriptor read', () => {
    const spy = spyEnv()
    void Object.entries(spy.env).some(([key]) => key.endsWith('NO_UPDATE_CHECK'))
    void ('COSPEC_NO_COMPLETIONS' in spy.env)
    void Object.hasOwn(spy.env, 'OPENSPEC_NO_COMPLETIONS')
    expect(spy.outside).toContain('COSPEC_NO_UPDATE_CHECK')
    expect(spy.outside).toContain('OPENSPEC_NO_UPDATE_CHECK')
    expect(spy.outside).toContain('COSPEC_NO_COMPLETIONS')
    expect(spy.outside.filter((key) => key === 'OPENSPEC_NO_COMPLETIONS').length).toBeGreaterThan(0)
  })

  test('counts a read made by the reader as inside', async () => {
    const { optOut } = await import('../../../src/core/opt-out.ts')
    const spy = spyEnv()
    optOut(spy.env, 'NO_AUTO_CONFIG')
    expect(spy.inside).toEqual(['COSPEC_NO_AUTO_CONFIG', 'OPENSPEC_NO_AUTO_CONFIG'])
    expect(spy.outside).toEqual([])
  })
})

describe('the consumers read a switch only through the reader', () => {
  test('registryUrl (version --check)', () => {
    const spy = spyEnv()
    registryUrl(spy.env)
    expect(spy.inside.length).toBeGreaterThan(0)
    expect(spy.outside).toEqual([])
  })

  test('offerCompletionTip', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cospec-optout-reads-'))
    try {
      const spy = spyEnv()
      await offerCompletionTip({
        command: 'status',
        hidden: false,
        json: false,
        env: spy.env,
        home,
        platform: 'linux',
        stderrIsTTY: true,
        stderr: () => {},
        detectShell: async () => 'zsh',
      })
      expect(spy.inside.length).toBeGreaterThan(0)
      expect(spy.outside).toEqual([])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  test.each(['zsh', 'bash', 'fish', 'powershell'] as InstallShell[])(
    'installCompletion %s',
    (shell) => {
      const home = mkdtempSync(join(tmpdir(), 'cospec-optout-reads-'))
      try {
        const spy = spyEnv({ PROFILE: join(home, 'profile.ps1') })
        installCompletion(shell, '#compdef cospec\n', {
          env: spy.env,
          home,
          platform: 'linux',
          bashCompletionDirs: [],
        })
        expect(spy.inside.length).toBeGreaterThan(0)
        expect(spy.outside).toEqual([])
      } finally {
        rmSync(home, { recursive: true, force: true })
      }
    },
  )
})
