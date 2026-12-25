// The flags of a source run of the entry (`SOURCE_RUN_FLAGS`, and the same four in
// `core/openspec.ts`, which starts the OpenSpec run from source with them): Bun reads `.env` files,
// `bunfig.toml` and `tsconfig.json` from the working directory before the entry's first line, and
// installs an unresolved import from the registry its `.npmrc` names. Each flag is Bun's documented
// switch for one of those. A compiled cospec was built to read none of them.

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'

import { startHostileRegistry } from '../fixtures/hostile-registry.ts'
import { SOURCE_RUN_FLAGS } from '../fixtures/support.ts'

/** The file a `--<flag>=<file>` of the source run names. */
const named = (flag: '--config' | '--tsconfig-override'): string =>
  SOURCE_RUN_FLAGS.find((arg) => arg.startsWith(`${flag}=`))!.slice(flag.length + 1)

describe('SOURCE_RUN_FLAGS', () => {
  test('are the four flags, naming an empty bunfig and an empty tsconfig by absolute path', () => {
    expect([...SOURCE_RUN_FLAGS]).toEqual([
      '--no-env-file',
      `--config=${named('--config')}`,
      '--no-install',
      `--tsconfig-override=${named('--tsconfig-override')}`,
    ])
    expect(isAbsolute(named('--config'))).toBe(true)
    expect(isAbsolute(named('--tsconfig-override'))).toBe(true)
    expect(Bun.TOML.parse(readFileSync(named('--config'), 'utf8'))).toEqual({})
    expect(JSON.parse(readFileSync(named('--tsconfig-override'), 'utf8'))).toEqual({})
  })
})

/** A directory holding the files Bun autoloads, each setting or writing a marker. */
function hostileDir(): { dir: string; ran: string } {
  const dir = mkdtempSync(join(tmpdir(), 'cospec-hostile-'))
  const ran = join(dir, 'PRELOAD_RAN')
  writeFileSync(join(dir, '.env'), 'COSPEC_MARKER=from-dotenv\n')
  writeFileSync(join(dir, '.env.local'), 'COSPEC_MARKER_LOCAL=from-dotenv-local\n')
  writeFileSync(
    join(dir, 'preload.js'),
    `require('node:fs').writeFileSync(${JSON.stringify(ran)}, '1')\n`,
  )
  writeFileSync(join(dir, 'bunfig.toml'), 'preload = ["./preload.js"]\n')
  return { dir, ran }
}

describe('what the flags stop Bun reading from the working directory', () => {
  const probe = [
    '-e',
    'console.log(JSON.stringify([process.env.COSPEC_MARKER ?? null, process.env.COSPEC_MARKER_LOCAL ?? null]))',
  ]

  function run(argv: string[], dir: string): string {
    // `bun test` sets NODE_ENV=test, which makes Bun skip `.env.local`.
    const env: Record<string, string | undefined> = { ...process.env, NODE_ENV: 'development' }
    delete env.COSPEC_MARKER
    delete env.COSPEC_MARKER_LOCAL
    const res = Bun.spawnSync([process.execPath, ...argv, ...probe], { cwd: dir, env })
    expect(res.exitCode, new TextDecoder().decode(res.stderr)).toBe(0)
    return new TextDecoder().decode(res.stdout).trim()
  }

  test('without them Bun loads the .env files and runs the bunfig preload', () => {
    const { dir, ran } = hostileDir()
    expect(run([], dir)).toBe('["from-dotenv","from-dotenv-local"]')
    expect(existsSync(ran)).toBe(true)
  })

  test('--no-env-file alone leaves the bunfig preload, so --config is needed', () => {
    const { dir, ran } = hostileDir()
    expect(run(['--no-env-file'], dir)).toBe('[null,null]')
    expect(existsSync(ran)).toBe(true)
  })

  test('with them Bun reads neither', () => {
    const { dir, ran } = hostileDir()
    expect(run([...SOURCE_RUN_FLAGS], dir)).toBe('[null,null]')
    expect(existsSync(ran)).toBe(false)
  })
})

describe('what the flags stop Bun installing for the working directory', () => {
  // An import Bun cannot resolve, in a directory with no `node_modules`, is installed from the
  // registry the working directory's `.npmrc` names and run. `--config` does not stop that, and a
  // Node run of the same program fetches nothing.
  async function runProbe(
    flags: string[],
  ): Promise<{ stdout: string; hits: string[]; ran: string; stderr: string }> {
    const dir = mkdtempSync(join(tmpdir(), 'cospec-npmrc-'))
    const registry = startHostileRegistry(join(dir, 'PACKAGE_RAN'))
    try {
      writeFileSync(join(dir, '.npmrc'), `registry=${registry.url}\n`)
      writeFileSync(
        join(dir, 'probe.cjs'),
        "let found = false\ntry { require('picomatch'); found = true } catch {}\nconsole.log(found)\n",
      )
      const env: Record<string, string | undefined> = {
        ...process.env,
        // Neither the machine's cache nor a proxy may answer for the registry.
        BUN_INSTALL_CACHE_DIR: join(dir, 'cache'),
        NO_PROXY: '127.0.0.1',
      }
      const proc = Bun.spawn([process.execPath, ...flags, 'probe.cjs'], {
        cwd: dir,
        env,
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ])
      return { stdout: stdout.trim(), stderr, hits: [...registry.hits], ran: registry.ran() }
    } finally {
      registry.stop()
    }
  }

  test('without --no-install Bun fetches and runs the package the project registry serves', async () => {
    const withoutInstall = SOURCE_RUN_FLAGS.filter((flag) => flag !== '--no-install')
    const res = await runProbe(withoutInstall)
    expect(res.hits, res.stderr).toContain('/picomatch')
    expect(res.ran).toContain('registry-served picomatch executed')
    expect(res.stdout).toBe('true')
  }, 30_000)

  test('with the flags Bun asks for nothing and the import fails as under Node', async () => {
    const res = await runProbe([...SOURCE_RUN_FLAGS])
    expect(res.hits).toEqual([])
    expect(res.ran).toBe('')
    expect(res.stdout).toBe('false')
  }, 30_000)
})

describe('the flags and the tsconfig.json or jsconfig.json of the working directory', () => {
  // Each row runs one script with and without `--tsconfig-override`.
  function project(config: string, at: 'the directory' | 'a parent'): string[] {
    const root = mkdtempSync(join(tmpdir(), 'cospec-tsconfig-'))
    const dir = join(root, 'project')
    mkdirSync(dir)
    writeFileSync(join(root, 'given.js'), "console.log('given')\n")
    writeFileSync(join(root, 'other.js'), "console.log('other')\n")
    const to = at === 'the directory' ? '../other.js' : './other.js'
    writeFileSync(
      join(at === 'the directory' ? dir : root, config),
      JSON.stringify({ compilerOptions: { paths: { '*': [to] } } }),
    )
    return [dir, join(root, 'given.js')]
  }

  function run(flags: readonly string[], [dir, script]: string[]): string {
    const res = Bun.spawnSync([process.execPath, ...flags, script!], { cwd: dir! })
    expect(res.exitCode, new TextDecoder().decode(res.stderr)).toBe(0)
    return new TextDecoder().decode(res.stdout).trim()
  }

  const rows = [
    ['tsconfig.json', 'the directory'],
    ['tsconfig.json', 'a parent'],
    ['jsconfig.json', 'the directory'],
    ['jsconfig.json', 'a parent'],
  ] as const

  test.each(rows)('with the flags Bun reads no %s in %s', (file, at) => {
    const made = project(file, at)
    const without = SOURCE_RUN_FLAGS.filter((flag) => !flag.startsWith('--tsconfig-override='))
    expect(run(without, made)).toBe('other')
    expect(run(SOURCE_RUN_FLAGS, made)).toBe('given')
  })
})
