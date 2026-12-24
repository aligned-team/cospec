# Tasks

## 1. Correct what init does in a store pointer project

- [ ] 1.1 Replace the refusal paragraph at the end of "Resolution order" in
      `apps/docs/concepts/stores.md` with a section on `cospec init` in a
      project that points to a store, and verify each sentence against
      `initPointerCheck` in `core/root.ts`, `commands/init.ts` and runs of the
      command in scratch projects.
- [ ] 1.2 Rewrite the pointer guard paragraph of `docs/stores.md` to match and
      link to the new section, and verify that `grep -r initPointerRefusal docs`
      finds nothing.
- [ ] 1.3 Say in the `--language` paragraph of
      `apps/docs/reference/configuration.md` that a pointer project always
      refuses `--language`, link to the new section, and verify against
      `commands/init.ts`.
- [ ] 1.4 Run `mise run format:fix`, and verify with `mise run format:check`,
      `mise run docs:build` (no dead link) and `bun test ./test/unit/docs` from
      `apps/cli`.
