# Design

## Context

`extractEmbeddedOpenspec` writes to the cache root only. The preload files have
a temporary-directory fallback of their own, but it covers five errno codes,
says nothing useful when the temporary directory fails too, and the bundle does
not use it. A source run never shows the bundle failure: it uses the installed
package and never extracts.

## Goals / Non-Goals

**Goals:** one place that decides where files for the wrapped runtime go; no
bare errno.

**Non-Goals:** the empty working directory of `config profile`, which falls back
the other way, from the temporary directory to the cache.

## Decisions

- **One module, `core/extraction-root.ts`.** `withExtractionRoot(write)` runs
  `write` on the cache, then on the private root. `writeExtracted(path, bytes)`
  reads first (equal bytes: no write), else stages, renames, reads back, and
  removes its staged file on failure. The fallback is per root, so every file
  one extraction lays out stays together.
- **Fall back on any errno, not on a list.** Each missed code is another bare
  errno. An error with no code and syscall propagates.
- **A private root per process**: `mkdtemp` under the absolute temporary
  directory, mode 0700, removed on `exit`. A file's bytes are checked before it
  is used, as in the cache. The root is remembered per temporary directory, so
  the answer follows `TMPDIR` as `cacheRoot` follows `XDG_CACHE_HOME`, and one
  that is gone gets a new name: creating the old path again would give neither a
  fresh name nor that mode. A stable `cospec-<uid>` directory was rejected: a
  fixed name can already be taken, so it needs `mkdtemp` anyway, and Windows has
  no uid. The cost is one 1.3 MB write per run with a broken cache. A killed run
  leaves its directory; a signal handler would override an ignored `SIGHUP`.
- **`ExtractionRootError`** is one line, since it is also a JSON `message`. It
  carries the temporary directory's `code` and `syscall`, so commands that
  answer errno failures under `--json` answer it too. `validate`'s
  `erroredChange` rethrows it: it is no change's own failure.
- **A command's own temporary directory comes after the files.** `sync-specs`
  and a forward command's parse check each made one before anything was
  extracted, so with neither place usable they printed its bare errno.
  `makeWrappedScratchDir` writes the files, then makes the directory.
- **No notice on fallback**, so output stays byte-identical to the binary's.
- **`cacheRoot()` moves here**, still absolute, so one place makes the cache
  path absolute. `writePreloadInto` and `extractEmbeddedOpenspecInto` keep
  resolving, since they accept any root.

## Risks / Trade-offs

- [A write per run when the cache is read-only and empty] → accepted; a warm
  cache writes nothing.

## Operational surface

- No server, port, bind address, secret or connection limit: cospec is a local
  CLI, run on the host or in a container.
- Binary: every published standalone target. No new runtime or version
  requirement; npm and source installs use the installed OpenSpec package and
  write only the preloads and the empty bunfig here.
- Environment read: `XDG_CACHE_HOME`, else `~/.cache`; the temporary directory
  as the platform names it (`TMPDIR` on POSIX).
