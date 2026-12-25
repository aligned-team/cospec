# Design

## Context

Both templates in `canon/github-copilot/` hold the bare install command, and
`harness/copilot-cloud.ts` returns them verbatim. This was a decision (the docs
say the install is unpinned so the file does not change on every release), and
issue #151 reverses it.

The feature shipped first in 0.10.0. Both templates are the same git blobs at
v0.10.0 and v1.0.0, and 0.10.0 already recorded the workflow's hash.

## Goals / Non-Goals

**Goals:**

- Pin both install commands to the running version.
- Move the pin on unedited files of every release, and keep edited files.

**Non-Goals:**

- The mise gate pin and the `npm install -g ...@latest` upgrade hint of
  `cospec version`, which have their own rules.
- The captures in `test/fixtures/upstream-init`: they are the OpenSpec binary's
  output.

## Decisions

- Both templates carry `{{COSPEC_VERSION}}`, filled by the content functions of
  `harness/copilot-cloud.ts`, which take the version as an argument defaulting
  to `COSPEC_VERSION`. A template without the token throws. The callers take the
  default. The one command change is the side-file rule below, in
  `commands/update.ts`.
- An unedited older file is told from an edited one by what cospec recorded when
  it wrote it: the manifest hash for the workflow, `metadata.contentHash` for
  the agent file. No table of old texts is needed. Rejected: comparing with the
  version blanked, or accepting any text some version would render. Both would
  overwrite a version a person set by hand.
- The exact version, not a range or a dist-tag. Those still move without a
  commit.
- Read the number at run time. Rejected: stamping the templates in
  `set-version`, two more places to drift for the same output.
- Pin the agent file too. The hosted agent runs its command when `cospec` is
  missing.
- A workflow that is not cospec's gets no manifest record, and its side file is
  plain text that now differs per version. `update` would take its own older
  side file for a person's and stop refreshing it. So the workflow's side file
  is also cospec's when it is the unpinned text of 0.10.0 to 1.0.0, or the text
  of the version the manifest's `cospecVersion` names. Rejected: any version in
  the install line, which would overwrite a version set by hand; a new manifest
  key for side files, for a file cospec rewrites on every run.
- The header rule of `keep-edited-headers` needs no new entry: the version is in
  the body, and `generatedBy` and `contentHash` are not compared.

## Operational surface

The workflow runs on GitHub's `ubuntu-latest` runner with `contents: read` and
no secrets. The only change there is the version `npm install` resolves. No new
binary, architecture or permission for the job.

## Risks / Trade-offs

- A version npm lacks: the release publishes the GitHub release a few minutes
  before npm, and a source build after a failed release names a number never
  published. The install then fails visibly. Accepted.
- Each release now changes a file under `.github/workflows`, so a bot that
  pushes `cospec update` needs permission to change workflows. The docs say so.
- A version set by hand to exactly the release that then runs `update` is still
  reported as an edit, although the file then names the right version. The
  workflow is reported once: that run records cospec's text in the manifest, so
  the next run says unchanged and later updates move the version. The agent file
  is reported on every run, and `update --check` keeps exiting 1, until its
  `.cospec-new` is taken or `--force` is used. Its record is the `contentHash`
  inside the file, which a hand edit does not move. Accepted: taking a body
  equal to canon as unedited would change `writeManaged` for every managed file.
  The docs say to let `update` move the version.
- The foreign workflow's side file is left and named when a run moved
  `cospecVersion` without rewriting it (an opt-out, then an opt-in at a later
  version), as for any plain-text side file. Deleting it brings the new one.
