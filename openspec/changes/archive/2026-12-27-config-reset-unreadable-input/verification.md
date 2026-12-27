# Verification

## 1. A reset whose stdin cannot be read ends [critical]

- [x] 1.1 @regression (agent) `test/contract/unreadable-stdin.test.ts`: `config reset --all` with a directory, a write-only file and the write end of a pipe as stdin -> before: all three killed as hung at 15 s, a child left; after: exit 130 / 1 / 1, stdout equal to Node's for the directory and empty otherwise, one `cannot read stdin` line, config unchanged, process group empty; 20 pass, 0 fail, the file also holding a reset-socket row (exit 1, ECONNRESET)
- [x] 1.2 @integration (agent) same file, `spawnOpenspec` with an input that fails after nothing, `x`, `y` and `y\n`, one that fails after a write to the exited child broke, one whose `getReader` throws, and one whose `cancel` throws its own error -> pass: 130 and `inputError` after nothing, `x`, `y` and a locked stream; `y\n` exits 0 and resets; the failure after a broken write exits 0 and resets with no `inputError` (without the change the call rejected with the input's error, macOS and Linux); the cancel error rejects the call (without the change the call resolved)
- [x] 1.3 @manual (agent) a TCP socket reset before an answer as stdin, and after `y\n` typed at the prompt, against the binary under Node -> macOS and Linux, reset before an answer: exit 1, one ECONNRESET line, empty stdout, nothing reset (on Linux Node exits 130 after `x` or `y` and an immediate reset, and 130 where macOS exits 1 for a whole answer and the reset both waiting before the start, 3 of 3; cospec exits 0 and resets there on both); reset after `y\n` typed at the prompt: exit 0, reset, 215 bytes equal to Node's, empty stderr, 5 of 5 on macOS and 2 of 2 on Linux
- [x] 1.4 @equivalence (agent) `<&-`, `</dev/null`, `: |`, `echo y |`, `echo n |`, a late `y`, `yes |`, an answer in a file and a reader that has gone, before and after the fix -> macOS and Linux: exit code, all output bytes and config identical before and after for each input, with a reader gone both cancelling (130) and answering `y` (0)

## 2. The other prompts end too

- [x] 2.1 @e2e (agent) same test file, on a pty: `config profile </`, `config profile`, `config reset --all`, `completion uninstall bash` and `workset open` with `0>/dev/tty` -> pass: `config profile </` exits 130; `config profile`, `config reset --all` and `completion uninstall bash` with `0>/dev/tty` exit 1; those four say EISDIR or EBADF once and change nothing; `workset open` with no tool exits 1 naming `--tool`
- [x] 2.2 @runtime (agent) the new test file in a Linux container -> Linux arm64 (Bun 1.4.4, Node 22.23.3): 20 pass, 0 fail, 5 of 5 runs, errno codes EISDIR, EBADF and ECONNRESET as on macOS
- [x] 2.3 @regression (agent) same file, on a pty: `workset open w1` with `0>/dev/tty`, `--tool code` or a saved tool, a fake `code` on `PATH` that exits 3, against the binary under Node -> before: cospec exit 1 with a wrapped-call violation and the tool's output lost; after, macOS and Linux: `TOOL RAN stdout=tty`, exit 3 and terminal text equal to Node's

## 3. Docs say what a prompt does

- [x] 3.1 @manual (agent) read the new sentence in `reference/configuration.md` against the built CLI with stdin a directory and a write-only file -> the exit codes and the one line are as written -> binary built from this tree, macOS arm64: directory exit 130 with the cancelled prompt on stdout, write-only file exit 1 with empty stdout, each one `cannot read stdin` line on stderr and the config unchanged; `agents:check` and `docs:build` pass
