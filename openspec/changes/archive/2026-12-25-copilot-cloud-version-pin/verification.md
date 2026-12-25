# Verification

## 1. The cloud files install the version that wrote them [critical]

- [x] 1.1 @regression (agent) `init-copilot-cloud.test.ts` row: `init --copilot-cloud` writes both files; run before and after the fix -> on the unfixed code the row failed; on the fix `init-copilot-cloud.test.ts` is 36 pass, 0 fail, the row included
- [x] 1.2 @runtime (agent) run the generated workflow's install and verify commands with a private npm prefix -> `npm install -g @aligned-team/cospec@1.0.0` with a private prefix exit 0, installed package.json 1.0.0, `cospec --version` from that prefix printed `1.0.0`

## 2. update moves the pin and keeps edits [critical]

- [x] 2.1 @regression (agent) `update-copilot-cloud.test.ts` row over both files as releases 0.10.0 to 1.0.0 wrote them; run before and after -> on the unfixed code the workflow was `unchanged` (failed); on the fix `update-copilot-cloud.test.ts` is 18 pass, 0 fail: both `updated`, no `.cospec-new`, next run `everything up to date`
- [x] 2.2 @integration (agent) same file: `update --check`, `update --dry-run` and `doctor` on the old files -> on the fix `--check` exit 1 naming both, `--dry-run` lists both as `update`, `doctor` says both are out of date with canon, bytes unchanged (same file, 18 pass)
- [x] 2.3 @integration (agent) same file: version changed by hand, then `update` and an opt-out -> on the fix both `preserved-modified`, file kept, sidecar names the running version, opt-out leaves both (same file, 18 pass)
- [x] 2.4 @integration (agent) same file: version set by hand to the running release, then `update` twice, `--check`, and the agent sidecar moved over -> both `preserved-modified`, then the workflow `unchanged` and recorded, the agent file `preserved-modified`, `--check` exit 1 naming only the agent file, exit 0 after the move (same file, 18 pass, 0 fail)
- [x] 2.5 @regression (agent) same file: the side file beside a foreign workflow, as 1.0.0 and as an earlier pinned version wrote it, then hand-changed; run before and after the side-file fix -> before: `sidecarKept: true` on the 1.0.0 text (failed); after: both replaced, the hand-changed one left and named (same file, 18 pass, 0 fail)
- [x] 2.6 @manual (agent) scratch projects initialized by the published 0.10.0, 0.11.2, 0.12.1 and 1.0.0 binaries, then this source's `update --check`, `update`, `update --check` -> each: both files `updated`, nothing `preserved`, both then name `@1.0.0`, second `--check` exit 0
- [x] 2.7 @manual (agent) files written by a source copy at 1.0.1 (in no release table), then a 1.0.2 copy's `update` and opt-out; files of 1.0.0 and 1.0.1 with the version, the header, or both changed by hand -> 1.0.1 files both `updated` to `@1.0.2` and both `removed` on opt-out; all six hand-changed cases `preserved-modified`, bytes unchanged, both side files written
- [x] 2.8 @integration (agent) `released-headers.test.ts` (the header did not change, so the table is not regenerated) and `edited-header.test.ts` -> 62 pass, 0 fail and 23 pass, 0 fail
- [x] 2.9 @regression (agent) `copilot-cloud.test.ts` unit row: a manifest that names no version adds no hash of its own; run before and after -> before: a second hash, of the install with an empty version (34 pass, 1 fail); after: 35 pass, 0 fail

## 3. The user-visible path

- [x] 3.1 @manual (agent) scratch project initialized by the published 1.0.0 binary, then this source's `update --check`, `update` and `update --check` -> first `--check` listed both files `updated`, exit 1; `update` exit 0; second `--check` `no drift`, exit 0; both files then name `@1.0.0`
- [x] 3.2 @integration (agent) `pack-standalone.test.ts` workflow row against the compiled binary -> the row alone with `-t`: failed before the fix (no version in the workflow), 1 pass, 0 fail after

## 4. Docs

- [x] 4.1 @manual (agent) read the Copilot section of `apps/docs/guide/harness-setup.md` against the generated files -> it says the files pin the version, how `update` moves it and that a hand change is an edit -> read against a scratch `init --copilot-cloud` from this source: both files name `@1.0.0` as the section says, and the section states the version move, the hand edit with `.cospec-new` and the workflow permission; `mise run format:check` and `mise run docs:build` exit 0
- [x] 4.2 @manual (agent) read the side-file and version-bump paragraphs of `docs/harness-integration.md`, and the side-file list in `apps/docs/reference/configuration.md`, against `update.ts` and `copilot-cloud.ts` -> both name the text to write, the manifest's hash and, for the setup workflow, the unpinned and manifest-version texts, as `update.ts` matches them; `harness-integration.md` also says the agent file's body and `contentHash` move on a version bump
