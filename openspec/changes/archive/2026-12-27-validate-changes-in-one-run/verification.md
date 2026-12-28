# Verification

## 1. One OpenSpec run answers for every change [critical]

- [x] 1.1 @integration (agent) `test/integration/validate-sweep-overlap.test.ts`, every OpenSpec run a stub: `validate --all`, `validate` and `validate --changes --specs` over three changes -> two runs, `--specs` then `--changes`, in flight together, and the report's order kept -> 26 pass, 0 fail; for each of the three argvs over three changes the runs are `--specs` then `--changes`, both in flight before either is ended, and the items come in the order c1, c2, c3, s1, s2
- [x] 1.2 @integration (agent) the same file: one change to ask for, and none -> no `--changes` run; one change is asked for alone -> pass: one change and a chore start `--specs` and `c1`; a chore alone starts `--specs` only
- [x] 1.3 @integration (agent) the same file: no flag, `--concurrency 2`, a bad value and `--concurrency 1` -> the bound is passed to the one run, never more than two runs in flight, and at 1 the changes go before the specs, never two at once -> pass: the run ends in `--changes --concurrency 6` (no flag, `abc`) or `2`, the peak is 2 runs, and at 1 the order is `--changes`, `--specs` with a peak of 1
- [x] 1.4 @integration (agent) the same file: four changes, cospec's own check of each recorded beside the runs started -> the `--changes` run starts after the second check and before the third -> pass: check c1, check c2, run `--changes`, check c3, check c4; the row fails when the run is started a tick later

## 2. Each change gets the findings of a run of its own [critical]

- [x] 2.1 @integration (agent) `test/contract/validate-changes-one-run.test.ts`, the pinned OpenSpec, runs counted: many shapes of change and a namespace folder -> each item equals `validate <change> --type change`, from one run -> 3 pass, 0 fail; 23 shapes and the namespace folder give one `--changes` run, and each item equals the one-change answer
- [x] 2.2 @integration (agent) the same file: a change the one run cannot read past, a name OpenSpec reads as an option or a path, and living specs it cannot list -> exactly those changes are asked for alone, every change when the specs cannot be listed, and their findings are equal -> pass: `back\slash`, `links-out` and `links-to-itself` alone are asked for again and match; with a linked living spec no `--changes` run starts and exactly the changes that carry the refusal are asked for

## 3. A failure is today's answer

- [x] 3.1 @integration (agent) `test/integration/validate-sweep-overlap.test.ts`: the one run refused, failing in text, killed, answering no report, or leaving a change out -> the changes not answered for are asked for alone, one at a time, and the command exits as before -> pass: a refusal, a text failure, a kill, no report and a spawn error each ask c1, c2, c3 one at a time; a change left out or not read past is the only one asked again, one whose only finding is no delta or the `skip_specs` conflict is not; a `TypeError` from the run propagates
- [x] 3.2 @integration (agent) the same file: a change's failure, a sweep's failure, and both -> the change's error wins, a sweep failure is reported after the changes, nothing starts after a failure, and no run is left -> pass: the change's error wins over the sweep's, the sweep's is printed after the changes, nothing starts after a failure and the command waits for the sweep
- [x] 3.3 @integration (agent) the same file: cospec's own check of a later change throws while the `--changes` run is in flight -> the command waits for that run, then ends with the error -> pass: the command has not ended while the run is held, and rejects with the `TypeError` after it; the row fails without the wait

## 4. Behavior is unchanged

- [x] 4.1 @equivalence (agent) stdout, stderr and exit code of compiled binaries from main and the branch over the bulk argvs, with and without `--json`, `durationMs` masked, over scratch projects with many shapes of change -> the same -> 13 argvs over `shapes`, p1, p2, p4, p16, p40 (78 rows) and over projects of 4 and 16 changes with a `skip_specs` conflict, a linked or an unreadable living spec (78 rows): 0 differences. Over four variants of `shapes` with option-like names and linked or unreadable living specs (52 rows): 49 the same and 3 on the option-like names that differ only in which failing change is reported; 12 runs of main gave both answers (11 and 1), the branch always the first in name order
- [x] 4.2 @runtime (agent) a child-process trace of `validate --all --strict` from the branch over several changes -> one `--specs` run and one `--changes` run, the second starting before the first has ended -> 16 changes: 2 runs, `--specs` 59 to 227 ms and `--changes --concurrency 6` 83 to 248 ms; main makes 17 runs over the same project

## 5. The docs say how a bulk run asks

- [x] 5.1 @manual (agent) read `apps/docs/reference/validation-rules.md`, `commands.md` and `docs/validation.md` -> each says a bulk run asks for its changes in one run and what `--concurrency` bounds -> read all three: each says a bulk scope with two or more changes asks for them in one `--changes` run; validation-rules.md and commands.md say `--concurrency` bounds the changes validated at once, with the specs beside them above 1, and docs/validation.md says the bound is passed to that run; `test/unit/docs` and the validate unit file: 86 pass, 0 fail
