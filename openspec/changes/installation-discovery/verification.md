# Verification

## 1. Discovery [critical]

- [ ] 1.1 @regression (agent) run `update --check` from a nested worktree without `openspec/` and from `src/deep`; fails on main with `no openspec/ directory` -> exits 0 and prints `Installation:` naming the parent root
- [ ] 1.2 @integration (agent) cwd table (root, subdir, worktree with and without `openspec/`, plain subdir) over `update --check --json`, `update --dry-run --json`, `doctor --json` -> equal `installation.path` and `found`, notice only on two-candidate rows
- [ ] 1.3 @unit (agent) `findInstallations` order, `otherCheckout` flags, bare-`openspec/` skip and the `findQualifyingRoot` invariant -> all assertions pass

## 2. Prompt

- [ ] 2.1 @e2e (agent) pty `update` answering `2` then the default -> the chosen tree is regenerated and the other tree's hash is unchanged
- [ ] 2.2 @e2e (agent) pty `doctor` answering `2` -> output names the parent installation and reports its drift
- [ ] 2.3 @e2e (agent) pty `update --check` -> no `Which installation?` text and the stderr notice is present
- [ ] 2.4 @unit (agent) `chooseInstallation` with an injected `ask` (invalid answer, EOF, default) -> picks as specified

## 3. Explicit target

- [ ] 3.1 @integration (agent) `update .` and `update <repo>` from the worktree -> no notice and only the target tree changes; the `update ./missing` row stays green

## 4. Settings source

- [ ] 4.1 @integration (agent) global `delivery: skills` versus nothing set across update, check and doctor -> `Settings: machine-global config <path> (delivery skills)` with source `global`, versus `project defaults` with source `project`

## 5. JSON additivity

- [ ] 5.1 @integration (agent) key-oracle dry-run row, doctor-parity rows and profiles rows under `mise run test:changed -- contract integration` -> only the extra `installation` key differs

## 6. Docs

- [ ] 6.1 @manual (agent) `commands.md` update/doctor rows, `configuration.md`, `docs/stores.md` updated and `shared.md` synced -> `mise run agents:check` and `mise run docs:build` pass
