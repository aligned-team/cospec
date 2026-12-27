# Verification

## 1. A workset open with no terminal ends as its tool ends [critical]

- [x] 1.1 @regression (agent) `test/contract/workset-open-endings.test.ts` against the binary under Node: exits 1 to 255, signals, silent, stdout only, no newline, non-UTF-8 bytes, a printed remedy, 300 kB -> exit code and both streams equal; the rows that need the fix fail without it; observed: 40 pass, 0 fail with the fix; the rows that need it failed on the unfixed source
- [x] 1.2 @integration (agent) same file: the tool reads stdin; the tool leaves a background child that holds the streams -> the tool gets cospec's input; cospec exits with the tool's code before the child ends; observed: both rows pass: the tool read the piped input; cospec exited 3 while the background child still ran
- [x] 1.3 @equivalence (agent) same file: each OpenSpec refusal and a launch that fails -> the binary's words with remedies spelled `cospec`, exit 1, nothing launched; a failed launch differs only in the errno sentence; observed: unsaved, no member folder, no saved tool, unknown, absent, not executable, disabled tool and failed launch rows pass
- [x] 1.4 @unit (agent) `test/unit/core/handover-preload.test.ts`: a run that prints nothing and exits 0 or 3 -> exit 1 and 3, each with the one line; observed: handover-preload.test.ts 11 pass: a silent 0 ends 1 and a silent 3 stays 3, each with the one line, on a natural exit and on process.exit

## 2. The tool keeps a terminal and signals

- [x] 2.1 @e2e (agent) same contract file, on a pty: `CI=1`, and Ctrl-C to a tool that traps it and exits 3 -> the tool has the terminal; exit 3, as under Node; observed: both pty rows pass: under CI=1 the tool has a terminal and exit 3; Ctrl-C ends 3
- [x] 2.2 @regression (agent) same file: SIGINT and SIGTERM, to the process group with a tool that traps them and to cospec alone with a tool that never gets them -> the tool's own code, after the tool ends; observed: all four rows pass (each signal to the group and to cospec alone): the tool's own code after it ends
- [x] 2.3 @regression (agent) same file: SIGINT to the group, and SIGTERM to the group and to cospec alone, while the run is held before any tool (the global config a FIFO, or on a pty the tool picker) -> cospec ends by the same signal as the binary, nothing launched; observed: 3 FIFO rows and 2 picker rows pass: the signal and the code equal Node's. Before the re-raise these exited 130 or 143 with no signal
- [x] 2.4 @unit (agent) `test/unit/json-envelope.test.ts`: the handover's listeners called with a fake run alive -> the run is sent SIGTERM and no SIGINT; observed: before the fix the run was sent SIGINT and SIGTERM; with it, SIGTERM only, and the file passes 41 of 41
- [x] 2.5 @regression (agent) the two Ctrl-C rows of `workset-open-endings.test.ts`, 30 times, 10 at a time -> every run passes; observed: 30 of 30 runs passed, 2 rows each

## 3. feedback keeps a failure

- [x] 3.1 @regression (agent) `test/integration/feedback.test.ts`: `gh issue create` killed by SIGKILL, text and `--json` -> exit 1, `submitted: false`, the manual block; exit 0 without the fix; observed: feedback.test.ts 12 pass, both SIGKILL rows exit 1 with submitted false and the manual block; they failed before the fix

## 4. Docs say how workset open ends

- [x] 4.1 @manual (agent) read the `workset` row of `apps/docs/reference/commands.md` against a source run with no terminal -> the exit codes and the spelled refusals are as written; observed: source run with no terminal: a tool exiting 3, 1 and 0 gave the same code, SIGKILL gave 137, a printed remedy passed unchanged, unknown workset and unknown tool exited 1 with `cospec workset list` spelled; `commands.md`, `stores.md` and the internal docs updated, `agents:check` and `docs:build` pass; the signal sentence, with SIGINT and SIGTERM to the group and to the process alone: the binary waits, main's npm launcher around it ends at once by the signal, as the row says
