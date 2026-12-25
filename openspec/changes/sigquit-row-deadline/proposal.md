# Proposal

## Why

The row "SIGQUIT to cospec at the menu exits 131 and leaves TMPDIR empty" in
`config-profile-handover.test.ts` is flaky on GitHub's Ubuntu runners. The
kernel writes a core dump of the Bun child and hands it to the crash reporter
before SIGQUIT ends the child, which can outlast the driver's 20 s deadline.

## What Changes

- `apps/cli/test/contract/support/pty.ts`: a `ptyRun` caller can set its own
  deadline. The default stays 20 s, and the error message prints the deadline
  that applied.
- `apps/cli/test/contract/config-profile-handover.test.ts`: the SIGQUIT row
  alone gets a 90 s deadline and a 120 s test timeout. Its assertions do not
  change.

## Impact

Test code only. No product code, no other row. A SIGQUIT row that hangs now
takes up to 90 s to fail.
