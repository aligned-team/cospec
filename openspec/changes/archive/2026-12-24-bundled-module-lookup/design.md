# Design

## Context

Bun's bundler does not follow `createRequire(import.meta.url)`, so such a lookup
is answered while the program runs. In a compiled binary `import.meta.url` has
no directory on disk, and the lookup starts from the working directory. In the
extracted OpenSpec bundle it starts from the cache directory.

## Decisions

- **Patch `fdir` at install** (`patches/fdir@6.5.0.patch`, `dist/index.mjs`
  only): its lookup becomes a static import of the same module. Every compile
  site, target, source run and the vendored bundle get it. `index.cjs` uses a
  plain `require`, which the bundler follows.
- **Rewrite OpenSpec's `require` when the bundle is built**: the existing load
  transform covers all of `dist/`.
- **The bundle takes `cross-spawn` 7.1.2**, the current 7.x release, through an
  exact root `overrides` entry. A unit test holds the override, the installed
  copy and the notices to that version.
- **`resolve`, not `join`**, for the extracted bundle and preload paths. A
  relative `XDG_CACHE_HOME` keeps naming the same directory.
- **Guard**: one scan (`scripts/mise-tasks/vendor/module-lookups.ts`) that the
  vendor build and a unit test both run. It parses an unminified build with
  `acorn` (a root devDependency), so no string or comment counts and Bun's alias
  of `require` keeps its name. It refuses every use of a loader but a direct
  call that names a builtin. The one lookup the test allows is the documented
  `Bun.resolveSync("@fission-ai/openspec/package.json", base)`. A loader named
  only in a string put together at run time is out of its reach.
- **The build that is read is a release's**: Bun writes the builder's `NODE_ENV`
  and `BUN_ENV` into a build and drops the branches they rule out, and
  `bun test` sets the first. A release compiles with neither set, so the vendor
  build and the unit test define both as `development`, and the tests compile
  with both unset.

## Rejected

- A build plugin: `bun build --compile` takes none, and a compile site that
  skipped the build script would bring the lookup back.
- Our own directory walker in place of `tinyglobby`: `embedded-openspec`
  requires the pin's glob stack.
- A fork of `fdir`: a new dependency for a two-line change.
- A text match over the minified bundle: the alias of `require` is a short name
  that moves with any change, and message text can match it.
- Ignoring a relative `XDG_CACHE_HOME`: it would move a cache that works today.

## Risks

- A patch names one exact version, so a bump of `fdir` leaves it unused. The
  unit test then fails.
- An OpenSpec pin bump keeps the override until someone drops it or re-checks
  it. `.agents/shared.md` says so with the pin rules.
- `bun install --frozen-lockfile` does not fail when `package.json` names a
  patch the lock does not, so both files are committed together.

## Operational surface

Nothing binds an address or needs a secret, and no workflow job changes. The CI
path filters that list `package.json` and `bun.lock` also list `patches/`. The
fix is applied at install and when the bundle is vendored, so the release's
compile commands stay as they are for every platform target. The Bun and
OpenSpec versions do not change. The npm, mise and Nix installs ship the same
compiled binary.

## Integration contract

- `fdir` 6.5.0 gets the same `picomatch` module as before. Only how it is
  imported changes.
- OpenSpec stays at 1.17.0. Its `require` calls name the same modules.
- `cross-spawn` keeps the API OpenSpec calls.
- The bundle still reads nothing beside itself at load. The synthesized
  `package.json` stays, because OpenSpec tests that its package directory
  exists.
