# Proposal

## Why

`cospec schema which --json` with no schema name exits 1 with cospec's own "the
wrapped OpenSpec call `schema which --json` did not emit a single parseable JSON
document on stdout" error. The pinned OpenSpec 1.17.0 binary answers the same
argv with exit 1, nothing on stdout, and its own two stderr lines —
`Note: Schema commands are experimental and may change.` then
`Error: Schema name is required (or use --all to list all schemas)` — so a user
(or an agent reading stderr) is told cospec failed when the binary gave a plain,
actionable refusal.

The root cause is in the wrapped-call layer, not in `schema which`. A call that
asks the binary for `--json` and finds stdout is not one document was treated as
a wrapped-call violation, whichever caller made it. The only escapes were
per-caller special cases (`templates`' `textFailure` opt-in, a commander parse
rejection caught in `forwardCall`, `config`'s `refusedOnStderr`), so every other
caller whose binary action answers a failure in text inherited the wrapper
error. Auditing every caller that asks for `--json` (the table in `design.md`)
found it in `list`, `status`, `view`, `validate`, `apply`, `instructions`'s
source probe, `doctor`'s three calls, `workset open`'s pre-flight, root
selection's registry read and `store`'s post-conditions, as well as
`schema which`.

## What Changes

- One rule for every caller of the wrapped binary that asks for `--json`: when
  the binary answers a failure in text (a non-zero exit, nothing on stdout, a
  diagnostic on stderr), cospec relays the binary's reason, its bare `openspec`
  remedies spelled `cospec` through the allowlist, on the binary's stream with
  the binary's exit code (1), through one helper (`relayTextFailure`), instead
  of the wrapper error. `passthroughOpenspec` returns such a failure whatever
  post-condition its caller declared, `runOpenspecJson` throws it as
  `OpenspecTextFailure` for the typed and delegated callers, and `cli.ts` relays
  one no command handled. The per-command `textFailure` opt-in and `config`'s
  copy of the rule are removed. `__complete` stays silent on every failure,
  `doctor` reports the reason as a finding inside its own report, and `new`
  relays the wrapped call's text failure like the rest (its own refusals, and a
  refusal the binary answers with a document, are unchanged).
- A success that does not print one parseable document, a failure that printed
  anything on stdout that is not one document, an exit-0 abort and a failure
  that printed nothing on either stream still fail loudly as wrapped-call
  violations; an exit-0 failure envelope is still normalized to exit 1. A crash
  (a stack trace on stderr, exit 1, nothing on stdout) cannot be told from a
  refusal by those signals and is relayed as the binary printed it; the comment
  and `docs/architecture.md` that said otherwise are corrected.
- `status --json --change <id> --all` carries the binary's `status` diagnostic
  beside cospec's own `error` key.
- The living `openspec-read-passthroughs` requirement for `schema fork` and
  `schema init` is modified to say they are wired to the binary (scenario names
  unchanged, two scenarios added).
- Every caller has a row in `passthrough-text-failure-callers.test.ts`, the
  oracle rows in `passthrough-text-failure.test.ts` where the binary can be
  driven into a text failure, and a source guard keeps a raw spawn from asking
  for `--json`. The differences this change found and does not change are
  recorded in `design.md` and pinned with both exact outputs.
- `docs/architecture.md`, `apps/docs/reference/commands.md` and
  `.agents/shared.md` state the general rule.

## Capabilities

### New Capabilities

### Modified Capabilities

- `json-document-parity`: "Every --json failure is one document" gains the
  carve-out for a wrapped call the binary answers in text, relayed as that
  answer by every caller, the crash case, and `status`'s mutex document.
- `store-awareness`: "Template and schema inspection spawn in every resolved
  root" states the text-answered failure rule for `templates` and every `schema`
  subcommand, with `schema which --json` and no name as the regression.
- `openspec-read-passthroughs`: "Schema and template inspection are read-only
  passthroughs" says `schema fork` and `schema init` are wired to the binary,
  refused only for a canon type's name.

## Impact

- `apps/cli/src/core/openspec.ts` (`isTextFailure`, `rejectTextFailure`,
  `OpenspecTextFailure`, `runOpenspecJson`, `enforcePassthroughJson`,
  `passthroughOpenspec`), `core/forward-relay.ts` (`relayTextFailure`,
  `relayRespelled`), `cli.ts` (the relay of an unhandled `OpenspecTextFailure`),
  `core/passthrough-command.ts` and `commands/templates.ts` (`textFailure`
  removed), and the callers: `commands/status.ts`, `list.ts`, `view.ts`,
  `validate.ts`, `apply.ts`, `new.ts`, `instructions.ts`, `doctor.ts`,
  `workset.ts`, `store.ts` and `config.ts`.
- Tests: `apps/cli/test/unit/core/passthrough.test.ts`,
  `test/unit/core/json-callers.test.ts`, `test/unit/json-envelope.test.ts`,
  `test/unit/commands/commands.test.ts`, the contract files
  `passthrough-text-failure.test.ts` and `cli-surface.test.ts`, the integration
  files `passthrough-text-failure-callers.test.ts` and
  `doctor-relationship.test.ts`, and `test/fixtures/test-scope.ts`.
- Docs: `docs/architecture.md`, `apps/docs/reference/commands.md`,
  `.agents/shared.md` (then `mise run agents:sync`).
- `cli.ts` is on the CLI's boot path, so the hooks and PR CI run every suite for
  this change.
- No `--json` success document changes shape and no exit code changes; the one
  document change is `status`'s mutex failure gaining a key. No command-table or
  parity-registry change.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
