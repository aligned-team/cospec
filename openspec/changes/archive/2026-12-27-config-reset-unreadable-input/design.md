# Design

## Context

Observed with the published 1.0.0 (macOS arm64) and the 1.0.1 source (macOS
arm64, and Linux arm64 in a container). "Node" is the pinned OpenSpec 1.17.0
under Node 22, telemetry off. `config reset --all` without `-y`:

| stdin                                                 | Node                                             | cospec before                        |
| ----------------------------------------------------- | ------------------------------------------------ | ------------------------------------ |
| directory (`< /`)                                     | 130, prompt and `Reset cancelled.`, empty stderr | `EISDIR` line, hangs                 |
| write-only file (`0>file`)                            | 1, empty stdout, crash dump (`EBADF`)            | dump, hangs                          |
| write end of a pipe                                   | 1, empty stdout, crash dump (`ENOTCONN`)         | silent, hangs                        |
| write-only terminal (`0>/dev/tty`)                    | 1, crash dump                                    | Linux hangs; macOS dumps, exit 1     |
| TCP reset before a whole answer                       | 1, at most the prompt, crash dump                | stack trace, hangs                   |
| TCP reset after `y` and a newline at the prompt       | 0, config reset                                  | config reset, but exit 1 and a trace |
| `<&-`, `</dev/null`, `: \|`                           | 130, cancelled                                   | same                                 |
| `echo y \|`, `yes \|`, an answer in a file, `0<>file` | timing dependent for a waiting answer            | taken, exit 0                        |

On Linux, Node with a write-only file sometimes writes the prompt before it
crashes (1 run of 30), so a crashed run's stdout is not a contract. cospec
prints none. Linux Node also differs where an answer, part or whole, is followed
by an immediate reset: it exits 130 with the cancelled prompt and resets
nothing. A hang leaves two processes, cospec and its OpenSpec child. With a
whole answer and the reset both waiting before the process starts, Node resets
nothing and exits 1 on macOS and 130 on Linux. cospec resets and exits 0 on
both, as it takes any waiting answer; before the fix it reset and then exited 1
with a trace.

There are three causes:

1. `spawnOpenspec` starts the child, then calls `getReader()`. On Bun's stdin
   stream over a directory that call throws, and nothing closes the child's
   stdin.
2. When `reader.read()` rejects, `forwardInput` rethrows without ending the
   child's stdin. The rejection is unhandled, or replaces an answer already
   taken.
3. For the write end of a pipe, and on Linux a write-only terminal, Bun never
   settles the read. No handling in the pump can help.

The same inputs on the other readers of cospec's stdin: `config profile` on a
terminal (dump, or a hang on Linux), `completion uninstall` with `0>/dev/tty`
(hangs) and `workset open` with `0>/dev/tty` (hangs on Linux, dumps on macOS).
`config set`, `config edit`, `init`, `update --check`, `status` and piped
prompts did not hang. `askLine` (`init`, `update`) throws `EBADF` without
hanging.

## Goals / Non-Goals

**Goals:** every prompt on cospec's stdin ends; one path for a failure found
before or during the read.

**Non-Goals:** `askLine`, which already ends; `config edit`, whose stdin belongs
to the editor.

## Decisions

- **`forwardInput` takes the stream** and gets its reader inside its own `try`.
  A read failure is the end of the input, so the child's stdin is ended, and
  `spawnOpenspec` returns the error as `OpenspecResult.inputError`.
- **A rejected cancel is dropped only when the input failed.** A failed input
  rejects its cancel with its own error (observed on Bun's stdin, macOS and
  Linux), whether or not the pump read it: a broken write to the exited child
  stops the pump first. The reader's `closed` rejects for a failed input and
  resolves when only the cancel threw, which is thrown. Comparing the rejection
  with `inputError` was rejected: that is undefined when the pump never read the
  failure, so a done reset ended as a thrown error.
- **`core/stdin.ts` tests stdin before anything waits on it**: `readvSync` of an
  empty buffer, or of one byte for a directory (Linux passes an empty read of a
  directory, which has no bytes to lose). Observed: it consumes nothing and
  never waits on an idle pipe or socket. `readSync` of length 0 was rejected: it
  makes no check and returns 0 for a directory.
- **`stdinStream(error)`** is `Bun.stdin.stream()`, or a stream failing with the
  error already found. It never reads stdin again: a socket reports its pending
  error to one read only, so a second test takes a reset socket for an ended
  input (observed: exit 130 and no line). The child still runs, so OpenSpec's
  own refusals (`--scope project`) come first, as under Node.
- **The failure matters only when the child exits 130.** Any other exit is an
  answer already taken or OpenSpec's own refusal, and stands. `EISDIR` exits 130
  with the relayed stdout; every other code exits 1 with no stdout.
- **The line is `cospec: cannot read stdin: <errno message>`.** The syscall
  depends on where the failure was found, so tests assert the code through
  `errnoShape`. A Node crash dump is never copied.
- **The other prompts**: `config profile` starts its picker with stdin `ignore`,
  so it cancels under the same exit rule; `completion uninstall` refuses before
  it asks.
- **`workset open` asks only for a tool.** With no `--tool` and none saved (the
  pre-flight's `workset list --json` says), it runs piped, as with no terminal.
  With a tool given or saved the binary asks nothing, so the terminal is handed
  over and the tool keeps it and its exit code. Running every such open piped
  was rejected: the tool lost the terminal, and a non-zero exit of it was
  reported as a broken wrapped call.
- Rejected: a timeout; killing the child (it may be writing the config);
  wrapping the stream in `config.ts` only (leaves `spawnOpenspec` hanging for
  the next caller); 130 for every failure (Node exits 1).

## Risks / Trade-offs

- [`workset open` with no tool saved or installed] → the piped refusal says the
  workset has no saved tool, where the binary says no known tool is on `PATH`.
  Both exit 1 and open nothing. Telling them apart needs a port of the binary's
  tool table.
- [Windows can wait on an empty read of a pipe] → the test is skipped there, so
  only a failing forwarded read is handled. Windows was not run.
- [A Bun test can hand a child a reset socket only with `spawnSync` straight
  after the reset] → one row does that; the other TCP timings are probed by
  hand.
- [An empty read of a terminal from a background job] → observed on macOS and
  Linux: it does not stop the process, as a one-byte read does.

## Operational surface

- No server, port, bind address, secret or connection limit: cospec is a local
  CLI, run on the host or in a container.
- Binary: every published standalone target and the npm install. No new runtime
  or version requirement. macOS and Linux were observed, Windows was not.
