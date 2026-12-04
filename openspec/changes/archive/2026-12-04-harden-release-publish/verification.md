# Verification

## 1. Preflight refuses a never-published package [critical]

- [x] 1.1 @integration (agent) run the `bump` job's preflight step `run:` block, extracted verbatim from release.yml, under `bash -e` from the repo root against the real npm registry -> observed: run under bash 5.2 (ubuntu:24.04 container, as on the runner), nine "exists on npm" lines, exit=0
- [x] 1.2 @integration (agent) run the same block in a temp copy whose `apps/cli/npm/` gains `zz-fake/package.json` naming `@aligned-team/cospec-zz-fake-<random>` -> observed: `::error::@aligned-team/cospec-zz-fake-93817264 has never been published ... docs/release.md, "Adding a platform package".`, exit=1
- [x] 1.3 @integration (agent) run the same block in a temp copy whose `apps/cli/npm/` gains a platform manifest sorting last that is unparseable JSON, and another with `{}` (no name) -> observed: `jq: parse error: Invalid numeric literal`, exit=5; `jq: error ... a manifest has no name`, exit=5; the step fails before any registry check instead of passing on a partial list

## 2. Cleanup never deletes a published release or the tag [critical]

- [x] 2.1 @integration (agent) run the cleanup draft selection (`--jq`) read-only against aligned-team/cospec with `TAG=v0.12.1` -> observed: ids empty; releases/tags/v0.12.1 is draft=false immutable=true
- [x] 2.2 @unit (agent) grep the `cleanup` job and the whole of release.yml -> observed: all four greps match nothing (grep rc=1)
- [x] 2.3 @integration (agent) run the `cleanup` step `run:` block, extracted verbatim, under `bash -e` with a stub `gh` whose draft re-read fails, returns `true` and returns `false` -> observed: failed re-read exit=1 with no DELETE; `true` prints "Deleting draft release" and issues the DELETE, exit=0; `false` prints "is published; left in place", no DELETE, exit=0
- [x] 2.4 @unit (agent) parse release.yml and read the workflow-level `concurrency` -> observed: `{group: release, cancel-in-progress: false}`; actionlint exit 0

## 3. The resume path is re-running failed jobs

- [x] 3.1 @integration (agent) run the `release-state` block with `TAG=v0.12.1` and with `TAG=v0.0.0-none` -> observed: v0.12.1 published=true (release 463791651), v0.0.0-none published=false, both exit 0
- [x] 3.2 @unit (agent) grep release.yml and docs/release.md for "re-dispatch at the same version" and "re-dispatching at the same version" -> observed: zero matches in both files; `gh run rerun <run-id> --failed` documented in the "Recovering a failed release" section, with the re-run limits (original commit and workflow file, 30 days) and the abandon fallback stated
- [x] 3.3 @unit (agent) confirm docs/release.md carries the "Recovering a failed release" and "Adding a platform package" sections and no apps/docs page owns a changed fact -> observed: both sections present; apps/docs and .agents/shared.md unchanged (no user-facing fact changed)

## 4. Workflow and docs are well-formed

- [x] 4.1 @unit (agent) run `mise exec -- actionlint .github/workflows/release.yml` -> observed: exit 0, no output
- [x] 4.2 @unit (agent) run `mise run format:check` and `mise run test:changed -- --staged unit` -> observed: format clean; 1 test file reached, 29 pass, 0 fail

## 5. Runs in the real runner

- [~] 5.1 @runtime (human) the next Release dispatch on GitHub Actions `ubuntu-latest` after merge -> defer: a Release dispatch is irreversible and can only run post-merge from main; expect the preflight to log nine packages existing and the publish to succeed
