// The compiled `cospec` executable, for the tests that must run what a release ships and not the
// source entry.

import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { mkTempRepo, REPO_ROOT } from './support.ts'

const cliDir = join(REPO_ROOT, 'apps/cli')

/** Host platform-package dir name + compiled binary name (mirrors the launcher). */
export function hostPlatform(): { dir: string; binName: string } {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  if (process.platform === 'win32') return { dir: 'win32-x64', binName: 'cospec.exe' }
  if (process.platform === 'darwin') return { dir: `darwin-${arch}`, binName: 'cospec' }
  // Linux is libc-split (same probe as the launcher): glibc reports
  // glibcVersionRuntime in process.report; musl does not.
  const report = process.report?.getReport() as
    | { header?: { glibcVersionRuntime?: string } }
    | undefined
  const libc = report?.header?.glibcVersionRuntime === undefined ? 'musl' : 'gnu'
  return { dir: `linux-${arch}-${libc}`, binName: 'cospec' }
}

/**
 * Compiles the real entry for the host into `outfile`, with the flags `release.yml` compiles every
 * target with (`test/unit/compile-autoload-flags.test.ts` scans for them) and, as there, with
 * neither `NODE_ENV` nor `BUN_ENV` set: Bun writes them into the build, and `bun test` sets the
 * first. `bunDefaults` leaves the four `--no-compile-autoload-*` flags out: the control of the row
 * that proves they matter. `entry` compiles another file the same way.
 */
export function compileCospec(
  outfile: string,
  opts: { bunDefaults?: boolean; entry?: string } = {},
): string {
  const argv = [
    'bun',
    'build',
    '--compile',
    '--no-compile-autoload-dotenv',
    '--no-compile-autoload-bunfig',
    '--no-compile-autoload-tsconfig',
    '--no-compile-autoload-package-json',
    '--splitting',
    '--bytecode',
    '--format=esm',
    opts.entry ?? 'src/index.ts',
    '--outfile',
    outfile,
  ]
  const res = Bun.spawnSync(
    opts.bunDefaults === true
      ? argv.filter((arg) => !arg.startsWith('--no-compile-autoload-'))
      : argv,
    { cwd: cliDir, env: { ...process.env, NODE_ENV: undefined, BUN_ENV: undefined } },
  )
  if (res.exitCode !== 0)
    throw new Error(`bun build --compile failed: ${new TextDecoder().decode(res.stderr)}`)
  return outfile
}

let compiled: string | undefined

/** The release's compile of the entry for the host, made once per test file. */
export function compiledCospec(): string {
  // `cleanupAll` removes it, so a second file in the same process compiles its own.
  if (compiled === undefined || !existsSync(compiled))
    compiled = compileCospec(join(mkTempRepo(), hostPlatform().binName))
  return compiled
}
