// Operating-root resolution (store-awareness). Every command resolves exactly
// one root up front — a local OpenSpec root, or a registered OpenSpec store —
// and then threads it: `root.base` to the filesystem readers, `root` to the
// wrapped openspec calls (which thread `root.storeArgs`, set only for an
// explicit `--store`, right after the command path). The selection is a port of
// upstream's `resolveOpenSpecRoot` (`dist/core/root-selection.js`), ported at
// 1.13.1 and re-read at 1.17.0, whose only change there is the no-root store
// suggestion (step 4, ported in `core/git-origin.ts`), so cospec and bare openspec
// agree on which root a command targets from any directory;
// `test/contract/root-resolution.test.ts` pins the port to the binary fixture
// by fixture:
//
//   1. an explicit `--store <id>` selects that store (`store`), else
//   2. the qualifying ancestor walk: from the canonical cwd upward, the nearest
//      `openspec/` directory with a planning shape (`specs/` or `changes/` as a
//      directory not carrying store metadata) or a config file
//      (`config.yaml`, else `config.yml`). A bare `openspec/` is skipped, so the
//      `~/openspec/<id>` store layout never makes `$HOME` a phantom root.
//      A planning root always wins (`nearest`); a `store:` pointer on it is
//      ignored with a warning. Only a config-only root follows its pointer
//      (`declared`); without one it is itself the root (`nearest`), else
//   3. the machine-global `defaultStore` (`global_default`), read from the
//      global config file only once the walk found nothing, else
//   4. a hard error when stores are registered, naming the one whose id is the
//      kebab-cased name of the cwd's `origin` when there is one (a suggestion,
//      never a selection; git runs only here, never for `templates`/`schema`),
//      else listing the registered ids; with no store registered, else
//   5. the cwd as an implicit root (`implicit`); each command's own
//      missing-`openspec/` check reports it from there.
//
// Every store selection is verified on disk (identity metadata, then root
// health) before it is used, and announced on stderr in human mode.
//
// `update` and `doctor` also list every qualifying root (`findInstallations`),
// by the same walk and the same predicate (`isQualifyingRoot`), so the first
// entry is always the root `findQualifyingRoot` selects.
//
// A `references:` list in config.yaml is read-only upstream context (openspec
// surfaces it in `instructions`) and is deliberately NOT a root override — it
// never redirects where a change is created or gated.

import { accessSync, constants, readFileSync, realpathSync, type Stats, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import { parse as parseYaml } from 'yaml'

import type { ProbeShell } from './git-origin.ts'
import { globalConfigPath } from './global-config.ts'
import { KEBAB_ID } from './kebab-id.ts'
import { isNestedWorktreeRoot } from './nested-checkout.ts'
import {
  openspecStoreList,
  type Root,
  runOpenspec,
  type StoreListEntry,
  StoreRegistryError,
  suppressRelayedStderrLine,
} from './openspec.ts'
import { respellRemedies } from './remedies.ts'

export type { Root } from './openspec.ts'
export { localRoot } from './openspec.ts'

/** How the root was selected — upstream's `root.source` vocabulary. */
export type RootSource = 'store' | 'declared' | 'nearest' | 'global_default' | 'implicit'

export type ResolvedRoot = Root & { source: RootSource }

export interface RootDiagnostic {
  severity: 'error'
  code: string
  message: string
  /** Optional, as upstream's is; every diagnostic cospec builds itself has one. */
  target?: string
  /** Optional, as upstream's is: a failure with nothing to suggest omits it. */
  fix?: string
}

/**
 * A root-selection failure carrying upstream's diagnostic (code, target, fix).
 * `message` ends in a `Fix:` line, when there is a fix, so the top-level
 * handler prints both.
 */
export class RootSelectionError extends Error {
  readonly diagnostic: RootDiagnostic

  constructor(diagnostic: Omit<RootDiagnostic, 'severity'>) {
    super(
      diagnostic.fix === undefined
        ? diagnostic.message
        : `${diagnostic.message}\nFix: ${diagnostic.fix}`,
    )
    this.name = 'RootSelectionError'
    this.diagnostic = { severity: 'error', ...diagnostic }
  }
}

/**
 * The one `--json` document for a resolver hard-error (design D12): the
 * command's own empty failure payload (`payload`, e.g. `context`'s
 * `root: null, members: []`), then upstream's `status` envelope carrying the
 * diagnostic — keys in upstream's order (`{...failurePayload, status}`) and
 * pretty-printed as the binary prints its own.
 */
export function rootSelectionDocument(
  error: RootSelectionError,
  payload: Readonly<Record<string, unknown>> = {},
): string {
  const { severity, code, message, target, fix } = error.diagnostic
  const status = [
    {
      severity,
      code,
      message,
      ...(target === undefined ? {} : { target }),
      ...(fix === undefined ? {} : { fix }),
    },
  ]
  return `${JSON.stringify({ ...payload, status }, null, 2)}\n`
}

const STORE_METADATA = join('.openspec-store', 'store.yaml')
const KEBAB_ID_FIX = 'Use kebab-case with lowercase letters, numbers, and single hyphen separators.'

const doctorFix = (id: string): string => `Run cospec store doctor ${id} to inspect it.`

/**
 * Print a line `resolveRoot` owns and register it, so a relayed wrapped call
 * that re-derives the same root does not print it a second time (design D7).
 */
function printOwnLine(line: string): void {
  suppressRelayedStderrLine(line)
  process.stderr.write(`${line}\n`)
}

// --- Filesystem reads --------------------------------------------------------

function isErrnoCode(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === code
}

/**
 * The `code` of a raw failure's `--json` diagnostic: `store ls`'s fallback for
 * a failure that is not a `StoreError`. The binary reports a per-command code
 * there (`list_error`, `change_error`, …), which is `cli-surface-parity`'s
 * (roadmap row 37); the message and the exit code are this class's contract.
 */
const RAW_FAILURE_CODE = 'store_error'

/**
 * A resolver read that upstream rethrows raw rather than as a selection
 * diagnostic: an errno other than `ENOENT` from a file the selected store's
 * inspection reads, or a registry read `store ls` failed with something other
 * than a `StoreError`. It fails the command with the binary's message,
 * verbatim, never behind a pointer's or `defaultStore`'s origin prefix, with no
 * target and no fix, and exit 1; being a `RootSelectionError`, it is one
 * `--json` document, and `templates`/`schema` fall back to the cwd for it.
 */
export class RawSelectionError extends RootSelectionError {
  constructor(message: string) {
    super({ code: RAW_FAILURE_CODE, message })
    this.name = 'RawSelectionError'
  }
}

/**
 * The one way the resolver touches the filesystem: `read(path)`'s value,
 * `null` when the path does not exist (`ENOENT`), and a `RawSelectionError`
 * carrying the binary's message for any other errno, verbatim. What else a
 * failure means is each caller's, mirroring upstream's read of that file: the
 * store's metadata and root health let the raw error stand, while the
 * pointer, the global config and the ancestor walk treat every failure as
 * upstream does.
 *
 * The message is passed through as this runtime's `fs` throws it, with no
 * reformatting. cospec runs the binary under Bun, and Bun (1.4.4) words a
 * failed `read` (`store.yaml` as a directory) with no path —
 * `EISDIR: illegal operation on a directory, read`, `error.path` undefined —
 * in cospec's own `readFileSync` and in the binary's `fs.promises.readFile`
 * alike, so the relayed message already matches the binary's. Node 22.23.2
 * (the tests-only pin) prints the same line; cospec never runs Node, so a Node
 * line that names the path there is not a message cospec's binary prints.
 */
function resolverRead<T>(path: string, read: (path: string) => T): T | null {
  try {
    return read(path)
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) return null
    const errno = error as NodeJS.ErrnoException
    if (error instanceof Error && typeof errno.code === 'string')
      throw new RawSelectionError(errno.message)
    throw error
  }
}

const readText = (path: string): string | null => resolverRead(path, (p) => readFileSync(p, 'utf8'))

/**
 * The binary always runs under Node, whose `fs.promises.stat` names the
 * failing syscall `stat` in every errno message. Bun's `statSync` reports the
 * same failure as `statx` on a Linux kernel new enough for libuv to use that
 * syscall, and `stat` elsewhere (macOS locally, some CI kernels) — a runtime
 * detail this project's own unit tests deliberately capture from the live
 * runtime rather than assert a literal, for exactly this reason (see
 * `root.test.ts`, "resolveRoot — raw read failures"). Byte-for-byte parity
 * with the binary's message, this class's contract, means cospec's own
 * message can't carry that detail: normalize it at the resolver's one stat
 * call site, not by asserting a looser message everywhere it is read.
 */
export function nodeStatMessage(message: string): string {
  return message.replace(", statx '", ", stat '")
}

const statPath = (path: string): Stats | null => {
  try {
    return resolverRead(path, (p) => statSync(p))
  } catch (error) {
    if (error instanceof RawSelectionError)
      throw new RawSelectionError(nodeStatMessage(error.message))
    throw error
  }
}

/**
 * Upstream's catch-all probes (`existsSync`, and a `statSync` whose every
 * failure reads as "not a directory"): a path the resolver may not stat is
 * absent, never a failure, for the ancestor walk and the pointer lookup.
 */
function probe(path: string): Stats | null {
  try {
    return statPath(path)
  } catch (error) {
    if (error instanceof RawSelectionError) return null
    throw error
  }
}

function canonicalize(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    try {
      return realpathSync(path)
    } catch {
      return resolve(path)
    }
  }
}

function isDirectory(path: string): boolean {
  return probe(path)?.isDirectory() ?? false
}

function exists(path: string): boolean {
  return probe(path) !== null
}

type PathKind = 'directory' | 'file' | 'other' | 'missing'

/** Upstream's `pathKind`: only a missing path is an expected outcome; any other errno is raw. */
function pathKind(path: string): PathKind {
  const stat = statPath(path)
  if (stat === null) return 'missing'
  if (stat.isDirectory()) return 'directory'
  return stat.isFile() ? 'file' : 'other'
}

/** The canonical directory a walk starts from; `resolveRoot` has asserted it exists. */
function canonicalStart(cwd: string): string {
  return canonicalize(resolve(cwd))
}

/**
 * `--cwd` is cospec's own flag, so nothing upstream guards it: an invocation
 * directory that is not an existing directory would otherwise surface as the
 * runtime's spawn ENOENT, naming the interpreter's path instead of the user's.
 * It is not a read upstream's resolver makes, so it stays outside
 * `resolverRead`: a directory the user may not stat must never become a
 * selection failure `templates` and `schema` fall back to running in. The
 * forward rows that select no root (`store`, `config`, `workset`) run it first
 * too, so a missing `--cwd` is the same refusal on every command (design D10
 * of `passthrough-json-and-doctor`).
 */
export function assertInvocationDirectory(cwd: string): void {
  let isDir: boolean
  try {
    isDir = statSync(cwd).isDirectory()
  } catch (error) {
    if (!isErrnoCode(error, 'ENOENT') && !isErrnoCode(error, 'ENOTDIR')) throw error
    isDir = false
  }
  if (!isDir)
    throw new RootSelectionError({
      code: 'directory_not_found',
      message: `directory not found: ${cwd}`,
      target: 'cwd',
    })
}

/** Whether two paths name one directory (same device and inode); an unreachable one names none. */
function sameDirectory(a: string, b: string): boolean {
  try {
    const first = statSync(a)
    const second = statSync(b)
    return first.dev === second.dev && first.ino === second.ino
  } catch (error) {
    for (const code of ['ENOENT', 'ENOTDIR', 'ELOOP', 'ENAMETOOLONG', 'EACCES'])
      if (isErrnoCode(error, code)) return false
    throw error
  }
}

/**
 * The absolute path `--cwd <raw>` names, made absolute the way a shell's `cd <raw>` sets
 * `PWD`: lexically, never resolved through a link. A relative path is read against the
 * inherited `PWD` when that names the process's directory (a shell's logical path, which a
 * link may make differ from `process.cwd()`), as `cd` reads it, and only when the result is
 * the same directory the process-relative path names (a `..` through a link can differ, and
 * the directory cospec runs in must not change). The probe's `PWD` is this path.
 */
export function cdTarget(raw: string): string {
  const physical = resolve(process.cwd(), raw)
  if (isAbsolute(raw) || process.platform === 'win32') return physical
  const pwd = process.env['PWD']
  if (pwd === undefined || !isAbsolute(pwd) || !sameDirectory(pwd, process.cwd())) return physical
  const logical = resolve(pwd, raw)
  return sameDirectory(logical, physical) ? logical : physical
}

// --- Store pointer and classification ---------------------------------------

/** A `store:` pointer read the way upstream's `readStorePointer` reads it. */
export type StorePointer =
  | { filePath: null }
  | { filePath: string; value?: string; malformed?: undefined }
  | { filePath: string; value?: undefined; malformed: 'unparseable' | 'non_string' }

function configFilePath(base: string): string | null {
  for (const name of ['config.yaml', 'config.yml']) {
    const path = join(base, 'openspec', name)
    if (exists(path)) return path
  }
  return null
}

/**
 * Read the `store:` pointer from `<base>/openspec/config.yaml` (else
 * `config.yml`). An empty, comment-only or non-mapping document carries no
 * pointer; a document that cannot be read (any errno, as upstream's
 * `readStorePointer` catches every failure) or parsed, or a non-string
 * `store`, is malformed, which fails the command only where the pointer would
 * be followed.
 */
export function configStorePointer(base: string): StorePointer {
  const filePath = configFilePath(base)
  if (filePath === null) return { filePath: null }
  let body: string | null
  try {
    body = readText(filePath)
  } catch (error) {
    if (!(error instanceof RawSelectionError)) throw error
    body = null
  }
  if (body === null) return { filePath, malformed: 'unparseable' }
  let doc: unknown
  try {
    doc = parseYaml(body)
  } catch {
    return { filePath, malformed: 'unparseable' }
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return { filePath }
  const value = (doc as Record<string, unknown>).store
  if (value === undefined) return { filePath }
  if (typeof value === 'string') return { filePath, value }
  return { filePath, malformed: 'non_string' }
}

/** `specs/` or `changes/` as a directory that is not itself a store checkout. */
function isPlanningDirectory(path: string): boolean {
  return isDirectory(path) && !exists(join(path, STORE_METADATA))
}

function hasPlanningShape(base: string): boolean {
  return (
    isPlanningDirectory(join(base, 'openspec', 'specs')) ||
    isPlanningDirectory(join(base, 'openspec', 'changes'))
  )
}

/**
 * Whether `cospec init` at `dir`, a directory holding `openspec/`, leaves the project's own files
 * alone: its `openspec/` has no planning shape and its config declares a `store:` line, or one it
 * cannot read. {@link initPointerCheck} refuses that target or installs integrations only there,
 * and neither scans the project for OpenSpec leftovers. It reads what that check reads at `dir`.
 */
export function initSkipsProjectFiles(dir: string): boolean {
  if (hasPlanningShape(dir)) return false
  const pointer = configStorePointer(dir)
  return (
    pointer.filePath !== null && (pointer.malformed !== undefined || pointer.value !== undefined)
  )
}

/** What `cospec init` may do at a target (`initPointerCheck`). */
export type InitPointerCheck =
  | { refusal: string }
  | { refusal?: undefined; integrationsOnly: false }
  | { refusal?: undefined; integrationsOnly: true; store: string; pointerFile: string }

/**
 * `cospec init`'s pointer guard, a port of the binary's (`core/init.js`, 1.15.0, which runs
 * before its legacy cleanup, language check and every write): the nearest ancestor of `target`
 * (itself included) with an `openspec/` directory, when that directory has no planning shape,
 * is a config-only pointer dir. A malformed `store:` line there is refused. A valid one is
 * refused below the pointer repo's root, and at the root itself init installs integrations
 * only — the store must still resolve, as the binary resolves it, and the pointer's config and
 * planning tree are left alone. A directory with a planning shape is a real root: its `store:`
 * line is ignored.
 */
export async function initPointerCheck(target: string): Promise<InitPointerCheck> {
  const start = canonicalStart(target)
  let dir = start
  while (!isDirectory(join(dir, 'openspec'))) {
    const parent = dirname(dir)
    if (parent === dir) return { integrationsOnly: false }
    dir = parent
  }
  if (hasPlanningShape(dir)) return { integrationsOnly: false }
  const pointer = configStorePointer(dir)
  if (pointer.filePath === null) return { integrationsOnly: false }
  if (pointer.malformed !== undefined) {
    const problem =
      pointer.malformed === 'unparseable'
        ? 'the config file could not be read as YAML'
        : 'the store key must be a single store id string'
    return {
      refusal:
        `The store declaration in ${pointer.filePath} is invalid (${problem}). ` +
        'Fix or remove the store: line before running cospec init.',
    }
  }
  if (pointer.value === undefined) return { integrationsOnly: false }
  if (dir !== start)
    return {
      refusal:
        `This repo's planning is externalized to store '${pointer.value}' (${pointer.filePath}). ` +
        'Run cospec init from the pointer repo root to install integrations.',
    }
  // The binary resolves the root here, so an unregistered store fails init.
  await selectRoot(start, undefined, true)
  return { integrationsOnly: true, store: pointer.value, pointerFile: pointer.filePath }
}

/** Whether `dir` (canonical) has an `openspec/` with a planning shape or a config file. */
function isQualifyingRoot(dir: string): boolean {
  return (
    isDirectory(join(dir, 'openspec')) && (hasPlanningShape(dir) || configFilePath(dir) !== null)
  )
}

/**
 * The nearest canonical ancestor of `cwd` whose `openspec/` directory has a
 * planning shape or a config file; `null` when none does.
 */
function findQualifyingRoot(cwd: string): string | null {
  let dir = canonicalStart(cwd)
  while (true) {
    if (isQualifyingRoot(dir)) return canonicalize(dir)
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** A qualifying root found by `findInstallations`. */
export interface Installation {
  /** The canonical directory holding `openspec/`. */
  path: string
  /** A directory between the cwd and this root has its own `.git`: another git checkout. */
  otherCheckout: boolean
}

/**
 * Every qualifying root at or above `cwd`, nearest first, by the walk and the
 * predicate `findQualifyingRoot` uses (its result is always the first entry).
 * A parent repo of a nested worktree is listed and marked `otherCheckout`
 * rather than hidden, so the walk never forks from root selection.
 */
export function findInstallations(cwd: string): Installation[] {
  const found: Installation[] = []
  let otherCheckout = false
  let dir = canonicalStart(cwd)
  while (true) {
    if (isQualifyingRoot(dir)) found.push({ path: canonicalize(dir), otherCheckout })
    const parent = dirname(dir)
    if (parent === dir) return found
    if (isNestedWorktreeRoot(dir)) otherCheckout = true
    dir = parent
  }
}

// --- Store selection ----------------------------------------------------------

/**
 * Upstream's `validateStoreId`, applied to whatever value arrives. A
 * `defaultStore` is raw JSON, and upstream's checks — its `length`, strict
 * `===`, and regex tests that stringify their argument — are reproduced as
 * written, so a non-string passes or fails exactly as it does there (`[]` is
 * empty, `['beta']` and `5` are kebab-case, `{}` is not).
 */
function validateStoreId(id: unknown): void {
  const text = String(id)
  let problem: string | null = null
  if ((Object(id) as { length?: unknown }).length === 0) problem = 'Store id must not be empty'
  else if (id === '.' || id === '..') problem = `Store id must not be '${text}'`
  else if (/[\\/]/u.test(text)) problem = 'Store id must not contain path separators'
  else if (!KEBAB_ID.test(text))
    problem =
      'Store id must be kebab-case with lowercase letters, numbers, and single hyphen separators'
  if (problem !== null)
    throw new RootSelectionError({
      code: 'invalid_store_id',
      message: problem,
      target: 'store.id',
      fix: KEBAB_ID_FIX,
    })
}

function invalidMetadata(detail: string): RootSelectionError {
  return new RootSelectionError({
    code: 'invalid_store_metadata',
    message: `Invalid store metadata state: ${detail}`,
    target: 'store.metadata',
    fix: 'Repair .openspec-store/store.yaml.',
  })
}

/**
 * The metadata `id`, `null` when the file is missing; throws when it is
 * invalid, and raw (as upstream's `readOptionalStoreMetadataState` rethrows)
 * when it cannot be read.
 */
function readStoreMetadataId(storeRoot: string): string | null {
  const body = readText(join(storeRoot, STORE_METADATA))
  if (body === null) return null
  let doc: unknown
  try {
    doc = parseYaml(body)
  } catch (error) {
    throw invalidMetadata(error instanceof Error ? error.message : String(error))
  }
  // Upstream validates `{version: 1, id: string, remote?: non-empty string}`,
  // strict; the issue wording here is cospec's own.
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc))
    throw invalidMetadata('root: expected an object')
  const record = doc as Record<string, unknown>
  const issues: string[] = []
  if (record.version !== 1) issues.push('version: expected 1')
  if (typeof record.id !== 'string') issues.push('id: expected a string')
  if (
    record.remote !== undefined &&
    (typeof record.remote !== 'string' || record.remote.length === 0)
  )
    issues.push('remote: expected a non-empty string')
  const extra = Object.keys(record).filter((key) => !['version', 'id', 'remote'].includes(key))
  if (extra.length > 0) issues.push(`root: unrecognized keys ${extra.join(', ')}`)
  if (issues.length > 0) throw invalidMetadata(issues.join('; '))
  const id = record.id as string
  validateStoreId(id)
  return id
}

/** Upstream's `inspectOpenSpecRoot`, reduced to the problems that fail selection. */
function openspecRootProblems(storeRoot: string): string[] {
  const rootKind = pathKind(storeRoot)
  if (rootKind === 'missing') return ['Store root does not exist.']
  if (rootKind !== 'directory') return ['Store root is not a directory.']
  const openspecKind = pathKind(join(storeRoot, 'openspec'))
  if (openspecKind === 'missing') return ['Missing openspec/ directory.']
  if (openspecKind !== 'directory') return ['openspec/ exists but is not a directory.']
  const problems: string[] = []
  const yamlKind = pathKind(join(storeRoot, 'openspec', 'config.yaml'))
  const ymlKind = pathKind(join(storeRoot, 'openspec', 'config.yml'))
  if (yamlKind !== 'file' && ymlKind !== 'file')
    problems.push(
      yamlKind !== 'missing' || ymlKind !== 'missing'
        ? 'OpenSpec config path exists but is not a file.'
        : 'Missing openspec/config.yaml or openspec/config.yml.',
    )
  const planningDir = (rel: string): PathKind => {
    const kind = pathKind(join(storeRoot, rel))
    if (kind !== 'directory' && kind !== 'missing')
      problems.push(`${rel}/ exists but is not a directory.`)
    return kind
  }
  planningDir('openspec/specs')
  if (planningDir('openspec/changes') === 'directory') planningDir('openspec/changes/archive')
  return problems
}

/**
 * Upstream's `inspectRegisteredStore`: identity first (metadata present, valid,
 * naming the registered id), then root health. Reads files only.
 */
function assertHealthyStore(id: string, storeRoot: string): void {
  const actualId = readStoreMetadataId(storeRoot)
  if (actualId === null)
    throw new RootSelectionError({
      code: 'store_identity_mismatch',
      message: `Store '${id}' is missing identity metadata at ${join(storeRoot, STORE_METADATA)}. ${doctorFix(id)}`,
      target: 'store.metadata',
      fix: doctorFix(id),
    })
  if (actualId !== id)
    throw new RootSelectionError({
      code: 'store_identity_mismatch',
      message: `Store '${id}' metadata id '${actualId}' does not match its registered id. ${doctorFix(id)}`,
      target: 'store.metadata',
      fix: doctorFix(id),
    })
  const problems = openspecRootProblems(storeRoot)
  if (problems.length > 0)
    throw new RootSelectionError({
      code: 'unhealthy_store_root',
      message: `Store '${id}' does not have a healthy OpenSpec root at ${storeRoot}: ${problems.join(' ')} ${doctorFix(id)}`,
      target: 'openspec.root',
      fix: doctorFix(id),
    })
}

/**
 * The registered stores, as `openspec store ls --json` lists them. A registry
 * the binary cannot parse fails selection with the binary's own diagnostic
 * (`invalid_store_registry`, naming the file to repair), as upstream's
 * resolver turns its registry read's `StoreError` into a `RootSelectionError`;
 * its text is spelled through cospec's remedies like every relayed fix. Any
 * other read failure is a `RawSelectionError`, as upstream rethrows it raw.
 */
async function registeredStores(cwd: string): Promise<StoreListEntry[]> {
  try {
    return (await openspecStoreList(cwd)).stores
  } catch (error) {
    if (!(error instanceof StoreRegistryError)) throw error
    const { code, message, target, fix } = error.diagnostic
    if (!error.storeError) throw new RawSelectionError(message)
    throw new RootSelectionError({
      code,
      message: respellRemedies(message),
      ...(target === undefined ? {} : { target }),
      ...(fix === undefined ? {} : { fix: respellRemedies(fix) }),
    })
  }
}

/**
 * Resolve a store id to a root via the machine registry
 * (`openspec store ls --json`), verifying the store on disk first. Throws a
 * `RootSelectionError` naming the known stores when the id is not registered
 * — a mistyped id fails loudly rather than silently falling back to local.
 * `id` is `unknown` because a `defaultStore` is raw JSON: the lookup is by
 * strict equality, as upstream's is, so a non-string id is never registered.
 */
export async function resolveStore(
  cwd: string,
  id: unknown,
  source: 'store' | 'declared' | 'global_default' = 'store',
): Promise<ResolvedRoot> {
  validateStoreId(id)
  const stores = await registeredStores(cwd)
  const found = stores.find((s) => s.id === id)
  if (found === undefined) {
    const known = stores.map((s) => s.id).join(', ')
    const message =
      `unknown store '${String(id)}' — register it with 'cospec store register <path>' or check ` +
      `'cospec store ls'. Registered stores: ${known || '(none registered)'}`
    throw new RootSelectionError(
      known === ''
        ? {
            code: 'no_registered_stores',
            message,
            target: 'store.id',
            fix: `Run cospec store setup ${String(id)} or cospec store register <path> first.`,
          }
        : {
            code: 'unknown_store',
            message,
            target: 'store.id',
            fix: 'Pass a registered store id, or run cospec store list.',
          },
    )
  }
  assertHealthyStore(found.id, found.root)
  return {
    base: canonicalize(found.root),
    cwd,
    // Only an explicit `--store` is threaded: a wrapped call spawned in `cwd`
    // re-derives a pointer or `defaultStore` root itself, so its relayed
    // `root.source` reads `declared`/`global_default` as upstream's does.
    storeArgs: source === 'store' ? ['--store', found.id] : [],
    store: found.id,
    source,
  }
}

/**
 * Re-throw a store failure reached through a pointer or `defaultStore` behind
 * upstream's origin prefix, reshaping the unknown-store fix for the actual
 * mistake (the user never passed `--store`).
 */
async function withOrigin(
  select: () => Promise<ResolvedRoot>,
  prefix: string,
  unknownFix: (code: string) => string | undefined,
): Promise<ResolvedRoot> {
  try {
    return await select()
  } catch (error) {
    if (!(error instanceof RootSelectionError) || error instanceof RawSelectionError) throw error
    const { code, message, target, fix } = error.diagnostic
    throw new RootSelectionError({
      code,
      message: `${prefix}${message}`,
      target,
      fix: unknownFix(code) ?? fix,
    })
  }
}

/** Config paths already warned about: upstream warns once per path per process. */
const warnedInvalidJsonPaths = new Set<string>()

/**
 * The machine-global config document, read as upstream's `getGlobalConfig()` reads it: the file
 * at the path `openspec config path` prints (`globalConfigPath` computes the same one), parsed as
 * JSON. Upstream's documented contract is "defaults if the file doesn't exist or is invalid":
 * ANY failure to read or parse the file (missing, a directory, no read permission, not JSON) and
 * a JSON root that is not an object carry no document, and only a file that is not JSON warns,
 * once per path, with upstream's own line — unless `warn: false`, for a command whose upstream
 * counterpart never runs root selection (design D8). A silent read leaves the path unwarned, so
 * a later warning read still prints the line once. Catching the raw read failure below is that
 * contract, not a swallowed error: the binary answers the same command with its defaults.
 */
export async function readGlobalConfigDocument(
  cwd: string,
  opts: { warn?: boolean } = {},
): Promise<Record<string, unknown> | undefined> {
  return (await readGlobalConfig(cwd, opts)).document
}

/** Whether a process can be started in `cwd`. */
function canEnter(cwd: string): boolean {
  try {
    accessSync(cwd, constants.X_OK)
    return statSync(cwd).isDirectory()
  } catch {
    return false
  }
}

/**
 * The machine-global config path, and its document when it has one. A relative path is read from
 * this process's directory, never from `cwd`, which only decides whether the read is refused.
 */
export async function readGlobalConfig(
  cwd: string,
  opts: { warn?: boolean } = {},
): Promise<{ path: string; document?: Record<string, unknown> }> {
  const configPath = globalConfigPath(process.env, homedir(), process.platform)
  if (configPath.includes('\n') || !canEnter(cwd))
    await runOpenspec(['config', 'path'], {
      cwd,
      expect: {
        exitCodes: [0],
        postCondition: (r) => /^[^\n]+\n$/u.test(r.stdout) || 'did not print one path',
      },
    })
  if (!exists(configPath)) return { path: configPath }
  let body: string | null
  try {
    body = readText(configPath)
  } catch (error) {
    if (!(error instanceof RawSelectionError)) throw error
    return { path: configPath }
  }
  if (body === null) return { path: configPath }
  let doc: unknown
  try {
    doc = JSON.parse(body)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    if (opts.warn !== false && !warnedInvalidJsonPaths.has(configPath)) {
      warnedInvalidJsonPaths.add(configPath)
      printOwnLine(`Warning: Invalid JSON in ${configPath}, using defaults`)
    }
    return { path: configPath }
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return { path: configPath }
  return { path: configPath, document: doc as Record<string, unknown> }
}

/**
 * The machine-global `defaultStore`, with its value returned raw: a padded string, a trailing
 * newline, a number or an array reaches selection unchanged and fails there as the binary's
 * does; `config get` could not carry that, since it prints the value as text.
 */
export async function readDefaultStore(
  cwd: string,
  opts: { warn?: boolean } = {},
): Promise<unknown> {
  return (await readGlobalConfigDocument(cwd, opts))?.defaultStore
}

// --- Selection ---------------------------------------------------------------

async function resolveQualifyingRoot(
  cwd: string,
  base: string,
  quiet: boolean,
): Promise<ResolvedRoot> {
  const pointer = configStorePointer(base)
  if (hasPlanningShape(base)) {
    if (!quiet && pointer.filePath !== null && pointer.value !== undefined)
      printOwnLine(
        `Warning: ${pointer.filePath} declares store '${pointer.value}', but this directory is ` +
          'a real OpenSpec root; the declaration is ignored.',
      )
    return { base, cwd, storeArgs: [], store: undefined, source: 'nearest' }
  }
  if (pointer.filePath === null || pointer.value === undefined) {
    if (pointer.filePath !== null && pointer.malformed !== undefined) {
      const { filePath, malformed } = pointer
      throw new RootSelectionError({
        code: 'invalid_store_pointer',
        message:
          `Invalid store declaration in ${filePath}: ` +
          (malformed === 'unparseable'
            ? 'the config file could not be read as YAML.'
            : 'the store key must be a single store id string.'),
        target: 'store.pointer',
        fix:
          malformed === 'unparseable'
            ? `Fix the YAML syntax in ${filePath}.`
            : `Edit ${filePath} so the store key is a registered store id, or remove it.`,
      })
    }
    return { base, cwd, storeArgs: [], store: undefined, source: 'nearest' }
  }
  const { filePath, value } = pointer
  return withOrigin(
    () => resolveStore(cwd, value, 'declared'),
    `Declared in ${filePath}: `,
    (code) =>
      code === 'unknown_store'
        ? `Register the store (cospec store register <path> --id ${value}) or edit ${filePath} ` +
          'to name a registered store.'
        : undefined,
  )
}

/** Whether a no-root failure probes `origin`: a fixed answer, or one asked just before. */
export type ProbeOption = boolean | (() => Promise<boolean>)

async function selectRoot(
  cwd: string,
  store: string | undefined,
  quiet: boolean,
  probeOrigin: ProbeOption = true,
  shell: ProbeShell = {},
): Promise<ResolvedRoot> {
  if (store !== undefined) return resolveStore(cwd, store)
  const nearest = findQualifyingRoot(cwd)
  if (nearest !== null) return resolveQualifyingRoot(cwd, nearest, quiet)
  // Upstream tests the raw value for truthiness: `""`, `false` and `0` are unset.
  const defaultId = await readDefaultStore(cwd, { warn: !quiet })
  if (defaultId)
    return withOrigin(
      () => resolveStore(cwd, defaultId, 'global_default'),
      `Global defaultStore '${String(defaultId)}': `,
      (code) =>
        code === 'unknown_store' || code === 'no_registered_stores'
          ? `Register the store (cospec store register <path> --id ${String(defaultId)}) or clear the ` +
            'stale global default (cospec config unset defaultStore).'
          : undefined,
    )
  const ids = (await registeredStores(cwd)).map((s) => s.id)
  if (ids.length > 0) {
    // The binary spawns git only on this failure path, and never for `templates`
    // and `schema` (`quiet`), which select no root upstream. A match is named,
    // never selected: a basename is not authority to redirect writes.
    // `probeOrigin` is false, or answers false, when the binary would not spawn git for this
    // argv: it refuses it before it selects a root, or the command is not a root failure's
    // reader at all (design D12). The probe module is loaded only here, so a command that
    // never probes (`__complete`) never loads it.
    const mayProbe =
      !quiet && (typeof probeOrigin === 'function' ? await probeOrigin() : probeOrigin)
    const suggested = mayProbe
      ? await (
          await import('./git-origin.ts')
        ).suggestStoreFromGitRemote(canonicalStart(cwd), ids, shell)
      : null
    if (suggested !== null)
      throw new RootSelectionError({
        code: 'no_root_with_registered_stores',
        message:
          "No OpenSpec root found in the current directory or its ancestors. This repo's " +
          `origin name matches the registered store "${suggested}". To use it, rerun with ` +
          `--store ${suggested}, or add "store: ${suggested}" to openspec/config.yaml so every ` +
          'command here uses it.',
        target: 'openspec.root',
        fix: `Rerun with --store ${suggested}, or add "store: ${suggested}" to openspec/config.yaml.`,
      })
    const registered = ids.toSorted((a, b) => a.localeCompare(b)).join(', ')
    throw new RootSelectionError({
      code: 'no_root_with_registered_stores',
      message:
        'No OpenSpec root found in the current directory or its ancestors. Registered stores: ' +
        `${registered}. Pass --store <id> to use one, or run cospec init to create a local root.`,
      target: 'openspec.root',
      fix: `Rerun with --store <id> (registered: ${registered}) or run cospec init.`,
    })
  }
  return { base: canonicalStart(cwd), cwd, storeArgs: [], store: undefined, source: 'implicit' }
}

/**
 * The operating root for a command (see the header for the selection order).
 * A local root resolves with no wrapped call; a store selection spawns the
 * registry listing, and a rootless cwd reads `defaultStore` and, failing that,
 * the registry. `root.cwd` stays the invocation directory, so wrapped calls
 * spawn where the user ran the command; `root.base` is canonical.
 *
 * In human mode a store-selected root is announced on stderr at resolution
 * time, verbatim from upstream, so the line survives a command that fails
 * after selecting it. An invocation directory that does not exist fails first
 * (`directory_not_found`, cospec's own code: upstream has no `--cwd`).
 *
 * `opts.quiet` is for `templates` and `schema`, whose upstream actions never
 * run root selection: the same root is selected, but none of the lines above
 * (the ignored-pointer warning, the store banner, the invalid-global-config
 * warning) is printed or registered for relay suppression, since the binary
 * prints none of them for these commands (design D7, D8).
 *
 * `opts.probe` is the one switch for the `origin` probe of a no-root failure
 * (design D12). `false` never probes: the completion path, which prints no failure,
 * and an argv the binary refuses before it selects a root, which `new` knows by its
 * slug. A function runs once, just before the probe (never when none is made), and
 * answers whether to probe: a forward row asks the binary's own refusal of the argv
 * there, since the binary parses before it selects a root and spawns git only after.
 *
 * The probe's git sees what a shell's `cd <cwd>` then the binary would give it: with
 * `--cwd` (or a directory other than the process's, as `doctor`'s chosen installation)
 * its `PWD` is that path as given, made absolute lexically; with neither, `PWD` is the
 * process's, unchanged. A degraded probe's `OpenSpecGitProbeWarning` is emitted where
 * the binary's reaches stderr (design D3): on every `--json` run, and in text mode only
 * when `opts.probeWarning` is `'text'` (`context` and `doctor`, whose failure path ends
 * the process naturally; the others end it with `process.exit(1)` before the warning's
 * tick, so the binary prints none).
 */
export async function resolveRoot(
  ctx: {
    cwd: string
    flags: { store?: string; json?: boolean; cwdGiven?: true }
  },
  opts: {
    quiet?: boolean
    probe?: ProbeOption
    probeWarning?: 'text'
  } = {},
): Promise<ResolvedRoot> {
  assertInvocationDirectory(ctx.cwd)
  const quiet = opts.quiet === true
  const changedDirectory = ctx.flags.cwdGiven === true || resolve(ctx.cwd) !== process.cwd()
  const root = await selectRoot(ctx.cwd, ctx.flags.store, quiet, opts.probe, {
    ...(changedDirectory ? { pwd: resolve(ctx.cwd) } : {}),
    emitWarning: ctx.flags.json === true || opts.probeWarning === 'text',
  })
  if (!quiet && root.store !== undefined && ctx.flags.json !== true)
    printOwnLine(`Using OpenSpec root: ${root.store} (${root.base})`)
  return root
}
