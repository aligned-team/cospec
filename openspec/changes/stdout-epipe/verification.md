# Verification

## 1. A closed stdout or stderr reader ends quietly with the command's own exit code [critical]

- [x] 1.1 @regression (agent) run the new `stdout-epipe` integration rows with the `ignoreBrokenPipe()` call removed from `index.ts`, then with it restored -> fails before the fix with `EPIPE: broken pipe` on stderr (5 fail, 0 pass with the `ignoreBrokenPipe()` call removed), passes after (5 pass)
- [x] 1.2 @integration (agent) `update`, `update --check` and `doctor` against a closed stdout reader, `status` (which writes a `Warning:` line to stderr) against a closed stderr reader, and a both-streams-closed `update` -> `update`, `update --check`, `doctor` and the both-closed `update`: empty stderr, exit 0 / 1 / the open-reader code / 0, drift repaired on disk; the closed-stderr `status` exits 0 like its open-reader run, which printed the warning (5 pass in `test/integration/stdout-epipe.test.ts`)
- [x] 1.3 @unit (agent) broken-pipe test over fake streams -> 4 pass in `test/unit/core/broken-pipe.test.ts`; `mise run test`: 3397 pass, 0 fail

## 2. The compiled binary behind the Node launcher behaves the same

- [x] 2.1 @integration (agent) pack-standalone early-close row on the compiled binary through the launcher with bun off PATH -> `pack-standalone.test.ts` 3 pass, 0 fail; the early-close `doctor` row gives empty stderr and the same exit code as the normal run

## 3. Terminal handovers are unchanged

- [x] 3.1 @integration (agent) handover-prevalidation contract test, handover-preload unit test and the pty suites -> `handover-prevalidation.test.ts`, `handover-preload.test.ts`, `zero-width-pty.test.ts`, `config.test.ts`, `workset.test.ts` and the other pty-using suites: 184 pass, 0 fail; `test:integration` 475 pass, `test:contract` 3285 pass, 0 fail

## 4. Docs, suites and gates are clean

- [x] 4.1 @manual (agent) closed-reader paragraph in `apps/docs/concepts/apply-and-archive.md`, architecture paragraph and module-map line, `.agents/shared.md` bullet then `mise run agents:sync` -> `agents:check` OK (CLAUDE.md, AGENTS.md in sync), `docs:build` complete, `format:check` clean
