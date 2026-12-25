# Tasks

## 1. Show the defect

- [x] 1.1 test(cli): show the Nix install advice defect end to end. Add
      `test/integration/nix-install.test.ts`, which compiles through
      `test/fixtures/compiled-binary.ts`; verify its Nix rows fail on the
      unfixed source

## 2. Fix

- [x] 2.1 fix(cli): give a Nix install its own upgrade advice. Add the `nix`
      type, `realExecPath` and `update.advice`, with unit rows in
      `test/unit/commands/version.test.ts` and a `feedback` row in
      `nix-install.test.ts`; verify both files pass
- [x] 2.2 fix(cli): leave `cospec install` as it was on Nix. `install.ts` reads
      the install without Nix (`detectChannel`), with unit and integration rows;
      verify `install.ts` has no diff from `main`

## 3. Docs

- [x] 3.1 docs: say how a Nix install is updated. Edit
      `apps/docs/reference/commands.md` (the `version` and `install` rows) and
      `apps/docs/guide/installation.md` (Via Nix); verify with
      `mise run docs:build`. The archive commit follows this one
