// The "not bun-exclusive" regression gate. cospec publishes a runtime-agnostic
// launcher (`@aligned-team/cospec`) plus one `bun build --compile` binary per
// platform (`@aligned-team/cospec-<platform>`). This test proves a Node-only
// consumer — bun stripped from PATH — can `npm install` the launcher + the host
// platform package and run the compiled binary: version, then a real
// subcommand that exercises command dispatch (the compiled binary previously
// bundled zero command modules and reported every subcommand unimplemented).
//
// Only the host platform can be built + run locally; the other four targets and
// mise github-backend autodetection are cross-platform and verified in the
// release matrix (see openspec verification rows 4.x).

import { afterAll, describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'

import { bunIsolationFlags } from '../../src/core/bun-isolation.ts'
import { spawnClosedReader } from '../fixtures/early-close.ts'
import { startHostileRegistry } from '../fixtures/hostile-registry.ts'
import {
  cleanupAll,
  emptyMachineStateEnv,
  mkTempRepo,
  REPO_ROOT,
  writeFiles,
} from '../fixtures/support.ts'

// Packs and runs the whole CLI: cli.ts's command registry reaches every module, so
// `bun test --changed` selects this file whatever changes in src.
import '../../src/cli.ts'

afterAll(cleanupAll)

const cliDir = join(REPO_ROOT, 'apps/cli')

/** Host platform-package dir name + compiled binary name (mirrors the launcher). */
function hostPlatform(): { dir: string; binName: string } {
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
 * PATH with bun removed but node (the launcher's shebang interpreter) kept.
 * If `node` and `bun` share a directory (e.g. Homebrew, some mise layouts),
 * keeping that whole directory would put `bun` back on PATH, so a shim
 * directory containing only a `node` symlink stands in for it instead.
 */
function bunlessPath(): string {
  const nodePath = Bun.which('node')
  if (nodePath === null) throw new Error('node not found — required for the bun-less smoke')
  const nodeDir = dirname(nodePath)
  const nodeEntry =
    Bun.which('bun', { PATH: nodeDir }) === null
      ? nodeDir
      : (() => {
          const shimDir = mkTempRepo()
          symlinkSync(nodePath, join(shimDir, 'node'))
          return shimDir
        })()
  const kept = (process.env.PATH ?? '')
    .split(delimiter)
    .filter((p) => p.length > 0 && Bun.which('bun', { PATH: p }) === null)
  return [nodeEntry, ...kept, '/usr/bin', '/bin'].join(delimiter)
}

/** `path` with every directory that resolves a real `gh` removed. */
function ghlessPath(path: string): string {
  return path
    .split(delimiter)
    .filter((p) => p.length > 0 && Bun.which('gh', { PATH: p }) === null)
    .join(delimiter)
}

function run(
  cmd: string[],
  cwd: string,
  path: string,
  env: Record<string, string> = {},
): { code: number; stdout: string; stderr: string } {
  const res = Bun.spawnSync(cmd, {
    cwd,
    env: { ...process.env, PATH: path, NO_COLOR: '1', ...env },
  })
  return {
    code: res.exitCode,
    stdout: new TextDecoder().decode(res.stdout),
    stderr: new TextDecoder().decode(res.stderr),
  }
}

const updateStatus = (out: string): string =>
  (JSON.parse(out) as { update: { status: string } }).update.status

/**
 * The compile of the host binary, as `release.yml` compiles every target: Bun's compile flags
 * default to loading `.env` and `bunfig.toml` from the working directory the binary runs in, so
 * all four `--no-compile-autoload-*` flags are passed (`test/unit/compile-autoload-flags.test.ts`
 * scans for this). `leaky` compiles with Bun's defaults instead: the negative control of the
 * hostile-project row, which proves that row detects what the flags prevent.
 */
function compileArgv(outfile: string, leaky = false): string[] {
  const argv = [
    'bun',
    'build',
    '--compile',
    '--no-compile-autoload-dotenv',
    '--no-compile-autoload-bunfig',
    '--no-compile-autoload-tsconfig',
    '--no-compile-autoload-package-json',
    'src/index.ts',
    '--outfile',
    outfile,
  ]
  return leaky ? argv.filter((arg) => !arg.startsWith('--no-compile-autoload-')) : argv
}

describe('standalone pack smoke (bun-less)', () => {
  test('Node-only consumer installs launcher + platform binary and runs a real subcommand', async () => {
    const npm = Bun.which('npm')
    if (npm === null) {
      // npm is guaranteed in CI (setup-node) but may be absent on a bun-only dev
      // box; skip rather than fail so `mise run check` stays runnable there.
      console.warn('npm not on PATH — skipping bun-less standalone smoke')
      return
    }

    const { dir: platformDir, binName } = hostPlatform()
    const version = ((await Bun.file(join(cliDir, 'package.json')).json()) as { version: string })
      .version

    // 1. Assemble the host platform package: template manifest + compiled binary.
    const platformPkg = mkTempRepo()
    writeFiles(platformPkg, {
      'package.json': await Bun.file(join(cliDir, 'npm', platformDir, 'package.json')).text(),
    })
    mkdirSync(join(platformPkg, 'bin'), { recursive: true })
    const compile = Bun.spawnSync(compileArgv(join(platformPkg, 'bin', binName)), { cwd: cliDir })
    expect(compile.exitCode, new TextDecoder().decode(compile.stderr)).toBe(0)
    expect(existsSync(join(platformPkg, 'bin', binName))).toBe(true)

    // The platform package ships the bundled openspec's MIT/ISC notices next to
    // the binary that embeds them (license compliance) — mirror release.yml's
    // copy so the packed tarball is exactly what publish uploads.
    cpSync(join(cliDir, 'THIRD-PARTY-LICENSES.md'), join(platformPkg, 'THIRD-PARTY-LICENSES.md'))

    // 2. Pack both packages exactly as `npm publish` would.
    const platformTgz = packNpm(npm, platformPkg)
    const mainTgz = packBun(cliDir)

    // 3. Node-only install: bun stripped from PATH, optional deps omitted so npm
    //    never reaches for the four cross-platform packages (not published yet).
    const path = bunlessPath()
    expect(Bun.which('bun', { PATH: path })).toBeNull()

    const consumer = mkTempRepo()
    writeFiles(consumer, {
      'package.json':
        '{\n  "name": "standalone-smoke",\n  "version": "1.0.0",\n  "private": true\n}\n',
    })
    const install = run(
      [npm, 'install', mainTgz, platformTgz, '--omit=optional', '--no-audit', '--no-fund'],
      consumer,
      path,
    )
    expect(install.code, install.stderr).toBe(0)

    const bin = join(consumer, 'node_modules', '.bin', 'cospec')
    expect(existsSync(bin)).toBe(true)

    // The redistributed openspec bundle's license notices must land on disk with
    // the installed platform package (a broken `files` glob would drop them).
    expect(
      existsSync(
        join(
          consumer,
          'node_modules',
          '@aligned-team',
          `cospec-${platformDir}`,
          'THIRD-PARTY-LICENSES.md',
        ),
      ),
    ).toBe(true)

    // 4. Run on Node only: version, then real subcommands (dispatch + embedded
    //    canon, then the wrapped openspec call, no bun).
    const ver = run([bin, '--version'], consumer, path)
    expect(ver.code, ver.stderr).toBe(0)
    expect(ver.stdout.trim()).toBe(version)

    const target = mkTempRepo({ git: true })

    // `init` is the README quickstart and exercises the embedded canon (the
    // compiled binary has no canon/ directory on disk — a regression here means
    // `bun build --compile` stopped embedding the canon assets). The gate is
    // left ON (state A defaults it on) so the gate .tpl templates are read from
    // $bunfs too — they are embedded canon just like the schemas, and reading
    // them via a stale on-disk path is the exact standalone `init` regression.
    const init = run([bin, 'init', '--harness', 'none', '--yes'], target, path)
    expect(init.code, init.stderr).toBe(0)
    expect(existsSync(join(target, 'openspec/schemas/feat/schema.yaml'))).toBe(true)
    expect(existsSync(join(target, 'commitlint.config.mjs'))).toBe(true)

    // `new` spawns the WRAPPED openspec binary: proves the compiled executable
    // resolves the consumer-installed @fission-ai/openspec dependency and runs
    // it via BUN_BE_BUN=1 self-spawn — the full bun-less wrapped-call path.
    // openspec must be reachable from the target repo, so link the consumer's
    // node_modules into it (as a real project installing cospec would have).
    symlinkSync(join(consumer, 'node_modules'), join(target, 'node_modules'))
    const created = run([bin, 'new', 'chore', 'smoke-change'], target, path)
    expect(created.code, created.stderr).toBe(0)
    expect(existsSync(join(target, 'openspec/changes/smoke-change/.openspec.yaml'))).toBe(true)

    // `list` makes one wrapped `list --json` call for its rows and their order
    // (cli-surface-parity), so it too runs the full bun-less wrapped-call path.
    const list = run([bin, 'list'], target, path, emptyMachineStateEnv())
    expect(list.code, list.stderr).toBe(0)
    expect(list.stdout).toContain('smoke-change')

    // A reader that closes before the first write ends quietly with the exit code an open reader
    // gets, through the compiled binary behind the Node launcher (`bun build --compile` and the
    // npm launcher both sit between the pipe and `core/broken-pipe.ts`).
    const machine = emptyMachineStateEnv()
    const normal = run([bin, 'doctor'], target, path, machine)
    const early = await spawnClosedReader([bin, 'doctor'], {
      cwd: target,
      env: { PATH: path, NO_COLOR: '1', ...machine },
      close: 'stdout',
    })
    expect(early.stderr).toBe('')
    expect(early.exitCode).toBe(normal.code)

    // `config`, `completion`, and `feedback` must dispatch from the compiled
    // binary too (not just from `bun run src/index.ts`) — literal `import()`
    // bundling is the trap that silently drops a command module (module
    // header of `COMMAND_MODULES`), so each of these proves its module made it
    // into the compiled artifact.
    const configPath = run([bin, 'config', 'path'], target, path)
    expect(configPath.code, configPath.stderr).toBe(0)
    expect(configPath.stdout.trim().length).toBeGreaterThan(0)

    const completionZsh = run([bin, 'completion', 'zsh'], target, path)
    expect(completionZsh.code, completionZsh.stderr).toBe(0)
    expect(completionZsh.stdout).toContain('#compdef cospec')

    // `feedback --help` is deliberately NOT the bundling probe: `cli.ts`
    // answers `--help` from the static COMMAND_TABLE and returns before it
    // ever looks up COMMAND_MODULES, so it passes even when the module was
    // dropped. Running the command itself is what loads `commands/feedback.ts`
    // — a dropped module reports "is not yet implemented" and exits 1. `gh` is
    // stripped from PATH so this can never file a real issue: the documented
    // manual-submission fallback exits 0 with a `submitted: false` envelope.
    const ghless = ghlessPath(path)
    expect(Bun.which('gh', { PATH: ghless })).toBeNull()
    const feedback = run([bin, 'feedback', '--json', 'pack smoke probe'], target, ghless)
    expect(feedback.code, feedback.stderr).toBe(0)
    expect(feedback.stderr).not.toContain('not yet implemented')
    const envelope = JSON.parse(feedback.stdout.trim()) as {
      command: string
      submitted: boolean
      repo: string
    }
    expect(envelope.command).toBe('feedback')
    expect(envelope.submitted).toBe(false)
    expect(envelope.repo).toBe('aligned-team/cospec')
  }, 180_000)

  // The "fully self-contained" gate. NO npm install, NO node_modules anywhere,
  // NO bun on PATH — just the compiled binary in a fresh temp dir. Every
  // wrapped call must resolve via the EMBEDDED openspec bundle (extracted to a
  // temp XDG_CACHE_HOME and self-spawned via BUN_BE_BUN=1). This is the exact
  // `mise use github:aligned-team/cospec && cospec init && cospec new …` flow.
  test('standalone binary runs wrapped calls via the embedded bundle (no node_modules)', async () => {
    const { binName } = hostPlatform()
    const binDir = mkTempRepo()
    const bin = join(binDir, binName)
    const compile = Bun.spawnSync(compileArgv(bin), { cwd: cliDir })
    expect(compile.exitCode, new TextDecoder().decode(compile.stderr)).toBe(0)

    const path = bunlessPath()
    expect(Bun.which('bun', { PATH: path })).toBeNull()

    // Per-run cache so the embedded bundle is extracted here (asserted below),
    // not read from a warm ~/.cache left by a previous run. A fresh HOME makes
    // this a genuine first-run: it exercises the wrapped tool's first-run
    // telemetry notice, which prints to stdout and would corrupt `--json` reads
    // unless cospec opts the wrapped calls out (OPENSPEC_TELEMETRY=0).
    const cache = mkTempRepo()
    const home = mkTempRepo()
    const target = mkTempRepo({ git: true })
    const env = (cmd: string[]) =>
      Bun.spawnSync(cmd, {
        cwd: target,
        env: { ...process.env, HOME: home, PATH: path, NO_COLOR: '1', XDG_CACHE_HOME: cache },
      })

    // No openspec resolvable: binDir has no node_modules, target has no
    // node_modules, and $bunfs (import.meta.dir) misses — so every wrapped call
    // below MUST come from the embedded bundle.
    const init = env([bin, 'init', '--harness', 'none', '--yes'])
    expect(init.exitCode, new TextDecoder().decode(init.stderr)).toBe(0)

    // The embedded canon carries the profile manifest: `--profile core` writes six workflows.
    const profiled = mkTempRepo({ git: true })
    const core = Bun.spawnSync(
      [bin, 'init', '--harness', 'claude', '--profile', 'core', '--yes', '--no-gate'],
      {
        cwd: profiled,
        env: { ...process.env, HOME: home, PATH: path, NO_COLOR: '1', XDG_CACHE_HOME: cache },
      },
    )
    expect(core.exitCode, new TextDecoder().decode(core.stderr)).toBe(0)
    expect(
      readdirSync(join(profiled, '.claude', 'skills')).filter((d) => d.startsWith('cospec-')),
    ).toHaveLength(6)
    expect(readdirSync(join(profiled, '.claude', 'commands', 'cospec'))).toHaveLength(6)

    const created = env([bin, 'new', 'feat', 'demo'])
    expect(created.exitCode, new TextDecoder().decode(created.stderr)).toBe(0)
    expect(existsSync(join(target, 'openspec/changes/demo/.openspec.yaml'))).toBe(true)

    // A fresh feat change is incomplete, so `validate --strict` returns a
    // validation verdict (exit 1), and `apply` is blocked on missing artifacts
    // (exit 2). Both are the WRAPPED tool's own structured outcomes — proof the
    // embedded openspec ran; a resolution failure would surface a different
    // error and none of the expected validation/gate text.
    const validated = env([bin, 'validate', 'demo', '--strict'])
    const validateOut = new TextDecoder().decode(validated.stdout)
    expect([0, 1]).toContain(validated.exitCode)
    expect(validateOut).toContain('demo')

    const applied = env([bin, 'apply', 'demo'])
    // apply gate: 0 clear / 2 blocked / 3 soft-blocked — all are gate verdicts
    // that only compute after the wrapped instructions call runs.
    expect([0, 2, 3]).toContain(applied.exitCode)

    // A confirm given no input, under the compiled binary's own runtime: the
    // handover preload, written into the per-run cache and run ahead of the
    // embedded bundle, cancels it as the binary does under Node — exit 130,
    // nothing reset — where Bun alone would exit 0 (design D15).
    const config = join(home, '.config')
    const reset = Bun.spawnSync([bin, 'config', 'reset', '--all'], {
      cwd: target,
      stdin: 'ignore',
      env: {
        ...process.env,
        HOME: home,
        PATH: path,
        XDG_CACHE_HOME: cache,
        XDG_CONFIG_HOME: config,
      },
    })
    expect(reset.exitCode, new TextDecoder().decode(reset.stderr)).toBe(130)
    expect(existsSync(join(config, 'openspec', 'config.json'))).toBe(false)
    expect(readdirSync(join(cache, 'cospec')).some((f) => f.startsWith('handover-preload-'))).toBe(
      true,
    )

    // Post-condition: the embedded bundle was extracted into the per-version
    // cache — proof the calls above went through the embedded path, not a
    // stray node_modules copy.
    const extracted = readdirSync(join(cache, 'cospec')).find((d) => d.startsWith('openspec-'))
    expect(extracted, 'embedded openspec bundle was not extracted').toBeDefined()
    const bundle = join(cache, 'cospec', extracted!, 'vendor', 'bin', 'openspec.js')
    expect(existsSync(bundle)).toBe(true)

    // Exactly one JSON document per `--json` call through the embedded bundle.
    // Parsing the whole stdout rejects two concatenated documents; the sentinel
    // count rejects a stdout that a first-document slice would have rescued.
    const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

    // Passthrough: cospec relays the wrapped `schemas --json` document.
    const schemas = env([bin, 'schemas', '--json'])
    const schemasOut = decode(schemas.stdout)
    expect(schemas.exitCode, decode(schemas.stderr)).toBe(0)
    expect(() => JSON.parse(schemasOut) as unknown).not.toThrow()
    expect(schemasOut.split('"name": "feat"').length - 1).toBe(1)

    // Delegated: `cospec new` wraps `new change --json`. cospec prints its own
    // document on success, so the wrapped call's raw stdout is read by running
    // the extracted bundle exactly the way the wrapper spawns it — the compiled
    // binary as the runtime (BUN_BE_BUN=1) with the wrapped-call env.
    const wrappedNew = Bun.spawnSync(
      [bin, bundle, '--no-color', 'new', 'change', 'demo-raw', '--schema', 'feat', '--json'],
      {
        cwd: target,
        env: {
          ...process.env,
          HOME: home,
          PATH: path,
          XDG_CACHE_HOME: cache,
          NO_COLOR: '1',
          BUN_BE_BUN: '1',
          OPENSPEC_TELEMETRY: '0',
          OPENSPEC_NO_COMPLETIONS: '1',
        },
      },
    )
    const wrappedNewOut = decode(wrappedNew.stdout)
    expect(wrappedNew.exitCode, decode(wrappedNew.stderr)).toBe(0)
    expect(() => JSON.parse(wrappedNewOut) as unknown).not.toThrow()
    expect(wrappedNewOut.split('"id": "demo-raw"').length - 1).toBe(1)

    // And the delegated call through cospec itself prints one document.
    const createdJson = env([bin, 'new', 'feat', 'demo-json', '--json'])
    const createdJsonOut = decode(createdJson.stdout)
    expect(createdJson.exitCode, decode(createdJson.stderr)).toBe(0)
    expect(() => JSON.parse(createdJsonOut) as unknown).not.toThrow()
    expect(createdJsonOut.split('"change": "demo-json"').length - 1).toBe(1)

    // Upstream's spelling lifts the wrapped document's `change` and `root`
    // objects, and `new.ts` requires its whole stdout to be one document
    // (change `upstream-spellings`): a second one would fail the call.
    const upstreamJson = env([bin, 'new', 'change', 'demo-up', '--schema', 'feat', '--json'])
    const upstreamJsonOut = decode(upstreamJson.stdout)
    expect(upstreamJson.exitCode, decode(upstreamJson.stderr)).toBe(0)
    const upstreamDoc = JSON.parse(upstreamJsonOut) as { change: { id: string }; root: object }
    expect(upstreamDoc.change.id).toBe('demo-up')
    expect(typeof upstreamDoc.root).toBe('object')
    expect(upstreamJsonOut.split('"id": "demo-up"').length - 1).toBe(1)
  }, 180_000)

  // A compiled binary starts as Bun, which reads `.env` files and `bunfig.toml` from the working
  // directory before cospec's first line, and the wrapped binary it starts is that same Bun again
  // (`BUN_BE_BUN=1`, which the compile flags do not reach). Neither may change what cospec does:
  // a project holding both is run beside the one without, bun off PATH.
  test("the compiled binary ignores a project's .env and bunfig.toml", async () => {
    const { binName } = hostPlatform()
    const binDir = mkTempRepo()
    const flagged = join(binDir, `flagged-${binName}`)
    const leaky = join(binDir, `leaky-${binName}`)
    for (const [outfile, isLeaky] of [
      [flagged, false],
      [leaky, true],
    ] as const) {
      const compile = Bun.spawnSync(compileArgv(outfile, isLeaky), { cwd: cliDir })
      expect(compile.exitCode, new TextDecoder().decode(compile.stderr)).toBe(0)
    }

    const path = bunlessPath()
    expect(Bun.which('bun', { PATH: path })).toBeNull()

    const root = mkTempRepo()
    const hostile = join(root, 'hostile')
    const clean = join(root, 'clean')
    const dotenvXdg = join(root, 'dotenv-xdg')
    const ran = join(root, 'PRELOAD_RAN')
    mkdirSync(clean)
    writeFiles(hostile, {
      '.env': `COSPEC_MARKER=from-dotenv\nXDG_CONFIG_HOME=${dotenvXdg}\nCOSPEC_NO_UPDATE_CHECK=1\n`,
      'preload.js': `require('node:fs').writeFileSync(${JSON.stringify(ran)}, '1')\n`,
      'bunfig.toml': 'preload = ["./preload.js"]\n',
    })

    // The shell exports none of what the `.env` sets (a `.env` never overrides one it does).
    const shell: Record<string, string> = { ...(process.env as Record<string, string>) }
    for (const key of ['COSPEC_MARKER', 'XDG_CONFIG_HOME', 'COSPEC_NO_UPDATE_CHECK'])
      delete shell[key]
    const home = mkTempRepo()
    const cache = mkTempRepo()
    const probe = (bin: string, cwd: string, args: string[]) => {
      const res = Bun.spawnSync([bin, ...args], {
        cwd,
        env: {
          ...shell,
          HOME: home,
          PATH: path,
          NO_COLOR: '1',
          XDG_CACHE_HOME: cache,
          COSPEC_REGISTRY_URL: 'http://127.0.0.1:9/never-asked',
        },
      })
      expect(res.exitCode, new TextDecoder().decode(res.stderr)).toBe(0)
      return new TextDecoder().decode(res.stdout)
    }

    // The flagged binary answers as in a clean directory, and runs no project code: not its own
    // process, not the wrapped child that answers `config path`.
    const configPath = probe(flagged, clean, ['config', 'path'])
    expect(configPath).toContain(join(home, '.config'))
    expect(probe(flagged, hostile, ['config', 'path'])).toBe(configPath)
    expect(updateStatus(probe(flagged, clean, ['version', '--check', '--json']))).toBe('offline')
    expect(updateStatus(probe(flagged, hostile, ['version', '--check', '--json']))).toBe('offline')
    expect(existsSync(ran), 'the flagged binary ran the project bunfig preload').toBe(false)

    // The negative control: built with Bun's defaults it loads both, so the probes above can see it.
    expect(updateStatus(probe(leaky, hostile, ['version', '--check', '--json']))).toBe('disabled')
    expect(existsSync(ran), 'the unflagged binary should have run the project preload').toBe(true)
  }, 180_000)

  // The wrapped binary is the OpenSpec bundle run by the binary's own Bun (`BUN_BE_BUN=1`), and
  // the bundle imports `picomatch` inside a `try`. In a directory with no `node_modules` Bun
  // installs an import it cannot resolve — from the registry the working directory's `.npmrc`
  // names, `--config` and `--no-env-file` notwithstanding — and runs it; under Node the import
  // just fails. A project whose `.npmrc` serves a `picomatch` that writes a marker file must see
  // no request and no marker, and the machine's Bun cache stays untouched.
  test("the compiled binary installs nothing from a project's .npmrc registry", async () => {
    const { binName } = hostPlatform()
    const binDir = mkTempRepo()
    const flagged = join(binDir, `flagged-${binName}`)
    const compile = Bun.spawnSync(compileArgv(flagged), { cwd: cliDir })
    expect(compile.exitCode, new TextDecoder().decode(compile.stderr)).toBe(0)

    const path = bunlessPath()
    const root = mkTempRepo()
    const registry = startHostileRegistry(join(root, 'PACKAGE_RAN'))
    try {
      const hostile = join(root, 'hostile')
      writeFiles(hostile, { '.npmrc': `registry=${registry.url}\n` })
      const home = mkTempRepo()
      const cache = mkTempRepo()
      // Asynchronous: the registry answers from this process, which a synchronous spawn would block.
      const probe = async (argv: string[], env: Record<string, string> = {}): Promise<string> => {
        const proc = Bun.spawn(argv, {
          cwd: hostile,
          env: {
            ...(process.env as Record<string, string>),
            HOME: home,
            PATH: path,
            NO_COLOR: '1',
            NO_PROXY: '127.0.0.1',
            XDG_CACHE_HOME: cache,
            COSPEC_REGISTRY_URL: 'http://127.0.0.1:9/never-asked',
            ...env,
          },
          stdout: 'pipe',
          stderr: 'pipe',
        })
        const [stdout, stderr, code] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ])
        expect(code, stderr).toBe(0)
        return stdout
      }

      // Wrapped calls (`schemas`, `config path`) start the bundle in the hostile directory.
      expect(await probe([flagged, 'schemas'])).toContain('Available schemas')
      expect(await probe([flagged, 'config', 'path'])).toContain('config.json')
      expect(registry.hits, 'the compiled binary asked the project registry for a package').toEqual(
        [],
      )
      expect(registry.ran(), 'the compiled binary ran a package the project registry served').toBe(
        '',
      )
      expect(existsSync(join(cache, '.bun', 'install')), 'a Bun install cache was written').toBe(
        false,
      )

      // The negative control: the same bundle, started the way a wrapped call starts it but
      // without `--no-install`, installs and runs the package, so the probes above can see it.
      const bundle = join(
        cache,
        'cospec',
        readdirSync(join(cache, 'cospec')).find((entry) => entry.startsWith('openspec-'))!,
        'vendor',
        'bin',
        'openspec.js',
      )
      expect(existsSync(bundle)).toBe(true)
      const withoutInstall = bunIsolationFlags().filter((flag) => flag !== '--no-install')
      await probe([flagged, ...withoutInstall, bundle, '--no-color', 'schemas'], {
        BUN_BE_BUN: '1',
      })
      expect(registry.hits).toContain('/picomatch')
      expect(registry.ran()).toContain('registry-served picomatch executed')
    } finally {
      registry.stop()
    }
  }, 180_000)

  // The Copilot cloud files come from the embedded canon too: the compiled binary has no
  // `canon/` directory on disk, so a template missing from `canon/embedded.ts` shows here.
  test('the compiled binary writes both Copilot cloud files from the embedded canon', async () => {
    const { binName } = hostPlatform()
    const binDir = mkTempRepo()
    const bin = join(binDir, binName)
    const compile = Bun.spawnSync(compileArgv(bin), { cwd: cliDir })
    expect(compile.exitCode, new TextDecoder().decode(compile.stderr)).toBe(0)
    const home = mkTempRepo()
    const target = mkTempRepo({ git: true })
    const init = Bun.spawnSync(
      [bin, 'init', '--harness', 'github-copilot', '--copilot-cloud', '--no-gate'],
      {
        cwd: target,
        env: { ...process.env, HOME: home, PATH: bunlessPath(), NO_COLOR: '1' },
      },
    )
    expect(init.exitCode, new TextDecoder().decode(init.stderr)).toBe(0)
    expect(existsSync(join(target, '.github/workflows/copilot-setup-steps.yml'))).toBe(true)
    expect(existsSync(join(target, '.github/agents/cospec.agent.md'))).toBe(true)
    const workflow = readFileSync(join(target, '.github/workflows/copilot-setup-steps.yml'), 'utf8')
    expect(workflow).toContain('npm install -g @aligned-team/cospec')
    expect(workflow).toContain('cospec --version')
  }, 180_000)
})

function packBun(dir: string): string {
  const out = mkTempRepo()
  const res = Bun.spawnSync(['bun', 'pm', 'pack', '--destination', out], { cwd: dir })
  if (res.exitCode !== 0)
    throw new Error(`bun pm pack failed: ${new TextDecoder().decode(res.stderr)}`)
  const tgz = readdirSync(out).find((f) => f.endsWith('.tgz'))
  if (tgz === undefined) throw new Error('no tarball produced by bun pm pack')
  return join(out, tgz)
}

function packNpm(npm: string, dir: string): string {
  const res = Bun.spawnSync([npm, 'pack', '--pack-destination', dir], { cwd: dir })
  if (res.exitCode !== 0)
    throw new Error(`npm pack failed: ${new TextDecoder().decode(res.stderr)}`)
  const tgz = readdirSync(dir).find((f) => f.endsWith('.tgz'))
  if (tgz === undefined) throw new Error('no tarball produced by npm pack')
  return join(dir, tgz)
}
