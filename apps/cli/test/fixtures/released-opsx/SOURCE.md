# released-opsx

Test data, never shipped (`apps/cli/package.json` `files` excludes `test/`).

Two files the pinned `@fission-ai/openspec` 1.17.0 binary (MIT, Copyright (c)
2024 OpenSpec Contributors, from
[Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec)) writes for
`openspec init --tools opencode,github-copilot` under its `core` profile with
delivery `both`, in a throwaway project and HOME, byte for byte:

- `.opencode/commands/opsx-propose.md`
- `.github/prompts/opsx-propose.prompt.md`

They sit beside the `vanilla-openspec` fixture's `.claude/` and `.agents/`
trees (the same run for `claude,codex`); `released-leftovers.ts` reads both.
They are output a release wrote, so the leftover tests plant them as unedited
leftovers. A pin bump that changes a template needs them re-taken the same way
(`init --tools <tool>` in a sandbox, copy the file), and
`released-output-coverage.test.ts` fails first when the pinned output stops
being recognised.

The directory is excluded from `bun fmt` (`bunfig.toml`, `hk.pkl`): the bytes
are what the tests treat as unedited release output.
