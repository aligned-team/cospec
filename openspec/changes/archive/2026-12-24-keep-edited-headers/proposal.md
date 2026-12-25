# Proposal

## Why

`cospec update` silently replaces an edited header of a generated skill or
command file (issue #145). `metadata.contentHash` covers the body only, and
every path that asks "did the user edit this" compares only that hash. So a
changed `description` or an added `allowed-tools` line is reported as `updated`,
exit 0, and lost, and the same edit is deleted by a delivery change, the orphan
sweep, the `.codex/skills` migration and the Copilot cloud opt-out. The same run
also overwrites a `.cospec-new` side file that someone has started to merge by
hand.

## What Changes

- An edited header is treated as an edited body is today: the file is kept and
  reported, the new text is offered beside it, `--force` replaces it, and a
  removal leaves it in place.
- A generated Markdown file is unedited when its body matches `contentHash` and
  its header, with the `generatedBy` and `contentHash` values blanked, is one
  this version, or the release named in `generatedBy`, wrote for that file (a
  skill, or a command or agent file in that folder). CRLF and a BOM are ignored,
  as for the body.
- A committed table holds the headers of every published release, generated from
  the published packages by a new task, `mise run vendor:released-headers`.
- A side file is replaced only when cospec wrote its text. Any other text is
  left alone and named. `--json` gains `files[].sidecarKept`, and a plan gains
  the note `cospec_sidecar_kept`.
- The generated skill and command text does not change, header included. No exit
  code of an unedited project changes.

## Capabilities

### New Capabilities

### Modified Capabilities

- `harness-workflows`: what counts as edited includes the header, and a side
  file cospec did not write is left alone.
- `copilot-cloud-agent`: the agent file is removed only when its body and header
  are unedited.

## Impact

- `apps/cli/src/core/managed-files.ts`, `commands/update.ts`,
  `commands/init.ts`, `harness/legacy-skills.ts`, `harness/released-headers.ts`
  (new, generated).
- `scripts/mise-tasks/vendor/released-headers.ts` (new) and its `mise.toml`
  task.
- Tests: `test/integration/edited-header.test.ts` and
  `test/unit/harness/released-headers.test.ts` (new), a text fixture, and
  existing tests that plant a made-up header.
- Docs: `apps/docs/guide/harness-setup.md`,
  `apps/docs/reference/configuration.md`, `apps/docs/reference/commands.md`,
  `docs/harness-integration.md`, `docs/architecture.md`, `.agents/shared.md`.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
