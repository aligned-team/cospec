# Proposal

## Why

The stores pages say `cospec init` refuses in a project that only points to a
store (issue #152). It installs integrations at that project's root and refuses
only below it, or where the config cannot be read as YAML or its `store:` value
is not a string.

## What Changes

- `apps/docs/concepts/stores.md`, the page that owns the fact: a section for
  `cospec init` in a project that points to a store, covering the root, below
  the root, an unreadable config or `store:` value, `--language` and exit codes.
- `docs/stores.md`: the pointer guard paragraph names `initPointerCheck`, states
  when it refuses and what runs at the root, and links to that section.
- `apps/docs/reference/configuration.md`: the `--language` paragraph says that
  `--language` is always refused in a pointer project, and links to that
  section.

## Impact

Readers who set up a repository that keeps its planning in a store. No CLI
behaviour changes.
