# Tasks

## 1. Published results

- [x] 1.1 Publish the combined report with
      `mise run bench -- --publish-from <report dir>` from a clean checkout of
      `ae73360`, and verify that `packages/bench/RESULTS.md` and the README
      bench block name that commit on `main`, list both groups of cells by
      commit, all seven models and no skipped cells, and carry no `WARNING`
      banner
- [x] 1.2 Format both files with `mise run format:fix` and verify their tables
      are intact and no other file outside this change's record changed

## 2. Checks

- [x] 2.1 Run `mise run format:check`, `mise run agents:check`,
      `mise run generate:check` and `mise run test:bench` and verify each
      passes. The archive commit follows this one
