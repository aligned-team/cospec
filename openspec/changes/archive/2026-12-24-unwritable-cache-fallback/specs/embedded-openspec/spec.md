# Spec Delta

## MODIFIED Requirements

### Requirement: Embedded bundle extraction

When the embedded bundle is used, cospec SHALL extract it write-once with an
atomic rename to `openspec-<version>-<hash>/` under the extraction root: its
cache `${XDG_CACHE_HOME:-~/.cache}/cospec/`, or the private fallback directory.
The layout SHALL let the bundle's relative reads resolve (a synthesized manifest
carrying the pinned version). Extraction SHALL be spawned via `process.execPath`
with `BUN_BE_BUN=1` and SHALL enforce that the extracted bundle holds the
embedded bundle's bytes.

#### Scenario: Extraction is write-once and reused

- **WHEN** the embedded bundle has already been extracted for a version
- **THEN** a subsequent run reuses the extracted file without rewriting it

#### Scenario: Extraction post-condition holds

- **WHEN** cospec extracts the embedded bundle
- **THEN** the extracted file exists at the expected path and its bytes equal
  the embedded bundle's bytes, or the wrapped call fails

#### Scenario: A read-only cache with a good copy is used as it is

- **WHEN** the cache already holds the extracted files, is read-only, and the
  temporary directory is unusable
- **THEN** the wrapped call runs from the cache and nothing is written

## ADDED Requirements

### Requirement: An unusable cache directory falls back to a private temporary directory

When the file system refuses to hold the bundle, a preload or the empty bunfig
in the cache, cospec SHALL write it to a private directory under the temporary
directory: mode 0700 on POSIX, a fresh name for every process, removed when the
process exits. In either place cospec SHALL check a file's bytes before it uses
the file. When both places fail, cospec SHALL say so in one message, never as a
bare errno.

#### Scenario: The cache cannot be written

- **WHEN** `XDG_CACHE_HOME` is a read-only directory, or holds a version folder
  whose bundle is missing and cannot be written, and a compiled cospec runs a
  wrapped command
- **THEN** the command exits and prints as it does with a good cache, and no
  partial file is left in the cache

#### Scenario: A file stands where the cache directory belongs

- **WHEN** a file is at `XDG_CACHE_HOME` or at its `cospec` entry
- **THEN** the wrapped command runs from the private directory

#### Scenario: Nothing is left after the run

- **WHEN** a run that used the private directory exits normally
- **THEN** that directory no longer exists

#### Scenario: Both places are unusable

- **WHEN** a command has to write the files OpenSpec runs from, and neither the
  cache nor the temporary directory can hold them
- **THEN** the command exits 1 with one line naming both paths, a reason for
  each and `XDG_CACHE_HOME`, and a command that answers errno failures under
  `--json` carries that line as its `message`
- **AND** a command that works in a temporary directory of its own, such as
  `sync-specs`, prints that line and not the errno of that directory

#### Scenario: Both places are unusable during a whole-project validate

- **WHEN** `cospec validate --all` runs with neither place writable
- **THEN** it fails with that message and reports no finding against a change
