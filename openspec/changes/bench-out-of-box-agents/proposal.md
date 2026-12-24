# Proposal

## Why

The benchmark should show what a person using cospec or OpenSpec gets, and that
person runs Claude Code or Codex as it ships. Today's cells do not:

- Claude cells run through the Claude Agent SDK, which launches its own bundled
  copy of Claude Code instead of the `claude` CLI the operator has installed.
- Claude cells are stripped. The tool set is cut to seven tools, and bundled
  skills and auto-memory are switched off.
- Codex cells are stripped too. Bundled skills, subagents, web search and other
  shipped features are disabled, and the context window is capped at 272,000
  tokens.

The rule from here on: a cell runs the agent CLI as it ships, isolated only from
the operator's own configuration.

## What Changes

- **Claude cells.** The harness starts the `claude` on PATH in print mode with
  streamed JSON output, as it already starts `codex`. The account is
  `CLAUDE_CONFIG_DIR` from the invoking environment.
- **Reviewer.** It moves to the same CLI. It keeps its read-only tool set,
  because it is the harness's measuring instrument and not a subject.
- **What a cell keeps.** The default system prompt, the full default tool set,
  bundled skills, and the default context window, memory and shell behaviour, in
  both harnesses. The sandbox project's own files stay too, since they are the
  arm under test.
- **What stays out.** The operator's settings, instructions, skills, plugins,
  hooks, account-linked connectors and MCP servers, shell startup files,
  enclosing session variables, and the judge and API keys. Session history and
  update checks stay off, which removes nothing the agent can do.
- **What the harness still sets.** The model and its effort, the one workflow
  sentence both arms get, permission bypass, the arm's tool first on PATH, the
  30-minute limit, and a turn and budget ceiling where the CLI offers one.
- **Proof of isolation.** Each driver checks what the CLI reports at start and
  refuses the cell as a `config` infrastructure failure if anything of the
  operator's is present.
- **Codex pricing.** With the cap gone, a request above 272,000 input tokens is
  billed at a higher tier, and the event stream does not show which requests
  crossed it. The docs state that limit of the cost figure.
- **Dependency.** `@anthropic-ai/claude-agent-sdk` is removed.
- **Tests.** `agent.test.ts`, `review.test.ts`, `driver.test.ts` and
  `codex.test.ts` in `packages/bench/test/unit/` cover the new command lines,
  environments and isolation checks. The one entry in
  `apps/cli/test/unit/compile-autoload-flags.test.ts` that counts the SDK's
  `executable: 'bun'` option goes with the SDK.

Non-goals:

- No product code: nothing under `apps/cli/src` changes.
- No new scenarios or metrics, and no change to how a cell is scored.
- Re-running the matrix and republishing its numbers. Every cell changes
  meaning, so that follows separately, and it is not part of this change's
  acceptance.

## Impact

- `packages/bench`: the two drivers, the reviewer, their unit tests, comments
  and `package.json`. The harness stays advisory and never gates CI.
- Outside it: root `bun.lock`, the one test inventory entry above,
  `docs/bench.md`, and `.agents/shared.md` with the `CLAUDE.md` and `AGENTS.md`
  it syncs into.
- Bench runs with Claude cells or `--review` now need `claude` installed on
  PATH. Unit tests need no login and make no live call.
- Results from before this change are not comparable with later ones.
- No cospec command, flag, schema, validation rule or exit code changes, so
  `apps/docs` needs no update.
