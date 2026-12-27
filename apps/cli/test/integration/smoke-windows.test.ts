// `scripts/smoke-windows.ps1`'s bytecode check, over a stand-in binary that answers the script's
// commands and writes the given number of the runtime's cache log lines. `pwsh` is not assumed on
// PATH; where it is missing, or on Windows, where the stand-in cannot run, these rows skip.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = join(import.meta.dir, '../../../..', 'scripts/smoke-windows.ps1')
const pwsh = Bun.which('pwsh')

const STAND_IN = `#!/bin/sh
case "$*" in
  version) echo 'cospec 0.0.0, OpenSpec 1.17.0 (embedded)' ;;
  'list --json') echo '{"changes":[]}' ;;
  schemas)
    mkdir -p "$XDG_CACHE_HOME/cospec/openspec-0/schemas/spec-driven"
    : > "$XDG_CACHE_HOME/cospec/openspec-0/schemas/spec-driven/schema.yaml"
    echo spec-driven
    if [ "$BUN_JSC_verboseDiskCache" = 1 ]; then
      i=0; while [ "$i" -lt "$HITS" ]; do echo '[Disk Cache] Cache hit for sourceCode' >&2; i=$((i+1)); done
      i=0; while [ "$i" -lt "$MISSES" ]; do echo '[Disk Cache] Cache miss for sourceCode' >&2; i=$((i+1)); done
    fi ;;
esac
`

describe.skipIf(pwsh === null || process.platform === 'win32')('smoke-windows.ps1', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'cospec-smoke-'))
    writeFileSync(join(dir, 'cospec'), STAND_IN)
    chmodSync(join(dir, 'cospec'), 0o755)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  function smoke(hits: number, misses: number): { code: number; out: string } {
    const result = Bun.spawnSync(
      [pwsh!, '-NoProfile', '-NonInteractive', '-File', SCRIPT, '-Binary', join(dir, 'cospec')],
      { env: { ...process.env, HITS: String(hits), MISSES: String(misses) } },
    )
    return { code: result.exitCode, out: result.stdout.toString() + result.stderr.toString() }
  }

  test("passes when each process parses only the runtime's own module", () => {
    const { code, out } = smoke(28, 2)
    expect(out).toContain('smoke passed')
    expect(code).toBe(0)
  })

  test.each([
    ['one module of the executable is parsed', 27, 3],
    ['the OpenSpec modules are parsed, most others stored', 24, 6],
    ['every module is parsed', 0, 30],
    ['the runtime writes no line', 0, 0],
  ])('fails when %s', (_name, hits, misses) => {
    const { code, out } = smoke(hits, misses)
    expect(out).toContain(`the stored bytecode is not used: ${hits} hits, ${misses} misses`)
    expect(code).not.toBe(0)
  })
})
