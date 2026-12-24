# Tasks

## 1. fix(cli): stop taking cmd.exe for PowerShell

- [ ] 1.1 Add the unit rows (Windows values with and without a per-user folder,
      `pwsh` on macOS and Linux, `run()` under the cmd.exe environment) and
      verify the cmd.exe rows fail on the unfixed code
- [ ] 1.2 Make `detectShell` and `resolveShell` take the environment and the
      platform, apply design's Windows rule, word the win32 refusal, update the
      tip's caller in `cli.ts`, and verify
      `test/unit/commands/completion-command.test.ts` passes
- [ ] 1.3 Add `test/contract/shell-detection.test.ts` comparing cospec with the
      pinned binary's detection, the cmd.exe rows as the one named difference,
      and verify it passes

## 2. docs(cli): say how PowerShell is detected on Windows

- [ ] 2.1 State the rule and its limits in `guide/installation.md`, update the
      two completion rows of `reference/commands.md`, add a "Shell detection"
      section to `concepts/how-it-relates-to-openspec.md`, and verify
      `mise run docs:build` exits 0. The archive commit follows this one
