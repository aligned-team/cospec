# Tasks

## 1. Failing integration tests for edited headers and side files

- [x] 1.1 Add `apps/cli/test/integration/edited-header.test.ts` (kept header
      edits, every removal path, side files left alone and replaced) and verify
      the edit and side-file rows fail on the unfixed source

## 2. Table of released headers and the task that generates it

- [x] 2.1 Add `scripts/mise-tasks/vendor/released-headers.ts` and its
      `vendor:released-headers` task, generate `harness/released-headers.ts` and
      `test/fixtures/released-headers.json`, and verify a second `--all` run
      leaves no diff
- [x] 2.2 Add `test/unit/harness/released-headers.test.ts` (table shape, fixture
      pairing, `CANON_HEADERS` equals the tree's render) and verify its table
      rows pass

## 3. Judge the header and the side file wherever a generated file is replaced or removed

- [x] 3.1 Make `classifyManagedMarkdown` judge the header, use it in `update.ts`
      and `legacy-skills.ts`, delete the three uncalled writers, and verify the
      header rows of both new test files pass
- [x] 3.2 Add `putBeside` and the kept side-file reports to `update` and `init`,
      and verify the side-file rows pass
- [x] 3.3 Give existing tests that plant a made-up header a real one, update the
      read-site inventory, and verify each changed test file passes on its own

## 4. Docs and working rules

- [x] 4.1 Update `apps/docs` (`guide/harness-setup.md`,
      `reference/configuration.md`, `reference/commands.md`),
      `docs/harness-integration.md` and `docs/architecture.md`, correcting the
      claim that `update --force` prints a diff summary, and verify
      `mise run docs:build` passes
- [x] 4.2 State the rule and the new task in `.agents/shared.md`, run
      `mise run agents:sync`, and verify `mise run agents:check` passes. The
      archive commit follows this one

## 5. Judge a header only against the place cospec wrote it

- [x] 5.1 Key the released and current headers by place, pass the file's path to
      `classifyManagedMarkdown`, regenerate the table, and verify the cut-line
      rows of both test files fail with the places pooled and pass as fixed
- [x] 5.2 State the place rule, and the run order after a header edit with its
      recovery, in the change artifacts, the docs pages, `.agents/shared.md` and
      the `CANON_HEADERS` test message, and verify `mise run agents:check`
      passes

## 6. Judge a file that stands under two tools' names

- [x] 6.1 Pass `alsoAt` to `classifyManagedMarkdown` and the side-file question
      in `update.ts`, add the linked-folder, linked-file and hard-link rows to
      `edited-header.test.ts`, and verify they fail without the change and pass
      with it
- [x] 6.2 State the rule in the change artifacts, the docs pages and
      `.agents/shared.md`, and verify `mise run agents:check` passes
