# cospec — agent configuration

This file is for non-Claude-Code runtimes (Codex, OpenCode, etc.). Claude Code
users: read [CLAUDE.md](CLAUDE.md) for the full picture including
Claude-specific guidance.

<!-- begin shared -->

> To update shared content in `CLAUDE.md` and `AGENTS.md`, edit this file then
> run `mise run agents:sync`.

## Project context

cospec (conventional openspec) is an opinionated superset of, and drop-in
replacement for, OpenSpec 1.17.0 that sizes the spec-driven workflow to your
conventional-commit type. `feat` gets the full treatment — proposal,
blocking-changes, specs, verification, tasks; `refactor` additionally requires
design; `ci`/`chore`/`docs` and their siblings take two minutes with three short
artifacts. It ships as `@aligned-team/cospec` with one bin, `cospec`.

cospec is an opinionated implementation of OpenSpec, functionally a drop-in
replacement with compatibility upheld: it wraps the real binary (the 1.17.0 copy
it ships, never one off `$PATH` or a project's `node_modules`) and adds: 11
typed schemas that map 1:1 to the conventional-commit types, real change
validation with stable rule IDs, a deterministic `apply` gate, a
filesystem-verified `archive`, a machine-parsed `verification` evidence ledger
with hard archive gates, `## Surfaces` flag triggers that soft-nudge
verification and design sections, versioned schemas with `schemaVersion`
grandfathering, and a blocking-changes ledger with auto-sync. The tool
self-hosts: this repo's own `openspec/` tree is managed by cospec.

## Stack snapshot

| Layer         | Choice                                                           |
| ------------- | ---------------------------------------------------------------- |
| Runtime       | Bun 1.4                                                          |
| Language      | TypeScript 7; type-checked by `bun check`                        |
| Wrapped tool  | `@fission-ai/openspec` 1.17.0, embedded; no other copy runs      |
| CLI           | `cospec` — Bun entry at `apps/cli/src/index.ts`                  |
| Lint + format | oxlint + `bun fmt` (no ESLint, no Prettier)                      |
| Git hooks     | hk (jdx/hk) via mise                                             |
| Tests         | bun test — unit, contract (real binary), integration, pack smoke |
| Eval          | DeepSeek v4 Flash (native API) — advisory, never gates CI        |
| Bench         | Claude Code CLI + Codex CLI; DeepSeek-judged — advisory          |

## Repository layout

```
cospec/
├── apps/cli/          @aligned-team/cospec — the cospec CLI
│   ├── src/canon/     single source of truth: schemas + workflows + gate
│   ├── src/harness/   HARNESS_TABLE (per-tool layout) + the harness renderer
│   ├── src/core/      openspec wrapper, parsers, validation, managed files
│   ├── src/commands/  one file per cospec subcommand
│   └── test/          unit / contract / integration / fixtures
├── apps/docs/         public docs site — https://cospec.aligned.team
├── docs/              flat topic docs (architecture, schemas, validation, …)
├── e2e/eval/          DeepSeek e2e eval harness (advisory)
├── packages/bench/    cospec-vs-openspec benchmark harness (advisory)
├── openspec/          self-hosted: cospec-managed schemas + changes + specs
├── scripts/           hook entrypoints, mise task scripts, install.sh/install.ps1
├── flake.nix, nix/    Nix package + overlay wrapping the release binaries
└── .agents/shared.md  source for the shared block in CLAUDE.md / AGENTS.md
```

## Build, lint, format, test

All operations run through mise tasks — never raw tool invocations:

| Task                   | Command                                                          |
| ---------------------- | ---------------------------------------------------------------- |
| Run the CLI            | `mise run cospec -- <args>`                                      |
| Build the binary       | `mise run build`                                                 |
| Lint                   | `mise run lint`                                                  |
| Lint (fix)             | `mise run lint:fix`                                              |
| Format (check)         | `mise run format:check`                                          |
| Format (fix)           | `mise run format:fix`                                            |
| Typecheck              | `mise run typecheck`                                             |
| Unit tests             | `mise run test`                                                  |
| Contract tests         | `mise run test:contract`                                         |
| Integration tests      | `mise run test:integration`                                      |
| Tests a change reaches | `mise run test:changed -- [--base <ref> \| --staged] <suite>...` |
| Bench unit tests       | `mise run test:bench`                                            |
| Pack smoke             | `mise run test:pack`                                             |
| Installer tests        | `mise run test:install`                                          |
| Installer (Windows)    | `mise run test:install:ps1`                                      |
| Nix flake build        | `mise run test:flake`                                            |
| Pin Nix flake          | `mise run release:flake-pin -- <v>`                              |
| Regenerate managed     | `mise run generate`                                              |
| Drift check            | `mise run generate:check`                                        |
| Released headers       | `mise run vendor:released-headers [--all]`                       |
| Regenerate mise.lock   | `mise run lock`                                                  |
| mise.lock drift        | `mise run lock:check`                                            |
| Schema validate        | `mise run openspec:schema:validate`                              |
| Sync agent docs        | `mise run agents:sync`                                           |
| Agent-doc drift        | `mise run agents:check`                                          |
| Docs site (build)      | `mise run docs:build`                                            |
| Docs site (dev)        | `mise run docs:dev`                                              |
| E2E eval (advisory)    | `mise run eval:e2e`                                              |
| Bench (advisory)       | `mise run bench`                                                 |
| Bench smoke            | `mise run bench:smoke`                                           |
| Bench complete         | `mise run bench:complete`                                        |
| Full CI gate           | `mise run check`                                                 |

The hk hooks check what a change touches — a commit runs the staged-file
linters, typecheck and the unit tests its staged changes reach; a push runs the
unit, integration and contract tests its changes reach — and CI is the full
gate, so there is no need to run `mise run check` before committing. Never
bypass hk with `--no-verify`.

## Docs site

`apps/docs` is the public documentation site at https://cospec.aligned.team —
exact-pinned VitePress plus vitepress-plugin-llms, which emits
`llms.txt`/`llms-full.txt`. Deploys are release-synced: the docs build and
publish only when a release ships, from inside `.github/workflows/release.yml`,
never on pushes to `main` (to redeploy, re-run that workflow's docs jobs on a
release run). A dedicated CI job gates every PR that touches `apps/docs` on a
successful docs build. Each fact (artifact matrix, exit codes, layer and
Surfaces vocabulary, the OpenSpec pin, …) is owned by exactly one page — other
pages link to it, and anything that is OpenSpec's job links out to OpenSpec's
docs.

## The cospec workflow (we self-host)

Every substantive change to this repo is a cospec-typed OpenSpec change. Do not
hand-edit `openspec/changes/` state, and never call bare `openspec` — always go
through `cospec`:

1. `mise run cospec -- new <type> <slug>` — pick the conventional-commit type;
   cospec prints the artifact plan (how heavy the type is).
2. Author artifacts using `cospec instructions <artifact> --change <slug>` —
   including `cospec instructions verification` for `feat`/`fix`/`perf`/
   `refactor`, whose acceptance-evidence ledger is planned before you implement.
3. `mise run cospec -- validate <slug> --strict` — must pass.
4. `mise run cospec -- apply <slug>` — the gate. Obey the exit code: `0` clear,
   `2` blocked (stop, report the blockers), `3` soft-blocked (confirm, then
   `--allow-soft`). Never re-derive the gate from files.
5. Implement, checking off `tasks.md` as you go, and record verification
   evidence: mark each row `[x]` with the observed result after `->`, or
   `[~] defer: <reason>` for a row you will not run.
6. `mise run cospec -- archive <slug>` — validates, gates on required artifacts
   and tasks, runs the two hard gates (`archive/verification-incomplete`,
   `archive/scenario-preservation` — no `--force`), delegates to
   `openspec archive`, verifies the move on disk, and fans out blocker sync.
   Schemas with no specs artifact (`ci`, `chore`, `docs`, …) correctly produce
   no spec-sync deltas here. To land a change's main specs before it is done,
   `mise run cospec -- sync-specs <slug>` runs archive's own merge on a scratch
   copy and leaves the change active; its later archive is a no-op merge with
   both hard gates still run. **Timing is non-negotiable** — see "Branch, PR,
   and merge flow" below.

Steps 1–2 also have `/cospec:new` + `/cospec:ff`/`/cospec:continue` as
entry-point variants of `/cospec:propose`, and you can optionally dress-rehearse
step 6 with `/cospec:verify` — it walks the verification ledger and names the
hard archive gates without moving anything.

In-flight v1 changes are grandfathered until `cospec migrate <slug>` stamps them
to the current schema version. The stamp is `x-cospec-schema-version` in the
change's `.openspec.yaml` (the legacy `schemaVersion` key is still read, and
`migrate` rewrites it); `cospec doctor` lists changes still on v1 and changes
still carrying the legacy key.

## Branch, PR, and merge flow

- Never commit directly to `main`. Every change goes through a worktree branch
  and a PR with green checks.
- Branches rebase onto `main` with `--force-with-lease`; never merge commits.
- `mise run cospec -- archive <slug>` is the **final commit on the PR branch,
  before merge**. A PR must never merge leaving its change unarchived in
  `openspec/changes/` on `main`. Archive commits belong inside the PR that
  completes the change — never a standalone archive PR after the fact.
- Recovery: if a change does land on `main` unarchived anyway, the very next
  action is a follow-up PR whose first commit is the archive.

## Style rules (oxlint + `bun fmt` enforced)

- No semicolons; single quotes; `printWidth` 100 (80 for JSON/Markdown).
- Trailing commas everywhere; arrow parens always; LF endings.
- Sorted imports (`internalPattern` scoped to `@aligned-team`).
- TypeScript strict; `noUncheckedIndexedAccess`; `consistent-type-imports`.
- Comments explain non-obvious constraints only — not what the code plainly
  says.

## Engineering discipline

**Route through cospec** — all agent-facing OpenSpec access goes through the
`cospec` CLI. Generated skills and this repo's docs never call bare `openspec`.
cospec runs only the OpenSpec it ships, the embedded copy of the 1.17.0 pin,
spawned by path (see "One place starts OpenSpec"). Every OpenSpec capability has
a cospec counterpart — a passthrough, a mirror, or an improved version — so any
OpenSpec user can switch with zero regressions: the change lifecycle, plus
`store` (`setup`/`register` auto-run `cospec init`), `context`, `workset`,
`show`, `view`, `schemas`/`schema`, `templates`, `config` (machine-global,
`path`/`list`/`get`/`set`/`unset`/`reset`/`edit`/`profile`), native
`completion`, `feedback`, and `install` (cospec's own standalone binary, through
the release installer) — so there is never a reason to call bare `openspec`.
`init`/`update` stay cospec-native by design. Read-only and personal surfaces
are disciplined passthroughs (no gate, full wrapped-call discipline);
`config edit`/`profile`/`reset --all` (no `-y`) join `workset open` in the
terminal-handover class instead (inherited stdio, verbatim child exit code, no
`--json`), each pre-validated before the handover — its argv refused by the
table parser as the binary would refuse it, and piped instead when it could not
be interactive or the binary would refuse it anyway, except that `workset open`
with no terminal is handed over at once, the OpenSpec run spelling its own
stderr remedies (`spellConsole`); see docs/architecture.md and docs/stores.md.
`config profile`'s picker starts in an empty private directory, so the wrapped
binary never runs its own `update` in a project; a new handover must never reach
the binary's `init` or `update`.

**One place starts OpenSpec** — the executable has two entries: `src/index.ts`
loads cospec (`main.ts`), or OpenSpec's CLI (`openspec-entry.ts`) for the spawn
cospec marks (`core/openspec-child.ts`). `openspecSpawn` (`core/openspec.ts`) is
the one place that starts it, piped and handed over (`openspecHandover`) alike,
and returns the argv and the environment together, so no spawn can leave the
marker out. The entry removes the marker before anything else loads, so no
program OpenSpec starts inherits it. A source run also turns Bun's transpiler
cache off for that process, and the entry gives the variable back, so that a
relative `XDG_CACHE_HOME` puts no file in the directory OpenSpec runs in.
`openspec-entry.ts` has no static import that reaches `node:fs`: the directory
listings are ordered before anything links it, and the run throws otherwise.
Keep `openspec-child.ts` free of imports. Add no lookup of
`@fission-ai/openspec` in `src`, and no variable or flag that points cospec at
another copy: a project's own OpenSpec is ignored.
`test/unit/bundled-modules.test.ts` fails on any lookup in cospec's build,
`test/integration/embedded-openspec-only.test.ts` when a project's copy runs,
and `test/integration/openspec-in-executable.test.ts` when a program OpenSpec
starts does not find a normal cospec.

**The reachability test is the parity gate** — every command, flag, tool id and
workflow the pinned OpenSpec binary exposes must resolve to exactly one of: the
command table (`apps/cli/src/core/command-table.ts`), an alias in
`apps/cli/src/canon/parity/aliases.yaml`, or a pending entry in
`apps/cli/test/contract/parity-pending.yaml` tagged with the change that owns
it. A command-table row or flag that IS one of `aliases.yaml`'s upstream
spellings (`init --tools`, the hidden `experimental`/`new change`/
`completion generate` rows) carries an `aliasOf` marking to its canonical cospec
name, and the test checks the pairing two ways — every `aliases.yaml` entry has
a matching marking, and every marking has a matching entry — so an alias can
never resolve silently through the table alone or drift out of sync with its
registry. `apps/cli/test/contract/reachability.test.ts` enforces this against
the pinned dist and is the gate — never a hand-maintained checklist, and never a
proposal's non-goals section standing in for an entry. A capability cospec
deliberately never implements lives only in
`apps/cli/src/canon/parity/exceptions.yaml`, verified the same way, not as a
silent gap or a comment. See docs/architecture.md.

**Relayed remedies come from one allowlist** — every sentence of the pinned dist
that names a bare `openspec <command>` is an entry in
`apps/cli/src/core/remedies.ts` (upstream's exact text and its cospec spelling;
relays call `respellRemedies`), or listed in
`apps/cli/test/contract/support/remedy-sources.ts` with the reason no cospec
relay prints it, or listed there (`REACHABLE_OWNED`) as reachable through a
successful answer cospec relays untouched, with the roadmap PR that owns its
spelling. `remedy-enumeration.test.ts` enforces this against the pinned dist, so
a pin bump fails until each new line is classified. A failed answer is respelled
wherever an allowlisted sentence stands verbatim. Never respell with a pattern
over free text (a lead-in word, a quote, a backtick): a path, a name or a
user-owned schema's text must pass through byte-for-byte. A successful answer's
commands are respelled from structure instead, only where the binary gives its
own guidance: in a parsed `--json` document through `respellCommandFields`
(`core/passthrough-command.ts` — a field path and either the fixed lead before
the command, rewriting only a leading `openspec` token, or the allowlist entries
the whole value can be, rewriting it only when it is one of them; then rendering
text from the result) or a field passed alone to the allowlist (a diagnostic's
`fix`); where upstream has no such field, a whole allowlisted line
(`respellLines`, for a next step with no document) or a fixed line only the
binary writes, found by its position in the binary's output and spelled through
the allowlist (`schema init`'s last next step). `cospec instructions <artifact>`
is built this way from the binary's `--json` document
(`core/instructions-render.ts` ports the text printer): its field map is
`references[].fetch` / `references[].status[].fix`, and only for a change whose
schema `schema which --json` reports as `source: package` (the pinned built-in
`spec-driven`) are that schema's own command lines spelled, each a whole-line
`SCHEMA_LINES` entry in `core/remedies.ts` — a project or user copy stays
verbatim. What a live terminal-handover session prints is listed in
`remedy-sources.ts` as its residual.

**Gates read what the archive reads** — every check that can change a validate,
apply or archive outcome reads a spec document the way the pinned binary's
archive reads it: fences masked, HTML comments kept (`parseDeltaSpec`'s `Delta`,
`parseLivingSpec`'s top level). The comment-masked view (`parseAdvisoryDelta`,
`LivingSpec.advisory`) is a distinct type no gate accepts, and feeds only the
advisory findings listed in `apps/cli/src/core/rules/views.ts`
(`ADVISORY_RULES`). Every reader of a delta or living spec masks fences through
`buildCodeFenceMask` (`core/deltas.ts`) and keeps no toggle of its own. cospec's
own artifacts (`tasks.md`, `verification.md`, `proposal.md` with its
`## Surfaces`, `design.md`) keep the triple-backtick toggle their parsers always
read, and their parse must stay what it was: never move them onto the spec
documents' fence rule, which moves their gates both ways
(`test/unit/parsers/fence-helper.test.ts` pins which file holds which rule, and
`own-artifact-fences.test.ts` replays generated documents against rows observed
before the change). Every native reader of a `##` heading, cospec's own artifact
grammars (proposal, `design.md`, tasks and verification group headings,
`blocking-changes.md`) included, strips a closing `#` run through
`stripClosingSequence`; add no site that compares a raw `##` title. Stripping a
run must never let a rule pass that main raises: once a Surfaces heading is
closed, `parseSurfaces` reads every section titled Surfaces, and a rule that
judges a section's content (`Why`, `Benchmarks`, `Reverts`) reads each of
`sectionReadings`' sections (main's and the later one) and is raised if either
fails. A new rule that reads a named section takes the same path. Look a delta
section title up by own name (`SECTION_TITLES` is a `Map`), never through a
plain object, so `## constructor` is no delta operation. The twin dedupe is
level-aware: `mergeDelegated` suppresses a delegated finding only when its
native twin's level is at least as high, so a level the binary raises is relayed
until the native rule matches it. That is why `archive/scenario-preservation` is
an ERROR for a dropped scenario name (the binary's own check) and a WARNING,
ERROR under `--strict`, for a count-arm-only drop the binary accepts; `archive`
and `sync-specs` leave the rule out of their pre-merge verdict
(`refusesBeforeMerge`) and refuse every drop at the hard gate right after. The
living-spec scenario baseline is the first `## Requirements` section's blocks
only (`readLivingView`). `verification/config-unreadable` fires only for a
ledger with a row outside the core layers (`isCoreLayer`), so a broken
`config.yaml` never refuses a change the binary's archive accepts for a ledger
that needs no config. `apps/cli/test/unit/rules/views.test.ts` enumerates every
`archive/*`, `deltas/*` and `specs/*` rule and fails until a new one has a
fixture proving it reads the view it is registered under. A new rule or gate
takes the verbatim view unless no commented line can ever trigger it.

**JSON documents are additive** — a cospec `--json` document that mirrors an
OpenSpec command (`status`, `list`, `validate`, `archive`) carries every key
upstream's document does: computed natively where cospec owns the fact
(`validate`'s report keys; `archive`'s `archive`/`root`, read from what the
wrapped human-mode archive reported and what cospec verified on disk, and its
failure documents, one per refusal), otherwise from one delegated call per
invocation — never one per change — merged by identity through `mergeUpstream`
(`apps/cli/src/core/upstream-keys.ts`). No cospec key is removed and no cospec
value changed; every envelope that carried `version: 1` keeps it. The key oracle
(`apps/cli/test/contract/support/key-oracle.ts`, rows in `cli-surface.test.ts`
and `archive-no-validate.test.ts`) is the gate: it fails on a missing upstream
key, an upstream value reported differently, a changed pre-existing cospec key,
and any collision outside its named list (`NAMED_COLLISIONS`: `version`,
validate's `items[].type`, and archive's tasks-gate `status[].fix`, where
cospec's `--force-incomplete` wins because `--yes`, a no-op under cospec, does
not lift its stricter gate), each entry stating why cospec's value wins.

**Wrapped-call discipline** — every call into the wrapped binary declares its
expected exit codes, a stdout deny-list, and an observable post-condition. Trust
filesystem/JSON post-conditions, never exit codes alone (OpenSpec aborts with
exit 0). One rule covers every caller that asks the binary for `--json` — the
passthroughs and the native commands that delegate a call — when it fails in
text (non-zero exit, nothing on stdout, a diagnostic on stderr: `isTextFailure`
in `core/openspec.ts`): the binary's reason, remedies through the allowlist, on
stderr with its exit code, through `relayTextFailure`, with no per-command
opt-in. `passthroughOpenspec` returns such a failure and `runOpenspecJson`
throws it as `OpenspecTextFailure`, which `cli.ts` relays; a raw
`runOpenspec`/`spawnOpenspec` is never handed `--json`. The three signals cannot
tell a refusal from a crash, and a crash is relayed as printed; an exit-0 answer
without its document, or a failure with nothing on either stream, is still a
violation. Every spawn of it goes through `openspecSpawn`: a new spawn path uses
it. A source run starts the entry with `--no-env-file`,
`--config=<bunfig.empty.toml>`, `--no-install` and
`--tsconfig-override=<tsconfig.empty.json>`, because Bun otherwise loads the
project's `.env` files and `bunfig.toml` (a `preload` is code execution) from
the working directory, and installs an unresolved import from the registry the
project's `.npmrc` names and runs it — none of which the binary under Node does.
A compiled binary is built to read none of them. The wrapped runtime also reads
no `tsconfig.json` or `jsconfig.json` of the working directory, and does not
receive `BUN_OPTIONS` or `BUN_INSPECT_PRELOAD`: `withoutWithheldBunEnv`
(`core/openspec.ts`) removes both from every wrapped call's environment, and a
test that must preload into the OpenSpec run uses
`test/fixtures/wrapped-preload.ts`. cospec's environment is exactly what the
shell passed: every `bun build --compile` passes all four
`--no-compile-autoload-{dotenv,bunfig,tsconfig,package-json}` flags and
`--splitting` (without it OpenSpec's code sits in the file every command loads,
and its listings are not ordered), plus `--bytecode --format=esm` (the modules
are stored already parsed), and every source run of the entry
(`mise run cospec`, `scripts/generate-self`, the eval and bench spawns, and
every test through `entryArgv` in `test/fixtures/support.ts`) passes the runtime
flags with `bunfig.empty.toml` and `tsconfig.empty.json`, before the script path
(`packages/bench` still passes the first three); a test builds its argv with
`entryArgv` or `SOURCE_RUN_FLAGS`, and a test run of the installed OpenSpec
package under Bun passes `SOURCE_RUN_FLAGS` and preloads
`test/fixtures/ordered-listings-preload.ts`. Two guards hold this. At spawn
time, the test preload (`test/fixtures/bun-spawn-guard.ts`) refuses a run of
cospec's entry or the installed OpenSpec binary under Bun without the flags
before the script, or with a `--config` or `--tsconfig-override` that is not
empty (a file that exists and parses to `{}`: a bunfig with a `preload` runs
code), made through `Bun.spawn`, `Bun.spawnSync`, a pty or `node:child_process`;
a run that leaves them out on purpose sets `COSPEC_TEST_UNISOLATED_BUN` to its
reason and is listed in `test/unit/compile-autoload-flags.test.ts`; only the
spawn's own `env` counts, since the preload deletes the variable from
`process.env`. That static scan reads the TypeScript under `apps/cli/test`,
`packages` and `e2e` and every file under `scripts`, finds each spawn whose
program is Bun (`'bun'`, `process.execPath`, `process.argv0`, `Bun.argv[0]`,
`process.argv[0]`, `Bun.which('bun')`, a name assigned from one, a `bun` command
in a shell string or file), and fails on one that neither carries the flags
before its script (with a `--config` naming `bunfig.empty.toml` and a
`--tsconfig-override` naming `tsconfig.empty.json`) nor is counted in its
`BUN_SPAWNS` table with a reason; `fork` is among its callees. Neither sees a
command line built in a variable and run by a shell later, or a runtime passed
as a later argument of a shell wrapper; the spawn-time guard also misses every
command line a shell runs (`Bun.$`, `exec`, `sh -c`), `-e`/`--eval` code that
imports the entry (the walk stops at the flag), a copy or hard link of the Bun
binary under another name, a Bun found only through the spawn's own `PATH`, and
every spawn outside `bun test`. It does resolve the script against a preceding
`--cwd` and tries an extensionless path with `.ts`, and it refuses a fixture at
a path ending in `apps/cli/src/index.ts` on purpose. Nothing in the invocation
directory chooses what cospec runs. Starting the npm launcher under Bun
(`bun path/to/cospec.js`) is a residual no cospec code can close. Never scrub
`process.env` after startup instead. See docs/architecture.md. The only files
written for OpenSpec are its built-in schemas, the first time it asks. They go
through `withExtractionRoot` and `writeExtracted` (`core/extraction-root.ts`),
whose temp-dir root is private (mode 0700, a fresh name per process, removed at
exit); add no second writer or fallback. A temp directory a wrapped call works
in comes from `makeWrappedScratchDir` (`core/openspec.ts`).

**A git spawn that reads a named project strips the hook's repository
variables** — cospec runs inside hk hooks, which export `GIT_DIR`,
`GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`,
`GIT_ALTERNATE_OBJECT_DIRECTORIES` and `GIT_COMMON_DIR` (the six the pinned dist
strips: a subset of `git rev-parse --local-env-vars`). A git spawn that reads a
named project or directory, never the hook's own repository (the no-root store
suggestion in `core/git-origin.ts`, doctor's `gate-hooks` probe in
`core/git-hooks.ts`, the `ls-files` of `scripts/mise-tasks/lock`), takes its
environment through `envWithoutGitRepoLocation` (the script runs `env -u` for
the same six names), whichever environment its caller passes: the caller chooses
`PATH` and the like, never which repository is read. Doctor's probe also strips
`GIT_CONFIG_PARAMETERS` (the settings of the `git -c` command that ran the hook)
and the legacy `GIT_CONFIG` itself, in `core/git-hooks.ts` only, so the shared
helper keeps the dist's list; a person's `GIT_CONFIG_COUNT`, `_KEY_<n>` and
`_VALUE_<n>` pass. A spawn that must read the hook's own repository and index
(`check-commit`'s `git diff --cached`, and the `check-commit-msg` entry script
that runs it) keeps them, pinned by
`test/integration/check-commit-hook-env.test.ts`. Every `git` spawn in
`apps/cli/src` and `scripts/` is a row of
`test/unit/git-spawn-inventory.test.ts` (what it reads, which repository it must
read, whether it strips; a spawn is a quoted `git` program name, an exec-style
or `Bun.$` command line, or a script's command word); a new spawn fails that
test until its row is added, so the question is answered where the spawn is
written. The store suggestion's probe goes through `core/git-origin.ts`, which
finds `git` by its own `execvp`-style PATH search on POSIX (the binary's, under
Node; never Bun's, which differs) with every relative, empty or `.` entry read
against the probed directory, where the binary runs, and every spawn failure
meaning "no suggestion" (the binary is the oracle, so that is not a swallowed
error). The child itself starts in that directory, so a wrapper or
`#!/usr/bin/env` shebang it runs searches PATH from there too. Its `PWD` is what
a shell's `cd` would give the binary: the inherited one, untouched, with no
`--cwd`, and the `--cwd` path as given, made absolute lexically (`cdTarget`,
never resolved through a link), so a git `includeIf "gitdir:<link>/"` rule
matches as for `cd <link> && openspec`. Its environment is the invoking shell's
alone: the runtime loads no `.env` from the invocation directory. The
degraded-probe `OpenSpecGitProbeWarning` is printed only where the binary's
reaches stderr (`--json` everywhere; text mode on `context` and `doctor` only),
not on every failing command (design D3). The unit row in
`test/unit/core/git-origin.test.ts` that records both children's argv, cwd,
environment and stdin fails on any difference from the binary's. The probe runs
where the binary's twin spawns `git`, and nowhere else: `resolveRoot`'s one
`probe` option (`false`, or a function asked just before the probe) is how a
command opts out, `__complete` passes `false` (and `core/git-origin.ts` is
loaded only at the line that probes, which `complete-lazy.test.ts` holds), and
`new` passes whether its slug is valid. A new command, or a new pre-root
refusal, gets a row in `test/contract/support/probe-matrix.ts` (every
command-table path, valid and invalid argv, compared with the binary's `get-url`
call count by `store-suggestion-probe.test.ts`; the table is design D12 of
`store-suggestion`). A forward row's argv parse refusal is decided before the
probe (the `probe` function asks the binary), and the scratch run that asks the
binary for it has an empty store registry (a private `XDG_DATA_HOME`), so
`origin` is probed once or, for a refused argv, not at all. `cospec doctor` does
not rerun the wrapped `openspec doctor` for the no-root-with-stores failure: it
carries cospec's own diagnostic, so `origin` is probed once.
`test/unit/core/git-origin.test.ts` compares the port with the pinned dist's
`core/store/git.js` and `core/id.js` and must stay green on a pin bump.

**Home-scoped writes** — cospec writes under the user's home only through
`cospec completion install|uninstall` (the script, plus one rc block bracketed
by `# COSPEC:START` and `# COSPEC:END`; zsh's block goes to `$ZDOTDIR/.zshrc`
when `ZDOTDIR` is an absolute path, which may lie outside home, else `~/.zshrc`,
and uninstall also cleans `~/.zshrc`) and the one-time `completionTipSeen` flag
in the global config. The installer is `core/completions/install.ts`; the tip is
`core/completion-tip.ts`. cospec's completion names and markers are its own
(`_cospec`, `cospec.fish`, `CospecCompletion.ps1`), never upstream's, so one
tool's uninstall never touches the other's wiring. A test that spawns an install
points HOME, XDG\_\*, ZDOTDIR, CODEX_HOME, USERPROFILE and PROFILE into a fresh
temporary directory (the home sandbox helper, design §13 of completion-install),
never the real home. Unit tests of `install.ts` take the home directory as a
parameter. This repository's `mise.toml` `[env]` sets
`OPENSPEC_NO_COMPLETIONS=1` and `OPENSPEC_TELEMETRY=0`, so neither tool's
first-run notice writes the global config from a run here, and the test preload
keeps a caller's values of both from reaching a test.

**Workflow profiles are explicit-only** — a narrower installed set (`profile`)
or surface (`delivery`) applies only when set: `init --profile`, or the key
present in the machine-global config. The binary's built-in `core` default does
not count. `cospec update` never removes an installed workflow; delivery is the
one exception. Every reader of those keys goes through `core/global-profile.ts`
(`readGlobalProfile`, over `readGlobalConfigDocument` in `core/root.ts`); add no
second reader. The conditional grammar port (`harness/optional-workflow.ts`) is
checked cell by cell against the pinned dist by
`test/contract/optional-workflow-differential.test.ts`, and must stay green on a
pin bump.

**Opt-out switches have one reader** — `NO_UPDATE_CHECK`, `NO_AUTO_CONFIG` and
`NO_COMPLETIONS` are each accepted as `COSPEC_<NAME>` and `OPENSPEC_<NAME>`, and
only `optOut` in `core/opt-out.ts` reads them, either spelling being on turning
the switch on. The spellings have two rules: `OPENSPEC_<NAME>` has exactly the
effect the pinned binary gives the value (`NO_UPDATE_CHECK` on for any defined
value, `0` and empty included; `NO_AUTO_CONFIG` and `NO_COMPLETIONS` on for
exactly `1`; one deliberate superset: the binary's PowerShell installer ignores
`NO_AUTO_CONFIG` and cospec's `install` still honours both spellings there, as
on every shell it wires, so no switch protects less than before), so a migrating
user's environment behaves unchanged; `COSPEC_<NAME>` is on when set, non-empty
and not `0`. Add no second reader or per-switch rule:
`test/unit/core/opt-out-readers.test.ts` fails on any `src` file that names one
of the six variables in code outside the `WRAPPED_ENV` writes and the
`version --check` flag description. The same test runs the three consumers over
a recording environment and fails any read of a switch key from outside the
reader, which catches a name built at runtime. Docs state the rules once, on the
page that owns each switch (`test/unit/docs/opt-out-docs.test.ts`).

**Never bypass hk** — hooks are managed by hk (jdx/hk) via mise. If a hook
fails, fix the root cause; never use `--no-verify`, `pre-commit`, or raw
`.git/hooks/` scripts.

**Managed files are generated** — `openspec/schemas/**` and the harness dirs
(`.claude/`, `.agents/skills/cospec-*/`, `.codex/`, `.github/`, `.opencode/`)
are composed from `apps/cli/src/canon/` (schemas, workflow bodies and workflow
identity) and `HARNESS_TABLE` in `apps/cli/src/harness/adapters.ts` — the one
declaration of each tool's layout: skills and commands roots, filenames,
serializer, frontmatter, body dialect, rules file, detection paths, legacy roots
and receipt note. A tool is a `HARNESS_TABLE` row; anything a row cannot express
is a `harness/` dialect, serializer or helper, never a branch in `commands/` —
`no-tool-branches.test.ts` fails on a tool-id literal there and on any imported
constant that holds one, so a command asks a `harness/` helper such as
`copilotSelected`. The GitHub Copilot cloud-agent files
(`.github/workflows/copilot-setup-steps.yml` and
`.github/agents/cospec.agent.md`) are opt-in: `.github` is a removal root
through the `github-copilot` row, their decision tiers and the managed-file
checks live in `harness/copilot-cloud.ts`, and the one persisted key is
`githubCopilot.cloudAgent` in `openspec/config.yaml`, which OpenSpec's own init
reads too. A shared skills root (`.agents/skills`) is written by one writer, the
row named in `.agents/skills/.cospec-target` (`harness/shared-root.ts`).
`render.ts`, `init`, `update` and `doctor` all read the table; none keeps its
own copy of a layout fact. Deliberate Claude-only behaviour sits outside the
table — `init`'s `.claude/settings.json` merge and its `claude` default
(docs/harness-integration.md names them). The receipt's closing hint is spelled
through the first selected row's body dialect and invocation prefix, and
doctor's `stale-harness`, `mixed-versions` and `dangling-ref` checks read only
the files cospec writes (`<skills-root>/<skill>/SKILL.md` and the table's
command paths), never a user's own markdown or a nested worktree's copy (those
reads, `stale-sidecar` and the opsx scan all descend through the one bounded
walker, `walkProjectFiles` in `harness/scan-walk.ts`); init's opsx leftover scan
stays wider because upstream's files sit at their own paths (every tool's
`legacyCommandPaths` and every path a release wrote included), and `init` and
doctor share one classification of it (`classifyLeftovers` in
`harness/leftover-classify.ts`), which doctor reports as `opsx-leftover` (what
`--remove-opsx` would delete or strip) and `opsx-leftover-kept` (what it keeps,
with the reason). Its walk stops at the same nested-worktree boundary (a
directory with its own `.git` entry, scan roots and symlinks resolving into one
included), never follows a scan root or the shared `.agents/skills` root out of
the project (by realpath containment, not `lstat`, so a symlink that resolves
back inside the project is still walked), and never crashes on what it cannot
read: `recordRead` (`harness/scan-walk.ts`) sorts each failed read by what the
scan before edit-aware cleanup did with it, so no outcome is worse than that
floor — a read it made is a listed failure (`init` `Failed:`, doctor
`unreadable-file`), one it ended the run on also stops the removals it never
reached, a candidate it never read is kept as `unreadable` (exit 0), and
anything else it never read is not reported; a new read in the scan takes the
row of the read it replaces, never a stricter one. The reads before the scan
(harness detection's `hasHomeSkillEvidence`, a legacy move's compare, doctor's
harness-markdown walk) are not the scan's: they go through
`core/managed-read.ts`, as every read of cospec's own managed files does
(below), and none ends a run on a bare errno; an unreadable OpenSpec skill read
as evidence blocks nothing (its name alone is the evidence). Two hidden places
are left to the scan and never told as `Not measured`: an OpenSpec skill folder
in a home skills directory, and the global prompts folder; what the scan cannot
read there is `recordRead`'s alone. A hidden folder under a project's managed
skills base is told under `Not measured` whatever its name, since it could hold
anything. Tests that plant a leftover use real release bytes from
`test/fixtures/released-leftovers.ts`, never a hand-written lookalike: a
synthetic file at a leftover path is classified as kept (`edited`), not
removable. Every removal of another tool's file goes through one deleter,
`harness/leftover-remove.ts` (`removeLeftover`, `stripReleasedBlock` and
`stripReleasedBlocks`, which strips two names of one file once,
`dropLegacyCopy`, `pruneLeftoverDirs`), which re-checks the same containment
right before each delete as defense in depth and decides from fresh bytes it
reads itself through a no-follow handle (removable only at a path an OpenSpec
release wrote and with bytes in the vendored released-output table,
`harness/released-fingerprints.ts`, which `vendor:openspec` writes and is never
hand-edited; anything else is kept and listed with a reason, and no flag deletes
it); a legacy move's equal-drop calls it too, and
`leftover-delete-sites.test.ts` fails on any other module that unlinks or
rewrites such a file, whether through `node:fs`, Bun's runtime API (`Bun.write`,
`Bun.file`, `Bun.$`, `Bun.spawn`, any member but the read-only `Bun.TOML`) or
the `child_process` module, until the site has a row saying what it does.
`leftover-cleanup-differential.test.ts` holds cospec to the pinned binary's
deletions (D1) with exactly one named exemption, `movedThenRegenerated` (an
edited file the binary moves and regenerates over), each of its four conditions
proved by a negative control; widening it, or adding another, is the owner's
decision, never a fix for a failing row. Every generated write and orphan delete
goes through the same `assertInsideProject` right before it, `init`'s scaffold
folders, `config.yaml`, gate files and `.claude/settings.json` through
`containedWrite` (home-scoped files excepted, which `assertNoLinkLoop` still
refuses when they loop); a link loop is the same `LinkLoopError` refusal in a
plan and a run on every path a run reads or writes, so a new probe or read
treats `ELOOP` as that refusal, never a bare errno; there is one containment
comparison, in `scan-walk.ts` (`resolveTarget`, which refuses a link it cannot
resolve instead of stepping up past it), so a new check reuses it and never
keeps a private copy, and a receipt reports what the contained write returned,
never what it planned. Every real path of what may be a file, there and anywhere
under `apps/cli/src`, is taken through `realPathByName` (`core/real-path.ts`):
Bun on macOS can answer a file with several hard links with another of its names
while the machine is busy. The helper asks the runtime first and keeps its
answer unless, on macOS, it is shown not to name the entry the path reaches (the
entry's name on disk replaces it, the entry found by name, by JavaScript's
folding, or, for a folding the volume does and JavaScript's lower case does not,
as the one entry that is the file; where none is found, a folder that cannot be
listed, holds over 1024 entries or holds two links of the file, an answer naming
the file itself there is kept beyond ASCII and any other is replaced by the
path's own spelling); every other system keeps the runtime's call alone, and
every refusal is the runtime's own. The check is total: nothing it throws
reaches the caller, and anything that stops it, of any shape, keeps the
runtime's answer, the floor's exact behaviour. Its `real-path-shapes` test holds
every answer to the real path the test built, never to one ask of the runtime,
which the parallel suite's load can make wrong. A real path taken any other way
is a directory's, listed with its reason in the read-site inventory's
`DIRECTORY_REAL_PATHS`, which fails on any other, as on an import of anything
but `realPathByName` from `core/real-path.ts` (`realPathOn('linux')` is the
runtime's bare call on macOS). A failed file sets `generate()`'s
`cleanupBlocked`, decided before its first removal from its own write failures,
the manifest (contained and probed there, its folder and the file itself, though
written after the prune; not at all when its bytes are already current, compared
through `normalizeEquivalent`; in a plan only when `manifestHoldsBack` finds a
removal, the migration or a legacy move pending, else the plan keeps `main`'s
verdict) and `init`'s own setup writes and reads, which `init` makes before
generating and passes in as `setupFailures`: the run then removes nothing, so a
new removal step consults it (`init`'s own removals read `writeFailed`, which
adds a late manifest failure that also sets `setupBlocked`), never clean up
after a failure, and a new `init` write goes through `containedWrite` ahead of
`generate()`. A removal, strip, move or read that fails, a refused Copilot cloud
removal guard included, is recorded through `failureRecorder` (an `OnFailure`
for the legacy moves) as a failure of its own file after that decision and
blocks nothing; a new one does the same, never a bare errno or a skip with a
note. Every read of a managed or measured file goes through
`core/managed-read.ts` (`readManaged`, `listManaged`, `statManaged`,
`readEvidence`, `statEvidence`), never a bare
`readFileSync`/`existsSync`/`readdirSync` whose errno nothing isolates:
`ENOENT`/`ENOTDIR`/`ELOOP` are absence, `EACCES`/`EPERM`/`EISDIR` are
`unreadable`, every other errno propagates, unless the read replaced an
`existsSync` gate (`{ existenceTest: true }`, which
`readEvidence`/`statEvidence` always are): then any failure but a permission one
is "not there", as before, so no input the code before it answered ends a run. A
read outside `generate()`'s per-file isolation is recorded in a `ReadFailures`
collector (`GenerateOptions.readFailures`) as `blocks: true` when it decides
what a run writes or keeps (detection, the installed set, the marker, the
manifest, the Copilot decision, `mise.toml`: folded into `failed` before cleanup
is decided, owned by no tool) or `blocks: false` when it decides one removal or
move (listed after, blocks nothing); `doctor` tells each path once through
`UnreadableFiles`, and a walk passes `onUnreadable`. `isOutsideProject` throws
for `EACCES`/`EPERM` (use `containmentOf`). An unreadable manifest is not an
absent one, and an unreadable shared-root marker leaves its root without a
writer. What cospec could not measure changes nothing it can measure: a file a
directory nothing may search hides is neither absent, current nor created, and
for everything a run can measure its writes, removals, exit code and `doctor`
findings are what `existsSync`'s "absent" gave before. No directory proves what
is below it (`readEvidence`/`statEvidence` answer `unmeasured`, record nothing);
`workflowPresence` reads a workflow's surfaces in the floor's order and stops at
the first one read as cospec's, so a later surface is never read or recorded,
and answers `installed` (read) or `unknown` (unreadable or hidden); `generate()`
renders the profile plus the installed only and holds a file whose text depends
on an unknown workflow (`GenerateResult.held`, measured, never written; a plan
and `doctor` still report its outcome when every text it could have gives the
same one), a write to a hidden path fails as before and a plan
(`WriteOpts.measure`) plans nothing for it, a removal of a hidden path is not
made and keeps its record, and a legacy copy a hidden directory holds, or whose
replacement is held, is not moved or removed. What could not be measured is
noted with `ReadFailures.addUnmeasured`, never a failure, and told once as
`Not measured` and `notMeasured` (`--json`, only when non-empty); `doctor` tells
the directory as `unreadable-file`, after every other finding of cospec's own
checks. A read that replaces a short-circuiting one (`some`, `||`, `&&`, an
early return) keeps its order and its stopping point, so it reads nothing the
old one never read. Every file-system read on a `generate()`, `init`, `update`
or `doctor` path is a row of `test/unit/read-site-inventory.test.ts`, naming
what it reads and the measuring helper it goes through, or why it needs none.
Its scope is the import graph of those three commands and `harness/`: every
module they reach that touches the file system is inventoried or named in its
`OUT_OF_SCOPE` with the reason. A new read fails that test until its row is
added, and so does a read the scanner cannot count (a default import of
`node:fs`, `require`, `createRequire`, `import.meta.require`,
`process.getBuiltinModule`, a dynamic `import()` of it or of a computed
specifier, a `Bun` member that is no known non-read one, a read passed as a
value, a call split across lines, `fs.promises`), so how it answers a hidden or
unreadable file is decided where it is written. The legacy-root moves that run
before generation are held, planned and told as withheld, when
`setupReadsBlocked` (a dry run of the generation) finds a deciding read failing,
and the plan covers only the roots the run would have moved (`asApplied`: `init`
reads `.windsurf` only for a selected `devin`). A refused `config.yaml` is
skipped, as the binary skips it, unless `--language` needs it. A refused Copilot
cloud file fails the tool for `init` and is a warning for `update`, as for the
binary, yet drift for `--check`; one a plan could not read
(`GenerateResult.unmeasured`) is a failure for `--check` and `--dry-run`, never
"no drift"; one whose path loops is a failed file for both, since `main` ended
every mode there. The legacy moves after generation are per tool
(`afterGenerationMoves`), as the binary does them, and a write failure no tool
owns keeps every tool's in place. `update --dry-run` and `--check` probe each
write, removal and move (`probeWrites`, `probeWrite`/`probeRemove`), so a plan
lists the failure a permission would cause, and every write and removal goes
through `attemptPlanned`, so a plan still names the change a refused or
unwritable file needs and `--check` never passes where `main` failed; a new
write or removal goes through it too. An up-to-date file is never written or
probed. A generated Markdown file is unedited only when its body matches its
`contentHash` and its header is one cospec wrote. `classifyManagedMarkdown`
(`core/managed-files.ts`) is the one judge: every path that replaces or removes
such a file asks it, with the file's path, never the body hash alone. A header
cospec wrote is that of the text to write, or one this version or the release
named in `generatedBy` wrote in the same place (`headerSurface`: every skill
file is one place, each command or agent folder its own). Never pool the places:
one tool's command header is often another's with lines taken out. A file that
is, through a link or a hard link, also another path cospec writes is judged at
every such path (`alsoAt`, from `sameFiles` in `commands/update.ts`), its side
file included; a new caller of the judge passes it. What this version and each
release wrote is listed in `harness/released-headers.ts`, which
`vendor:released-headers` writes and is never hand-edited. After every change to
a generated header, and before the next one, run `mise run generate`, then
`mise run vendor:released-headers`: the files on disk may carry a header no
release wrote, which only the committed `CANON_HEADERS` knows
(`released-headers.test.ts` fails until the task runs). If a header changed
again before the task ran, `generate` reports its own files as
`preserved-modified`: run `mise run generate -- --force`, delete the
`.cospec-new` files (git ignores them), then run the task. A `.cospec-new` file
is replaced only when its text is cospec's, judged from the text and never the
name; write one only through `putBeside` (`commands/update.ts`). Every hash and
equivalence compare of a generated file goes through `normalizeEquivalent` (BOM
and CRLF only), a removal that left an edited file in place is `isKeptEdited`
(kept and reported, never drift, no sidecar), a removal of a path cospec no
longer generates (the orphan sweep, a manifest record, the `.codex/skills`
migration) never takes a file that is, through a link or a hard link, one the
run generated (`isGenerated` in `generate()`, `sameFile` and `fileIdentity` in
`legacy-skills.ts`), so a new removal step asks the same, a prune of an emptied
folder leaves a link to a folder in its place (`rmdirIfEmpty`,
`pruneLeftoverDirs`), a receipt that says `--remove-opsx` deletes a kept copy
asks the leftover classification itself (`removableProjectFiles`), a skipped
move's note names a loop as one (`placementOf`, `loopSentence`), and the
pre-opsx `openspec/AGENTS.md` is one directly probed path (`OPSX_AGENTS_FILE`),
recognised by the released template's opening and reached only through
`reachesWithoutLink`, never by a scan of `openspec/`. It detects a real OpenCode
opsx command leftover (`.opencode/commands/`) only by the combination of one of
the 12 workflow ids the pinned dist ever generates, its description-only
frontmatter shape, and the `PROJECT_ROOT_GUARD` template's literal lead sentence
plus its command reference — never a bare `opsx-*` path or a bare command
substring. Each row's expected output is the pinned OpenSpec binary's own
`init --tools <id>` capture in `apps/cli/test/fixtures/upstream-init/<id>.json`,
never cospec's output. After a pin bump, re-take the captures with
`COSPEC_FIXTURE_WRITE=1 bun test test/contract/upstream-init-fixtures.test.ts`
(run in `apps/cli`), then `mise run format:fix`; the regenerator is
`apps/cli/test/contract/support/upstream-init-capture.ts`. Edit the canon or the
table, run `mise run generate`; never hand-edit generated output. The
`generate:check` drift gate blocks the commit otherwise. Both pass the repo root
as `update`'s path, so a run from a nested worktree never prompts for or acts on
the parent checkout's installation, and run through `scripts/generate-self`,
which points HOME, USERPROFILE, `CODEX_HOME` and the XDG dirs at one empty
directory, so a host's global config (its `delivery`) or home-scoped skills
(`~/.minimax`) never change or receive what they write
(`test/integration/generate-self-home.test.ts` guards it, and records the seven
variables the script sets plus its completion-tip settings).

**Canon bodies share text and record their sources** — a workflow body in
`apps/cli/src/canon/workflows/` takes shared text only through a registered
`_shared/` fragment token (`FRAGMENTS` in `harness/render.ts`; every body
carries `{{ROOT_GUARD}}` exactly once, before its first step). Each passage a
body ports from the pinned OpenSpec dist is listed under that workflow's
`ported:` in `canon/workflows/harness.yaml`, with its template file and pin, so
provenance stays checkable. The tasks guidance in
`canon/artifacts/tasks/meta.yaml` says archiving is not a task, so `tasks.md`
never gets an archive row. No canon body carries a bare `openspec` command.

**Error handling** — never silently swallow errors. Catch only specific expected
cases; let unexpected exceptions propagate. Fixes must change observable
behavior, not relabel exceptions.

**A closed reader is not a failure** — cospec's own stdout/stderr EPIPE is
handled once at boot (`core/broken-pipe.ts`, `ignoreBrokenPipe()` first in
`main.ts`): only EPIPE is swallowed, every other stream error propagates, and
the command runs to completion with its exit code intact. Commands never add
their own EPIPE handlers or `process.exit` on a closed reader.

**A stdin nothing can read ends a prompt** — a prompt that reads cospec's stdin
through a stream, `readline` or a child calls `stdinReadError` (`core/stdin.ts`)
before anything waits on it, and forwards it with `stdinStream`: Bun can wait on
such a stdin forever.

**One colour rule** — `colorEnabled` (`core/color.ts`) decides whether cospec
colours its own output. Call it with the stream the text is written to.
Renderers take the decision as an argument and read no stream or environment.

**Scope discipline** — touch only files related to the current change. Surface
out-of-scope issues as a proposed follow-up, not a silent fix.

**Dependencies** — pin exact versions in `package.json`; regenerate the lockfile
after editing the manifest. The OpenSpec pin is load-bearing: bumping it means
running the contract suite and re-probing before updating
`PINNED_OPENSPEC_VERSION` (`core/openspec.ts`), moving the
`@fission-ai/openspec` devDependency and the `mise.toml` tool with it, running
`mise run vendor:openspec` (the only step that changes what cospec runs),
keeping the `mise.toml` node pin at or above the package's Node floor
(`engines.node` is the launcher's floor and does not follow it;
`test/unit/core/engines-floor.test.ts`), and moving the exact `tinyglobby`,
`picomatch` and `brace-expansion` devDependencies to the versions the new pin
resolves (`core/glob.ts` ports the binary's glob matching over them;
`test/contract/glob.test.ts` fails until they agree), and refreshing the
vendored released-output table: `mise run vendor:openspec` regenerates
`src/harness/released-fingerprints.ts`, then
`COSPEC_FIXTURE_WRITE=1 bun test test/contract/released-output-coverage.test.ts`
in `apps/cli` re-takes `released-fingerprints-pinned.ts` and
`mise run format:fix` formats both; `released-fingerprints-drift.test.ts` and
`released-fingerprints-pin.test.ts` fail until a pin bump is refreshed. A pin
bump also runs tier 3 of `test/contract/leftover-cleanup-differential.test.ts`
by hand, because no CI job does: in `apps/cli`,
`COSPEC_DIFFERENTIAL_RELEASES=0.12.0,0.23.0,1.0.0,1.2.0,1.5.0,1.8.0,1.11.0,1.15.0 bun test test/contract/leftover-cleanup-differential.test.ts -t "tier 3" --timeout 120000`
(add the release the pin is leaving if it is not listed) must pass every row;
`docs/release.md` owns the step. Tool pins in `mise.toml` are lockfile-backed —
bump a version and run `mise run lock` in the same commit. `mise.lock` is always
what the mise release `mise.toml`'s `min_version` names writes, never the mise
you have installed: `mise run lock` downloads that release (checksum-verified)
and runs its `mise lock`, CI runs mise at that same release
(`.github/actions/setup-mise` reads `min_version`), and `mise run lock:check` —
CI's "mise lockfile drift gate" and part of `mise run check` — fails otherwise.
Bumping `min_version` means `mise run lock` again. Every module the compiled
binary loads, OpenSpec's included, is resolved at build time, so no module
lookup depends on the working directory. `test/unit/bundled-modules.test.ts`
fails on a lookup left for run time in the build of the source entry, and
`mise run vendor:openspec` on one in the OpenSpec bundle. Both use
`scripts/mise-tasks/vendor/module-lookups.ts`, which reads syntax and so cannot
see a loader named only in a string put together at run time.
`test/integration/compiled-module-lookup.test.ts` runs the compiled binary. A
package that looks a module up at run time is patched in `patches/` through
`patchedDependencies`, never in a compile command, which a new compile site
could leave out. A patch names one exact version: a bump re-makes it or drops
it, and package.json and bun.lock change together. The root `overrides` entry
gives `cross-spawn` 7.1.2, the current 7.x release, in place of the exact
version OpenSpec 1.17.0 names, so the vendored bundle takes it. On an OpenSpec
pin bump, drop the entry or re-check it, then `mise run vendor:openspec`;
`test/unit/bundled-modules.test.ts` holds the version.

**The embedded copy** — OpenSpec's CLI is code of the compiled binary, from the
vendored bundle that `openspec-entry.ts` imports, and only its built-in
`schemas/` are written to disk. `mise run vendor:openspec` generates each of its
files from one list, and `vendor:openspec:check` compares every file on that
list, so a new generated file goes on it. `core/openspec-embedded.ts` alone
knows the schema texts and the written layout. Every install and every source
run runs that bundle, so a stale one fails the contract suite.
`@fission-ai/openspec` is a devDependency: an npm install of cospec carries no
OpenSpec. cospec's own code reads a schema through `findSchema` or
`packageSchema` (`core/change-metadata.ts`), never through a package path. The
embedded texts are read from memory, so a native read writes nothing; only a
name in another case writes them, to ask the volume. A lookup added there
answers as the file system would for the written copy, never by string equality
alone. A written schema file keeps its owner write bit, since `schema fork`
copies its mode.

**Tests** — every command change lands with a contract or integration test.
Contract tests run the real pinned binary; a false archive PASS is a release
blocker. The oracle (`test/contract/support/upstream-oracle.ts`) and
`openspec()`/`openspecRaw()` (`test/fixtures/support.ts`) run it under Bun
behind the ordered-listings preload with cospec's wrapped env over a private
HOME/XDG sandbox, as the product does and never against the real HOME. They run
the installed devDependency, which the tests resolve in
`test/fixtures/openspec-package.ts` and never through `src`; cospec's side, a
source run included, runs the vendored bundle, and `samePackage` names both
folders alike. The preload sets `XDG_CACHE_HOME` to one folder per run, or per
file under `--parallel`, so a test's private home does not make each spawn write
the schema files again; a test about the cache names its own. Every `bun test`
run — flags or none — loads `apps/cli/test/fixtures/isolate-machine-state.ts`
through the `bunfig.toml` of the directory it runs from (the repo root,
`apps/cli`, `packages/bench` and `e2e` each name it; Bun reads only the cwd's),
which points HOME, USERPROFILE, `os.homedir()` (Bun does not follow a later
`HOME` assignment) and the XDG/Codex dirs at a private sandbox, hands that
environment to any `Bun.spawn` or `Bun.spawnSync` that passes no `env` (Bun
would otherwise start the child with the real HOME), removes git's repository
variables (`git rev-parse --local-env-vars`, which a git hook exports for this
repository, so a test's git would act on it instead of its temporary one),
removes the sandbox after the last test, and fails any test whose global-config
path lies under the real home; `test/unit/support-machine-isolation.test.ts`
guards it, bunfig by bunfig. A test that wants a profile sets `XDG_CONFIG_HOME`
itself. Pass `{ runtime: 'node' }` (the tests-only `mise.toml` node pin) only
for an argv that starts with `--`, or for a row that pins a runtime gap cospec
closes (a handover key, the readdir order) against the binary under Node itself.
That pin runs the installed package too, so it satisfies that package's Node
floor and `apps/cli/package.json`'s `engines.node` (`>=22.12.0`, the launcher's
floor) (`test/unit/core/engines-floor.test.ts` fails otherwise); the standalone
binary, mise and Nix installs need no Node. Assert errno failures through
`test/fixtures/errno.ts` (code, syscall, path), never the OS-specific sentence.
The apps/cli suites run their files with `--parallel` locally (a worker per
core, each file isolated: fresh global, preload re-run, `process.env` restored;
bunfig has no key for it, so each suite task and the `test:changed` runner pass
it), so a test never depends on another file's state and writes only to its own
temporary directories, never to a repository path another file reads.
`mise run check` runs the suites one after another (`check:tests`), since side
by side they would oversubscribe the cores; the bench suite stays serial, its
rows timing code. CI runs files one at a time instead (a runner's few cores only
contend), and splits the contract and integration suites across the eight
`ci-suites` shards, cut by the per-file durations main's last run recorded
(`bun test --shard` with `--timings`, kept in the Actions cache; only main
writes them). A CI run takes ten minutes or less. A test file too slow for a
shard splits into files that share a support module, as
`profiles-matrix-<n>.test.ts` share `test/contract/support/profile-matrix.ts`. A
test that runs the compiled binary takes it from
`test/fixtures/compiled-binary.ts`, which compiles it once per file.

**Tests run what a change reaches** — the hooks and PR CI run
`mise run test:changed` (`apps/cli/test/fixtures/test-scope.ts`) over a change —
a commit's staged files, a push's diff per ref from what the remote has (a new
branch: from the newest commits the remote already has), or a PR's diff from its
base: per suite, each changed file selects the tests whose import graph reaches
it (the rules `bun test --changed` follows; canon is in the graph through
`canon/embedded.ts`), the tests that read it through fs (`FS_READERS`, and the
fixture trees each test copies), nothing for a path no test reads (`UNREAD`), or
the whole suite for an input every test depends on (the CLI's boot path, the
test preload, `GLOBAL_INPUTS`) or a non-code file nothing is known to read. PR
CI runs the whole unit suite (its coverage gate) and that selection of the
contract and integration suites
(`test:changed -- --no-parallel <suite> -- <bun flags>`); pushes to `main` and
the merge queue run every suite whole, and a release bumps only a `main` commit
whose own CI passed (`release.yml`'s gate on its `ci-gate` check). A test that
spawns the CLI imports the module of each command it runs
(`import '../../src/commands/<name>.ts'`) — the test preload refuses the spawn
otherwise. A file under `test/` that builds a path into the repository says what
it reads in `FS_READERS`, and `support-test-scope.test.ts` fails on one that
does not; a fixture is named by a literal in `mkTempRepo`/`copyFixture`.

**Docs never drift** — zero drift between the published docs site and released
behavior is non-negotiable. Any change that alters user-facing behavior —
commands, flags, schemas, validation rules, workflow semantics, exit codes —
updates `apps/docs` in the same change, on the page that owns the fact, and
records the docs update in the change's verification ledger (or `tasks.md` where
the type has none).

**Keep shared.md current** — any change that alters how work gets done here (new
apps, workflows, tasks, conventions, disciplines) updates `.agents/shared.md` in
the same change — unprompted — then `mise run agents:sync`. `agents:check`
enforces propagation only; stale guidance is a defect no tool catches.

**Secrets** — never read or print `.env.local`; the eval and the bench judge
read their key (`DEEPSEEK_API_KEY`) from the process environment only, and the
bench agents use the logins `CLAUDE_CONFIG_DIR` and `CODEX_HOME` name, never an
API key. Reports contain counts, scores, and rule IDs, never keys, raw prompts,
completions, or artifact bodies — a redaction self-check gates every write.

**Decisiveness** — research before asking; if the answer is in the codebase or
DESIGN, find it. Lead with a recommendation when presenting options.
<!-- end shared -->

## Codex / OpenCode notes

Generated cospec skills live under `.agents/skills/cospec-*/` (the shared root
Codex and other AGENTS.md-aware assistants read; invoked as `$cospec-<skill>`)
and `.opencode/skills/cospec-*/`; OpenCode also gets full command bodies under
`.opencode/commands/`. `.codex/rules/cospec.rules` pre-approves the read-only
and gate cospec calls (`archive` is intentionally not pre-approved). These are
managed files — regenerate with `mise run generate`, never hand-edit. Reload the
project (OpenCode) or start a new session (Codex) after `cospec init`/`update`.
