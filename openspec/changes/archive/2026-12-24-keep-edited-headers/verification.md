# Verification

## 1. An edited header is kept [critical]

- [x] 1.1 @regression (agent) run `test/integration/edited-header.test.ts` against the unfixed source and against the fix (skill, Markdown command and agent file; changed, added and removed header lines; every removal path) -> 2026-12-24: unfixed source 1 pass, 11 fail (the passing row is "replaced"); fixed source 12 pass, 0 fail. The file has since gained rows: 23 pass, 0 fail on the final source
- [x] 1.2 @e2e (agent) in a sandboxed scratch project, change a skill's `description:` and run `update --check`, `update --dry-run`, `doctor`, `update` and `update --force` -> 2026-12-24: `--check` exit 1 with `preserved-modified`; `--dry-run` plans `add ...SKILL.md.cospec-new (claude: user-modified)`, exit 0; `doctor` WARNING drift "has been hand-edited"; `update` keeps the edit, exit 0; `update --force` gives `forced` and the edit is gone
- [x] 1.3 @regression (agent) lines taken out so that another tool's header is left (Claude without `category` and `tags`, Auggie without `argument-hint`, the delivery removal, the side file), and every line, key and pair of keys taken out of every generated header of every tool row and release; run with the headers of all places pooled, then as fixed -> 2026-12-24: pooled, 17 rows of `released-headers.test.ts` and `edited-header.test.ts` fail; fixed, `released-headers.test.ts` 62 pass and `edited-header.test.ts` 15 pass, 0 fail

## 2. An unedited project is not reported as edited [critical]

- [x] 2.1 @e2e (agent) for every published release, `init` a sandboxed project with that release's binary and run the fixed source's `update` over it -> 2026-12-24: all 25 releases from 0.1.1 to 1.0.0: exit 0, 0 failed, no `preserved-*` outcome; the 1.0.0 project is `unchanged` for all 1012 files. With `argument-hint`, or `category` and `tags`, deleted from the 1.0.0 project's commands: 144 files edited, 144 `preserved-modified`, 868 `unchanged`. Run again on the final source: all 25 releases have 0 failed, no `preserved-*` outcome, no `sidecarKept` and no side file; 1.0.0 is `unchanged` for all 1012 files
- [x] 2.2 @unit (agent) `test/unit/harness/released-headers.test.ts` builds a file from each release's headers, plain, with CRLF and a BOM, and with one header character changed -> 2026-12-24: every header of the 25 releases is `managed` where its release wrote it, plain and with CRLF and a BOM, `modified` with one character changed, under LF and CRLF
- [x] 2.3 @runtime (agent) `mise run vendor:released-headers --all` twice -> 2026-12-24: both runs exit 0 and read 25 releases (7 groups, 148 released headers, 109 canon headers); `cmp` of the table and the fixture between them: identical. A run without `--all` read 0 releases and wrote the same bytes
- [x] 2.4 @equivalence (agent) `mise run generate` on the fixed tree -> 2026-12-24: `mise run generate` says everything up to date and `git status` lists no generated file; `generate:check` no drift
- [x] 2.5 @regression (agent) command files that stand under two tools' names (a linked folder, two folders linked to a third, a linked file, a hard link): sandboxed projects made by the published 1.0.0 binary, `update` run twice by 1.0.0 and by the fixed source, plus the linked-folder rows of `edited-header.test.ts` -> 2026-12-24: fixed source and 1.0.0 give the same outcome counts and side-file counts in every layout, also after a body edit with `kilocode,command-code` and `cursor,kilocode`; no `sidecarKept`. Without the change the 8 new rows fail; with it `edited-header.test.ts` 23 pass, 0 fail

## 3. A side file cospec did not write is left alone [critical]

- [x] 3.1 @regression (agent) the side-file rows of `edited-header.test.ts`: hand-merged side files beside a skill, a schema and a TOML command -> 2026-12-24: on the unfixed source the side files are overwritten and the rows fail; on the fix all three are byte-identical and named
- [x] 3.2 @e2e (agent) edit every managed file of 0.1.1, 0.6.0, 0.9.0, 0.12.1 and 1.0.0 projects, let that release write its side files, then run the fixed `update` -> 2026-12-24: side files left by 0.1.1 (91), 0.6.0 (121), 0.9.0 (121), 0.12.1 (1012) and 1.0.0 (1012): 0 kept as the user's

## 4. Docs

- [x] 4.1 @manual (agent) read the changed pages and `.agents/shared.md` against the observed output, and run `mise run agents:check` and `mise run docs:build` -> 2026-12-24: the pages state both rules, checked against a sandboxed run of the fixed source (header edit, merged, unreadable and `--force` cases; receipts, `--dry-run` note, `sidecarKept`); `agents:check` and `docs:build` exit 0, the docs unit tests 67 pass, 0 fail
