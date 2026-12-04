# Proposal

## Why

The v0.12.0 release (run 45510000794) published six platform packages and the
GitHub release before a never-published package failed npm OIDC with
`ENEEDAUTH`. `cleanup` then trusted a stale `npm view`, deleted the published
immutable release and burned the tag. The documented resume path (re-dispatch)
cannot work, because a new dispatch computes the next version and `version`
refuses an existing tag.

## What Changes

- `.github/workflows/release.yml`: a `bump`-job preflight, run in the checkout
  the release builds and tags from and before anything is committed, requiring
  every package derived from `apps/cli/package.json` and
  `apps/cli/npm/*/package.json` to already exist on npm; it fails closed when a
  manifest cannot be read.
- `.github/workflows/release.yml`: a workflow-level `release` concurrency group
  (never cancelled) serializes release runs, so overlapping dispatches cannot
  compute the same tag or have one run's `cleanup` touch another's draft.
- `.github/workflows/release.yml`: the tag-exists state machine in `version`
  becomes a plain refusal that points at `gh run rerun <run-id> --failed`.
- `.github/workflows/release.yml`: `publish` gains a `release-state` step that
  skips notes, create and flip when the release is already published, so a rerun
  resumes at the npm publishes.
- `.github/workflows/release.yml`: `cleanup` deletes only draft releases
  (re-read by id, and a failed re-read fails the job); no npm check, no tag
  delete, no package list, no app token.
- `.github/workflows/release.yml`: stale comments corrected, including the "8
  per-package publishes" count and the resume claims.
- `docs/release.md`: jobs list, a new "Recovering a failed release" section, a
  rewritten "Adding a platform package", the trusted-publishing paragraph and
  the secrets row.

## Impact

- Jobs `version`, `bump`, `publish` and `cleanup`, and the workflow's
  concurrency, in the Release workflow.
- `cleanup` no longer needs the GitHub App token; `RELEASE_APP_PRIVATE_KEY` is
  still used by `bump` and `pin-flake`. No new secrets or required checks.
- No application source, specs or apps/docs pages change: no published page
  states a release-pipeline fact, and `docs/release.md` owns every changed fact.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [x] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
