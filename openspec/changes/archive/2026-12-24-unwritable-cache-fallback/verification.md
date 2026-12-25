# Verification

## 1. An unusable cache no longer fails a command [critical]

- [x] 1.1 @regression (agent) `test/integration/unwritable-cache.test.ts`, compiled binary, a read-only `XDG_CACHE_HOME` and a read-only `cospec` entry in it (skipped as root and on Windows): `list`, `config path`, `instructions`, `status` and `config reset --all` -> fails before; after, each answers as with a good cache, the cache and `TMPDIR` stay empty; observed: on the base source these rows fail with `EACCES ... mkdir`; after, they pass on macOS arm64 as a non-root user
- [x] 1.2 @regression (agent) same file, a file where the cache directory belongs and a version folder with a read-only `bin/` and no bundle -> fails before; after, exit 0 and no staged file is left; observed: on the base source these rows fail with `ENOTDIR ... mkdir` and `EACCES ... open '...openspec.js.<pid>.<ms>.tmp'`; after, they pass, with `bin/` and `TMPDIR` left empty
- [x] 1.3 @e2e (agent) same file, a warm read-only cache with `TMPDIR` missing (the cache tree is unchanged) and a relative `XDG_CACHE_HOME` with and without `--cwd` -> exit 0 (guards, green before too); observed: both pass on the base source and after

## 2. Both places unusable [critical]

- [x] 2.1 @regression (agent) same file, cache under a file and `TMPDIR` missing: `config path`, `status --json` and `validate --all` -> fails before; after, exit 1, one message naming both paths, both reasons and `XDG_CACHE_HOME`, and no `meta/unreadable-artifact`; observed: on the base source `config path` printed `ENOENT ... mkdtemp '<TMPDIR>/cospec-preload-…'` and `validate --all` reported `meta/unreadable-artifact`; after, both rows pass: one line, `validate_error` under `--json`
- [x] 2.2 @unit (agent) `test/unit/core/extraction-root.test.ts`, injected `ENOSPC` for one root and for both, and a non-errno error -> the private root is used, then `ExtractionRootError` with `code` and `syscall`; the non-errno error propagates; observed: 14 pass, 0 fail; and in one process as CI runs the unit suite (`bun test <files> --coverage`, no `--parallel`) with `bun-isolation`, `extraction-root`, `openspec-embedded`, `handover-preload` and `readdir-preload`, in that order and with `bun-isolation` moved after `handover-preload`: 45 pass, 0 fail both times
- [x] 2.3 @regression (agent) integration file, cache under a file and `TMPDIR` missing: `sync-specs` (text and `--json`) on a change with no proposal, and a forward command whose root selection fails -> fails before; after, the shared message and not the errno of the command's own temp directory; observed: on the base source the 3 rows printed `ENOENT ... mkdtemp '<TMPDIR>/cospec-sync-…'` and `cospec-parse-…`; after, they pass; the whole file is 13 pass, 0 fail, against 11 fail, 2 pass (the guards of 1.3) on the base source

## 3. Docs describe the cache directory

- [x] 3.1 @manual (agent) `reference/configuration.md` (new section), the link in `how-it-relates-to-openspec.md`, `docs/architecture.md` and the shared agent block -> the site builds, the agent files are in sync, and the quoted message matches the binary; observed: `docs:build` and `agents:check` pass, 67 docs unit tests pass, and a compiled binary with both places unusable printed the quoted sentence on one line, exit 1
