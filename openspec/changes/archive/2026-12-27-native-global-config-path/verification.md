# Verification

## 1. No OpenSpec run for the path [critical]

- [x] 1.1 @integration (agent) record every OpenSpec argv of `init`, `update`, `update --check`, `update --dry-run`, `doctor`, `doctor --json` and a rootless `list --json` -> global-config-spawns.test.ts: 7 spawn rows failed on the unfixed code (`config path` recorded, twice for `doctor`), 11 pass after
- [x] 1.2 @integration (agent) `init --cwd <missing>`, `update --check --cwd <no search permission>` and a line break in `XDG_CONFIG_HOME` -> the 3 refusal rows and the relative-path row passed before and after the change

## 2. The same path and the same behavior [critical]

- [x] 2.1 @integration (agent) over a table of environments, with and without `--cwd`, compare the pinned binary's `config path` with `globalConfigPath` and with the path cospec's reader reports -> global-config-path.test.ts: 10 environments, with and without `--cwd`, 10 pass
- [x] 2.2 @unit (agent) `globalConfigPath` for Windows (platform passed in), empty and relative values and a trailing slash -> unit/core/global-config.test.ts: 8 pass
- [x] 2.3 @equivalence (agent) base and changed source over missing, unreadable and malformed config files, relative `XDG_CONFIG_HOME` and `HOME`, and bad directories -> 110 commands (missing, file, mode 000 and 444 directories; unreadable, invalid and array config; relative XDG_CONFIG_HOME and HOME; line break): stdout, stderr, exit codes and file lists identical
- [x] 2.4 @equivalence (agent) the existing root, global-profile, installation-discovery, completion and passthrough test files -> root 97, global-profile 15, installation-discovery 21, completion-tip 70, passthrough 54 pass; edits are header comments and the moved globalConfigDir block
