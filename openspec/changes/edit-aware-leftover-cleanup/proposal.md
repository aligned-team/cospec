# Proposal

## Why

`cospec init --remove-opsx` deletes every file whose shape says OpenSpec wrote
it, so a skill or command the user edited after OpenSpec generated it is deleted
with the rest, and the receipt can only warn "back up any custom content before
proceeding". OpenSpec 1.17.0 ships a table of fingerprints of every file its
releases generated (0.12.0 to 1.16.1) and only removes what is byte-for-byte
unedited, so cospec now has the evidence to make the same distinction. The same
table also exposes leftovers today's scan misses: released files at paths no
scan reads (`.kimi/skills`, `.windsurf/`) and released files whose frontmatter
today's provenance check does not recognise (such as 1.x
`.opencode/command/opsx-*.md` and `.codex/prompts/opsx-*.md`).

## What Changes

- Vendor OpenSpec 1.17.0's released-output fingerprint table and path list
  verbatim as a generated module, refreshed by `mise run vendor:openspec`, with
  drift tests that fail a pin bump until it is refreshed, and a test proving the
  pinned release's own output is recognised.
- `--remove-opsx` (or `--yes` for project files) deletes a leftover only when,
  read again at delete time, its bytes are, after OpenSpec's own normalisation
  (one BOM, CRLF, the `generatedBy` version), a file a release generated, at a
  path a release wrote it to. A pre-opsx command also needs its OpenSpec
  markers. Edited, copied or changed-mid-run leftovers are kept and listed with
  their reason; the user deletes them by hand. No flag deletes them.
- A root config file's OpenSpec block is stripped only when the block is one a
  release wrote; `openspec/AGENTS.md` and Codex global prompts are removed only
  when unedited; the shared-root `.openspec-target` marker only when it holds
  one of the six shared-root tool ids and none of its skills is left.
- Released paths no scan reads today become leftover locations, and released
  files today's provenance check misses become listed and removable under the
  same consent.
- `cospec doctor` splits `opsx-leftover` (exactly what `--remove-opsx` would
  delete) from a new `opsx-leftover-kept` WARNING (what it would keep, with the
  hand remedy); an inline-marker block moves to the new check.
- `cospec init --json` gains additive `opsx.removable`, `opsx.kept` (with
  `reason`) and `opsx.deleted`; nothing existing is removed or changes meaning.
- One module deletes another tool's files, deciding from bytes it reads itself
  through a no-follow handle; a static test holds that.
- No interactive removal prompt is added; the three docs lines claiming one are
  corrected. The binary removes a file at a pre-opsx legacy name (Cline's and
  Qwen's exact names among them) without a marker; cospec requires the marker
  and an unedited fingerprint, recorded in the docs and the spec.

## Capabilities

### New Capabilities

### Modified Capabilities

- `opsx-migration-detection`: removal becomes edit-aware and table-backed; new
  leftover locations; doctor split; additive `init --json` keys.
- `harness-workflows`: `init`'s legacy-move line counts only copies still on
  disk after `--remove-opsx`.

## Impact

- New: `apps/cli/src/harness/released-fingerprints.ts` (generated),
  `released-fingerprints-pinned.ts` (generated, empty at 1.17.0),
  `released-output.ts`, `leftover-classify.ts`, `leftover-remove.ts`,
  `global-prompts.ts` (`findGlobalPromptLeftovers` and `OPENSPEC_COMMAND_IDS`,
  moved out of `init.ts` so the deleter and the classifier share them),
  `legacy-move-files.ts` (`legacyMoveFiles`, moved out of `legacy-skills.ts`,
  and `legacyMoveDestinations`, which the classifier asks); the table generator
  under `scripts/mise-tasks/vendor/`.
- Changed: `commands/init.ts` (scan, receipt, `--json`), `commands/doctor.ts`
  (`checkOpsx`), `harness/legacy-skills.ts` (normaliser moved out, `moveOne`'s
  drop routed to the deleter, the `preserved-linked` outcome),
  `harness/legacy-config-blocks.ts` (strip routed to the deleter;
  `configFileNames`, the names of one root config file and its hard links,
  shared by the classifier and the strip), `harness/home-root.ts` (its
  `OPENSPEC_SKILL_DIRS` import), `harness/scan-walk.ts` (`ScanReads` and
  `recordRead`: what the scan cannot read, sorted by what today's scan did),
  `core/command-table.ts` (the `--remove-opsx` help text), `core/errno.ts`
  (`IsolatedFailure`), `bunfig.toml` and `hk.pkl` (formatter-ignore entries for
  the byte-exact fixture trees), `scripts/mise-tasks/vendor/openspec`,
  `third-party-notices.ts`, `apps/cli/THIRD-PARTY-LICENSES.md`.
- Tests: new unit, contract and integration files (see tasks); about fifteen
  existing test files move from synthetic to real release bytes.
- Docs: `apps/docs/guide/harness-setup.md`, `apps/docs/reference/commands.md`,
  `apps/docs/concepts/how-it-relates-to-openspec.md`,
  `docs/harness-integration.md`, `docs/architecture.md`, `docs/release.md`,
  `.agents/shared.md`.
- Behaviour visible to users: an edited leftover that `--remove-opsx` deleted
  before is now kept and listed. `doctor`'s inline-marker finding changes check
  id (`opsx-leftover` → `opsx-leftover-kept`), and its leftover findings are
  listed in path order. A legacy copy beside a link to the same bytes is kept
  and reported as such (`migration` outcome `preserved-linked` where it was
  `removed`; `update --check` no longer counts it). The `--json` change is
  additive.
- No change to the wrapped binary, the accepted range or the pin.

## Surfaces

- [x] interactive — `cospec init` receipt and `--json` `opsx` keys,
      `cospec doctor` findings
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [x] integration — OpenSpec's released-output fingerprint table and its
      normalisation, vendored from the pinned package
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
