# Verification

## 1. A closed stdout or stderr reader ends quietly with the command's own exit code [critical]

- [ ] 1.1 @regression (agent) run the new `stdout-epipe` integration rows with the `ignoreBrokenPipe()` call removed from `index.ts`, then with it restored -> fails before the fix with `EPIPE: broken pipe` on stderr, passes after
- [ ] 1.2 @integration (agent) `update`, `update --check`, `doctor` and a both-streams-closed `update` against a closed reader -> empty stderr, the exit code an open reader gets, and the update's files still written
- [ ] 1.3 @unit (agent) broken-pipe test over fake streams -> EPIPE swallowed, every other error rethrown, `isBrokenPipe` truth table holds

## 2. The compiled binary behind the Node launcher behaves the same

- [ ] 2.1 @integration (agent) pack-standalone early-close row on the compiled binary through the launcher with bun off PATH -> empty stderr and the same exit code as the normal run

## 3. Terminal handovers are unchanged

- [ ] 3.1 @integration (agent) handover-prevalidation contract test, handover-preload unit test and the pty suites -> pass unchanged
