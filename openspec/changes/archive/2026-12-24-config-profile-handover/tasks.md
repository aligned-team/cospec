# Tasks

## 1. Regression tests first

- [x] 1.1 test(cli): cover the config profile picker in a project, in
      `test/contract/config-profile-handover.test.ts`, with signal and key-list
      support in `test/contract/support/pty.ts`; verify on the unfixed code that
      the picker stops at the apply question, prints the drift warning and runs
      in the project

## 2. Fix

- [x] 2.1 fix(cli): keep config profile out of the project: the empty directory,
      signal forwarding, absolute config home and project note in
      `commands/config.ts`, and reclassify the now unreachable lines in
      `test/contract/support/remedy-sources.ts`, with the `insideProject` rows
      in `test/unit/commands/config-args.test.ts`; verify with the new test
      file, `handover-prevalidation.test.ts`, `config-surface.test.ts` and
      `remedy-enumeration.test.ts` passing
- [x] 2.2 fix(cli): run the picker without a temp dir and remove its directory
      on SIGQUIT; verify the new rows of `config-profile-handover.test.ts` fail
      before and pass after

## 3. Docs

- [x] 3.1 docs: say config profile changes the machine profile only, in
      `apps/docs/reference/configuration.md`,
      `apps/docs/concepts/how-it-relates-to-openspec.md`, `docs/architecture.md`
      and `.agents/shared.md`; verify with `mise run agents:sync`,
      `mise run agents:check` and `mise run docs:build`. The archive commit
      follows this one
