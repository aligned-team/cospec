# Proposal

## Why

On macOS, Bun can answer the real path of a file with more than one hard link
with another of its names: the one the kernel cached last. It happens only while
the machine is busy with file-system work, and asking again gives the right
name. cospec compares real paths to decide what is inside the project, what is
the same file, and where a link leads. So a hard link in the project to a file
elsewhere was judged outside at random (a `CLAUDE.md` block went unfound), and a
link to an outside file with a hard link in the project could be judged inside.
The ports of the binary's checks, which runs under Node and never does this,
answered differently from it.

## What Changes

- One helper, `realPathByName` (`apps/cli/src/core/real-path.ts`), takes every
  real path of something that may be a file. It asks the runtime first, with the
  call the site made before, and keeps that answer unless it is shown wrong. On
  every system but macOS, and for a file with one link or a directory, the
  answer is returned as it is. For a file with more than one link on macOS, the
  links on the way are followed by hand to the folder the path leads into, a
  relative link's text walked one name at a time as the kernel walks it; the
  answer is right when it names, in that folder, the entry on disk the path's
  last name opens, and is otherwise replaced by that folder's real path joined
  with the entry's name as it is on disk. The entry is found by name, by
  JavaScript's folding, or, for a folding the volume does and JavaScript does
  not (`ß` for `SS`), as the one entry that is the file. Where no entry is found
  (a folder that cannot be listed or holds over 1024 entries, or two links of
  the file in one folder), an answer naming the file itself there is kept beyond
  ASCII, and any other is replaced by the name as the path spells it. A refusal
  is the runtime's own, and the check is total: anything it throws, or a step it
  cannot do, keeps the runtime's answer.
- Every site that compares such a real path goes through it: containment
  (`isOutsideProject`, `resolveTarget`, `isInsideNestedCheckout`), the legacy
  link and move checks, the prune's kept-link guard, the binary's ports
  (`core/glob.ts`, `core/spec-paths.ts`, the schema lookup), the archive scratch
  tree, `cospec new`'s schema check and the completion installer's link target.
  A real path taken any other way is of a directory alone, and a unit test fails
  on any other.
- No outcome changes for a file with one link, or on any system but macOS. For a
  file with several, every command now reaches the outcome it reached on a
  machine at rest.

## Capabilities

### New Capabilities

### Modified Capabilities

- `harness-workflows`: containment judges a file with more than one hard link by
  the name that reaches it.

## Impact

- `apps/cli/src/core/real-path.ts` (new), `harness/scan-walk.ts`,
  `harness/leftover-classify.ts`, `harness/leftover-remove.ts`,
  `harness/legacy-skills.ts`, `core/glob.ts`, `core/spec-paths.ts`,
  `core/change-metadata.ts`, `core/scratch-root.ts`,
  `core/completions/install.ts`, `commands/new.ts`.
- Tests: new unit files `test/unit/core/real-path.test.ts` (the runtime made to
  answer the other name) and `test/unit/core/real-path-shapes.test.ts` (no call
  faked: every shape is answered with the real path the test built, under any
  load, and that is what the runtime answers at rest), a new integration file
  `test/integration/hard-link-realpath.test.ts`, and rows in
  `test/unit/read-site-inventory.test.ts` (the helper's reads and a guard over
  every real path under `apps/cli/src`).
- Docs: `.agents/shared.md` (then `mise run agents:sync`) and
  `docs/harness-integration.md`. No user-facing page changes: no command, flag,
  message or `--json` key changes.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
