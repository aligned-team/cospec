#!/usr/bin/env bun
// Generate apps/cli/src/harness/released-headers.ts (the fingerprint of every frontmatter header a
// published release wrote, and of every header this tree writes) and
// apps/cli/test/fixtures/released-headers.json (one blanked header behind each released
// fingerprint).
//
// A release is read from the host's platform package on npm, checked against its sha512 integrity,
// and run with `init` in a throwaway project with an environment built from nothing. A published
// version never changes, so only the releases the table lacks are downloaded; `--all` reads every
// one again. The Windows packages lack some releases, so `--all` runs on macOS or Linux.
//
// Usage: mise run vendor:released-headers [--all]
// Run `mise run generate`, then this task, after every change to a generated header and before the
// next one: the files on disk may carry a header that no release wrote and only the committed
// CANON_HEADERS knows.

import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'

import pkg from '../../../apps/cli/package.json'
import {
  blankedHeader,
  computeContentHash,
  headerFingerprint,
  headerSurface,
  MANAGED_AUTHOR,
  splitFrontmatter,
} from '../../../apps/cli/src/core/managed-files.ts'
import { TYPE_TABLE } from '../../../apps/cli/src/core/schema-compose.ts'
import { HARNESS_NAMES } from '../../../apps/cli/src/harness/adapters.ts'
import {
  COPILOT_CLOUD_FILES,
  copilotAgentContent,
} from '../../../apps/cli/src/harness/copilot-cloud.ts'
import {
  RELEASED_HEADERS,
  type SurfaceHeaders,
} from '../../../apps/cli/src/harness/released-headers.ts'
import { renderHarnessFiles } from '../../../apps/cli/src/harness/render.ts'
import fixture from '../../../apps/cli/test/fixtures/released-headers.json'

const cliDir = join(import.meta.dir, '..', '..', '..', 'apps', 'cli')
const TABLE = join(cliDir, 'src', 'harness', 'released-headers.ts')
const FIXTURE = join(cliDir, 'test', 'fixtures', 'released-headers.json')
const FAIL = 'vendor:released-headers'
const PARALLEL = 4

interface Dist {
  tarball: string
  integrity: string
}

/** One distinct header: the first release that wrote it, one place it did, and the blanked text. */
interface Entry {
  release: string
  path: string
  header: string
}

/** What one release wrote: the headers by fingerprint, and the fingerprints by surface. */
interface Capture {
  headers: Map<string, Omit<Entry, 'release'>>
  surfaces: Map<string, Set<string>>
}

function add(surfaces: Map<string, Set<string>>, path: string, fingerprint: string): void {
  const surface = headerSurface(path)
  surfaces.set(surface, (surfaces.get(surface) ?? new Set()).add(fingerprint))
}

/** The surfaces that were given one set of headers, listed once with it. */
function bySet(surfaces: ReadonlyMap<string, ReadonlySet<string>>): SurfaceHeaders[] {
  const sets = new Map<string, { surfaces: string[]; headers: string[] }>()
  for (const surface of [...surfaces.keys()].toSorted()) {
    const headers = [...surfaces.get(surface)!].toSorted()
    const set = sets.get(headers.join()) ?? { surfaces: [], headers }
    set.surfaces.push(surface)
    sets.set(headers.join(), set)
  }
  return [...sets.values()]
}

/** The launcher's platform package (apps/cli/bin/cospec.js). */
function platformPackage(): string {
  const { platform, arch } = process
  let libc = ''
  if (platform === 'linux') {
    const report = process.report.getReport() as { header?: { glibcVersionRuntime?: string } }
    libc = report.header?.glibcVersionRuntime === undefined ? '-musl' : '-gnu'
  }
  return `@aligned-team/cospec-${platform}-${arch}${libc}`
}

async function download(url: string): Promise<Response> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${FAIL}: ${url} answered ${response.status}`)
  return response
}

/** The stdout of `argv`, which must exit 0. */
async function run(argv: string[], cwd: string, env: Record<string, string>): Promise<string> {
  const child = Bun.spawn(argv, { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  if (code !== 0) {
    throw new Error(`${FAIL}: ${argv.join(' ')} exited ${code}\n${stdout}${stderr}`)
  }
  return stdout
}

/** Nothing inherited: every home, config and temporary location is inside the throwaway. */
function sandboxEnv(home: string, tmp: string): Record<string, string> {
  const systemRoot = process.env.SystemRoot
  return {
    PATH: systemRoot === undefined ? '/usr/bin:/bin' : join(systemRoot, 'System32'),
    ...(systemRoot === undefined ? {} : { SystemRoot: systemRoot }),
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    XDG_CACHE_HOME: join(home, '.cache'),
    CODEX_HOME: join(home, '.codex'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    ZDOTDIR: home,
    TMPDIR: tmp,
    TEMP: tmp,
    TMP: tmp,
    OPENSPEC_TELEMETRY: '0',
    DO_NOT_TRACK: '1',
  }
}

/** The headers of the files with cospec's provenance under `roots`. */
function collect(
  version: string,
  roots: readonly (readonly [dir: string, prefix: string])[],
): Capture {
  const files = roots
    .flatMap(([dir, prefix]) =>
      readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => {
          const file = join(entry.parentPath, entry.name)
          return { file, path: prefix + relative(dir, file).split(sep).join('/') }
        }),
    )
    .toSorted((a, b) => (a.path < b.path ? -1 : 1))
  const found: Capture = { headers: new Map(), surfaces: new Map() }
  for (const { file, path } of files) {
    const text = readFileSync(file, 'utf8')
    const { frontmatter, body } = splitFrontmatter(text)
    const meta = frontmatter?.metadata as { author?: unknown; contentHash?: unknown } | undefined
    if (meta?.author !== MANAGED_AUTHOR) continue
    if (meta.contentHash !== computeContentHash(body)) {
      throw new Error(`${FAIL}: ${version} wrote ${path} with a contentHash its body does not have`)
    }
    const fingerprint = headerFingerprint(text)!
    add(found.surfaces, path, fingerprint)
    if (!found.headers.has(fingerprint)) {
      found.headers.set(fingerprint, { path, header: blankedHeader(text)! })
    }
  }
  if (found.headers.size === 0) throw new Error(`${FAIL}: ${version} wrote no file with a header`)
  return found
}

/** Download one release, run its `init` for every tool, and read the headers it wrote. */
async function capture(version: string, dist: Dist): Promise<Capture> {
  const work = mkdtempSync(join(tmpdir(), 'cospec-release-'))
  try {
    const bytes = Buffer.from(await (await download(dist.tarball)).arrayBuffer())
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`
    if (integrity !== dist.integrity) {
      throw new Error(`${FAIL}: ${dist.tarball} does not have the integrity npm lists`)
    }
    const [unpacked, project, home, tmp] = ['package', 'project', 'home', 'tmp'].map((name) => {
      const dir = join(work, name)
      mkdirSync(dir)
      return dir
    }) as [string, string, string, string]
    const tarball = join(work, 'release.tgz')
    writeFileSync(tarball, bytes)
    const env = sandboxEnv(home, tmp)
    await run(['tar', '-xzf', tarball, '-C', unpacked], work, env)
    const binary = join(
      unpacked,
      'package',
      'bin',
      process.platform === 'win32' ? 'cospec.exe' : 'cospec',
    )
    const argv = [binary, 'init', '--harness', 'all', '--no-gate', '--yes']
    if ((await run([binary, 'init', '--help'], project, env)).includes('--copilot-cloud')) {
      argv.push('--copilot-cloud')
    }
    await run(argv, project, env)
    console.log(`${FAIL}: read ${version}`)
    return collect(version, [
      [project, ''],
      [home, '~/'],
    ])
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Every header this tree writes: each tool row alone, both deliveries, and the Copilot agent. */
function canonHeaders(): SurfaceHeaders[] {
  const rendered = HARNESS_NAMES.flatMap((harness) =>
    renderHarnessFiles({ harnesses: [harness], typeTable: TYPE_TABLE, delivery: 'both' }),
  ).filter((file) => file.frontmatter !== null)
  const surfaces = new Map<string, Set<string>>()
  for (const { path, content } of [
    { path: COPILOT_CLOUD_FILES.agent, content: copilotAgentContent() },
    ...rendered,
  ]) {
    add(surfaces, path, headerFingerprint(content)!)
  }
  return bySet(surfaces)
}

/** A string array under `key`, laid out as `bun fmt` lays it out. */
function list(indent: string, key: string, values: readonly string[]): string {
  const quoted = values.map((value) => `'${value}'`)
  const line = `${indent}${key}[${quoted.join(', ')}]`
  // The comma after the array counts to the width.
  if (line.length < 100) return line
  return `${indent}${key}[\n${quoted.map((value) => `${indent}  ${value},\n`).join('')}${indent}]`
}

/** The items of a `SurfaceHeaders` array. */
function setList(indent: string, sets: readonly SurfaceHeaders[]): string {
  return sets
    .map(
      (set) =>
        `${indent}{\n${list(`${indent}  `, 'surfaces: ', set.surfaces)},\n` +
        `${list(`${indent}  `, 'headers: ', set.headers)},\n${indent}},\n`,
    )
    .join('')
}

const args = process.argv.slice(2)
if (args.some((arg) => arg !== '--all')) {
  console.error('usage: released-headers.ts [--all]')
  process.exit(2)
}
const all = args.includes('--all')

const name = platformPackage()
const packument = (await (
  await download(`https://registry.npmjs.org/${name.replaceAll('/', '%2f')}`)
).json()) as { versions: Record<string, { dist: Dist }> }
const published = Object.keys(packument.versions)
  .filter((version) => /^\d+\.\d+\.\d+$/.test(version))
  .toSorted(Bun.semver.order)
// The version in the tree is the last release: its headers are read before they can change.
if (!published.includes(pkg.version)) {
  throw new Error(`${FAIL}: npm does not list ${name}@${pkg.version}, the version in the tree`)
}
const known = new Map(
  RELEASED_HEADERS.flatMap((group) => {
    const surfaces = new Map(
      group.surfaces.flatMap((set) =>
        set.surfaces.map((surface) => [surface, new Set(set.headers)] as const),
      ),
    )
    return group.releases.map((release) => [release, surfaces] as const)
  }),
)
const dropped = [...known.keys()].filter((version) => !published.includes(version))
if (dropped.length > 0) {
  throw new Error(`${FAIL}: the table has releases ${name} does not list: ${dropped.join(', ')}`)
}

const releases = new Map<string, ReadonlyMap<string, ReadonlySet<string>>>(all ? [] : known)
const entries = new Map<string, Entry>(
  all
    ? []
    : (fixture as Entry[]).map((entry) => [
        headerFingerprint(`---\n${entry.header}\n---\n`)!,
        entry,
      ]),
)

const queue = published.filter((version) => !releases.has(version))
const captured = new Map<string, Capture>()
const worker = async (): Promise<void> => {
  const version = queue.shift()
  if (version === undefined) return
  captured.set(version, await capture(version, packument.versions[version]!.dist))
  return worker()
}
await Promise.all(Array.from({ length: PARALLEL }, worker))

for (const version of published) {
  const found = captured.get(version)
  if (found === undefined) continue
  releases.set(version, found.surfaces)
  for (const [fingerprint, header] of found.headers) {
    const first = entries.get(fingerprint)
    if (first === undefined || Bun.semver.order(version, first.release) < 0) {
      entries.set(fingerprint, { release: version, ...header })
    }
  }
}

const groups: { releases: string[]; surfaces: SurfaceHeaders[] }[] = []
for (const version of published) {
  const surfaces = bySet(releases.get(version)!)
  const last = groups.at(-1)
  if (last !== undefined && JSON.stringify(last.surfaces) === JSON.stringify(surfaces)) {
    last.releases.push(version)
  } else {
    groups.push({ releases: [version], surfaces })
  }
}
const canon = canonHeaders()

writeFileSync(
  TABLE,
  `// GENERATED by scripts/mise-tasks/vendor/released-headers.ts from the published releases of
// @aligned-team/cospec (its platform packages) and from this tree's canon.
// Do not edit; run \`mise run generate\`, then \`mise run vendor:released-headers\`.

/** The header fingerprints written to each of \`surfaces\` (\`headerSurface\`). */
export interface SurfaceHeaders {
  surfaces: readonly string[]
  headers: readonly string[]
}

/** What each release wrote, consecutive releases that wrote the same grouped. */
export const RELEASED_HEADERS: readonly {
  releases: readonly string[]
  surfaces: readonly SurfaceHeaders[]
}[] = [
${groups
  .map(
    (group) =>
      `  {\n${list('    ', 'releases: ', group.releases)},\n    surfaces: [\n` +
      `${setList('      ', group.surfaces)}    ],\n  },\n`,
  )
  .join('')}]

/** What this tree writes. */
export const CANON_HEADERS: readonly SurfaceHeaders[] = [
${setList('  ', canon)}]
`,
)
const sorted = [...entries.values()].toSorted(
  (a, b) => Bun.semver.order(a.release, b.release) || (a.path < b.path ? -1 : 1),
)
writeFileSync(FIXTURE, `${JSON.stringify(sorted, null, 2)}\n`)
console.log(
  `${FAIL}: ${published.length} releases in ${groups.length} groups, ${sorted.length} released ` +
    `headers, ${new Set(canon.flatMap((set) => set.headers)).size} canon headers (${captured.size} read)`,
)
