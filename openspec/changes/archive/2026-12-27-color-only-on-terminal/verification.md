# Verification

## 1. A redirected report has no colour codes [critical]

- [x] 1.1 @regression (agent) `test/integration/findings-color.test.ts`: `validate`, `apply`, `archive`, `sync-specs` and `view` with both streams piped and `NO_COLOR` deleted; run on the unfixed source and on the fix -> before: the four report commands write escapes to stdout, `view` does not; after: each prints its output, no escape in either stream. Observed: unfixed, the 4 report rows fail and the `view` row passes; fixed, all 5 pass
- [x] 1.2 @unit (agent) `test/unit/core/color.test.ts` over an injected stream and env: flag, `NO_COLOR` `1`, empty and unset, `isTTY` true, false and undefined -> colour only for a terminal with no flag and no non-empty `NO_COLOR`. Observed: 18 pass, 0 fail

## 2. A terminal keeps its colour [critical]

- [x] 2.1 @e2e (agent) `findings-color.test.ts`, the five commands on a pty -> the coloured mark and level of each report, and the bold title of `view`, are there, and without the codes the text equals the piped text. Observed: the 5 rows pass; each fails when that command's colour call is replaced with `false`
- [x] 2.2 @equivalence (agent) the four commands and `view` on a pty, from the unfixed source and from the fix, over one scratch project -> the two outputs are byte-identical. Observed: `cmp` finds validate, apply, archive, sync-specs (20 codes each) and view (44 codes) identical
- [x] 2.3 @integration (agent) `findings-color.test.ts`, each of the five commands on a pty with `2>file`, then with `>file` -> coloured on the terminal in the first; no escape in the file in the second. Observed: the 5 rows pass; each fails when that command asks about stderr; on the unfixed source the 4 report rows fail
- [x] 2.4 @integration (agent) `findings-color.test.ts`, each of the five commands on a pty under `--no-color`, then under `NO_COLOR=1` -> no escape, and the text equals the piped text. Observed: the 10 rows pass; each command's `NO_COLOR=1` row fails when its call asks about the terminal and the flag only

## 3. Docs

- [x] 3.1 @manual (agent) read the `--no-color` row of `apps/docs/reference/commands.md` against `core/color.ts` -> it names the terminal, `--no-color` and `NO_COLOR` conditions, and no other page states the rule. Observed: the row names all three conditions, as `colorEnabled` does; a `git grep` for colour, `NO_COLOR` and ANSI over `apps/docs`, `docs` and the READMEs finds no other statement of the rule; `mise run agents:check` passes
