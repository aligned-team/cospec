# Verification

## 1. The picker leaves the project alone [critical]

- [x] 1.1 @regression (agent) pty run of `cospec config profile` in a project holding OpenSpec's and cospec's files, changing the delivery, in `test/contract/config-profile-handover.test.ts`, on the unfixed and fixed code -> unfixed: the run stops at `? Apply changes to this project now? (Y/n)` and the driver kills it at 20 s; fixed: passes, no question, project tree unchanged, global config `delivery: skills`, exit 0
- [x] 1.2 @equivalence (agent) the pinned binary itself, same project and keys, in the same file -> pinned 1.17.0 under Node asks `Apply changes to this project now?`, exits 0 on yes and removes files under `.claude/commands/opsx/`
- [x] 1.3 @e2e (agent) "Keep current settings" in a project whose config has drifted -> unfixed: fails; fixed: passes, `No config changes.` and no `Global config is not applied to this project`, while the pinned binary prints it

## 2. The temporary directory and the config file

- [x] 2.1 @unit (agent) in-process `runHandover` with `Bun.spawn` recorded -> child cwd is an empty directory outside the project, `PWD` equals it, it is gone after exit 0, 1, 130 and a spawn that throws; `config edit` keeps the invocation directory -> unfixed: the four `config profile` rows fail; fixed: all five rows pass
- [x] 2.2 @e2e (agent) pty runs ending in Ctrl-C, Ctrl-D, SIGTERM and SIGQUIT to cospec -> exit 130, 130, 143 and 131, `TMPDIR` empty; without the signal listeners the SIGTERM row fails, and without SIGQUIT among them the SIGQUIT row fails
- [x] 2.3 @integration (agent) pty run with a relative `XDG_CONFIG_HOME` -> passes; without the resolve against the invocation directory it fails
- [x] 2.4 @integration (agent) pty runs with a relative `XDG_CACHE_HOME`, and with a relative `TMPDIR` and an unwritable cache -> both exit 0 and save the change; with the relative cache paths left as they were, both fail
- [x] 2.5 @integration (agent) `TMPDIR` missing on a pty, and in-process missing, a file, too long a name, a link to itself and unwritable, in the same file -> all pass, the directory is in cospec's cache and gone afterwards; with `mkdtemp` under the temp dir only, all six fail

## 3. The note

- [x] 3.1 @e2e (agent) pty runs inside and outside a project -> one note each; inside names `cospec update` and "this project", outside is the existing note -> passes: one `note:` line in each, the outside one equal to the existing note
- [x] 3.2 @unit (agent) `insideProject` rows in `test/unit/commands/config-args.test.ts` -> true at a root, in a subdirectory, for a bare `openspec/` in the cwd and for an unsearchable one there; false outside, for a parent's bare `openspec/` and below an unsearchable root. `config-args.test.ts` 43 pass, 0 fail
