# Verification

## 1. A program OpenSpec starts finds a normal cospec [critical]

- [x] 1.1 @regression (agent) `test/integration/openspec-in-executable.test.ts`, compiled binary: `cospec version` run by the editor of `config edit`, by a git hook of `store setup --init-git` and by the tool of `workset open` -> the rows fail without this change; with it each answers as cospec and sees neither `BUN_BE_BUN` nor the marker -> macOS arm64: the editor, git hook and workset rows each get the answer a direct `cospec version` gives, and the three environments hold neither variable; without this change those four rows fail
- [x] 1.2 @integration (agent) same file, `__openspec list` with no marker, another process's marker and a marker that is no JSON -> unknown command, exit 1 -> the three rows pass: unknown command, exit 1, and `list --json` answers as without the marker

## 2. Only the schema files are written [critical]

- [x] 2.1 @regression (agent) same file, `config path`, `workset list`, `store list`, `context`, `list` with no change, then `schemas`, and `config path` with neither place writable -> the rows fail without this change; with it the cache holds nothing, then `schemas/**` only, and `config path` exits 0 -> `config path`, `workset list`, `store list`, `context` and `list` left the cache empty, `schemas` wrote `openspec-1.17.0-<hash>/schemas/` only, `config path` exited 0 with neither place writable; without this change these rows fail
- [x] 2.2 @integration (agent) same file, a symlinked and a relative cache with `--cwd`, and an older version folder -> the printed path is as before, the project gets no file and the old folder is byte for byte -> the file passes, 17 of 17: the real path is printed for a symlinked and a relative cache, the project gets no file, and the older folders are byte for byte

- [x] 2.3 @integration (agent) same file, source runs: a relative `XDG_CACHE_HOME` with `--cwd`, and the editor of `config edit` with `BUN_RUNTIME_TRANSPILER_CACHE_PATH` unset and set -> the project gets no file, and the editor finds the variable as the invoking shell had it -> the three rows pass; the `--cwd` row fails when the entry is started with the cache on

## 3. What OpenSpec sees and prints is unchanged

- [x] 3.1 @e2e (agent) a list of at least 150 command lines, pty handovers included, on compiled binaries of the base and of the branch at one path, on macOS and in a Linux container, comparing exit code, stdout, stderr and file tree -> only the lines this change is about differ, each named -> 323 command lines on macOS arm64 and on linux-arm64 as a non-root user, the same 8 differ on both: `cospec version` in the editor, piped and on a terminal (2); the message for no writable place names the schema files (4); `config path` with no writable place now exits 0 (1); an uncaught error on a read-only config keeps its exit code, message and errno fields, and its source excerpt and stack name another file (1)
- [x] 3.2 @integration (agent) the contract files that compare with the pinned binary, through source runs -> output and exit codes equal the pinned binary's -> 34 contract files run one at a time, 3455 pass, 0 fail
- [x] 3.3 @integration (agent) `schema validate` on schema folders made out of order, compiled binary -> listed by the bytes of each name -> listed as `Alpha`, `b10`, `b2`, `mid-x`, `mid_x`, `zeta`

## 4. The executable is built whole for every target

- [x] 4.1 @runtime (agent) cross-compile the eight release targets with the flags of `release.yml`, then run `version`, `schemas` and `list --json` on the targets this machine and its containers can run -> eight binaries, each run target answers; Windows is not run here -> eight binaries built; `version`, `schemas`, `list --json` and `schema which` answer on macos-arm64, macos-x64 (Rosetta), linux-arm64, linux-arm64-musl, and linux-x64 and linux-x64-musl under emulation; neither Windows binary was run
- [x] 4.2 @unit (agent) `test/unit/bundled-modules.test.ts` and `compile-autoload-flags.test.ts` -> no run-time module lookup, and every compile site has the flags and `--splitting` -> `bundled-modules.test.ts` 50 pass, 0 lookups with OpenSpec in the bundle and one added there is found; `compile-autoload-flags.test.ts` 26 pass

## 5. The docs describe OpenSpec as code of the executable

- [x] 5.1 @runtime (agent) `apps/docs`, the READMEs, `docs/`, the Purpose of `embedded-openspec` and `.agents/shared.md` updated; `mise run docs:build`, `agents:check` and `format:check`, and the unit docs tests -> all pass -> the site builds, the agent docs are in sync, the format check passes, and the docs tests with `opt-out-readers.test.ts` give 106 pass, 0 fail; the cache page's two command lists follow runs of a compiled binary with an empty cache, on changes of cospec's types (with and without delta specs, passing and refused) and on `spec-driven` ones; `config profile` ran there without a terminal only
