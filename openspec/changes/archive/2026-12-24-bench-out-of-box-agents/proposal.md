# Proposal

## Why

The benchmark should show what a person using cospec or OpenSpec gets, and a
person on a Claude model runs Claude Code as it ships. The Claude cells do not:
they run through the Claude Agent SDK, which launches its own bundled copy of
Claude Code instead of the installed `claude` CLI, and they are stripped to
seven tools with bundled skills and auto-memory switched off.

The rule from here on: a Claude cell runs Claude Code as it ships, isolated only
from the operator's own configuration.

## What Changes

- **Claude cells.** The harness starts the `claude` on PATH in print mode with
  streamed JSON output, as it already starts `codex`. The account is
  `CLAUDE_CONFIG_DIR` from the invoking environment.
- **Reviewer.** It moves to the same CLI. It keeps its read-only tool set,
  because it is the harness's measuring instrument and not a subject.
- **What a Claude cell keeps.** The default system prompt, the default tool set
  and bundled skills apart from the few calls the next bullets name, and the
  default context window, memory and shell behaviour. The sandbox project's own
  files stay too, since they are the arm under test.
- **What stays out.** The operator's settings, instructions, skills, plugins,
  hooks, account-linked connectors and MCP servers, shell startup files,
  enclosing session variables, and the judge and API keys. Update checks stay
  off, which removes nothing the agent can do. Session history is written while
  a cell runs, because Claude Code continues a finished sub-agent from it, and
  deleted when the cell ends.
- **The operator's other sessions.** Claude Code ships tools that list and
  message other agent sessions, which could reach the operator's own from inside
  a cell. A headless cell can list every running session of its account home and
  deliver a message to one, so permission rules deny messages addressed to
  another session and withhold `ListAgents`, whose one list mixes those sessions
  with the cell's own sub-agents. Messages from other sessions into a cell are
  refused as well. Local sub-agents inside the cell keep working as they ship.
- **The operator's account.** Claude Code also ships tools whose effect lands on
  the operator's account, organization, devices or cloud, and a cell runs
  unattended with permission prompts bypassed. Everything that works on the
  sandbox, the cell's own session, its local sub-agents or the open web stays.
  Permission rules withhold the tools that save or publish a plugin, share an
  onboarding guide, push a notification, or manage scheduled cloud agents, and
  deny three single uses of tools that stay: the `schedule` skill, a sub-agent
  in a cloud session, and the `ultra` level of `/code-review`, which is a billed
  cloud review. The rules cover tool calls only. A cell's shell can still run
  any program signed in as the operator, `claude` included, as a person's can.
- **What the harness still sets.** The model and its effort, the one workflow
  sentence both arms get, permission bypass, the arm's tool first on PATH, the
  30-minute limit, and a turn and budget ceiling.
- **Proof of isolation.** The Claude driver checks what the CLI reports at start
  and refuses the cell as a `config` infrastructure failure if anything of the
  operator's is present or a withheld tool is still offered. A rule on a single
  use leaves no trace there, so it rests on the rule alone.
- **Harness commit per cell.** Each cell row records the harness commit it ran
  at, and the report header shows the commits when the report holds cells from
  more than one. Today a resumed or partly re-run report mixes them silently.
- **Dependency.** `@anthropic-ai/claude-agent-sdk` is removed.
- **Tests.** In `packages/bench/test/unit/`, `agent.test.ts`,
  `claude-cli.test.ts`, `review.test.ts` and `driver.test.ts` cover the command
  lines, environments and isolation checks, and `report.test.ts` and
  `resume.test.ts` cover the recorded commits. The one entry in
  `apps/cli/test/unit/compile-autoload-flags.test.ts` that counts the SDK's
  `executable: 'bun'` option goes with the SDK.

Non-goals:

- The Codex driver. It still disables some features Codex ships, such as bundled
  skills, subagents and web search, and still caps the context window at 272,000
  tokens. Restoring them is a separate change, because the Codex account the
  benchmark uses is at its usage limit until 2026-12-26 and the result could not
  be checked against a real model before then. Until that change lands, Claude
  and GPT cells are not configured alike, so a comparison between the two
  families is not like for like. The comparison of cospec with OpenSpec within
  one model is unaffected, since both arms get the same configuration.
- No product code: nothing under `apps/cli/src` changes.
- No new scenarios or metrics, and no change to how a cell is scored.
- Re-running the matrix and republishing its numbers. Every Claude cell changes
  meaning, so that follows separately, and it is not part of this change's
  acceptance.

## Impact

- `packages/bench`: the Claude driver, the reviewer, the cell rows and report
  header, their unit tests, comments and `package.json`. The harness stays
  advisory and never gates CI.
- Outside it: root `bun.lock`, the one test inventory entry above,
  `docs/bench.md`, and `.agents/shared.md` with the `CLAUDE.md` and `AGENTS.md`
  it syncs into.
- Bench runs with Claude cells or `--review` now need `claude` installed on
  PATH. Unit tests need no login and make no live call.
- Claude cells and reviews from before this change are not comparable with later
  ones.
- No cospec command, flag, schema, validation rule or exit code changes, so
  `apps/docs` needs no update.
