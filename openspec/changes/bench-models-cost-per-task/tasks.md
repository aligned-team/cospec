# Tasks

Test files are under `packages/bench/test/unit/` and sources under
`packages/bench/src/`. The unit suite is `mise run test:bench`.

## 1. Foundation

- [x] 1.1 Pin `@anthropic-ai/claude-agent-sdk` to `0.3.357` in
      `packages/bench/package.json`, regenerate `bun.lock`, and verify a frozen
      install succeeds and the lockfile diff holds only the SDK's own entries
- [x] 1.2 Replace `MODELS` in `matrix.ts` with the seven models, add
      `MODEL_HARNESS`, and set `MODEL_EFFORT` to `medium` for opus and astra and
      `high` for the rest; verify with `matrix.test.ts` rows for the exact list,
      the harness and effort of every model, and `--model` refusing
      `claude-sonnet-5`
- [x] 1.3 Move the smoke cell to the `ci` scenario, cospec arm,
      `claude-haiku-5-5`, one repeat, in `matrix.ts` and
      `packages/bench/mise.toml`; verify with the `--smoke` row in
      `matrix.test.ts` and by reading the task's command
- [x] 1.4 Add the shared telemetry, run-config and report types to `agent.ts`
      and `report.ts`, set `REVIEW_MODEL` to `claude-haiku-5-5` in `review.ts`
      and the default judge model to `deepseek-flash` in `run.ts`; verify with
      `mise run typecheck` and the existing `review.test.ts` and `judge.test.ts`
      rows
- [x] 1.5 Replace the old model ids across `packages/bench/test/**`, and verify
      a search for them finds only the row in 1.2 that refuses one and that the
      unit suite passes

## 2. Driver

- [x] 2.1 Add `pricing.ts` with the published list prices of the four GPT
      models, charging cached input, cache writes and output at their own rates;
      verify with `pricing.test.ts` rows computed by hand for each model, cached
      input not charged twice, and missing usage giving an unknown cost rather
      than 0
- [x] 2.2 Add `codex.ts`, which builds the `codex exec --json` command for a
      cell: model and effort explicit, the operator's config, hooks, plugins and
      personal skills kept out, and a workflow sentence that differs from the
      Claude one only in naming `.agents/skills`; verify with `codex.test.ts`
      rows on the argv and on both arms receiving identical bytes
- [x] 2.3 Build the Codex child's environment with `binDir` first on PATH,
      `homeDir` as HOME and ZDOTDIR, `CODEX_HOME` passed through and the API
      keys removed, and refuse Codex cells when `CODEX_HOME` is unset; verify
      with `codex.test.ts` rows for each
- [x] 2.4 Parse the Codex event stream into telemetry (tokens, `toolCalls`,
      `codexVersion`, `costSource: 'price-table'`), keeping no message or
      command text; verify with `codex.test.ts` rows over recorded streams,
      including one whose text must not appear in the result
- [x] 2.5 Classify how a cell ended: success, timeout, crash, or one of the
      `InfraFailure` kinds; verify with a row per kind in `codex.test.ts` and
      `agent.test.ts`, including a retry notice followed by success, which is
      not a failure
- [x] 2.6 Stop a cell at `timeoutMs` (30 minutes by default) in both harnesses,
      leaving no process the agent started and recording an unknown cost where
      no usage was reported; verify with `codex.test.ts` and `agent.test.ts`
      rows, the Codex one against a stub `codex` whose child would otherwise
      outlive it
- [x] 2.7 Make `runAgent` choose the driver from `MODEL_HARNESS`, and give
      Claude cells `binDir` first on PATH and `costSource: 'agent-cli'`; verify
      with `agent.test.ts` rows, and that `executable: 'bun'` still occurs once
      in `agent.ts` and once in `review.ts`
- [x] 2.8 Add the OpenAI and Codex API keys to `buildSentinels` in
      `sentinels.ts`, and verify with a row that a report holding either is
      refused

## 3. Sandbox

- [x] 3.1 Give each cell a private root holding the project, `bin/`, the tool's
      home and the agent's home, removed whole at teardown; verify with
      `sandbox.test.ts` rows for the layout, two cells sharing no parent but the
      temp directory, and nothing left after teardown
- [x] 3.2 Write only the arm's own tool into `bin/`, built from
      `cospecSourceArgv` or `openspecArgv`, and run it once before the agent
      starts, failing the cell if it does not answer; verify with
      `sandbox.test.ts` rows that each arm's command resolves there and reports
      the working-tree or pinned version, and that a broken one stops the cell
- [x] 3.3 Run both arms' init for the cell's harness with HOME, USERPROFILE, the
      XDG directories and `CODEX_HOME` inside the root; verify with a
      `sandbox.test.ts` row that a narrowed global OpenSpec profile in the
      caller's environment does not change the installed skills, for each arm
      and harness
- [x] 3.4 Record the seed commit, take the diff against it and exclude
      `.agents/**`; verify with `sandbox.test.ts` rows that committed,
      uncommitted and untracked work all appear, and that an untouched sandbox
      gives an empty diff for each arm and harness
- [x] 3.5 Update `runCell` in `run.ts` to pass the harness, `binDir` and
      `homeDir` and to use the new diff and teardown signatures, and verify with
      `mise run typecheck`

## 4. Report

- [x] 4.1 Compute `costPerCompletedTaskUsd` for every aggregate group; verify
      with `report.test.ts` rows for a mix of completed and failed cells, none
      completed (null), and a cell of unknown cost left out of both the spend
      and the count
- [x] 4.2 Render `$/task` beside `cost($)` in the per-scenario and arm by model
      tables, and add the per-model rollup section; verify with `report.test.ts`
      rows on the rendered tables, with an empty value shown as a dash and never
      as 0
- [x] 4.3 Leave cells of unknown cost out of the cost means, spreads and paired
      comparisons, and verify with `report.test.ts` and `stats.test.ts` rows
- [x] 4.4 Return from `judge.ts` the release that served the judge's samples
      (the name the reply gives, or what `/models` lists for the id when the
      reply only repeats it), and record it with the Codex version in `RunMeta`
      and the published provenance; verify with `judge.test.ts` and
      `publish.test.ts` rows, including a report from before these fields
      existed
- [x] 4.5 State the cost basis next to the published cost figures, and verify
      with a `publish.test.ts` row for a report holding both cost sources
- [x] 4.6 Make the publish banner warn on a dirty tree, a HEAD that is not an
      ancestor of `origin/main`, or a report that still has skipped cells;
      verify with `publish.test.ts` rows for a clean worktree branch at
      `origin/main` (no banner), an unmerged commit, a dirty tree and a skipped
      count

## 5. Run control

- [x] 5.1 Record a cell with an `infraFailure` as skipped with its reason and no
      scores; verify with a `resume.test.ts` row per kind, and one showing that
      an ordinary agent failure is still scored
- [x] 5.2 Make `--resume` run skipped cells again and replace their old rows;
      verify with `resume.test.ts` rows that the merged results hold one row per
      cell and that finished cells are left alone
- [x] 5.3 Run Claude and Codex cells in separate pools of `--concurrency`
      workers each, and stop scheduling a harness after its first usage limit
      while the other continues; keep the scheduling in a module a test can
      import (`pool.ts`), and verify with `pool.test.ts` rows using a stub
      runner
- [x] 5.4 Say in the `--concurrency` text in `matrix.ts` that the number applies
      per harness, and verify by reading it against 5.3

## 6. Docs

- [x] 6.1 Update `docs/bench.md`: the seven models and their efforts, both
      harnesses and the logins they need, the cost basis, how cost per task is
      computed and that cells of unknown cost are left out of it, sandbox
      isolation, skipped cells and resuming, per-harness concurrency, the
      floating judge id and its release name, what a failed review counts as,
      and the publish banner's reasons; verify each statement against the source
      and that its commands parse
- [x] 6.2 Update the bench row in `.agents/shared.md` and any other line there
      this change makes stale, run `mise run agents:sync`, and verify with
      `mise run agents:check`
- [x] 6.3 Update the bench task descriptions in the root `mise.toml`, and verify
      a search for the old model ids in it and in `docs/bench.md` finds nothing

## 7. Checks across units

- [x] 7.1 Run one live cell per model and arm
      (`mise run bench -- --scenario ci --repeats 1 --concurrency 2 --review`),
      and verify by hand that each of the seven runs end to end and its
      `cells.jsonl` row records a cost and its source. This checks the plumbing
      only; the measured numbers have no target
- [x] 7.2 Run `mise run test:bench`, `mise run typecheck`, `mise run lint` and
      the CLI unit test `compile-autoload-flags.test.ts`, and verify all pass
      and that `git diff` against the branch's base shows nothing under
      `apps/cli`. The archive commit follows this one
