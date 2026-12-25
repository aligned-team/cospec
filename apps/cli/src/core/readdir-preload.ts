// What the OpenSpec run loads first: it makes OpenSpec's directory listings come back in Node's
// order.
//
// Under Node, a non-recursive `fs.readdir`, `fs.readdirSync` or `fs.promises.readdir` returns a
// directory's entries sorted by the bytes of each name (libuv's Unix `scandir` sorts them with
// `strcmp`), while libuv on Windows does not sort. Bun returns the filesystem's own order on every
// platform, so each list OpenSpec builds from a listing (`Available changes`, spec and schema
// discovery) came out of cospec in another order than OpenSpec prints it, wherever the filesystem
// does not keep names sorted (APFS and ext4 store them by hash). This sorts each result as `strcmp`
// does: by the UTF-8 bytes of the name (bytes as they are, a Dirent by its name). It leaves Windows
// alone, and recursive reads, which the pinned dist never makes: a contract row enumerates the
// dist's directory listings and fails a pin that reaches for one, or for `opendir` or `fs.glob`.
//
// It patches `fs` through `require()`, before anything links `node:fs` as an ES module: Bun builds a
// builtin's ES-module namespace from its CommonJS exports when the first static import of it links,
// and never re-syncs it (`syncBuiltinESMExports` does nothing), and its runtime plugins cannot
// intercept a builtin. Patched first, every import form the dist uses (the `node:fs` and `fs`
// namespaces, `promises`, `node:fs/promises`, named imports) sees the sorted functions. So this
// module imports nothing, and the run checks the namespaces it reads back: a `node:fs` linked too
// early ends it.

type Listing = (...args: unknown[]) => unknown

/** The parts of `node:fs` that list a directory. */
export interface ListingFs {
  readdirSync: Listing
  readdir: Listing
  promises: ListingPromises
}

/** The part of `node:fs/promises` that lists a directory. */
export interface ListingPromises {
  readdir: Listing
}

/**
 * A name is a string, or bytes (Bun answers `encoding: 'buffer'` with Uint8Arrays); a Dirent
 * carries one as its `name`.
 */
const bytesOf = (entry: unknown): Uint8Array => {
  if (entry instanceof Uint8Array) return entry
  if (typeof entry === 'object' && entry !== null) return bytesOf((entry as { name: unknown }).name)
  return Buffer.from(String(entry))
}

const byBytes = (a: unknown, b: unknown): number => Buffer.compare(bytesOf(a), bytesOf(b))

const recursive = (options: unknown): boolean =>
  typeof options === 'object' &&
  options !== null &&
  (options as { recursive?: unknown }).recursive === true

const sorted = (entries: unknown, options: unknown): unknown =>
  Array.isArray(entries) && !recursive(options) ? entries.toSorted(byBytes) : entries

/** Replaces the listing functions of `fs` and `fsPromises` with ones that sort as Node does. */
export function orderListings(
  fs: ListingFs,
  fsPromises: ListingPromises,
  platform: string = process.platform,
): void {
  if (platform === 'win32') return

  const readdirSync = fs.readdirSync
  fs.readdirSync = function (this: unknown, ...args: unknown[]) {
    return sorted(readdirSync.apply(this, args), args[1])
  }

  const readdir = fs.readdir
  fs.readdir = function (this: unknown, ...args: unknown[]) {
    const callback = args.at(-1)
    if (typeof callback !== 'function') return readdir.apply(this, args)
    const options = args.length > 2 ? args[1] : undefined
    args[args.length - 1] = (error: unknown, entries: unknown) =>
      callback(error, error == null ? sorted(entries, options) : entries)
    return readdir.apply(this, args)
  }

  const promisesReaddir = fsPromises.readdir
  const sortedPromisesReaddir = async function (this: unknown, ...args: unknown[]) {
    return sorted(await promisesReaddir.apply(this, args), args[1])
  }
  fsPromises.readdir = sortedPromisesReaddir
  if (fs.promises !== fsPromises) fs.promises.readdir = sortedPromisesReaddir
}

/**
 * Orders this process's listings, then throws unless the ES namespaces of `node:fs` and
 * `node:fs/promises` hold the ordered functions.
 */
export async function orderNodeListings(): Promise<void> {
  const fs = require('node:fs') as ListingFs
  const fsPromises = require('node:fs/promises') as ListingPromises
  orderListings(fs, fsPromises)
  const linked: { readdirSync: unknown } = await import('node:fs')
  const linkedPromises: { readdir: unknown } = await import('node:fs/promises')
  if (linked.readdirSync !== fs.readdirSync || linkedPromises.readdir !== fsPromises.readdir)
    throw new Error('cospec: node:fs was loaded before its directory listings were ordered')
}
