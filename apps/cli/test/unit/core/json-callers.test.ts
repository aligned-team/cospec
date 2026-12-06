// Every caller that asks the wrapped binary for `--json` goes through a front door that
// carries the one text-failure rule (change `schema-which-missing-name`): `passthroughOpenspec`
// (which returns a failure the binary answered in text) or `runOpenspecJson` (which throws
// `OpenspecTextFailure`). A raw `runOpenspec` or `spawnOpenspec` spawn has no such rule, so no
// file outside `core/openspec.ts` may hand either one a `--json` argv: a new JSON-asking caller
// cannot be written on the wrong front door without this failing.
//
// The scan reads the transpiled source, which drops comments. `archive`, `sync-specs` and
// `feedback` spawn the binary raw because they never ask it for `--json`; the same scan proves it.

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC_DIR = join(import.meta.dir, '../../../src')

const transpiler = new Bun.Transpiler({ loader: 'ts' })

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'vendor' ? [] : sourceFiles(path)
    return entry.name.endsWith('.ts') ? [path] : []
  })
}

/**
 * The one raw spawn that names `--json` and is not a caller of it: `binaryParseRefusal` runs a
 * forward row's argv in a scratch directory only to learn whether the binary *refused* it, and
 * discards every other answer (its own comment names the contract), so it parses nothing.
 */
const NOT_A_CALLER: Readonly<Record<string, string>> = {
  'core/passthrough-command.ts': 'binaryParseRefusal reads only the binary parse refusal',
}

/** The version probe `spawnOpenspec(['--version'], cwd)` asks nothing but the version. */
const VERSION_PROBE = /\bspawnOpenspec\(\s*\[\s*["']--version["']\s*\]/g

/** The files whose code spawns the wrapped binary raw (`runOpenspec(`, `spawnOpenspec(`, `spawnRaw(`) and names `--json`. */
export function rawJsonCallers(files: Record<string, string>): string[] {
  return Object.entries(files)
    .filter(([name]) => name !== 'core/openspec.ts' && !(name in NOT_A_CALLER))
    .filter(([, source]) => {
      const code = transpiler.transformSync(source).replace(VERSION_PROBE, '')
      return /\b(?:runOpenspec|spawnOpenspec|spawnRaw)\(/.test(code) && /["']--json["']/.test(code)
    })
    .map(([name]) => name)
}

describe('the wrapped binary is asked for --json only through a front door with the text-failure rule', () => {
  test('no file but core/openspec.ts spawns it raw with --json', () => {
    const files: Record<string, string> = {}
    for (const path of sourceFiles(SRC_DIR))
      files[relative(SRC_DIR, path).split('\\').join('/')] = readFileSync(path, 'utf8')
    expect(Object.keys(files)).toContain('core/openspec.ts')
    expect(rawJsonCallers(files)).toEqual([])
  })

  test('the scan flags a raw spawn that asks for --json, and passes a front door', () => {
    expect(
      rawJsonCallers({ 'commands/x.ts': "await runOpenspec(['list', '--json'], { cwd })" }),
    ).toEqual(['commands/x.ts'])
    expect(
      rawJsonCallers({ 'commands/x.ts': "await spawnOpenspec(['x', '--json'], cwd)" }),
    ).toEqual(['commands/x.ts'])
    expect(
      rawJsonCallers({ 'commands/x.ts': "await runOpenspecJson(['list', '--json'], { cwd })" }),
    ).toEqual([])
    expect(
      rawJsonCallers({
        'commands/x.ts':
          "await passthroughOpenspec({ command: ['list'], threaded: ['--json'] }, o)",
      }),
    ).toEqual([])
    expect(rawJsonCallers({ 'commands/x.ts': "await runOpenspec(['config', 'path'], o)" })).toEqual(
      [],
    )
  })
})
