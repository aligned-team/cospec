# Design

## Context

`spawnSync` blocks the only JavaScript thread and the launcher installs no
listener, so each signal has its default action on the launcher while the binary
goes on. The launcher is published verbatim: plain JavaScript, no dependency, on
the `engines.node` floor, and under Deno and Bun.

## Goals / Non-Goals

**Goals:** an npm install ends as the standalone binary does.

**Non-Goals:** restoring terminal modes; signal behaviour on Windows beyond
listening to SIGINT; any change to the binary.

## Decisions

- **`spawn` with inherited stdio.** `spawn` throws some start failures and emits
  others, so one function reports both.
- **SIGTERM and SIGHUP are listened to before the spawn, SIGINT and SIGQUIT
  after it.** The first two are passed on, so one that lands during the spawn
  still reaches the binary. The last two are not. A listener that was there
  before the binary dropped a Ctrl-C the binary never got, and the run went on:
  with the signal sent to the group at swept delays, that happened in up to 10
  of 600 starts on Linux (Node, Deno, Bun) and in 1 of 200 on macOS. With them
  listened to after the spawn it happened in none, and such a signal ends the
  launcher.
- **SIGINT and SIGQUIT are listened to and not passed on.** A terminal key sends
  them to the whole group, and a second one can kill the run just after its tool
  ended, losing the code. Sent to the launcher alone they therefore do nothing,
  as a SIGINT to cospec alone does during `workset open`.
- **SIGTERM is passed on.** `kill` names one process, so a `kill` of the
  launcher acts as a `kill` of the binary. During `workset open` both go on
  waiting for the tool, launcher or standalone.
- **SIGHUP is passed on.** With the launcher as session leader (a tmux window,
  `ssh -t host cospec`, `docker run -t`), a closed terminal sends SIGHUP to the
  launcher alone. Rejected: listening without passing it on, which leaves the
  binary running with nothing told. Rejected: not listening, which keeps a
  `kill -HUP` of the launcher orphaning the binary.
- **Ending by a signal:** remove the listeners, then signal the launcher itself.
  For a listened signal do not call `process.exit` right after: Deno delivers
  the default action from another thread and the exit can win. A 5 s timer is
  the last resort. For any other signal exit 1 follows at once, as before, and
  so does one the runtime names and cannot send (Bun and SIGSTKFLT).
- **As PID 1 the launcher does not signal itself; it exits 1.** The kernel drops
  a default-action signal that PID 1 sends itself, so the launcher waited out
  the timer (under Deno it ended 133). This is a container with no init. PID 1
  is the one case found: a signal the launcher's parent had ignored or blocked
  did not leave it waiting on any of the four runtimes.
- **Rejected:** passing every signal on; a detached child or its own process
  group, which takes the terminal from the binary.

## Risks / Trade-offs

- [A binary killed by a signal the runtime has no name for (a real-time signal,
  SIGEMT on macOS) reads as exit 0 under Node and Bun] → accepted. Their async
  child reports it as `exit(0, null)`, and Node's internal handle gives the same
  empty name for it as for a real exit 0. Only `spawnSync` tells them apart, and
  blocking the thread is the defect. Deno throws inside its own `child_process`:
  two lines and exit 1. Nothing sends these to a CLI.
- [A SIGINT or SIGQUIT to the launcher alone, between the spawn and the next
  line, ends the launcher and leaves the binary] → the window is two function
  calls, and a terminal key reaches both.
- [Under Deno a listener gives the binary the default action for a signal Deno's
  parent had ignored] → no effect: the compiled binary resets ignored signals
  itself, as run with HUP, INT, QUIT and TERM ignored.
- [Start overhead] → medians of interleaved runs, before -> after, on a binary
  that only exits: macOS Node 22.23.2 29.3 -> 29.5 ms (n=200); Linux Node
  22.12.0 14.0 -> 14.1, Node 26.15.1 15.3 -> 15.4, Deno 2.9.10 18.0 -> 18.4, Bun
  1.4.4 4.4 -> 5.7 (n=300). Nothing measurable under Node, about 1 ms under Bun.
- [A SIGHUP to the whole group reaches the binary twice] → the only cospec code
  that listens to it is the `config profile` handover; the probes cover it.
- [A SIGTERM to the whole group reaches the binary twice] → during
  `workset open` the binary passes each one to its child and keeps waiting. A
  tool that exits at once can still lose its code: the run ended by SIGTERM in 2
  of 1200 runs through the launcher and 1 of 1200 standalone.
- [Once a listener was added and removed, Node no longer restores a raw terminal
  on the way down] → accepted: standalone cospec does the same at the
  `workset open` tool picker.
- [Node 22.12.0 can crash while exiting on a closed terminal] → nobody is left
  to read the code.
- [`spawn` words two runtime errors differently from `spawnSync`] → the path
  stays in cospec's part of the line.
- [On Linux under Node and Deno a file that is no program is handed to `sh`,
  before and after] → the runtime does that, and a release ships a compiled
  binary.

## Operational surface

- The launcher runs under the user's Node (>=22.12.0), Deno or Bun. It opens no
  address and reads no secret.
- The deployed change in CI is one switch, `smoke-windows.ps1 -Launcher`, passed
  only by `ci.yml`, on the runner's own Node. `release.yml` and its runs stay as
  they are.
- The switch's unknown-command check runs first: a pwsh step ends with the last
  program's exit code, so a non-zero one cannot be last.
- `ci.yml`'s `binary` path filter gains `apps/cli/bin/**`, or a launcher change
  skips the job.
