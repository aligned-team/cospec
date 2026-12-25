# Tasks

## 1. test(cli): keep the repository's telemetry setting out of tests

- [x] 1.1 Delete `OPENSPEC_TELEMETRY` in the first-load block of
      `isolate-machine-state.ts`, say why in its header list, and verify with a
      new row in `support-machine-isolation.test.ts`: a nested `bun test`
      started with other values of both variables sees, in `process.env` and in
      a bare `Bun.spawnSync` child, `OPENSPEC_TELEMETRY` unset and
      `OPENSPEC_NO_COMPLETIONS` `1`. The telemetry assertion fails without the
      deletion

## 2. chore: keep first-run notices out of the home folder

- [x] 2.1 Add `OPENSPEC_NO_COMPLETIONS = "1"` and `OPENSPEC_TELEMETRY = "0"` to
      `mise.toml` `[env]` with a short comment, and verify on a pseudo-terminal
      with a sandbox home that a source run of cospec and the pinned OpenSpec
      1.17.0 create `openspec/config.json` without the pair and no such file
      with the values `mise exec` exports
- [x] 2.2 Check the consumers of the two variables and verify that the opt-out,
      completion, oracle and environment-inheriting test files give the same
      results with the variables unset, set to the pair and set to other values,
      and that `mise run lock:check` passes
- [x] 2.3 State the rule under "Home-scoped writes" in `.agents/shared.md`,
      claiming only what 2.1 shows, run `mise run agents:sync`, and verify
      `mise run agents:check` passes. The archive commit follows this one
