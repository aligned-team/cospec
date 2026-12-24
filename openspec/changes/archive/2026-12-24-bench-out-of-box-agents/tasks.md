# Tasks

Test files are under `packages/bench/test/unit/` and sources under
`packages/bench/src/`, unless a path says otherwise. The unit suite is
`mise run test:bench`. Unit rows use recorded events or a stub CLI, never a live
call.

## 1. Claude

- [x] 1.1 Build the `claude` command for a cell: print mode, streamed JSON,
      model and effort explicit, the workflow sentence appended to the default
      system prompt, permission bypass, and the turn and budget ceilings the CLI
      offers; verify with `agent.test.ts` rows on the argv, including that no
      argument limits tools, bundled skills, memory or context window and that
      both arms get identical bytes
- [x] 1.2 Keep the operator's settings, instructions, skills, plugins, hooks,
      MCP servers and connectors out while the sandbox's own project files still
      load, and turn off update checks; compare a stock run in a fresh project
      with a cell's init event to settle any unclear item, and verify with
      `agent.test.ts` rows on the argv and environment
- [x] 1.3 Build the child's environment from the invoking one, with
      `CLAUDE_CONFIG_DIR` passed through, `binDir` first on PATH, the operator's
      shell startup files out of reach, and the judge keys, API keys and
      enclosing session variables removed; verify with `agent.test.ts` and
      `driver.test.ts` rows for each
- [x] 1.4 Start the `claude` found on PATH and feed its stream to the existing
      reducer, keeping telemetry structural and `claudeCodeVersion` from the
      init event; verify with `agent.test.ts` rows that run a stub `claude`
      through `runAgent`, including one whose message text must not appear in
      the result, a line that is not JSON, and a missing `claude` refused as
      `config`
- [x] 1.5 Keep the outcome classification (success, timeout, crash and each
      `InfraFailure` kind) on the CLI's events and exit code; verify that the
      existing outcome rows in `agent.test.ts` pass on them, and that a
      timed-out stub leaves no process behind
- [x] 1.6 Check the init event before the agent does any work, and refuse the
      cell as `config` when it shows anything of the operator's or lacks a skill
      the arm installed; verify with `agent.test.ts` rows for a clean start with
      bundled skills and the full tool set, one foreign item of each kind the
      event reports, and a missing arm skill
- [x] 1.7 Move the reviewer to the same CLI, limited to Read, Grep and Glob in
      an empty directory; verify with `review.test.ts` rows on its argv and
      environment, on a stub `claude` whose reply is returned, and on failed or
      empty replies still throwing
- [x] 1.8 Remove `@anthropic-ai/claude-agent-sdk` from
      `packages/bench/package.json`, regenerate `bun.lock`, and verify that a
      frozen install succeeds and that no import of the SDK remains
- [x] 1.9 Remove the inventory entry for the SDK's `executable` option from
      `apps/cli/test/unit/compile-autoload-flags.test.ts`, and verify that the
      test passes and that `git diff` shows no other change under `apps/`

## 2. Other sessions, the account and harness commit

- [x] 2.1 Establish what a headless cell can reach through the tools that list
      and message other agent sessions, by running one beside a throwaway
      session on the same account, then close any reach to a session outside the
      cell by the narrowest means the CLI offers, with the reason and the
      finding in a comment. Sub-agents inside the cell, and messages between
      them, must still work. Verify with `claude-cli.test.ts` and
      `agent.test.ts` rows on the argv and environment that achieve it, and with
      a live probe in which the cell neither lists nor reaches the throwaway
      session but does run a sub-agent and message it
- [x] 2.2 Record in each cell row the harness commit the cell ran at, and list
      the commits in the report header when its rows hold more than one, with
      rows from before this field counted as unrecorded; verify with a
      `pool.test.ts` row for the recording, `report.test.ts` and
      `publish.test.ts` rows for one commit, two commits and a row without one,
      and with `resume.test.ts` rows that a kept row keeps its own commit when a
      later run adds cells at another
- [x] 2.3 Classify every tool a cell is offered by what its effect lands on,
      from the tool's own description and schema, and deny those that act on the
      operator's account, organization, devices or cloud in one list,
      `ACCOUNT_ACTIONS` in `claude-cli.ts`: five whole tools, the `schedule`
      skill, a remote sub-agent and the cloud level of `/code-review`. Refuse a
      cell that is still offered a withheld tool as `config`. Verify with
      `agent.test.ts` and `review.test.ts` rows that pin the whole list in the
      argv, `claude-cli.test.ts` rows for the refusal of each withheld tool, and
      live, without ever making a denied call, that the init event loses those
      five names and no other, that parameter rules hold on harmless values, and
      that a sub-agent can still be spawned and continued

## 3. Docs

- [x] 3.1 Update `docs/bench.md`: the installed `claude` CLI and its account,
      what a Claude cell keeps and what stays out, other sessions included, the
      isolation check and its `config` refusal, the account-acting calls a cell
      is denied and which rules the check cannot confirm, the reviewer's
      restricted tools and why, the recorded harness commit and when the header
      shows it, and that earlier Claude results are not comparable; verify each
      statement against the source
- [x] 3.2 Document the Codex driver in `docs/bench.md` as it stands: the shipped
      features it still disables, the 272,000-token window, and that Claude and
      GPT cells are therefore not configured alike while the two arms within a
      model are; verify each statement against `codex.ts`, and that `git diff`
      shows no change to that file
- [x] 3.3 Correct comments elsewhere in `packages/bench` that this change made
      false, such as those in `matrix.ts`, `run.ts`, `pricing.ts` and
      `driver.ts`, and verify that a search for the Agent SDK in
      `packages/bench` and `docs/bench.md` finds no claim that the harness uses
      it
- [x] 3.4 Add the Claude login token, `CLAUDE_CODE_OAUTH_TOKEN`, to the report
      redaction sentinels, since a cell receives it when it is set; verify with
      `sentinels.test.ts` rows
- [x] 3.5 Update the bench row in `.agents/shared.md` and any other line there
      this change makes stale, run `mise run agents:sync`, and verify with
      `mise run agents:check`

## 4. Checks across units

- [x] 4.1 Run one live smoke cell per arm for each of the three Claude models
      (`claude-opus-5-6`, `claude-sonnet-5-6` and `claude-haiku-5-5`) with
      `mise run bench -- --scenario ci --repeats 1 --review` and the three ids
      in `--model`, and verify by hand that each runs end to end, is offered the
      CLI's shipped tool set and bundled skills apart from anything 2.1 had to
      close, shows none of the operator's configuration, and records its harness
      commit. This checks the plumbing only; the measured numbers have no target
- [x] 4.2 Run `mise run test:bench`, `mise run typecheck`, `mise run lint` and
      the outside scan (`compile-autoload-flags.test.ts` in `apps/cli`), and
      verify that all pass and that nothing under `apps/cli/src` changed. The
      archive commit follows this one
