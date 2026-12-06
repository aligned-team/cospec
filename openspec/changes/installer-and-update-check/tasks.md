# Tasks

## 1. Installer CPU detection

- [x] 1.1 Write `apps/cli/test/unit/install-ps1-ci.test.ts` first, asserting
      `Get-CospecArch`'s constructs and the workflow `shell: powershell` steps,
      add its reads to `FS_READERS` in `apps/cli/test/fixtures/test-scope.ts`,
      and verify it fails on today's script with
      `bun test test/unit/install-ps1-ci.test.ts` in `apps/cli`
- [x] 1.2 Rewrite `Get-CospecArch` in `scripts/install/install.ps1` to upstream
      1.17.0's detection (mscorlib type in a catching try, Machine-scoped
      `PROCESSOR_ARCHITECTURE` fallback, existing mapping) and verify with the
      same test file plus a diff of the block against upstream's
      `scripts/binary/install.ps1` at `v1.17.0`
- [x] 1.3 Extend the Pester `Get-CospecArch` row in
      `scripts/install/test/install-ps1.Tests.ps1` so it also covers the
      fallback path, and verify by reading it against the script (Pester itself
      runs only on the Windows CI jobs)
- [x] 1.4 Add the `shell: powershell` Pester step to `ci-install-ps1` in
      `.github/workflows/ci.yml` and the `shell: powershell` install step to
      `smoke-windows` in `.github/workflows/release.yml`, and verify with the
      workflow assertions in `install-ps1-ci.test.ts`

## 2. One reader for the opt-out switches

- [x] 2.1 Write `apps/cli/test/unit/core/opt-out.test.ts` first for the two
      rules (the `OPENSPEC_` table per switch as the 1.17.0 binary reads it:
      `NO_UPDATE_CHECK` on for any defined value, the other two for exactly `1`;
      `COSPEC_` set, non-empty and not `0`; either prefix on turns it on), then
      add `apps/cli/src/core/opt-out.ts` and verify with
      `bun test test/unit/core/opt-out.test.ts` in `apps/cli`
- [x] 2.2 Route `registryUrl` in `commands/version.ts` through the reader, add
      the `OPENSPEC_NO_UPDATE_CHECK` rows beside `version.test.ts:108`, update
      the `version --check` description in `core/command-table.ts`, and verify
      with `bun test test/unit/commands/version.test.ts` in `apps/cli`
- [x] 2.3 Route `core/completion-tip.ts` and `core/completions/install.ts`
      through the reader (both spellings stop the rc edit on every shell, the
      PowerShell profile included, so no protection narrows), keep the exact-`1`
      rows for `OPENSPEC_NO_COMPLETIONS` in `completion-tip.test.ts`, add
      `COSPEC_` rows to it and to `completion-install.test.ts`, and verify with
      `bun test test/unit/core/completion-tip.test.ts` and
      `bun test test/unit/core/completion-install.test.ts` in `apps/cli`, one at
      a time
- [x] 2.4 Confirm `WRAPPED_ENV` is untouched and verify with
      `bun test test/unit/core/openspec.test.ts` in `apps/cli`; run the
      temp-directory probe in verification row 2.8

- [x] 2.5 Add `apps/cli/test/integration/opt-out-switches.test.ts`, which runs
      the 1.17.0 binary and cospec on every `OPENSPEC_` value (`1`, `true`,
      `yes`, `0`, empty, `2`, ` 1`) for each switch and requires the same
      outcome, and verify with
      `bun test test/integration/opt-out-switches.test.ts` in `apps/cli`
- [x] 2.6 Add `apps/cli/test/unit/core/opt-out-readers.test.ts`, which fails on
      any `src` file other than the reader that names one of the six variables
      in code outside the `WRAPPED_ENV` writes and the `--check` description,
      and verify with `bun test test/unit/core/opt-out-readers.test.ts` in
      `apps/cli`

## 3. Docs

- [x] 3.1 State the two rules and document `NO_AUTO_CONFIG` and `NO_COMPLETIONS`
      once in `apps/docs/guide/installation.md`, replace its "exactly `1`" and
      "one rule" wording, document `NO_UPDATE_CHECK` once in the `version` row
      of `apps/docs/reference/commands.md` with a link to the rules, describe
      both `smoke-windows` installs in `docs/release.md`, update
      `.agents/shared.md` and run `mise run agents:sync`, and verify with
      `mise run docs:build`, `mise run agents:check` and
      `bun test test/unit/docs/opt-out-docs.test.ts` in `apps/cli`. The archive
      commit follows this one
