# Design

## Context

`core/instructions-render.ts` ports the 1.13.1 printer. The pinned 1.17.0
`printInstructionsText` also prints `instructions.warnings`, and its
`sanitizeInline` flattens C1 controls, line separators and bidirectional
controls, which the port did not.

For artifact instructions that list holds at most one entry, the unknown-key
message, which names no `openspec` command. `apply`, `status` and `validate`
already replace the binary's unknown-key sentence with cospec's decision;
`instructions` does not.

## Goals / Non-Goals

**Goals:**

- Text and `--json` agree, and match the binary wherever its sentence is right.

**Non-Goals:**

- `apply` instructions: `cospec apply` answers and already prints warnings.
- `instructions archive`: the binary prints no metadata warning there.

## Decisions

- One exported function in `core/change-metadata.ts` makes the decision for both
  `apply` and `instructions`. It drops the binary's sentence (the anchored
  `UPSTREAM_UNKNOWN_KEYS_RE`) and names the unknown keys read from the parsed
  file, so no key is ever decided from warning text.
- `instructions` applies it only when the change carries the legacy stamp,
  before the text/JSON split. Rejected: cospec's sentence always, which would
  change bytes where the two key sets already agree.
- Rejected: cutting `schemaVersion` out of the binary's sentence, which holds
  the user's own key names; and dropping the whole entry, which would lose a
  real unknown key.
- `sanitizeInline` moves to the leaf module `core/inline-text.ts` with the
  1.17.0 character class. The rules, the apply guidance and cospec's own
  unknown-key message use it; the message marks its key list as untrusted data,
  as the sentence it replaces does.
- The two metadata reads `instructions <artifact>` makes are quiet about the
  YAML library's warnings (`parseMetadataYaml` with `quiet`): that path relays
  the binary's stderr, which already holds them. Other commands relay it
  sometimes (a clear `apply`) or never, so their parse stays as it was and
  prints them. Parse errors still throw.

## Risks / Trade-offs

- [A later pin adds a warning naming an `openspec` command] ->
  `remedy-enumeration.test.ts` fails on the pin bump until it is classified.
- [A wrapped OpenSpec without `warnings`] -> the document is left untouched.

## Operational surface

A local CLI answer on stdout. No bind address, container, secret or connection
is involved, and no runtime, binary version or architecture changes.
