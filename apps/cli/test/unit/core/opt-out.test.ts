// The one reader of the three opt-out switches (`NO_UPDATE_CHECK`, `NO_AUTO_CONFIG`,
// `NO_COMPLETIONS`), each accepted as `COSPEC_<NAME>` and `OPENSPEC_<NAME>`, with a rule per
// spelling:
//
// - `OPENSPEC_<NAME>` has exactly the effect the pinned 1.17.0 binary gives that value, so an
//   existing OpenSpec environment behaves unchanged: `NO_UPDATE_CHECK` on for any defined value,
//   `NO_AUTO_CONFIG` and `NO_COMPLETIONS` on for exactly `1`. The one superset is that cospec
//   also applies `NO_AUTO_CONFIG` to its PowerShell profile edit, which the binary does not.
// - `COSPEC_<NAME>` is cospec's own rule: on when set, non-empty and not `0`.
//
// Either spelling being on turns the switch on. Each rule below is a literal table of values, and
// the pinned dist is read to prove the table is upstream's.

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { installCompletion } from '../../../src/core/completions/install.ts'
import { openspecPackageDir } from '../../fixtures/openspec-package.ts'
import {
  COSPEC_ON,
  OPENSPEC_ON,
  OPT_OUT_NAMES,
  optOutCases,
  VALUES,
} from '../../fixtures/opt-out-matrix.ts'

type Env = Record<string, string | undefined>
type OptOut = (env: Env, name: string) => boolean

// A literal dynamic import, so each test fails on its own while the module is missing and
// `bun test --changed` still follows the edge.
async function reader(): Promise<OptOut> {
  const mod = (await import('../../../src/core/opt-out.ts')) as { optOut: OptOut }
  return mod.optOut
}

describe('OPENSPEC_ spelling: exactly what the 1.17.0 binary does with the value', () => {
  // `[value, on]`, the whole of upstream's rule for the switch.
  const UPSTREAM: Record<string, readonly (readonly [string, boolean])[]> = {
    // version-check.js: `process.env.OPENSPEC_NO_UPDATE_CHECK !== undefined` -> check off.
    NO_UPDATE_CHECK: [
      ['1', true],
      ['true', true],
      ['yes', true],
      ['false', true],
      ['2', true],
      [' 1', true],
      ['0', true],
      ['', true],
    ],
    // zsh-installer.js and bash-installer.js: `=== '1'` -> no rc edit.
    NO_AUTO_CONFIG: [
      ['1', true],
      ['true', false],
      ['yes', false],
      ['false', false],
      ['2', false],
      [' 1', false],
      ['0', false],
      ['', false],
    ],
    // completion-tip.js: `=== '1'` -> no tip.
    NO_COMPLETIONS: [
      ['1', true],
      ['true', false],
      ['yes', false],
      ['false', false],
      ['2', false],
      [' 1', false],
      ['0', false],
      ['', false],
    ],
  }

  for (const name of OPT_OUT_NAMES) {
    test.each(UPSTREAM[name]!)(`OPENSPEC_${name}=%p is on: %p`, async (value, on) => {
      const optOut = await reader()
      expect(optOut({ [`OPENSPEC_${name}`]: value }, name)).toBe(on)
    })

    test(`OPENSPEC_${name} unset is off`, async () => {
      const optOut = await reader()
      expect(optOut({}, name)).toBe(false)
      expect(optOut({ [`OPENSPEC_${name}`]: undefined }, name)).toBe(false)
    })

    test(`${name}: the fixture's OPENSPEC_ table is this table`, () => {
      const on = UPSTREAM[name]!.filter(([, isOn]) => isOn).map(([value]) => value)
      expect([...OPENSPEC_ON[name]].toSorted()).toEqual(on.toSorted())
    })
  }
})

describe('COSPEC_ spelling: set, non-empty and not 0', () => {
  for (const name of OPT_OUT_NAMES) {
    test.each(['1', '2', 'true', 'false', 'yes', 'no', ' 1', 'TRUE', ' '])(
      `COSPEC_${name}=%p is on`,
      async (value) => {
        const optOut = await reader()
        expect(optOut({ [`COSPEC_${name}`]: value }, name)).toBe(true)
      },
    )

    test.each([undefined, '', '0'])(`COSPEC_${name}=%p is off`, async (value) => {
      const optOut = await reader()
      expect(optOut({ [`COSPEC_${name}`]: value }, name)).toBe(false)
    })
  }

  test('the fixture table is the rule', () => {
    expect([...COSPEC_ON].toSorted()).toEqual(
      VALUES.filter((v) => v !== undefined && v !== '' && v !== '0').toSorted(),
    )
  })
})

describe('both prefixes together', () => {
  test.each(OPT_OUT_NAMES)('%s: either prefix being on turns it on', async (name) => {
    const optOut = await reader()
    expect(optOut({ [`COSPEC_${name}`]: '1', [`OPENSPEC_${name}`]: '1' }, name)).toBe(true)
    expect(optOut({ [`COSPEC_${name}`]: '1' }, name)).toBe(true)
    expect(optOut({ [`OPENSPEC_${name}`]: '1' }, name)).toBe(true)
  })

  test.each(OPT_OUT_NAMES)(
    '%s: a value that is off under one prefix never overrides an on under the other',
    async (name) => {
      const optOut = await reader()
      expect(optOut({ [`COSPEC_${name}`]: '0', [`OPENSPEC_${name}`]: '1' }, name)).toBe(true)
      expect(optOut({ [`COSPEC_${name}`]: '1', [`OPENSPEC_${name}`]: '0' }, name)).toBe(true)
      expect(optOut({ [`COSPEC_${name}`]: '', [`OPENSPEC_${name}`]: '1' }, name)).toBe(true)
    },
  )

  test.each(['NO_AUTO_CONFIG', 'NO_COMPLETIONS'])(
    '%s: OPENSPEC_ true is off, so COSPEC_ 0 plus OPENSPEC_ true stays off',
    async (name) => {
      const optOut = await reader()
      expect(optOut({ [`COSPEC_${name}`]: '0', [`OPENSPEC_${name}`]: 'true' }, name)).toBe(false)
    },
  )

  test('NO_UPDATE_CHECK: an OPENSPEC_ 0 turns it on even beside COSPEC_ 0, as in OpenSpec', async () => {
    const optOut = await reader()
    expect(
      optOut({ COSPEC_NO_UPDATE_CHECK: '0', OPENSPEC_NO_UPDATE_CHECK: '0' }, 'NO_UPDATE_CHECK'),
    ).toBe(true)
  })

  test('the whole matrix agrees with the per-spelling tables', async () => {
    const optOut = await reader()
    const wrong: string[] = []
    for (const name of OPT_OUT_NAMES)
      for (const c of optOutCases(name))
        if (optOut(c.env, name) !== c.on) wrong.push(`${c.label}: wanted ${c.on}`)
    expect(wrong).toEqual([])
  })
})

describe('names stay separate', () => {
  test('a switch is not turned on by another switch, by the bare name, or by another prefix', async () => {
    const optOut = await reader()
    expect(
      optOut({ COSPEC_NO_COMPLETIONS: '1', OPENSPEC_NO_COMPLETIONS: '1' }, 'NO_AUTO_CONFIG'),
    ).toBe(false)
    expect(optOut({ NO_UPDATE_CHECK: '1', COSPEC_NO_UPDATE_CHECKS: '1' }, 'NO_UPDATE_CHECK')).toBe(
      false,
    )
    expect(
      optOut({ XCOSPEC_NO_UPDATE_CHECK: '1', OPENCODE_NO_UPDATE_CHECK: '1' }, 'NO_UPDATE_CHECK'),
    ).toBe(false)
  })

  test('reads only the env it is given, never the process environment', async () => {
    const optOut = await reader()
    const before = process.env.COSPEC_NO_UPDATE_CHECK
    process.env.COSPEC_NO_UPDATE_CHECK = '1'
    try {
      expect(optOut({}, 'NO_UPDATE_CHECK')).toBe(false)
    } finally {
      if (before === undefined) delete process.env.COSPEC_NO_UPDATE_CHECK
      else process.env.COSPEC_NO_UPDATE_CHECK = before
    }
  })
})

describe('no switch a user set before this change turns off', () => {
  // Each reader's rule before the reader existed, as it ran: `registryUrl` took any value but
  // empty and `0` under COSPEC_NO_UPDATE_CHECK; the completion tip and the rc edit took exactly
  // `1` under OPENSPEC_NO_COMPLETIONS and OPENSPEC_NO_AUTO_CONFIG.
  const before: Record<string, (v: string | undefined) => boolean> = {
    COSPEC_NO_UPDATE_CHECK: (v) => v !== undefined && v !== '' && v !== '0',
    OPENSPEC_NO_COMPLETIONS: (v) => v === '1',
    OPENSPEC_NO_AUTO_CONFIG: (v) => v === '1',
  }

  for (const [variable, wasOn] of Object.entries(before)) {
    const name = variable.replace(/^(COSPEC|OPENSPEC)_/, '')
    test.each([...VALUES, ' ', 'on', 'no'])(
      `${variable}=%p keeps every value that was on, on`,
      async (value) => {
        const optOut = await reader()
        if (wasOn(value)) expect(optOut({ [variable]: value }, name)).toBe(true)
      },
    )
  }
})

describe('no rc edit a user was protected from before this change is lost, on any shell', () => {
  // Before the reader, `installCompletion` took exactly `1` under OPENSPEC_NO_AUTO_CONFIG for
  // every shell cospec wires, PowerShell included (the binary's PowerShell installer reads no
  // such switch, so this is cospec's own, wider protection).
  test.each(['zsh', 'bash', 'powershell'] as const)(
    '%s: OPENSPEC_NO_AUTO_CONFIG=1 still stops the rc edit',
    (shell) => {
      const home = mkdtempSync(join(tmpdir(), 'cospec-optout-'))
      try {
        const profile = join(home, 'profile.ps1')
        const result = installCompletion(shell, '#compdef cospec\n', {
          env: { OPENSPEC_NO_AUTO_CONFIG: '1', PROFILE: profile },
          home,
          platform: 'linux',
          bashCompletionDirs: [],
        })
        expect(result.rc[0]!.status).toBe('disabled')
        expect(existsSync(result.rc[0]!.path)).toBe(false)
      } finally {
        rmSync(home, { recursive: true, force: true })
      }
    },
  )
})

describe('against the pinned binary', () => {
  const dist = (file: string): string =>
    readFileSync(join(openspecPackageDir(), 'dist', file), 'utf8')

  test('NO_UPDATE_CHECK: upstream turns the check off for any defined value, before anything else', () => {
    const source = dist('core/version-check.js')
    expect(source).toContain('process.env.OPENSPEC_NO_UPDATE_CHECK !== undefined')
    // It is the first test in `isCheckEnabled`, ahead of the explicit `requested` path.
    const fn = source.slice(source.indexOf('function isCheckEnabled'))
    expect(fn.indexOf('OPENSPEC_NO_UPDATE_CHECK')).toBeLessThan(fn.indexOf('if (requested)'))
  })

  test('NO_COMPLETIONS and NO_AUTO_CONFIG: upstream reads exactly 1', () => {
    expect(dist('core/completion-tip.js')).toContain("process.env.OPENSPEC_NO_COMPLETIONS === '1'")
    for (const shell of ['zsh', 'bash'])
      expect(dist(`core/completions/installers/${shell}-installer.js`)).toContain(
        "process.env.OPENSPEC_NO_AUTO_CONFIG === '1'",
      )
  })

  test('NO_AUTO_CONFIG: upstream installers for fish and PowerShell make no such check', () => {
    for (const shell of ['fish', 'powershell'])
      expect(dist(`core/completions/installers/${shell}-installer.js`)).not.toContain(
        'NO_AUTO_CONFIG',
      )
  })
})
