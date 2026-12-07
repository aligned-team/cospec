# released-output

Test data, never shipped (`apps/cli/package.json` `files` excludes `test/`).

These six files are copied byte for byte from `test/fixtures/released-output/`
in [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec) at tag
v1.17.0, licensed MIT (Copyright (c) 2024 OpenSpec Contributors; the notice is
reproduced in `apps/cli/THIRD-PARTY-LICENSES.md`). They are output that
OpenSpec releases wrote:

- `v0.23.0-CLAUDE.md`, `v0.23.0-claude-command-apply.md`,
  `v0.23.0-claude-command-archive.md`, `v0.23.0-claude-command-proposal.md`:
  0.23.0 `init` output for the Claude root block and the three pre-opsx Claude
  commands.
- `v1.0.0-claude-command-opsx-explore.md`: 1.0.0 `/opsx:explore` command.
- `v1.0.0-codex-prompt-opsx-new.md`: 1.0.0 Codex prompt.

The files are excluded from `bun fmt` (`bunfig.toml`, `hk.pkl`): their bytes,
line endings included, are what the tests treat as unedited release output.
Never edit them; re-copy them from the upstream tag if the pin's tag changes
them.
