# Proposal

## Why

cospec promises to be a drop-in replacement for OpenSpec, but it pins
`@fission-ai/openspec` at 1.15.0 while upstream has shipped 1.16.0, 1.16.1 and
1.17.0. Someone who moves from OpenSpec 1.17 to cospec would get validation
verdicts and leftover cleanup that differ from the binary they left, and
cospec's contract suite would keep checking parity against a release they no
longer run.

A bare move of the pin turns 59 tests red, and each one is a fact cospec must
own before the pin moves. 53 upstream-init captures and 51 `ported:` stamps name
the old version. Two new `update` lines name a bare `openspec` command. The
binary gains a scenario-step WARNING that cospec relays but does not yet test or
teach. Cline and Qwen get legacy command paths. A requirement header inside an
HTML comment is no longer an orphan. Each of these is either a parity gate (the
orphan rule changes what `validate --strict` and `archive` accept) or a fixture
that has to come from the new binary. So the pin and these facts land together,
and the rest of the 1.17.0 round builds on that pin.

## What Changes

- **Pin move to 1.17.0.** `@fission-ai/openspec` moves to 1.17.0 in
  `apps/cli/package.json`, `mise.toml` and `mise.lock` (through
  `mise run lock`), `bun.lock`, and `PINNED_OPENSPEC_VERSION`. The vendored
  embedded bundle and `apps/cli/THIRD-PARTY-LICENSES.md` are regenerated with
  `mise run vendor:openspec`. The accepted range stays `>=1.0.0 <2.0.0`, and
  `parity-pending.yaml` stays `[]`. The 1.17.0 dist adds no command, flag, tool
  id or workflow, so reachability needs no new entry. The glob dependencies the
  pin resolves are unchanged.
- **Fixtures and provenance from the new binary.** The 53
  `apps/cli/test/fixtures/upstream-init/<id>.json` captures are re-taken from
  the 1.17.0 binary. Only the version, `generatedBy` and hashes change. Each of
  the 51 `ported:` entries in `canon/workflows/harness.yaml` is re-diffed
  against its 1.17.0 template and restamped `pin: 1.17.0`. The dist has no
  template change, so no passage text changes.
- **Two new `update` remedy lines classified.** `core/update.js`'s
  `Run "openspec update --force" to remove them.` and
  `core/command-surface.js`'s
  `Switch now: openspec config set delivery skills && openspec update` are
  printed only by upstream's `update`, which cospec never spawns. Each is listed
  in `remedy-sources.ts` as never relayed, with no `remedies.ts` entry.
- **Scenario-step WARNING relayed and taught.** The 1.17.0 binary warns when a
  `#### Scenario:` block in an ADDED or MODIFIED requirement, or in a living
  spec, has no WHEN/GIVEN step or no THEN step. `--strict` fails on it, while
  plain validate and archive do not. cospec already relays the warning on every
  delegated lane, and this change adds contract rows that prove it. The binary's
  new instruction line is ported into `canon/artifacts/specs/meta.yaml` with
  cospec's spelling, and the built-in `spec-driven` schema's copy gets a
  `SCHEMA_LINES` entry, so `cospec instructions specs` never prints a bare
  `openspec validate`. Validation-parity row 14.1's fixture gets real scenario
  steps, so it keeps testing the fenced comment opener and nothing else. No new
  native rule ID.
- **Cline and Qwen legacy command paths.** The `cline` and `qwen`
  `HARNESS_TABLE` rows gain upstream's pre-opsx paths
  `.clinerules/openspec-{proposal,apply,archive}.md` and
  `.qwen/commands/openspec-{proposal,apply,archive}.md`, so the leftover scan,
  `doctor` and `init --remove-opsx` find them.
- **A commented-out requirement is not an orphan.**
  `deltas/orphaned-requirement` matches the requirement header with HTML
  comments masked, as the 1.17.0 binary's `findOrphanedRequirements` does, while
  `## ` section boundaries stay verbatim. A requirement written inside
  `<!-- … -->` above the first section no longer warns, and `validate --strict`
  and `archive` accept it, as the binary does. The rule joins
  `deltas/dropped-text` in `BINARY_COMMENT_RULES`. This is only the comment half
  of upstream #2207. The ERROR and archive refusal for a requirement under an
  unrecognized `## … Requirements` section belong to `spec-parsing-1-17`.
- **No 2.0 notice (decision 1).** cospec does not print upstream's "command
  files go away in OpenSpec 2.0" notice. A second `exceptions.yaml` entry
  records that (`update`'s `command-deprecation-notice` surface), the
  reachability test expects exactly the two entries, and
  `apps/docs/concepts/how-it-relates-to-openspec.md` gains a paragraph that
  explains why and links upstream issue #2022.
- **Node floor (decision 3).** `apps/cli/package.json` `engines.node` moves from
  `>=18` to `>=22.12.0`, the floor the wrapped package declares from 1.17.0 on.
  npm installs that package as a runtime dependency of `@aligned-team/cospec`. A
  test ties cospec's floor to the wrapped package's `engines.node` and to the
  tests-only `mise.toml` Node pin. README, `apps/cli/README.md` and the docs
  installation page say that npm installs need Node 22.12+, while the standalone
  binary, mise and Nix need no Node.
- **Pin facts everywhere.** The pin-owning docs pages, `docs/`, the READMEs,
  `.agents/shared.md` (through `mise run agents:sync`), and stale pin comments
  (`core/root.ts`'s header, `remedy-sources.ts`'s header) name 1.17.0.
  shared.md's dependency rule names `PINNED_OPENSPEC_VERSION`, the constant that
  exists. It currently says `EXPECTED_OPENSPEC_VERSION`.

Out of scope, owned by later changes of this round: fence, heading and config
parsing (`spec-parsing-1-17`), the no-root store suggestion
(`store-suggestion`), zsh `ZDOTDIR` (`zsh-zdotdir`), the installer and
`OPENSPEC_NO_UPDATE_CHECK` (`installer-and-update-check`), write safety
(`harness-write-safety`), and edit-aware leftover cleanup
(`edit-aware-leftover-cleanup`).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `embedded-openspec`: the pin requirement is renamed to 1.17.0 and restated
  (`PINNED_OPENSPEC_VERSION`, the upstream-init captures, the two classified
  `update` lines). The glob requirement drops its 1.15.0-only wording, and a new
  requirement ties `engines.node` to the wrapped package's floor.
- `version-report`: the plain report names embedded OpenSpec 1.17.0.
- `harness-workflows`: the port ledger names the current pin, 1.17.0.
- `opsx-migration-detection`: Cline's and Qwen's pre-opsx command files are
  found as leftovers.
- `openspec-list-validate-extensions`: the scenario-step WARNING is relayed,
  fails `--strict` only, and is taught by the specs instruction with cospec's
  spelling.
- `spec-parsing-and-discovery`: a requirement header inside an HTML comment is
  not an orphan.
- `archive-integrity`: the findings that apply the binary's own comment rule
  (`deltas/dropped-text`, `deltas/orphaned-requirement`) are named as the
  exception to the verbatim-view rule.
- `cli-option-contract`: `exceptions.yaml` holds two entries, `update`'s
  self-upgrade offer and its 2.0 command-deprecation notice.

## Impact

- `apps/cli/package.json` (dependency pin, `engines.node`), `mise.toml`,
  `mise.lock`, `bun.lock`, `apps/cli/src/core/openspec.ts`
  (`PINNED_OPENSPEC_VERSION`), `apps/cli/src/vendor/openspec.bundle.js.tpl`,
  `apps/cli/THIRD-PARTY-LICENSES.md`.
- `apps/cli/test/fixtures/upstream-init/*.json` (53 captures re-taken),
  `apps/cli/src/canon/workflows/harness.yaml` (51 stamps),
  `apps/cli/test/unit/canon-render.test.ts` (`PINNED`).
- `apps/cli/src/core/remedies.ts` (`SCHEMA_LINES`),
  `apps/cli/test/contract/support/remedy-sources.ts`.
- `apps/cli/src/canon/artifacts/specs/meta.yaml` and everything
  `mise run generate` composes from it (`openspec/schemas/**`), plus the schema
  goldens under `apps/cli/test/unit/schemas/golden/`.
- `apps/cli/src/core/deltas.ts` (orphan header match),
  `apps/cli/src/core/rules/views.ts` (`BINARY_COMMENT_RULES`).
- `apps/cli/src/harness/adapters.ts` (`cline`, `qwen` `legacyCommandPaths`).
- `apps/cli/src/canon/parity/exceptions.yaml`,
  `apps/cli/test/contract/reachability.test.ts`.
- Tests: `validation-parity.test.ts` (14.1 fixture, new scenario-step rows),
  `parsers/deltas.test.ts`, `rules/views.test.ts`, the legacy-command-sweep
  integration test, and a new engines-floor test.
- Docs: `apps/docs/concepts/how-it-relates-to-openspec.md` (pin, 2.0 paragraph),
  `apps/docs/guide/installation.md`, `apps/docs/guide/harness-setup.md`,
  `apps/docs/reference/validation-rules.md`, `docs/validation.md`,
  `docs/architecture.md`, `docs/harness-integration.md`, `docs/stores.md`,
  `docs/bench.md`, `README.md`, `apps/cli/README.md`,
  `.github/ISSUE_TEMPLATE/bug_report.yml` (placeholder), `.agents/shared.md` and
  the synced `CLAUDE.md`/`AGENTS.md`.
- Behaviour changes users can see: a scenario with no WHEN/GIVEN or THEN step
  now fails `cospec validate --strict` (as it fails `openspec validate --strict`
  at 1.17.0). A commented-out requirement above a delta's first section no
  longer warns. `npm i -g @aligned-team/cospec` declares Node 22.12+. No
  `--json` key is removed or changed. This repo's own tree trips neither
  validation change (0 of 1,167 living scenarios lack a step).

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [x] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [x] agent-behavior — prompts, tools, model routing, or agent output shape
