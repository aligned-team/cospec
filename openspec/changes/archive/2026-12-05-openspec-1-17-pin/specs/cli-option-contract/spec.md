# Spec Delta

## MODIFIED Requirements

### Requirement: Every pinned upstream surface resolves somewhere

A contract test SHALL import, in tests only, the pinned dist's
`COMMAND_REGISTRY`, `AI_TOOLS`, `TOOL_ID_ALIASES` and `ALL_WORKFLOWS`, and SHALL
require every registry command path, positional, flag and flag value, every tool
id and alias, and every workflow id to resolve to exactly one of: the command
table, `apps/cli/src/canon/parity/aliases.yaml`, `exceptions.yaml`,
`deprecated.yaml`, or `apps/cli/test/contract/parity-pending.yaml`. Resolving
nowhere or twice SHALL fail the test.

#### Scenario: A registry entry that resolves nowhere fails the test

- **WHEN** the pinned registry gains a flag that no table row, alias, exception,
  deprecation or pending entry names
- **THEN** the reachability test fails naming that entry

#### Scenario: A pending entry is tagged with its owner

- **WHEN** `parity-pending.yaml` is read
- **THEN** every entry carries a change slug, and the test fails on an untagged
  entry

#### Scenario: A stale pending entry fails the test

- **WHEN** `parity-pending.yaml` lists a surface the table marks handled, or a
  surface the pinned registry no longer has, or the table marks a flag pending
  that no `parity-pending.yaml` entry names
- **THEN** the reachability test fails naming that entry

#### Scenario: Deprecation is verified against the binary

- **WHEN** `deprecated.yaml` lists the `change` and `spec` noun groups
- **THEN** the test confirms `change` is marked deprecated in the registry
  description and `spec` prints its deprecation warning on stderr when
  `openspec spec list` runs, and fails if either mark is absent

#### Scenario: An upstream flag spelling resolves through aliases.yaml

- **WHEN** the walk produces upstream's `init --tools` and the table marks
  `--tools` an alias of `--harness`
- **THEN** the entry resolves to `aliases.yaml` alone, and the test fails if the
  `aliases.yaml` entry, the table marking, or `--harness` itself is removed

#### Scenario: An upstream subcommand spelling resolves through aliases.yaml

- **WHEN** the walk produces upstream's `new change`, `completion generate` and
  the hidden `experimental`
- **THEN** each resolves to `aliases.yaml` alone, as the table marks them
  aliases of `new`, `completion` and `init`, while the flags and positionals the
  table declares beneath them resolve to the table

#### Scenario: The test reads its sources from fixed modules

- **WHEN** the reachability test loads its inputs
- **THEN** it imports `COMMAND_REGISTRY` from
  `core/completions/command-registry.js`, `AI_TOOLS` and `TOOL_ID_ALIASES` from
  `core/config.js`, and `ALL_WORKFLOWS` from `core/profiles.js`, and reads
  cospec's harness ids only through the `HARNESS_NAMES` export of
  `apps/cli/src/harness/adapters.ts`

#### Scenario: A deprecated entry counts only when the binary deprecates it

- **WHEN** an entry resolves to `deprecated.yaml`
- **THEN** it counts only when the pinned binary marks the surface deprecated,
  in its registry description or by printing its deprecation warning on stderr
  when the surface runs

#### Scenario: Pending resolution is two-way

- **WHEN** the test reads `parity-pending.yaml` and the table
- **THEN** every entry carries the slug of the change that removes it, every
  table flag or flag value marked pending has exactly one entry with the same
  owner slug, and every entry names a surface the walk produces (or a declared
  hidden fixture) that the table marks pending for that owner; a stale entry
  fails the test

#### Scenario: exceptions.yaml holds one entry

- **WHEN** the test reads `exceptions.yaml`
- **THEN** it holds one entry for each surface cospec declines on upstream's
  `update`, two in all: its offer to self-upgrade the wrapped binary, and its
  notice that command files go away in OpenSpec 2.0, which cospec never prints;
  any other entry, or either one missing, fails the test

#### Scenario: Alias resolution is two-way

- **WHEN** an `aliases.yaml` entry names an upstream workflow, tool id, tool
  alias, command path (top-level or subcommand) or flag (a command path and the
  flag), with the cospec spelling it resolves to
- **THEN** a command or flag alias counts only where the table marks that
  upstream spelling an alias of the named cospec spelling (the parser accepts it
  and reads it as the cospec one), a table-marked alias resolves to
  `aliases.yaml` only, every table alias marking has exactly one entry naming
  the same spelling, every command or flag entry matches a table marking, and a
  flag alias agrees with upstream on whether the flag takes a value
