# Design

## Context

`openPiped` (`commands/workset.ts`) runs the binary with captured streams, but
the binary gives its own stdio to the tool. So cospec holds one text with two
authors and one exit code with two meanings, and applies the rules made for the
binary's refusals to the tool: `exitCodes: [0, 1]`, "exit 1 must have stderr",
`respellRemedies` over everything and an exit code of 0 or 1.

Observed on the source before the fix, against OpenSpec under Node, with no
terminal and a saved tool: every exit from 2 to 255 and every signal becomes
cospec's violation line and exit 1; a silent exit 1 gains a cospec line; a tool
line that matches a remedy is rewritten; the tool cannot read stdin.

Two related losses. SIGINT or SIGTERM while a tool that handles it runs:
OpenSpec ignores both and exits with the tool's code, cospec dies of the signal.
And `feedback` passes `exitCode: null` of a killed `gh` to `process.exitCode`,
which is 0.

## Goals / Non-Goals

**Goals:** with no terminal, `workset open` ends as the binary does.

**Non-Goals:** the bare `openspec` lines a live terminal session prints, a
listed residual; `workset open --json`, argv refusals and `--store-path`; the
other handovers; the npm launcher, which ends at once on a signal.

## Decisions

- **Hand the run over, and let the OpenSpec run spell its own lines.** The child
  is cospec's own entry. OpenSpec prints through that process's console and the
  tool writes to the inherited descriptors, so the two are told apart where they
  are written. cospec never reads tool output.
- **`spellConsole()` in `core/handover-preload.ts`** respells what goes to
  stderr, passed as a `%s` argument so a `%` in a path stays. On `exit` with
  nothing said it writes one line and turns a 0 into 1.
- **A `spelled` mark** in the handover's marker asks for it. A terminal handover
  does not set it.
- **cospec listens to SIGINT and SIGTERM while it waits**, so it outlives the
  tool. The child ignores them only while it waits for a tool, and dies of them
  otherwise, as the binary does.
- **Only SIGTERM is passed on.** A `kill` of cospec alone must end a run that
  waits at the tool picker, and no terminal key sends SIGTERM. A terminal's
  Ctrl-C reaches the whole process group, the child included, and the child
  ignores SIGINT only while the tool runs: a second one from cospec, landing
  after the tool ended, would kill it and lose the tool's code. So a SIGINT sent
  to cospec's process alone before a tool starts is not passed on. On Windows
  nothing is passed on: `kill` ends a process there.
- **cospec ends by the signal the child died of.** With its listeners removed it
  sends itself that SIGINT or SIGTERM. An exit of 130 or 143 is not enough: a
  shell stops its script on Ctrl-C only when its command was killed by the
  signal. A tool ended by a signal is not affected, since the run then exits
  128+n. Not on Windows.
- **Listen before the spawn**, so a SIGTERM that lands during it is passed on
  after it returns, and neither signal ends cospec before the run. A SIGINT
  there is a limit under Risks.
- **`openPiped` stays** for its two callers on a terminal, both refused before a
  launch: a workset the pre-flight says the binary refuses, and a tool picker on
  an unreadable stdin.
- **`feedback`** uses 1 when `gh` reports no code.
- Rejected: keeping the pipe, allowing every code and finding a launch by the
  Opening line. A failed launch and a tool that exits 1 both follow that line,
  decoding changes non-UTF-8 bytes, and stdin and the background wait stay
  wrong.
- Rejected: deciding in cospec whether the binary would launch. It needs a port
  of the tool table and the PATH scan, and can be wrong between check and run.

## Risks / Trade-offs

- [The tool now sees the user's `NO_COLOR` and `FORCE_COLOR`] → as on a terminal
  and as OpenSpec. Telemetry and the completions tip stay off.
- [The errno sentence of a failed launch is the runtime's] → unchanged by this
  fix; the test compares that line up to the errno.
- [SIGTERM to the process group reaches the child twice, once from cospec] → a
  known limit. The child ignores it only while the tool runs, so the second one,
  landing after the tool ended, can kill the child: cospec then ends by SIGTERM
  and the tool's code is lost. Not seen in 30 runs, 10 at a time.
- [A SIGINT to the group that lands after cospec listens and before the child
  process exists is lost] → the window is the spawn call. The run goes on, and a
  second Ctrl-C reaches it.

## Operational surface

- No server, port, bind address, secret or connection limit: cospec is a local
  CLI.
- Binary: every published standalone target and the npm install. No new runtime
  or version requirement. Observed on macOS arm64. In an npm install the
  launcher ends at once on a signal, so only the binary waits. On Windows cospec
  listens to the two signals and forwards neither; Windows was not run.
