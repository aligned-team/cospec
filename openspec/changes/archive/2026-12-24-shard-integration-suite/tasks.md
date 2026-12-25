# Tasks

## 1. Shards

- [x] 1.1 Move the setup `ci-bun` and the shards share into
      `.github/actions/setup-tests`, and verify both jobs use it and
      `actionlint` passes
- [x] 1.2 In `ci.yml`, run the contract and integration suites in eight
      `ci-suites` shards cut by one set of recorded durations, take the
      integration steps out of `ci-bun`, have `ci-gate` require `ci-suites`, and
      verify `actionlint` passes
- [x] 1.3 Cut both suites into eight shards locally with a filter that matches
      no test, and verify every test file lands in exactly one shard
- [x] 1.4 Run every selected suite's files in one `bun test` in
      `run-changed.ts`, and verify `support-test-scope.test.ts` passes and a
      `--base` run over two suites starts one run holding both

## 2. Docs

- [x] 2.1 Describe the split in `CONTRIBUTING.md`, `.agents/shared.md` (then
      `mise run agents:sync`) and the comment in `apps/cli/mise.toml`, and
      verify `agents:check` passes. The archive commit follows this one
