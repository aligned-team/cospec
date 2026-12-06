# Tasks

## 1. Regression tests first

- [x] 1.1 Rewrite the "home-derived" row in
      `test/unit/core/completion-install.test.ts` (keep its XDG_CONFIG_HOME fish
      assertion) and add the ZDOTDIR rows (absolute, empty, relative, tilde,
      trailing slash, equal to home, Oh My Zsh); verify the new rows fail on the
      current installer with
      `bun test test/unit/core/completion-install.test.ts`
- [x] 1.2 Add unit rows for uninstall (block in both files, OpenSpec block
      untouched, failure names the file) and for install through a symlink and
      uninstall through a symlink; verify they fail before the fix in the same
      file
- [x] 1.3 Add a `ZDOTDIR=<absolute tmp>` row and a symlink row to
      `test/integration/completion-install.test.ts`; verify they fail before the
      fix with `bun test test/integration/completion-install.test.ts`

## 2. Installer and receipts

- [x] 2.1 Resolve the zsh rc candidate list from `ctx.env.ZDOTDIR` in
      `core/completions/install.ts`, install writing the first and uninstall
      cleaning both, and rewrite the header comment; verify with
      `test/unit/core/completion-install.test.ts` passing
- [x] 2.2 Name the resolved target in the install and uninstall receipts when
      the rc file is a symlink, and name both files in the uninstall prompt, in
      `commands/completion.ts`; verify with
      `test/integration/completion-install.test.ts` passing
- [x] 2.3 Treat an rc candidate `uninstall` cannot read as holding no block
      (`readUninstallRc` in `core/completions/install.ts`), and name the
      resolved target at the end of a link chain on every outcome (success,
      failure, `NO_AUTO_CONFIG`, failed removal) through `namedRc`, used by
      `commands/completion.ts`; verify with
      `test/unit/core/completion-install.test.ts`,
      `test/unit/commands/completion-command.test.ts` and
      `test/integration/completion-install.test.ts` passing

- [x] 2.4 Read each hop of a dangling link chain against the physical directory
      holding its link (`linkTarget` in `core/completions/install.ts`, with
      `realpathSync.native` so a `..` is the kernel's), and keep the link
      receipt and the unreadable-candidate rule for every shell, reworded in the
      design, the proposal and the spec; verify with
      `test/unit/core/completion-install.test.ts` and
      `test/integration/completion-install.test.ts` passing

- [x] 2.5 Make `main` the floor for uninstall: only ENOENT, ENOTDIR, ELOOP and
      EISDIR skip a candidate (`NOT_A_FILE_CODES` in
      `core/completions/install.ts`), so an unreadable primary rc file or extra
      `~/.zshrc` (EACCES, EPERM) is reported with exit 1; and under
      `OPENSPEC_NO_AUTO_CONFIG=1` an unresolvable link is left unnamed with no
      warning; stated in the spec, design, proposal and docs; verify with
      `test/unit/core/completion-install.test.ts` and
      `test/integration/completion-install.test.ts` passing

## 3. Docs

- [x] 3.1 Update `apps/docs/guide/installation.md` (rc table row, replace the
      home-directory paragraph, uninstall cleans `~/.zshrc`, the
      `NO_AUTO_CONFIG` switch for managed dotfiles, unreadable candidates and
      link receipts), the `CLAUDE.md` "Home-scoped writes" qualifier and
      `.agents/shared.md`; verify with `mise run agents:sync` then
      `mise run agents:check` and `mise run docs:build`. The archive commit
      follows this one
