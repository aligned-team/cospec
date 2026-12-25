# Spec Delta

## ADDED Requirements

### Requirement: Every bundled module is resolved at build time

The compiled `cospec` binary and the OpenSpec bundle it embeds SHALL carry every
module they load, resolved when they are built. Neither SHALL look a module up
while it runs, except a Node builtin and the project's own
`@fission-ai/openspec` that the resolution order names. Apart from that copy,
which module loads SHALL NOT depend on the working directory, a parent of it, or
the cache directory.

#### Scenario: A module of the same name in the working directory

- **WHEN** a compiled cospec runs `list`, `doctor` or a wrapped command in a
  project whose `node_modules` holds packages named like the bundled ones, or in
  a directory below it
- **THEN** only the bundled modules load and the command exits as it does
  without them

#### Scenario: The cache directory is inside the project

- **WHEN** `XDG_CACHE_HOME` is inside that project
- **THEN** the wrapped binary loads only the modules it carries, and
  `cospec config edit` starts the editor

#### Scenario: A dependency bump leaves a lookup for run time

- **WHEN** the code of either bundle holds a lookup that is neither a builtin's
  nor the documented one, other than inside a string that the program turns into
  code or into a member name while it runs
- **THEN** the unit test over both bundles fails and names it, and
  `mise run vendor:openspec` fails for the OpenSpec bundle

### Requirement: Files handed to the Bun runtime are named by absolute path

cospec SHALL name every file it hands its own Bun runtime, the extracted bundle,
the preloads and the bunfig, by an absolute path, so that none is read as a
package name.

#### Scenario: A relative cache directory

- **WHEN** `XDG_CACHE_HOME` is a relative path
- **THEN** wrapped calls run with the files cospec wrote there
