# Verification

## 1. The specs run beside the changes [critical]

- [x] 1.1 @integration (agent) `test/integration/validate-sweep-overlap.test.ts`, each delegated run held until the test ends it: `validate --all`, `validate` and `validate --changes --specs`, and a bound of 2 over three changes -> the specs' run starts before any change run has ended, and the report lists changes, then specs; observed: `bun test` of the file, 11 pass 0 fail; on the unchanged code the four overlap rows failed, the specs' run not yet started
- [x] 1.2 @integration (agent) the same file at bounds 2 and 1, and with a refused sweep -> never more runs in flight than the bound, the per-spec runs one at a time in the sweep's slot, and at bound 1 the changes in order, then the specs; observed: the same run: peak 2 at bound 2, with and without a refused sweep; at bound 1 the starts were `c1`, `c2`, `--specs` with peak 1

## 2. A failure is today's answer

- [x] 2.1 @integration (agent) the same file: a change failure beside a sweep that passes or fails, and a sweep failure alone -> the change's error wins; a sweep failure is reported after every change has run; no unhandled rejection; observed: the same run: stderr was `Error: the change failed` beside a failed sweep and `Error: the sweep failed` alone, after `c1`, `c2`, `c3` had all started; no unhandled rejection was reported
- [x] 2.2 @unit (agent) `mapPool` at bound 2 with a failing first item (`test/unit/commands/validate.test.ts`), and the command after a change's failure -> no further item starts, and the rejection, with the first failure, comes only after the runs in flight have ended; observed: unit file 20 pass 0 fail, the new row red on the old `mapPool`; after a change's failure only two runs had started and the command had not ended while one was held; during the one-by-one fallback no second spec was asked for

## 3. Behavior is unchanged

- [x] 3.1 @equivalence (agent) text, `--json`, `--report findings` and `--report findings --json` of `validate --all --strict` over a scratch project, from main and from the branch -> byte for byte the same with `durationMs` values masked, and the same exit codes; observed: compiled binaries from main and the branch, 4 and 16 changes over 29 specs, the four forms plus `--concurrency` 1 and 2 and the other bulk scopes: stdout, stderr and exit code the same in all 20 comparisons, and in the runs with an unreadable spec file and an unreadable `openspec/specs/`
- [x] 3.2 @runtime (agent) a child-process trace of `validate --all --strict` from the branch -> the `--specs` run starts before the change runs have ended; observed: source run under a `Bun.spawn` trace over 4 changes: the `--specs` run was started first and had ended before any change run did

## 4. The docs say what the bound covers

- [x] 4.1 @manual (agent) read the `--concurrency` text in `apps/docs/reference/validation-rules.md` and `commands.md` -> both say it bounds the validations, the living specs counting as one -> observed: the `--concurrency <n>` row says at most `n` validations at once in a bulk scope, the living specs counting as one, with the fallback text unchanged; `commands.md` says `--concurrency` bounds the validations run at once; `test/unit/docs` 3 files passed
