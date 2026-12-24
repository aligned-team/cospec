# Proposal

## Why

`cospec instructions <artifact>` drops the warnings that the pinned OpenSpec
binary prints in text mode, for example that the change's `.openspec.yaml` holds
an unknown key, so a reader of the text never learns the key is ignored (issue
#148). The text renderer is a port of an older printer and skips the document's
`warnings`; separately, `--json` today relays the binary's warning that cospec's
own legacy `schemaVersion` stamp is an unknown key.

## What Changes

- Text prints one `<warning>` block per entry of the document's `warnings`,
  where and as the binary does: after the opening tag, before a skipped or
  unmet-dependency block, escaped, on stdout.
- When the change carries the legacy `schemaVersion` stamp, the binary's
  unknown-key warning is replaced by cospec's own, which does not count the
  stamp, in text and `--json` alike. With no other unknown key, `warnings` is
  removed.
- Without that stamp the document is untouched, and text and `--json` are the
  binary's bytes.
- Rules, apply guidance and unknown key names are flattened to one line as
  1.17.0 flattens them, and cospec's unknown-key message marks the key list as
  untrusted data.
- `instructions <artifact>` reads `.openspec.yaml` without printing the YAML
  library's warnings, so the binary's relayed copy is the only one. Every other
  command prints them as before.

## Capabilities

### New Capabilities

### Modified Capabilities

- `change-metadata-keys`: `instructions` names an unknown key too, and never
  cospec's `schemaVersion` stamp.
- `openspec-read-passthroughs`: the text answer prints the document's warnings,
  and byte equality with the binary excludes a change carrying the legacy stamp.

## Impact

- `apps/cli/src/core/instructions-render.ts`, `core/change-metadata.ts`,
  `commands/instructions.ts`, and `commands/apply.ts` (shares the warning
  decision).
- `apps/cli/src/core/inline-text.ts`, `core/operation-inputs.ts`,
  `core/change.ts`.
- Tests: `apps/cli/test/contract/upstream-spellings.test.ts`,
  `test/contract/operation-guidance.test.ts`,
  `test/unit/core/change-metadata-keys.test.ts`,
  `test/unit/core/inline-text.test.ts`.
- Docs: `apps/docs/concepts/types-and-artifacts.md`,
  `apps/docs/reference/commands.md`, `apps/docs/reference/validation-rules.md`,
  `docs/architecture.md`.
- Exit codes are unchanged. `instructions --json` changes only for a change with
  the legacy stamp. The unknown-key message `status`, `validate`, `archive` and
  `apply` print gains the untrusted-data mark and the flattened key names.
  `instructions archive` is unchanged.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [x] agent-behavior — prompts, tools, model routing, or agent output shape
