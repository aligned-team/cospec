# Tasks

## 1. Launcher

- [x] 1.1 fix(cli): keep the npm launcher alive until the binary ends
      (`bin/cospec.js` and its header, `test/integration/npm-launcher.test.ts`,
      `test/fixtures/npm-layout.ts`, the test-scope lists) and verify the signal
      rows fail on the old launcher and every row passes on the new one
- [x] 1.2 fix(cli): resolve the review findings (PID 1, a keyboard signal before
      the binary starts, unnamed signals, start overhead) and verify each new
      row fails on the launcher without its fix

## 2. Windows

- [x] 2.1 ci: run the npm launcher against the Windows binary
      (`scripts/smoke-windows.ps1 -Launcher`, `ci.yml` step and path filter) and
      verify the script passes and fails as expected in a pwsh container

## 3. Docs

- [x] 3.1 docs(cli): say how the npm launcher ends on a signal
      (`apps/docs/reference/commands.md`, `docs/release.md`) and verify
      `mise run docs:build` passes. The archive commit follows this one
