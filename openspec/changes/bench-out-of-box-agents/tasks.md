# Tasks

Test files are under `packages/bench/test/unit/` and sources under
`packages/bench/src/`, unless a path says otherwise. The unit suite is
`mise run test:bench`. Unit rows use recorded events or a stub CLI, never a live
call.

## 1. Claude

- [ ] 1.1 Build the `claude` command for a cell: print mode, streamed JSON,
      model and effort explicit, the workflow sentence appended to the default
      system prompt, permission bypass, and the turn and budget ceilings the CLI
      offers; verify with `agent.test.ts` rows on the argv, including that no
      argument limits tools, bundled skills, memory or context window and that
      both arms get identical bytes
- [ ] 1.2 Keep the operator's settings, instructions, skills, plugins, hooks,
      MCP servers and connectors out while the sandbox's own project files still
      load, and turn off session persistence and update checks; compare a stock
      run in a fresh project with a cell's init event to settle any unclear
      item, and verify with `agent.test.ts` rows on the argv and environment
- [ ] 1.3 Build the child's environment from the invoking one, with
      `CLAUDE_CONFIG_DIR` passed through, `binDir` first on PATH, the operator's
      shell startup files out of reach, and the judge keys, API keys and
      enclosing session variables removed; verify with `agent.test.ts` and
      `driver.test.ts` rows for each
- [ ] 1.4 Start the `claude` found on PATH and feed its stream to the existing
      reducer, keeping telemetry structural and `claudeCodeVersion` from the
      init event; verify with `agent.test.ts` rows that run a stub `claude`
      through `runAgent`, including one whose message text must not appear in
      the result, a line that is not JSON, and a missing `claude` refused as
      `config`
- [ ] 1.5 Keep the outcome classification (success, timeout, crash and each
      `InfraFailure` kind) on the CLI's events and exit code; verify that the
      existing outcome rows in `agent.test.ts` pass on them, and that a
      timed-out stub leaves no process behind
- [ ] 1.6 Check the init event before the agent does any work, and refuse the
      cell as `config` when it shows anything of the operator's or lacks a skill
      the arm installed; verify with `agent.test.ts` rows for a clean start with
      bundled skills and the full tool set, one foreign item of each kind the
      event reports, and a missing arm skill
- [ ] 1.7 Move the reviewer to the same CLI, limited to Read, Grep and Glob in
      an empty directory; verify with `review.test.ts` rows on its argv and
      environment, on a stub `claude` whose reply is returned, and on failed or
      empty replies still throwing
- [ ] 1.8 Remove `@anthropic-ai/claude-agent-sdk` from
      `packages/bench/package.json`, regenerate `bun.lock`, and verify that a
      frozen install succeeds and that no import of the SDK remains
- [ ] 1.9 Remove the inventory entry for the SDK's `executable` option from
      `apps/cli/test/unit/compile-autoload-flags.test.ts`, and verify that the
      test passes and that `git diff` shows no other change under `apps/`

## 2. Codex

- [ ] 2.1 Sort every entry of `DISABLED_FEATURES` and `CONFIG_OVERRIDES` into
      shipped capability, operator isolation or hygiene, using what a stock run
      in a fresh project offers as the evidence, and drop every entry that
      removes a shipped capability, `model_context_window=272000` among them;
      verify with `codex.test.ts` rows that the argv no longer carries the
      dropped ones and that each kept one has its reason in a comment
- [ ] 2.2 Keep the operator's config, rules, hooks, plugins, connectors,
      personal skills and shell startup files out, with session history and
      update checks off; verify with `codex.test.ts` rows on the argv and
      environment, including `binDir` still first on PATH
- [ ] 2.3 Check the context Codex renders for a cell before the cell runs, and
      refuse it as `config` when it holds anything of the operator's; verify
      with `codex.test.ts` rows for a clean context with bundled skills, a
      foreign item of each kind the context shows, and no text from the context
      in the result
- [ ] 2.4 Correct the comments in `pricing.ts` that rely on the cap or name the
      SDK, stating that a request above 272,000 input tokens is priced too low
      and cannot be detected; verify that `git diff` shows comment lines only
      and that `pricing.test.ts` passes unchanged

## 3. Docs

- [ ] 3.1 Update `docs/bench.md`: the installed `claude` CLI and its account,
      what a cell keeps and what stays out in each harness, the isolation check
      and its `config` refusal, the reviewer's restricted tools and why, the
      Codex pricing limit, and that earlier results are not comparable; verify
      each statement against the source
- [ ] 3.2 Correct comments elsewhere in `packages/bench` that this change made
      false, such as those in `matrix.ts` and `run.ts`, and verify that a search
      for the Agent SDK in `packages/bench` and `docs/bench.md` finds no claim
      that the harness uses it
- [ ] 3.3 Update the bench row in `.agents/shared.md` and any other line there
      this change makes stale, run `mise run agents:sync`, and verify with
      `mise run agents:check`

## 4. Checks across units

- [ ] 4.1 Run one live smoke cell per model with
      `mise run bench -- --scenario ci --arm cospec --repeats 1 --review`, and
      verify by hand that each of the seven runs end to end, is offered its
      CLI's shipped tool set and bundled skills, and shows none of the
      operator's configuration. This checks the plumbing only; the measured
      numbers have no target
- [ ] 4.2 Run `mise run test:bench`, `mise run typecheck`, `mise run lint` and
      the outside scan (`compile-autoload-flags.test.ts` in `apps/cli`), and
      verify that all pass and that nothing under `apps/cli/src` changed. The
      archive commit follows this one
