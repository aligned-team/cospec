# Design

## Context

`openspecPackageDir` in `core/openspec.ts` asks `Bun.resolveSync` for
`@fission-ai/openspec/package.json` from the module's folder, the executable's
folder and the working directory. In a compiled binary the module's folder is a
`$bunfs` path, so Bun searches the working directory and `NODE_PATH`.
`resolveOpenspec` prefers whatever it finds. The range, the version assertion,
the drift variable, the doctor findings, the installed schema tier and two
version floors exist only to live with an unknown copy.

## Goals / Non-Goals

**Goals:**

- One function, `openspecArgv`, resolves and starts OpenSpec.
- An npm install carries no OpenSpec.
- Tests run the embedded copy, and compare it with the installed package.

**Non-Goals:**

- Compiling OpenSpec into the executable. It attaches at `openspecArgv` later.
- `packages/bench`. OpenSpec 2.x.

## Decisions

- **Remove the lookup, for source runs too.** Keeping it for source runs would
  leave the suite running something that does not ship.
- **The wrapped runtime gets an empty tsconfig and not the two Bun variables.**
  It is a plain Bun, so the compile flags do not reach it. `--tsconfig-override`
  names an empty file, so it reads no `tsconfig.json` or `jsconfig.json` of the
  working directory. `BUN_OPTIONS` and `BUN_INSPECT_PRELOAD` are removed from
  its environment. This covers what cospec starts, not cospec's own process,
  which the docs say.
- **Do not memoize the extracted path.** The cache folder follows the
  environment and can be removed while the process runs, which test files that
  share a process do. A warm extraction costs about 1 ms.
- **Ignore a project's copy in silence.** A warning or a refusal would change
  output that must equal that of a project without one.
- **Do not read the drift variable.** The docs say the setting is gone.
- **No variable or flag that points tests at another copy.** It would choose a
  copy again. Tests resolve the installed package in their own fixture, and
  `XDG_CACHE_HOME` only says where checked bytes go.
- **Keep the four `openspec` keys of `version --json`.** `range` becomes the
  pin, which is a valid range of one version. The old range would be false.
- **`engines.node` stays and stops following OpenSpec's floor.** An npm install
  no longer carries the package.
- **Keep the disk checks on what the binary did**: the archive move, both
  archive folder forms, the optional JSON fields and the scenario gate. They are
  cheap.
- **One extraction cache per test run, or per file under `--parallel`.** The
  test preload sets `XDG_CACHE_HOME`, so a test's private home does not make
  each spawn unpack the bundle. Every extracted file is compared with its bytes
  on each run, so sharing is safe. A test about the cache names its own.

## Operational surface

- No network listener, secret or connection is added.
- The standalone, npm, mise and Nix installs run the same compiled binary. The
  four release targets and the wrapped version, 1.17.0, do not change.
- npm needs a Node `>=22.12.0` to start the launcher. The other installs need
  none.

## Integration contract

- cospec runs `@fission-ai/openspec` 1.17.0 from the committed bundle and schema
  files. `vendor:openspec` is the only step that changes what it runs, and
  `vendor:openspec:check` compares them with the devDependency.
- The contract suite's oracle keeps running the installed package under Node or
  Bun. Paths of built-in schemas differ between the two sides, so comparisons
  map both package folders to one name.
- The bundle carries `cross-spawn` at the root override's version.

## Risks / Trade-offs

- [npm installs now depend on extraction] → the private temporary folder
  fallback already covers an unwritable cache.
- [A repository relied on its own OpenSpec version or on the `openspec` command
  npm installed] → said plainly in the docs and the pull request.
- [A new runtime lookup brings the choice back] → the bundled-module test allows
  none in cospec's bundle.
