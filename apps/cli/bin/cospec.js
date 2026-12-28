#!/usr/bin/env node
// Runtime-agnostic launcher for the `cospec` bin.
//
// The npm package ships NO runtime source: `@aligned-team/cospec` is a thin
// launcher plus eight `optionalDependencies`, one per platform
// (`@aligned-team/cospec-<platform>`), each carrying a single standalone
// `bun build --compile` executable. npm/pnpm/bun install only the platform
// package whose `os`/`cpu`/`libc` match the host, so exactly one binary lands
// on disk. Linux ships separate `-gnu` (glibc) and `-musl` packages — verified
// empirically (bun 1.3.14): the glibc build fails on Alpine and the musl build
// fails on Debian/Ubuntu, so one Linux binary cannot cover both (the
// oxlint/swc pattern, not the "static musl" one).
//
// This file must run on stock Node (the package's `engines.node` floor), Deno
// (node-compat) and Bun with NO dependencies and NO bundler: it is published
// verbatim. It resolves the installed platform binary and runs it with argv
// passthrough and inherited stdio. It ends as the binary ends: with its exit
// code or, except on Windows, by the signal that ended it (exit 1 where it
// cannot). While the binary runs, a signal it listens to does not end it.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

/**
 * True on musl-libc Linux (Alpine et al). `process.report` is the standard
 * runtime probe (used by rollup/swc launchers): glibc reports
 * `glibcVersionRuntime`; musl does not. Fail toward glibc — the mainstream
 * case — when the report API is unavailable (e.g. some Deno versions).
 */
function isMusl() {
  try {
    const report = process.report?.getReport()
    if (report && typeof report === 'object') {
      return !report.header?.glibcVersionRuntime
    }
  } catch {
    // fall through to the glibc default
  }
  return false
}

/** The platform package for this host. Keep in lockstep with the release matrix. */
function platformPackage() {
  const { platform, arch } = process
  if (platform === 'linux' && (arch === 'x64' || arch === 'arm64')) {
    return `@aligned-team/cospec-linux-${arch}-${isMusl() ? 'musl' : 'gnu'}`
  }
  if (platform === 'darwin' && (arch === 'x64' || arch === 'arm64')) {
    return `@aligned-team/cospec-darwin-${arch}`
  }
  if (platform === 'win32' && (arch === 'x64' || arch === 'arm64')) {
    return `@aligned-team/cospec-win32-${arch}`
  }
  return undefined
}

const SUPPORTED =
  'linux-x64-gnu, linux-x64-musl, linux-arm64-gnu, linux-arm64-musl, ' +
  'darwin-x64, darwin-arm64, win32-x64, win32-arm64'

function resolveBinary() {
  const pkg = platformPackage()
  if (pkg === undefined) {
    throw new Error(
      `cospec: unsupported platform '${process.platform} ${process.arch}'. ` +
        `Supported platforms: ${SUPPORTED}.`,
    )
  }
  const binName = process.platform === 'win32' ? 'cospec.exe' : 'cospec'
  try {
    // No "exports" field on the platform package, so this resolves straight to
    // the file on disk (require.resolve returns an exact-match file as-is).
    return require.resolve(`${pkg}/bin/${binName}`)
  } catch {
    throw new Error(
      `cospec: the platform package '${pkg}' for '${process.platform} ${process.arch}' is not ` +
        'installed. It is an optional dependency and should install automatically; if your ' +
        'install skipped optional dependencies, reinstall with them enabled ' +
        '(e.g. `npm install --include=optional`).',
    )
  }
}

let binary
try {
  binary = resolveBinary()
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
}

// With no listener a signal ends the launcher while the binary goes on. A
// terminal sends Ctrl-C and Ctrl-\ to the whole process group, so the binary
// has them already: passing one on delivers it twice, and the second can end a
// run just after its tool ended, losing the exit code. `kill` names one process
// and a closed terminal can tell the session leader alone, so SIGTERM and SIGHUP
// are passed on. On Windows Ctrl-C reaches the binary by itself and `kill` ends
// a process, so SIGINT is only listened to.
const windows = process.platform === 'win32'
const PASSED = windows ? [] : ['SIGHUP', 'SIGTERM']
const KEYS = windows ? ['SIGINT'] : ['SIGINT', 'SIGQUIT']
let child
const passOn = (signal) => child?.kill(signal)
const stay = () => {}
// Before the spawn: one that lands during it must not leave the binary running
// without the launcher.
for (const signal of PASSED) process.on(signal, passOn)

function launchFailed(error) {
  process.stderr.write(`cospec: failed to launch ${binary}: ${error.message}\n`)
  process.exit(1)
}

// The binary cannot tell an npm install from a standalone one by its own path
// (both run the same compiled executable), so the launcher names itself:
// `cospec version` reads this to report npm-global, npx or bunx.
const env = { ...process.env, COSPEC_NPM_LAUNCHER: fileURLToPath(import.meta.url) }

// `spawn` throws some start failures and emits others.
try {
  child = spawn(binary, process.argv.slice(2), { stdio: 'inherit', env })
} catch (error) {
  launchFailed(error)
}
// After the spawn: these are not passed on, so one that lands before there is a
// binary must still end the launcher.
for (const signal of KEYS) process.on(signal, stay)
child.on('error', launchFailed)
// Node and Bun report a signal they have no name for (SIGRTMIN, SIGEMT) as a
// plain exit 0, and an async child offers nothing else to tell the two apart.
child.on('exit', (status, signal) => {
  // Re-raise the binary's signal on ourselves, so the parent shell sees it. As
  // PID 1 (a container with no init) the kernel drops that, so do not try.
  if (signal !== null && process.pid !== 1) {
    for (const passed of PASSED) process.off(passed, passOn)
    for (const key of KEYS) process.off(key, stay)
    try {
      process.kill(process.pid, signal)
    } catch (error) {
      // Bun names SIGSTKFLT and cannot send it: exit 1 below.
      if (!(error instanceof TypeError)) throw error
    }
    if (PASSED.includes(signal) || KEYS.includes(signal)) {
      // Deno delivers the default action from another thread, so an exit here
      // can win the race. Stay until the signal arrives; the timer is a last
      // resort.
      setTimeout(() => process.exit(1), 5000)
      return
    }
  }
  process.exit(status === null ? 1 : status)
})
