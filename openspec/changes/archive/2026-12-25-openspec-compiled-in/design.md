# Design

## Context

The OpenSpec bundle is an asset, not code. cospec writes it to disk and runs it
by turning itself into a plain Bun with `BUN_BE_BUN=1`. That variable is in the
environment OpenSpec hands to every program it starts. A plain Bun also ignores
the compile flags, which is why the wrapped call needs four run-time flags, two
preload files and two empty config files.

## Goals / Non-Goals

**Goals:**

- One executable with two entries, and one place that starts the second.
- Only the built-in schema files are written, and only when asked for.
- What OpenSpec sees and prints does not change.

**Non-Goals:**

- Package splitting, `packages/bench`, Bun 1.5, OpenSpec 2.x.
- Removing the folders earlier versions left in a cache.

## Decisions

- **A second process, not a call in cospec's process.** OpenSpec prints, prompts
  and exits by itself.
- **The marker is `COSPEC_OPENSPEC_CALL`**, JSON with cospec's pid. The entry
  removes it before anything else, and honours it only when the first argument
  is `__openspec` and the pid is its parent's. A random token was rejected: the
  kernel vouches for the parent, and one value per process keeps argv and env
  independent.
- **`openspecSpawn` returns the argv and the environment together**, so no spawn
  can leave the marker out. It replaces `openspecArgv`.
- **The ordering and the closed-input answer are modules the entry loads before
  OpenSpec.** Bun fixes a builtin's namespace when the first static import of it
  links, so the entry has no static import that reaches `node:fs`, and throws
  when the listings it reads back are not the ordered ones.
- **The committed bundle is imported as a module** that exports `runCli` and
  `setPackageSchemasDir`. A build from `node_modules` is not needed.
- **`setPackageSchemasDir` writes the schemas** the first time OpenSpec asks.
  cospec resolves the cache and temporary directories and the marker carries
  them, because the second process may have another working directory. The path
  is the real one, as it is printed today.
- **A source run starts the entry with Bun's transpiler cache off.** Bun places
  it under `XDG_CACHE_HOME` and reads a relative one from the working directory,
  which the second process may have in a project. The marker carries what the
  variable held and the entry gives it back, so OpenSpec and its programs see
  the invoking environment. A compiled binary transpiles nothing.
- **`--splitting` at every compile site.** Without it OpenSpec's code sits in
  the file every command loads, and the ordering does not reach all import
  forms. `--bytecode` was rejected: it adds megabytes per download and needs its
  cache shown valid on eight targets.
- **The lookup guard scans one unsplit, unminified build** of the source entry,
  which holds cospec's and OpenSpec's code.

## Operational surface

- No network listener, secret or connection is added.
- The eight release targets cross-compile from one Ubuntu job with Bun 1.4.4.
- The second process is the same executable. Signals to the process group, cwd,
  `PWD`, stdin and exit codes are as before.
- The cache holds `openspec-<version>-<hash>/schemas/` only.
- Only the release's `smoke-windows` job runs a compiled Windows binary, and
  only `--version`. One script, run by a pull-request job and by the release,
  adds `version`, `schemas` and `list --json`.

## Integration contract

- cospec runs `@fission-ai/openspec` 1.17.0 from the committed bundle and schema
  files. `vendor:openspec` alone changes them, and `vendor:openspec:check`
  compares them with the devDependency. The licence notices stay.
- OpenSpec gets the same arguments after `[runtime, script]`, with telemetry and
  completions off.
- The contract suite's oracle keeps running the installed package.

## Risks / Trade-offs

- [A static `node:fs` import or a missing `--splitting` leaves listings
  unordered] → the entry checks and fails every wrapped call, and the
  compile-flag test names the site.
- [A person sets the marker with their shell's pid] → deliberate use of the same
  executable; nothing more is reachable.
- [Windows cannot be run by hand] → the smoke job above.
- [An uncaught error's source excerpt and stack positions name another file] →
  same exit code, stream and message.
