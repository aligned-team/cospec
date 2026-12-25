// The spawn-time half of the isolation-flags guard. Bun reads the working directory's `.env` and
// `bunfig.toml`, installs an unresolved import from the registry its `.npmrc` names, and reads its
// `tsconfig.json`, unless it is started with `--no-env-file --config=<an empty bunfig>
// --no-install --tsconfig-override=<an empty tsconfig>` before the script. The test preload (`isolate-machine-state.ts`) calls `assertBunIsolated` on every argv it hands
// to `Bun.spawn` and `Bun.spawnSync`, so a run of cospec's entry or of the wrapped OpenSpec
// binary (the installed package's or an extracted copy) under Bun without those flags is refused
// when it happens. Both files must be empty, so each flag names a file that exists and parses
// to `{}`.
// `packages/bench` builds its argv with the first three flags; a test file of its own may run it.
//
// What reaches it (Bun 1.4.4): `Bun.spawn` and `Bun.spawnSync` in both call forms, a pty run
// (`Bun.spawn`'s `terminal` option), and `node:child_process` (`spawn`, `spawnSync`, `execFile`,
// `execFileSync`, `fork`), which Bun implements over the same two functions. No argv spelling of
// the entry's path (absolute, relative to the spawn's cwd or to a preceding `--cwd`, through a
// link, a `..` segment, with or without the `.ts`) or of the running Bun (`bun`, a path or name
// that resolves to it) escapes it under `bun test`. What does not: Bun's shell (`Bun.$`), which
// starts its children without them; a command line a shell runs (`exec`, `execSync`,
// `sh -c '...'`), whose program is the shell; a runtime that is a later element of a shell
// wrapper's argv; `-e`/`--eval` code that imports the entry (no script file runs, so the walk
// stops there); a copy or hard link of the Bun binary under another name, and a Bun found only
// through the spawn's own `PATH`; and every spawn outside a `bun test` run (scripts/, the bench
// and eval harnesses), which never loads the preload. The static scan in
// `test/unit/compile-autoload-flags.test.ts` reads the scripts and harnesses.
//
// A script path that ends in `apps/cli/src/index.ts` is taken for the entry even when it is a
// copy of the tree (a fixture at such a path is refused on purpose), and likewise for the wrapped
// binary's `@fission-ai/openspec/bin/openspec.js`.

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'

import { openspecPackageDir } from './openspec-package.ts'
import { CLI_ENTRY_PATH, ROOT_DIR } from './test-scope.ts'

/**
 * The environment variable that lets one spawn run the entry under Bun without the flags. Its
 * value is the reason. Only the spawn's OWN `env` option counts: the preload deletes it from
 * `process.env`, so a shell that exports it opts nothing out. Every file that sets it is a row in
 * `compile-autoload-flags.test.ts`.
 */
export const UNISOLATED_BUN_ENV = 'COSPEC_TEST_UNISOLATED_BUN'

/** What a refused spawn throws: `node:child_process`'s `spawnSync` rethrows it by this class. */
export class UnisolatedBunSpawnError extends Error {}

/** The folder whose tests may leave out `--tsconfig-override`: the argv it builds has none. */
export const THREE_FLAG_DIR = 'packages/bench/'

/** Bun's own flags that take the next argument as their value: `--preload <file>`. */
export const BUN_VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--preload',
  '-r',
  '--require',
  '--import',
  '--cwd',
  '--config',
  '-c',
  '--env-file',
  '--define',
  '-d',
  '--loader',
  '-l',
  '--conditions',
  '--main-fields',
  '--tsconfig-override',
  '--extension-order',
  '--jsx-factory',
  '--jsx-fragment',
  '--jsx-import-source',
  '--jsx-runtime',
  '--port',
  '--console-depth',
  '--title',
  '-e',
  '--eval',
  '-p',
  '--print',
])

/** `path` with every link resolved, or `path` itself when nothing exists there. */
function real(path: string): string {
  try {
    return realpathSync(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ENAMETOOLONG') return path
    throw error
  }
}

const RUNTIME = real(process.execPath)
const runtimeByName = new Map<string, boolean>()

/** Whether `program` starts Bun: `bun`, the running executable, or a path or name that resolves to it. */
function runsBun(program: string): boolean {
  if (program === process.execPath) return true
  const name = basename(program)
  if (name === 'bun' || name === 'bun.exe') return true
  if (program.includes('/') || program.includes(sep)) return real(program) === RUNTIME
  let known = runtimeByName.get(program)
  if (known === undefined) {
    const found = Bun.which(program)
    known = found !== null && real(found) === RUNTIME
    runtimeByName.set(program, known)
  }
  return known
}

const ENTRY_COPY = `${sep}${join('apps', 'cli', 'src', 'index.ts')}`
const OPENSPEC_COPY = `${sep}${join('@fission-ai', 'openspec', 'bin', 'openspec.js')}`
/** The embedded bundle's path in the folder cospec extracts it to, in any cache. */
const EMBEDDED_COPY = `${sep}${join('cli', 'vendor', 'bin', 'openspec.js')}`
let scripts: { path: string; name: string }[] | undefined

/** The two scripts the guard watches, by resolved path: cospec's entry and the wrapped binary's. */
function watchedScripts(): { path: string; name: string }[] {
  if (scripts === undefined) {
    const bin = join(openspecPackageDir(), 'bin', 'openspec.js')
    scripts = [
      { path: real(CLI_ENTRY_PATH), name: 'cospec’s entry' },
      { path: real(bin), name: 'the wrapped OpenSpec binary' },
    ]
  }
  return scripts
}

/** Which watched script `element` names (a copy of the source tree or of the package counts). */
function watchedScript(element: string, cwd: string): string | undefined {
  const given = resolve(cwd, element)
  // Bun runs `src/index` as `src/index.ts`.
  for (const path of existsSync(given) ? [given] : [given, `${given}.ts`]) {
    if (path.endsWith(ENTRY_COPY)) return 'cospec’s entry'
    if (path.endsWith(OPENSPEC_COPY) || path.endsWith(EMBEDDED_COPY))
      return 'the wrapped OpenSpec binary'
    const resolved = real(path)
    const found = watchedScripts().find((script) => script.path === resolved)
    if (found !== undefined) return found.name
  }
  return undefined
}

/** The value of a `--config=<file>`, `-c=<file>`, `--config <file>` or `-c <file>` at `at`. */
function configValue(bunArgs: readonly string[], at: number): string | undefined {
  const arg = bunArgs[at]!
  if (arg === '--config' || arg === '-c') return bunArgs[at + 1]
  if (arg.startsWith('--config=')) return arg.slice('--config='.length)
  if (arg.startsWith('-c=')) return arg.slice('-c='.length)
  return undefined
}

/** The value of a `--tsconfig-override=<file>` or `--tsconfig-override <file>` at `at`. */
function tsconfigValue(bunArgs: readonly string[], at: number): string | undefined {
  const arg = bunArgs[at]!
  if (arg === '--tsconfig-override') return bunArgs[at + 1]
  if (arg.startsWith('--tsconfig-override=')) return arg.slice('--tsconfig-override='.length)
  return undefined
}

/** The isolation flags a list of Bun's own arguments leaves out. */
export function missingIsolationFlags(bunArgs: readonly string[]): string[] {
  const missing: string[] = []
  if (!bunArgs.includes('--no-env-file')) missing.push('--no-env-file')
  if (!bunArgs.some((_, at) => configValue(bunArgs, at) !== undefined))
    missing.push('--config=<empty bunfig>')
  if (!bunArgs.includes('--no-install')) missing.push('--no-install')
  if (!bunArgs.some((_, at) => tsconfigValue(bunArgs, at) !== undefined))
    missing.push('--tsconfig-override=<empty tsconfig>')
  return missing
}

/**
 * Why `file` (read from `cwd`) does not parse to an empty object in `format`, or undefined when it
 * does.
 */
function configProblem(file: string, cwd: string, format: 'TOML' | 'JSON'): string | undefined {
  const path = resolve(cwd, file)
  if (!existsSync(path)) return `${path} does not exist`
  const text = readFileSync(path, 'utf8')
  let parsed: object
  try {
    parsed = format === 'TOML' ? Bun.TOML.parse(text) : (JSON.parse(text) as object)
  } catch (error) {
    if (error instanceof SyntaxError) return `${path} is not ${format} (${error.message})`
    throw error
  }
  const keys = Object.keys(parsed)
  return keys.length === 0 ? undefined : `${path} sets ${keys.join(', ')}`
}

/** The inline-code flags: no script file runs after them, so what follows is data. */
const EVAL_FLAGS: ReadonlySet<string> = new Set(['-e', '--eval', '-p', '--print'])
const isEvalFlag = (arg: string): boolean =>
  EVAL_FLAGS.has(arg) || arg.startsWith('--eval=') || arg.startsWith('--print=')

/**
 * Throws when `argv` runs cospec's entry or the wrapped OpenSpec binary under Bun without the
 * four isolation flags among Bun's own arguments (before the script path), or with a `--config`
 * or `--tsconfig-override` that is not empty, unless `options.env` itself sets
 * `UNISOLATED_BUN_ENV`. Every other spawn passes untouched.
 */
export function assertBunIsolated(
  argv: readonly unknown[],
  options: { cwd?: unknown; env?: Record<string, unknown> } = {},
  testFile = Bun.main,
): void {
  const program = argv[0]
  if (typeof program !== 'string' || !runsBun(program)) return
  let cwd = typeof options.cwd === 'string' ? options.cwd : process.cwd()
  // Bun's own arguments run up to the script path: flags, a flag's value, and `run`. The first
  // other word is the script, or a command of Bun's own (`build`, `test`, `x`) that runs none.
  for (let at = 1; at < argv.length; at++) {
    const element = argv[at]
    if (typeof element !== 'string') return
    if (isEvalFlag(element)) return
    if (element === '--cwd' && typeof argv[at + 1] === 'string')
      cwd = resolve(cwd, String(argv[at + 1]))
    if (element.startsWith('--cwd=')) cwd = resolve(cwd, element.slice('--cwd='.length))
    if (element.startsWith('-') || element === 'run') continue
    if (BUN_VALUE_FLAGS.has(String(argv[at - 1]))) continue
    const script = watchedScript(element, cwd)
    if (script === undefined) return
    const bunArgs = argv.slice(1, at).map(String)
    const where = relative(ROOT_DIR, testFile)
    const bench = where.split(sep).join('/').startsWith(THREE_FLAG_DIR)
    const missing = missingIsolationFlags(bunArgs).filter(
      (flag) => !(bench && flag.startsWith('--tsconfig-override=')),
    )
    const reason = options.env?.[UNISOLATED_BUN_ENV]
    const optedOut = typeof reason === 'string' && reason !== ''
    if (missing.length > 0 && !optedOut)
      throw new UnisolatedBunSpawnError(
        `${where} runs ${script} under Bun without ${missing.join(', ')} ` +
          'before the script path, so the child would load the .env, bunfig.toml and ' +
          'tsconfig.json of the directory it runs in and install from the registry its .npmrc ' +
          'names. Build the argv ' +
          'with `entryArgv` (test/fixtures/support.ts), or put `...SOURCE_RUN_FLAGS` or ' +
          '`...bunIsolationFlags()` before the script. A run that leaves them out on purpose sets ' +
          `${UNISOLATED_BUN_ENV} in its own env to the reason and is listed in ` +
          'test/unit/compile-autoload-flags.test.ts.',
      )
    if (optedOut) return
    for (let flag = 0; flag < bunArgs.length; flag++) {
      const value = configValue(bunArgs, flag)
      const problem = value === undefined ? undefined : configProblem(value, cwd, 'TOML')
      if (problem !== undefined)
        throw new UnisolatedBunSpawnError(
          `${where} runs ${script} under Bun with a --config that is not empty: ${problem}. ` +
            'A bunfig with a `preload` runs code, so the flag must name an empty one: ' +
            '`bunfig.empty.toml` at the repository root (`SOURCE_RUN_FLAGS`) or ' +
            '`bunIsolationFlags()`’s.',
        )
      const tsconfig = tsconfigValue(bunArgs, flag)
      const tsconfigProblem =
        tsconfig === undefined ? undefined : configProblem(tsconfig, cwd, 'JSON')
      if (tsconfigProblem !== undefined)
        throw new UnisolatedBunSpawnError(
          `${where} runs ${script} under Bun with a --tsconfig-override that is not empty: ` +
            `${tsconfigProblem}. The flag must name an ` +
            'empty one: `tsconfig.empty.json` at the repository root (`SOURCE_RUN_FLAGS`) or ' +
            '`bunIsolationFlags()`’s.',
        )
    }
    return
  }
}
