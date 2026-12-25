// Every bundled module is resolved at build time. A lookup left for run time resolves against the
// place the program runs in, so the executable a release ships, cospec's code and OpenSpec's in
// it, may hold none but a builtin's. A lookup in it would be a way to run a module other than the
// one it holds.
//
// It fails when a dependency bump brings a lookup back: `fdir` has one, which
// `patches/fdir@<version>.patch` turns into an import (`patchedDependencies` names one version),
// and OpenSpec's own `createRequire` calls are rewritten by the vendor build. The scan is the
// vendor build's own (`scripts/mise-tasks/vendor/module-lookups.ts`). The run-time half is
// `test/integration/compiled-module-lookup.test.ts`.

import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { runtimeLookups } from '../../../../scripts/mise-tasks/vendor/module-lookups.ts'
import {
  buildOpenspecBundle,
  RELEASE_DEFINE,
  SELF_RUN_BLOCK,
} from '../../../../scripts/mise-tasks/vendor/openspec-build.ts'
import {
  cleanupAll,
  mkTempRepo,
  REPO_ROOT,
  SOURCE_RUN_FLAGS,
  writeFiles,
} from '../fixtures/support.ts'

// The whole CLI, so `bun test --changed` selects this file whatever changes in src.
import '../../src/cli.ts'

afterAll(cleanupAll)

const cliDir = join(REPO_ROOT, 'apps/cli')

/** The vendor build of the pinned OpenSpec, unminified: what the committed bundle holds. */
async function openspecBundle(): Promise<string> {
  const pkg = Bun.resolveSync('@fission-ai/openspec/package.json', cliDir)
  const bundle = await buildOpenspecBundle(join(dirname(pkg), 'bin/openspec.js'), { minify: false })
  return bundle.text()
}

/**
 * The bundle of `entry` as a release compiles it, in one file and unminified for the scan. Given
 * `openspec`, that text stands in for the committed OpenSpec bundle, which is minified and so
 * cannot be read.
 */
async function releaseBundle(entry: string, openspec?: string): Promise<string> {
  let replaced = 0
  const built = await Bun.build({
    entrypoints: [entry],
    target: 'bun',
    define: RELEASE_DEFINE,
    plugins:
      openspec === undefined
        ? []
        : [
            {
              name: 'readable-openspec',
              setup(build) {
                build.onLoad({ filter: /[\\/]vendor[\\/]openspec\.bundle\.js$/ }, () => {
                  replaced += 1
                  return { contents: openspec, loader: 'js' }
                })
              },
            },
          ],
  })
  if (openspec !== undefined && replaced !== 1)
    throw new Error(`the OpenSpec bundle was replaced ${replaced} times in ${entry}`)
  return built.outputs.find((output) => output.kind === 'entry-point')!.text()
}

/** Bun's alias of a builtin's `require`, as an unminified bundle defines it. */
const ALIAS = 'var __require = import.meta.require;\n'

describe('the scan', () => {
  test.each([
    `import { createRequire } from 'node:module'`,
    `__require('module')._load(name)`,
    `__require(name)`,
    `__require("picomatch")`,
    `__require.resolve("picomatch")`,
    `const load = __require; load(name)`,
    `(0, __require)(name)`,
    `__require.bind(null)(name)`,
    `__require.call(null, name)`,
    `__require.main.require(name)`,
    `(typeof __webpack_require__ === 'function' ? __non_webpack_require__ : __require)(name)`,
    `const load = require; load("picomatch")`,
    `module.require(name)`,
    `process.mainModule.require(name)`,
    `import.meta.require('picomatch')`,
    `import.meta.require(name)`,
    `const load = import.meta.require`,
    `var __other = import.meta.require`,
    `var __other; __other = import.meta.require`,
    `var __require2; __require2 = import.meta.require; __require2(name)`,
    `var __require2; __require2 = import.meta.require; const load = __require2`,
    `import.meta.resolve('picomatch')`,
    `const { require: load } = import.meta`,
    `await import(name)`,
    `await import('picomatch')`,
    `import pm from "picomatch"`,
    `Bun.resolveSync('picomatch', base)`,
    `const { resolveSync } = Bun`,
    `Bun['resolve'](name, base)`,
    `globalThis.Bun.resolveSync(name, base)`,
    `import { resolveSync } from 'bun'`,
    `new Worker('./w.js')`,
    `new globalThis.Worker('./w.js')`,
    `new globalThis['Worker']('./w.js')`,
    `const { Worker: Thread } = globalThis`,
    `import { Worker as Thread } from 'node:worker_threads'`,
    `import * as wt from 'worker_threads'; new wt.Worker('./w.js')`,
    `process.dlopen(module, name)`,
    `process.getBuiltinModule('module')`,
    `eval(name)`,
  ])('finds %j', (source) => {
    expect(runtimeLookups(ALIAS + source)).not.toEqual([])
  })

  test('passes over a builtin loaded by name, and over text that only reads like a lookup', () => {
    const source = [
      `import fs from "fs"`,
      `import.meta.url`,
      `__require("process")`,
      `await import('node:fs')`,
      `loader.require(1)`,
      `Bun.spawn([])`,
      'const text = "it (require(name)) eval(x) new Worker(w) createRequire"',
      '// __require(name)',
      'const pattern = /import\\.meta\\.require\\(/',
    ].join('\n')
    expect(runtimeLookups(ALIAS + source)).toEqual([])
  })

  // A module Bun loads on demand is given its alias by assignment, when it is first loaded.
  test('follows an alias given by assignment', () => {
    const lazy = 'var __require2;\n__require2 = import.meta.require;\n'
    expect(runtimeLookups(`${lazy}__require2("process")`)).toEqual([])
    expect(runtimeLookups(`${lazy}__require2("picomatch")`)).toEqual(['__require2("picomatch")'])
  })

  test('gives each line that holds a lookup, once', () => {
    const source = `${ALIAS}const a = 1\n  __require(a), __require(a)\neval(a)\n`
    expect(runtimeLookups(source)).toEqual(['__require(a), __require(a)', 'eval(a)'])
  })
})

describe('a scanned or vendored build is the one a release makes', () => {
  // A release keeps this branch. A build that takes the builder's `NODE_ENV` or `BUN_ENV` can drop
  // it, as the test runner's own `NODE_ENV=test` does.
  const releaseOnly = [
    "if (process.env.NODE_ENV === 'development' && process.env.BUN_ENV === 'development')",
    '  globalThis.load = (name) => require(name)',
  ].join('\n')

  test("cospec's bundle keeps a release's branch under the test runner", async () => {
    const root = mkTempRepo()
    writeFiles(root, { 'entry.js': releaseOnly })
    expect(runtimeLookups(await releaseBundle(join(root, 'entry.js')))).toEqual([
      expect.stringContaining('globalThis.load'),
    ])
  })

  test('the OpenSpec bundle keeps it whatever the vendor build inherits', () => {
    // Bun names a module by its real path, and the build matches `dist/` by that path.
    const root = realpathSync(mkTempRepo())
    writeFiles(root, {
      'bin/openspec.js': "import { runCli } from '../dist/cli/index.js'\nrunCli()\n",
      'dist/cli/index.js': [
        "import path from 'node:path'",
        "import { fileURLToPath } from 'node:url'",
        'export function runCli() {}',
        SELF_RUN_BLOCK,
        releaseOnly,
      ].join('\n'),
      'dist/core/artifact-graph/resolver.js': 'export function setPackageSchemasDir() {}\n',
    })
    const res = Bun.spawnSync(
      [
        process.execPath,
        ...SOURCE_RUN_FLAGS,
        join(REPO_ROOT, 'scripts/mise-tasks/vendor/openspec-bundle.ts'),
        join(root, 'bin/openspec.js'),
        join(root, 'out.js'),
      ],
      { env: { ...process.env, NODE_ENV: 'test', BUN_ENV: 'production' } },
    )
    expect(new TextDecoder().decode(res.stderr)).toContain('globalThis.load')
    expect(res.exitCode).toBe(1)
    expect(existsSync(join(root, 'out.js'))).toBe(false)
  })
})

describe('no bundled module is looked up at run time', () => {
  const entry = join(cliDir, 'src/index.ts')

  test("the executable's bundle, OpenSpec's code in it, looks up nothing", async () => {
    const bundle = await releaseBundle(entry, await openspecBundle())
    // The OpenSpec code is in it: its CLI's own command is declared there.
    expect(bundle).toContain('.command("init [path]")')
    expect(runtimeLookups(bundle)).toEqual([])
  })

  test('a lookup added to OpenSpec’s code is found there', async () => {
    const added = 'globalThis.lookUp = (name) => __require(name)\n'
    const bundle = await releaseBundle(entry, `${await openspecBundle()}\n${added}`)
    expect(runtimeLookups(bundle)).toEqual([expect.stringContaining('globalThis.lookUp')])
  })

  test('the embedded OpenSpec bundle looks up nothing', async () => {
    expect(runtimeLookups(await openspecBundle())).toEqual([])
  })

  test('the vendored OpenSpec bundle is a module that Bun runs as it is', () => {
    // Bun keeps no transpiled copy of a file with this pragma in the cache directory.
    const vendored = readFileSync(join(cliDir, 'src/vendor/openspec.bundle.js'), 'utf8')
    expect(vendored.split('\n', 1)).toEqual(['// @bun'])
    expect(vendored.trimEnd()).toMatch(/export\{\w+ as runCli,\w+ as setPackageSchemasDir\};$/)
  })
})

// The root `overrides` entry replaces the `cross-spawn` the pinned OpenSpec names, and
// `vendor:openspec:check` only compares the bundle with a build of what is installed. On an
// OpenSpec bump, drop the entry and this test, or re-check both.
test('the OpenSpec bundle takes the cross-spawn the override names', () => {
  const version = '7.1.2'
  const manifest = (path: string): { version: string; overrides?: Record<string, string> } =>
    JSON.parse(readFileSync(path, 'utf8'))
  expect(manifest(join(REPO_ROOT, 'package.json')).overrides?.['cross-spawn']).toBe(version)

  // What the build of the bundle resolves.
  const openspec = dirname(Bun.resolveSync('@fission-ai/openspec/package.json', cliDir))
  expect(manifest(Bun.resolveSync('cross-spawn/package.json', openspec)).version).toBe(version)

  // What the committed bundle was vendored with.
  const notices = readFileSync(join(cliDir, 'THIRD-PARTY-LICENSES.md'), 'utf8')
  expect([...notices.matchAll(/^## cross-spawn@(\S+)/gm)].map((match) => match[1])).toEqual([
    version,
  ])
})
