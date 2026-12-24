# Design

## Context

`commands/sync-specs.ts` and `commands/archive.ts` hold the same expression for
"the schema declares specs". A legacy schema gives true, a cospec type reads
`TYPE_ARTIFACTS`, and every other schema gives false. "Every other" is the
unresolved case. `sync-specs` then returns before `validateChange`, the only
place that raises `meta/schema-unknown` and `meta/openspec-yaml`. `archive`
revalidates first, except under `--no-validate`.

## Goals / Non-Goals

**Goals:**

- An unresolved schema is never reported as a schema without specs.
- `sync-specs` refuses in the words `archive` and `validate` already use.

**Non-Goals:**

- Resolving `spec-driven` in the standalone binary (issue 141).
- Changing what `status` or `apply` say about a broken `schema.yaml`.

## Decisions

- One helper, `mayDeclareSpecs(schema)` in `core/rules/type-facts.ts`, used by
  both commands: false only for a cospec type whose artifacts lack `specs`. An
  unresolved schema then reaches archive's revalidation, which raises an ERROR
  for it. Rejected: an `unknown` branch in `sync-specs` with `status`'s
  `Unknown schema` text. It is a second wording and a new reason code, and it
  misses the unusable `.openspec.yaml` cases.
- `archive --no-validate` merges the deltas. Rejected: refusing. The binary
  archives the change, and the flag promises to skip validation findings.
- A broken `schema.yaml` stays merged. Rejected: refusing. Archive and the
  binary never read it for the merge, and `sync-specs` writes what archive
  writes and refuses what archive refuses.
- `sync-specs` gets its own `archive_validation_failed` diagnostic
  (`syncValidationFailed`): same code and message, a `fix` without
  `--no-validate`. The archive diagnostic and the remedy allowlist do not
  change.

## Risks / Trade-offs

- [A script that relied on exit 0 from `sync-specs` on an unresolved schema now
  gets 1] → intended: `validate` and `archive` already refuse that change.

## Operational surface

A local CLI. No bind address, container, secret or connection limit. No new
binary version or arch: the change is TypeScript shared by every build, and
OpenSpec stays pinned at 1.17.0.
