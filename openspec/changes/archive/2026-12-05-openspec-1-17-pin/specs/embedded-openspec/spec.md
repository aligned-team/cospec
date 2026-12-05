# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: OpenSpec 1.15.0 pin`
- TO: `### Requirement: OpenSpec 1.17.0 pin`

## MODIFIED Requirements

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

## ADDED Requirements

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
