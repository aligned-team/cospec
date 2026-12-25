# Proposal

## Why

The standalone binary embeds the OpenSpec bundle and not OpenSpec's built-in
`schemas/`. A repository switching from OpenSpec cannot finish an in-flight
`spec-driven` change with it: `status` and `instructions` answer
`Unknown schema 'spec-driven'`, and `validate`, `apply` and `archive` refuse the
change (#141). The bundle also looks for package schemas in
`<cache>/cospec/schemas`, outside its own versioned folder, so a schema placed
there is listed as a built-in one.

## What Changes

- The binary embeds every file of OpenSpec 1.17.0's `schemas/` and extracts them
  beside the bundle, inside the versioned folder. The folder name changes when
  any embedded file changes, and a damaged file is repaired.
- The extraction folder's layout changes so that the bundle reads its manifest
  and its schemas from inside that folder only.
- cospec's own readers find a built-in schema in the standalone binary, by a
  name read as a path under `schemas/`, as in an installed package. The project
  and user tiers still come first.
- An extracted schema file without owner write permission is written again, so
  `schema fork` works over a cache whose files are read-only.
- On a built-in schema, `status`, `instructions`, `validate`, `apply`,
  `archive`, `sync-specs`, `new`, `templates` and `schema` answer as a source
  run does, apart from the paths of the package files.
- `vendor:openspec` generates every embedded file, and its `--check` compares
  every one.
- A project's own `@fission-ai/openspec` still wins, and npm installs still run
  the npm copy of OpenSpec.
- `status --schema` changes for npm installs too, in one case: only the binary
  finds the schema. cospec now refuses it, on stderr or in `status[]`. Before,
  text mode exited 1 with no output, and `--json` exited 1 with the binary's
  document.

## Capabilities

### New Capabilities

### Modified Capabilities

- `embedded-openspec`: what the binary embeds, how it is laid out and repaired,
  and that the built-in schemas resolve with the standalone binary.

## Impact

- `apps/cli/src/core/openspec-embedded.ts`, `core/extraction-root.ts`,
  `core/change-metadata.ts`, `core/change.ts`, `core/openspec.ts`,
  `commands/status.ts`, `commands/list.ts`, `commands/workset.ts`,
  `commands/config.ts`.
- `scripts/mise-tasks/vendor/`, a new
  `apps/cli/src/vendor/openspec-schemas.json`, `THIRD-PARTY-LICENSES.md` (header
  only).
- Tests: `test/integration/compiled-builtin-schemas.test.ts` (new), and rows in
  the unwritable-cache, pack, unit and CLI-surface contract tests.
- Docs: `apps/docs/guide/installation.md`,
  `apps/docs/reference/configuration.md`, `docs/architecture.md`,
  `docs/release.md`, `.agents/shared.md`.
- No command or flag changes, and no new `--json` key. The one `--json` document
  that changes shape is that `status --schema` refusal.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
