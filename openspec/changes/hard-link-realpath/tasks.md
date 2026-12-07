# Tasks

## 1. The helper and the sites

- [x] 1.1 Add `realPathByName` (`apps/cli/src/core/real-path.ts`): the runtime's
      call first, its answer kept unless, on macOS, it is shown not to name the
      entry the path reaches (design D1, D4), a relative link's text walked one
      name at a time, and the check total (anything it throws keeps the
      runtime's answer); verify with `test/unit/core/real-path.test.ts`'s helper
      rows (the other name in another folder and in the same folder, an answer
      naming the right folder in another case kept, one naming it through a link
      replaced, a folder that may be searched but not read, a link spelled in
      another case and the link's own spelling in the right folder, a decomposed
      name, names the volume opens under a folding JavaScript does not model
      (another folder's or a missing name replaced by the entry that is the
      file, spelled as on disk; a search-only folder spelled so, found in its
      parent the same way; two links in one folder, the answer in that folder
      kept; the search bounded at 1024 entries; a name found as spelled or under
      JavaScript's folding reading no other entry), a relative link with `..`
      through a linked folder, a link whose text joined whole to its folder is
      longer than a path may be, a link the process may not read, a loop and a
      dangling link refused, every other platform the runtime's call alone, each
      call of the check in turn throwing a value with no code, and an errno with
      no `syscall`) and with `test/unit/core/real-path-shapes.test.ts` (every
      shape of the confirmations' attack tables and the third confirmation's
      foldings answered with the real path the test built, under the parallel
      suite's load, and that answer being the runtime's at rest)
- [x] 1.2 Route every real path of what may be a file through it (D2's table)
      and verify with the site rows of the same file, each failing on the floor
- [x] 1.3 Add the regression rows for whole commands
      (`test/integration/hard-link-realpath.test.ts`), the confirmations'
      reproductions among them (the long link and the foldings included), and
      verify they pass on this tree and on the floor at rest

## 2. The guard and the inventory

- [x] 2.1 Count `realPathByName` at its call sites in the read-site inventory,
      add the helper's own rows and `DIRECTORY_REAL_PATHS` with its guard,
      report any import of `core/real-path.ts` but `realPathByName` and any use
      of `realPathOn` under `apps/cli/src`, and verify
      `test/unit/read-site-inventory.test.ts` passes and its copy-of-tree row
      finds each added form

## 3. Docs

- [x] 3.1 State the rule in `.agents/shared.md` (then `mise run agents:sync`)
      and `docs/harness-integration.md`, and verify `mise run agents:check` and
      `mise run docs:build` pass. The archive commit follows this one
