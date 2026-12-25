// A cospec installed through Nix, end to end. No test machine needs Nix: the binary under test is
// compiled from a temporary entry that sets `process.execPath` to a store path and then loads the
// real entry. The hash is all zeros, so the path names no real store entry, and the real CLI
// answers for a path it cannot read. The registry and the installer are local servers.

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import '../../src/commands/feedback.ts'
import '../../src/commands/install.ts'
import '../../src/commands/version.ts'

import { compileCospec } from '../fixtures/compiled-binary.ts'
import {
  assertTempHome,
  cleanup,
  CLI_ENTRY,
  type HomeSandbox,
  homeSandbox,
  type SpawnResult,
} from '../fixtures/support.ts'

const STORE_BIN = `/nix/store/${'0'.repeat(32)}-cospec-1.0.0/bin/cospec`
const ADVICE = 'Installed through Nix: update the flake input or the package that provides cospec.'
/** Ambient values that would change an answer. An empty `OPENSPEC_NO_UPDATE_CHECK` is still on. */
const CLEARED = [
  'COSPEC_NPM_LAUNCHER',
  'COSPEC_NO_UPDATE_CHECK',
  'OPENSPEC_NO_UPDATE_CHECK',
  'COSPEC_VERSION',
  'COSPEC_INSTALL_DIR',
] as const
const hasDownloader = Bun.which('curl') !== null || Bun.which('wget') !== null

const sandboxes: HomeSandbox[] = []
const requests: string[] = []
let installer = ''
let server: ReturnType<typeof Bun.serve>
let base = ''
let build = ''
let binary = ''

function sandbox(): HomeSandbox {
  const sb = homeSandbox()
  sandboxes.push(sb)
  return sb
}

async function nixCospec(
  sb: HomeSandbox,
  args: string[],
  env: Record<string, string> = {},
): Promise<SpawnResult> {
  const inherited: Record<string, string | undefined> = { ...process.env }
  for (const key of CLEARED) delete inherited[key]
  const childEnv: Record<string, string | undefined> = {
    ...inherited,
    ...sb.env,
    NO_COLOR: '1',
    COSPEC_REGISTRY_URL: `${base}/latest`,
    COSPEC_INSTALLER_BASE: base,
    ...env,
  }
  assertTempHome(childEnv.HOME)
  const proc = Bun.spawn([binary, ...args], {
    cwd: sb.root,
    env: childEnv,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { stdout, stderr, exitCode }
}

describe.skipIf(process.platform === 'win32')('cospec installed through Nix', () => {
  beforeAll(() => {
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname
        if (path === '/latest') return Response.json({ version: '999.0.0' })
        requests.push(path)
        return new Response(installer)
      },
    })
    base = `http://127.0.0.1:${server.port}`

    build = mkdtempSync(join(tmpdir(), 'cospec-nix-build-'))
    const entry = join(build, 'entry.ts')
    writeFileSync(
      entry,
      `process.execPath = ${JSON.stringify(STORE_BIN)}\nawait import(${JSON.stringify(CLI_ENTRY)})\n`,
    )
    binary = compileCospec(join(build, 'cospec'), { entry })
  }, 120_000)

  afterAll(() => {
    void server.stop(true)
    rmSync(build, { recursive: true, force: true })
  })

  afterEach(() => {
    requests.length = 0
    for (const sb of sandboxes.splice(0)) cleanup(sb.root)
  })

  test('version --check says nix and gives words, no command', async () => {
    const res = await nixCospec(sandbox(), ['version', '--check'])
    expect(res.exitCode).toBe(0)
    expect(res.stdout).toContain('(nix)')
    expect(res.stdout).toContain(`Update available: 999.0.0\n  ${ADVICE}\n`)
    expect(res.stdout).not.toContain('cospec install')
  })

  test('version --check --json has a null command and the advice', async () => {
    const res = await nixCospec(sandbox(), ['version', '--check', '--json'])
    expect(res.exitCode).toBe(0)
    expect(res.stdout).not.toContain('cospec install')
    const doc = JSON.parse(res.stdout)
    expect(doc.install).toMatchObject({
      type: 'nix',
      scope: 'standalone',
      packageManager: null,
    })
    expect(doc.update).toMatchObject({ status: 'available', command: null, advice: ADVICE })
  })

  test('feedback reports the install type nix', async () => {
    const sb = sandbox()
    // No `gh` on PATH, so nothing can be filed: the report is only printed.
    const res = await nixCospec(sb, ['feedback', 'hello'], { PATH: join(sb.root, 'no-bin') })
    expect(res.exitCode).toBe(0)
    expect(res.stdout).toContain('GitHub CLI not found.')
    expect(res.stdout).toContain(`### Environment\n\n${process.platform} ${process.arch}, nix\n`)
  })

  // `install` is not part of the Nix advice: it aims the installer where it did before.
  test.skipIf(!hasDownloader)('install still aims the installer at its own directory', async () => {
    const sb = sandbox()
    const log = join(sb.root, 'seen.txt')
    // Only records the directory, so nothing is written into the store.
    installer = `#!/bin/sh\nprintf '%s' "$COSPEC_INSTALL_DIR" > '${log}'\n`
    const res = await nixCospec(sb, ['install'])
    expect(res.exitCode).toBe(0)
    expect(requests).toEqual(['/install.sh'])
    expect(readFileSync(log, 'utf8')).toBe(dirname(STORE_BIN))
    expect(res.stdout).toBe("\nCheck with 'cospec version'; it shows (standalone).\n")
  })
})
