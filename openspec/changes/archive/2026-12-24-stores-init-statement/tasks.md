# Tasks

## 1. Correct what init does in a store pointer project

- [x] 1.1 Replace the refusal paragraph at the end of "Resolution order" in
      `apps/docs/concepts/stores.md` with a section on `cospec init` in a
      project that points to a store, and verify each sentence against
      `initPointerCheck` in `core/root.ts`, `commands/init.ts` and runs of the
      command in scratch projects.
- [x] 1.2 Rewrite the pointer guard paragraph of `docs/stores.md` to match and
      link to the new section, and verify that `grep -r initPointerRefusal docs`
      finds nothing.
- [x] 1.3 Say in the `--language` paragraph of
      `apps/docs/reference/configuration.md` that a pointer project always
      refuses `--language`, link to the new section, and verify against
      `commands/init.ts`.
- [x] 1.4 Run `mise run format:fix`, and verify with `mise run format:check`,
      `mise run docs:build` (no dead link) and `bun test ./test/unit/docs` from
      `apps/cli`.

## 2. Correct the claims that review found

- [x] 2.1 Say that `init`'s refusals are text on stderr with `--json`, in the
      new section and in "Errors", and verify with `init --json`, `list --json`
      and `doctor --json` on a project that points to an unregistered store.
- [x] 2.2 Say that `init` saves no `githubCopilot.cloudAgent` in a pointer
      project, in `apps/docs/guide/harness-setup.md` and both places in
      `apps/docs/reference/configuration.md`, and verify with `--copilot-cloud`,
      `--no-copilot-cloud` and a hand-written key in scratch projects.
- [x] 2.3 Say that a subproject's own `openspec/` is judged instead, and that an
      adopted gate is re-synced at the root without `--gate`, and verify both in
      scratch projects.
- [x] 2.4 Run `mise run format:check`, `mise run lint`, `mise run typecheck`,
      `mise run docs:build` and `bun test ./test/unit/docs`, and verify that the
      new anchors exist in the built pages.
