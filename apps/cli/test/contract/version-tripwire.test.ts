// Version tripwire (DESIGN §8.2, risk #3). cospec runs one OpenSpec, the copy it embeds at
// PINNED_OPENSPEC_VERSION. That copy, the devDependency it is bundled from (which the contract
// suite runs as its oracle) and the mise pin must agree. A dependency bump breaks THIS file
// first, pointing the upgrader at the contract suite and the design doc before anything else
// surfaces.

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import pkg from '../../package.json'
import { PINNED_OPENSPEC_VERSION, runOpenspec, WRAPPED_ENV } from '../../src/core/openspec.ts'
import { openspecPackageDir } from '../fixtures/openspec-package.ts'
import { openspec, REPO_ROOT } from '../fixtures/support.ts'

/** Concatenated JS the pinned openspec package actually ships. */
function shippedSource(): string {
  const chunks: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) walk(full)
      else if (entry.endsWith('.js')) chunks.push(readFileSync(full, 'utf8'))
    }
  }
  walk(join(openspecPackageDir(), 'dist'))
  return chunks.join('\n')
}

describe('openspec version tripwire', () => {
  test('the package.json devDependency pin equals the exact PINNED_OPENSPEC_VERSION', () => {
    expect(pkg.devDependencies['@fission-ai/openspec']).toBe(PINNED_OPENSPEC_VERSION)
  })

  test('an install of cospec brings no dependency, so no OpenSpec', () => {
    expect(pkg).not.toHaveProperty('dependencies')
  })

  test('the mise.toml dev/probe pin equals the same exact PINNED_OPENSPEC_VERSION', () => {
    const raw = readFileSync(`${REPO_ROOT}/mise.toml`, 'utf8')
    const match = /"npm:@fission-ai\/openspec"\s*=\s*"([^"]+)"/.exec(raw)
    expect(match?.[1]).toBe(PINNED_OPENSPEC_VERSION)
  })

  test('the mise.lock entry pins the same exact version as mise.toml', () => {
    // mise.toml and mise.lock disagreeing means CI resolves a different build
    // from the one this suite probes. The npm backend records only a version
    // (no per-platform rows), so this single entry is the whole lock surface.
    const raw = readFileSync(`${REPO_ROOT}/mise.lock`, 'utf8')
    const match = /\[\[tools\."npm:@fission-ai\/openspec"\]\]\nversion = "([^"]+)"/.exec(raw)
    expect(match?.[1]).toBe(PINNED_OPENSPEC_VERSION)
  })

  test('the embedded copy and the installed package both report the exact pin', async () => {
    const installed = await openspec(['--version'], REPO_ROOT)
    expect(installed.exitCode).toBe(0)
    expect(installed.stdout.trim()).toBe(PINNED_OPENSPEC_VERSION)
    // What cospec runs: the vendored bundle, extracted to the run's cache.
    const embedded = await runOpenspec(['--version'], { cwd: REPO_ROOT })
    expect(embedded.exitCode).toBe(0)
    expect(embedded.stdout).toBe(installed.stdout)
  })

  test('the pinned binary still reads the env gates cospec forces on every spawn', () => {
    // cospec suppresses openspec's first-run notices by environment, not by
    // writing openspec's global config. That only works while these exact env
    // keys remain the gates upstream reads: OPENSPEC_TELEMETRY silences the
    // stdout telemetry notice AND openspec's per-command update check, and
    // OPENSPEC_NO_COMPLETIONS (added 1.10.0) silences the stderr completion tip
    // that `runPassthrough` would otherwise relay verbatim to a cospec user.
    // A rename upstream fails here rather than leaking a notice into output.
    const src = shippedSource()
    expect(src).toContain('OPENSPEC_TELEMETRY')
    expect(src).toContain('OPENSPEC_NO_COMPLETIONS')
    expect(Object.keys(WRAPPED_ENV)).toEqual(
      expect.arrayContaining(['OPENSPEC_TELEMETRY', 'OPENSPEC_NO_COMPLETIONS']),
    )
  })
})
