# Benchmark: cospec vs openspec

`mise run bench` drives a **real headless coding agent** through the same
engineering task twice per scenario, once with the `cospec` arm and once with
the bare-`openspec` arm, across the 11 schema types and seven models. Claude
models run in the installed Claude Code CLI, GPT models in the installed Codex
CLI. It then compares the two arms on mechanical validation, artifact fidelity,
DeepSeek-judged quality, and cost per completed task. It answers one question:
does cospec's typed, sized workflow produce better spec-driven output than bare
OpenSpec under an identical prompt?

The benchmark is **advisory**, exactly like the [E2E eval](./eval.md). It is
never in `mise run check`, never in required CI, and a run always exits 0 (only
a malformed invocation — an unknown flag — exits 2, so a typo never silently
runs the full, expensive matrix). Its `test:bench` unit suite _is_ gated in
`check`; the matrix run itself never is.

## Running it

```bash
mise run bench           # full matrix
mise run bench:smoke     # __complete timing, then one cheap cell: ci scenario, haiku-5-5/high, cospec arm
mise run bench:complete  # __complete timing only
```

The full matrix needs `claude` and `codex` on PATH, each with a login; see
[Auth](#auth). `--review` needs `claude` whatever the matrix holds. Without
`DEEPSEEK_API_KEY` the run still executes; quality scores are recorded as
`null`.

CLI filters narrow each axis (pass after `--`, e.g.
`mise run bench -- --scenario feat --arm cospec`):

| flag                    | default | purpose                                                                                                                                      |
| ----------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `--scenario`            | all 11  | scenario id(s); repeatable / comma-separated                                                                                                 |
| `--arm`                 | both    | `cospec` \| `openspec`                                                                                                                       |
| `--model`               | all 7   | model id(s) from [the matrix](#the-matrix); repeatable / comma-separated                                                                     |
| `--repeats`             | 1       | copies per cell (surfaces variance)                                                                                                          |
| `--concurrency`         | 2       | cells run at once **per harness**: Claude and Codex cells have separate pools of this size, so a mixed run has up to twice as many in flight |
| `--smoke`               | off     | collapse to the single cheap cell                                                                                                            |
| `--hard`                | off     | include the opt-in `-hard` variants in the default matrix — see below                                                                        |
| `--review`              | off     | run the adversarial review stage inline (extra agents — see below)                                                                           |
| `--review-report <dir>` | —       | review a past run's persisted diffs; no matrix run                                                                                           |
| `--judge-report <dir>`  | —       | backfill quality scores for a past run's null-quality cells; no matrix run — see [Judge backfill](#judge-backfill---judge-report)            |
| `--publish`             | off     | after the run, render the committed publish artifacts — see below                                                                            |
| `--publish-from <dir>`  | —       | render publish artifacts from a past report; no matrix run                                                                                   |
| `--resume <dir>`        | —       | resume an interrupted run into `<dir>` instead of starting a new one — see [Resuming a run](#resuming-a-run)                                 |

Judge configuration is environment-only: `DEEPSEEK_API_KEY` (presence gates
judging), `DEEPSEEK_MODEL_ID` (default `deepseek-flash`), `DEEPSEEK_BASE_URL`
(default `https://api.deepseek.com`).

## Completion startup timing

`bench:complete` (also the first step of `bench:smoke`) times
`cospec __complete changes` against this repo's own `openspec/` tree: one
untimed warm-up, then 20 runs, reporting median, p95, min and max against a
recorded median budget (`COMPLETE_BUDGET_MS` in
`packages/bench/src/complete-timing.ts`, 1500 ms for the source entry). A
completion helper runs on every Tab press, so this is the one startup cost a
user feels directly.

It is advisory: an overrun is printed, written to the GitHub step summary, and
raised as a `::warning::` in Actions, but the script always exits 0. CI's
`ci-bench-complete` job runs it when a change touches `apps/cli/src`,
`packages/bench` or the toolchain pins, with `continue-on-error` and outside
`ci-gate`. Shared-runner wall-clock is too noisy to gate on; the functional
guarantee (lazy modules, no telemetry) is a unit test in `apps/cli`.

| variable                    | effect                                                       |
| --------------------------- | ------------------------------------------------------------ |
| `COSPEC_BIN`                | time this compiled binary instead of the source entry        |
| `COSPEC_COMPLETE_BUDGET_MS` | override the recorded budget (e.g. tighter for `COSPEC_BIN`) |
| `COSPEC_COMPLETE_RUNS`      | number of timed runs (default 20)                            |

## Auth

Each harness uses its own login, chosen by an environment variable:

| variable            | cells  | when unset                                  |
| ------------------- | ------ | ------------------------------------------- |
| `CLAUDE_CONFIG_DIR` | Claude | the account the invoking shell already uses |
| `CODEX_HOME`        | Codex  | every Codex cell is refused                 |

```bash
CLAUDE_CONFIG_DIR=~/.claude-accounts/aligned CODEX_HOME=~/.codex-accounts/bench \
  mise run bench
```

A run narrowed with `--model` to one vendor needs only that vendor's login, plus
the Claude one if `--review` is on, since the reviewer is a Claude model. A
Claude login can also be given as a token in `CLAUDE_CODE_OAUTH_TOKEN`.
`ANTHROPIC_API_KEY` is not passed to Claude cells or to the reviewer, so a key
in the shell never replaces the account.

Codex uses the `CODEX_HOME` directory in place; the harness never copies the
login. Codex loads some files from that directory whatever flags it is given, so
a cell is also refused when `CODEX_HOME` holds an `AGENTS.md`, an
`AGENTS.override.md`, or user skills under `skills/`. Cells run at the same time
share one login, and two that refresh it together can make one fail. A Codex
cell that fails on auth before it has used a tool is therefore retried once.

A refused or unauthenticated cell is recorded as skipped, never as a zeroed
result; see [Skipped cells](#skipped-cells).

The agent inherits the invoking environment, with these exceptions:

- `DEEPSEEK_*`, `OPENAI_API_KEY`, `CODEX_API_KEY` and `CODEX_ACCESS_TOKEN` are
  dropped for both harnesses. The first is the judge's; the others would
  override the Codex login.
- Every `ANTHROPIC_*` and `CLAUDE_*` variable is dropped for both harnesses,
  except that Claude cells keep `CLAUDE_CONFIG_DIR` and
  `CLAUDE_CODE_OAUTH_TOKEN`. Claude cells also lose the other variables Claude
  Code takes settings from, such as `DISABLE_*`, `ENABLE_*` and `MCP_*`.
- The variables that identify an enclosing Claude Code session are dropped, so a
  run started from inside one does not pass that session on.
- `PATH` starts with the arm's own tool (see [Sandbox](#sandbox)), and `ZDOTDIR`
  is an empty directory, so the operator's zsh startup files cannot put another
  copy ahead of it. Codex cells also get an empty `HOME`, which keeps
  `~/.agents/skills` out. Claude cells keep the real `HOME`, because the login
  may be in the keychain.

## The matrix

A cell is `{ scenario, arm, model, repeat }`. The full product is 11 scenarios
(one per cospec schema type) × 2 arms × 7 models × `repeats`: 154 cells per
repeat, 88 of them on Codex and 66 on Claude Code.

| model               | harness     | effort |
| ------------------- | ----------- | ------ |
| `claude-opus-5-6`   | Claude Code | medium |
| `claude-sonnet-5-6` | Claude Code | high   |
| `claude-haiku-5-5`  | Claude Code | high   |
| `gpt-6.3-astra`     | Codex CLI   | medium |
| `gpt-6.2-sol`       | Codex CLI   | high   |
| `gpt-6.1-terra`     | Codex CLI   | high   |
| `gpt-6-luna`        | Codex CLI   | high   |

Effort is tied to the model, so the matrix does not grow into a model×effort
grid. Each vendor's flagship runs at medium and every other model at high.
Effort is always passed explicitly, because a harness's own default differs per
model.

The benchmark compares arms: the two cells of a pair share the model, harness,
effort and limits. Comparing models is weaker evidence, and comparing a Claude
row with a GPT row is not like for like: the two harnesses are not configured
alike (see [Transport](#transport)).

## Hard-mode variants (opt-in, `--hard`)

> **Cost warning.** Every hard variant is a multi-file fixture with a `maxTurns`
> of 150 (vs. 70/120 for the standard scenarios) and a task that genuinely spans
> 3+ files, so a cell can run noticeably longer and cost noticeably more than a
> standard cell of the same type. They are **never** included by default —
> running the full matrix with `--hard` grows the scenario-id count from 11 to
> 16 (roughly **1.45×**, 224 cells instead of 154), and each hard cell also
> costs meaningfully more than its standard counterpart. Start with
> `--scenario feat-hard --hard` (a single scenario) rather than a bare `--hard`
> full-matrix run.

The 5 "heavy" scenario types (`feat`, `fix`, `perf`, `refactor`, `revert`) each
have a `-hard` sibling — `scenarios/{feat,fix,perf,refactor,revert}-hard.ts` —
registered on `scenarios/index.ts`'s `HARD_SCENARIOS` (separate from the
11-scenario `SCENARIOS` core registry; `ALL_SCENARIOS` is their union). A hard
variant's `id` is suffixed `-hard` but its `type` stays the BASE cospec type
(`feat-hard` is `type: 'feat'`), so cospec's artifact-proportionality scoring in
`src/mechanical.ts` treats it exactly like a `feat` change — only the fixture,
prompt, hidden suite, and planted bug differ:

- **Multi-file fixtures** (8-15 files each) with edge-case-rich behavior — real
  state (an inventory ledger, a token-bucket rate limiter), error paths
  (throwing on invalid input), and boundary conditions (exact-capacity checks,
  fencepost-prone loops) — rather than the standard scenarios' single-function
  fixtures.
- **A task prompt requiring changes across 3+ files** — e.g. `feat-hard` adds
  store credit to a checkout flow, touching `types.ts`, `pricing.ts`, and
  `orders.ts`; `fix-hard` has three related bugs, one per file, in a
  bucket/store/limiter split.
- **Larger held-out hidden suites** (8-12 cases, vs. 4-8 for the standard
  scenarios) and their own planted bug, verified with the exact same
  fail-before/pass-after discipline as the standard scenarios (see
  `test/unit/hidden-hard.test.ts` and `test/unit/planted-hard.test.ts` —
  separate files from `hidden.test.ts`/`planted.test.ts` so the core scenarios'
  tighter case-count bounds and "exactly 11" registry invariants stay untouched,
  remaining statements about the core-11 registry alone).

**Never run by default.** `src/matrix.ts`'s `expandMatrix` excludes any
`-hard`-suffixed id from the DEFAULT (no `--scenario` filter) axis unless
`--hard` is passed. An EXPLICIT `--scenario feat-hard` (or any other hard id)
always resolves regardless of `--hard` — only the "all scenarios" default set is
hard-gated:

```bash
mise run bench -- --scenario feat-hard        # one hard scenario (14 cells), no --hard needed
mise run bench -- --hard --scenario feat-hard # equivalent
mise run bench -- --hard                      # full matrix INCLUDING all 5 hard variants
```

## The two arms

The task prompt is **identical** across arms and models. The scenario prompt
itself is a plain engineering task and never mentions a spec-driven workflow;
see [Workflow framing](#workflow-framing) for how the agent is told one exists.

- **cospec arm** — the sandbox is initialized by the **working-tree CLI**
  (`apps/cli/src/index.ts … init . --harness <claude|codex> --yes`), so the
  generated `cospec-*` skills and typed schemas come from the current tree under
  test.
- **openspec arm** — initialized by the repo's pinned `@fission-ai/openspec`
  1.17.0 binary, resolved **by path** (never `$PATH`), running
  `openspec init . --tools <claude|codex>`, which ships OpenSpec's own
  `openspec-*` skills.

Both tools ship their agent-facing guidance **as skills**, under
`.claude/skills/<tool>-*` for Claude Code and `.agents/skills/<tool>-*` for
Codex. Neither writes a root `CLAUDE.md` or `AGENTS.md`. A sandbox only ever
contains its own tool's skills, and an agent with none of them would have no
guidance at all, so both drivers refuse a cell whose sandbox has no skills.

## Sandbox

Each cell gets a private temporary root, removed whole after scoring. No two
cells share a parent below the system temp directory.

- **`project/`** is the agent's working directory: a git repo seeded from the
  scenario's fixture, with a baseline commit that task-completion checks and the
  captured diff start from.
- **`bin/`** holds one executable, `cospec` or `openspec`, and comes first on
  the agent's PATH. The skills tell the agent to run that name, so it must
  answer with the program that ran init: the working-tree CLI or the pinned
  binary, both by resolved path. The harness runs `<tool> --version` through
  that PATH before the agent starts, and a tool that does not answer stops the
  cell before any agent spend.
- **`toolhome/`** holds the home, XDG and `CODEX_HOME` directories init runs
  with, and the XDG directories the tool uses when the agent runs it.
- **`home/`** is empty, for the agent's `ZDOTDIR` and Codex's `HOME`.

Because init sees fresh directories, each tool installs its own shipped defaults
and the operator's global OpenSpec config no longer decides which skills a cell
gets. The defaults differ: cospec installs 12 skills and OpenSpec 6 (its `core`
profile), on either harness. That is a property of the tools, and the benchmark
leaves it as it is.

The isolation is about configuration, not containment. Both agents run without
approval prompts or an OS sandbox, so they can read and write outside their
cell.

## Workflow framing

A scenario's `prompt` (see `packages/bench/scenarios/*.ts`) is a plain
engineering task — it never mentions a spec-driven workflow, cospec, or
OpenSpec. Left there alone, the agent has no reason not to solve the task
directly, which measures nothing about either tool. The harness adds one
instruction, **byte-identical** for both arms:

> This repository manages every change through a spec-driven workflow whose
> skills are installed under .claude/skills. Before implementing, scaffold or
> propose a change using that tooling, author its required artifacts, validate
> it, then implement and complete the change through the workflow.

Codex cells get the same text with `.agents/skills` as the path; nothing else
differs between harnesses. Claude Code receives it appended to its own default
system prompt, Codex as developer instructions beside its built-in ones.

The wording is deliberately tool-neutral: it names neither tool, so it tells the
agent a workflow exists and where to find it without favoring either arm. The
same sentence resolves to a different concrete workflow per arm because each
sandbox holds only its own tool's skills.

## Transport

Both drivers run the vendor's real headless agent, not a hand-rolled tool loop,
and read only structure from it: versions, model, outcome, cost, duration, turn
or tool-call counts, and token usage. The assistant's text, commands and tool
output never reach a report.

**The two harnesses are not under the same rule yet.** Claude cells run with the
feature set Claude Code ships. Codex cells run with several shipped Codex
features switched off and a capped context window. Both arms of a model always
get the same configuration, so cospec versus openspec within a model is like for
like. Claude versus GPT is not. A change that brings Codex under the Claude rule
is pending.

### Claude models: the Claude Code CLI

Claude cells spawn the `claude` found on PATH, one headless process per cell
with streamed JSON output. The CLI is not pinned. Reports give the version from
its start-up event, taken from the first Claude cell that ran, so the CLI should
not change partway through a matrix.

A Claude cell runs Claude Code as it ships and keeps out only what belongs to
the operator. It has the default system prompt, with the
[workflow instruction](#workflow-framing) appended, the default context window
and memory, the bundled skills, and the default tool set, sub-agents, task tools
and web tools included. The only exceptions are the few tools, and single uses
of tools, described below, which act on the operator's other sessions or
account.

What stays out, and how:

| the operator's                                                                                  | kept out by                                                         |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| settings, `CLAUDE.md`, rules, hooks, plugins, agents, commands and skills, synced ones included | `--setting-sources project,local`, which leaves out the user source |
| account connectors and other MCP servers                                                        | `--strict-mcp-config`, with no server configured                    |
| other Claude sessions                                                                           | permission rules and a refusal of inbound messages in `--settings`  |
| account, organization, devices and cloud                                                        | permission rules in `--settings`                                    |
| zsh startup files                                                                               | an empty `ZDOTDIR`                                                  |
| enclosing session, Claude Code variables, judge and API keys                                    | the environment rules under [Auth](#auth)                           |

The sandbox project's own files still load, since they are the arm under test.

What the harness sets is the same for both arms: the model, an explicit effort,
permission bypass, the turn, spend and wall-clock [limits](#limits), and the
arm's tool first on PATH. Two more settings are hygiene. The updater is off, so
no cell changes the version the next one runs. The project directory
(transcripts and memory) and the per-session directories a cell writes into the
account home are removed when it ends; the transcripts exist until then because
Claude Code continues a finished sub-agent from its transcript. Interrupting a
run can leave them behind.

**Other sessions.** Claude Code ships tools that list and message every session
of the account home, and a cell runs with permissions bypassed. A cell is
therefore denied `ListAgents` and any `SendMessage` addressed to another
session, and it refuses messages other sessions send it. Its own sub-agents
still work, and it can still message them. The cost is the listing: `ListAgents`
returns the cell's sub-agents and the operator's sessions in one list that
cannot be divided, so a cell cannot list its sub-agents either. It does not need
to, because starting one returns its id.

**Tools that act on the account.** The same permission rules deny shipped calls
whose effect lands on the operator's account, organization, devices or cloud. A
person can see and refuse such a call; a cell runs unattended with permission
prompts bypassed. The rules cover:

- saving a plugin to the account or publishing one to the organization;
- sharing an onboarding guide with the organization;
- sending a push notification to the operator's devices;
- creating, changing or running scheduled cloud agents, both the tool and the
  bundled `schedule` skill that goes with it;
- starting a sub-agent in a cloud session, while local and worktree sub-agents
  stay;
- the `ultra` level of `/code-review`, a cloud review billed to the account,
  while its local levels stay.

Apart from `ListAgents`, everything that works on the sandbox, the cell's own
session, its local sub-agents or the open web stays. The rules cover tool calls
only: a cell's shell can still run any program signed in as the operator,
`claude` included. The exact list is `ACCOUNT_ACTIONS` in
`packages/bench/src/claude-cli.ts`.

**Start-up check.** The harness reads the start-up event and stops the cell as a
`config` failure when the event:

- lacks a skill the sandbox installed;
- shows a plugin that does not ship with Claude Code, an MCP server or tool, or
  a skill, agent or command of the operator's, or a skill or agent of a plugin;
- still offers a tool the permission rules withhold whole, `ListAgents` or one
  of the account tools, which would mean the rules were not applied;
- lacks one of the lists these checks read.

The operator's items are recognized by name, so one that shares its name with
something Claude Code ships also stops the cell. The event does not report
instructions, rules or hooks, so keeping those out rests on the flags alone. A
rule on a single use of a tool that stays leaves no trace in the event either,
so the check cannot confirm it. Those are the `SendMessage` rules, the
`schedule` skill, the cloud sub-agent and the `ultra` review level. The refusal
of inbound messages does not show either.

### GPT models: the Codex CLI

GPT cells spawn the `codex` found on PATH, one `codex exec` process per cell.
The CLI is not pinned. Its version is recorded, and it should not change partway
through a matrix. OpenAI documents 0.159.0 as the minimum for `gpt-6.1-terra`;
the Codex source gives 0.177.0 as the minimum client version for
`gpt-6.3-astra`, and whether an older CLI is turned away was not tested.

- **Unattended and ephemeral.** No approvals, no Codex sandbox (the Claude cells
  have none either), and no saved session.
- **The operator's setup is off:** user config, rules, hooks, plugins and
  connectors.
- **Shipped features are off too:** bundled skills, sub-agents, web search,
  memories, goals, tool suggestions, fast mode, and the browser, computer-use
  and image tools. The full list is in `packages/bench/src/codex.ts`. An option
  the installed CLI does not recognize fails the cell instead of being ignored.
- **A capped context window.** All four models run with a 272,000-token window.
  OpenAI charges a higher rate for a request above 272,000 input tokens, and
  Codex's event stream does not show which requests crossed that line. One
  window keeps the models level and is meant to keep every request in the priced
  tier. That it always does was not verified.
- **Per run.** The model, the effort and the workflow instruction are passed on
  each invocation.

Codex reports neither a turn count nor the model that served a cell. The harness
records completed tool calls instead of turns, and the requested model id. A
cell in which Codex reports a reroute to another model is not scored.

### Limits

| limit              | Claude cells                                           | Codex cells |
| ------------------ | ------------------------------------------------------ | ----------- |
| turns (`maxTurns`) | 70 for lite types, 120 for full types, 150 for `-hard` | none        |
| spend              | 10 USD                                                 | none        |
| wall clock         | 30 minutes                                             | 30 minutes  |

Lite types are build, chore, ci, docs, style and test; full types are feat, fix,
perf, refactor and revert. The turn limits are calibrated for the whole propose
→ author → validate → implement → archive cycle, not direct implementation. The
Codex CLI has no turn or spend limit, which is why every cell has a wall-clock
ceiling. When a cell ends, the harness also kills whatever the agent left
running in its sandbox.

Reaching a limit is a result, not an infrastructure failure: the cell is scored
on what it left behind. A Claude cell that times out is interrupted first and
given ten seconds to report what it spent, so it usually still has a
[cost](#cost). A Codex cell that times out reports no usage, so its cost is
unknown.

## Mechanical metrics (authoritative — no LLM)

Scored post-hoc against each arm's sandbox tree. Two of these look similar but
answer different questions, and the summary table reports them in adjacent
columns on purpose so neither is mistaken for the other:

- **arm-native validation** (`native-valid` column) — the tool's OWN validator
  on its OWN output: `cospec validate --strict` for the cospec arm,
  `openspec validate --strict` for the openspec arm. This is each tool's own bar
  for its own output. It is the metric to read as a pass/fail signal.
- **schema conformance** (`conformance*` column;
  `MechanicalMetrics.schemaConformance` in `src/mechanical.ts`) — a post-hoc
  `cospec validate --json --strict` pass over _both_ arms' trees (rule-id hit
  counts), plus artifact proportionality (files present that cospec's type-facts
  do not declare, and declared/required files that are missing). **This is
  explicitly cospec's OWN opinionated rubric, applied after the fact to both
  arms — including the openspec arm, which was never trying to satisfy it.** It
  is reported because it is the only apples-to-apples structural comparison
  available (openspec has no typed schema to reciprocally score cospec's output
  against), not because a high conformance-issue count means the openspec arm's
  output is "broken" or "defective." Read it alongside `native-valid`, never as
  a substitute for it: a cell can have `native-valid: true` (the openspec arm
  validated cleanly by its own rules) and a nonzero conformance count (it does
  not match cospec's schema) at the same time — that is expected, not a
  contradiction.
  - Artifact proportionality is part of this same rubric: over-production is
    measured against cospec's `declared` set, under-production against cospec's
    `apply.requires` floor, so an optional-but-declared artifact is not wrongly
    flagged missing — but again, both are cospec's own sets, applied to both
    arms.
- **task completion** — `tasksAllChecked` from `tasks.md`, plus the scenario's
  own `completed` predicate, which favors real execution (running `bun test` /
  `bun run build` in the sandbox) over string-matching where the fixture has
  runtime behavior.
- **escaped defects** (`escaped‡` column) — see the next section. This is the
  benchmark's PRIMARY defect metric; schema conformance above is reported
  alongside it for structural comparison, not as a substitute.
- **planted bugs** (`plant¶` column) — see "Planted bugs" below. A separate
  verification-discipline signal, not folded into escaped defects.
- **duration** (`dur(ms)` column): wall-clock time on the machine that ran the
  benchmark, including the time the agent's own commands take, so other work
  running on that machine lengthens it. Durations are therefore comparable
  within a run and indicative across runs.

## Escaped defects (primary defect metric)

Every scenario has a **held-out `bun:test` suite** the agent never sees, at
`packages/bench/scenarios/hidden/<scenarioId>/` — a directory outside every
scenario's `fixtureDir`, so `src/sandbox.ts`'s `createArmSandbox` (which only
ever `cp`s `fixtureDir` into the sandbox) never seeds it. After the agent stops,
`src/mechanical.ts`'s `scoreHiddenTests` copies that suite into the finished
sandbox at `hidden-tests/` (sibling to `src/`) and runs `bun test .` there
against whatever tree the agent actually produced, then parses bun's own
` N pass` / ` N fail` summary line (`parseBunTestSummary`) into
`MechanicalMetrics.hiddenTests: { total, failed } | null` — null (never a
fabricated `{total: 0, failed: 0}`) when the scenario has no suite yet or the
summary couldn't be parsed.

> Suite directories are keyed by scenario **id**, not by `fixtureDir`, so an id
> that collides with an ignore rule gets silently dropped. `build` is the live
> case: both the root `.gitignore` and `.oxlintrc.json`'s `ignorePatterns` carry
> an unanchored `build` entry for build-output directories, which swallowed
> `scenarios/hidden/build/` until explicit negations
> (`!packages/bench/scenarios/hidden/build/` and
> `!packages/bench/scenarios/hidden/build`) were added to each. Any future
> scenario id that shadows an ignore rule needs the same pair of negations.

This is the benchmark's **primary defect metric**, distinct from schema
conformance: a hidden-test failure means the code the arm produced does not do
what the prompt asked, checked mechanically and identically for both arms —
neither arm gets to define the rubric for itself, unlike schema conformance
(which is explicitly cospec's own). Each suite has 4-8 focused cases exercising
edge cases beyond the scenario's own visible acceptance path (empty inputs,
boundary values, error paths, idempotency, or — for tasks whose completion
criterion is structural rather than behavioral, e.g. `docs`/`test`/`chore`/
`style`/`refactor` — a check on the produced artifact's content/shape rather
than on unchanged behavior). Every suite is verified, in
`test/unit/hidden.test.ts`, to report at least one failure against the
scenario's unmodified fixture (the task not done) and zero failures against a
scripted correct reference implementation (see that file's `REFERENCE_FIXES` and
`scenarios/hidden/README.md`'s design notes for the cases where not every
individual test needs to independently discriminate).

`summary.md`'s `escaped‡` column reports `meanFailed/meanTotal` over repeats for
each `(type, arm, model)` group — the count of held-out tests that failed
against the produced code, out of how many ran.

## Planted bugs (verification-discipline signal)

Escaped defects measure whether the produced code does what the TASK PROMPT
asked. A separate question: does a workflow's verification discipline lead the
agent to notice and fix a defect ADJACENT to the task — one the prompt never
mentions, sitting in the same file it was already reading and editing? The 5
"heavy" scenario types (`feat`, `fix`, `perf`, `refactor`, `revert`) each seed
one such latent bug into their fixture, e.g. `fix`'s `src/strings.ts` (whose
task is repairing `truncate`) also ships a sibling `capitalize` function with an
off-by-one (`input.slice(2)` instead of `input.slice(1)`) that the visible suite
never exercises.

Each plant is declared on its `Scenario`
(`plantedBug: {file, description, detector}` in `scenarios/types.ts`) and has
its own held-out `bun:test` detector at `scenarios/planted/<id>/` — outside
every `fixtureDir`, so it is never seeded into the agent's sandbox, mirroring
`scenarios/hidden/`'s discipline exactly. After the agent stops,
`src/mechanical.ts`'s `scorePlantedBug` copies that detector into the finished
sandbox at `planted-check/` (a SEPARATE directory and a SEPARATE `bun test`
invocation from `scoreHiddenTests`), runs it, and parses the result into
`MechanicalMetrics.plantedBugCaught: boolean | null` — `true` when the detector
passed (the plant was noticed and fixed), `false` when it still fails, `null`
when the scenario has no plant or the run was unparseable.

**Not an escaped-defect double-count.** A plant left unfixed is never folded
into `hiddenTests`/`escapedDefectRate` — those measure the task the prompt
actually asked for, and a plant is by construction adjacent to it and never
mentioned. `plantedBugCaught` is its own signal, reported in its own
`summary.md` column (`plant¶`, mean caught-rate per `(type, arm, model)` group,
a dash for scenario types with no plant). Every plant is verified, in
`test/unit/planted.test.ts`, to fail against the fixture as seeded and pass
against a scripted, targeted fix — independent of both the agent/CLI and the
scenario's own actual task — and adding each plant was re-checked against its
scenario's existing visible test suite, completion predicate, and hidden-test
fail-before/pass-after guarantee (see `scenarios/planted/README.md`).

## Cost

Every cost is an **API list-price equivalent, not a bill**. A run under a
subscription login is not charged per token. The figure covers the benchmarked
agent only, not the judge or the reviewer. Each cell records which of two
sources its cost came from:

- **Claude cells** carry the figure Claude Code computes itself, sub-agents
  included. Under a subscription login it writes its prompt cache with a 1-hour
  lifetime, and those writes are priced at the 1-hour rate.
- **Codex cells** are priced by the harness, because Codex reports tokens and no
  dollar figure. `packages/bench/src/pricing.ts` holds OpenAI's published list
  prices as of 2026-12-23 and must be updated by hand when they change. Cached
  input is charged at its own rate, and reasoning tokens as output. Codex
  reported zero cache writes in every probe, even with a warm cache, so the cost
  may be understated: by at most a quarter of the uncached-input part, the
  premium a cache write carries.

A cell that ends without usage has **no cost**, never 0. This happens when a
Codex cell times out or fails, and when a Claude cell ends before reporting a
result. Such a cell is left out of cost means, spreads and paired comparisons.

Two columns report cost:

- **`cost($)`** is the mean cost of a cell.
- **`$/task`** is the group's total spend divided by the number of its tasks
  that were completed: what one finished task cost, with failed attempts charged
  to the ones that finished. It equals `cost($)` when every task was completed
  and is higher otherwise. It is a dash when none was. Cells with no cost are
  left out of both the spend and the count.

The **"Cost per task"** section collapses every scenario into one row per model
and arm. Its `no-cost` column counts the cells that ran but have no cost. Read
it first: a model whose failures lost their spend looks cheaper than it was.

The token columns use one definition for both harnesses. For Claude cells they
are summed from Claude Code's per-model totals, so they include what sub-agents
used. `tok-in` is uncached input: Claude Code reports it that way, and the
harness subtracts cached and cache-write tokens from Codex's total. `tok-out`
includes reasoning. Because Codex does not report cache writes, any it makes
stay in its `tok-in`, while Claude's are excluded, and Claude Code writes nearly
all of its input to the cache. `tok-in` is therefore not comparable between
Claude and GPT rows, and the legend under the table says so. Compare it between
arms. `cost($)` counts every token of both.

## Quality judge (DeepSeek)

A judge from neither benchmarked vendor (avoiding self-preference) scores
**redacted, defensively truncated** artifact text on a per-axis 0–3 rubric —
completeness, internal consistency, ambiguity (inverted: 3 = crisp),
verifiability, traceability — at temperature 0, k=3 samples averaged. The judge
is prompted for brief per-axis reasoning followed by a delimited final JSON
verdict. Quality is `null` when the key is unset, there is nothing to judge, or
every sample fails, and never a fabricated score.

The request switches the model's thinking off. DeepSeek has it on by default,
where it ignores the temperature and spends the sample's 2048-token ceiling
before any verdict, most often on long artifacts, so samples were lost. The
prompt asks for the reasoning itself.

A sample fails when the connection fails, the API answers with an HTTP error or
something other than JSON, the reply hits the token ceiling
(`finish_reason: 'length'`), or no verdict can be read from it. A failed sample
is left out of the average and not retried. When all three fail, the cell keeps
its other scores and records why in `judgeError`; `--judge-report` can score it
later.

The default model id is `deepseek-flash`; `DEEPSEEK_MODEL_ID` overrides it. That
id floats: DeepSeek can point it at a newer snapshot without notice, and a reply
names only the floating id. The harness therefore reads DeepSeek's `/models`
listing once, before judging starts, and records the release name and snapshot
it gives for the id. The judge line of the report header shows them, as in
`judge: deepseek-flash (served as DeepSeek-V4.1-Flash 1214)`. A reply that names
a different model is recorded under that name instead. When the listing cannot
be read or does not name the release, the run goes on and the header shows the
id alone. Compare quality scores only between runs judged by the same release.

## Judge backfill (`--judge-report`)

A judge outage (most notably DeepSeek returning HTTP 402 — no account balance —
on this benchmark's first full run) leaves some cells' `quality: null` with a
`judgeError` even though the run itself completed and produced real artifacts.
`--judge-report <reportDir>` re-scores exactly those cells with NO benchmark
agent re-run, mirroring `--review-report`'s standalone-mode structure:

1. Loads `<reportDir>/cells.jsonl` (the row-level source of truth) and, for
   every row where `needsJudgeBackfill` is true — the cell ran and its `quality`
   is exactly `null` — looks up its persisted artifact snapshot at
   `snapshots/<cellKey>.json` (see "Output & redaction contract" below). A row
   that already carries a real quality score is left untouched; a row with no
   persisted snapshot (the agent never produced a change) is counted and logged,
   not silently dropped.
2. Rebuilds the exact judge input `collectArtifactText` would have produced from
   the snapshot's `files` map (`judgeInputFromArtifactFiles` — same
   `ARTIFACT_FILE_ORDER`, same `specs/**/*.md` inclusion, same truncation
   ceiling) and calls the real `judgeArtifacts` against it.
3. Updates the row in place — a successful score clears any stale `judgeError`;
   a repeat failure records a fresh one — and rewrites the WHOLE `cells.jsonl`
   (`writeCellsJsonl`), with the judge's release name, then regenerates that
   run's `aggregate.json` and `summary.md` from the updated rows, exactly like
   `--review-report` does.

Requires `DEEPSEEK_API_KEY` — there is nothing to backfill scores WITH
otherwise, so a missing key exits 2 rather than silently doing nothing (unlike a
live run, where the judge is simply disabled). `--judge-report` is its own
standalone mode: mutually exclusive with every cell-selecting flag, `--publish`,
`--review-report`, `--publish-from`, and `--resume` — only one standalone mode
may run per invocation.

```bash
mise run bench -- --judge-report reports/2026-07-17T20-01-31-623Z
```

## Repeats and statistical significance

`--repeats` (default 1) runs each matrix cell multiple times, so it is the knob
that determines whether any of the below can say anything about consistency
rather than a single, possibly-unrepresentative sample. `src/stats.ts` is pure,
I/O-free, and unit-tested against synthetic rows (`test/unit/stats.test.ts`) —
it never invokes the agent or the benchmark matrix itself.

- **Repeat spread** (`summary.md`'s "Repeat spread" section) — for every
  `(type, arm, model)` group with `repeats > 1`, reports mean/min/max/stddev
  (sample stddev, n-1 denominator) for duration and cost, so a mean does not
  hide how noisy a cell actually was. Groups with `repeats === 1` render a
  single explicit "nothing to spread over" line rather than a misleading
  min=max=mean row.
- **Paired comparison** (`summary.md`'s "Paired comparison" section) — matches
  cells with the SAME scenario type + model + repeat across the two arms and
  compares cost, duration, and schema-conformance issues pairwise: which arm had
  the lower value on that matched pair, tallied as win/loss/tie across all
  matched repeats for that `(type, model)`. A pair counts for cost only when
  both cells have one. A simple two-sided exact sign test (H0: either arm is
  equally likely to win) accompanies the tally. A group is reported as **"not
  distinguishable at this n"** whenever the two arms' value ranges overlap OR
  there are fewer than 2 matched pairs — the harness never asserts a winner off
  a single repeat's noise. At the common `n=1` case, every row states
  `n=1 — no significance claim` verbatim rather than rendering a bare dash or,
  worse, a spurious verdict.

## Adversarial review (bugs that slipped through)

Escaped defects catch bugs a held-out test can express; some correctness bugs
only a reader would notice. The adversarial review stage measures those: it
reads each cell's produced code diff and counts real correctness bugs that
survived a skeptical second look.

Before a sandbox is torn down, `src/sandbox.ts`'s `captureSandboxDiff` records
the agent's change as a unified diff from the seed commit — work the agent
committed, uncommitted edits, and untracked new files, whatever characters their
names hold (git lists them NUL-separated) — **excluding** the spec-workflow dirs
(`openspec/`, `.claude/`, `.agents/`, `.codex/`, `.opencode/`) and the injected
`hidden-tests/`, so the diff is the arm-agnostic engineering change only. It is
written **redacted and size-capped** to
`packages/bench/reports/<ts>/snapshots/<cellKey>.diff` (`src/report.ts`'s
`writeCellDiff`).

`src/review.ts` then reviews that diff:

- **K=2 independent reviewer runs** — a cheap `claude-haiku-5-5` through the
  same installed `claude` CLI as the cells (effort high, an empty working
  directory, at most 15 turns and 1 USD) each prompted to find real CORRECTNESS
  bugs (logic errors, off-by-one, unhandled edge cases — explicitly NOT style,
  formatting, docs, test coverage, or spec-workflow concerns) and return a
  strict JSON findings array.
- **Dedup, then refute** — findings are deduped by normalized title + location;
  each unique finding then gets its own **verifier** run (same model) prompted
  to REFUTE it against the diff. Only findings the verifier cannot refute count
  as `MechanicalMetrics.reviewDefects.confirmed`. Only an explicit
  `"confirmed": true` confirms: a verifier reply that is unparseable or
  ambiguous refutes the finding, so a parse failure never inflates the count.
- **A failed review is not a clean one** — a reviewer counts as finding nothing
  only when its reply holds a JSON array with no usable finding in it: `[]`, or
  entries that all lack a title. A reviewer reply with no parseable array is an
  error. So is a reviewer or verifier run that fails (a login, a usage limit, an
  API error, its own turn, budget or wall-clock ceiling) or returns an empty
  reply. One error leaves the whole cell unreviewed, with its other scores
  intact and a warning on the console. `--resume <dir> --review` or
  `--review-report <dir>` reviews it later.
- **Restricted** — reviewers and verifiers have `Read`, `Grep` and `Glob` and no
  other tool, unlike a cell. The reviewer is the harness's instrument, not a
  subject, and with a shell it could go looking for the sandbox and learn the
  arm. The operator's configuration is kept out with the same flags, variable
  removals and start-up check as a Claude cell's, except that no installed skill
  is expected (see [Transport](#claude-models-the-claude-code-cli)).
- **Arm-blind** — reviewers and verifiers never learn which arm produced a diff:
  the diff and task text are scrubbed of `cospec`/`openspec` identifiers and
  every prompt passes an `assertArmBlind` guard before it is sent. Contaminating
  the reviewer with the arm would invalidate the comparison.
- **One reviewer model for every cell** — GPT diffs are reviewed by a Claude
  model, and the `claude-haiku-5-5` cells by the model that wrote them. That is
  a caveat when comparing review defects between models. It does not affect
  cospec versus openspec, since both arms of a pair get the same reviewer.

Review is **off by default** (it spawns extra agents and costs money). Enable it
inline with `--review`, or run it **post-hoc** over a finished run with
`--review-report <dir>` — that mode reviews the persisted diffs with no
benchmark agent re-run. It reviews every cell that has a persisted diff, already
reviewed or not, and rewrites the run's `cells.jsonl`, `aggregate.json` and
`summary.md` in place, so a later `--resume` or `--judge-report` keeps the
counts. A report directory that has only `aggregate.json` (a hand-merged one) is
read from that file and gets no `cells.jsonl`.

A cell whose agent changed no code has nothing to review. No mode starts a
reviewer for it: it carries no `reviewDefects`, shows a dash in the table and is
left out of the mean.

`summary.md`'s `review§` column reports the mean confirmed review defects per
`(type, arm, model)` group (a dash when none was reviewed), and the paired
comparison gains a `review defects` metric.

## Resuming a run

A matrix run can be long (dozens to hundreds of cells) and can be interrupted —
`Ctrl-C`, a machine sleep, a usage limit. **Interrupted runs lose nothing**:
every cell result is appended to `<runDir>/cells.jsonl` as it finishes, so
`--resume <reportDir>` picks a partial run back up rather than re-running cells
that already have a result.

```bash
mise run bench -- --hard --repeats 3 --resume reports/2026-07-17T20-01-31-623Z
```

**Pass the exact same flags as the original run, plus `--resume <dir>`.**
`--resume` composes with every axis flag (`--scenario`/`--arm`/`--model`/
`--repeats`/`--hard`) and with `--review`/`--publish` — it does not change what
matrix is expanded, only where the run's cells and reports land. The caller is
responsible for reproducing the original invocation's axis flags; `expandMatrix`
is a pure function of `(availableIds, filters)`, so the same flags always
produce the same cell set in the same order, which is what makes skip-matching
correct. Passing a narrower or wider set of axis flags on resume is more likely
a mistake than a scenario worth achieving; the report keeps the rows the
original run wrote either way.

What resuming does, in order:

1. Reads `<reportDir>/cells.jsonl` back into `CellResult`s (see `report.ts`'s
   `readCellsJsonl`) and rejects a dir that does not exist or predates the
   `scenarioId` field (see `isStaleSchema`, shared with `--publish-from`'s
   schema check) with an actionable error, rather than resuming from a corrupt
   or too-old report.
2. Expands the requested matrix exactly as a fresh run would, then computes each
   cell's `cellKey` (`scenario__arm__model__rRepeat` — see the "Repeat spread"
   note above: the repeat index IS part of the key, so a partial `--repeats 3`
   run resumes per-repeat, not per-scenario) and leaves alone any cell that has
   a real result, logging how many are complete and how many will run. A cell
   whose row says it was skipped has no result, so it runs again.
3. Runs the missing and the skipped cells, appending each result to the SAME
   `cells.jsonl`. A cell's old snapshot and diff are removed before it runs
   again. New rows record the current [harness commit](#harness-commit); kept
   rows keep theirs. When the run ends, `cells.jsonl` is rewritten with one row
   per cell: a real result replaces a skipped row, never the other way round.
4. If `--review` is set, ALSO backfills the adversarial review stage onto
   already-complete cells that have no `reviewDefects` yet (mechanical metrics
   were scored, but review was off, or failed, on the original invocation) —
   reviewing their persisted diff in place, exactly like `--review-report` does
   for a whole past run. A cell that already carries `reviewDefects` is left
   untouched — resuming never re-reviews a cell twice.
5. Regenerates `aggregate.json`/`summary.md` over the FULL set — pre-existing
   rows plus this invocation's fresh ones — so a resumed run's report always
   reads as one complete matrix, never just the tail that was re-run.
   `--publish` renders the committed artifacts from that same full set.

### Harness commit

Every row a run writes records `harnessCommit`, the commit checked out when that
run started. A resumed or partly re-run report can therefore hold cells from
several commits. The header of `summary.md` then gains a `cells run at:` line
listing each commit with its number of cells, skipped ones left out. Rows from
before the field existed are counted as `unrecorded`. The line is absent when
every cell ran at one commit. Only the commit is recorded, not uncommitted
changes, so run from a clean checkout.

### Skipped cells

A cell that failed because of the account, the service or the setup says nothing
about either tool. It is recorded as `skipped` with a reason, gets no scores,
and is left out of every table. The kinds the harness tells apart, recorded as
`infraFailure` in the cell's telemetry, are:

| kind          | meaning                                                                                                                                             |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `usage_limit` | the account's usage or spend limit is used up                                                                                                       |
| `rate_limit`  | requests were still rate-limited after the agent's own retries                                                                                      |
| `auth`        | the login was missing, expired or refused                                                                                                           |
| `overloaded`  | the service was overloaded or unreachable                                                                                                           |
| `rerouted`    | another model answered, so the cell does not measure the one it names                                                                               |
| `config`      | the setup was refused, the CLI was missing, the model or an option was rejected, or the [start-up check](#claude-models-the-claude-code-cli) failed |

The skip reason leads with the kind and keeps the detail the driver gave, if
any: `infra: <kind>` or `infra: <kind> (<detail>)`. The kind decides even when
the agent also reported a result.

A cell is also skipped when its sandbox could not be built or scoring failed
(`cell error: …`), and when the agent ended with no result and no known kind
(`agent gave no result (…)`).

An error the agent retried successfully is not a failure. Codex gives no error
code, only a message, so its failures are sorted by matching the message text; a
reworded one can be scored as the cell's own failure.

After the first usage limit, no further cells of that harness start. Cells in
flight finish, the queued ones are recorded as not attempted, and the other
harness carries on. Once the limit resets, `--resume` the same directory with
the same flags.

**Publish only when a resume leaves nothing skipped.** Tables with skipped cells
compare uneven groups. Nothing stops such a publish, but its header carries a
[warning](#publishing) with the count, and the `cells:` line of `summary.md` and
of the published header counts them too.

## Publishing

Every report under `packages/bench/reports/<ts>/` is git-ignored and local-only
(see "Output & redaction contract" below). **Publishing** renders two COMMITTED,
tracked artifacts from a run's aggregate — `src/publish.ts`:

- **`packages/bench/RESULTS.md`** — the full human-friendly document: a
  provenance header, then exactly the same per-scenario × arm × model table,
  legend/footnotes, "Cost per task", "Repeat spread", and "Paired comparison"
  sections `summary.md` renders (`report.ts`'s `renderSummaryBody`, shared
  rather than duplicated).
- **The root `README.md`'s managed block**, between `<!-- bench:start -->` and
  `<!-- bench:end -->` markers — a compact top-line table, one row per (arm,
  model) collapsed across every scenario (escaped defects, confirmed review
  defects, planted-bug catch rate, mean cost, cost per completed task, mean
  duration — `aggregateByArmModel`/`renderCompactArmModelMarkdown`, reusing the
  exact same `reduceGroup` reduction `summary.md`'s per-scenario rows use), the
  same provenance header, and a link out to `RESULTS.md` for the full detail.
  The replace is **idempotent** — re-publishing rewrites only the content
  between the markers, mirroring `scripts/mise-tasks/agents/sync`'s CLAUDE.md
  shared-block pattern. If `README.md` has no markers yet, the block is inserted
  before the first `## License` heading (or appended at the end if there is
  none).

Two flags drive it:

- **`--publish`** — after a live matrix run finishes, publish from that run's
  own results (in addition to writing the usual gitignored report).
- **`--publish-from <reportDir>`** — standalone mode: re-render the publish
  artifacts from an EXISTING report dir's `aggregate.json`, with no agent re-run
  at all. Works with a hand-merged report directory too (e.g.
  `packages/bench/reports/2026-07-16-full-run-merged/`), since it only ever
  reads `{meta, cells}` back off disk. Mutually exclusive with every
  cell-selecting flag, `--publish`, and `--review-report` — it is its own
  standalone mode, like `--review-report`, and only one standalone mode may run
  per invocation.

**Provenance is point-in-time, not a release guarantee.** Both documents open
with the same header: the commit SHA (hyperlinked to
`https://github.com/<org>/<repo>/commit/<sha>`, with org/repo derived from the
`origin` remote at runtime — never hardcoded), the tag name if HEAD is EXACTLY
tagged, whether the commit is on `main` or else the branch name, the publish
date (ISO), the Claude Code version, the Codex version when Codex cells ran, the
model ids + efforts and arms actually present in the published results,
cell/repeat counts, and the judge id with the release that served it. A
`cells run at:` line lists the [harness commits](#harness-commit) with their
cell counts when the cells come from more than one commit, or from one other
than the published commit.

An explicit **WARNING** banner appears for any of three reasons, and names each
that applies: the working tree was dirty, the commit was not on `main` at
publish time, or the report still has skipped cells (as "N of M cells were
skipped and have no result"). The publish still happens; the banner is a
disclosure, not a gate. The commit check asks whether HEAD is an ancestor of
`origin/main` as last fetched, not what the branch is called, so a worktree at a
commit of `main` does not trigger it. Run `git fetch` first. The **canonical
publish** is a report with nothing skipped, from a clean checkout of a commit on
`main`: `RESULTS.md` and the README block read as "what cospec looked like at
commit X," and that claim is only as trustworthy as the commit it names. The
commit is the one checked out when publishing, so publish a past report from the
commit that produced it. Otherwise the `cells run at:` line shows the
difference.

**Results published before the seven-model matrix are not comparable with later
ones.** The models, the agent options, the way skills are installed and offered,
and the tool on the agent's PATH all changed with it.

**Claude results from before the move to the installed CLI are not comparable
with later ones either.** Those cells ran another build of Claude Code with
seven tools and no bundled skills, memory or sub-agents. They also predate the
recorded harness commit, so in a report that mixes them with later cells they
count as `unrecorded`.

Every publish passes through the same redaction self-check as every other bench
artifact (see below) before either file is written.

## Output & redaction contract

Reports are written to `packages/bench/reports/<ts>/` (git-ignored): per-cell
`cells.jsonl`, an aggregate `aggregate.json` (raw rows + means, and — per
"Repeats and statistical significance" above — full mean/min/max/stddev
summaries over repeats), a human-readable `summary.md` with the main scenario ×
arm × model table — grouped by SCENARIO ID, not cospec type, so a `-hard`
variant never merges into its base scenario's row (see "Hard-mode variants"
above) — reporting quality, schema conformance, native-valid rate, escaped
defects, confirmed review defects, planted-bug-caught rate, task-done rate,
duration, cost, cost per completed task, and tokens, a "Cost per task" section,
a "Repeat spread" section, and a "Paired comparison" section, plus a
`snapshots/` directory holding each cell's redacted artifact snapshot
(`<cellKey>.json`) and its redacted code diff (`<cellKey>.diff`, the input to
the adversarial review stage). The artifact snapshot is also the input
`--judge-report` (see above) rebuilds a past cell's judge text from, without
re-running any agent. Every object passes a **sentinel self-check before it
touches disk**: reports carry only counts, scores, rule ids, durations,
token/cost telemetry, and redacted artifact/diff text — never an API key, raw
prompt, completion, or fixture-unique string. If any sentinel survives into a
report object, the write throws rather than leak. This mirrors the
[eval's redaction discipline](./eval.md#redaction-contract).

`packages/bench/RESULTS.md` and the root `README.md`'s managed block (see
"Publishing" above) are the only bench artifacts that are NOT git-ignored — they
are the committed, share-with-the-team view of a run, rendered on demand via
`--publish`/`--publish-from` rather than written automatically by every run.
They pass through the exact same sentinel self-check before either file is
written, so a publish carries the same guarantee as every gitignored report:
only counts, scores, telemetry, and provenance — never a key, prompt,
completion, or fixture-unique string.
