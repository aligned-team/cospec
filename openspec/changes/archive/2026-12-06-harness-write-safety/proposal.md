# Proposal

## Why

`cospec init` and `cospec update` write and prune generated harness files
without checking where a directory inside the project really resolves. With
`.clinerules/workflows` linked to a folder elsewhere, `init --harness cline`
wrote 12 files outside the project and `update` under delivery `skills` then
deleted them there. Cleanup also ignores failure: with 12 failed command writes,
`init --remove-opsx` still deleted 24 OpenSpec leftovers, including the only
working `/opsx:*` commands.

Three smaller defects share the same write path. Under delivery `skills`, an
edited command file that is kept is reported as "new version written to
.cospec-new" though no sidecar exists, and it keeps `update --check` at exit 1
and `doctor` warning forever. An unedited generated file whose only difference
is CRLF line endings or a BOM is treated as user-edited and gets a sidecar. And
the pre-opsx `openspec/AGENTS.md`, which the pinned binary's legacy cleanup
deletes, is neither listed nor removed by cospec.

## What Changes

- `init` and `update` never write a generated file (the gate files, the Claude
  settings and `config.yaml` included), and never remove an orphaned generated
  file, through a directory inside the project that resolves outside it.
  Containment is checked by realpath right before each write and each delete; a
  link that resolves back inside the project is still followed, as the leftover
  scan already does, and a link whose target cannot be read or that loops is
  refused. A link loop is refused the same way by a plan and a run on every path
  a run reads or writes, a home-scoped skill included, never a bare errno. A
  refused path is reported, not silent, and never counted as written; `doctor`
  reports it as a `refused-path` ERROR (a WARNING for a Copilot cloud file that
  links out, which `update` only warns about).
- When a file of a run fails to write, however it fails (a refused link, a
  permission, a file where a directory belongs, the manifest, a file of `init`'s
  own setup), that run removes nothing: no `--remove-opsx` leftover removal, no
  block strip, no orphan prune, decided before the first removal (the manifest,
  written after the prune, is probed before it, its file included, and is not
  written or probed at all when its bytes are already current; a manifest that
  fails anyway stops every removal and move still to come). A refused Copilot
  cloud file fails the tool for `init` and warns for `update`, as for the
  binary; `update --check` still counts such a file, to write or to remove, as
  drift. The legacy tool-root moves after generation still run for each tool
  that set up, as the binary runs them. `update --dry-run` and `--check` foresee
  a write a permission refuses, list it, and withhold the removals as the run
  does; for every class of file they still name the change a refused or
  unwritable file needs, so `--check` exits 1 wherever `main` did, and an
  up-to-date read-only checkout still passes.
- A read, removal, block strip or legacy move that fails for a refused link, a
  permission or a path type is listed as a failure of its own file, with the
  receipt and `--json` document still printed, instead of ending the run on a
  bare errno; it blocks no other removal (a refused Copilot cloud removal guard
  under `init` and a `.codex/skills` copy behind a link out of the project
  included). A refused `openspec/config.yaml` is skipped and reported, as the
  binary skips it, unless `--language` needs it.
- Under delivery `skills`, a kept edited command file is reported as kept (no
  claim of a sidecar), and it no longer counts as drift for `update --check` or
  `doctor`.
- A generated file that differs from the current render only in CRLF line
  endings or a BOM is unedited, not `preserved-modified`.
- The pre-opsx `openspec/AGENTS.md` (the released template, reached without a
  link) is detected, listed in `opsx.found` and `doctor`, and removed under the
  same explicit `--remove-opsx` consent as other leftovers.

Edit-aware leftover removal is a separate change (`edit-aware-leftover-cleanup`)
and is not part of this one.

## Capabilities

### New Capabilities

### Modified Capabilities

- `harness-workflows`: write containment, no cleanup after a failed setup (and
  the legacy-move requirements that gain its exception), the truthful kept-file
  receipt, CRLF/BOM equivalence.
- `workflow-profiles`: a delivery switch keeps an edited command file and does
  not count it as drift.
- `opsx-migration-detection`: the pre-opsx `openspec/AGENTS.md` leftover, and
  the root-level block sweep gaining the failed-run exception.

## Impact

- `apps/cli/src/core/managed-files.ts`, `apps/cli/src/commands/init.ts`,
  `apps/cli/src/commands/update.ts`, `apps/cli/src/commands/doctor.ts`,
  `apps/cli/src/harness/` (containment helper, leftover scan, content
  equivalence).
- Docs on the pages that own the facts: `docs/harness-integration.md`,
  `apps/docs/guide/harness-setup.md`, `apps/docs/reference/commands.md`,
  `apps/docs/reference/configuration.md`; and `.agents/shared.md` (then
  `mise run agents:sync`).
- No `--json` key is removed; a refused path and a kept command file are
  reported through the existing `failed` and outcome lists, `settings` is `null`
  when its write was refused, and `init --json` gains `config.skipped` only when
  `config.yaml` was skipped.
- The living legacy-roots requirement's "for a selected harness" is kept, and a
  new requirement states the one case beyond it: a root that needs no consent
  moves before generation for every harness, as the binary's
  `migrateLegacyToolDirs(projectPath)` moves it.

## Surfaces

- [x] interactive — init/update receipts, `update --check` exit code, doctor
      findings
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
