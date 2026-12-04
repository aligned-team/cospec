# Tasks

## 1. Discovery

- [x] 1.1 Add `isQualifyingRoot`, `findInstallations` and `readGlobalConfig` to
      `core/root.ts` and move `isNestedWorktreeRoot` out of
      `harness/scan-walk.ts` into `core/nested-checkout.ts` (root.ts is on the
      Tab-completion boot path and must not import a harness module), with
      `test/unit/core/installation-discovery.test.ts` (fails before the fix) and
      verify by `mise run test:changed -- --staged unit` or a unit run of that
      file
- [x] 1.2 Add `readGlobalSettings` and `settingsSource` to
      `core/global-profile.ts` and verify by the unit test and
      `mise run typecheck`
- [x] 1.3 Add `core/installation.ts` (`chooseInstallation`, notice, lines, JSON
      value) and verify by its unit rows with an injected `ask`

## 2. Commands

- [x] 2.1 Wire `update` (path pin, discovery, header lines, notice,
      `installation` key) and verify by `mise run typecheck` and the update
      integration rows
- [x] 2.2 Wire `doctor` (discovery, chosen root, header lines, notice,
      `installation` key) and verify by `mise run typecheck` and the doctor
      integration rows
- [x] 2.3 Update the `update` path description in `core/command-table.ts` and
      pin `.` in `mise.toml` `generate` and `generate:check`, and verify by
      `mise run generate:check` and the reachability contract test

## 3. Tests

- [x] 3.1 Add `test/integration/installation-discovery.test.ts` (cwd table,
      regression, explicit-path, settings and pty rows) and verify by
      `mise run test:changed -- contract integration` passing

## 4. Docs

- [x] 4.1 Update `apps/docs/reference/commands.md`,
      `reference/configuration.md`, `docs/stores.md` and `.agents/shared.md`,
      run `mise run agents:sync`, and verify by `mise run agents:check` and
      `mise run docs:build`. The archive commit follows this one
