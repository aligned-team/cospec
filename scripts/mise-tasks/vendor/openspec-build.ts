// The build of the vendored single-file openspec bundle: `openspec-bundle.ts` writes it, and
// `apps/cli/test/unit/bundled-modules.test.ts` reads an unminified one.
//
// The bundle is a module of the cospec executable: importing it runs nothing. Its entry is openspec's
// bin file with other text, which exports the CLI's `runCli` and `setPackageSchemasDir`, so
// cospec says where the built-in schemas are before it runs the CLI (`apps/cli/src/openspec-entry.ts`).
//
// `dist/cli/index.js` ends with a main-module self-run that calls `runCli()` when `process.argv[1]`
// resolves to its own `import.meta.url`. Folded into the executable's code, `import.meta.url` can
// be the running module, and every command would run twice. The self-run block is stripped at load
// time; the build fails unless it is found exactly once, so an upstream rewrite cannot ship a
// bundle that runs by itself.
//
// The bundle also carries every module it loads, so none is looked up while it
// runs. openspec's own `createRequire` calls, which the bundler leaves for run
// time, become plain `require` calls in the same load step.

import { dirname, join, sep } from 'node:path'

// Bun writes these two variables of the builder's environment into a build and drops the branches
// they rule out; `bun test` sets `NODE_ENV=test`. A release compiles with neither set, which Bun
// reads as `development`, so every build that is scanned or vendored takes that value.
export const RELEASE_DEFINE: Readonly<Record<string, string>> = {
  'process.env.NODE_ENV': '"development"',
  'process.env.BUN_ENV': '"development"',
}

/** What stands in place of the bin file's text. */
const ENTRY =
  "export { runCli } from '../dist/cli/index.js'\n" +
  "export { setPackageSchemasDir } from '../dist/core/artifact-graph/resolver.js'\n"

export const SELF_RUN_BLOCK =
  'if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {\n' +
  '    runCli();\n' +
  '}\n'

/** Remove the one self-run block from openspec's CLI module source. */
function stripSelfRun(source: string, file: string): string {
  const count = source.split(SELF_RUN_BLOCK).length - 1
  if (count !== 1)
    throw new Error(
      `vendor:openspec: expected exactly one main-module self-run block in ${file}, ` +
        `found ${count} — the openspec CLI entry changed shape; re-probe before re-vendoring`,
    )
  return source.replace(SELF_RUN_BLOCK, '')
}

// openspec loads `cross-spawn` and its own `package.json` through `createRequire(import.meta.url)`,
// which the bundler leaves for run time. As plain `require` calls it resolves them here.
const REQUIRE_FORMS: readonly (readonly [RegExp, string])[] = [
  [/^import \{ createRequire \} from '(?:node:)?module';\n/gm, ''],
  [/^\s*const require = createRequire\(import\.meta\.url\);\n/gm, ''],
  [/createRequire\(import\.meta\.url\)\(/g, 'require('],
]

const staticRequire = (source: string): string =>
  REQUIRE_FORMS.reduce((text, [form, to]) => text.replace(form, to), source)

/** One bundle of the openspec whose bin entry is `binEntry`; `minify` is what is vendored. */
export async function buildOpenspecBundle(
  binEntry: string,
  { minify }: { minify: boolean },
): Promise<Bun.BuildArtifact> {
  const distDir = join(dirname(dirname(binEntry)), 'dist') + sep
  const cliModule = join(distDir, 'cli', 'index.js')

  let stripped = 0
  let replaced = 0
  const result = await Bun.build({
    entrypoints: [binEntry],
    target: 'bun',
    minify,
    define: RELEASE_DEFINE,
    plugins: [
      {
        name: 'openspec-load',
        setup(build) {
          build.onLoad({ filter: /[\\/]bin[\\/]openspec\.js$/ }, (args) => {
            if (args.path !== binEntry) return undefined
            replaced += 1
            return { contents: ENTRY, loader: 'js' }
          })
          build.onLoad({ filter: /[\\/]dist[\\/].*\.js$/ }, async (args) => {
            if (!args.path.startsWith(distDir)) return undefined
            let source = await Bun.file(args.path).text()
            if (args.path === cliModule) {
              stripped += 1
              source = stripSelfRun(source, args.path)
            }
            return { contents: staticRequire(source), loader: 'js' }
          })
        },
      },
    ],
  })

  if (!result.success) throw new AggregateError(result.logs, 'vendor:openspec: the build failed')
  // The transform must have run: a resolved path that never matched `cliModule`
  // would otherwise build the double-running bundle without complaint.
  if (stripped !== 1)
    throw new Error(`vendor:openspec: the self-run transform ran ${stripped} times on ${cliModule}`)
  if (replaced !== 1)
    throw new Error(`vendor:openspec: the entry's text replaced ${binEntry} ${replaced} times`)
  const [artifact] = result.outputs
  if (artifact === undefined || result.outputs.length !== 1)
    throw new Error(`vendor:openspec: expected one bundle output, got ${result.outputs.length}`)
  return artifact
}
