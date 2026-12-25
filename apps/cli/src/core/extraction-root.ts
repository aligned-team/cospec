// Where cospec writes the files OpenSpec reads by path: its built-in schemas
// (`openspec-embedded.ts`). They go to cospec's cache. When the file system refuses them
// there, they go to a directory of this process's own under the temp dir. A new
// file of this kind takes its directory from `withExtractionRoot` and is written
// with `writeExtracted`, so it has the same fallback and the same check.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

import { errnoMessage } from './errno.ts'

/**
 * cospec's cache (`${XDG_CACHE_HOME:-~/.cache}/cospec`), always absolute: the
 * OpenSpec run that writes there may have another working directory.
 */
export function cacheRoot(): string {
  const xdg = process.env.XDG_CACHE_HOME
  const base = xdg !== undefined && xdg.length > 0 ? xdg : join(homedir(), '.cache')
  return resolve(base, 'cospec')
}

/** The file's bytes, or undefined when the file system will not give them. */
function bytesAt(path: string): Buffer | undefined {
  try {
    return readFileSync(path)
  } catch (error) {
    if (errnoMessage(error) === undefined) throw error
    return undefined
  }
}

/**
 * Makes `path` hold `bytes`. A file that already does is left alone and nothing is
 * written, so a read-only cache with a good copy is used as it is. Otherwise the
 * bytes are staged in `stageDir` and renamed into place, so no other cospec sees a
 * partial file, then read back. `stageDir` is the target's folder or one above it.
 * With `ownerWritable`, a file without the owner write bit is written again too.
 */
export function writeExtracted(
  path: string,
  bytes: Uint8Array,
  stageDir = dirname(path),
  ownerWritable = false,
): void {
  if (bytesAt(path)?.equals(bytes) === true)
    if (!ownerWritable || (statSync(path).mode & 0o200) !== 0) return
  mkdirSync(dirname(path), { recursive: true })
  const staged = join(stageDir, `${basename(path)}.${process.pid}.${Date.now()}.tmp`)
  try {
    writeFileSync(staged, bytes)
    renameSync(staged, path)
  } catch (error) {
    // A full disk leaves a partial file, and no later run would remove it.
    rmSync(staged, { force: true })
    throw error
  }
  if (!readFileSync(path).equals(bytes))
    throw new Error(`${path} does not hold the bytes cospec wrote to it`)
}

/**
 * How `ExtractionRootError`'s message starts. The OpenSpec run prints it, and
 * `core/openspec.ts` knows the failure by it.
 */
export const EXTRACTION_FAILURE_LEAD = "cannot write OpenSpec's built-in schema files: "

/**
 * Neither the cache nor the temp dir can hold the files. It carries the temp dir's
 * `code` and `syscall`, so a command that answers an errno failure under `--json`
 * answers this one too.
 */
export class ExtractionRootError extends Error {
  readonly code: string | undefined
  readonly syscall: string | undefined

  constructor(cache: { path: string; reason: string }, temp: { path: string; error: unknown }) {
    super(
      `${EXTRACTION_FAILURE_LEAD}the cache directory ${cache.path} failed ` +
        `(${cache.reason}) and so did the temporary directory ${temp.path} ` +
        `(${errnoMessage(temp.error)}). Set XDG_CACHE_HOME to a directory you can write to.`,
      { cause: temp.error },
    )
    this.name = 'ExtractionRootError'
    const { code, syscall } = temp.error as NodeJS.ErrnoException
    this.code = code
    this.syscall = syscall
  }
}

/** The private directory this process made under each temp dir it was given. */
const privateDirs = new Map<string, string>()

/**
 * This process's own directory under `temp`. `mkdtemp` creates it under a fresh
 * name with mode 0700. It is made once and removed when the process exits. One
 * that is gone gets a new name: creating the old path again would give neither a
 * fresh name nor that mode.
 */
function privateRoot(temp: string): string {
  let dir = privateDirs.get(temp)
  if (dir === undefined || !existsSync(dir)) {
    const made = mkdtempSync(join(temp, 'cospec-'))
    process.once('exit', () => rmSync(made, { recursive: true, force: true }))
    privateDirs.set(temp, made)
    dir = made
  }
  return dir
}

/** The two places a file may be written, both absolute. */
export interface ExtractionPlaces {
  cache: string
  temp: string
}

export const extractionPlaces = (): ExtractionPlaces => ({
  cache: cacheRoot(),
  temp: resolve(tmpdir()),
})

/**
 * `write` run against cospec's cache, or against `privateRoot` when the file system
 * refuses the cache for any reason. Everything one `write` lays out ends up under
 * one root. An errno failure from `write` means the root cannot be used, so `write`
 * must read nothing outside it that can fail that way. Any other error propagates.
 * When neither place takes `write`, `lastResort` is run against the cache: it asks
 * less of the files already there.
 */
export function withExtractionRoot<T>(
  write: (root: string) => T,
  lastResort?: (cache: string) => T,
  { cache, temp }: ExtractionPlaces = extractionPlaces(),
): T {
  let reason: string
  try {
    return write(cache)
  } catch (error) {
    const message = errnoMessage(error)
    if (message === undefined) throw error
    reason = message
  }
  try {
    return write(privateRoot(temp))
  } catch (error) {
    if (errnoMessage(error) === undefined) throw error
    if (lastResort !== undefined)
      try {
        return lastResort(cache)
      } catch (again) {
        if (errnoMessage(again) === undefined) throw again
      }
    const path = privateDirs.get(temp) ?? temp
    throw new ExtractionRootError({ path: cache, reason }, { path, error })
  }
}
