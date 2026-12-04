# Tasks

## 1. Release workflow

- [x] 1.1 Add the npm-existence preflight to the `bump` job (after the CI gate,
      before any commit or tag, reading the manifests of `bump`'s own checkout,
      with the names captured in a checked assignment) and replace the
      tag-exists state machine in `version` with a refusal, and verify the
      preflight block run under `bash -e` against the real registry prints nine
      "exists on npm" lines and exits 0, and exits non-zero for a fake package,
      an unparseable manifest and a manifest with no name added under a temp
      copy of `apps/cli/npm/`
- [x] 1.2 Add the `release-state` step to `publish`, gate notes, create and flip
      on it, and fix the publish comments (nine packages, rerun wording), and
      verify the block prints `published=true` for `v0.12.1` and
      `published=false` for `v0.0.0-none`
- [x] 1.3 Rewrite `cleanup` to draft-only deletion with a rerun notice (the
      by-id re-read in a checked assignment), removing the app-token, npm-state,
      tag-delete and leave-in-place steps, and verify the draft selection
      returns no ids for `v0.12.1`, a failed re-read fails the block, and
      `release.yml` has no `npm view` in `cleanup`, no `|| true`, no tag-ref
      DELETE and no hard-coded `@aligned-team/cospec-` name
- [x] 1.4 Serialize release runs with a workflow-level `concurrency` group
      (`release`, `cancel-in-progress: false`) and verify actionlint accepts it
- [x] 1.5 Update the `release.yml` header comment (steps 1, 2, 5 and 6 and the
      concurrency note) and verify no "re-dispatch at the same version" claim
      remains in the file

## 2. Docs

- [x] 2.1 Update `docs/release.md` (jobs 1, 2, 5 and 6, the concurrency note,
      the new "Recovering a failed release" section, the trusted-publishing
      paragraph, the "Adding a platform package" rewrite and the secrets row)
      and verify `gh run rerun <run-id> --failed` is documented there with its
      re-run limits (original commit and workflow file, 30 days) and the abandon
      fallback, no "re-dispatching at the same version" claim remains, and no
      apps/docs page owns a changed fact

## 3. Gates

- [x] 3.1 Run actionlint on `release.yml`, `mise run format:check` and
      `mise run test:changed -- --staged unit` (table-shape stays green), and
      verify each exits 0. A Release dispatch is irreversible and can only run
      from main after merge, so the real-runner check is the next release. The
      archive commit follows this one.
