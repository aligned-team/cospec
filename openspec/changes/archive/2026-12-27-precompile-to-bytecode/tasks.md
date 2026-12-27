# Tasks

## 1. perf(cli): test that the executable starts from stored bytecode

- [x] 1.1 Add the rows to `test/integration/openspec-in-executable.test.ts` that
      count modules parsed for `--version` and `schemas`; verify they fail
      without the flags

## 2. perf(cli): precompile the executable to bytecode

- [x] 2.1 Add `--bytecode --format=esm` to `release.yml` (the compile step's
      command and comment only), `ci.yml`, `apps/cli/mise.toml` and
      `test/fixtures/compiled-binary.ts`, and require both in
      `test/unit/compile-autoload-flags.test.ts`; verify that test passes and
      names a site that lacks them, and that the rows of 1.1 pass
- [x] 2.2 Make `scripts/smoke-windows.ps1` fail when a process parses a module
      of the executable; verify it with
      `test/integration/smoke-windows.test.ts`, and under pwsh in a Linux
      container against a binary without the flags, one with them, and one with
      part of its stored bytecode rejected
- [x] 2.3 Build the eight targets in a Linux x64 container, run the ones that
      run here, compare two builds byte for byte, and compare command lines
      before and after; verify by recording each result in `verification.md`
- [x] 2.4 Run the benchmark again on the compiled binaries and verify the
      proposal's Benchmarks table holds the measured numbers

## 3. perf(docs): name the bytecode flags where the compile flags are listed

- [x] 3.1 Name the flags in `docs/release.md`, `docs/architecture.md` and
      `.agents/shared.md`, then `mise run agents:sync`; verify
      `mise run agents:check` passes
