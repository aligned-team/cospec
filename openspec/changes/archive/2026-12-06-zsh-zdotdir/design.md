# Design

## Context

Root cause: `install.ts` derives every zsh rc candidate from `ctx.home`, a rule
written down in its header comment, in `docs/`, and in the install requirement
("never `ZDOTDIR`"), because OpenSpec 1.15.0 did the same. OpenSpec 1.16.0
(#2172) changed it, so the rule now diverges from the binary cospec replaces.
With `ZDOTDIR` set zsh reads only `$ZDOTDIR/.zshrc`: install wires a file zsh
never reads, and uninstall cannot reach a block left in the old place.

## Goals / Non-Goals

**Goals:**

- Port upstream's rules (`zshrcDir` and the candidate list) for absolute,
  relative, empty and tilde `ZDOTDIR` and Oh My Zsh, and print the file used in
  absolute form.
- Name the resolved target when the rc file is a symlink.

**Non-Goals:**

- Moving the script location, touching Oh My Zsh behavior, or changing where
  bash or PowerShell write. The symbolic-link receipt and the
  unreadable-candidate rule live in code every shell shares, so they hold for
  `~/.bashrc` and `$PROFILE` too: that is deliberate, and it matches the binary
  (its bash and PowerShell uninstall exits 0 on a directory at the rc path).
- A `--json` receipt: every completion spelling refuses `--json`, so there is no
  document to extend.
- Reading `process.env` inside the installer; functions keep taking `env`.

## Decisions

- Target resolution reads `ctx.env.ZDOTDIR` and uses it only when
  `path.isAbsolute`; otherwise the home directory. Rejected: expanding `~` or
  resolving a relative value against the cwd, which would write a stray file and
  diverges from upstream.
- Uninstall iterates the deduped candidates `[$ZDOTDIR/.zshrc, ~/.zshrc]`,
  comparing the joined paths so a trailing slash or `ZDOTDIR` equal to home
  cleans once. Install writes only the first.
- Uninstall reads each candidate the way upstream's `hasZshrcConfig` does for
  what is not a file: a read that fails with ENOENT, ENOTDIR, EISDIR or ELOOP
  means "no block here" and the candidate is skipped (reported `absent`). A
  permission failure (EACCES, EPERM) is not skipped, for the primary rc file or
  the additional `~/.zshrc` candidate: the file exists and may hold a block, and
  `main` reports it and exits 1, so `main` is the floor (the binary's own
  swallow is not followed there). `failed` stays for a block that was found and
  could not be rewritten or has a broken marker pair. Install keeps reporting an
  unreadable rc file as one it could not configure, since it has to write it.
- The printed path is always the path used, absolute as today. Upstream's
  `~/.zshrc` tilde display is not ported: cospec never printed a tilde, and the
  absolute path is unambiguous.
- Symlinks: writes keep following the link (`writeFile` semantics, as upstream),
  and the receipt reads `<path> (symbolic link to <realpath>)` when the path is
  a link. The target is where the write lands: a chain of links is followed hop
  by hop, each against the physical directory that holds its link (a symlinked
  directory in the way changes where `..` leads, as the kernel reads it, not as
  `path.resolve` folds it), to the file it ends at, and the receipt, the failure
  warning, the manual instructions and a failed removal all name it. Rejected:
  replacing the link with a regular file, which breaks managed dotfiles. The
  opt-out for those setups is the `NO_AUTO_CONFIG` switch (`COSPEC_` or
  `OPENSPEC_` spelling), documented on the installation page; under it a link
  that cannot be resolved is not named and prints no warning, since naming a
  target never turns a disabled outcome into a failure.
- `.agents/shared.md` "Home-scoped writes" (synced to `CLAUDE.md`) gains a
  qualifier: the zsh rc block goes to `$ZDOTDIR/.zshrc` when `ZDOTDIR` is
  absolute, which may lie outside `$HOME`.

## Risks / Trade-offs

- An absolute `ZDOTDIR` outside `$HOME` makes cospec write outside home → the
  user chose that directory for zsh; the docs and the home-scoped-writes rule
  say so, and the NO_AUTO_CONFIG opt-out remains.
- A user hit by the old bug has a block in `~/.zshrc` that zsh never read →
  re-running install wires the real file, and uninstall cleans both.
- The tests' sandbox sets `ZDOTDIR` to the temp home, so existing rows still run
  against one file; new rows set it explicitly.

## Operational surface

No server, container or secret is involved. The only runtime surface is the
user's own shell startup: the rc file zsh reads (`$ZDOTDIR/.zshrc` for an
absolute `ZDOTDIR`, else `~/.zshrc`). No bind address, connection limit or
binary arch changes; the wrapped OpenSpec binary is not spawned by install or
uninstall.
