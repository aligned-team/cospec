# Verification

## 1. Preflight refuses a never-published package [critical]

- [ ] 1.1 @integration (agent) run the preflight step's `run:` block verbatim under `bash -e` from the repo root against the real npm registry -> all nine derived names print "exists on npm" and the block exits 0
- [ ] 1.2 @integration (agent) run the same block in a temp copy whose `apps/cli/npm/` gains `zz-fake/package.json` naming `@aligned-team/cospec-zz-fake-<random>` -> exit 1 and an `::error::` naming that package and docs/release.md "Adding a platform package"

## 2. Cleanup never deletes a published release or the tag [critical]

- [ ] 2.1 @integration (agent) run the cleanup draft selection (`--jq`) read-only against aligned-team/cospec with `TAG=v0.12.1` -> no ids (the published immutable release is not selected)
- [ ] 2.2 @unit (agent) grep the `cleanup` job and the whole of release.yml -> no `npm view` in `cleanup`, no tag-ref DELETE, no `|| true`, and no hard-coded `@aligned-team/cospec-` name

## 3. The resume path is re-running failed jobs

- [ ] 3.1 @integration (agent) run the `release-state` block with `TAG=v0.12.1` and with `TAG=v0.0.0-none` -> `published=true` for the first, `published=false` for the second
- [ ] 3.2 @unit (agent) grep release.yml and docs/release.md for "re-dispatch at the same version" and "re-dispatching at the same version" -> zero matches, and `gh run rerun <run-id> --failed` documented under "Recovering a failed release"
- [ ] 3.3 @unit (agent) confirm docs/release.md carries the "Recovering a failed release" and "Adding a platform package" sections and no apps/docs page owns a changed fact -> sections present, apps/docs unchanged

## 4. Workflow and docs are well-formed

- [ ] 4.1 @unit (agent) run `mise exec -- actionlint .github/workflows/release.yml` -> exit 0 and zero findings
- [ ] 4.2 @unit (agent) run `mise run format:check` and `mise run test:changed -- --staged unit` -> format clean and table-shape green

## 5. Runs in the real runner

- [~] 5.1 @runtime (human) the next Release dispatch on GitHub Actions `ubuntu-latest` after merge -> defer: a Release dispatch is irreversible and can only run post-merge from main; expect the preflight to log nine packages existing and the publish to succeed
