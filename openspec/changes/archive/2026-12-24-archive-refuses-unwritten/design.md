# Design

## Context

Archive's revalidation runs non-strict, where `change/artifact-missing` and
`verification/missing` are INFO. The tasks gate reads an absent `tasks.md` as
zero tasks. `archive.ts` asks `enforcedApplyRequires` only whether the ledger is
enforced. `apply.ts` computes the missing set inline, and `status.ts` and
`list.ts` compute it again without `skip_specs`.

## Goals / Non-Goals

**Goals:** archive refuses what was never written, from the same set `apply`
computes; a complete change never gets a new refusal.

**Non-Goals:** any change to the two hard gates, to what `sync-specs` does, or
to what a change without a cospec stamp or on a schema cospec does not type
does.

## Decisions

### D1: one function for the required set

`missingRequiredArtifacts(change, skipSpecs)` sits beside `missingArtifacts` in
`commands/apply.ts`. It applies the type's matrix at the stamped version and
skip-specs from the flag or `skip_specs: true`. `apply`, `archive`, `status` and
`list` call it. No second list; file names come from `ARTIFACT_GENERATES`.

### D2: when the gate runs

The schema is a cospec type, the change carries a valid stamp
(`x-cospec-schema-version` or legacy `schemaVersion`), and `--force-incomplete`
was not passed. A malformed stamp reads as absent, as everywhere else;
revalidation refuses it.

It refuses when anything other than `verification` is missing, and then names
every missing file, the ledger included. When only the ledger is missing,
`archive/verification-incomplete` answers with its own words.

### D3: order of refusals

Root confinement, name, lookup, namespace folder, revalidation, **missing
artifacts**, tasks, verification ledger, archive slot, scenario preservation.

- After revalidation, as in `apply`: what is written must be right first.
- Before the tasks gate: with no `tasks.md` that gate passes on zero tasks.
- Before the ledger gate: an unwritten `feat` gets one refusal naming all its
  files, not two in turn.

So a change with a missing artifact and an open task is reported as missing the
artifact, where the binary would report the task.

### D4: what lifts it

`--force-incomplete` lifts this gate and the tasks gate, never the two hard
gates. `--yes` lifts nothing. `--no-validate` skips revalidation only; its
banner names the gate.

The ledger gate takes no force, so while it would refuse, neither this refusal
nor the tasks gate's offers `--force-incomplete`; both say the flag does not
lift `verification.md`. Re-running with the flag would only be refused again.

### D5: the document

The shared `refuse`, so the keys are those of every other refusal. Reason
`missing-artifacts` is the word `apply --json` uses. The code
`archive_artifacts_missing` is cospec's own, since the binary archives such a
change. The files are named in `message`. No new exit code.

### D6: `sync-specs` does not run the gate

It archives nothing, as for the tasks gate and the ledger gate. A half-written
change can have its specs merged, and `archive` still refuses it afterwards.

## Operational surface

A local CLI change: no bind address, container, secret, connection limit or new
binary. The refusal is exit 1 with the lines on stderr, naming each file, the
`cospec instructions` command for the first and `--force-incomplete`, or, while
the ledger gate would refuse, that the flag does not lift `verification.md`. The
text view of `status` marks skipped specs `[~]`. A store-selected root adds
`--store <id>` to that command, on stderr and in the document's `fix`.

## Risks / Trade-offs

A caller that archived half-written typed changes now gets exit 1. The refusal
names the files and `--force-incomplete`.

Rejected: raising `change/artifact-missing` to ERROR. `--no-validate` would skip
it, `--force-incomplete` could not lift it, `sync-specs` would refuse too, and
unstamped changes would be caught.
