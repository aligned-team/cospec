# Proposal

## Why

The two opt-in GitHub Copilot cloud-agent files install cospec with
`npm install -g @aligned-team/cospec`, with no version (issue #151). A hosted
agent therefore runs whatever npm serves that day, a new major release included,
although nothing in the repository changed.

## What Changes

- The setup workflow and the agent file name the exact version of the cospec
  that wrote them: `npm install -g @aligned-team/cospec@<version>`, the value
  `cospec version` prints.
- `cospec update` moves that version in a file nobody edited, files written by
  any release from 0.10.0 to 1.0.0 included. `update --check` and
  `cospec doctor` count an older or missing version as drift.
- A version changed by hand is an edit: the file is kept and the new text is
  written beside it as `<path>.cospec-new`.
- The `.cospec-new` beside a setup workflow that is not cospec's still follows
  the version after an upgrade.

## Capabilities

### New Capabilities

### Modified Capabilities

- `copilot-cloud-agent`: the cloud files pin the cospec version, so a version
  bump now rewrites both files and no longer only the agent file.
- `harness-workflows`: the setup workflow's side file is also cospec's when it
  holds the text an earlier release or the manifest's version wrote.

## Impact

- `apps/cli/src/canon/github-copilot/` (both templates),
  `apps/cli/src/harness/copilot-cloud.ts` and `apps/cli/src/commands/update.ts`
  (the side-file rule).
- Tests: the Copilot cloud unit and integration files, and the workflow row of
  `test/integration/pack-standalone.test.ts`.
- Docs: `apps/docs/guide/harness-setup.md`,
  `apps/docs/reference/configuration.md` (the side-file rule) and
  `docs/harness-integration.md`.
- No JSON key, outcome name or exit code changes. After an upgrade an unedited
  project also lists the workflow as `updated`.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [x] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
