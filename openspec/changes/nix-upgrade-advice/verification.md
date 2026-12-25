# Verification

## 1. A Nix install gets words, never a command [critical]

- [x] 1.1 @regression (agent) run `test/integration/nix-install.test.ts` on the source of `main` with #159 and on this branch: a compiled cospec at a `/nix/store` path, `version --check` and `--check --json` against a local registry answering 999.0.0 -> main: the two version rows and the `feedback` row fail, the `install` row passes; branch: 4 pass, 0 fail
- [x] 1.2 @unit (agent) `detectInstall` rows in `test/unit/commands/version.test.ts` for each path shape (store path, link into the store, launcher marker, mise path, look-alike paths, source run), and `realExecPath` on a real symlink and a missing path -> `version.test.ts` 57 pass, 0 fail; `nix` only for a store real path
- [x] 1.3 @e2e (agent) in a throwaway Linux container, run this branch's compiled binary placed under `/nix/store` through a symlink outside it, with a local registry answering 999.0.0 -> oven/bun:1.4.4 linux-arm64, `--network none`, link in `~/.nix-profile/bin`: `cospec 1.0.0 (nix)`, the sentence, `command: null`, exit 0; no `cospec install` offered
- [x] 1.4 @integration (agent) `feedback hello` from the same compiled binary with no `gh` on PATH, read the environment line of the printed report -> `darwin arm64, nix`; with `feedback.ts` reading `currentInstall` instead, the row fails with `darwin arm64, standalone`

## 2. `cospec install` does not change

- [x] 2.1 @unit (agent) `detectChannel` and `installerEnv` rows for a store binary, plain, from mise and from the npm launcher -> `version.test.ts` 57 pass: `standalone` with its own directory, `mise`, `npm-global`
- [x] 2.2 @e2e (agent) in the same kind of container, run `install` and `install 1.2.3` from builds of `main` with #159 and of this branch at the same store path, with a local installer that only prints what it was given -> the two outputs are identical, exit 0, installer aimed at the store `bin` directory; `COSPEC_INSTALL_DIR=/opt/c` passes through in both; `install.ts` has no diff from that base

## 3. Other installs and the docs

- [x] 3.1 @unit (agent) the existing `version.test.ts` expectations, unchanged, plus no `advice` key on a standalone document or on a Nix document that is not `available` -> `version.test.ts` 57 pass with every earlier expectation unchanged; no `advice` key in either case
- [x] 3.2 @manual (agent) build the docs site and read the two changed pages -> `mise run docs:build` exit 0; both pages state type `nix` and `update.advice`, the Nix section says how to update, and neither says `install` refuses; `nix profile upgrade cospec` and `nix flake update cospec` both ran with Nix 2.35.6 in a throwaway `nixos/nix` container, exit 0
