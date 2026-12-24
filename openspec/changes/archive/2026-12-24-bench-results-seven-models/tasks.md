# Tasks

## 1. Published results

- [x] 1.1 Publish the full-matrix report with
      `mise run bench -- --publish-from <report dir>` from a clean checkout of
      the commit that produced it, and verify that `packages/bench/RESULTS.md`
      and the README bench block name that commit on `main`, list seven models
      and no skipped cells, and carry no `WARNING` banner
- [x] 1.2 Format both files with `mise run format:fix` and verify their tables
      are intact and no other file changed

## 2. Duration in the docs

- [x] 2.1 Say in the mechanical metrics section of `docs/bench.md` what duration
      measures and how far it can be compared, and verify with
      `mise run format:check`

## 3. Checks

- [x] 3.1 Run `mise run agents:check`, `mise run generate:check` and
      `mise run test:bench` and verify each passes. The archive commit follows
      this one
