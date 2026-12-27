# Architecture

cospec is a wrapper. It owns no spec-format logic of its own that OpenSpec
already implements correctly — it constrains, validates, and verifies OpenSpec
`1.17.0`, and closes the specific failure modes that make raw OpenSpec unsafe to
hand to an agent.

## The wrapping boundary

cospec runs OpenSpec as a second process. OpenSpec's code is part of the cospec
executable, and cospec's own commands never load it.

- **One executable, two entries.** `src/index.ts` asks `takeOpenspecCall`
  (`core/openspec-child.ts`) what it was started for. The answer is cospec
  (`main.ts`) or OpenSpec's CLI (`openspec-entry.ts`), and each is loaded only
  on demand. The second entry is a process of its own because OpenSpec prints,
  prompts and exits by itself. It is chosen by a hidden first argument,
  `__openspec`, and a marker in the environment, `COSPEC_OPENSPEC_CALL`: JSON
  with the pid of the cospec that spawns, whether OpenSpec may prompt, and the
  two places the schema files may be written. The entry removes the variable
  before anything else, so no program OpenSpec starts inherits it, and honours
  it only when the pid is its parent's. It then removes `__openspec`, so
  OpenSpec sees `[runtime, script, ...args]`. A user who types the word gets
  `unknown command`. A `cospec` started by an editor, a git hook or a workset
  tool that OpenSpec opened is a normal cospec.
- **One copy, started in one place.** cospec runs only the pinned OpenSpec it
  ships. `openspecSpawn` (`core/openspec.ts`) is the one place that starts it,
  for a piped call and a terminal handover (`openspecHandover`) alike. It
  returns the argv and the environment together, so no spawn can leave the
  marker out. A compiled binary starts `<execPath> __openspec <args>`. A source
  run starts
  `<execPath> --no-env-file --config=<bunfig.empty.toml> --no-install --tsconfig-override=<tsconfig.empty.json> <src/index.ts> __openspec <args>`,
  every path absolute. It also turns Bun's transpiler cache off for that process
  (`BUN_RUNTIME_TRANSPILER_CACHE_PATH=0`): Bun places the cache under
  `XDG_CACHE_HOME` and reads a relative one from the working directory, which
  may be a project's. The entry gives the variable back before OpenSpec runs.
  Nothing in the working directory, its parents, the executable's directory,
  `node_modules` or the environment chooses another copy, and `src` holds no
  lookup of `@fission-ai/openspec`. A source run imports the same committed
  bundle, so the contract suite tests what ships.
- **The bundle is a module.** `apps/cli/src/vendor/openspec.bundle.js` is a
  single-file build of the pinned CLI that runs nothing when imported. It
  exports `runCli` and `setPackageSchemasDir`, and `openspec-entry.ts` imports
  it. Its hand-written types are `openspec.bundle.d.ts`. The built-in `schemas/`
  are one JSON document of path to text
  (`apps/cli/src/vendor/openspec-schemas.json`). `mise run vendor:openspec`
  generates both, and `vendor:openspec:check` compares every file the task
  generates, from the one list it writes them from. The task also writes the
  released-output fingerprint table, `harness/released-fingerprints.ts`, that
  `init --remove-opsx` judges unedited OpenSpec files by. The vendor build
  strips OpenSpec's main-module self-run from `dist/cli/index.js` and fails
  unless it finds that block exactly once. It also turns OpenSpec's own
  `createRequire` lookups into `require` calls, so the modules they name are
  bundled, and fails on a module lookup left for run time.
- **Only the schema files are written.** They are real files because
  `schema fork` copies them and `schema which` and `templates` print their
  paths. `openspec-entry.ts` gives OpenSpec's `setPackageSchemasDir` a resolver,
  so they are written the first time OpenSpec asks, into one folder:

  ```
  <root>/openspec-<version>-<hash>/schemas/<name>/...          the built-in schemas
  ```

  `<hash>` covers every file's path, length and bytes, so a changed, added or
  moved file gets a new folder. Each file is compared with its expected bytes on
  every run that asks, and written again when it differs or is missing. `<root>`
  comes from `core/extraction-root.ts`: `withExtractionRoot` runs the whole
  layout against the cache (`${XDG_CACHE_HOME:-~/.cache}/cospec`), and on any
  errno failure runs it again against a `mkdtemp` directory under the temp dir
  (mode 0700, one per process and temp dir, removed at exit; one that is gone is
  replaced under a new name). cospec resolves both places as absolute paths and
  the marker carries them, because the second process may have another working
  directory. The resolver returns the folder's real path, which is what
  `schema which` prints. `writeExtracted` leaves a file with the right bytes
  alone (so a good read-only cache is used with no write), and otherwise stages,
  renames and compares the bytes, so length-preserving corruption is caught. A
  schema file must also have its owner write bit, or it is written again:
  `schema fork` copies each file with its mode into the user's project and then
  rewrites `schema.yaml`. In a read-only folder that sends the whole layout to
  the temp dir, and when that fails too, `withExtractionRoot`'s last resort
  takes the cache's copy as it is. The extraction stages in the version folder
  itself, never beside the target: `schema fork` copies a schema folder as it
  finds it, so a staged file there could reach the user's project.

  When both places fail, the OpenSpec run prints `ExtractionRootError`'s line
  and exits `1`. cospec knows the failure by that line and asks for the files
  itself, which throws the same error with the temp failure's `code` and
  `syscall`, so a command that answers errno failures under `--json` answers it
  too. A command that works in a temp directory of its own (`sync-specs`, a
  forward row's parse check) takes it from `makeWrappedScratchDir`
  (`core/openspec.ts`), which writes the files only when the directory cannot be
  made, so it fails with the same line.

  Version folders of earlier releases are left alone. cospec's own code reads a
  schema through `findSchema` or `packageSchema` (`core/change-metadata.ts`):
  project, then user, then package, where the package tier is the embedded texts
  read from memory. The bytes are the ones the extraction writes, so a native
  command that only reads a schema writes nothing and works with no writable
  directory. The embedded tier reads a name as a path under `schemas/`:
  `./spec-driven` and `../schemas/spec-driven` are `spec-driven`. A name in
  another case (`Spec-Driven`) is the one question memory cannot answer, since
  macOS and Windows volumes fold case by default and Linux does not, so it alone
  writes the copy and asks the file system.

- **The forced environment.** Every run gets `OPENSPEC_TELEMETRY=0` and
  `OPENSPEC_NO_COMPLETIONS=1`, and a piped one also gets `NO_COLOR` and
  `--no-color` (`WRAPPED_ENV`, `core/openspec.ts`, a named, exported contract of
  three keys, which supersedes any config-file opt-out OpenSpec itself offers
  for the same settings). `OPENSPEC_TELEMETRY=0` does double duty: it silences
  the first-run telemetry notice that would otherwise print to stdout and
  corrupt every `--json` read, **and** it disables OpenSpec's own per-command
  update check (`isCheckEnabled()` is wired into every command, not just `init`/
  `update`, and returns false when this is `'0'`), keeping every wrapped spawn
  offline. Removing this key does not just re-enable a notice, it re-enables an
  outbound npm request on every single wrapped call. `OPENSPEC_NO_COMPLETIONS=1`
  silences 1.10.0's stderr shell-completion tip so a cospec user is never told
  to run a bare `openspec` command. `cwd` is set to the target repo, never
  whatever happens to be on the developer's `$PATH`.

- **Every bundled module is resolved at build time.** The compiled binary
  carries every module it loads, OpenSpec's included, so which module loads does
  not depend on the working directory, on a parent of it, or on where the cache
  directory is. The one exception is a Node builtin. The bundler follows a
  static `import` or `require`, not `createRequire(import.meta.url)`: a
  dependency that uses it is patched in `patches/` through `patchedDependencies`
  (`fdir` today), and OpenSpec's own calls are rewritten by the vendor build.
  cospec names every file it hands its own Bun runtime by an absolute path,
  because Bun reads a relative path that starts with neither `./` nor `../` as a
  package name. `test/unit/bundled-modules.test.ts` builds the source entry
  unsplit and unminified, with an unminified OpenSpec bundle, and fails on a
  lookup left for run time; the vendor build fails on one in the OpenSpec
  bundle. Both use `scripts/mise-tasks/vendor/module-lookups.ts`, which reads
  the syntax of an unminified bundle. It cannot see a loader that the code names
  only in a string it puts together while it runs. Bun writes the builder's
  `NODE_ENV` and `BUN_ENV` into a build and drops the branches they rule out, so
  the vendor build, that test and the tests' compile take a release's values
  (neither set, read as `development`).
  `test/integration/compiled-module-lookup.test.ts` runs the compiled binary.
- **The working directory configures nothing.** A wrapped call runs in the
  project's directory, and Bun reads `.env`, `.env.local` and `.env.<NODE_ENV>`
  into `process.env` there, and `bunfig.toml` (its `preload` runs a project
  script, its `define` rewrites `process.env.*` reads) — before the entry's
  first line — and an import it cannot resolve, in a directory with no
  `node_modules`, is installed from the registry the directory's `.npmrc` names,
  and run. The OpenSpec binary under Node reads none of it and installs nothing,
  so a project's files would change what the binary prints, reach every child it
  starts and choose code it runs. The wrapped runtime also reads no
  `tsconfig.json` or `jsconfig.json` of the working directory. A compiled binary
  is built to read none of them, for both entries: every `bun build --compile`
  passes all four `--no-compile-autoload-dotenv|bunfig|tsconfig|package-json`
  flags, `--splitting`, and `--bytecode --format=esm` (the modules are stored
  already parsed) (`.github/workflows/release.yml`, the Windows binary
  `.github/workflows/ci.yml` builds, `apps/cli/mise.toml`,
  `apps/cli/test/fixtures/compiled-binary.ts`). A source run of the entry
  (`mise run cospec`, `scripts/generate-self`, the tests' spawner, the eval and
  bench harnesses, and the OpenSpec run cospec starts from source) passes Bun's
  own switches instead. `--no-env-file` covers the `.env` files.
  `--config=<the committed bunfig.empty.toml>` replaces the directory's
  `bunfig.toml` (`/dev/null` does not exist on Windows and a missing `--config`
  path is an error; it does not stop `.npmrc`, which Bun reads from the working
  directory whatever `--config` names). `--no-install` turns off auto-install,
  the only thing that reads `.npmrc` on a run: an import that does not resolve
  fails as under Node. `--tsconfig-override=<the committed tsconfig.empty.json>`
  gives the run an empty tsconfig (`packages/bench` passes the first three). The
  wrapped runtime does not receive `BUN_OPTIONS` or `BUN_INSPECT_PRELOAD`:
  `withoutWithheldBunEnv` (`core/openspec.ts`) removes both from every wrapped
  call's environment, piped or handed over. The rule covers what cospec starts,
  not cospec's own process. Nothing else is scrubbed, and nothing from
  `process.env` itself. Nothing in the invocation directory chooses what cospec
  runs. `test/unit/compile-autoload-flags.test.ts` scans every compile
  invocation and every source run for the flags. It also reads the TypeScript
  under `apps/cli/test`, `packages` and `e2e` and every file under `scripts` for
  each spawn whose program is Bun, whatever the entry is called: one that does
  not carry the flags before its script path must be counted in the test's
  `BUN_SPAWNS` table with the reason it needs none. Under `bun test`, the test
  preload (`test/fixtures/bun-spawn-guard.ts`) also refuses at spawn time a run
  of cospec's entry or the installed OpenSpec binary under Bun without the flags
  before the script, or with a `--config` or `--tsconfig-override` that is not
  empty (a file that exists and parses to `{}`: a bunfig with a `preload` runs
  code), through `Bun.spawn`, `Bun.spawnSync`, a pty or `node:child_process`,
  unless the run sets `COSPEC_TEST_UNISOLATED_BUN` to its reason; only the
  spawn's own `env` counts, since the preload deletes the variable from
  `process.env`. The scan accepts a `--config` that names `bunfig.empty.toml`
  and a `--tsconfig-override` that names `tsconfig.empty.json`, and reads `fork`
  among its spawn callees. Neither guard sees a command line built in a variable
  and run by a shell later, or a runtime passed as a later argument of a shell
  wrapper; the spawn-time guard also misses every command line a shell runs
  (`Bun.$`, `exec`, `sh -c`), `-e`/`--eval` code that imports the entry (its
  walk stops at the flag), a copy or hard link of the Bun binary under another
  name, a Bun found only through the spawn's own `PATH`, and every spawn outside
  `bun test`. It resolves the script against a preceding `--cwd` and tries an
  extensionless path with `.ts`, and refuses a fixture at a path ending in
  `apps/cli/src/index.ts` on purpose; `test/contract/no-cwd-autoload.test.ts`
  (the piped calls and a pty handover, against the binary under Node, and a
  logging `git` for the children) and the standalone pack smoke (a `.env`, a
  preloading `bunfig.toml` and an `.npmrc` naming a registry that serves a
  marker package, beside a clean directory) run a hostile project, each with a
  negative control. Residual: any start of the launcher under Bun
  (`bun cospec.js`, `bun run --bun`, `bunx` without Node) loads `.env` and
  `bunfig.toml` before the launcher's first line.
- **Directory listings in Node's order.** OpenSpec builds several lists straight
  from `fs.readdir` — `Available changes` in an `instructions` refusal, spec and
  schema discovery — and its output is defined by Node, whose libuv `scandir`
  sorts a non-recursive listing by the bytes of each name (`strcmp`) on every
  platform but Windows. Bun returns the filesystem's own order (APFS and ext4
  store names by hash), so a list came out of cospec in another order than
  OpenSpec prints it, by the runner's hash seed. The OpenSpec entry therefore
  loads `core/readdir-preload.ts` first: it sorts the results of `readdirSync`,
  callback `readdir` and `promises.readdir` by the UTF-8 bytes of each name
  (`Dirent`s by their name, byte arrays as they are), leaving Windows and
  recursive reads alone. It patches `fs` through `require()` before anything
  links `node:fs` as an ES module: Bun builds a builtin's ES-module namespace
  from its CommonJS exports when the first static import of it links, and never
  re-syncs it (`syncBuiltinESMExports` does nothing), and `Bun.plugin` can
  neither override nor intercept a builtin. So `openspec-entry.ts` has no static
  import that reaches `node:fs`, and the run reads the two namespaces back and
  throws unless they hold the sorted functions. Every compile site passes
  `--splitting` for the same reason: in one unsplit file every import links
  first. `test/unit/core/readdir-preload.test.ts` runs each import form behind
  the ordering and under Node and requires identical results;
  `test/contract/readdir-order.test.ts` compares cospec's `instructions` with
  the binary under Node on a root the filesystem lists out of byte order, and
  scans the vendored bundle (the dist and every dependency it runs) so a pin
  that lists a directory through `opendir`, `glob` or a recursive `readdir`,
  forms the ordering leaves alone, fails.
- **Never import the package from cospec's side.** Importing OpenSpec's root
  runs `program.parse()` as a side effect, and its `dist/*` internals are not a
  stable interface. `src` imports only the vendored bundle, and only in
  `openspec-entry.ts`.
- **One version.** `PINNED_OPENSPEC_VERSION` (`core/openspec.ts`, `1.17.0`) is
  the only OpenSpec version cospec runs, so nothing is asserted at run time.
  `@fission-ai/openspec` is a devDependency of `apps/cli`: `vendor:openspec`
  builds the vendored bundle from it, and the tests compare cospec with it. An
  npm install of cospec carries no OpenSpec, and its `engines.node`
  (`>=22.12.0`) is the floor of the Node that starts the launcher. The
  devDependency, the `mise.toml` pin, the constant and the live binary are held
  equal by the version tripwire contract test, so a bump breaks the test suite
  first.
- **The contract oracle runs the binary as cospec does.** Differential contract
  rows ask the pinned binary for the expected answer at test time — through
  `oracle()` (`test/contract/support/upstream-oracle.ts`) or through
  `openspec()`/`openspecRaw()` (`test/fixtures/support.ts`) — and every one of
  them spawns the installed devDependency (`test/fixtures/openspec-package.ts`)
  under the running executable (Bun), with cospec's source-run flags, behind a
  preload that orders its listings (`test/fixtures/ordered-listings-preload.ts`)
  as cospec's OpenSpec run does, under `buildWrappedSpawnEnv` over a private
  HOME/XDG sandbox (`oracleEnv`), so both sides of a differential run in the
  runtime cospec's wrapped calls use and the binary never reads or writes the
  real HOME. In-process calls are covered by the bunfig preload
  `test/fixtures/isolate-machine-state.ts`, which every `bun test` run loads
  through the `bunfig.toml` of its working directory (the repo root, `apps/cli`,
  `packages/bench` and `e2e` each name it): it points HOME, USERPROFILE, the XDG
  and Codex dirs and `os.homedir()` at a private sandbox, gives that environment
  to every `Bun.spawn`/`Bun.spawnSync` that passes no `env` (Bun would start the
  child with the real HOME), removes the sandbox after the last test, and fails
  any test whose global-config path lies under the real home
  (`test/unit/support-machine-isolation.test.ts` guards it). The exceptions run
  the binary under Node with `{ runtime: 'node' }`: an argv whose first token is
  `--`, which Bun drops after the script path, and a row that pins a runtime gap
  cospec closes against the binary under Node itself (the handover keys, the
  readdir order). That Node is the `mise.toml` `node` pin, for tests and CI only
  — cospec itself never runs Node. That pin satisfies the Node floor the
  installed package declares and cospec's published `engines.node`
  (`test/unit/core/engines-floor.test.ts`). cospec's side of a comparison runs
  the vendored bundle, so a path to a built-in schema differs between the two;
  `samePackage` maps both folders to one name. The test preload gives every run
  (every file under `--parallel`) one `XDG_CACHE_HOME`, so a test's private home
  does not make each spawn write the schema files again. Errno failures are
  compared by errno code, syscall (`statx` read as `stat`) and path
  (`test/fixtures/errno.ts`), never by the sentence, which varies by runtime and
  kernel. The self-hosting tasks are isolated the same way from outside the test
  runner: `scripts/generate-self` (`mise run generate` and `generate:check`)
  runs `update` with HOME, USERPROFILE, `CODEX_HOME` and the XDG dirs at one
  empty temporary directory, so neither the host's global config (its
  `delivery`) nor a home-scoped skills root under its real home reaches the run
  or is written by it (`test/integration/generate-self-home.test.ts` guards it,
  and records the seven variables the script sets plus its completion-tip
  settings).

## The command table and the reachability test

`apps/cli/src/core/command-table.ts` is the single source `cli.ts` dispatch,
per-command `--help` rendering, and the shell completion spec
(`core/completions/spec.ts`) all read, so the three descriptions of a command's
flags can never drift the way they did when `--help` text was hand-written and
completion extracted flags from it by regex.

Every row declares every positional and flag the pinned `COMMAND_REGISTRY` gives
the same-named upstream command, plus cospec's own flags, and marks each one
**handled**, **no-op** (exactly three: `init --no-animation`,
`archive -y`/`--yes`, `list --changes` — cospec already behaves as they ask by
construction), or **pending** (owned by a later change, refused with
`'<flag>' is not supported yet`, its value still consumed so it can never leak
into a positional). Each row also carries a parse policy:

- **`table`** — cospec parses the argv itself and rejects anything the row
  doesn't declare. Most commands are `table`: `init`, `update`, `doctor`, `new`,
  `migrate`, `validate`, `status`, `list`, `instructions`, `apply`, `archive`,
  `sync-blockers`, `context`, `view`, `completion`, `feedback`, `version`,
  `install`, and the hidden `__complete`/`check-commit`.
- **`forward`** — the row is declared for reachability, help and completion, but
  every token cospec's own pre-spawn guards don't consume reaches the wrapped
  binary unchanged, which stays the unknown-option authority for the surfaces it
  owns. `show`, `templates`, `schemas`, `schema`, `store`, `workset` and
  `config` are `forward`: `openspec show` itself sets
  `allowUnknownOption(true)`, so a cospec-side rejection there would be the
  regression, not the fix, and it lets a flag that a later pin adds work before
  cospec's table lists it. The reachability test reads `parse: 'forward'` as
  that delegation: a forward row's flags and positionals count as reached
  through the binary, and a separate check keeps the row's declarations complete
  at the pin for help and completion. A pre-spawn guard answers only what the
  binary would not: an option where the subcommand belongs
  (`cospec config --bogus`) is relayed to the binary at the command's level, and
  `show` treats an option it does not declare as the item, as the binary does.

A `table` row also declares whether its command honours the global `--json` and
`--store`: a row that refuses `--json` answers it with one JSON refusal
document, and a row whose module never resolves a root (`init`, `update`,
`completion`, `feedback`, `version`, `install`, `check-commit`) refuses
`--store` as an unknown option instead of absorbing and ignoring it.

`--store-path` is refused on every row regardless of policy, in both
`--store-path <path>` and `--store-path=<path>` forms and in both the
pre-command and post-command position, with cospec's own redirect, because
upstream's redirect text names bare `openspec` — the output-side rule below
forbids that everywhere, this included. Where it lands follows the binary: a
`table` row refuses it after the row's other parse refusals, and on a `forward`
row the binary is the authority — the argv reaches it unchanged, it refuses a
`--store-path` in option position in its own order (and runs the command when
the token is another flag's value), and the wrapper only answers the binary's
own `--store-path` refusal with cospec's redirect (`core/forward-relay.ts`).
After the command name the space form's next token is its value whatever it
looks like — only on a row marked `declaresStorePath`, whose upstream command
declares the hidden option (`list`, `view`, `archive`, `validate`, `status`,
`instructions`, `new`, `context`, `doctor`, `show`, `schemas`); elsewhere it is
an unknown option that takes nothing, refused in scan order and outranked by
help — so `cli.ts` phase B passes the pair through without absorbing a global
flag or reading a help flag there — as it does for every value-taking flag the
row or its named subcommand declares (`takesNextToken`), after first taking out
a program-level `--no-color`, which upstream never treats as a value. The
terminal-handover leaves (`config edit`/`profile`/`reset --all` without `-y`,
`workset open`) are the one exception: with inherited stdio there is nothing to
relay, so they parse their whole argv with the table parser
(`prevalidateHandover`) and answer the redirect, or any other refusal the binary
would give, without spawning.

### The reachability test is the parity gate

`apps/cli/test/contract/reachability.test.ts` is what keeps the table from
silently falling behind the pinned binary. In tests only — never at runtime — it
deep-imports four sources from the pinned OpenSpec dist:
`dist/core/completions/command-registry.js`'s `COMMAND_REGISTRY` (every command
path, positional, flag and flag value), `dist/core/config.js`'s `AI_TOOLS` and
`TOOL_ID_ALIASES`, and `dist/core/profiles.js`'s `ALL_WORKFLOWS`. Every entry
from those four sources must resolve to exactly one of five places: the command
table, `apps/cli/src/canon/parity/aliases.yaml` (cospec spellings of upstream
names that already work), `exceptions.yaml` (capabilities cospec deliberately
never implements — today exactly two, both surfaces of upstream `update`: its
offer to self-upgrade the wrapped binary, out of scope because cospec pins it,
and its notice that OpenSpec's command files go away in 2.0, which cospec never
prints), `deprecated.yaml` (upstream noun groups upstream itself has deprecated,
each mark verified against the pinned binary's own registry description or
runtime stderr rather than asserted), or
`apps/cli/test/contract/parity-pending.yaml` (a pinned surface owed to a named
later change). The test fails on an entry that resolves to none of the five, or
to two of them, and the reverse direction is checked too — every table surface
marked pending has exactly one `parity-pending.yaml` entry naming the same
owner, so a change that implements a pending flag must delete that entry in the
same commit, and a stale entry left behind fails the test by name.

A row or flag that is one of `aliases.yaml`'s upstream spellings
(`init --tools`, the hidden `experimental`/`new change`/`completion generate`
rows) carries its own `aliasOf` marking to the canonical cospec name instead — a
`flag` marking on a `FlagSpec`, or a `command` marking on a row or subcommand
(the two alias kinds `aliases.yaml` pairs with the table). The test checks this
pairing two ways: every `aliases.yaml` entry must have a matching marking
somewhere in the table, and every marking must have a matching `aliases.yaml`
entry, so an alias can never resolve silently through the table alone (leaving
it uncounted by the registry) or drift out of sync with its own entry. This is
the parity gate every later OpenSpec-parity change reports its acceptance
evidence against.

## The wrapped-call discipline

Every call site into OpenSpec declares three things:

1. **Expected exit codes** — the set that counts as success for this call.
2. **A stdout deny-list** — patterns that mean failure even at exit 0, e.g.
   `/\bAborted\b/`, `/\bArchive cancelled\b/`, `/\bSkipped\b/` where applicable.
3. **An observable post-condition** — a filesystem or JSON-shape check that
   proves the call did what it claimed.

The rule behind all three: **trust post-conditions, never exit codes alone.**
OpenSpec can exit 0 and still have done nothing (see below). A wrapped call
without a registered post-condition is a review-blocking omission.

Upstream tightened this at 1.7.0: an aborted `openspec archive` now exits `1`
instead of `0`. That's a real improvement, but it changes nothing about this
discipline. Success is computed from filesystem post-conditions with the exit
code ANDed in as one term among several, never trusted alone. Softening this
back to exit-code trust because the pinned build happens to behave better would
be a regression.

`cospec apply` asks for `instructions apply` as soon as a delegated `validate`
has started, unless cospec's own findings already hold an ERROR, and asks again
if it has since rewritten `blocking-changes.md`. A refused or blocked `apply`
shows nothing of the early run, and the process exits once that run is over.

### The output-side rule: relay every wrapped remedy through `cospec`

The wrapped-call discipline above governs the _call_ — exit codes, a stdout
deny-list, a post-condition. `cospec apply` needs the mirror rule on the
_output_: `CLAUDE.md` requires every agent-facing OpenSpec access to route
through `cospec`, but OpenSpec's own `instructions apply --json` writes its
remedies as `openspec …` command strings, and cospec relays that payload's
`instruction` and (from 1.13.0) `warnings` fields into both its own `--json`
output and the human transcript. Left unrewritten, that is a routing- discipline
leak: an agent obeying the printed remedy verbatim would call the bare binary.

`relayThroughCospec` (`commands/apply.ts`) closes it as an output filter, not a
fresh source of truth: it is the one remedy allowlist (`core/remedies.ts`) every
relay reads, the pinned binary's exact sentences that name a bare
`openspec <command>`, each with its cospec spelling. Only a sentence that stands
verbatim is rewritten; the name, path or list a sentence carries is re-emitted
as the binary wrote it, so `collectApplyWarnings`'s absolute `…/.openspec.yaml`
path, and any text upstream did not write (a schema's own instruction), pass
through untouched. No pattern over free text (a lead-in word, a quote, a
backtick) decides what is a remedy — three rounds of such patterns each left a
path or excerpt they rewrote. `test/contract/remedy-enumeration.test.ts` reads
the pinned dist and fails on any line naming `openspec <command>` that is
neither an allowlist entry, nor listed
(`test/contract/support/remedy-sources.ts`) with the reason no cospec relay
prints it, nor listed (`REACHABLE_OWNED`) as reachable through a successful
answer cospec relays untouched — a `context` reference block, a `workset` or
`config` next step — with the roadmap PR that owns its spelling. This is
defence-in-depth, the same posture as the archive scenario-preservation gate
below — cospec's own routing discipline is the primary guard (agents are told to
call `cospec`, never `openspec`), and the relay guard is the belt-and-suspenders
catch for the one path where upstream's own text is quoted back to the reader.

### `instructions`: the answer is built from the binary's document

A successful `instructions <artifact>` answer carries both the user's own text
(the schema's instruction and template, `config.yaml`'s context and rules, a
referenced spec's Purpose line, store ids and paths — none escaped for line
breaks) and commands the binary wrote itself, so no text-layout anchor can tell
them apart. `commands/instructions.ts` therefore spawns
`instructions <artifact> --json` in every mode (`callPassthrough`'s
`wrappedJson`), parses the document, and rewrites it by structure:
`respellCommandFields` (`core/passthrough-command.ts`) with the field map
`INSTRUCTIONS_COMMAND_FIELDS` (`core/instructions-render.ts`) —
`references[].fetch` and `references[].status[].fix` — under the `remedy` rule,
which rewrites a field only when its whole value is one allowlist entry
(`respellWholeRemedy`), each hole re-emitted as captured. When
`schema which <name> --json` reports `source: package` (the pinned built-in
`spec-driven`, never a project or user copy and never one of cospec's types),
each line of `instruction` and `template` that equals a `SCHEMA_LINES` entry
(`core/remedies.ts`) after its indentation is spelled too. For a change with the
legacy `schemaVersion` stamp, `withCospecMetadataWarning`
(`core/change-metadata.ts`, shared with `apply`) replaces the binary's
unknown-key entry in `warnings` with cospec's, which does not count the stamp.
It lists each key through `sanitizeInline` (`core/inline-text.ts`, the binary's
port). This path relays the binary's stderr, which already holds the YAML
library's warnings about `.openspec.yaml`, so its two reads of the file are
quiet (`parseMetadataYaml`); every other command's parse prints them. `--json`
re-prints the document as the binary formats it; text mode renders it with a
port of the binary's `printInstructionsText` and reference-block renderer
(escape helpers included), plus the wrapped text call's non-TTY spinner line on
stderr, so every byte the user owns is the binary's. Every failure — an
artifact's, and the no-artifact, no-change, `apply`-without-a-change and
`archive` answers, which spawn with `wrappedJson` too — is answered from the
binary's own failure document: its `status[].message` and `status[].fix` pass
the same `remedy` rule (`FAILURE_FIELDS`), so
`Create one with: openspec new change <name>` is spelled while a message listing
change names (`Available changes:` with a change named
`Run: openspec store doctor`) is not one remedy and stays exactly as written.
`--json` re-prints that document; text mode renders it as the binary's
`failWithError` does — the branch's non-TTY spinner line
(`Generating instructions...`, `Generating apply instructions...` or
`Loading archive inputs...`), the call's own stderr, `✖ Error: <message>` and,
when the status carries one, `Fix: <fix>`. cospec selects the root before the
spawn with the same resolver and `--store`, so every failure document comes
after the binary's spinner started. Only the two answers that come before any
document — the `--store-path` refusal (cospec's redirect) and commander's parse
refusal (relayed as printed) — are not rendered from one. `apply --change` stays
the gate; a successful `archive` (the user's context and operation guidance
only) is relayed as the binary prints it, its text form from the same argv again
without `--json` (the helper's `rerun`, which never selects the root twice).

### `status`, `list` and `validate`: upstream keys by additive merge

`cospec status`, `cospec list` and `cospec validate` compute their own documents
— the gate column, archive-readiness, cospec's rule findings — and also carry
every key the binary's own `--json` document for the same invocation does. The
keys come from **one delegated call per invocation**, never one per change:
`status --change <id> --json` (or `--all --json`, `--schema` forwarded) and
`list --json` (`--sort name` forwarded), each with its expected exit codes
`{0, 1}` and a post-condition that the answer is one document naming the change,
the sweep or the rows, or carrying `status`. The binary's document is merged
into cospec's by `mergeUpstream` (`core/upstream-keys.ts`): every key cospec
lacks is added, plain objects merge key by key, arrays of objects merge entry by
entry by an identity (`change`/`changeName`, `change`/`name`, an artifact's
`id`), and a key both documents carry keeps cospec's value — a differing one is
returned as a collision, never written. `root` is set from the resolver
(`rootOutput`, the binary's `{path, source, store_id?}`) before the merge;
`nextSteps` is the binary's value with each sentence spelled through the remedy
allowlist (`respellWholeRemedy`). `list`'s rows, their order and their
membership are the binary's; each keeps cospec's columns, computed by name.
`validate` computes the binary's report keys itself (`root`, `durationMs`,
`summary.totals`/`byType`, `toJson` in `core/report.ts`). Every envelope keeps
`version: 1`. Text-mode `status` on a cospec-typed change stays spawn-free
unless the binary decides whether the change can be reported at all (an entry
cospec cannot read, a `.openspec.yaml` the binary's `readChangeMetadata`
refuses, or a schema the binary cannot load), when it asks the binary and relays
its refusal; a schema cospec doesn't type is rendered from the delegated
document with a port of the binary's status printer.

The gate is the **key oracle**, `test/contract/support/key-oracle.ts`: each
`cli-surface.test.ts` row runs a command and the pinned binary on the same
fixture and fails on an upstream key path cospec's document lacks, on an
upstream value cospec reports differently, and on any collision outside its
named list — `version` (cospec's format marker) and validate's `items[].type`
(the change's schema; the binary's `change|spec` is cospec's `kind`). Timing
values compare by type, validation verdicts by presence and type; a second check
pins cospec's pre-existing keys to the values it computes natively.

## The disciplined-passthrough runner

Not every wrapped command adds a cospec gate. Read-only reads (`show`, `view`,
`context`, `schemas`, `schema which`/`validate`, `templates`, `config path`/
`list`/`get`), personal working views (`workset`), and spec/bulk delegation
(`list --specs`, `validate --all`/`--specs`) are **passthroughs**: cospec
forwards the call, relays stdout/stderr verbatim, and maps the wrapped exit code
onto its own `EXIT` contract — but still under the full wrapped-call discipline,
never a bare `spawn`.

`commands/config.ts` is the one passthrough command that deliberately does
**not** route through `core/passthrough-command.ts` (the `workset.ts`
precedent): `openspec config` has no `--store` — it has a parent-level
`--scope`, and OpenSpec config is machine-global, so `resolveRoot` and
`root.storeArgs` never apply — and `--json` is upstream's on `config list` only,
so the other five subcommands get a cospec-owned `version: 1` envelope built
from the text run rather than upstream's own document. A trailing `--no-color`
is in fact accepted on every `config` leaf (commander resolves the program-level
flag from a child), same as on `schemas` and `templates` — the suspected hazard
that a trailing copy is rejected everywhere but `show` does not hold, and
`commands/config.ts` simply never appends a redundant second copy, since
`core/openspec.ts` already prefixes one ahead of the subcommand.

`passthroughOpenspec(args, { cwd, storeArgs, expect })` in `core/openspec.ts` is
the shared runner. It reuses the shared spawn, enforces a `RunExpectation` (an
exit-code allow-list defaulting to `[0, 1]`, a stdout deny-list, and an optional
post-condition), and — this is the invariant that makes passthroughs safe for
`--json` callers — **never lets a call that printed anything but one JSON
document pass as an answer**, mirroring OpenSpec's own
`status:[{severity,code,message,fix?}]` failure shape. A violation never reaches
a machine reader as a stack trace or a half document: a deny-list trip or a
disallowed exit code raises `OpenspecCallError` (a cospec bug, not a user
error). One general rule, with no per-command opt-in, covers **every caller that
asks the binary for `--json`** — the passthroughs, and the native commands that
delegate one call (`list`, `status`, `view`, `validate`, `archive`, `sync-specs`
and `apply` through their revalidation, `new`, `instructions`, `doctor`,
`store`, root selection's registry read): a call that exits non-zero with
nothing on stdout and a diagnostic on stderr (`isTextFailure`) is the binary's
own plain error (`schema which --json` with no name, commander's parse
rejection, `templates`' `failWithError`), and is relayed as it printed — its
stderr text with any remedy spelled `cospec` through the allowlist, the same
stream, exit 1, no document (`relayTextFailure` in `core/forward-relay.ts`, the
one helper that prints it).

Two front doors carry the rule. `passthroughOpenspec` returns the failure as a
result, whatever post-condition the caller declared for its document, and the
caller relays it (`relayRespelled`) or, when it goes on to parse the document,
throws it with `rejectTextFailure`. `runOpenspecJson` is `runOpenspec` for a
call cospec makes with `--json` and parses; it throws `OpenspecTextFailure`
before any exit-code or post-condition check. An `OpenspecTextFailure` that no
command handled itself is relayed by `cli.ts`, and its message is the binary's
reason, so a caller that folds an error into a finding (`doctor`) reports the
reason too. A raw `runOpenspec` or `spawnOpenspec` is never handed a `--json`
argv (`test/unit/core/json-callers.test.ts`). Two callers keep their own shape
on purpose: `__complete` is silent on every failure by contract, and `doctor`
reports the binary's reason as a finding inside its own report (it never exits
on it). `new` relays the wrapped call's text failure like every other caller;
its own refusals, and a refusal the binary answers with a document, keep
cospec's refusal shape.

What the three signals (non-zero exit, empty stdout, text on stderr) cannot do
is tell a refusal from a crash: an uncaught exception has exactly that shape,
and is relayed as the binary printed it — its stack trace on stderr, exit 1 — as
bare `openspec` shows it. What they do rule out stay violations: an exit-0
answer without the expected document (OpenSpec aborts with exit 0, so an exit
code alone proves nothing), a success that is not one document, a failure that
printed stdout which is not one document, and a failure that said nothing on
either stream.

`core/passthrough-command.ts` layers the command-level wiring on top: it
resolves the operating `Root`, threads the three global flags every wrapped call
owes (`--store` via `root.storeArgs`, `--json`, `--no-color`) right after the
command path, and returns both the raw `OpenspecResult` (for a command that
reshapes stdout, like `store`'s ID/Location table) and the mapped exit code.
`runPassthrough` is the common case — relay verbatim; `callPassthrough` is for
commands that inspect the result first. Commands that add their own
post-condition (e.g. `context` asserting a `--code-workspace` file exists on
disk, or `store` asserting the registry mutated) pass it through
`expect.postCondition` — the same mechanism the gated commands use.

Two rules keep a forward row's relay faithful to the binary. On `templates` and
`schema`, whose upstream commands declare no `--store`, `--store` is a cospec
global in either position like everywhere else: it selects the root, and the
wrapper spawns the binary inside `root.base` with no `--store` threaded
(`spawnInRoot`), so the binary still parses every other token in the user's
order; when selection fails with no explicit `--store`, it spawns in the
invocation cwd instead, where upstream always runs them (`isCwdFallback`). And
`relayRespelled` (`core/forward-relay.ts`) answers the binary's `--store-path`
refusal with cospec's redirect and, on a failed call only, spells each of
upstream's remedy sentences (`core/remedies.ts`) as the cospec command of the
same shape — or drops it where cospec has none — so the remedy a user reads
names cospec; a successful call's output is the user's content and is relayed
untouched, except the binary's own guidance in it, respelled structurally, never
by a pattern over its text: in a parsed `--json` document only the fields that
carry it, each passed alone to the allowlist (`store`'s and `doctor`'s
diagnostics: `fix` on a successful answer, `message` and `fix` on a failed one,
cospec's text rendered from the rewritten document) or, for `context`, through
`respellCommandFields` with each field's `remedies` — `members[].fetch`,
`members[].status[].fix` and `status[].fix` spelled only where the whole value
is one of the binary's own reference remedies — with every call made `--json`
and the human listing rendered from the rewritten working set as the binary
renders its own (a refused `--code-workspace` write in text mode reads the
listing with a call that writes nothing), and in a text answer with no document
only a whole line that is an allowlisted sentence, its holes filled
(`respellLines`: `workset create`'s and an empty `workset list`'s next step,
`config profile <preset>`'s). A `store`/`workset` argv whose first token is no
subcommand the wrapper dispatches is the binary's to refuse: `relayGroupRefusal`
spawns `<group> [--json] <argv>`, declares exit `1` and a post-condition
(commander's rejection, or one document carrying the group's
`unknown_*_subcommand` code), and relays the answer respelled.

### The terminal-handover class

A third shape exists alongside the gated commands and `passthroughOpenspec`:
**terminal handover**, for a wrapped subcommand that itself needs the terminal —
`$EDITOR`, an `@inquirer` menu — which cannot survive cospec's piped
`stdin: 'ignore'` spawn. `cospec workset open` was the first member;
`cospec config edit`, `config profile` with no preset, and `config reset --all`
without `-y` join it. Every member of this class shares one contract: array argv
(no shell), `shell: false`, inherited stdio, the child's exit code propagated
verbatim (including `130` on prompt cancellation), no `--json` (a `--json`
caller gets a cospec-owned failure envelope instead of a faked result), and no
`RunExpectation` — there is no exit-code allow-list to enforce against an
interactive session a human is steering.

Nothing the child prints on the handed-over terminal can be relayed, so each
leaf first answers everything the binary would refuse, in commander's order
(`workset open` with no terminal is the exception, below) (design D8 of
`passthrough-json-and-doctor`): the argv's parse refusal (`prevalidateHandover`:
the table parser over the leaf's own surface, short clusters split as commander
splits them), text on stderr ahead of any `--json` envelope; then `--json` —
`config`'s envelope, and for `workset open` a piped call relaying the binary's
`workset_open_json_unsupported` document; then the binary's own interactivity
test — `workset open` ports `isInteractive` (`OPEN_SPEC_INTERACTIVE=0`, `CI`, no
TTY on stdin), `config profile` tests stdout and `config reset --all` tests
stdin, which its confirm reads. Where it fails, `workset open` is handed over at
once (below), and a `config` leaf runs piped, declared exit codes and a
post-condition, its answer relayed respelled and its exit code returned
(`reset --all` forwards cospec's stdin to its confirm unmodified, the confirm
deciding what it takes — an answer already waiting on the pipe is taken, where
the binary's own answer to one depends on its telemetry timing — and a closed
input cancels it — `130`, nothing reset; the prompt's SGR colour, which Bun's
`styleText` emits on a pipe where Node's emits none, is stripped from the
relay); then a read-only pre-flight — `workset list --json` (a list that itself
refuses, exit 1 or an error in its `status[]` such as an unreadable worksets
file, an unsaved name, or a workset with no member folder — every `stat` failure
that means the path is not a usable folder counted as none, as the binary counts
it — is answered through the piped call) and a piped `config profile` (any
refusal but the interactive-mode one is relayed; only that one clears the
handover). `config edit` has no non-interactive branch and always hands over.
Every handover env sets `OPENSPEC_TELEMETRY=0` and `OPENSPEC_NO_COMPLETIONS=1`.

**`workset open` with no terminal.** The binary gives its own stdio to the tool
it launches. A piped run would hold the binary's text and the tool's as one, and
one exit code with two meanings. So cospec hands the run over, and marks it
`spelled` in the OpenSpec run's marker. The entry then calls `spellConsole()`
(`core/handover-preload.ts`): what OpenSpec prints to stderr through the console
has its remedies spelled through cospec, and what the tool writes to the
inherited descriptors is never read. The tool's bytes, streams, stdin and exit
code (128+n for a signal) are the binary's. A run that ends with OpenSpec having
printed nothing adds one `cospec:` line on stderr, and an exit 0 becomes 1.

On a terminal or not, cospec listens to SIGINT and SIGTERM while a
`workset open` handover runs, so it lives until the child has ended. The child
ignores both only while it waits for a tool, and dies of them otherwise, as the
binary does. Only SIGTERM is passed on, so that a `kill` of cospec alone ends a
run waiting at the tool picker (on Windows nothing is passed on: `kill` ends a
process there). SIGINT is not: a terminal's Ctrl-C reaches the whole process
group, the child included, and a second one that lands after the tool ended,
when the child no longer ignores it, would kill the child and lose the tool's
code. So a SIGINT sent to cospec's process alone does nothing. A child dies of
SIGINT or SIGTERM only when it is not waiting for a tool, so cospec then removes
its listeners and sends itself that signal (not on Windows): a shell stops its
script on Ctrl-C only when its command was killed by the signal, and an exit 130
would let a loop run on.

The `config profile` picker is the one handover that does not start in the
invocation directory. After saving, the binary looks for `openspec/` in its
working directory (no parents) and, finding one, asks to apply and runs its own
`update` there. So cospec starts it in a new empty directory under the temp dir,
with `PWD` naming that directory (`inEmptyDirectory`, `commands/config.ts`). A
temp dir that cannot take one (missing, unwritable, full) does not stop the
picker: the directory is made in cospec's cache instead. It is removed however
the child ends. Until then cospec forwards SIGINT, SIGQUIT, SIGTERM and SIGHUP
to the child and waits for it, so none of them can end cospec first. Any other
signal that ends cospec, SIGKILL included, leaves the empty directory behind.
Two kinds of path would read differently from there. The binary joins a relative
config home to its working directory, so `XDG_CONFIG_HOME`, `APPDATA`, `HOME`
and `USERPROFILE` are resolved against the invocation directory when relative.
The OpenSpec run writes the schema files into the places cospec passes it, so
`cacheRoot` and the temp dir are absolute. `config edit`, `config reset` and
`workset open` keep the invocation directory. A new handover must not reach the
binary's `init` or `update`.

Every handover, and the piped `config reset --all`, runs OpenSpec with prompts
answered: the OpenSpec entry calls `answerClosedInput()`
(`core/handover-preload.ts`) before it loads OpenSpec. OpenSpec runs under
cospec's own Bun, never node, and its inquirer prompts answer a closed input
(Ctrl-D, an ended pipe) through signal-exit, which hooks Node's
`process.emit('exit')`: Bun dispatches `exit` natively and drains no microtask
an exit listener queues, so without this the prompt is never rejected and the
child exits 0. It emits signal-exit's `exit` once from `beforeExit` and turns
the loop once more, so the binary's own catch prints its cancellation line and
exits `130`, as it does under Node. Bun's console also writes past
`process.stdout`'s queue: once the confirm's redraws (one per answer read —
thousands under `yes |`) have backlogged a pipe, a line the binary then prints
with `console.log` is lost at exit on Linux while the stream's queued output
arrives, so a piped reset would reset and print no answer line.
`answerClosedInput` routes every console method the binary calls
(`CONSOLE_ROUTES`: `console.log`/`info`/`debug` through `process.stdout`,
`console.warn`/`error` through `process.stderr`, formatted by `node:util`
`format`), as Node's console writes them, so every line arrives in order; a
contract row enumerates the pinned dist's `console.<method>` calls and fails a
pin that reaches for one that stays on Bun's console. The bytes change with it:
Bun's native `console.error`/`console.warn` wrap each line in red SGR on a
terminal (with `NO_COLOR` unset), Node's console does not, so every handover's
error lines (`config edit`'s editor failures, `workset open`'s
`Skipped`/`Using`/`Open manually` lines, `config profile`'s) now reach the
terminal uncoloured, as the binary under Node writes them — a pty row compares
`config edit`'s raw bytes with Node's. Like Node's console, those writes ignore
a stream whose reader has gone (`cospec workset open w1 | head -0`): the EPIPE
arrives as the stream's `error` event, never thrown, so each write holds a no-op
`error` listener (re-armed from its callback, as Node's console does) and the
handover carries on and exits as the binary leaves it, instead of crashing with
exit 1. The piped reset's post-condition is the binary's answer itself: its
stdout's last line, cursor escapes removed, is `Configuration reset to defaults`
or `Reset cancelled.` (exit 0 or 130), or its stderr is non-empty (exit 1). At a
handed-over prompt Ctrl-D is that closed input (readline closes on the
keypress); Ctrl-C is inquirer's own `SIGINT` handler, which cancels the prompt
under Bun by itself. The contract suite pins both keys against the binary under
Node on a real pseudo-terminal (`Bun.spawn`'s `terminal` option,
`test/contract/support/pty.ts`), on macOS and Linux alike; a terminal hangup is
left unpinned, as the binary answers it differently per OS.

**A stdin nothing can read ends the prompt.** A directory, or a file, pipe or
terminal opened for writing only, or a reset socket, fails to be read, and a
child waiting for an answer from it would wait forever. `core/stdin.ts` tests
cospec's stdin before anything waits on it (`stdinReadError`): a `readv` of an
empty buffer, or of one byte for a directory, because Linux lets an empty read
of a directory pass. It takes no input, never waits on an idle pipe or socket,
and does not stop a background job on a terminal. A handler on the stream is not
enough, as Bun never settles the read of the write end of a pipe, or on Linux of
a write-only terminal. `readSync` of length 0 makes no check. A socket reports
its pending error to one read only, so `stdinStream` is handed the error already
found and never reads stdin again. An input that fails later ends the forwarded
child's stdin too, and `spawnOpenspec` returns the error as `inputError`. One
that fails after the forwarding stopped at a broken write changes nothing. The
failure counts only when the child exits `130`: any other exit is an answer
already taken, or the binary's own refusal, and stands. cospec then prints
`cospec: cannot read stdin: …` and exits `130` for a directory, keeping the
cancelled prompt on stdout, else `1` with nothing on stdout from a piped reset,
where the binary under Node crashes. The `config profile` picker is given no
stdin, so it cancels under the same exit rule; `completion uninstall` refuses
before it asks; on a terminal `workset open` runs piped only when its binary
would ask for a tool (no `--tool`, none saved), and with a tool it hands the
terminal over, so the tool keeps it and its exit code; `config edit` leaves
stdin to the editor. Windows can wait on an empty read of a pipe, so nothing is
tested there and only a forwarded read that fails is reported.

**cospec's own stdout and stderr** have one guard, installed once at boot
(`ignoreBrokenPipe()` from `core/broken-pipe.ts`, called first in `main.ts`): a
no-op `error` listener on `process.stdout` and `process.stderr` that swallows
EPIPE only and rethrows every other error. A write to a stream whose reader has
gone fails as the stream's `error` event, never a throw, so `main.ts`'s
`try`/`catch` cannot see it and an unlistened event is an uncaught error (a Bun
trace, exit 1). The command is not aborted: the pending exit code is only set
after `run()` returns, so exiting from the listener would lose it, and a command
such as `update` writes files before it reports, so stopping at the first failed
write would leave it half done. It runs to completion with later output dropped
and exits with the code it would have returned with an open reader, never
`process.exit` and never a SIGPIPE-style 141. This is distinct from the handover
console routing above (the wrapped child's streams) and from the stdin-pump
EPIPE in `core/openspec.ts`, which shares the `isBrokenPipe` predicate.
Handovers inherit fd-level stdio, so the listener is inert there.

What the binary can still print naming a bare `openspec` command after all that
is the residual of a live interactive session, on the terminal it was handed:
`config profile`'s menu path (its apply guidance line only: the drift warning,
the other-projects line and its in-process `update` all need an `openspec/` in
the picker's empty directory), and `workset open` on a TTY for a saved workset
with a surviving member whose tool cannot be resolved or launched (the
install-or-rerun and alternative-tool remedies). `config edit` and
`config reset --all` print none. Each such dist line carries a
`HANDOVER_SESSION_PROFILE` or `HANDOVER_SESSION_WORKSET_OPEN` reason
(`notRelayed` in `test/contract/support/remedy-sources.ts`), naming its leaf, so
the enumeration test keeps the list exact as the pin moves; `exceptions.yaml` —
capabilities cospec never implements — is not where it lives.

## The failure modes cospec defends against

cospec exists because three OpenSpec behaviors are hazardous when an agent is
driving — `openspec validate` false-erroring on schemas without deltas,
`openspec archive` exiting 0 while silently aborting or thinning a spec, and
OpenSpec's generated files referencing skills it never generates. The
user-facing account of all three, and why each matters, is owned by the site:
[How cospec relates to OpenSpec](https://cospec.aligned.team/concepts/how-it-relates-to-openspec).
What follows is the implementation detail behind the two archive-time defenses —
the exact gate ordering and the dangling-reference guard — which the site
intentionally doesn't carry.

### The archive gate ordering (two hard pre-delegation steps)

`cospec archive`'s steps are, in order: fast-validate → required-artifacts gate
→ tasks gate → **`archive/verification-incomplete`** → self-blocker sanity
warning → collision pre-check → snapshot → **`archive/scenario-preservation`** →
delegate to `openspec archive` → filesystem verify → post-merge spot-check →
blocker fan-out. Both new gates are explicit command steps, run _before_
delegation, returning `EXIT.failure` (1) — the same refusal convention the tasks
gate already uses — rather than being folded into the specs-conditional rule
family, because a real breach there must not compute as a clean archive:

- **`archive/verification-incomplete`** runs whenever `verification` is enforced
  for the change's type and stamped `schemaVersion` (`enforcedApplyRequires`) —
  independent of whether the change carries specs, so it fires for a specs-less
  `fix`. Every row must resolve to `[x]` with non-empty evidence or `[~]` with a
  reason; there is no `--force`, because deferral (on the record, in git
  history) is already the escape hatch.
- **`archive/scenario-preservation`** runs only for specs-bearing changes, right
  before the `openspec archive` call. It re-parses each
  `## MODIFIED Requirements` delta and the current living spec, and refuses when
  the delta no longer covers a living scenario — by name (openspec's own
  identity check, ported: case-sensitive, counted with multiplicity, so a
  same-count rename is a drop) or by a plain count shrink. A MODIFIED naming a
  header the same delta renamed into existence is measured against the
  `## RENAMED` source's living block, because openspec applies RENAMED first and
  compares against the block that rename re-keyed. A
  `Scenario removed: <reason>` note does not excuse it; a requirement retired
  through `REMOVED` carries no MODIFIED op, so the gate never sees it. This is
  the gate that would have caught the archive-time thinning `openspec archive`
  itself waves through at exit 0. It ships with a contract test against the real
  pinned openspec binary proving cospec refuses even though openspec would
  happily merge the delta — a false PASS here is a release blocker, same
  discipline as the rest of the archive-precondition family. As of upstream
  1.8.0, `openspec archive` also runs its own overlapping scenario-loss check,
  so for a dropped scenario name cospec's gate is defence-in-depth. It is the
  only check for a scenario left as a heading with no body.

### 3. OpenSpec's generated files reference skills it never generates

OpenSpec's own scaffolding points at `openspec-sync-specs` /
`openspec-continue-change` skills that its generator does not emit — dangling
references that confuse agents. cospec ships all twelve workflows (`propose`,
`new`, `continue`, `ff`, `apply`, `verify`, `archive`, `bulk-archive`,
`sync-specs`, `explore`, `onboard`, `update`) from a single canon source, and
every generated body references only skills the same generator run emits. A unit
test greps the rendered output for dangling references, and `cospec doctor`
enforces the same guard on an installed repo.

OpenCode's rendered **command** body differs from its **skill** body for a
workflow that reads a positional argument: `harness/adapters.ts`'s
`injectOpenCodeArgs` inserts a `$ARGUMENTS` placeholder paragraph into the
command body (OpenCode only substitutes a slash command's typed arguments
through an explicit placeholder — a body without one silently drops everything
the user typed after the command name), immediately before the body's first
`## ` section. The skill body never gets this — nothing substitutes the
placeholder there, and the literal text would leak to the model — so the two
rendered bodies for the same workflow have different `contentHash`es on OpenCode
by design, not by drift.

### 4. Nested-change namespace folders

Upstream refuses a `openspec/changes/` entry that is itself a namespace folder
wrapping further changes: `openspec validate` reports
`is not a change: it is a folder wrapping …`, `status` refuses it, `list` marks
it, and `openspec archive` hard-refuses with
`archive_change_is_namespace_folder` before validation ever runs. cospec detects
the folder natively with a port of the binary's detector —
`findNestedChangesIn`, `findNestedChanges` and `describeNestedChange` in
`core/change.ts`, the same three signals (a change-root marker, a file under
`specs/`, an output of the schema the directory resolves to), a depth bound of
three and the verbatim explanation. The schema-output signal matches each
artifact's `generates` through `core/glob.ts`, a line-for-line port of the
binary's `artifactOutputExists` over `fast-glob` — braces, numeric ranges,
extglobs and negation as the binary reads them. `fast-glob` is an exact-pinned
devDependency at the version the pinned openspec resolves, bundled into the
standalone binary by `bun build --compile` (the vendored openspec bundle has no
copy of its own to load), and `test/contract/glob.test.ts` holds the port's
regex sources, brace expansions and answers to the pinned binary's own modules —
it fails if an OpenSpec pin bump moves `fast-glob`. `status --change` refuses it
(`change_error` under `--json`), `status --all` carries it as a failure entry,
`list` marks its row `not a change` with state `not-a-change` and the binary's
warning, and `validateChange` answers it with one `meta/nested-change` ERROR —
so `validate`, `apply` and `archive` refuse it with the binary's explanation
before anything is delegated. The archive's own dedicated refusal shape is
`archive-and-sync-parity`'s.

## The static-matrix invariant

`apply.requires` is a **static per-type lookup**
(`TYPE_ARTIFACTS[type].applyRequires` in
`apps/cli/src/core/rules/type-facts.ts`) — it is never re-derived from a
change's file content at gate time. There is no
`effective_apply_requires = static ∪ triggered`. All soft-trigger behavior (the
`## Surfaces` flags nudging `verification`/`design` sections into existence) is
layered strictly _on top_, as entries in the same `gate.soft` list
`blocking-changes` soft-blockers already use — never by mutating
`apply.requires` itself. Two independent things guard this invariant from
drifting apart:

1. **The twin-matrix parity test.** Two hand-authored surfaces encode the same
   matrix: `apps/cli/src/canon/types/*.yaml` (composed into `schema.yaml` by
   `schema-compose.ts`) and `apps/cli/src/core/rules/type-facts.ts`
   (`TYPE_ARTIFACTS`, hand-transcribed for validation, which must not depend on
   the canon composer). `apps/cli/test/unit/schemas/matrix-parity.test.ts`
   asserts these are byte-identical — `declared` and `apply.requires` — across
   all 11 types × 6 artifacts. Before `verification`, nothing cross-checked
   these two matrices; this expansion doubles the twin-matrix surface, so it
   also pays for the test that ends that risk class.
2. **`schemaVersion` grandfathering, not content-derived promotion.** The
   composer stamps `version: 2` into every schema; `cospec new` stamps the
   change's `.openspec.yaml` with `x-cospec-schema-version: 2` (legacy changes
   carry it as `schemaVersion:`, still read; a change with no stamp is treated
   as `schemaVersion: 1`). `enforcedApplyRequires(type, schemaVersion)` filters
   the static matrix down to artifacts whose
   `introducedAt(artifact, type) <= schemaVersion` — a uniform, monotonic
   version filter applied identically at `apply` and `archive`. `verification`
   is `introducedAt = 2` for feat/fix/perf/refactor; every other (artifact,
   type) pair is `1`. This is what lets the matrix gain a dimension without
   retroactively blocking every in-flight change: a `schemaVersion: 1` change
   never sees the `verification` gate until `cospec migrate` bumps its stamp.
   Matrix-parity tests the unfiltered v2 matrix; grandfathering is tested
   separately (monotonicity: `introducedAt` values only ever increase, and
   `enforcedApplyRequires` drops `verification` for v1 while keeping it for v2).

## Single source of truth

`apps/cli/src/canon/**` is the only hand-authored schema and workflow content.
Schemas are composed at runtime by `core/schema-compose.ts`; harness files by
`harness/render.ts`. There is no checked-in intermediate `assets/` layer. The
reviewable composed outputs are the golden snapshot files in the unit tests and
this repo's own committed `openspec/schemas/**` and harness directories, both
drift-gated by `generate:check`.

Two tables are generated from published releases and committed, never
hand-edited: `harness/released-fingerprints.ts` (OpenSpec's released output,
from `mise run vendor:openspec`) and `harness/released-headers.ts` (the
frontmatter headers cospec's releases wrote, and this tree's own, by the place
each was written, from `mise run vendor:released-headers`, with its text fixture
`test/fixtures/released-headers.json`;
[harness-integration.md](harness-integration.md) has the rule).

## Workflow profiles and delivery

The installed workflow set and delivery surface are read from the machine-global
config's `profile`, `workflows` and `delivery` keys by one reader,
`core/global-profile.ts`. It runs through `readGlobalConfigDocument` in
`core/root.ts`, which holds the once-per-path warning guard, so a command that
reads both these keys and `defaultStore` prints the binary's invalid-JSON line
once. A key counts only when the file holds it: the binary's built-in `core`
default is not a choice.

`core/global-config.ts` computes the file's path by the binary's own rule, and
`test/contract/global-config-path.test.ts` holds it to the pinned binary's
`config path`. Reading the file starts OpenSpec in two cases only: a directory
no process can start in, and a path with a line break. The refusal that run
gives is the command's answer.

`harness/workflow-set.ts` maps a profile to workflow ids, and
`harness/delivery.ts` derives each row's command-surface capability from its
`HarnessAdapter` (`adapter-backed`, `skills-invocable` for `codex`, or `none`)
and the skill and command predicates. It restates the binary's
`command-surface.js` over cospec's rows; a table-invariant test keeps the two
aligned when a row is added. `harness/optional-workflow.ts` is a verbatim port
of the binary's `[[opsx:if-workflow <id>]]` resolver, its whole-line resolution,
and its malformed and unresolved marker failures. The differential test
`test/contract/optional-workflow-differential.test.ts` checks it cell by cell
against the pinned dist's module.

## Module map

```
apps/cli/src/
├── index.ts                the one entry: cospec (main.ts), or OpenSpec
│                           (openspec-entry.ts) for the spawn cospec marks
├── main.ts / cli.ts        argv dispatch, global flags, lazy command import
├── openspec-entry.ts       the OpenSpec run: order listings, answer a closed
│                           input, load the bundle, place the schemas
├── vendor/                 the generated OpenSpec bundle and schema texts
├── commands/               one file per subcommand
├── core/
│   ├── global-config.ts    where the machine-global config file lies
│   ├── global-profile.ts   the one reader of the global profile, workflows and delivery keys
│   ├── broken-pipe.ts      isBrokenPipe + ignoreBrokenPipe (boot-time stdout/stderr EPIPE guard)
│   ├── stdin.ts            whether cospec's own stdin can be read, for its prompts
│   ├── openspec.ts         spawn wrapper, openspecSpawn, passthroughOpenspec runner
│   ├── openspec-child.ts   the marker of the OpenSpec run; imports nothing
│   ├── openspec-embedded.ts  the built-in schema files and their texts
│   ├── extraction-root.ts  where the schema files are written: the cache, or a
│   │                       private temp directory
│   ├── readdir-preload.ts  Node's readdir order, loaded ahead of OpenSpec
│   ├── handover-preload.ts closed-input prompts and spelled stderr, loaded ahead
│   │                       of OpenSpec
│   ├── passthrough-command.ts  global-flag threading for passthrough commands
│   ├── change.ts           change discovery, .openspec.yaml, archive index,
│   │                       the namespace-folder detector
│   ├── glob.ts             the binary's artifactOutputExists over fast-glob
│   ├── upstream-keys.ts    the additive merge of the binary's --json keys
│   ├── color.ts            colorEnabled, the one rule for colouring cospec's own output
│   ├── report.ts           the Issue model + text/JSON renderers (frozen interface)
│   ├── managed-files.ts    generatedBy/contentHash protocol, the edited-file
│   │                       judgement (body and header) + manifest
│   ├── blockers.ts         blocking-changes.md parser, sync, lint
│   ├── deltas.ts           delta parser + archive-precondition checks (one
│   │                       parser for every reader — `show`, `list --specs`,
│   │                       `validate`, and `archive` all resolve a delta
│   │                       through `parseDeltaSpec`, so cospec never developed
│   │                       the divergent-readers class of bug OpenSpec's own
│   │                       1.13.1 release fixed between its `show` path and
│   │                       its archive path)
│   ├── tasks.ts / proposal.ts
│   ├── verification.ts     verification.md parser (groups, rows, layer/owner/state)
│   ├── verification-verdict.ts  the verdict status/list report (archive gate + ledger errors)
│   ├── schema-compose.ts   canon → schema.yaml + templates per type
│   └── rules/              one module per rule family
├── harness/                per-harness adapters, render, settings merge,
│                           workflow-set.ts (profile to ids), delivery.ts
│                           (surface predicates), optional-workflow.ts (the
│                           [[opsx:if-workflow]] grammar)
└── canon/                  artifacts, types, workflows, gate templates
```
