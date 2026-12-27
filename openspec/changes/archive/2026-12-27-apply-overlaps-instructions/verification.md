# Verification

## 1. Behaviour is identical [critical]

- [x] 1.1 @equivalence (agent) the existing apply, validate, gate, lifecycle, JSON-envelope, relay, wrapped-call and store-probe test files, and the new one -> 35 files, 2479 pass, 0 fail, no expected output edited
- [x] 1.2 @equivalence (agent) compiled binaries of `main` (95b0cd32) and this change on identical scratch projects: clear gate (text, `--json`, `--store`), hard and soft blockers, missing `tasks.md`, native error, dropped scenario, healed blocker, separator rewrite, `--allow-soft`, `--skip-specs`, a `ci` change clear and blocked, `instructions apply --change` -> 23 cases: same stdout (`durationMs` masked), stderr, exit code and project files, the same number of schema cache files, temporary directory empty
- [x] 1.3 @equivalence (agent) the same with eight referenced stores, with an unusable cache, and with an unusable cache and temporary directory (clear, hard blocker, dropped scenario each) -> same stdout, stderr and exit code; with no usable directory both exit 1 with the same message, which differs only in the random `mkdtemp` suffix

## 2. The two runs overlap [critical]

- [x] 2.1 @integration (agent) wrapped runs logged on a clear gate with delta specs: text, `--json`, `--store` -> apply-overlap.test.ts: `start instructions` comes before `end validate`, two runs, `--store s1` in both
- [x] 2.2 @integration (agent) a separator in `blocking-changes.md` that the gate normalizes -> the instructions are asked for again after `validate` ended, and the second answer is the one printed
- [x] 2.3 @integration (agent) an early run that fails in text or with a failure document -> relayed as before on a clear gate; on a refused validation absent from both streams
- [x] 2.4 @integration (agent) a `ci` change clear and blocked, and a change with an ERROR of cospec's own -> one `instructions apply` run, no run, and `validate` alone
- [x] 2.5 @regression (agent) apply-overlap.test.ts against `apply.ts` and `validate.ts` of `main` -> 6 of 11 rows fail there; all 11 pass with this change

## 3. No process outlives apply

- [x] 3.1 @runtime (agent) each compiled `apply` above run in its own process group, the group probed as soon as `cospec` exited -> nothing alive in any case, the eight-reference blocked and refused ones included (a control with a background `sleep` is reported as left)
