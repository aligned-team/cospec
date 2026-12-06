# Tasks

## 1. Failing tests first

- [x] 1.1 Add `apps/cli/test/contract/passthrough-text-failure.test.ts` with
      differential rows against the 1.17.0 oracle for `schema which --json` (no
      name; the catch-all path) and verify the rows fail on main with the
      wrapper error
- [x] 1.2 Add the sibling rows to the same file, one per passthrough command
      with a `--json` form, each on an argv the binary refuses, and verify each
      row names the binary's stdout, stderr and exit code (or the documented
      cospec-owned answer)
- [x] 1.3 Add the one-rule rows to `apps/cli/test/unit/core/passthrough.test.ts`
      (relay on non-zero exit + empty stdout + non-empty stderr; throw on exit 0
      empty, unparseable stdout on either exit, and a silent non-zero exit; a
      crash is relayed) and verify they fail before the change
- [x] 1.4 Add a row per caller in the design table to
      `apps/cli/test/integration/passthrough-text-failure-callers.test.ts`, and
      verify the rows fail on main

## 2. Fix the passthrough

- [x] 2.1 Make `enforcePassthroughJson` relay a failed call with empty stdout
      and non-empty stderr, remove the `textFailure` parameter and option from
      `core/openspec.ts`, `core/passthrough-command.ts` and
      `commands/templates.ts`, and verify with
      `apps/cli/test/unit/core/passthrough.test.ts`
- [x] 2.2 Audit every caller that asks the wrapped binary for `--json` (`list`,
      `status`, `view`, `validate`, `apply`, `new`, `instructions`, `store`,
      `config`, `complete`, `doctor`, `context`, `workset`, root selection), put
      the caller table in `design.md`, route each through the one helper
      (`relayTextFailure`, `rejectTextFailure`, `runOpenspecJson`, `cli.ts`'s
      relay), and verify with
      `apps/cli/test/integration/passthrough-text-failure-callers.test.ts`
- [x] 2.3 Keep `forwardCall`'s parse-rejection catch as the guard for a parse
      rejection a caller's own declared expectation rejects (design decision 4),
      with its doc comment saying so, verifying with
      `apps/cli/test/unit/core/forward-relay.test.ts`
- [x] 2.4 Confirm `templates --json` still relays its text failures, verifying
      with `apps/cli/test/contract/root-resolution.test.ts` rows 5.6 and 5.12
- [x] 2.5 Add `apps/cli/test/unit/core/json-callers.test.ts`, the guard that no
      raw spawn of the binary asks for `--json`
- [x] 2.6 Add the `status` key to the `--all` with `--change` failure document
      and a key-oracle row in `apps/cli/test/contract/cli-surface.test.ts`
- [x] 2.7 Make `workset open`'s pre-flight answer a text-failed list through the
      piped call, verifying with `apps/cli/test/unit/json-envelope.test.ts`
- [x] 2.8 Add the `archive`, `sync-specs`, `apply` (cospec change) and `new`
      rows to
      `apps/cli/test/integration/passthrough-text-failure-callers.test.ts`,
      route `new`'s wrapped call through `relayTextFailure` in
      `apps/cli/src/commands/new.ts`, and verify with that file

## 3. Docs and specs

- [x] 3.1 Replace the `textFailure` paragraph in `docs/architecture.md` and the
      "exceptions are where OpenSpec itself answers in text" paragraph in
      `apps/docs/reference/commands.md` with the general rule and the crash
      statement, and the `status` mutex document, verifying by reading both
      pages against `core/openspec.ts`
- [x] 3.2 Update the "Wrapped-call discipline" paragraph of `.agents/shared.md`,
      run `mise run agents:sync`, and verify with `mise run agents:check`
- [x] 3.3 Modify the `openspec-read-passthroughs` requirement for `schema fork`
      and `schema init` in this change's delta, keeping its scenario names
- [x] 3.4 Record the differences found and not changed in `design.md`, and pin
      them in section 3 of `passthrough-text-failure.test.ts` with exact stderr
- [x] 3.5 Take `doctor` out of the list of commands that relay a text failure in
      `docs/architecture.md` and `apps/docs/reference/commands.md` (it reports
      the reason as a finding), add `archive`, `sync-specs` and `new`, correct
      the `design.md` caller table, and align this change's spec delta and
      `proposal.md`, verifying with
      `apps/cli/test/integration/doctor-relationship.test.ts`
