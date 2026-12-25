// cospec's shell detection against the pinned binary's, on Windows environments
// with the platform stubbed. Under `win32` the pinned detector never runs `ps`,
// so both are functions of the environment alone.
//
// One difference is intended: on Windows the pin takes any set `PSModulePath`
// for PowerShell. Windows sets it for cmd.exe too, so the pin's install edits a
// PowerShell profile from cmd.exe. cospec wants a per-user module folder. A pin
// that changes its answer fails these rows: remove or narrow the difference then.

import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { detectShell } from '../../src/commands/completion.ts'
import { openspecPackageDir } from '../fixtures/openspec-package.ts'
import {
  CMD_EXE,
  CMD_EXE_FROM_POWERSHELL,
  NO_POWERSHELL_ON_WINDOWS,
  POWERSHELL_ON_WINDOWS,
} from '../fixtures/windows-environments.ts'

type Env = Readonly<Record<string, string>>

const upstream = (await import(
  pathToFileURL(join(openspecPackageDir(), 'dist/utils/shell-detection.js')).href
)) as { detectShell(): { shell?: string } }

/** The pinned detector's answer on `win32` with exactly `env`'s shell variables. */
function pinned(env: Env): string | undefined {
  const names = new Set(['SHELL', 'PSModulePath', 'COMSPEC', ...Object.keys(env)])
  const saved = [...names].map((name) => [name, process.env[name]] as const)
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  try {
    for (const name of names) delete process.env[name]
    Object.assign(process.env, env)
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
    return upstream.detectShell().shell
  } finally {
    Object.defineProperty(process, 'platform', platform)
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

describe('shell detection on Windows, beside the pinned binary', () => {
  test.each([
    ...POWERSHELL_ON_WINDOWS,
    ['cmd.exe started from PowerShell', CMD_EXE_FROM_POWERSHELL] as const,
  ])('both answer powershell: %s', (_name, env) => {
    expect(pinned(env)).toBe('powershell')
    expect(detectShell(env, 'win32')).toBe('powershell')
  })

  test.each([['cmd.exe', CMD_EXE] as const, ...NO_POWERSHELL_ON_WINDOWS])(
    'only the pin answers powershell: %s',
    (_name, env) => {
      expect(pinned(env)).toBe('powershell')
      expect(detectShell(env, 'win32')).toBeUndefined()
    },
  )
})
