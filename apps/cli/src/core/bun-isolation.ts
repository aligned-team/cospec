// The flags every Bun runtime cospec starts receives, so that the process the wrapped binary
// runs in is configured by cospec alone and never by the directory it runs in.
//
// Bun reads project files from the working directory before the entry's first line: `.env`,
// `.env.local` and the `NODE_ENV`-named `.env.<mode>` into `process.env`, and `./bunfig.toml`,
// whose `preload` runs a project script and whose `define` rewrites `process.env.*` reads. It
// also reads `./.npmrc` — and `bunfig.toml`'s `[install]` table — when it auto-installs an
// import it cannot resolve: the OpenSpec bundle's optional `picomatch` import, in a directory
// with no `node_modules`, is fetched from the registry the project names and run. The OpenSpec
// binary under Node reads none of it and installs nothing, and a wrapped call runs in the
// project's directory (a terminal handover too), so the project's files would change what the
// binary prints, reach every child it starts and choose code it runs. Bun's documented switches
// turn all three off:
//
// - `--no-env-file` stops the `.env` files. It leaves `bunfig.toml` alone, and a bunfig key
//   (`env = false`) is itself read from the file being distrusted.
// - `--config=<file>` replaces the working directory's `bunfig.toml` with `file`. A missing file
//   is an error, so it names one cospec writes: an empty bunfig, content-addressed into the same
//   cache as the preloads (`/dev/null` does not exist on Windows). It does not stop `.npmrc`:
//   Bun reads that from the working directory whatever `--config` names.
// - `--no-install` stops auto-install, the only thing that reads `.npmrc` on a run. An import
//   that does not resolve then fails, as it does under Node (the bundle's `picomatch` import is
//   optional and sits in a `try`).
//
// The compiled binary's own startup is covered by `--no-compile-autoload-*` at compile time, and
// the dev entry's by the same flags in each task and script that runs it. A compiled binary
// started with `BUN_BE_BUN=1` — the wrapped call's runtime — is a plain `bun` that ignores the
// compile flags, which is why these runtime flags exist. `test/unit/compile-autoload-flags.test.ts`
// scans for every place that must carry one or the other.

import { materializePreload, type PreloadFile, writePreloadInto } from './preload-file.ts'

/** The empty bunfig's source: comments only, so it configures nothing. */
export const EMPTY_BUNFIG_SOURCE =
  "# cospec: an empty bunfig, read instead of the working directory's `bunfig.toml`.\n"

const EMPTY_BUNFIG: PreloadFile = {
  stem: 'empty-bunfig',
  extension: 'toml',
  source: EMPTY_BUNFIG_SOURCE,
}

/** Writes the empty bunfig into `root` (see `writePreloadInto`) and returns its path. */
export function writeEmptyBunfigInto(root: string): string {
  return writePreloadInto(root, EMPTY_BUNFIG)
}

/**
 * The empty bunfig's path: in cospec's cache, or — when that directory cannot be
 * written — under the temp dir (see `materializePreload`).
 */
export function emptyBunfig(): string {
  return materializePreload(EMPTY_BUNFIG)
}

/**
 * The flags that stop a Bun runtime reading `.env` files and `bunfig.toml` from its working
 * directory and installing from the registry its `.npmrc` names. They go after the `--preload`
 * pairs and before the script, so the readdir preload stays first on the argv.
 */
export function bunIsolationFlags(): string[] {
  return ['--no-env-file', `--config=${emptyBunfig()}`, '--no-install']
}
