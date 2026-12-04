# Verification

## 1. Discovery [critical]

- [x] 1.1 @regression (agent) run `update --check` from a nested worktree without `openspec/` and from `src/deep`; fails on main with `no openspec/ directory` -> exit 0 for both; stdout carries `Installation: <repo> (another git checkout)` from the bare worktree and `Installation: <repo>` from `src/deep` (installation-discovery integration test, regression row; both cwds were refused before the fix)
- [x] 1.2 @integration (agent) cwd table (root, subdir, worktree with and without `openspec/`, plain subdir) over `update --check --json`, `update --dry-run --json`, `doctor --json` -> 5 cwd rows pass: `installation.path`, `chosenBy` and `found` equal across the three commands, `doctor`'s folded `root.path` equals it, notice only on the two worktree rows
- [x] 1.3 @unit (agent) `findInstallations` order, `otherCheckout` flags, bare-`openspec/` skip and the `findQualifyingRoot` invariant -> 21 unit assertions pass in test/unit/core/installation-discovery.test.ts, including the `resolveRoot` equality for four cwds

- [x] 1.4 @regression (agent) `update --cwd <missing>` and `doctor` with a global `defaultStore` and no local installation -> `update --cwd <missing>` prints `no openspec/ directory at <missing>` and exits 1 (spawn ENOENT before the fix); `doctor --json` reports `installation.path` equal to `root.path` with `chosenBy: store`, and the human header names the store, never `none`; both rows failed with the fixes reverted
- [x] 1.5 @regression (agent) review threads: `doctor` from a bare `openspec/` directory with a global `defaultStore`, and `update --dry-run --json` from a directory with no installation -> `doctor --json` reports `installation.path` equal to `root.path` (the store) with `chosenBy: store`, and the header names the store, not the bare directory; the dry-run refusal document ends with `installation` `{path: null, chosenBy: none, found: []}`; both rows failed with the source fixes reverted

## 2. Prompt

- [x] 2.1 @e2e (agent) pty `update` answering `2` then the default -> `2` regenerated the parent (`.cospec-new` written, worktree hash unchanged, list order `1) <wt>` before `2) <repo>  (another git checkout)`); `\r` acted on the worktree with the parent hash unchanged
- [x] 2.2 @e2e (agent) pty `doctor` with drift only in the parent, answering `2` then the default -> `2` shows `Installation: <repo> (another git checkout)` and the parent-only `cospec-propose` drift finding; the default answer checks the worktree and prints `All checks passed.`, so a wrong target would fail one of the two
- [x] 2.3 @e2e (agent) pty `update --check` -> exit 1 on drift, no `Which installation?` text, the `installations found; acting on the nearest` notice and `Installation: <wt>` present
- [x] 2.4 @unit (agent) `chooseInstallation` with an injected `ask` (invalid answer, EOF, default) -> `chooseInstallation` unit rows pass: empty answer, number, invalid then valid, EOF to nearest plus notice, no prompt, single candidate, bare-cwd fallback

## 3. Explicit target

- [x] 3.1 @integration (agent) `update .` and `update <repo>` from the worktree -> `update .` and `update <repo>` from the worktree print no notice and write a `.cospec-new` only in the target; the other tree hash is unchanged; `update ./src` is refused with the unchanged message; contract/upstream-spellings stays green

## 4. Settings source

- [x] 4.1 @integration (agent) global `delivery: skills` versus nothing set across update, check and doctor -> global `delivery: skills` prints `Settings: machine-global config <path> (delivery skills)` on update, update --check and doctor with source `global` and removes the command files on `update`; nothing set or `workflows` alone prints `project defaults` with source `project`

## 5. JSON additivity

- [x] 5.1 @integration (agent) key-oracle dry-run row, doctor-parity rows and profiles rows under `mise run test:changed -- contract integration` -> contract suite 3285 pass after one fix (doctor `--cwd <missing>` refusal now runs before the settings read), key-oracle, reachability, doctor-parity and profiles rows green; integration suite green

## 6. Docs

- [x] 6.1 @manual (agent) `commands.md` update/doctor rows, `configuration.md`, `docs/stores.md` updated and `shared.md` synced -> commands.md update/doctor rows, configuration.md, docs/stores.md and shared.md updated; agents:sync, agents:check and docs:build pass
