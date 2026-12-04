# Design

## Context

`update` resolves `cwd = resolve(ctx.cwd, positionals[0] ?? '.')` and refuses
when `<cwd>/openspec/` is absent. `doctor` goes through `selectRoot`, which
walks up via `findQualifyingRoot` and silently picks the first qualifying root.
`findQualifyingRoot` returns the first match only, so nothing can list the other
roots. Neither command states where its settings came from.

## Goals / Non-Goals

**Goals:**

- One discovery walk shared by `update`, `update --check`, `update --dry-run`
  and `doctor`, with `findInstallations(cwd)[0]` equal to
  `findQualifyingRoot(cwd)`.
- Never act on a different installation silently.
- State the settings source in human and JSON output.

**Non-Goals:**

- New flags (`--path`, `--scope`), a project-level `delivery`/`workflows`
  declaration, the global scope as an actionable target, or any change to other
  commands' root selection.

## Decisions

1. **Extract `isQualifyingRoot(dir)` and add `findInstallations`.** The walk
   keeps the canonical chain and `probe` semantics, so an unreadable directory
   is absent, not an error. Rejected: a second walk in `update`, which would
   fork the rule and make `update` disagree with `doctor` and bare `openspec`.
2. **A nested worktree's parent counts, marked `otherCheckout`.** The issue's
   case requires listing the parent and falling back to it, which matches doctor
   and upstream. scan-walk's `.git` boundary is a descent rule, so its
   `isNestedWorktreeRoot` moves to `core/nested-checkout.ts` and both root.ts
   and scan-walk.ts import it: root.ts is on the Tab-completion boot path and
   must not import a harness module. It marks, not hides, a candidate. Rejected:
   hiding the parent, which would fork the root walk.
3. **The machine-global config is a settings source, not an installation.**
   cospec has no global installation to update; home-scoped skills are written
   as part of a project update. It is shown as a non-selectable line and always
   named in `Settings:`.
4. **Settings source is `global` only when `profile` or `delivery` is present.**
   It reads through `core/global-profile.ts` (`readGlobalSettings`), the one
   reader; the built-in `core` default never counts.
5. **Choosing.** Explicit `update [path]` and `doctor --store` skip discovery.
   One candidate is acted on. Two or more with a prompt allowed give a numbered
   prompt (`Which installation? [1]`); otherwise the nearest is acted on and a
   stderr notice lists the others. `core/installation.ts` is separate from
   root.ts because root.ts must not import global-profile.ts.
6. **JSON is additive.** One key, `installation`, appended last; `found` is `[]`
   for `path` and `store`. No existing key changes.
7. **Self-host.** `mise.toml` `generate` and `generate:check` pass `.` so a run
   from a `.claude/worktrees/*` checkout never prompts or prints the notice.

## Operational surface

- **When the prompt may run:** `isInteractive()` is true
  (`OPEN_SPEC_INTERACTIVE=0` and `CI` turn it off; stdin must be a TTY), stdout
  is a TTY, and neither `--json` nor, for `update`, `--check` or `--dry-run` is
  set. Hooks and CI therefore never block.
- **Stdout/stderr split:** the numbered list, the prompt, and the
  `Installation:`/`Settings:` lines go to stdout; the non-interactive notice
  goes to stderr, so `--json` stdout stays a single document.
- **Windows:** Bun's `terminal` option is POSIX-only, so the pty tests are
  skipped there; the prompt code path is the same `askLine` readSync.
- No network, no secrets, no new binaries. The wrapped calls are unchanged
  (`openspec config path`, doctor's delegated `doctor --json`, spawned from the
  chosen root behind the readdir preload).

## Risks / Trade-offs

- [Acting on a parent checkout from a worktree] -> labelled "another git
  checkout" on the `Installation:` line and in every listing, never silent.
- [A new stderr notice breaks existing stderr-empty rows] -> those rows have a
  single candidate, so no notice is printed.
- [Config-only root with a `store:` pointer] -> `Installation:` names the
  pointer repo, where `update` writes harness files; doctor's checks run on the
  store, which its banner already announces. Documented, not changed.
- [No local installation, global `defaultStore` set] -> doctor checks the store
  root selection lands on, so its `Installation:` line and `installation` key
  name that store (`chosenBy: store`), never `none`.
