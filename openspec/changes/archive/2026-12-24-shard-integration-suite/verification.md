# Verification

## 1. Every test runs, split across eight runners [critical]

- [x] 1.1 @runtime (agent) this PR's CI on `ubuntu-latest` (`pull_request`; the change edits `apps/cli/mise.toml`, so both suites are selected whole) -> the eight `ci-suites` shards together run every contract and integration file once, `ci-bun` runs the rest, and `ci-gate` is green -> PR #165 run 51727319745: the shards ran 135 distinct files, each once, 5753 pass, 6 skip, 0 fail; `ci-bun` green in 1m58s; `ci-gate` green
- [x] 1.2 @integration (agent) `bun test ./test/contract ./test/integration --shard=<n>/8` for each shard, recording the files it ran under a filter that matches no test -> each file in exactly one shard -> 133 files on disk, 133 recorded, none twice, none missing

## 2. Recorded durations

- [~] 2.1 @runtime (agent) `main`'s push run after the merge records both suites' durations, and a later run cuts by them and takes ten minutes or less (this PR's run, cut by file count, took 10m11s, its shards from 3m35s to 9m43s) -> defer: only a push to `main` records durations, so this is observable only after the merge
