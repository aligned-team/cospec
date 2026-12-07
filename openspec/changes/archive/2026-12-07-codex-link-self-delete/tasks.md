# Tasks

## 1. Failing tests first

- [x] 1.1 Add the link-shape rows to `test/unit/harness/legacy-skills.test.ts`
      and `test/integration/codex-link-self-delete.test.ts` (the `.codex/skills`
      migration, the orphan sweep under delivery `commands`, a home skills root,
      a command folder, a manifest record) and verify they fail on the floor
      tree (`git archive 9f8ae8f` with the files copied in): 20 unit rows and 22
      of 29 integration rows fail; the 3 pinned-binary rows and the 4 rows that
      pin unchanged shapes pass
- [x] 1.2 Add the loop-note, loop-group, kept-copy-line and `--yes` help rows to
      `test/unit/harness/legacy-tool-roots.test.ts`,
      `test/integration/legacy-tool-roots.test.ts` and
      `test/unit/core/command-table.test.ts` and verify they fail on the floor
      tree: 9 unit, 8 integration and 1 help row fail; the two rows that pin
      unchanged text (the out-of-project note, an edited copy's line) pass

## 2. Implementation

- [x] 2.1 Add `placementOf` and `loopSentence` to `harness/scan-walk.ts` over
      `resolveTarget` and the one comparison, with `resolvesInsideProject` as
      `placementOf`'s `inside` answer, and verify with
      `test/unit/harness/scan-walk.test.ts` (32 pass; 31 once 4.1 removed
      `resolvesWithin`)
- [x] 2.2 Make `migrateLegacySkills` skip a copy that is its replacement
      (`sameFile`: `samePath` or one inode), refuse a looping copy through
      `assertInsideProject`, and verify with
      `test/unit/harness/legacy-skills.test.ts` (39 pass; the whole-migration
      skip this task first added is gone in 4.1)
- [x] 2.3 Add `isGenerated` to `generate()` and ask it in the orphan sweep and
      the manifest-record loop, and verify with
      `test/integration/codex-link-self-delete.test.ts` (29 pass)
- [x] 2.4 Make the legacy-root move notes name a loop (`skipReason`, in the
      floor's order) and verify with the loop rows of
      `test/unit/harness/legacy-tool-roots.test.ts` (4 pass)
- [x] 2.5 List a project file kept for a link loop in its own `init` group with
      the `Replace the looping link …` closing, give `doctor`'s
      `opsx-leftover-kept` remedy the same advice, and verify with the loop rows
      of `test/integration/legacy-tool-roots.test.ts` (4 pass)
- [x] 2.6 Record which kept copies are release output (`LegacyToolMove.released`
      by `removalProof`), print the `--remove-opsx` line when every counted copy
      is, keep the compare line otherwise and for `init` with consent, and
      verify with the line rows of both `legacy-tool-roots` files (6 unit rows,
      4 integration rows, and the devin row pass)
- [x] 2.7 Describe `init --yes` as it works in `core/command-table.ts` and
      verify with `test/unit/core/command-table.test.ts` (80 pass); nothing else
      pins or derives from the string (`mise run generate:check` says no drift)
- [x] 2.8 Add the inventory rows for `fileIdentity` and `placementOf` and verify
      with `test/unit/read-site-inventory.test.ts` (24 pass) and
      `test/unit/harness/leftover-delete-sites.test.ts` (16 pass)

## 3. Class check and docs

- [x] 3.1 Run the floor and this tree over every shape and mode
      (`scratchpad/closeout/pr13/cells.sh`, `sites.sh`, `s9.sh`) and in the
      Linux container, and verify the link cells keep their files and every
      other cell is byte-identical (verification 1.4, 1.5, 2.2)
- [x] 3.2 Update `apps/docs/guide/harness-setup.md`,
      `apps/docs/reference/commands.md`,
      `apps/docs/concepts/how-it-relates-to-openspec.md` and `.agents/shared.md`
      (then `mise run agents:sync`), and verify with `mise run docs:build`,
      `bun test test/unit/docs/` and `mise run agents:check`
- [x] 3.3 Run `mise run typecheck`, `lint`, `format:check` and `generate:check`
      and verify each exits 0. The archive commit follows this one

## 4. Close-out review fixes

- [x] 4.1 Drop the whole-migration skip for a `.codex/skills` that resolves
      inside `.agents/skills` (and `resolvesWithin` with it), so separate copies
      there migrate as on the floor and for OpenSpec 1.17.0; change the unit row
      for `.agents/skills -> ../.codex` to expect both copies removed, add the
      integration rows for `update`, `update --json`, `init` and the binary, and
      verify they fail on the reviewed commit and pass now (verification 8.1)
- [x] 4.2 Mark a kept copy as one `--remove-opsx` deletes only when the leftover
      classification lists it as removable (`removableProjectFiles`,
      `withRemovableReleased`; `update` classifies only when the proof marks a
      copy, and marks none in a store pointer repo through
      `initSkipsProjectFiles`), and verify with the linked-file, linked-folder
      and pointer rows (verification 8.2)
- [x] 4.3 Leave a link where `rmdirIfEmpty` prunes an emptied folder, add its
      read-site row, and verify with the link matrix against the floor and the
      unit and integration rows (verification 8.3)
- [x] 4.4 Shorten the proposal's `## Why` to under 1000 characters (769) and
      move its detail into the design's Context, and verify with
      `mise run cospec -- validate codex-link-self-delete --strict`
- [x] 4.5 Say exactly which `.kilocode/workflows/` files `update` removes in
      `apps/docs/guide/harness-setup.md`, from a real upgrade of a cospec 0.11.2
      project, and pin it with an integration row (verification 8.4)
- [x] 4.6 Update the docs, the spec delta, the design and `.agents/shared.md`
      (then `mise run agents:sync`), and verify with `mise run docs:build`,
      `mise run agents:check` and `bun test test/unit/docs/`
- [x] 4.7 Reword the removable-copy rule (links below the tool root, not on any
      folder of the path) and the prune rule (a link to a folder stays; a link
      to a file still fails) in the docs, the spec delta, the design and
      `.agents/shared.md`, and verify with `mise run docs:build` and
      `bun test test/unit/docs/`
