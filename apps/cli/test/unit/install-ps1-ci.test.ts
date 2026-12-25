// install.ps1's CPU detection and the CI that proves it on Windows PowerShell 5.1.
//
// On 5.1 the bare `[System.Runtime.InteropServices.RuntimeInformation]` type can bind to a copy
// whose `OSArchitecture` is empty; upstream OpenSpec hit that as `unsupported CPU .` and fixed it
// in 1.17.0 (#2222, scripts/binary/install.ps1 lines 25-26 at v1.17.0). The Pester suite
// (scripts/install/test/install-ps1.Tests.ps1) injects both CPU sources, but needs Windows, so
// this file holds the same facts where any machine can check them: the constructs the script
// must contain, and the workflow steps that run the installer under `shell: powershell` (5.1)
// beside `shell: pwsh`. It also holds the script's text rules for replacing cospec.exe.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { parse } from 'yaml'

import { PACKAGE_NAME } from '../../src/commands/version.ts'

const ROOT = resolve(import.meta.dir, '../../../..')
const INSTALLER = readFileSync(resolve(ROOT, 'scripts/install/install.ps1'), 'utf8')
// The same text without `#` comments, for the "never read" checks: a comment may name what it avoids.
const CODE = INSTALLER.split('\n')
  .map((line) => line.replace(/(^|\s)#.*$/, '$1'))
  .join('\n')

// Upstream 1.17.0's two detection expressions, verbatim (the variable they assign to is
// theirs; ours may differ). The first is the mscorlib-qualified type inside a catching try.
const UPSTREAM_OS_ARCH =
  'try { [System.Runtime.InteropServices.RuntimeInformation, mscorlib]::OSArchitecture } catch { $null }'
const UPSTREAM_MACHINE_ARCH =
  "[Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITECTURE', 'Machine')"

/** The text of `function <name> { ... }` in `source`, braces balanced, or undefined. */
export function functionBody(source: string, name: string): string | undefined {
  const start = source.search(new RegExp(`^function ${name}\\b`, 'm'))
  if (start < 0) return undefined
  const open = source.indexOf('{', start)
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1)
  }
  return undefined
}

describe('the scan itself', () => {
  test('finds a function by name with its nested braces, and nothing for an absent one', () => {
    const src = 'function A {\n  if ($x) { 1 }\n}\nfunction B { 2 }\n'
    expect(functionBody(src, 'A')).toBe('function A {\n  if ($x) { 1 }\n}')
    expect(functionBody(src, 'B')).toBe('function B { 2 }')
    expect(functionBody(src, 'C')).toBeUndefined()
  })
})

describe('install.ps1 CPU detection matches OpenSpec 1.17.0', () => {
  test('no read of the bare RuntimeInformation type remains anywhere in the script', () => {
    expect(CODE).not.toMatch(/\[System\.Runtime\.InteropServices\.RuntimeInformation\]/)
  })

  test('the OS architecture is the mscorlib-qualified type inside a try that yields $null', () => {
    const body = functionBody(INSTALLER, 'Get-CospecOsArchitecture')
    expect(body, 'function Get-CospecOsArchitecture').toBeDefined()
    expect(body).toContain(UPSTREAM_OS_ARCH)
  })

  test('the fallback is the Machine-scoped PROCESSOR_ARCHITECTURE', () => {
    const body = functionBody(INSTALLER, 'Get-CospecMachineArchitecture')
    expect(body, 'function Get-CospecMachineArchitecture').toBeDefined()
    expect(body).toContain(UPSTREAM_MACHINE_ARCH)
  })

  test('the process-scoped variables are never read: they say AMD64 for an x64 shell on Arm', () => {
    expect(CODE).not.toContain('PROCESSOR_ARCHITEW6432')
    expect(CODE).not.toMatch(/\$env:PROCESSOR_ARCHITECTURE/i)
    expect(CODE).not.toMatch(/GetEnvironmentVariable\('PROCESSOR_ARCHITECTURE'\s*\)/)
    expect(CODE).not.toMatch(
      /GetEnvironmentVariable\('PROCESSOR_ARCHITECTURE',\s*'(?:Process|User)'\)/,
    )
  })

  test('Get-CospecArch asks the OS architecture first and the machine only when that is empty', () => {
    const body = functionBody(INSTALLER, 'Get-CospecArch')
    expect(body, 'function Get-CospecArch').toBeDefined()
    const os = body!.indexOf('Get-CospecOsArchitecture')
    const machine = body!.indexOf('Get-CospecMachineArchitecture')
    expect(os).toBeGreaterThanOrEqual(0)
    expect(machine).toBeGreaterThan(os)
    // The fallback is guarded by a falsy test, not by a thrown error: an empty string is the symptom.
    expect(body).toMatch(/(?:-not\s+|!\s*)\$\w+/)
    // The regression: ToString() on the property, which throws on a null and hides an empty.
    expect(body).not.toContain('OSArchitecture.ToString()')
  })

  test('x64, AMD64 and Arm64 still map to the two asset suffixes and anything else is refused', () => {
    const body = functionBody(INSTALLER, 'Get-CospecArch')!
    expect(body).toMatch(/X64\|AMD64/)
    expect(body).toMatch(/Arm64\|ARM64/)
    expect(body).toContain("return 'x64'")
    expect(body).toContain("return 'arm64'")
    expect(body).toContain('unsupported Windows architecture')
  })
})

// --- replacing cospec.exe --------------------------------------------------------------------------

describe('install.ps1 text that the Pester rows cannot hold on every machine', () => {
  // Windows PowerShell 5.1 reads a script file with no BOM in the ANSI code page.
  test('is ASCII', () => {
    expect([...INSTALLER].filter((char) => char.codePointAt(0)! > 0x7f)).toEqual([])
  })

  test('names the published package in its npm install command', () => {
    const body = functionBody(INSTALLER, 'Get-CospecAntivirusAdvice')
    expect(body, 'function Get-CospecAntivirusAdvice').toBeDefined()
    expect(body).toContain(`npm install -g ${PACKAGE_NAME}'`)
  })

  // On an existing target `Move-Item -Force` deletes it before the move that can still fail.
  test('no Move-Item uses -Force', () => {
    const moves = CODE.match(/Move-Item\b[^\n;|}]*/g) ?? []
    expect(moves.length).toBeGreaterThan(0)
    expect(moves.filter((move) => /\s-Force\b/i.test(move))).toEqual([])
  })
})

// --- the workflows ---------------------------------------------------------------------------------

interface Step {
  name?: string
  shell?: string
  run?: string
  'continue-on-error'?: boolean
}
interface Job {
  'runs-on'?: string
  steps?: Step[]
}

function jobs(file: string): Record<string, Job> {
  const doc = parse(readFileSync(resolve(ROOT, '.github/workflows', file), 'utf8')) as {
    jobs: Record<string, Job>
  }
  return doc.jobs
}

const stepsOf = (job: Job | undefined, shell: string): Step[] =>
  (job?.steps ?? []).filter((step) => step.shell === shell)

describe('ci.yml runs the installer tests under both shells', () => {
  const job = jobs('ci.yml')['ci-install-ps1']

  test('on a Windows runner', () => {
    expect(job).toBeDefined()
    expect(job?.['runs-on']).toMatch(/^windows-/)
  })

  test.each(['pwsh', 'powershell'])(
    'a Pester step runs install-ps1.Tests.ps1 under `shell: %s`',
    (shell) => {
      const steps = stepsOf(job, shell).filter((s) =>
        /Invoke-Pester\b[^\n]*install-ps1\.Tests\.ps1/.test(s.run ?? ''),
      )
      expect(steps).toHaveLength(1)
      expect(steps[0]?.['continue-on-error']).not.toBe(true)
    },
  )

  test('each shell installs its own Pester, since each has its own module path', () => {
    for (const shell of ['pwsh', 'powershell']) {
      const run = stepsOf(job, shell)
        .map((s) => s.run ?? '')
        .join('\n')
      expect(run, shell).toMatch(/Install-Module Pester\b[^\n]*5\.7\.1/)
      expect(run, shell).toMatch(/Import-Module Pester\b[^\n]*5\.7\.1/)
    }
  })

  test('the 5.1 step fails when `powershell` is not Windows PowerShell 5, so it cannot run under pwsh by accident', () => {
    const step = stepsOf(job, 'powershell').find((s) => /Invoke-Pester/.test(s.run ?? ''))
    expect(step?.run).toMatch(/\$PSVersionTable\.PSVersion\.Major\s+-ne\s+5/)
    expect(step?.run).toMatch(/throw/)
  })
})

describe('release.yml smokes install.ps1 under both shells on each Windows runner', () => {
  const job = jobs('release.yml')['smoke-windows']

  test('the job covers windows-x64 and windows-arm64', () => {
    expect(job).toBeDefined()
    expect(JSON.stringify(job)).toContain('windows-x64')
    expect(JSON.stringify(job)).toContain('windows-arm64')
  })

  test.each(['pwsh', 'powershell'])(
    'a step runs install.ps1 and the installed cospec.exe under `shell: %s`',
    (shell) => {
      const steps = stepsOf(job, shell).filter((s) =>
        /scripts\/install\/install\.ps1/.test(s.run ?? ''),
      )
      expect(steps).toHaveLength(1)
      const run = steps[0]?.run ?? ''
      expect(run).toContain('cospec.exe')
      // The step proves the detected CPU, not just that something installed: it asserts which archive
      // install.ps1 selected for this runner's asset.
      expect(run).toMatch(/selected asset cospec-\$env:VERSION-\$env:ASSET\\\.zip/)
    },
  )

  test('the two shells install into different directories, so one cannot satisfy the other', () => {
    const dirs = ['pwsh', 'powershell'].map((shell) => {
      const run = stepsOf(job, shell).find((s) => /install\.ps1/.test(s.run ?? ''))?.run ?? ''
      return /COSPEC_INSTALL_DIR\s*=\s*([^\n]+)/.exec(run)?.[1]?.trim()
    })
    expect(dirs[0]).toBeDefined()
    expect(dirs[1]).toBeDefined()
    expect(dirs[0]).not.toBe(dirs[1])
  })
})
