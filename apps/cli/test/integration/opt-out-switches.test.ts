// The three opt-out switches, end to end and against the pinned binary: `NO_UPDATE_CHECK`
// (`version --check`), `NO_AUTO_CONFIG` (the rc edit of `completion install`) and `NO_COMPLETIONS`
// (the completion tip), each as `COSPEC_<NAME>` and `OPENSPEC_<NAME>` (core/opt-out.ts).
//
// The `OPENSPEC_` spelling has exactly the effect the binary gives the value, so every row runs the
// binary and cospec on the same input and requires the same outcome, for each of the values 1,
// true, yes, 0, the empty string, 2 and ' 1' (`NO_UPDATE_CHECK`: any defined value is on;
// `NO_AUTO_CONFIG` and `NO_COMPLETIONS`: exactly `1`). One deliberate superset: the binary's
// PowerShell installer does not read `NO_AUTO_CONFIG` at all, and cospec still honours it there as
// before, so those rows require only that cospec never edits where the binary leaves the profile
// alone. The `COSPEC_` spelling is cospec's own rule (set, non-empty, not
// `0`), which the binary does not read, so those rows check cospec against that rule alone.
//
// Every run is under a home sandbox, so nothing reaches the real home or the real registry.

import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { bunIsolationFlags } from '../../src/core/bun-isolation.ts'
import { COSPEC_ON } from '../fixtures/opt-out-matrix.ts'
import {
  cleanup,
  entryArgv,
  homeCospec,
  homeOpenspec,
  type HomeSandbox,
  homeSandbox,
  openspecBinPath,
  ptyAvailable,
  ptyRun,
} from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/completion.ts'
import '../../src/commands/schemas.ts'
import '../../src/commands/version.ts'

const sandboxes: HomeSandbox[] = []
const pty = ptyAvailable() ? test : test.skip
const VALUES = ['1', 'true', 'yes', '0', '', '2', ' 1'] as const
const NEVER_ASKED = 'http://127.0.0.1:9/never-asked'

function sandbox(): HomeSandbox {
  const sb = homeSandbox()
  sandboxes.push(sb)
  return sb
}

afterEach(() => {
  for (const sb of sandboxes.splice(0)) cleanup(sb.root)
})

// --- NO_AUTO_CONFIG: does `completion install <shell>` edit the rc file? -----------------------

const RC = { zsh: '.zshrc', bash: '.bashrc', powershell: 'profile.ps1' } as const
type RcShell = keyof typeof RC

async function rcEditedBy(
  who: 'binary' | 'cospec',
  shell: RcShell,
  env: Record<string, string>,
): Promise<boolean> {
  const sb = sandbox()
  const args = ['completion', 'install', shell]
  // PowerShell's profile is named by `PROFILE`; both tools read it.
  const full = { ...env, PROFILE: join(sb.home, RC.powershell) }
  const result =
    who === 'binary'
      ? await homeOpenspec(sb, args, { cwd: sb.root, env: full })
      : await homeCospec(sb, args, { cwd: sb.root, env: full })
  expect(result.exitCode).toBe(0)
  return existsSync(join(sb.home, RC[shell]))
}

describe('NO_AUTO_CONFIG against the binary', () => {
  for (const shell of ['zsh', 'bash', 'powershell'] as const) {
    test.each(VALUES)(
      `${shell}: OPENSPEC_NO_AUTO_CONFIG=%p: cospec edits the rc file exactly when the binary does`,
      async (value) => {
        const env = { OPENSPEC_NO_AUTO_CONFIG: value }
        const binary = await rcEditedBy('binary', shell, env)
        const ours = await rcEditedBy('cospec', shell, env)
        // The binary's PowerShell installer makes no check, so there cospec may protect more
        // than it does (a deliberate superset), never less: it never edits where the binary
        // leaves the profile alone. On zsh and bash the two agree.
        if (shell === 'powershell') expect(binary || !ours).toBe(true)
        else expect(ours).toBe(binary)
      },
      60_000,
    )

    test.each(VALUES)(
      `${shell}: COSPEC_NO_AUTO_CONFIG=%p leaves the rc file alone exactly when set, non-empty and not 0`,
      async (value) => {
        expect(await rcEditedBy('cospec', shell, { COSPEC_NO_AUTO_CONFIG: value })).toBe(
          !COSPEC_ON.includes(value),
        )
      },
      60_000,
    )
  }

  test('cospec leaves the PowerShell profile alone for OPENSPEC_NO_AUTO_CONFIG=1, which the binary does not', async () => {
    expect(await rcEditedBy('cospec', 'powershell', { OPENSPEC_NO_AUTO_CONFIG: '1' })).toBe(false)
    expect(await rcEditedBy('cospec', 'powershell', { OPENSPEC_NO_AUTO_CONFIG: 'true' })).toBe(true)
  }, 60_000)

  test('the rows above prove something: the binary leaves bash and zsh alone for 1 only, and never PowerShell', async () => {
    expect(await rcEditedBy('binary', 'zsh', { OPENSPEC_NO_AUTO_CONFIG: '1' })).toBe(false)
    expect(await rcEditedBy('binary', 'zsh', { OPENSPEC_NO_AUTO_CONFIG: 'true' })).toBe(true)
    expect(await rcEditedBy('binary', 'powershell', { OPENSPEC_NO_AUTO_CONFIG: '1' })).toBe(true)
  }, 60_000)

  test('the binary reads only the OPENSPEC_ spelling, so COSPEC_NO_AUTO_CONFIG is cospec-only', async () => {
    expect(await rcEditedBy('binary', 'zsh', { COSPEC_NO_AUTO_CONFIG: '1' })).toBe(true)
  }, 60_000)
})

// --- NO_UPDATE_CHECK: `version --check --json` ---------------------------------------------------

async function updateStatus(
  who: 'binary' | 'cospec',
  env: Record<string, string>,
): Promise<string> {
  const sb = sandbox()
  const args = ['version', '--check', '--json']
  const opts = { cwd: sb.root, env: { COSPEC_REGISTRY_URL: NEVER_ASKED, ...env } }
  const result =
    who === 'binary' ? await homeOpenspec(sb, args, opts) : await homeCospec(sb, args, opts)
  expect(result.exitCode).toBe(0)
  return (JSON.parse(result.stdout) as { update: { status: string } }).update.status
}

describe('NO_UPDATE_CHECK against the binary', () => {
  test.each(VALUES)(
    'OPENSPEC_NO_UPDATE_CHECK=%p: the binary is disabled for any defined value',
    async (value) => {
      expect(await updateStatus('binary', { OPENSPEC_NO_UPDATE_CHECK: value })).toBe('disabled')
    },
    60_000,
  )

  test.each(VALUES)(
    'OPENSPEC_NO_UPDATE_CHECK=%p: cospec reports the same status as the binary',
    async (value) => {
      const env = { OPENSPEC_NO_UPDATE_CHECK: value }
      expect(await updateStatus('cospec', env)).toBe(await updateStatus('binary', env))
    },
    60_000,
  )

  test('the check is not disabled with no switch set, so the rows above prove something', async () => {
    expect(await updateStatus('cospec', {})).toBe('offline')
  }, 60_000)

  test.each(VALUES)(
    'COSPEC_NO_UPDATE_CHECK=%p disables exactly when set, non-empty and not 0',
    async (value) => {
      expect(await updateStatus('cospec', { COSPEC_NO_UPDATE_CHECK: value })).toBe(
        COSPEC_ON.includes(value) ? 'disabled' : 'offline',
      )
    },
    60_000,
  )

  test('a value off under COSPEC_ never overrides an on under OPENSPEC_', async () => {
    for (const cospec of ['0', ''])
      expect(
        await updateStatus('cospec', {
          COSPEC_NO_UPDATE_CHECK: cospec,
          OPENSPEC_NO_UPDATE_CHECK: '1',
        }),
      ).toBe('disabled')
    expect(
      await updateStatus('cospec', { COSPEC_NO_UPDATE_CHECK: '1', OPENSPEC_NO_UPDATE_CHECK: '0' }),
    ).toBe('disabled')
  }, 60_000)

  test('the disabled document carries the same keys the binary prints', async () => {
    const sb = sandbox()
    const run = async (who: 'binary' | 'cospec') => {
      const opts = { cwd: sb.root, env: { OPENSPEC_NO_UPDATE_CHECK: '1' } }
      const args = ['version', '--check', '--json']
      const result =
        who === 'binary' ? await homeOpenspec(sb, args, opts) : await homeCospec(sb, args, opts)
      return (JSON.parse(result.stdout) as { update: unknown }).update
    }
    expect(await run('cospec')).toEqual(await run('binary'))
  }, 60_000)
})

// --- NO_COMPLETIONS: the first-run tip on a terminal ----------------------------------------------

async function tipShownBy(who: 'binary' | 'cospec', env: Record<string, string>): Promise<boolean> {
  const sb = sandbox()
  const cmd =
    who === 'binary'
      ? [process.execPath, ...bunIsolationFlags(), openspecBinPath(), 'schemas']
      : entryArgv(['schemas'])
  const result = await ptyRun(sb, cmd, {
    cwd: sb.root,
    env: { SHELL: '/bin/zsh', OPENSPEC_TELEMETRY: '0', ...env },
    unset: ['CI'],
  })
  return result.output.includes('Tip: Run')
}

describe('NO_COMPLETIONS against the binary', () => {
  pty(
    'with neither switch set both print the tip on a terminal (the rows below prove something)',
    async () => {
      expect(await tipShownBy('binary', {})).toBe(true)
      expect(await tipShownBy('cospec', {})).toBe(true)
    },
    60_000,
  )

  for (const value of VALUES)
    pty(
      `OPENSPEC_NO_COMPLETIONS=${JSON.stringify(value)}: cospec prints the tip exactly when the binary does`,
      async () => {
        const env = { OPENSPEC_NO_COMPLETIONS: value }
        expect(await tipShownBy('cospec', env)).toBe(await tipShownBy('binary', env))
      },
      120_000,
    )

  for (const value of VALUES)
    pty(
      `COSPEC_NO_COMPLETIONS=${JSON.stringify(value)} silences the tip exactly when set, non-empty and not 0`,
      async () => {
        expect(await tipShownBy('cospec', { COSPEC_NO_COMPLETIONS: value })).toBe(
          !COSPEC_ON.includes(value),
        )
      },
      120_000,
    )

  pty(
    'the binary does not read COSPEC_NO_COMPLETIONS',
    async () => {
      expect(await tipShownBy('binary', { COSPEC_NO_COMPLETIONS: '1' })).toBe(true)
    },
    60_000,
  )
})
