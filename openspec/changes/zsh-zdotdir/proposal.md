# Proposal

## Why

`cospec completion install zsh` always writes its `# COSPEC:START` block to
`~/.zshrc`. A zsh whose `ZDOTDIR` is set (XDG-style setups, managed dotfiles)
reads `$ZDOTDIR/.zshrc` and never `~/.zshrc`, so the `fpath` and `compinit`
lines are never loaded and completion silently does nothing. `uninstall` has the
mirror problem: once `ZDOTDIR` is set it looks only at the new location, so a
block an earlier install left in `~/.zshrc` can never be cleaned.

The pinned OpenSpec 1.17.0 fixed this upstream (#2172, shipped in 1.16.0): the
rc file is `$ZDOTDIR/.zshrc` when `ZDOTDIR` is an absolute path and `~/.zshrc`
otherwise, uninstall also clears a block in `~/.zshrc`, and the path printed is
the one used. cospec's installer, its spec and its docs all state the 1.15.0
rule ("never from `ZDOTDIR`"), which is now false of the binary it replaces.

## What Changes

- zsh (non-Oh-My-Zsh) install writes the rc block to `$ZDOTDIR/.zshrc` when
  `ZDOTDIR` is an absolute path, and to `~/.zshrc` when it is unset, empty,
  relative or a `~/...` spelling (no stray `.zshrc` in the working directory). A
  trailing slash names the same directory; `ZDOTDIR` equal to home is one file.
- `uninstall zsh` removes a cospec block from `$ZDOTDIR/.zshrc` and also from
  `~/.zshrc` when that is a different file, each reported by the path it used;
  the confirmation prompt names both files when `ZDOTDIR` moves the file.
- Every path cospec prints for the rc file (receipt, manual instructions,
  failures, prompt) is the file it actually used.
- When an rc file (zsh's, `~/.bashrc` or `$PROFILE`) is a symbolic link, cospec
  still writes through it, as upstream does, and the install and uninstall
  receipts name the resolved target: the file the write lands in, following a
  chain of links to its end (also when the chain ends at a file that does not
  exist yet, each hop read against the physical directory holding its link), and
  on a failed write, a skipped write (`NO_AUTO_CONFIG`, where an unresolvable
  link is left unnamed with no warning) and a failed removal too. `--json` is
  refused on every completion spelling today, so there is no JSON receipt to
  extend; the receipt is the human output.
- `uninstall` treats a candidate that is not a readable file here (`ZDOTDIR` a
  regular file, a link loop, a link to a directory, a directory) as holding no
  block and skips it, as upstream's `hasZshrcConfig` does, instead of exiting 1;
  a permission failure (EACCES, EPERM) on the primary rc file or the extra
  `~/.zshrc` is reported and exits 1, as on `main`; the rule is shared by every
  shell's rc file, so `uninstall bash` with a directory at `~/.bashrc` exits 0
  as the binary does.
- `apps/docs/guide/installation.md` replaces the "derived from your home
  directory" paragraph, says uninstall also cleans `~/.zshrc`, and documents the
  `NO_AUTO_CONFIG` switch (either prefix) as the opt-out for managed dotfiles.
- cospec's markers and names stay its own (`# COSPEC:START`, `_cospec`); an
  `# OPENSPEC:START` block is never read, replaced or removed.
- The script location (`~/.zsh/completions/_cospec`, the Oh My Zsh custom dir)
  and Oh My Zsh's no-rc behavior are unchanged.

## Capabilities

### New Capabilities

### Modified Capabilities

- `cospec-shell-completion`: the install requirement's "never `ZDOTDIR`" rule is
  false, and the rc-file target, uninstall cleanup of a stray `~/.zshrc` block
  and symlink-target receipt are unspecified.

## Impact

- `apps/cli/src/core/completions/install.ts` (target resolution, header
  comment), `apps/cli/src/commands/completion.ts` (receipt and prompt wording).
- `apps/cli/test/unit/core/completion-install.test.ts` (the old "never moves a
  target" row is rewritten),
  `apps/cli/test/integration/completion-install.test.ts`.
- `apps/docs/guide/installation.md`; `CLAUDE.md` "Home-scoped writes" and
  `.agents/shared.md` (the rc file may lie outside `$HOME`), then
  `mise run agents:sync`.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
