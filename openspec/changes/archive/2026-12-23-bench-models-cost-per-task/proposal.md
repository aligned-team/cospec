# Proposal

## Why

The benchmark matrix names two older models, `claude-sonnet-5` and
`claude-opus-4-8`. The owner wants seven current models across two vendors, and
a figure for what one completed task costs. Planning this also turned up three
defects that make today's results unreliable:

- The cospec arm's CLI is not on the agent's PATH. The skills tell the agent to
  run `cospec`, which resolves to whatever the machine has. On the planning
  machine that is a mise shim that fails, while `openspec` works.
- Sandbox init reads the operator's global OpenSpec config, so the set of
  installed skills depends on a personal file.
- The diff capture compares against HEAD, so work the agent commits disappears
  from it. It also does not exclude `.agents/`, so a Codex cell's installed
  skills would be reviewed as if the agent had written them.

## What Changes

All of this is in `packages/bench` and its docs.

- **Models.** The matrix is exactly `claude-opus-5-6`, `claude-sonnet-5-6`,
  `claude-haiku-5-5`, `gpt-6.3-astra`, `gpt-6.2-sol`, `gpt-6.1-terra` and
  `gpt-6-luna`. Opus and Astra run at `medium` effort, the other five at `high`,
  always passed explicitly. The smoke cell and the reviewer both use
  `claude-haiku-5-5`.
- **Claude driver.** The Agent SDK pin moves to `0.3.357`, because the old one
  predates the three Claude models.
- **Codex driver.** GPT cells run through the `codex` CLI on PATH, spawned
  directly with no new dependency. The account is the invoking environment's
  `CODEX_HOME`, and Codex cells are refused when it is unset. Both harnesses get
  a wall-clock limit per cell.
- **Cost basis.** Claude cells keep the SDK's reported cost. Codex reports only
  tokens, so the harness prices those cells from published list prices. Each
  cell records which source its cost came from. Both are API list-price
  equivalents, not a bill. A cell with no usage has an unknown cost, never 0.
- **Cost per task.** A group's total spend divided by the number of its cells
  whose task completed, over cells that have a cost, and empty when none
  completed. It appears as `$/task` beside the mean cost in the per-scenario and
  arm by model tables, and in a new per-model rollup.
- **Sandbox.** Each cell gets a private root whose `bin/` holds only its arm's
  tool, resolved by path, put first on the agent's PATH and checked before the
  agent starts. Both arms' init runs with its home and config directories inside
  that root, so each tool installs its own defaults. The diff is taken against
  the recorded seed commit and excludes `.agents/`.
- **Run control.** A cell that failed for a usage or rate limit, auth, an
  overloaded server, a model reroute or a rejected config is recorded as
  skipped, not as a result, and `--resume` runs it again. A usage limit stops
  scheduling more cells of that harness. Claude and Codex cells run in separate
  pools of `--concurrency` workers each.
- **Provenance.** Reports record the Codex version and the judge model name the
  API returned, since the judge id `deepseek-flash` can move to a new snapshot.
  The publish banner warns when the tree is dirty or HEAD is not an ancestor of
  `origin/main`, instead of whenever the branch is not named `main`.
- **Tests.** The rows in `packages/bench/test/unit/` for each module above are
  updated, with new `codex.test.ts` and `pricing.test.ts`.

Non-goals:

- No change to `apps/cli`. It stays byte-identical.
- Running the full benchmark and publishing its numbers. That happens separately
  and is not part of this change's acceptance.
- No new scenarios, and no change to the existing scenarios' tasks or scoring.

Results from this harness are not comparable with earlier published ones: the
models, the installed skills and the CLI the agent reaches all differ.

## Impact

- `packages/bench`: sources, unit tests, fixtures, `package.json` and
  `mise.toml`. The harness stays advisory and never gates CI.
- Outside it: root `bun.lock` (from the SDK bump), the bench task descriptions
  in the root `mise.toml`, `docs/bench.md`, and `.agents/shared.md` with the
  `CLAUDE.md` and `AGENTS.md` it syncs into.
- No cospec command, flag, schema, validation rule or exit code changes, so
  `apps/docs` needs no update.
- Bench runs now need a Codex login as well as a Claude one, unless `--model`
  selects a single vendor. Unit tests need neither.
