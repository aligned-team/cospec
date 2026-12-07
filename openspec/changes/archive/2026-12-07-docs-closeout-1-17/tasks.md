# Tasks

## 1. Close the admonitions and keep them closed

- [x] 1.1 Set the opener and the closer of the 14 unclosed or title-absorbing
      `:::` containers in `apps/docs` (13 from the audit plus the opener at
      `concepts/apply-and-archive.md` "Why filesystem checks, not exit codes")
      apart on lines of their own, with the intended title only on the opener,
      and verify with `bun test test/unit/docs/admonition-containers.test.ts`
      from `apps/cli` passing over every page.
- [x] 1.2 Add `apps/cli/test/unit/docs/admonition-containers.test.ts` with its
      checker in `apps/cli/test/fixtures/docs-containers.ts` and the
      `FS_READERS` entry in `apps/cli/test/fixtures/test-scope.ts`, and verify
      the checker reports defects for the pre-fix pages of `origin/main` (run on
      copies of the eight pre-fix files) and for the inline pre-fix shapes in
      the test.
- [x] 1.3 Run `mise run format:fix` and verify with `mise run format:check` and
      the same test that every container is still correct after the formatter
      re-flowed the prose.

## 2. Bring the pages up to 1.17.0 behaviour

- [x] 2.1 Name `$CODEX_HOME/prompts` (default `~/.codex/prompts`) for the Codex
      global prompts in `apps/docs/guide/harness-setup.md` and verify against
      `harness/global-prompts.ts` and the `codex` row of `harness/adapters.ts`.
- [x] 2.2 Make the `--json` sentence in `apps/docs/reference/commands.md` say
      that a text failure or crash of the wrapped binary is relayed on stderr
      with nothing on stdout, and verify it agrees with the paragraph below it.
- [x] 2.3 Add the `gate-hooks` finding to the `doctor` row of
      `apps/docs/reference/commands.md` and verify each clause against
      `checkGateHooks` in `commands/doctor.ts` and `detectPreCommitHook` in
      `core/git-hooks.ts`.
- [x] 2.4 On `apps/docs/concepts/how-it-relates-to-openspec.md`: name every
      legacy root in the old-release legacy copies bullet, add the 1.16.0
      scenario-step warning to the version-scoped list with a link to
      `validation-rules.md`, put `COSPEC_ALLOW_OPENSPEC_DRIFT=1` under the
      version pin, and record that `version --check` is cospec's own; verify
      each clause against `core/openspec.ts`, `commands/version.ts`,
      `core/opt-out.ts` and the 1.16.0 to 1.16.1 diff.
- [x] 2.5 Record the old-release tier of `leftover-cleanup-differential.test.ts`
      as a pin-bump step in `docs/release.md` and in the Dependencies paragraph
      of `.agents/shared.md`, run `mise run agents:sync`, and verify with
      `mise run agents:check`.
- [x] 2.6 Build the docs site with `mise run docs:build` and verify it succeeds
      with no dead link; the docs update is this change's own task list, since a
      docs change has no verification ledger.

## 3. Apply the independent review

- [x] 3.1 Make the `--json` paragraph of `reference/commands.md` name both cases
      with no document (text answer or crash; no output or not one document),
      correct the tier 3 description in `docs/release.md` to the pinned binary's
      `update`, say exactly what `COSPEC_ALLOW_OPENSPEC_DRIFT=1` skips, reword
      the update-check and 1.16.0 bullets, and verify each against
      `core/openspec.ts`, `commands/doctor.ts`, `commands/version.ts` and the
      test header of `leftover-cleanup-differential.test.ts`; the proposal now
      counts the 14th site.
- [x] 3.2 Make the container checker match a closer's colon run to the innermost
      opener's and flag a title that runs on (a sentence break, a trailing `.`,
      `!` or `:`, over 12 words), with fixture rows for each and for a short
      title ending in `?`, and verify with `bun test test/unit/docs` (67 pass);
      the docs build has no literal `:::`.
