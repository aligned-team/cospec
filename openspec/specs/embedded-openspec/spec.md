# embedded-openspec Specification

## Purpose

Make the standalone compiled cospec binary fully self-contained: it embeds a
single-file bundle of the pinned OpenSpec CLI and can extract and run it with no
node_modules, no bun, and no npm, while still preferring a project-installed
in-range openspec when one exists.

## Requirements

### Requirement: Embedded openspec bundle

The compiled `cospec` binary SHALL embed a self-contained single-file JS bundle
of the pinned `@fission-ai/openspec` CLI, produced at build time and embedded
via a static `{ type: 'file' }` import so it is carried inside `$bunfs`. The
bundle SHALL be a committed, drift-gated generated asset that the CI gate fails
on when it is stale relative to the pinned openspec version.

#### Scenario: Bundle is embedded in the compiled binary

- **WHEN** the standalone binary is compiled with `bun build --compile`
- **THEN** the openspec bundle is readable from the binary at runtime via its
  `$bunfs` path with no `node_modules` present on disk

#### Scenario: Stale vendored bundle fails the gate

- **WHEN** the committed vendored bundle does not match a fresh build of the
  pinned openspec version
- **THEN** the vendored-bundle drift check exits non-zero

### Requirement: Wrapped-openspec resolution order

Wrapped-openspec resolution SHALL prefer a project's own `node_modules` copy
when present and in the accepted range, else fall back to the embedded bundle
(by construction the pin). Version assertion and wrapped-call discipline SHALL
hold for both. `cospec doctor` SHALL follow the same order: with only the
embedded copy it SHALL report that source and no resolution error, and an
out-of-range project copy SHALL stay a version error. The check MUST NOT extract
the bundle to disk.

#### Scenario: Project copy is used when present and in range

- **WHEN** a project has an in-range `@fission-ai/openspec` in `node_modules`
- **THEN** cospec spawns that copy and does not extract the embedded bundle

#### Scenario: Embedded copy is used when no project copy resolves

- **WHEN** no `@fission-ai/openspec` resolves from the executable or the project
- **THEN** cospec spawns the extracted embedded bundle and the version assertion
  passes against the pinned version

#### Scenario: Doctor reports the embedded copy instead of a false error

- **WHEN** `cospec doctor` runs where no `@fission-ai/openspec` resolves from
  the executable or the project
- **THEN** the openspec check reports the embedded pinned copy as the resolution
  source with no `openspec-resolve` ERROR, and no bundle is extracted to disk

#### Scenario: Doctor still flags an out-of-range project copy

- **WHEN** `cospec doctor` runs where a project `@fission-ai/openspec` resolves
  with a version outside the accepted range
- **THEN** the check reports the existing `openspec-version` ERROR for the
  project copy

#### Scenario: Doctor is silent on an in-range project copy

- **WHEN** `cospec doctor` runs with a project copy that resolves in range
- **THEN** it reports no resolution finding for it

#### Scenario: Both sources keep the wrapped-call discipline

- **WHEN** a wrapped call runs against either the project copy or the embedded
  bundle
- **THEN** it declares its exit codes, stdout deny-list, and observable
  post-condition exactly as for the other source

### Requirement: Embedded bundle extraction

When the embedded bundle is used, cospec SHALL extract it write-once with an
atomic rename to `${XDG_CACHE_HOME:-~/.cache}/cospec/openspec-<version>/`, laid
out so the bundle's relative reads resolve (a synthesized manifest carrying the
pinned version). Extraction SHALL be spawned via `process.execPath` with
`BUN_BE_BUN=1` and SHALL enforce the post-condition that the extracted bundle
exists at the expected path with the expected byte length.

#### Scenario: Extraction is write-once and reused

- **WHEN** the embedded bundle has already been extracted for a version
- **THEN** a subsequent run reuses the extracted file without rewriting it

#### Scenario: Extraction post-condition holds

- **WHEN** cospec extracts the embedded bundle
- **THEN** the extracted file exists at the expected path and its byte length
  equals the embedded bundle's byte length, or the wrapped call fails

### Requirement: Wrapped calls list directories in Node's order

Every wrapped openspec call, piped or a terminal handover, SHALL run behind a
readdir preload, first on the argv, that returns a non-recursive directory
listing in the order Node returns it: sorted by the bytes of each name, except
on Windows, where Node does not sort and the preload SHALL change nothing. A
contract row SHALL fail a pinned dist that lists a directory through an API the
preload does not cover.

#### Scenario: Available changes are listed as upstream lists them

- **WHEN** the filesystem returns a project's change directories out of byte
  order and `cospec instructions` runs without a change
- **THEN** its `Available changes` lines, and the exit code, are byte-identical
  to the pinned binary's under Node

#### Scenario: Every wrapped spawn carries the preload first

- **WHEN** cospec spawns the wrapped binary, piped or as a terminal handover
- **THEN** the readdir preload is the first `--preload` on the argv, ahead of
  the handover preload where there is one

#### Scenario: The preload covers a project copy and the embedded bundle

- **WHEN** a wrapped call runs against a project copy or against the embedded
  bundle
- **THEN** it runs behind the readdir preload either way

#### Scenario: The preload reaches every import form the pinned dist uses

- **WHEN** the binary lists a directory through `fs.readdirSync`, callback
  `fs.readdir` or `fs.promises.readdir`, imported through the `node:fs` or `fs`
  namespace, `promises`, or `node:fs/promises`
- **THEN** the entries, as names, `Dirent`s or buffers, come back sorted by the
  bytes of each name

#### Scenario: Windows listings are left unchanged

- **WHEN** a wrapped call runs on Windows
- **THEN** the preload changes no listing

#### Scenario: A dist that lists directories another way fails the contract suite

- **WHEN** the pinned dist calls `opendir`, a recursive `readdir`, or `fs.glob`
- **THEN** the contract row that enumerates the dist's directory listings fails

### Requirement: OpenSpec 1.17.0 pin

The dev/CI pin and the embedded bundle SHALL be `@fission-ai/openspec` 1.17.0,
with `PINNED_OPENSPEC_VERSION` equal to it and the accepted range unchanged at
`>=1.0.0 <2.0.0`. The contract, reachability, remedy-enumeration, key-oracle,
and optional-workflow differential suites SHALL pass against that pin with
`parity-pending.yaml` empty, and each upstream-init capture SHALL be the 1.17.0
binary's own `init --tools <id>` output.

#### Scenario: Pin agreement

- **WHEN** the version tripwire and `mise run vendor:openspec:check` run
- **THEN** `package.json`, `mise.toml`, `mise.lock`, `PINNED_OPENSPEC_VERSION`,
  `THIRD-PARTY-LICENSES.md` and the vendored bundle all name 1.17.0 and
  `vendor:openspec:check` reports no drift

#### Scenario: No pending surfaces

- **WHEN** the reachability test runs against the 1.17.0 dist
- **THEN** every command, flag, tool id and workflow resolves to the command
  table, an alias, or a named exception, and `parity-pending.yaml` is `[]`

#### Scenario: Upstream-init captures come from the pinned binary

- **WHEN** `test/contract/upstream-init-fixtures.test.ts` runs without
  `COSPEC_FIXTURE_WRITE`
- **THEN** each of the 53 captures under `test/fixtures/upstream-init/` equals
  the 1.17.0 binary's output for its tool ids, version and hashes included

#### Scenario: Update-only remedy lines are classified as never relayed

- **WHEN** `test/contract/remedy-enumeration.test.ts` reads the 1.17.0 dist
- **THEN** `core/update.js`'s `openspec update --force` line and
  `core/command-surface.js`'s `Switch now: openspec config set delivery skills`
  line are each listed in `remedy-sources.ts` as never relayed, because cospec
  never spawns upstream's `update`, and neither has a `remedies.ts` entry

### Requirement: Glob port follows the pin's glob stack

`core/glob.ts` SHALL match artifact paths as the pinned binary does. Since
1.15.0 the pin resolves globs through `tinyglobby`, `picomatch`, and
`brace-expansion` instead of `fast-glob`, so cospec's exact glob devDependencies
SHALL be the versions the pin resolves, and `test/contract/glob.test.ts` SHALL
agree with the binary.

#### Scenario: Glob differential

- **WHEN** `test/contract/glob.test.ts` runs at the pinned version
- **THEN** every pattern in its matrix matches the same paths in cospec and in
  the binary

### Requirement: npm installs declare the wrapped package's Node floor

`apps/cli/package.json`'s `engines.node` SHALL require at least the Node version
that the pinned `@fission-ai/openspec` package's own `engines.node` requires.
npm installs that package as a runtime dependency of `@aligned-team/cospec`. At
the 1.17.0 pin the floor is `>=22.12.0`. A test SHALL fail when the wrapped
package's floor rises above cospec's, or when the tests-only `mise.toml` Node
pin does not satisfy it. The standalone binary, mise and Nix installs need no
Node.

#### Scenario: cospec's floor covers the wrapped package's

- **WHEN** the engines-floor test reads `apps/cli/package.json` and the pinned
  `@fission-ai/openspec` package's `package.json`
- **THEN** cospec's `engines.node` minimum is at least the wrapped package's
  minimum (22.12.0 at this pin), and `mise.toml`'s `node` pin satisfies both

#### Scenario: A raised wrapped floor fails the test

- **WHEN** the wrapped package's `engines.node` minimum is above cospec's
- **THEN** the engines-floor test fails naming both ranges
