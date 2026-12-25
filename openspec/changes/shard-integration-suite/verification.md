# Verification

## 1. Every test runs, split across eight runners [critical]

- [ ] 1.1 @runtime (agent) this PR's CI on `ubuntu-latest` (`pull_request`; the change edits `apps/cli/mise.toml`, so both suites are selected whole) -> the eight `ci-suites` shards together run every contract and integration file once, `ci-bun` runs the rest, `ci-gate` is green, and the run takes ten minutes or less
- [x] 1.2 @integration (agent) `bun test ./test/contract ./test/integration --shard=<n>/8` for each shard, recording the files it ran under a filter that matches no test -> each file in exactly one shard -> 133 files on disk, 133 recorded, none twice, none missing

## 2. Recorded durations

- [~] 2.1 @runtime (agent) `main`'s push run after the merge records both suites' durations and the next run cuts by them -> defer: only a push to `main` records durations, so this is observable only after the merge
