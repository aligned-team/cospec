# Proposal

## Why

The close-out audit of the OpenSpec 1.17.0 parity round found 13 docs
admonitions that never close (and one more whose title absorbed its first body
sentence, 14 sites fixed), six statements that no longer match the code, and two
decisions that live only in a scratch report. This change fixes the pages and
adds a test so a container cannot be left open again.

## What Changes

- `apps/docs/guide/workflow.md`, `concepts/blocking-changes.md`,
  `concepts/stores.md`, `concepts/types-and-artifacts.md`,
  `concepts/apply-and-archive.md`, `concepts/how-it-relates-to-openspec.md`,
  `reference/validation-rules.md` and `reference/commands.md`: every `:::`
  opener sits alone on its line with its title, and every closer sits alone on
  its line.
- `apps/docs/guide/harness-setup.md`: the Codex global prompts are read from
  `$CODEX_HOME/prompts` (default `~/.codex/prompts`).
- `apps/docs/reference/commands.md`: the `--json` sentence says what happens
  when OpenSpec answers in text or crashes; the `doctor` row lists the
  `gate-hooks` finding.
- `apps/docs/concepts/how-it-relates-to-openspec.md`: the old-release legacy
  copies bullet names every legacy root; the version-scoped list gains the
  1.16.0 scenario-step warning; `version --check` is recorded as cospec's own.
- The docs page that owns the OpenSpec pin and version range names
  `COSPEC_ALLOW_OPENSPEC_DRIFT=1`.
- `docs/release.md` and `.agents/shared.md` (then `CLAUDE.md` and `AGENTS.md`
  through `agents:sync`): the old-release tier of the leftover-cleanup
  differential test is a step of a pin bump.
- `apps/cli/test/unit/docs/admonition-containers.test.ts` (new) and its
  `FS_READERS` entry in `apps/cli/test/fixtures/test-scope.ts`: fail on an
  unclosed or malformed container under `apps/docs`.

## Impact

Readers of the docs site get containers that render and statements that match
1.17.0 behaviour. No CLI behaviour changes. The new test reads every Markdown
file under `apps/docs` and runs with the unit suite.
