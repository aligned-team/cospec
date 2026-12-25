# harness-workflows Specification

## Purpose

Keeps cospec's generated agent-harness commands and skills at parity with
OpenSpec 1.5.0's `opsx` workflow set, expressed in cospec's own typed, gated
vocabulary rather than as a copy of opsx prose — so every live opsx workflow
(`new`, `ff`, `verify`, `bulk-archive`, `onboard`, `sync`) has a corresponding
cospec-native command/skill in every rendered harness (claude, codex, opencode),
and no generated body ever calls bare `openspec` or hand-mutates
`openspec/changes/` outside the gated `cospec` CLI path.

## Requirements

### Requirement: opsx 1.5.0 workflow parity

With no profile explicitly set (see `workflow-profiles`), cospec SHALL emit a
command (claude, opencode) and a skill (claude, codex, opencode, agents) for
every live opsx 1.5.0 workflow, mapping opsx `sync` to the existing cospec
`sync-specs` workflow, not renaming it. `codex` and `agents` share the
`.agents/skills` files, so that set SHALL be complete for both. An explicit
profile or delivery narrows what is written but SHALL NOT change a body when
every workflow is installed.

#### Scenario: /cospec:verify exists

- **WHEN** `cospec init` runs against a target project
- **THEN** `.claude/commands/cospec/verify.md` and the `cospec-verify-change`
  skill are written to every rendered harness directory

#### Scenario: new/ff/bulk-archive/onboard exist across harnesses

- **WHEN** `cospec init` runs against a target project
- **THEN** commands and skills for `new`, `ff`, `bulk-archive`, and `onboard`
  are present in the claude, codex, opencode, and agents output (commands where
  the harness supports them; skills in all four, with codex and agents sharing
  one set of files)

#### Scenario: Setting nothing keeps every body byte-identical

- **WHEN** no profile and no delivery key is set and `cospec update` regenerates
  a repo initialised by the previous release
- **THEN** every skill and command file is reported unchanged

### Requirement: cospec-adapted workflow bodies

Each parity workflow body SHALL express cospec's typed model, not opsx prose,
and SHALL be runtime-neutral, differing per harness only in `/cospec:<id>`
spelling. `verify` SHALL drive the verification ledger and `validate --strict`;
`ff` SHALL respect the typed artifact plan; `bulk-archive` SHALL loop gated
`cospec archive` and never hand-`mkdir`/`mv` a change; `onboard` SHALL archive
via `cospec archive`. Further body obligations are stated as scenarios.

#### Scenario: verify body references the ledger and hard gates

- **WHEN** the rendered `cospec-verify-change` skill body is read
- **THEN** it instructs walking the verification ledger, running
  `cospec validate <slug> --strict`, and names the two hard archive gates
  (`archive/verification-incomplete`, `archive/scenario-preservation`) with no
  `--force` escape hatch

#### Scenario: no generated body calls bare openspec or hand-mvs a change

- **WHEN** any rendered workflow body (existing or new) is scanned
- **THEN** it contains no bare `openspec ` invocation and no manual `mv`/`mkdir`
  of an `openspec/changes/` entry — all change lifecycle operations go through
  `cospec` subcommands

#### Scenario: no generated body names a harness-specific tool

- **WHEN** every rendered command and skill body across the claude, codex,
  opencode, and agents outputs is scanned
- **THEN** none contains `AskUserQuestion` or `TodoWrite`

#### Scenario: explore gates the first write on explicit consent

- **WHEN** the rendered `explore` body is read
- **THEN** it requires naming the exact files to be written and obtaining an
  explicit yes/no in a separate message before any write, and states that
  answering a design question is not consent

#### Scenario: bulk-archive has a declined branch

- **WHEN** the rendered `bulk-archive` body is read
- **THEN** it states that a declined confirmation stops the run with nothing
  archived, and it does not auto-select a sole active change

#### Scenario: sole active change is auto-selected and announced

- **WHEN** the rendered `continue`, `verify`, `sync-specs`, and `archive` bodies
  are read
- **THEN** each instructs auto-selecting a repository's only active change and
  announcing the selection to the user

#### Scenario: project context is read through a cospec command

- **WHEN** the rendered `explore` and `propose` bodies are scanned
- **THEN** each names `cospec context --json` as the way to obtain the project's
  `context` and `rules`, neither instructs opening `openspec/config.yaml` or
  `openspec/config.yml` directly, and each states that the result constrains the
  agent's reasoning rather than authorising action or being reproduced verbatim

#### Scenario: propose stops on a root-resolution failure

- **WHEN** the rendered `propose` body is read
- **THEN** it instructs running `cospec context --json` before choosing a type
  and slug, and, when no root resolves, reporting the failure and asking how to
  proceed for an explicit request or stopping without mentioning setup for an
  auto-selected workflow, never proceeding to `cospec new`

#### Scenario: update drafts before it writes

- **WHEN** the rendered `update` body is read
- **THEN** its reconcile step instructs drafting the requested edit in the
  conversation rather than in files and proposing no revisions when the change
  is already coherent, and its confirmation step states that it performs every
  artifact write in the workflow and that no earlier step edits an artifact

#### Scenario: bodies name no harness-only tool and re-read artifacts

- **WHEN** any rendered workflow body is read
- **THEN** it names no tool that exists in only one harness (`AskUserQuestion`,
  `TodoWrite`), asks the user or tracks progress in runtime-neutral terms, and
  any body that revisits an artifact instructs re-reading it from disk rather
  than trusting an earlier in-context copy

#### Scenario: apply surfaces added scope instead of narrowing

- **WHEN** the rendered `apply` body is read
- **THEN** it instructs surfacing added scope and pausing rather than narrowing
  or deferring specified behavior, and allows checking off a task only when the
  specified behavior is fully implemented

#### Scenario: explore counts config edits as writes

- **WHEN** the rendered `explore` body is read
- **THEN** it requires naming the exact artifacts and files to be written, and
  states that editing schemas, templates, or `config.yaml` counts as a write

#### Scenario: sync-specs and archive describe capability retirement

- **WHEN** the rendered `sync-specs` and `archive` bodies are read
- **THEN** each describes the capability-retirement procedure, states that a
  retirement is declared by `retire_capabilities`, and that a merged spec must
  never be left with an empty `## Requirements` section

#### Scenario: project facts come through cospec commands

- **WHEN** any rendered workflow body grounds itself on a project fact
- **THEN** it obtains the fact through a `cospec` command rather than by reading
  a store file directly, and `explore` and `propose` read `context` and `rules`
  through `cospec context --json`, never by opening `openspec/config.yaml` (or
  `config.yml`), treating the result as a constraint on their reasoning rather
  than authority to act or material to reproduce

#### Scenario: explore and propose follow the root guard without a root

- **WHEN** the rendered `explore` and `propose` bodies are read for the case
  where no root resolves
- **THEN** each follows the shared root-guard fragment rather than proceeding
  without project context: an explicit user request reports the failure and asks
  how to proceed, while a workflow the agent selected itself stops using cospec
  and answers the request normally

#### Scenario: update names its single write step

- **WHEN** the rendered `update` body is read
- **THEN** it stages edits before writing them, checks every other existing
  artifact against the drafted edit, and names exactly one step as the step that
  performs every artifact write, with no earlier step editing an artifact

### Requirement: opsx 1.11.0 workflow parity

With no profile set, cospec SHALL add opsx 1.11.0's twelfth workflow, `update`,
as a command (claude, opencode) and skill (claude, codex, opencode, agents):
`/cospec:update` and `cospec-update-change`. Its body SHALL only revise existing
artifact paths, never invent an artifact or edit code, read only through
`cospec` commands, and hand off to `/cospec:continue` or `/cospec:apply`. It
SHALL be in the harness manifest and known to `cospec doctor`. Schemas SHALL
stay eleven.

#### Scenario: update is rendered in every harness

- **WHEN** `cospec init` runs against a target project
- **THEN** `.claude/commands/cospec/update.md`, the opencode command, and the
  `cospec-update-change` skill in the claude, opencode, and shared
  `.agents/skills` outputs are written, bringing the rendered workflow count to
  twelve

#### Scenario: update revises rather than creates

- **WHEN** the rendered `update` body is read
- **THEN** it instructs editing only existing artifact paths, forbids inventing
  an artifact or editing code, and names `/cospec:continue` and `/cospec:apply`
  as the hand-offs

#### Scenario: doctor knows the new skill

- **WHEN** `cospec doctor` runs against a freshly initialized project
- **THEN** it reports no dangling workflow or skill reference for `update`

#### Scenario: generated output is drift-free

- **WHEN** the managed-file drift gate runs after regeneration
- **THEN** it reports no drift, and the schema count reported by
  `cospec schemas` is still eleven

#### Scenario: update reads only through cospec commands

- **WHEN** the rendered `update` body is read
- **THEN** every read it instructs goes through
  `cospec status --change <slug> --json` and
  `cospec instructions <artifact> --change <slug> --json`, and its hand-offs to
  `/cospec:continue` and `/cospec:apply` apply wherever those workflows are
  installed

#### Scenario: doctor accepts both update spellings

- **WHEN** `cospec doctor` checks references to `update` spelled by workflow id
  and by skill name
- **THEN** neither spelling is flagged by the dangling-reference check

### Requirement: OpenCode commands carry their arguments

Generated OpenCode command bodies SHALL declare the invocation's arguments
through OpenCode's `$ARGUMENTS` placeholder whenever the workflow takes
positional input, so `/cospec-new feat add-widget` reaches the agent intact.
Injection SHALL be a no-op when a body already references `$ARGUMENTS` or a
positional placeholder, SHALL preserve line endings, and SHALL apply only to
workflows taking positional input. Claude and Codex output SHALL be unchanged.

#### Scenario: An argument-taking OpenCode command declares $ARGUMENTS

- **WHEN** the generated `.opencode/commands/cospec-new.md` is read
- **THEN** it contains an `$ARGUMENTS` reference at its input-contract point

#### Scenario: Injection is idempotent

- **WHEN** a canon body already references `$ARGUMENTS`
- **THEN** the rendered OpenCode command contains exactly one such reference and
  is otherwise unchanged

#### Scenario: Other harnesses are untouched

- **WHEN** the claude and codex outputs are compared before and after the
  injection change
- **THEN** they are unchanged

### Requirement: Shared .agents/skills harness root

cospec SHALL render skills for every harness whose skills root is `.agents`
(`codex`, `agents`, `amp`, `antigravity`, `gsd`, `zed`) into
`.agents/skills/cospec-<skill>/SKILL.md`, written by exactly one chosen harness
per run, writing the marker `.agents/skills/.cospec-target` (the chosen id and a
newline) with that root, tracked in the manifest. It SHALL NOT read or write
`.agents/skills/.openspec-target`. Writer choice, rendering, respelling and
detection are stated as scenarios.

#### Scenario: codex and agents render identical shared files

- **WHEN** the harness files are rendered for `['codex']` and for `['agents']`
  separately
- **THEN** every `.agents/skills/cospec-*/SKILL.md` is byte-identical between
  the two renders, `contentHash` included

#### Scenario: selecting both harnesses writes each file once

- **WHEN** the harness files are rendered for `['codex', 'agents']`
- **THEN** exactly twelve shared skill files and one `.codex/rules/cospec.rules`
  are emitted, with no duplicate output path

#### Scenario: selecting four shared-root harnesses writes each file once

- **WHEN** `cospec init --harness codex,agents,zed,antigravity` runs in a fresh
  repo
- **THEN** exactly twelve `.agents/skills/cospec-*/SKILL.md` files, one
  `.codex/rules/cospec.rules`, twelve `.agents/workflows/cospec-*.md` files and
  one `.agents/skills/.cospec-target` containing `codex` are written, with no
  output path written twice

#### Scenario: the marker keeps the writer across runs

- **WHEN** `.agents/skills/.cospec-target` names `agents` and
  `cospec init --harness agents,zed` runs
- **THEN** the shared skills are rendered for `agents`, the marker still names
  `agents`, and `cospec update` afterwards detects `agents` and not `zed`

#### Scenario: a configured owner stays the writer beside a new selection

- **WHEN** `.agents/skills/.cospec-target` names `agents`, `agents` is
  configured, and `cospec init --harness zed,antigravity` runs
- **THEN** the shared skills are rendered for `agents`, the marker still names
  `agents`, and the receipt line reads `(one tree, written for agents)`

#### Scenario: a fresh root with agents and zed is written for zed

- **WHEN** `cospec init --harness agents,zed` runs in a fresh repo
- **THEN** the marker names `zed`, as the pinned binary's marker does

#### Scenario: Antigravity alone writes flat skill references

- **WHEN** `cospec init --harness antigravity` runs in a fresh repo
- **THEN** the `.agents/skills/cospec-*/SKILL.md` bodies spell workflow
  references `/cospec-<id>`, matching its `.agents/workflows/cospec-<id>.md`
  files, and the marker names `antigravity`

#### Scenario: a shared-root conflict is a hard error

- **WHEN** two harnesses that write the same output path are configured with
  different body dialects and rendered without a chosen writer
- **THEN** rendering throws naming both harnesses and the conflicting path,
  instead of emitting the file twice

#### Scenario: shared bodies use the skill spelling

- **WHEN** a rendered `.agents/skills/cospec-*/SKILL.md` body written for
  `codex`, `agents`, `amp` or `zed` is read
- **THEN** its workflow references read
  `$cospec-<skill> (Codex) or /cospec-<skill> (other agents)`, no bare
  `/cospec-<workflow-id>` reference survives, and `cospec doctor` reports no
  `dangling-ref` for them

#### Scenario: agents is detected by its skills dir

- **WHEN** `cospec init` runs with no `--harness` in a repo that has an
  `.agents/` directory holding no skills
- **THEN** the `agents` target is not auto-selected, and a repo whose
  `.agents/skills/cospec-propose/SKILL.md` exists does auto-select it

#### Scenario: a bare .codex directory no longer selects codex

- **WHEN** `cospec init` runs with no `--harness` in a repo whose only
  harness-looking directory is `.codex/` holding a user's `config.toml`
- **THEN** `codex` is not auto-selected

#### Scenario: the writer is chosen in a fixed order

- **WHEN** cospec chooses the writer of the `.agents/skills` root
- **THEN** it takes, in order: the harness the `.cospec-target` marker names
  when it is among the preferred selected harnesses; `codex` when
  `.codex/rules/cospec.rules` or a legacy `.codex/skills/cospec-*/SKILL.md`
  exists; `agents` when the root already holds a cospec skill; `codex`; then the
  first selected harness in the pinned binary's tool order (`amp`,
  `antigravity`, `codex`, `gsd`, `zed`, `agents`) — where the preferred
  harnesses are the selected ones with no slash-command surface when any is
  selected, otherwise all selected ones

#### Scenario: each harness emits its own extra surface

- **WHEN** shared-root harnesses are rendered
- **THEN** `codex`, `agents`, `amp` and `zed` render byte-identical shared
  skills, `contentHash` included, through the shared dialect; `antigravity`
  renders through its flat dialect and `gsd` through its prose dialect when it
  is the chosen writer; `agents`, `amp`, `gsd` and `zed` emit skills only;
  `codex` also emits `.codex/rules/cospec.rules`; `antigravity` also emits
  `.agents/workflows/` whichever harness writes the skills; and no output path
  is written twice in one run

#### Scenario: unknown ids in the shared dialect stay verbatim

- **WHEN** a shared-dialect body references a `/cospec:<id>` cospec does not
  know
- **THEN** the reference is left verbatim so `cospec doctor`'s dangling-ref
  check fires, while known ids are respelled with the skill directory name,
  never the workflow id, and the `canonical` and `flat` dialects are unchanged

#### Scenario: detection paths follow the pinned binary

- **WHEN** harnesses are auto-detected or treated as configured
- **THEN** the fresh-repo default stays `claude`, `codex`'s detection paths are
  `.agents/skills` and `.codex/skills`, a detection path ending in `/skills`
  selects a harness only when it is that root's chosen writer, and
  `cospec update` and `cospec doctor` treat a harness as configured through a
  shared root only when it is the chosen writer or its own non-shared surface (a
  rules file, a command directory) holds cospec files

### Requirement: Legacy .codex/skills installs are migrated non-destructively

cospec SHALL migrate `.codex/skills/cospec-*` to `.agents/skills` after the
replacement is written, removing only a `SKILL.md` whose replacement was
rendered and that is unedited, body and header (or with `--force`), pruning with
`rmdir`-if-empty, never `.codex/`, and not in a run where codex or a write under
`.agents/skills` failed. A remaining legacy layout SHALL be drift.
`init`/`update --json` SHALL carry a top-level `migration` array.

#### Scenario: an untouched legacy skill is removed

- **WHEN** `cospec update` runs in a repo whose `.codex/skills/cospec-propose/`
  holds an unmodified cospec-authored `SKILL.md`
- **THEN** that file is removed, its directory is pruned, the replacement under
  `.agents/skills/cospec-propose/` exists, and the receipt reports the migration

#### Scenario: a hand-edited legacy skill survives

- **WHEN** the legacy `SKILL.md` has an edited body or an edited header
- **THEN** it is left on disk, reported as preserved with instructions to
  compare and re-run with `--force`, and the generated replacement is unchanged

#### Scenario: foreign files and .codex/rules are never touched

- **WHEN** `.codex/skills/` also contains a skill cospec did not author and a
  stray user file
- **THEN** neither is removed or reported, `.codex/skills/` is not pruned, and
  `.codex/rules/cospec.rules` and `.codex/` survive

#### Scenario: a remaining legacy layout is drift

- **WHEN** `cospec doctor` and `cospec update --check` run against a repo that
  still holds a legacy `.codex/skills` install
- **THEN** doctor reports a `legacy-layout` WARNING naming each legacy path and
  `cospec update --check` exits 1; after `cospec update` both are clean

#### Scenario: a preserved file keeps its replacement generated

- **WHEN** a hand-edited legacy file is preserved during migration
- **THEN** its freshly generated `.agents/skills` replacement is not overwritten
  with legacy content, and a legacy file cospec did not author is neither
  touched nor reported

#### Scenario: doctor reports legacy files, not canon drift

- **WHEN** `cospec doctor` finds a remaining legacy file
- **THEN** it reports one `legacy-layout` WARNING per file rather than
  describing it as canon drift

#### Scenario: check and dry-run compute outcomes without writing

- **WHEN** `cospec update --check` or `--dry-run` runs with a legacy install
- **THEN** every migration outcome is computed and the disk is untouched

#### Scenario: a failed write under the shared root keeps the legacy skill

- **WHEN** a file under `.agents/skills` cannot be written and
  `.codex/skills/cospec-propose/` holds an unmodified cospec-authored `SKILL.md`
- **THEN** that file stays, nothing is reported as migrated, and the receipt
  says `Cleanup skipped`

#### Scenario: a failed codex keeps the legacy skill

- **WHEN** codex's own `.codex/rules/cospec.rules` cannot be written, though
  `.agents/skills` was, and `.codex/skills/cospec-propose/` holds an unmodified
  cospec-authored `SKILL.md`
- **THEN** that file stays, nothing is reported as migrated, and the receipt
  says `Cleanup skipped`

#### Scenario: a user file beside SKILL.md keeps the folder

- **WHEN** `.codex/skills/cospec-propose/` holds an unmodified cospec-authored
  `SKILL.md` and a file of the user's own
- **THEN** only `SKILL.md` is removed, the user's file and its folder stay, and
  `.codex/skills/` and `.codex/` are not removed

### Requirement: Explore conducts grounded, dependency-ordered discovery

The `explore` body SHALL instruct: one focused question at a time naming the
decision it unlocks, in dependency order; checking the repository before asking
a verifiable fact; a recommendation with tradeoffs, not an open menu; decisions
kept in the conversation, not files; and that silence or accepted answers are
not permission to write. It SHALL inventory capabilities via
`cospec list --specs` and `cospec show`. An explicit capture request SHALL
confirm only what it names.

#### Scenario: explore names the questioning discipline

- **WHEN** the rendered `explore` body is read
- **THEN** it instructs one focused question at a time with the decision it
  unlocks, dependency-ordered questioning, checking the repository before asking
  the user a verifiable fact, recommending with tradeoffs, tracking decisions in
  the conversation rather than in files, and states that silence is not
  acceptance

#### Scenario: explore inventories capabilities through cospec

- **WHEN** the rendered `explore` body is read
- **THEN** it names `cospec list --specs` and
  `cospec show "<id>" --type spec --no-scenarios` as the way to inventory and
  read the project's capability specs

#### Scenario: an explicit capture request is its own confirmation

- **WHEN** the rendered `explore` body is read
- **THEN** it states that a user's explicit request to capture or record a named
  result is itself the write confirmation for that result, and that the
  confirmation covers nothing beyond what the user named

### Requirement: Workflow skill descriptions carry natural-phrasing triggers

Every workflow description in the canon harness manifest SHALL carry, beside its
functional sentence, a trigger sentence naming the phrasings users type, since
harness skill matching keys off the description. It SHALL cover both the
`cospec <verb>` and `openspec <verb>` spellings. The `cospec-update-change`
description SHALL also disambiguate it from the unrelated `cospec update`
subcommand that regenerates managed files.

#### Scenario: every description carries a trigger sentence

- **WHEN** the canon harness manifest's workflow descriptions are scanned
- **THEN** each of the twelve descriptions contains a trigger sentence in
  addition to its functional sentence, and the trigger sentences name both the
  `cospec` and `openspec` spellings of the workflow's verb

#### Scenario: update-change is disambiguated from the update subcommand

- **WHEN** the `cospec-update-change` description is read
- **THEN** it states that the workflow revises a change's artifacts and is not
  the `cospec update` CLI subcommand that regenerates managed files

#### Scenario: descriptions render into every harness

- **WHEN** the rendered claude, codex, opencode, and shared `.agents/skills`
  outputs are compared against the manifest
- **THEN** each skill's description matches the manifest description verbatim,
  trigger sentence included

### Requirement: Bulk archive documents the per-call collision pre-check

The rendered `bulk-archive` body SHALL record that every `cospec archive <slug>`
call runs its own archive-slot collision pre-check before any spec sync occurs,
so a collision is reported before specs are written rather than discovered at
move time with partial work already committed. The statement SHALL be
documentation of existing behaviour only and SHALL NOT introduce a new step the
agent must perform.

#### Scenario: bulk-archive states when the collision check runs

- **WHEN** the rendered `bulk-archive` body is read
- **THEN** it states that each `cospec archive` call pre-checks its archive slot
  for a collision before any spec sync, and adds no manual pre-check step

### Requirement: Init receipt hint follows the selected harness

`cospec init`'s receipt SHALL end with its `Try: …` and `Lightweight change? …`
hints spelled, via that harness's dialect and invocation prefix, as the first
selected harness (first `--harness`/`--tools` id, else first selected row in
table order) invokes `propose`. With `--harness none` it SHALL keep
`/cospec:propose`. Without `propose` it SHALL name `new`, else
`cospec new feat <slug>` and a `cospec config profile` line. The receipt SHALL
name only what `delivery` wrote.

#### Scenario: OpenCode receipt names the flat command

- **WHEN** `cospec init --harness opencode` runs in a fresh repo
- **THEN** the receipt ends with
  `Try: /cospec-propose "feat: <what you want to build>"` and no line of it
  contains `/cospec:propose`

#### Scenario: Shared-root receipt names the skill

- **WHEN** `cospec init --harness codex` or `cospec init --harness agents` runs
  in a fresh repo
- **THEN** the receipt ends with
  `Try: $cospec-propose (Codex) or /cospec-propose (other agents) "feat: <what you want to build>"`

#### Scenario: Claude-first receipts are unchanged

- **WHEN** `cospec init` runs with `--harness claude`, with `--harness all`, or
  in a fresh repo where nothing is detected
- **THEN** the receipt ends with
  `Try: /cospec:propose "feat: <what you want to build>"`, byte-identical to the
  receipt before this requirement

#### Scenario: The first listed harness decides

- **WHEN** `cospec init --harness opencode,claude` runs
- **THEN** the hint uses OpenCode's `/cospec-propose` spelling

#### Scenario: No harness keeps the canonical hint

- **WHEN** `cospec init --harness none` runs in a fresh repo
- **THEN** the receipt ends with
  `Try: /cospec:propose "feat: <what you want to build>"`, byte-identical to the
  receipt before this requirement

#### Scenario: A profile without propose names the raw command

- **WHEN** `cospec init --harness claude --profile custom` runs with a global
  config whose `workflows` is `["archive"]`
- **THEN** no line of the receipt contains `/cospec:propose`, the first hint
  line is `Try: cospec new feat <slug>`, and the line after it points at
  `cospec config profile`

#### Scenario: A profile with new but not propose names new

- **WHEN** `cospec init --harness claude --profile custom` runs with a global
  config whose `workflows` is `["new"]`
- **THEN** the hint is `Try: /cospec:new "feat: <what you want to build>"`, and
  no line names `cospec new feat <slug>`

#### Scenario: Delivery skills names the skill, not a command

- **WHEN** `cospec init --harness claude` runs with a global config whose
  `delivery` is `skills`
- **THEN** no `.claude/commands/` file is written, the receipt prints no
  `Restart Claude Code to pick up /cospec commands.` line, and the hint is
  `Try: /cospec-propose "feat: <what you want to build>"`

#### Scenario: Delivery commands with only skills harnesses advertises nothing

- **WHEN** `cospec init --harness agents,hermes` runs with a global config whose
  `delivery` is `commands`
- **THEN** nothing is written, the receipt prints the
  `No skills or commands were generated for …` line, and prints no `Try:` hint,
  no Hermes or shared `.agents/skills` setup note and no shared-root line

#### Scenario: delivery decides the hint harness and spelling

- **WHEN** a `delivery` is set
- **THEN** the hint is spelled for the first selected harness that generates a
  skill or a command: its command under `commands`, its skill
  (`/cospec-propose`) under `skills` when the harness has command files it did
  not get

#### Scenario: setup notes follow the delivered surface

- **WHEN** the receipt is printed under any `delivery`
- **THEN** a harness's setup note prints only when the delivery writes the
  surface it is about, the IDE restart line follows the surface written for the
  flagged harness, and the shared-root line prints only for a skills root the
  delivery writes into

### Requirement: Doctor checks only the harness files cospec writes

`cospec doctor`'s `stale-harness`, `mixed-versions` and `dangling-ref` checks
SHALL read only paths cospec generates: `<skills-root>/<skill>/SKILL.md`, one
directory below a harness row's project or legacy skills root, and each markdown
harness row's command paths (one path segment for the command). Any other file
under a harness directory, including user markdown and nested worktree
checkouts, SHALL NOT produce those findings. The opsx leftover scan is not
narrowed.

#### Scenario: A user note is not a harness document

- **WHEN** `cospec doctor` runs in an initialized repo whose `.claude/notes.md`
  is the user's own file and mentions `/cospec:foo`
- **THEN** doctor reports no `dangling-ref`, `stale-harness` or `mixed-versions`
  finding for `.claude/notes.md`

#### Scenario: A nested worktree's copy is not checked

- **WHEN** `cospec doctor` runs in an initialized repo that holds a nested
  worktree under `.claude/worktrees/<name>/`, whose `.claude/skills/` and
  `.claude/commands/cospec/` files carry an older `generatedBy` and a reference
  to an unknown workflow
- **THEN** doctor reports no `stale-harness`, `mixed-versions` or `dangling-ref`
  finding that names a path under `.claude/worktrees/`

#### Scenario: A dangling reference in a cospec-written file still errors

- **WHEN** `.claude/commands/cospec/propose.md` references
  `/cospec:not-a-real-workflow` and `cospec doctor` runs
- **THEN** doctor reports a `dangling-ref` ERROR naming that file

### Requirement: The sync-specs workflow syncs through cospec sync-specs

The `sync-specs` body SHALL merge a change's delta specs into the main specs
without archiving, only through the CLI: preview (`cospec validate <slug>` and
the delta files), say which main specs are created, changed or deleted, run
`cospec sync-specs <slug>` and report. It SHALL NOT hand-edit a main spec or
call mid-flight sync unsupported, and SHALL say the merge is the archive's own
and the change stays active, as its `harness.yaml` description SHALL.

#### Scenario: The rendered sync-specs body runs the command

- **WHEN** the `sync-specs` workflow renders for every harness
- **THEN** each body instructs `cospec sync-specs <slug>` after a preview,
  carries no "no mid-flight sync" text, and names no bare `openspec` command

#### Scenario: The rendered archive body names the early-sync no-op

- **WHEN** the `archive` workflow renders
- **THEN** it says a change synced early with `/cospec:sync-specs` archives as a
  no-op merge and still passes both hard gates

#### Scenario: sync-specs shares the archive's refusals

- **WHEN** the rendered `sync-specs` body is read
- **THEN** it says the merge is byte-for-byte the archive's own, so a refusal
  there is the same refusal archive would give

#### Scenario: the description says it merges without archiving

- **WHEN** the `sync-specs` description in `harness.yaml` is read
- **THEN** it says the workflow merges a change's delta specs into the main
  specs without archiving and keeps its natural-phrasing triggers

### Requirement: Every pinned tool id is a harness

`cospec init --harness`/`--tools` SHALL accept every pinned `AI_TOOLS` id,
resolve `windsurf` to `devin`, and let `all` select all. Each harness SHALL get
cospec's canon bodies, never `/opsx:*` templates, at the paths the binary's
`init --tools <id>` writes, `openspec-`/`opsx-` names respelled `cospec-`, with
upstream's directory, extension and wrapper. The receipt SHALL print upstream
setup notes verbatim. Unknown values, including `agents` aliases, SHALL be
refused.

#### Scenario: a new tool's files land where upstream writes them

- **WHEN** `cospec init --tools cursor` runs in a fresh repo
- **THEN** twelve `.cursor/skills/cospec-*/SKILL.md` and twelve
  `.cursor/commands/cospec-<command>.md` files are written, each command's
  frontmatter carrying `name: /cospec-<command>`, `id: cospec-<command>`,
  `category`, `description` and cospec's `metadata`, and the receipt ends with
  `Restart your IDE to refresh commands.` before the hint lines

#### Scenario: the windsurf alias writes Devin's files

- **WHEN** `cospec init --tools windsurf` runs in a fresh repo
- **THEN** the files written are exactly those `cospec init --tools devin`
  writes, and the receipt's `Harness:` line names `devin`

#### Scenario: Hermes prints upstream's setup note

- **WHEN** `cospec init --harness hermes` runs
- **THEN** the receipt contains the pinned binary's Hermes setup note verbatim

#### Scenario: an alias word is refused with the fallback hint

- **WHEN** `cospec init --tools universal` runs
- **THEN** it exits 1 naming `universal` as invalid, the next line reads
  `Tool not listed? Use --tools agents: the vendor-neutral target that writes .agents/skills/ for any assistant.`,
  and nothing is written

#### Scenario: wrappers keep upstream's shape plus provenance

- **WHEN** a harness's command files are rendered
- **THEN** each uses upstream's wrapper — YAML frontmatter with upstream's keys
  plus cospec's `metadata` provenance, a Markdown `# <name>` header, a bare
  body, or TOML — and `opsx-<id>`/`opsx/<id>` are spelled
  `cospec-<command>`/`cospec/<command>`

#### Scenario: the restart line follows the setup notes

- **WHEN** a selected harness requires an IDE restart
- **THEN** the receipt prints the binary's single IDE-restart line after each
  selected harness's setup note

#### Scenario: the fallback line names the flag typed

- **WHEN** `cospec init --harness bogus` runs
- **THEN** the refusal names the valid values and is followed by
  `Tool not listed? Use --harness agents: the vendor-neutral target that writes .agents/skills/ for any assistant.`

### Requirement: Workflow references follow each tool's invocation

Skill and command bodies SHALL spell `/cospec:<id>` as the tool invokes it, per
the binary's transforms: `/cospec:<id>` namespaced, `<prefix>cospec-<id>` flat
(`@` for Amazon Q), `/cospec-<skill>` for skills-only tools and Devin's skills,
`/skill:cospec-<skill>` for Kimi Code, `the cospec-<skill> skill` for Rovo Dev,
and the shared dialect on `.agents`. Receipt hints SHALL use the first selected
harness's skill spelling. `cospec doctor` SHALL recognise every spelling.

#### Scenario: Devin's skills and workflows spell differently

- **WHEN** the harness files are rendered for `['devin']`
- **THEN** its `.devin/skills/cospec-*/SKILL.md` bodies reference
  `/cospec-<skill>` and its `.devin/workflows/cospec-<command>.md` bodies
  reference `/cospec-<id>`

#### Scenario: Kimi's skills use its skill prefix

- **WHEN** the harness files are rendered for `['kimi']`
- **THEN** every workflow reference in its skill bodies reads
  `/skill:cospec-<skill>`, and `cospec doctor` reports no `dangling-ref` for
  them

#### Scenario: Rovo Dev's receipt hint is prose

- **WHEN** `cospec init --harness rovodev` runs
- **THEN** the receipt ends with
  `Try: ask Rovo Dev CLI to use the cospec-propose skill with "feat: <what you want to build>"`

#### Scenario: prose-skill hints use the tool name

- **WHEN** the first selected harness references skills in prose
- **THEN** the receipt hint reads
  `Try: ask <tool name> to use the cospec-propose skill with "feat: <what you want to build>"`

### Requirement: Frontmatter-less command files are manifest-tracked

A command file whose tool format carries no YAML frontmatter (the Markdown
`# <name>` header layout of Cline and Zoo Code, the bare body of Command Code
and Kilo Code, and TOML) SHALL be written without cospec frontmatter and SHALL
be tracked in `openspec/.cospec-manifest.json`, which decides its drift,
`.cospec-new` sidecar and removal, as for the Codex rules file.

#### Scenario: Cline's workflow carries no frontmatter

- **WHEN** `cospec init --harness cline` runs
- **THEN** each `.clinerules/workflows/cospec-<command>.md` starts with
  `# COSPEC: <title>`, a blank line and the workflow description, contains no
  `---` frontmatter block, and is listed in the manifest

#### Scenario: a hand-edited frontmatter-less command is preserved

- **WHEN** a `.kilo/command/cospec-propose.md` is hand-edited and
  `cospec update` runs
- **THEN** the edit is kept, a `.cospec-new` sidecar holds the regenerated file,
  and `cospec update --check` exits 1

### Requirement: Command arguments reach tools that need a placeholder

A command body for a tool whose commands receive their arguments only through an
explicit placeholder SHALL carry `**Provided arguments**: <placeholder>` as its
own paragraph before the body's first `## ` section, when the workflow takes
arguments and the body names no placeholder yet: `$ARGUMENTS` for OpenCode and
Command Code, `$@` for Pi and Oh My Pi. Skill bodies SHALL never carry it.

#### Scenario: Pi's command carries $@

- **WHEN** the harness files are rendered for `['pi']`
- **THEN** `.pi/prompts/cospec-propose.md` contains `**Provided arguments**: $@`
  and `.pi/skills/cospec-propose/SKILL.md` does not

### Requirement: A home-directory skills root is a managed root

For a harness whose skills root is home-relative (`minimax-code`), cospec SHALL
resolve the home directory as `USERPROFILE`, else `HOME`, else the OS home
directory, SHALL write its skills under `<home>/.minimax/skills/`, SHALL detect
the harness from a cospec- or OpenSpec-authored skill there, and SHALL remove an
orphaned skill there only when its frontmatter proves cospec wrote it.
`--check`, `--dry-run` and `cospec doctor` SHALL read that root and never write
it.

#### Scenario: MiniMax writes under HOME

- **WHEN** `cospec init --harness minimax-code` runs with `HOME` set to a temp
  directory and `USERPROFILE` unset
- **THEN** twelve `cospec-*/SKILL.md` files exist under
  `<HOME>/.minimax/skills/` and none under the project

#### Scenario: USERPROFILE wins over HOME

- **WHEN** the same run has `USERPROFILE` and `HOME` set to different temp
  directories
- **THEN** the skills are written under `<USERPROFILE>/.minimax/skills/` only

### Requirement: Legacy tool roots move OpenSpec-managed content

cospec SHALL port the binary's legacy root moves for a selected harness:
`.kimi`→`.kimi-code` without consent, `.agent` and `.codex`→`.agents` without
consent after generation (never for a failed tool), `.windsurf`→`.devin` with
consent. Only `openspec-<skill>/SKILL.md` and `opsx-*` commands SHALL move; an
identical destination drops the legacy copy, a differing one keeps both and is
reported; directories go only when empty. Every move SHALL be reported in the
receipt and `--json` `migration`.

#### Scenario: init moves Kimi's legacy skills

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` was written by OpenSpec and
  `cospec init --harness kimi` runs
- **THEN** it is now at `.kimi-code/skills/openspec-propose/SKILL.md`, `.kimi/`
  is removed if empty, and the receipt reports the move

#### Scenario: a user file under the legacy root stays

- **WHEN** `.windsurf/workflows/` also holds a workflow the user wrote and
  `cospec init --harness devin` runs
- **THEN** the user's workflow stays in `.windsurf/workflows/` and only the
  OpenSpec-managed files move

#### Scenario: a non-interactive update migrates Windsurf

- **WHEN** `cospec update --json` runs in a repo where `devin` is detected and
  `.windsurf/` holds OpenSpec-managed workflows
- **THEN** they are moved to `.devin/workflows/` without a question and listed
  in the document's `migration` array

#### Scenario: consent for the Windsurf move

- **WHEN** `.windsurf` holds OpenSpec-managed content
- **THEN** `cospec init` treats selecting the tool as consent, and
  `cospec update` asks before moving only when stdin and stdout are terminals
  and neither `--json` nor `--force` is passed, moving without asking otherwise

#### Scenario: a failed tool does not stop another tool's move

- **WHEN** `.codex/skills` holds an OpenSpec skill, `.claude` is a link outside
  the project, and `cospec init --harness codex,claude` runs
- **THEN** the skill is moved to `.agents/skills` as the pinned binary moves it,
  and claude's files are listed under `Failed:`

#### Scenario: a failed tool's own legacy copy stays

- **WHEN** the shared `.agents/skills` root cannot be written and
  `.codex/skills` holds an OpenSpec skill
- **THEN** the skill stays under `.codex/skills` and the receipt says
  `Cleanup skipped`

#### Scenario: a differing legacy copy is kept and reported

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` differs from the copy at
  `.kimi-code/skills/openspec-propose/SKILL.md` and `cospec init --harness kimi`
  runs
- **THEN** both files stay and the receipt says
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/`, naming that
  nothing was overwritten

### Requirement: A write failure is isolated to its file

When `cospec init` or `cospec update` cannot write, sidecar or remove one
generated file because of a permission or path-type error, it SHALL record that
file as `{ path, error }`, SHALL still write every other file of every selected
harness, SHALL list the failures in the receipt and in a `failed` array of the
`--json` document, SHALL leave the failed file out of the manifest, and SHALL
exit 1. Any other error SHALL propagate.

#### Scenario: a locked harness directory fails alone

- **WHEN** `.cursor/` is mode 000 and `cospec init --harness claude,cursor` runs
- **THEN** every `.claude/` file is written, `failed` names the `.cursor/`
  paths, the receipt lists them under `Failed:`, and the exit code is 1

#### Scenario: the next run retries

- **WHEN** the directory is made writable again and `cospec update` runs
- **THEN** the previously failed files are written and the exit code is 0

### Requirement: GitHub Copilot is a harness target

`--harness github-copilot` SHALL write the twelve skills to
`.github/skills/cospec-<skill>/SKILL.md` and twelve commands to
`.github/prompts/cospec-<command>.prompt.md`, each with `description` and
`metadata` frontmatter and a flat-dialect body. It SHALL set
`requiresIdeRestart`, sit between `gemini` and `hermes`, and be found by
`update` via its `cospec-propose` skill. OpenSpec-written `openspec-*`/`opsx-*`
prompts SHALL be leftovers for `--remove-opsx`; user prompts SHALL NOT be.

#### Scenario: Skills and prompts are written under .github

- **WHEN** `cospec init --harness github-copilot` runs in a fresh repo
- **THEN** `.github/skills/cospec-propose/SKILL.md` and
  `.github/prompts/cospec-propose.prompt.md` exist, the prompt body spells
  workflow references `/cospec-<id>`, and neither file calls bare `openspec`

#### Scenario: The receipt asks for an IDE restart

- **WHEN** the same command runs
- **THEN** the receipt's `Harness:` line names `github-copilot` and the receipt
  contains `Restart your IDE to refresh commands.`

#### Scenario: Detection by an existing Copilot path

- **WHEN** `cospec init` runs with no `--harness` in a repo that has
  `.github/prompts/` and none of the other harness directories
- **THEN** the harness selected is `github-copilot`

#### Scenario: update finds the target by its skills

- **WHEN** `cospec update` runs in a repo whose only cospec files are under
  `.github/skills` and `.github/prompts`
- **THEN** it regenerates those files and `--json` lists `github-copilot` in
  `harnesses`

#### Scenario: OpenSpec's Copilot prompt leftovers are found

- **WHEN** a file `.github/prompts/opsx-propose.prompt.md` that OpenSpec wrote
  and a user's `.github/prompts/release.prompt.md` exist and
  `cospec init --harness github-copilot --remove-opsx` runs
- **THEN** only the OpenSpec file is removed

#### Scenario: every Copilot detection path selects it

- **WHEN** `cospec init` runs with no `--harness` in a repo holding any one of
  `.github/copilot-instructions.md`, `.github/instructions`,
  `.github/workflows/copilot-setup-steps.yml`, `.github/prompts`,
  `.github/agents`, `.github/skills` or `.github/.mcp.json`
- **THEN** `github-copilot` is auto-detected

### Requirement: One shared fragment grounds every body on the project root

The canon SHALL declare root-grounding once in
`canon/workflows/_shared/root-guard.md`, interpolated at one `{{ROOT_GUARD}}`
token per workflow body before any other render step; a missing or repeated
token, or any other unregistered `{{NAME}}` besides `{{TYPE_TABLE}}`, SHALL fail
the render. The fragment SHALL name no bare `openspec`, `/cospec:<id>` or
optional-workflow marker. Bodies SHALL NOT duplicate it and SHALL keep
sole-change auto-selection.

#### Scenario: the fragment renders into all twelve bodies

- **WHEN** every workflow body is rendered for every shipped harness row
- **THEN** each carries the fragment's text exactly once, and none carries the
  literal `{{ROOT_GUARD}}`

#### Scenario: an auto-selected workflow stays out of the way

- **WHEN** a rendered body's fragment is read
- **THEN** it states that, with no root and a workflow the agent selected
  itself, the agent answers normally and mentions no setup, and that with an
  explicit request it stops before writing and asks whether to run
  `cospec init`, pass `--store <id>`, or continue without cospec

#### Scenario: a declared store the machine cannot resolve is not an uninitialised project

- **WHEN** a rendered body's fragment is read
- **THEN** it names the `Declared in` and `Invalid store declaration in`
  prefixes, tells the agent not to treat that project as uninitialised, and
  tells it to stop and show the entry's `message` and `fix`

#### Scenario: the picker is recency-ranked and marks the likeliest change

- **WHEN** a rendered body's fragment is read
- **THEN** it tells the agent to present the three or four most recently
  modified changes with type, gate state, progress and recency, to mark the most
  recent `(Recommended)`, and not to re-sort by name

#### Scenario: a body without the token fails to render

- **WHEN** a workflow body lacks `{{ROOT_GUARD}}` or carries it twice
- **THEN** the render throws naming the workflow

#### Scenario: the fragment opens with the root check

- **WHEN** the fragment is read
- **THEN** it opens with the check that precedes the first write,
  `cospec list --json` (with `--store <id>` when a store is selected) reading
  `root`, and in both no-root branches forbids creating the root as a side
  effect

#### Scenario: the store carve-out names config

- **WHEN** a `status` message starts `Declared in` or
  `Invalid store declaration in` and names the project's `openspec/config.yaml`
  or `config.yml`
- **THEN** the fragment applies its store-declaration carve-out

#### Scenario: the picker uses list order and lastModified

- **WHEN** the fragment's change picker is read
- **THEN** it presents changes in the order `cospec list --json` returns them,
  with recency taken from `lastModified`

### Requirement: propose and ff inspect the project before drafting

Before drafting, the rendered `propose` and `ff` bodies SHALL have the agent
read the instructions' `context` and `rules`, then inspect, read-only and in
proportion, implementation, tests, configuration and docs outside `openspec/`;
identify the target project, asking when unclear; and ground the draft in
findings now, not generic tasks. They SHALL NOT instruct reading config or
schema files, and an artifact's format SHALL still come from
`cospec instructions`.

#### Scenario: propose and ff name what to inspect and when to ask

- **WHEN** the rendered `propose` and `ff` bodies are read
- **THEN** each tells the agent to inspect implementation, tests, configuration
  and documentation outside `openspec/` before drafting, in proportion to the
  change, and to ask when the target is unclear

#### Scenario: inspecting the project does not reopen the format rule

- **WHEN** the rendered `propose` and `ff` bodies are read
- **THEN** each still states that an artifact's template and format come from
  `cospec instructions`, and neither instructs opening `openspec/schemas/` or
  `openspec/config.yaml`

#### Scenario: findings ground the draft

- **WHEN** the rendered `propose` and `ff` bodies are read
- **THEN** each tells the agent to ground scope, approach and tasks in what it
  found, distinguishing observed behaviour from assumptions, to surface
  conflicts with existing specs instead of silently choosing, and to do the
  discovery now rather than leave generic exploration tasks

### Requirement: explore draws diagrams in ASCII only

The rendered `explore` body SHALL state that diagrams are drawn in plain ASCII
(borders `+` `-` `|`, arrows `-->` `<--` `^` `v`, markers `*` `x`), with the
reason that Unicode diagram glyphs render at different widths across terminals,
fonts and locales. The body SHALL contain no box-drawing or arrow glyph.

#### Scenario: explore states the ASCII rule and follows it

- **WHEN** the rendered `explore` body is read
- **THEN** it states the plain-ASCII rule with its reason and contains no
  character in U+2190-U+21FF or U+2500-U+257F

### Requirement: apply treats the project's inputs as controlled advice

The rendered `apply` body SHALL read `context` (required prompt input) and
`operationGuidance` (optional additive advice, followed only where applicable
and compatible) from `cospec apply --json`'s `apply` object, kept apart from the
gate, tasks, progress, `contextFiles` and the built-in instruction. Neither
SHALL count as task evidence, replace the instruction or bypass a blocked or
soft-blocked state. The scenarios below state conflict, copying and enforcement
rules.

#### Scenario: apply carries the precedence paragraph

- **WHEN** the rendered `apply` body is read
- **THEN** it carries each of those rules, and each controlling sentence appears
  in the pinned `apply-change.js` template's corresponding paragraph

#### Scenario: conflicts keep the controlling value

- **WHEN** the rendered `apply` body is read
- **THEN** it requires a conflict with the instruction, an explicit user choice
  or a CLI-controlled value to be reported with the controlling value kept, and
  inapplicable guidance to be left unfollowed with the reason said

#### Scenario: the inputs are not copied and not enforced

- **WHEN** the rendered `apply` body is read
- **THEN** it forbids copying `context` or `operationGuidance` verbatim into
  implementation files or planning artifacts unless the user asks, and says both
  are prompt-level contracts, not enforceable checks

### Requirement: archive and bulk-archive consult the archive guidance advisorily

The `archive` body SHALL, after selecting the change, run
`cospec instructions archive --change "<slug>" --json` (with the selected
`--store`); `bulk-archive` SHALL run it once per root before batch validation.
The lookup SHALL be optional and non-blocking. Each body SHALL carry the
precedence paragraph for `context` (required) and `operationGuidance`
(additive). Following `archive.md` alone SHALL reach
`operations.archive.guidance`.

#### Scenario: the lookup the body names returns the configured guidance

- **WHEN** a project's `config.yaml` sets `operations.archive.guidance` and the
  command line printed in the rendered `archive` body is run for a change
- **THEN** its `--json` document carries that guidance in `operationGuidance`

#### Scenario: a failed lookup never blocks the archive

- **WHEN** the rendered `archive` and `bulk-archive` bodies are read
- **THEN** each states that a non-zero exit or invalid JSON from the lookup
  continues the workflow with no context and no guidance and reports nothing

#### Scenario: the precedence paragraph bounds both inputs

- **WHEN** the rendered `archive` and `bulk-archive` bodies are read
- **THEN** each states that neither `context` nor `operationGuidance` overrides
  built-in steps, explicit user choices, resolved paths, CLI checks or command
  contracts; a conflict is reported with the controlling value kept; no
  replacement paths, skipped prompts or flags are inferred; neither is copied
  into specs, change artifacts or the summary; and both are prompt-level only

### Requirement: bulk-archive resolves cross-change collisions through delta edits

The `bulk-archive` body SHALL define a collision as selected changes carrying a
delta for the same `<capability-path>`, have the agent read each, search for
implementation evidence, order changes by archive order (dependency, then
creation, older first), and record include/exclude per delta with rationale. It
SHALL edit only conflicting delta files after user confirmation, then archive
each change via `cospec archive <slug>` in order, both gates running, never
suggesting `--force*`.

#### Scenario: a duplicate ADDED resolves through a delta edit and archives through the gates

- **WHEN** two active changes both ADD the same requirement to one capability,
  the newer change's delta is edited as the body directs, and both are archived
  in chronological order
- **THEN** only files under the newer change's `specs/` directory differ from
  before the edit, both `cospec archive` calls exit 0 with both hard gates run,
  and the living spec holds the newer change's requirement

#### Scenario: two MODIFIED blocks on one requirement resolve through a scenario carry-over

- **WHEN** two active changes both `MODIFIED` one living requirement, each
  adding a scenario, and the later-archiving change's block is edited to carry
  both scenarios as the body directs
- **THEN** both `cospec archive` calls exit 0 and the living spec holds the
  requirement with both scenarios, where unedited the second archive refuses
  with `archive/scenario-preservation`

#### Scenario: a provider created later than its consumer takes no retarget

- **WHEN** a consumer created earlier lists a later-created provider as a
  blocker and both `ADDED` one requirement on a new capability
- **THEN** the consumer's `ADDED` is the one retargeted to `MODIFIED`, the
  provider archives first and the consumer second, both exit 0, and retargeting
  the provider instead is refused by `archive/new-spec-non-added`

#### Scenario: the unresolved collision is the case the later archive refuses

- **WHEN** the same two changes are archived without the edit
- **THEN** the second `cospec archive` refuses with `archive/added-exists` and
  nothing is moved for it

#### Scenario: the body never writes a main spec or moves a directory

- **WHEN** the rendered `bulk-archive` body is read
- **THEN** it forbids writing a main spec, hand-moving a change directory and
  `--force*`, and states that a declined confirmation edits and archives nothing

#### Scenario: the include/exclude decision follows the evidence

- **WHEN** the body's collision decision is read
- **THEN** only one change implemented includes that one, both implemented
  includes both with the later-archiving (newer) change overwriting, and neither
  excludes both with a warning; the `ADDED`→`MODIFIED` retarget and the scenario
  carry-over for two `MODIFIED` blocks on one requirement fall on the
  later-archiving change

#### Scenario: each edited change validates before its own archive

- **WHEN** a delta edit has been confirmed and written
- **THEN** the body requires the user to confirm the resolution and each
  proposed edit before any edit is written, writes no other artifact, and
  requires each edited change to pass `cospec validate <slug> --strict` after
  every change ahead of it has archived and before its own archive

### Requirement: Each ported passage records its upstream template and pin

`canon/workflows/harness.yaml` SHALL carry, for every workflow, a `ported:` list
whose entries each name a `passage`, the upstream template `file` it was ported
from (relative to the pinned `@fission-ai/openspec` package root) and the `pin`
it was read at. Every workflow SHALL list the root-guard and change-picker
passages, and each ported passage of this change SHALL have an entry on the
workflow that carries it. The list SHALL NOT reach any generated file.

#### Scenario: every ported entry names a template in the pinned dist

- **WHEN** each `ported:` entry is checked against the pinned dist
- **THEN** its `file` exists there and its `pin` equals the pinned version, and
  a mismatch lists every entry to re-diff

#### Scenario: the provenance never reaches a generated file

- **WHEN** every harness file is rendered
- **THEN** none contains the text of a `ported:` key

### Requirement: OpenSpec 1.15.0 tool targets

`HARNESS_TABLE` SHALL carry a row for every tool id the 1.15.0 binary exposes,
adding `codestudio`, `dsh`, `gigacode`, `atomcode`, `gsd`, `amp`, `easycode`,
`veai`, `grok`, and `warp`, each at upstream's skills and commands paths, with
cospec's skill and command names. Skills-only tools SHALL get no command files.

#### Scenario: Init a new target

- **WHEN** a user runs `cospec init --tools warp,dsh`
- **THEN** `.warp/skills/cospec-*/SKILL.md` and `.dsh/skills/cospec-*/SKILL.md`
  are written and no command files are written for either

#### Scenario: AtomCode argument frontmatter

- **WHEN** cospec renders AtomCode commands
- **THEN** a workflow that reads invocation input declares `args: optional` and
  receives `$ARGUMENTS`, and one that does not declares `args: none`

### Requirement: Kilo Code commands move to .kilo/command

Kilo Code commands SHALL be written to `.kilo/command/`. Init, update, and
legacy cleanup SHALL remove cospec- and OpenSpec-generated files under
`.kilocode/workflows/`, matched by known file names only, and leave every other
file there.

#### Scenario: User file survives

- **WHEN** `.kilocode/workflows/` holds a generated file and `my-notes.md`
- **THEN** after `cospec update` the generated file is gone, `my-notes.md`
  remains, and commands exist under `.kilo/command/`

### Requirement: Update dry run

`cospec update --dry-run` SHALL write nothing and report what an update would
do. `--json` SHALL emit upstream's document (`changes[]` of
`{path, action, tool}`, `notes`, `failures`, and `status` on an early failure,
which exits nonzero), with cospec's `row` and `reason` added to each change. The
existing `update --check` drift gate SHALL keep its own exit-1-on-drift
semantics.

#### Scenario: Nothing written

- **WHEN** a user runs `cospec update --dry-run --json` on a stale tree
- **THEN** `changes[]` lists the pending writes and `git status` shows no
  modification

#### Scenario: Early failure

- **WHEN** the dry run cannot resolve a project root
- **THEN** the document carries `status` and `failures` and the exit code is
  nonzero

#### Scenario: Check and dry run differ

- **WHEN** a stale tree is run through `--check` and then `--dry-run`
- **THEN** `--check` exits 1 and `--dry-run` exits 0, and neither writes

### Requirement: Legacy marker removal keeps line endings

Removing a legacy OpenSpec marker block from `CLAUDE.md`, `AGENTS.md`, or an rc
file SHALL rewrite the file with its dominant line ending, including the
separator left by the blank-line collapse, so a CRLF file stays CRLF.

#### Scenario: CRLF CLAUDE.md

- **WHEN** `cospec init` removes a legacy OpenSpec block from a CRLF `CLAUDE.md`
- **THEN** every line ending in the result is CRLF

### Requirement: Canon ports through OpenSpec 1.15.0

The canon workflow bodies SHALL carry the 1.13.2–1.15.0 upstream passages, each
recorded with its upstream template and pin, adapted to route through cospec:
verify, explore, update, specs, continue, tasks, ff, onboard, archive, and
proposal guidance.

#### Scenario: Port ledger

- **WHEN** the port ledger test runs
- **THEN** every ported passage names its upstream template and the pinned
  version, 1.17.0, after a re-diff against that version's template, and no
  generated body names bare `openspec`

#### Scenario: Removed requirement verified against baseline

- **WHEN** `/cospec:verify` checks a REMOVED requirement whose baseline cannot
  be recovered
- **THEN** that entry is reported as not verified rather than passing

### Requirement: Continue commands open with the already-active preamble

Each Continue command file (`.continue/prompts/cospec-<command>.prompt`) SHALL
open its body, right after the frontmatter, with the paragraph the pinned
binary's Continue adapter writes:
`This workflow prompt is already active. Follow its instructions directly. Do not call a tool named after this workflow.`
The row declares it as its commands' `preamble` in `HARNESS_TABLE`, the renderer
prepends it to command bodies only, and skill bodies SHALL never carry it.

#### Scenario: Continue's command carries the preamble

- **WHEN** the harness files are rendered for `['continue']`
- **THEN** the first body paragraph of `.continue/prompts/cospec-propose.prompt`
  is the preamble, and `.continue/skills/cospec-propose/SKILL.md` does not
  contain it

### Requirement: Generated writes and pruning stay inside the project

`cospec init` and `cospec update` SHALL NOT write a generated file or sidecar,
nor remove an orphaned generated file, through a path that resolves outside the
project, checked by realpath immediately before each write and delete. A link
that resolves inside the project is followed; a path that cannot be proven
confined is refused, and a link loop is refused as a loop. The receipt and
`--json` SHALL report only what was written.

#### Scenario: A symlinked workflows folder outside the project is never written

- **WHEN** `.clinerules/workflows` is a symlink to a directory outside the
  project and `cospec init --harness cline` runs
- **THEN** nothing is created in the target directory, each refused path is
  listed under `Failed:` and in the `failed` array, and the exit code is 1

#### Scenario: Orphan pruning never deletes through a link

- **WHEN** a project's `.clinerules/workflows` links outside the project to a
  directory holding `cospec-*.md` files and `cospec update` runs under delivery
  `skills`
- **THEN** every file in the target directory still exists afterward

#### Scenario: A link back inside the project is followed

- **WHEN** a harness directory is a symlink to another directory inside the
  project and `cospec init` runs
- **THEN** the generated files are written through the link

#### Scenario: A link to a directory that cannot be read is refused

- **WHEN** `.clinerules/workflows` or `.claude/skills` is a symlink to a
  directory outside the project that the process may search and write but not
  read, and `cospec init` runs
- **THEN** nothing is written there and each path under the link is listed under
  `Failed:` as resolving outside the project

#### Scenario: A link loop is refused as a loop

- **WHEN** `.cursor` is a symlink to itself and `cospec init --harness cursor`
  runs
- **THEN** each path under it is listed under `Failed:` as running through a
  link loop, the other selected tools are written, and the exit code is 1

#### Scenario: A link loop is the same refusal in a plan and a run

- **WHEN** the manifest, a home-scoped skill folder, the GitHub Copilot cloud
  workflow folder or the shared skills root's `.cospec-target` marker is a link
  to itself and `cospec update --check`, `cospec update --dry-run`,
  `cospec update` or `cospec init` runs
- **THEN** no mode ends with a bare errno, every mode that would write there
  lists the path as running through a link loop and exits 1, and a plan writes
  nothing

#### Scenario: doctor names a refused path as refused

- **WHEN** a managed file's folder links outside the project, or loops, and
  `cospec doctor` runs
- **THEN** it reports a `refused-path` ERROR whose message says the path is
  refused and exits 1, while a Copilot cloud-agent file that links out is a
  `refused-path` WARNING, as `update` only warns about it

#### Scenario: The gate files are written inside the project only

- **WHEN** `hk.pkl` is a dangling link, or `mise.toml` a link to a file outside
  the project, and `cospec init --gate` runs
- **THEN** nothing is written outside the project, both paths are listed under
  `Failed:`, and the receipt and `--json` do not report them as written

#### Scenario: A refused file is not reported as written

- **WHEN** `.claude` or `openspec/` is a symlink to a directory outside the
  project and `cospec init --harness claude` runs
- **THEN** the receipt prints no `Permissions: merged` line and no `Schemas:`
  line, and `--json` carries `settings: null`

### Requirement: A failed tool setup removes nothing in that run

When a file of a `cospec init` or `cospec update` run fails to write, however it
fails, that run SHALL remove no leftover OpenSpec file, strip no block, and
prune no orphaned or tracked generated file, and the receipt SHALL say cleanup
was skipped. This is decided before any removal, the manifest's writability
included. The legacy moves after generation SHALL still run for each tool that
set up, and for none that failed. A refused removal does not block the run's
other removals.

#### Scenario: Failed writes keep the opsx leftovers

- **WHEN** a harness directory is not writable, OpenSpec opsx files exist, and
  `cospec init --remove-opsx` runs
- **THEN** every opsx leftover still exists, the failures are listed, and the
  exit code is 1

#### Scenario: A clean rerun removes them

- **WHEN** the directory is made writable and the same command runs again
- **THEN** the leftovers are removed and the exit code is 0

#### Scenario: A refused setup file keeps the opsx leftovers

- **WHEN** `.claude/settings.json` is a dangling link, OpenSpec opsx files
  exist, and `cospec init --harness claude --remove-opsx` runs
- **THEN** the refusal is listed, every opsx leftover still exists, the receipt
  says `Cleanup skipped`, and the exit code is 1

#### Scenario: A tool that set up still moves its legacy copies

- **WHEN** `.codex/skills` holds an OpenSpec skill, `.claude` is a link outside
  the project, and `cospec init --harness codex,claude` runs
- **THEN** claude's files are listed under `Failed:`, codex's legacy skill is
  moved as the pinned binary moves it, and the exit code is 1

#### Scenario: A failed tool keeps its own legacy copies

- **WHEN** the shared `.agents/skills` root cannot be written and
  `.codex/skills` holds an OpenSpec skill
- **THEN** the legacy skill stays in place and the receipt says
  `Cleanup skipped`

#### Scenario: Any refused file of the setup keeps the orphans

- **WHEN** delivery `skills` makes every command file an orphan, and the run
  meets one refused file: a dangling `.claude/settings.json`, an `hk.pkl` that
  is a link out under `--gate`, an `openspec/specs` that is a link out
  (`cospec init`), or a manifest that is a link out (`cospec update`)
- **THEN** every orphan stays, the refusal is listed, the receipt says
  `Cleanup skipped`, and the exit code is 1

#### Scenario: A permission or path-type error in a setup write is a failed file

- **WHEN** `cospec init` meets a read-only `.claude/settings.json`, a read-only
  `mise.toml` under `--gate`, an `openspec/` that cannot be written, or a
  `.claude` that is a regular file
- **THEN** the file is listed under `Failed:` and in the `--json` document,
  which is still printed, the other tools still set up, nothing is removed where
  something would have been, and the receipt says `Cleanup skipped`

#### Scenario: A refused Copilot cloud file fails the tool at init, not at update

- **WHEN** `.github/agents` is a link out of the project, OpenSpec opsx files
  exist, and
  `cospec init --harness github-copilot --copilot-cloud --remove-opsx` runs
- **THEN** the refusal is listed under `Failed:`, no opsx leftover is removed,
  the receipt says `Cleanup skipped`, and the exit code is 1; `cospec update`
  meets the same refusal with one warning, as the pinned binary does, and exits
  0

#### Scenario: A plan foresees the write a permission refuses

- **WHEN** a harness directory cannot be written and `cospec update --dry-run`
  or `--check` runs where a real run would prune orphans
- **THEN** the plan lists the failure and no removal, says the cleanup would be
  skipped, and exits 1 as the run does

#### Scenario: A manifest that cannot be written keeps every removal back

- **WHEN** `openspec/` cannot be written while its folders can, and
  `cospec init --remove-opsx` runs with OpenSpec opsx files present, or
  `cospec update` runs where delivery `skills` makes every command file an
  orphan
- **THEN** the manifest is listed under `Failed:` by its own name, no opsx
  leftover and no orphan is removed, the receipt says `Cleanup skipped`, the
  exit code is 1, and `cospec update --dry-run` and `--check` foresee the same
  failure and exit 1

### Requirement: The manifest is probed whole and left alone when it is current

Whether the manifest can be written SHALL be asked of its folder and of the file
itself, so a directory or an immutable file where it belongs is a failed write
known before any removal. A manifest whose bytes already equal the run's SHALL
NOT be written, checked or probed.

#### Scenario: A manifest the file system already refuses is known before any removal

- **WHEN** the manifest path is a directory, or the manifest is an immutable
  file the run has to rewrite, delivery `skills` makes every command file an
  orphan, `.codex/skills` holds an OpenSpec skill, and `cospec update` runs
- **THEN** the manifest is listed under `Failed:`, every orphan and the legacy
  skill stay, the receipt says `Cleanup skipped`, no staging file is left, and
  `cospec update --dry-run` and `--check` foresee the failure and exit 1

### Requirement: A manifest that fails although its probe passed stops the cleanup that follows

A manifest write that fails although its probe passed (an ACL that denies
replacing it, a race) SHALL leave the removals already made in place, SHALL hold
every removal and legacy move that follows it, the `.codex/skills` migration
included, and the receipt SHALL say cleanup stopped; its staging file SHALL NOT
be left behind.

#### Scenario: A manifest write the probe cannot foresee stops the cleanup that follows

- **WHEN** an ACL keeps the manifest, which the run has to rewrite, from being
  replaced, delivery `skills` makes every command file an orphan,
  `.codex/skills` holds an OpenSpec skill and a cospec skill, and
  `cospec update` runs
- **THEN** the orphans are pruned as before, the manifest is listed under
  `Failed:`, the legacy skill and the cospec skill stay, the receipt says
  `Cleanup stopped`, no staging file is left, and the exit code is 1

### Requirement: A cleanup step or a read that fails is one file's failure

A removal, block strip, legacy move, or read of a managed file that fails for a
refused link, a permission or a path type SHALL be listed as a failure of that
file, with the receipt and `--json` document still printed; the file stays and
the rest of the run goes on. Only a failed write SHALL decide that cleanup is
skipped, and a failed read that decides what a run writes or keeps counts as
one. Any other error SHALL propagate.

#### Scenario: A refused removal does not hold the migration back

- **WHEN** `.claude/commands/cospec` links outside the project, delivery
  `skills` makes its files orphans, `.codex/skills/cospec-propose/` holds an
  unmodified cospec-authored `SKILL.md`, and `cospec update` runs
- **THEN** each refused orphan is listed under `Failed:`, the legacy skill is
  migrated, the receipt does not say `Cleanup skipped`, and the exit code is 1

#### Scenario: A cleanup step that cannot be made is a failure of its own file

- **WHEN** a `CLAUDE.md` block cannot be stripped under `--remove-opsx`, or a
  `.codex/skills` copy cannot be removed, or a legacy OpenSpec skill cannot be
  moved
- **THEN** the file stays, it is listed under `Failed:` and in the `--json`
  document, which is still printed, the other leftovers are still removed, and
  `cospec update --dry-run` foresees the failure

#### Scenario: A setup file that cannot be read is a failed file

- **WHEN** `.claude/settings.json` is a directory or cannot be read, or
  `mise.toml` is a directory under `--gate`, and `cospec init` runs
- **THEN** the file is listed under `Failed:` and in the `--json` document,
  which is still printed, and no merge is reported for it

#### Scenario: A read that decides a removal blocks nothing

- **WHEN** a `.codex/skills/cospec-explore/SKILL.md` copy is mode 000, an orphan
  cospec skill elsewhere is unmodified, and `cospec update` runs
- **THEN** the copy stays and is listed under `Failed:`, and the orphan that can
  be proven cospec's is still removed

### Requirement: A refused cloud removal guard or linked .codex/skills copy blocks nothing

A refused Copilot cloud removal guard under `cospec init` is a removal that
could not be made: it SHALL be listed and SHALL NOT block cleanup or fail the
GitHub Copilot setup. A `.codex/skills` copy that resolves outside the project
SHALL be refused and listed like any other removal, never skipped with a note.

#### Scenario: A refused cloud removal guard under init blocks nothing

- **WHEN** OpenSpec opsx files exist,
  `.github/workflows/copilot-setup-steps.yml` is a directory, and
  `cospec init --harness github-copilot,claude --no-copilot-cloud --remove-opsx`
  runs
- **THEN** the path is listed under `Failed:`, the leftovers are removed, the
  receipt does not say `Cleanup skipped`, and the exit code is 1

#### Scenario: A .codex/skills copy behind a link out of the project is refused

- **WHEN** `.codex/skills` links outside the project and holds an unmodified
  cospec-authored `SKILL.md`, and `cospec update` runs
- **THEN** the file is listed under `Failed:` as refused, nothing outside the
  project is deleted, the receipt does not say it migrated, and the exit code is
  1

### Requirement: A refused config.yaml is skipped as the binary skips it

A refused or unwritable `openspec/config.yaml` SHALL be skipped and reported, as
the pinned binary skips it, without failing the run or blocking cleanup, unless
`--language` needs it.

#### Scenario: A refused config.yaml is skipped

- **WHEN** `openspec/config.yaml` is a dangling link out of the project,
  OpenSpec opsx files exist, and `cospec init --remove-opsx` runs without
  `--language`
- **THEN** nothing is written outside the project, the receipt says
  `Config:  skipped` with the reason and `--json` carries it as
  `config.skipped`, no failure is listed, the leftovers are removed, and the
  exit code is 0, as the pinned binary skips it; with `--language` the run is
  refused before any write, as the binary refuses it

### Requirement: update --check counts an unwritable Copilot cloud file as drift

`cospec update --check` SHALL count a Copilot cloud file the run needs and
cannot write as drift, while the real `cospec update` keeps the binary's warning
and exit code. It SHALL count a managed Copilot cloud file the run would remove
(the files opted out, the tool dropped) and cannot remove, for a refused link or
a failed probe, as drift the same way.

#### Scenario: A Copilot cloud file update cannot write is drift for --check

- **WHEN** `.github/workflows/copilot-setup-steps.yml` is missing, the Copilot
  cloud files are opted in, `.github/workflows` cannot be written or links out
  of the project, and `cospec update --check` runs
- **THEN** it lists the file as one that would be created and exits 1; the real
  `cospec update` prints the one warning and exits 0

#### Scenario: A Copilot cloud file update cannot remove is drift for --check

- **WHEN** the managed `.github/workflows/copilot-setup-steps.yml` is on disk,
  `githubCopilot.cloudAgent` is `false`, `.github/workflows` cannot be written
  or links out of the project, and `cospec update --check` runs
- **THEN** it lists the file as one that would be removed and exits 1,
  `cospec update --dry-run` lists the deletion beside the failure, and the real
  `cospec update` prints the one warning, keeps the file and exits 0

### Requirement: A plan names the change a refused or unwritable file needs

Wherever a write or a removal of any managed class (a generated file, a sidecar,
a tracked or orphaned file, a Copilot cloud file, a legacy move, the
`.codex/skills` migration) is refused for leaving the project or fails the
writability probe, `cospec update --check` SHALL still name the outcome the run
would have and exit 1, and `cospec update --dry-run` SHALL list the change
beside the failure.

#### Scenario: A refused write and a refused removal are still planned

- **WHEN** a generated skill is missing and its folder links out of the project,
  or delivery `skills` makes a command an orphan and its folder cannot be
  written, and `cospec update --check` and `cospec update --dry-run --json` run
- **THEN** `--check` lists the skill as created, or the command as removed,
  beside the failure and exits 1, and the dry run lists the same change and the
  failure and exits 1

### Requirement: An up-to-date file is never written or probed

A managed file that is already up to date, the manifest included, SHALL NOT be
written, checked or probed, so a read-only checkout with nothing to change SHALL
pass `cospec update --check` and `--dry-run`, and `cospec update` SHALL exit 0
there. A manifest that differs from the run's only in CRLF line endings or a
leading BOM SHALL count as up to date.

#### Scenario: A read-only checkout with nothing to change passes

- **WHEN** every managed file and the manifest are current, every folder and
  file of the project is read-only, and `cospec update --check`,
  `cospec update --dry-run` and `cospec update` run
- **THEN** `--check` prints `no drift` and exits 0, the dry run lists no change
  and no failure and exits 0, the run exits 0, and nothing on disk changes

#### Scenario: A CRLF and BOM checkout of the manifest is current

- **WHEN** the manifest is converted to CRLF and gains a leading BOM with no
  other change, `openspec/` is read-only, and `cospec update --check`,
  `cospec update --dry-run` and `cospec update` run
- **THEN** each exits 0 with no failure, and the manifest is not rewritten

### Requirement: A plan counts the manifest only where it holds something back

`cospec update --check` and `--dry-run` SHALL consult whether the manifest can
be written only when a removal (an orphan, a manifest-tracked file, a Copilot
cloud file), the `.codex/skills` migration or a legacy move after generation is
pending; when none is, a manifest the run cannot write SHALL NOT change the
plan's exit code or output. A real `cospec update` or `cospec init` that has to
write a manifest it cannot write SHALL list it under `Failed:` and exit 1.

#### Scenario: A manifest-only difference keeps the writable verdict

- **WHEN** the manifest still records the files of a harness folder deleted by
  hand, or an older cospec stamped it, nothing else differs, `openspec/` is
  read-only or the manifest links out of the project, and
  `cospec update --check` and `cospec update --dry-run` run
- **THEN** `--check` prints `no drift` and exits 0, the dry run lists no change
  and no failure and exits 0, and `cospec update` lists the manifest under
  `Failed:` and exits 1

#### Scenario: A pending removal makes the plan count the manifest

- **WHEN** the same manifest cannot be written and an orphaned cospec command is
  also present, and `cospec update --check` and `cospec update --dry-run` run
- **THEN** both list the manifest as a failure, plan no removal, say the cleanup
  would be skipped, and exit 1

### Requirement: A legacy root needing no consent moves before generation for any harness

Before generation, cospec SHALL also move each legacy root that needs no consent
for a harness that is not selected, as the pinned binary's `init` and `update`
move every such root with no tool list.

#### Scenario: Kimi's legacy root moves when only claude is selected

- **WHEN** `.kimi/skills/` holds OpenSpec's skills and
  `cospec init --harness claude` runs
- **THEN** they are now under `.kimi-code/skills/` and `.kimi/` is gone, as
  after the pinned binary's `init --tools claude`

### Requirement: Content equivalence ignores CRLF and a BOM

A generated file whose content differs from the current render only in CRLF line
endings or a leading BOM SHALL be treated as unedited: it is updated or left
alone by its stamp, never `preserved-modified`, and no `.cospec-new` sidecar is
written for it.

#### Scenario: A CRLF checkout of an unedited skill is unedited

- **WHEN** a generated `SKILL.md` is converted to CRLF with no other change and
  `cospec update` runs
- **THEN** its outcome is not `preserved-modified` and no `.cospec-new` file
  exists

#### Scenario: A BOM alone is not an edit

- **WHEN** a generated frontmatter-less command file gains a leading BOM and
  `cospec update` runs
- **THEN** its outcome is not `preserved-modified` and no sidecar is written

#### Scenario: A real edit under CRLF is still preserved

- **WHEN** a CRLF-converted generated skill also has a line of the user's text
  added and `cospec update` runs
- **THEN** its outcome is `preserved-modified`

### Requirement: A legacy copy init deleted is not reported as left

When `cospec init --remove-opsx` deletes, as an unedited leftover, a legacy-root
copy its move kept because the destination differs, the receipt's
`Left N file(s) in <root>/ that differ…` line SHALL count only copies still on
disk, and the emptied legacy root SHALL go as the move removes one. Deleting any
other leftover under a legacy root SHALL remove only its own emptied folder. The
`migration` entries SHALL stay as the move recorded them.

#### Scenario: The deleted copy is not counted

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` as an older OpenSpec release
  wrote it differs from `.kimi-code/skills/openspec-propose/SKILL.md` and
  `cospec init --harness kimi --remove-opsx --json` runs
- **THEN** the copy is gone, `opsx.deleted` names it, `migration` still records
  it as `preserved-modified`, the receipt has no `Left 1 file in .kimi/` line,
  and `.kimi/skills/` and `.kimi/` are removed once empty

#### Scenario: Without consent the line stays

- **WHEN** the same tree is set up and `cospec init --harness kimi` runs
- **THEN** the copy stays and the receipt says
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/`

#### Scenario: A pre-opsx command deleted under .windsurf leaves .windsurf

- **WHEN** `.windsurf/workflows/` holds only OpenSpec 0.23.0's unedited pre-opsx
  commands and `cospec init --harness claude --remove-opsx` runs
- **THEN** the commands and the emptied `.windsurf/workflows/` are removed, and
  `.windsurf/` stays, as the pinned binary leaves it

#### Scenario: An edited copy is kept and counted

- **WHEN** the `.kimi/` copy was edited after OpenSpec wrote it and
  `cospec init --harness kimi --remove-opsx` runs
- **THEN** the copy stays, it is listed as kept with reason `edited`, and the
  receipt still says
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/`

### Requirement: A legacy copy beside a link is kept and said to be

When the file at a legacy copy's new path holds the same bytes but is a symbolic
link, or a hard link of the copy, a legacy-root move SHALL keep the copy, in a
plan as in a run. It SHALL record the outcome `preserved-linked` in `migration`
and print a line saying the copy in the new folder is a link, never that the two
differ, and `cospec update --check` SHALL not count it as drift. Before this
change cospec dropped the copy (`removed`), as the pinned binary does.

#### Scenario: A symbolic link to the same bytes keeps the copy

- **WHEN** `.kimi-code/skills/openspec-propose/SKILL.md` is a symbolic link to a
  file with the same bytes as `.kimi/skills/openspec-propose/SKILL.md` and
  `cospec update --check`, `cospec update` and `cospec update --json` run
- **THEN** each exits 0, the copy stays, the text output says
  `Left 1 file in .kimi/ whose copy in .kimi-code/ is a link, so it was not deleted.`,
  and `migration` records `preserved-linked`

#### Scenario: A hard link keeps the copy

- **WHEN** `.kimi-code/skills/openspec-propose/SKILL.md` is a hard link of the
  `.kimi/` copy and `cospec update` runs
- **THEN** the copy stays and the output says the copy in `.kimi-code/` is a
  link

#### Scenario: A link back to the legacy copy moves nothing

- **WHEN** `.kimi-code/skills/openspec-propose/SKILL.md` is a link to the
  `.kimi/` copy and `cospec update` runs
- **THEN** nothing moves, no `migration` entry names the copy, and the link
  still resolves

### Requirement: A kept legacy copy is reported once

`cospec init` SHALL handle each legacy tool root once: the roots needing no
consent before it selects tools, then the selected tools' roots needing consent.
A copy a move kept in place SHALL appear in one receipt line and one `migration`
entry, as in `cospec update`. Before this change `init` reported a copy under a
root needing no consent twice.

#### Scenario: A differing copy under .kimi is reported once

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` differs from
  `.kimi-code/skills/openspec-propose/SKILL.md` and
  `cospec init --harness kimi,claude` and
  `cospec init --harness kimi,claude --json` run
- **THEN** the receipt has one
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/.` line and
  `migration` one `preserved-modified` entry for the copy

### Requirement: An unreadable managed file is one file's failure in every command

Every read of a file cospec manages or measures SHALL answer an unreadable file
(`EACCES`, `EPERM`, a directory where the file belongs) as one failure of that
file, with its path and the errno's reason, in `update`, `update --check`,
`update --dry-run`, `init` and `doctor`, human and `--json`. The rest of the
report SHALL still print and no bare errno SHALL end the run.

#### Scenario: update --check lists an unreadable skill

- **WHEN** `cospec init --harness claude,cursor --yes --no-gate` ran,
  `cospec config set delivery skills` was set,
  `.claude/skills/cospec-explore/SKILL.md` is mode 000, and
  `cospec update --check` runs
- **THEN** the file is listed under `Failed:` with its path and reason, the
  receipt prints, the exit code is 1, and no line `cospec: EACCES` appears

#### Scenario: update --dry-run lists it in failures

- **WHEN** the same file is unreadable and `cospec update --dry-run --json` runs
- **THEN** one document is printed whose `failures` names the file, and the exit
  code is 1

#### Scenario: init lists it and goes on

- **WHEN** the same file is unreadable and
  `cospec init --harness claude,cursor --yes --no-gate` runs
- **THEN** the receipt and `--json` document print, `failed` names the file,
  every other file of both harnesses is written, and the exit code is 1

#### Scenario: A profile or a delivery changes nothing

- **WHEN** a global `profile` is set and a skill is mode 000
- **THEN** `update`, `update --check` and `update --dry-run` list it as in the
  plain case instead of ending on the installed-workflow read

### Requirement: update --check never reports no drift for a file it could not read

`cospec update --check` SHALL treat a managed file it could not read as not
verifiably current: it SHALL exit 1 and SHALL NOT print the `no drift` line
while any such file is listed under `Failed:`.

#### Scenario: A check with one unreadable file is not clean

- **WHEN** every other managed file is current, one command file is mode 000,
  and `cospec update --check` runs
- **THEN** the exit code is 1, the file is listed under `Failed:`, and the
  output does not say `no drift`

### Requirement: Doctor reports an unreadable managed file once

`cospec doctor` SHALL report a managed file it cannot read as one
`unreadable-file` ERROR per path, however many of its checks read the path, and
SHALL still print every other finding, listing the `unreadable-file` ERRORs
after the findings of its other checks. A file it could not read SHALL be left
out of the stale, mixed-version and dangling-reference checks.

#### Scenario: One finding for a file several checks read

- **WHEN** `.claude/commands/cospec/explore.md` is mode 000 and `cospec doctor`
  runs
- **THEN** exactly one `unreadable-file` ERROR names it, no `stale-harness` or
  `dangling-ref` finding names it, the other checks print, and the exit code is
  1

#### Scenario: The manifest is named by its permission

- **WHEN** `openspec/.cospec-manifest.json` is mode 000 and `cospec doctor` runs
- **THEN** an `unreadable-file` ERROR names it and no `manifest` finding says it
  is missing or unparseable

### Requirement: A read that decides what a run writes keeps cleanup from running

A failed read of a managed file that decides what a run writes or keeps
(detection, the installed set, the shared-root marker, the manifest, the file
being measured, the gate-adoption read) SHALL skip cleanup, as a failed write
does, and SHALL belong to no tool, so every tool's legacy copies stay in place.
A failed read that decides only whether one file is removed or moved, and a
detection read of an OpenSpec skill, whose name alone is the evidence, SHALL
block nothing.

#### Scenario: An unreadable skill blocks the removals

- **WHEN** a skill is mode 000, OpenSpec opsx files exist, and
  `cospec init --remove-opsx` runs
- **THEN** every opsx leftover still exists, the receipt says `Cleanup skipped`,
  and the exit code is 1

#### Scenario: An unreadable leftover candidate blocks nothing

- **WHEN** a folder under a scan root that the leftover scan walks is mode 000
  and `cospec init --remove-opsx` runs
- **THEN** it is listed under `Failed:`, the OpenSpec files that can be proven
  are removed, and the receipt does not say `Cleanup skipped`

#### Scenario: An unreadable OpenSpec home skill blocks nothing

- **WHEN** `~/.minimax/skills` holds only OpenSpec's skills, one of them mode
  000, a project leftover sits under `.claude/skills`, and
  `cospec init --remove-opsx` runs with no `--harness`
- **THEN** minimax-code is selected, the skill is listed once under `Failed:`,
  the project leftover is removed, and the receipt does not say
  `Cleanup skipped`

### Requirement: Detection counts an unreadable file as present

An unreadable cospec skill or command, a home-scoped skill, or a legacy-root
skill SHALL count as evidence that its harness is installed, so that harness
stays selected and the failure is reported. A path that a directory nothing may
search hides SHALL be no evidence, for a project row and a home-scoped row
alike, and one a manifest entry names SHALL be told as not measured.

#### Scenario: A harness whose only evidence is unreadable is still reported

- **WHEN** a harness holds one cospec skill that is mode 000 and
  `cospec update --check` runs
- **THEN** the harness is selected, the file is listed under `Failed:`, and the
  exit code is 1

#### Scenario: An unsearchable directory nothing names is not invented

- **WHEN** `.claude/` is mode 000 and no manifest entry lies under it
- **THEN** `cospec update --check` does not report a failure for it

#### Scenario: A home skills directory nothing may search selects nothing

- **WHEN** a minimax-code project's `~/.minimax/skills` is mode 000 and
  `cospec update` runs
- **THEN** minimax-code is not selected, nothing is written, and the exit code
  is 0, as it was before

#### Scenario: A tracked file behind an unsearchable directory is told, not guessed

- **WHEN** a gemini project's `.gemini` is mode 000 and
  `cospec update --check --json` runs
- **THEN** the exit code is 0, nothing is listed as failed, and `notMeasured`
  names `.gemini` once

### Requirement: An unreadable manifest is one failed file

When `openspec/.cospec-manifest.json` cannot be read, cospec SHALL list it as
one failed file, SHALL measure no frontmatter-less file against it (no sidecar
and no `preserved-foreign` outcome), SHALL NOT rewrite it, and SHALL skip
cleanup.

#### Scenario: No sidecars are written for an unreadable manifest

- **WHEN** the manifest is mode 000 and `cospec update` runs
- **THEN** the manifest is listed under `Failed:`, no `.cospec-new` file is
  written, the manifest is unchanged, and the exit code is 1

### Requirement: An unreadable shared-root marker leaves its root without a writer

When `.agents/skills/.cospec-target` cannot be read, cospec SHALL list it as a
failed file and SHALL render no project skills into that root for the run, write
no marker, and remove nothing from it. A marker that is a directory or a loop
SHALL stay no signal, as now.

#### Scenario: The writer is not guessed

- **WHEN** the marker names `agents`, is mode 000, and `cospec update` runs
- **THEN** it is listed under `Failed:`, no skill under `.agents/skills` is
  rewritten for another row, and the exit code is 1

### Requirement: A legacy copy that cannot be read stays and is listed

A `.codex/skills` copy, or an OpenSpec file under a legacy tool root, that
cannot be read for the migration SHALL stay in place, be listed against the path
that failed, and never be reported as moved, removed or preserved, even when the
migration is held back.

#### Scenario: An unreadable legacy skill is not migrated

- **WHEN** `.codex/skills/cospec-explore/SKILL.md` is mode 000 and
  `cospec update` runs
- **THEN** the file stays, is listed under `Failed:`, and `.agents/skills` is
  written as usual

### Requirement: Containment reads an unresolvable path as unreadable

The containment check SHALL NOT read a path it cannot resolve for a permission
as outside the project. A walk SHALL list such a directory as unreadable, with
the same outcome on every platform. A root config file or `openspec/AGENTS.md`
that the leftover scan cannot resolve or read SHALL never be skipped in silence:
the scan keeps it as `unreadable` or lists it, as the leftover scan's own rules
decide.

#### Scenario: An unreadable CLAUDE.md is never skipped in silence

- **WHEN** `CLAUDE.md` carries an OpenSpec block, is mode 000, and
  `cospec init --remove-opsx --json` runs
- **THEN** it is not changed, and it is listed in `failed` (Linux, exit 1) or
  kept in `opsx.kept` with the reason `unreadable` (macOS, where its real path
  cannot be taken, exit 0)

### Requirement: A scan root that is not a directory holds nothing

A scan root that is a regular file SHALL be treated as absent by every walk, and
a directory a walk cannot list SHALL be reported as unreadable, by `doctor`'s
walks and `init`'s leftover scan alike.

#### Scenario: A file where .claude belongs does not end doctor

- **WHEN** `.claude` is a regular file and `cospec doctor` runs
- **THEN** the report prints with no error from the walks and no finding for the
  file as a scan root

### Requirement: An unreadable mise.toml is a failed gate-adoption read

When `cospec init` runs without `--gate` or `--no-gate` and `mise.toml` cannot
be read, it SHALL list `mise.toml` as a failed setup file and exit 1, instead of
treating the gate as not adopted. A `mise.toml` that does not parse SHALL stay
not adopted.

#### Scenario: An unreadable mise.toml is listed

- **WHEN** `mise.toml` is mode 000 and `cospec init --harness claude --yes` runs
  without a gate flag
- **THEN** `mise.toml` is listed under `Failed:` and the exit code is 1

### Requirement: Only the expected read errnos are isolated

A read of a managed file that fails for an errno other than `EACCES`, `EPERM`,
`EISDIR` or an absence (`ENOENT`, `ENOTDIR`, a loop) SHALL answer as the code it
replaced answered. Where an `existsSync` gated the read, the file SHALL be not
there, as `existsSync` answered every failure. Where nothing gated it (the
shared-root marker, a root config file), the error SHALL propagate.

#### Scenario: A gated read of an over-long link target is an absence, as before

- **WHEN** a path that detection, the installed set, the manifest, the
  `.codex/skills` migration, a walk's root or the gate-adoption read tests for
  is a link whose target name is over-long, so a read of it fails with
  `ENAMETOOLONG`
- **THEN** the file is not there, as it was before this change, and the run
  neither lists a failure nor ends with that error

#### Scenario: An ungated read of an over-long link target still propagates

- **WHEN** the shared-root marker or a root config file is a link whose target
  name is over-long
- **THEN** the run ends with that error rather than listing a failure

### Requirement: A plan never calls a file it could not measure current

`cospec update --check` and `cospec update --dry-run` SHALL list a file they
could not read as a failure and exit 1, a Copilot cloud file included, which a
real `update` only warns about. A plan with no change to list and a failure
SHALL NOT say that managed files are up to date.

#### Scenario: A check over an unreadable cloud file fails

- **WHEN** the Copilot cloud workflow is mode 000, or a directory above it
  nothing may search, whether cloud files are written or removed, and
  `cospec update --check` or `--dry-run` runs
- **THEN** the file is listed under `Failed:` (`failures` in the dry run's
  `--json`), the exit code is 1, and the output does not say `no drift`

#### Scenario: A dry run with only a failure does not claim a clean tree

- **WHEN** a skill is mode 000 and every other file is current and
  `cospec update --dry-run` runs
- **THEN** the output does not say `up to date` and names the file under
  `Failures:`

### Requirement: A path is listed once however many reads and moves meet it

`update`, `update --check`, `update --dry-run` and `init` SHALL list a path once
in `Failed:`, `failed` and `failures`, however many of the reads and legacy
moves of one run met it.

#### Scenario: One unreadable file two moves name

- **WHEN** an unreadable OpenSpec skill is the destination of one legacy move
  and the file another read meets, and `cospec update --check --json` runs
- **THEN** `failed` holds one entry for it

#### Scenario: Init lists an unreadable skill once under a profile

- **WHEN** the profile leaves apply out, the delivery is `skills`,
  `.claude/skills/cospec-apply-change/SKILL.md` is mode 000, and
  `cospec init --harness claude --yes --json` runs
- **THEN** `failed` names that path once

### Requirement: Doctor does not guess about a file behind a directory nothing may search

`cospec doctor` SHALL tell a directory above a file canon names, or above a
skill a reference names, that nothing may search as one `unreadable-file` ERROR
for the directory, and SHALL NOT report the file as missing, a workflow as one
`update` would install, or a reference to it as dangling.

#### Scenario: A skill directory that nothing may search

- **WHEN** `.claude/skills/cospec-explore` is mode 000, or a home skill
  directory such as `~/.minimax/skills/cospec-explore` is, and `cospec doctor`
  runs
- **THEN** one `unreadable-file` ERROR names the directory, and no
  `schema-missing` or `installed-workflows` finding names the skill

#### Scenario: A reference to a skill behind such a directory

- **WHEN** `.claude/skills/cospec-apply-change` is mode 000 under delivery
  `skills` and `cospec doctor` runs
- **THEN** no `dangling-ref` finding is reported for the skills that name
  `/cospec:apply`

### Requirement: What cospec could not measure changes nothing it can measure

A path that a directory nothing may search hides SHALL be neither there nor
absent, current or created. For everything a run can measure, what `update`,
`update --check`, `update --dry-run` and `init` write, create, rewrite, remove
or move, their exit codes, and `doctor`'s findings SHALL be what they are when
such a path reads as absent, except as the requirements below tell what could
not be measured.

#### Scenario: A hidden surface creates nothing in the readable one

- **WHEN** the global profile installs five workflows, the delivery is `both`, a
  claude project holds those five, `.claude/skills` or `.claude/commands/cospec`
  is mode 000, and `cospec update` or `cospec init` runs
- **THEN** no file is created or rewritten in the other surface, the five files
  below the hidden directory are listed as failed, and the exit code is 1

#### Scenario: A skill folder nothing may search does not make its siblings drift

- **WHEN** the global delivery is `skills`, `.claude/skills/cospec-apply-change`
  is mode 000, and `cospec doctor` runs
- **THEN** one `unreadable-file` ERROR names the directory and no `drift`
  finding names any other skill

### Requirement: Nothing is rendered from a guess about a workflow

A directory SHALL NOT prove that a workflow is installed, whatever it is called.
A workflow none of whose files the run could read SHALL NOT be rendered, so
nothing of it is written in any surface, and a file whose text depends on
whether it is installed SHALL be left as it is and told as not measured.

#### Scenario: A skill that names a hidden workflow is left as it is

- **WHEN** the global profile installs `explore` alone, the delivery is
  `skills`, a claude project holds every skill,
  `.claude/skills/cospec-apply-change` is mode 000, and `cospec update` runs
- **THEN** no skill is rewritten, `cospec-explore/SKILL.md` and the other skills
  that name apply are listed under `Not measured`, and the exit code is 0, while
  `cospec update --check` exits 1

### Requirement: A plan and a removal take no guess about a hidden path

`update --check` and `--dry-run` SHALL list a hidden file they would write as a
failure and plan nothing for it. A removal of a hidden path SHALL NOT be made,
SHALL keep its manifest record, and SHALL NOT fail the run.

#### Scenario: A plan over an unsearchable directory plans nothing for the file

- **WHEN** `.claude/skills/cospec-explore` is mode 000 and
  `cospec update --check --json` or `--dry-run --json` runs
- **THEN** the file is listed as failed, exit code 1, and no `files` entry or
  `changes` entry names it as created or added

#### Scenario: A prune behind an unsearchable directory keeps its record

- **WHEN** a gemini project is switched to delivery `skills`, `.gemini/commands`
  is mode 000, and `cospec update` runs
- **THEN** no tracked command is removed or listed as failed, the manifest still
  records each of them, `.gemini/commands` is listed once under `Not measured`,
  and the exit code is 0

### Requirement: What could not be measured is told once and fails nothing

What could not be measured SHALL be told once, under `Not measured` and as a
`notMeasured` array in `--json` present only when non-empty, and by `doctor` as
one `unreadable-file` ERROR per directory. It SHALL block no cleanup and change
no exit code, except that `update --check` SHALL exit 1 for a file left as it is
that would have changed, and a directory below a scan root that `init`'s
leftover scan cannot list SHALL be that scan's failure.

#### Scenario: Doctor keeps the workflows update would install

- **WHEN** no profile is set, a claude project was initialised with
  `--profile core`, `.claude/commands/cospec` is mode 000, and `cospec doctor`
  runs
- **THEN** the `installed-workflows` INFO names the six workflows the project
  lacks, one `unreadable-file` ERROR names `.claude/commands/cospec`, and no
  `schema-missing` or `drift` finding names a skill

#### Scenario: Init's leftover scan lists a folder it cannot list

- **WHEN** a claude project's `.claude/skills/cospec-onboard` is mode 000 under
  delivery `skills` and a profile that leaves onboard out, and
  `cospec init --harness claude --yes` runs
- **THEN** `init` lists `.claude/skills/cospec-onboard` under `Failed:` and
  exits 1, while `cospec update` tells it under `Not measured` and exits 0

### Requirement: A legacy copy a hidden directory holds is not measured

A `.codex/skills` copy or an OpenSpec file under a legacy tool root that a
directory nothing may search hides SHALL NOT be moved, removed, reported as a
leftover or listed as a failure, and SHALL be told once as not measured. An
OpenSpec skill in a home skills directory or a global OpenSpec prompt that such
a directory hides SHALL NOT be told as not measured: it is a leftover candidate,
which the leftover scan decides.

#### Scenario: An empty folder nothing may search in .codex/skills

- **WHEN** a codex project holds an empty `.codex/skills/cospec-explore` mode
  000 and `cospec update`, `update --check` or `update --dry-run` runs
- **THEN** each exits 0, says nothing is out of date, and lists
  `.codex/skills/cospec-explore` under `Not measured`, and no file changes

#### Scenario: A hidden legacy tool-root file is not moved

- **WHEN** `.kimi/skills/openspec-explore` is mode 000 in a kimi project and
  `cospec update` runs
- **THEN** nothing moves, nothing fails, and the folder is listed under
  `Not measured`

#### Scenario: A hidden folder under a project's skills base is told whatever its name

- **WHEN** a claude project's `.claude/skills/openspec-explore` is mode 000 and
  `cospec update`, `update --check` or `update --dry-run` runs
- **THEN** each exits 0 and lists `.claude/skills/openspec-explore` under
  `Not measured`, and no file changes

#### Scenario: A hidden OpenSpec home skill is the leftover scan's

- **WHEN** a minimax-code project's `~/.minimax/skills/openspec-explore` is mode
  000 and `cospec update`, `cospec init` or `cospec doctor` runs
- **THEN** no `Not measured` entry and no `unreadable-file` finding names it,
  `cospec init` keeps it as `unreadable`, and `cospec doctor` reports it as an
  `opsx-leftover-kept` WARNING

### Requirement: A legacy copy goes only once its replacement is written

A `.codex/skills` copy SHALL be removed only when its replacement is on disk and
current after the run. A copy whose replacement is held SHALL stay. A copy kept
because the run left no current copy of it in `.agents/skills` SHALL be told as
such, never as a file that differs from a copy there, and its `--json`
`migration` entry SHALL carry `noReplacement: true`.

#### Scenario: A held replacement keeps its copy

- **WHEN** the profile installs `explore` alone, a codex project holds an
  unmodified `.codex/skills/cospec-explore/SKILL.md` and no
  `.agents/skills/cospec-explore/SKILL.md`, `.agents/skills/cospec-apply-change`
  is mode 000, and `cospec update` runs
- **THEN** neither file is written or removed, and the replacement is listed
  under `Not measured`

#### Scenario: A kept copy with no replacement is not said to differ

- **WHEN** a codex project holds
  `.codex/skills/cospec-retired-workflow/SKILL.md` carrying cospec's provenance,
  a workflow this cospec does not render, and `cospec update` runs
- **THEN** the copy stays, the receipt says
  `Left 1 file(s) in .codex/skills that have no current copy in .agents/skills this run`
  and names it, and its `migration` entry is
  `{path, outcome: "preserved-modified", noReplacement: true}`

#### Scenario: A kept copy that differs keeps its line

- **WHEN** a codex project's `.codex/skills/cospec-explore/SKILL.md` was edited
  and `.agents/skills/cospec-explore/SKILL.md` is current, and `cospec update`
  runs
- **THEN** the receipt says
  `Left 1 file(s) in .codex/skills that differ from the copy in .agents/skills`,
  as before, and the `migration` entry has no `noReplacement` key

### Requirement: A held file keeps the findings that do not depend on the guess

For a held file, a plan and `doctor` SHALL report the outcome every text the
file could have been given agrees on (missing, edited, foreign, or different
from all of them) with its own label, and only a file whose outcome depends on
the unknown workflow SHALL be left unreported. `update` SHALL still write
nothing for a held file.

#### Scenario: A hand-edited held file is still drift

- **WHEN** the profile installs `explore` alone, the delivery is `skills`,
  `.claude/skills/cospec-propose/SKILL.md` is hand-edited,
  `.claude/skills/cospec-apply-change` is mode 000, and `cospec doctor` and
  `cospec update --check` run
- **THEN** doctor reports `drift` for the propose skill as hand-edited,
  `--check` lists it as `preserved-modified`, and `cospec update` writes no
  sidecar for it

#### Scenario: A missing held file is still missing

- **WHEN** propose stays installed through its command, its skill is deleted,
  `.claude/skills/cospec-apply-change` is mode 000 under a profile of `explore`,
  and `cospec doctor` runs
- **THEN** doctor reports `schema-missing` for the propose skill

### Requirement: A read that decides what a run writes holds the legacy moves that run before generation

When a read that decides what a run writes (detection, the installed set, the
manifest, the shared-root marker, the gate-adoption read) fails, `update` and
`init` SHALL move no legacy tool root, whether the move would run before or
after generation, plan it and tell it as withheld, and print no `Migrated` line
for it. The plan SHALL cover only the roots the run would have moved, each once,
and read no other.

#### Scenario: An unreadable manifest keeps a renamed tool's root where it is

- **WHEN** `.kimi/skills/openspec-explore/SKILL.md` exists, the manifest is mode
  000, and `cospec update` runs, then the permission is restored and it runs
  again
- **THEN** the first run lists the manifest, says `Cleanup skipped`, prints no
  `Migrated` line and leaves the file in `.kimi`, and the second run moves it

#### Scenario: A held init reads no consent-gated root of a tool it does not set up

- **WHEN** `.windsurf/skills/openspec-apply-change/SKILL.md` is mode 000 beside
  a different `.devin/skills/openspec-apply-change/SKILL.md`, the manifest is
  mode 000, and `cospec init --harness claude --yes` runs
- **THEN** `Failed:` and `--json` `failed` list the manifest alone, `migration`
  is empty, and every file under `.windsurf` stays where it is

#### Scenario: A held init tells a selected consent-gated root once

- **WHEN** the same project runs `cospec init --harness devin --yes`
- **THEN** `Failed:` and `--json` `failed` list the manifest and the unreadable
  copy once each, the receipt says `Cleanup skipped` once and prints no
  `Migrated` line, and `migration` is empty

### Requirement: A legacy .codex/skills copy that is its replacement is not migrated

The `.codex/skills` migration SHALL skip a `SKILL.md` that is the same file as
its `.agents/skills` replacement, by real path once links resolve or through a
hard link. Such a copy SHALL NOT be removed, reported as migrated or kept,
counted as drift, or warned about by `doctor`. A separate legacy copy SHALL
still migrate, beside a linked one and under a `.codex/skills` that resolves
inside `.agents/skills`.

#### Scenario: .agents/skills links into .codex keeps the skills

- **WHEN** a project set up for codex has `.agents/skills` as a link to
  `../.codex/skills`, or `.agents` as a link to `.codex`, and `cospec update`
  runs
- **THEN** every `.agents/skills/cospec-*/SKILL.md` exists and is current, the
  receipt has no `Migrated` line, a second `cospec update` changes nothing, and
  `cospec update --check` exits 0 with `no drift`

#### Scenario: .codex/skills links to the .agents side

- **WHEN** `.codex/skills` is a link to `../.agents/skills`, or `.codex` a link
  to `.agents`, and `cospec update`, `cospec update --json`,
  `cospec update --dry-run` and `cospec doctor` run
- **THEN** no skill is removed, `migration` is empty, the plan lists no
  `legacy-layout` delete, and doctor reports no `legacy-layout` warning

#### Scenario: one linked skill beside real legacy copies

- **WHEN** `.codex/skills` holds an unmodified cospec copy of every skill and
  `.agents/skills/cospec-propose` (the folder or its `SKILL.md`) is a link to
  the `.codex/skills` copy, and `cospec update` runs
- **THEN** the other eleven copies are removed and reported as migrated,
  `cospec-propose` stays readable under both paths, and a second run changes
  nothing

#### Scenario: separate copies in a legacy root inside the shared root migrate

- **WHEN** a project set up for codex has its skills under `.codex/<skill>`,
  `.agents/skills` a link to `../.codex`, and a separate unmodified copy of
  every skill under `.codex/skills`, and `cospec update` runs
- **THEN** it prints
  `Migrated 12 skill file(s): .codex/skills -> .agents/skills`, no copy is left
  under `.codex/skills`, every `.agents/skills/cospec-*/SKILL.md` exists and is
  current, and a second `cospec update` changes nothing

#### Scenario: a hard-linked legacy copy stays

- **WHEN** `.codex/skills/cospec-propose/SKILL.md` is a hard link of
  `.agents/skills/cospec-propose/SKILL.md` and `cospec update` runs
- **THEN** both names stay, nothing is reported as migrated, and
  `cospec update --check` exits 0

### Requirement: A removal never takes a file this run generated

A removal of a file cospec no longer generates (an orphaned skill or command, a
home-scoped skill, a file a manifest record names) SHALL skip a file that is the
same file, by real path or hard link, as one the same run generated or found
current. It SHALL NOT be removed, reported, or counted as drift.

#### Scenario: delivery commands through a linked skills root

- **WHEN** `cospec init --harness claude,codex` has run, `.claude/skills` is
  then a link to `../.agents/skills`, the global config sets `delivery` to
  `commands`, and `cospec update` runs
- **THEN** every `.agents/skills/cospec-*/SKILL.md` exists and is current,
  nothing is reported as removed, and `cospec update --check` exits 0

### Requirement: A legacy-root move names a link loop

When a legacy-root move skips a file or a legacy root because its path is, or
runs through, a link loop, the stderr note SHALL say
`because <path> is, or runs through, a link loop`, naming the looping path. A
path that resolves outside the project SHALL keep the note
`because it resolves outside this project`.

#### Scenario: a looping destination folder

- **WHEN** `.agent/skills/openspec-explore/SKILL.md` holds an OpenSpec skill,
  `.agents/skills/openspec-explore` is a link to itself, and
  `cospec init --harness antigravity` runs
- **THEN** stderr says
  `cospec: skipping legacy .agent/skills/openspec-explore/SKILL.md migration because .agents/skills/openspec-explore/SKILL.md is, or runs through, a link loop`,
  and never that it resolves outside this project

### Requirement: A kept unedited release copy points at --remove-opsx

The `Left N file(s) in <legacy root>/ that differ from the copy in <new root>/`
line of `init` and `update` SHALL, when the leftover classification lists every
copy it counts as removable, say they are unedited files from an older OpenSpec
release and that `cospec init --remove-opsx` deletes them. Any other group (an
edited copy, a copy reached through a link, a store pointer repo) SHALL keep the
compare-and-delete line. `--json` SHALL be unchanged.

#### Scenario: an unedited release copy

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` holds an OpenSpec release's
  bytes, `.kimi-code/skills/openspec-propose/SKILL.md` differs, and
  `cospec update --check` runs
- **THEN** it prints
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/. It is an unedited file from an older OpenSpec release: cospec init --remove-opsx deletes it.`,
  and `cospec init --remove-opsx` then deletes the copy

#### Scenario: an edited copy keeps the old line

- **WHEN** the `.kimi/` copy was edited after OpenSpec wrote it and
  `cospec update --check` runs
- **THEN** it prints
  `Left 1 file in .kimi/ that differs from the copy in .kimi-code/. Nothing was overwritten — compare the two and delete the .kimi/ copy once you have kept anything you customized.`

#### Scenario: a copy reached through a link keeps the old line

- **WHEN** `.kimi/skills/openspec-propose/SKILL.md` is a link to a file holding
  an OpenSpec release's bytes, or its `openspec-propose` folder is a link, the
  `.kimi-code/` copy differs, and `cospec update` and `cospec init` run
- **THEN** each prints the compare-and-delete line, `init --json` does not list
  the copy as removable, and `cospec init --remove-opsx` keeps it

### Requirement: A link where an emptied folder is pruned stays

When a legacy move or the `.codex/skills` migration prunes a folder it emptied,
or one it expects to be empty, and that path is a link to a folder, the link
SHALL stay, whether the folder is empty, not empty, missing or outside the
project, and SHALL NOT be reported as a failure. A link to a regular file or to
a folder that cannot be listed keeps its existing failure.

#### Scenario: .codex/skills a link to an empty folder

- **WHEN** a project set up for codex has `.codex/skills` as a link to an empty
  folder, inside the project or out of it, and `cospec update` or
  `cospec init --harness codex` runs
- **THEN** it exits 0 with no `Failed:` line, the link and the folder stay, and
  every `.agents/skills/cospec-*/SKILL.md` stays

### Requirement: A file with several hard links is judged by the name that reaches it

Every check of whether a path stays inside the project, is the same file as
another, or is where a link leads SHALL judge a file with more than one hard
link by the name the path reaches it under, never by another of its names,
however busy the machine is. A file with one link, a directory, and every path
the runtime names right at rest SHALL be judged as before, and a path SHALL be
refused only where the runtime refuses it.

#### Scenario: A hard link in the project is inside

- **GIVEN** `CLAUDE.md` carries a block a release wrote and is a hard link of a
  file outside the project
- **WHEN** `cospec init` or `cospec doctor` runs while other processes load the
  file system
- **THEN** `CLAUDE.md` is listed as kept because it has another hard link, every
  run, and the file outside the project is never written

#### Scenario: A link to an outside file is outside although it has a name inside

- **GIVEN** `mise.toml` is a symbolic link to a file outside the project, and
  that file also has a hard link inside the project
- **WHEN** `cospec init --gate` runs
- **THEN** `mise.toml` is refused as resolving outside the project, and the file
  outside is not written

#### Scenario: A legacy copy its destination links to stays

- **GIVEN** `.kimi-code` is a link to `.kimi`, and
  `.kimi/skills/openspec-propose/SKILL.md` is also a hard link of another file
- **WHEN** `cospec init --remove-opsx` runs
- **THEN** the copy is kept as the target of the link, as for a copy with one
  link

#### Scenario: A hard-linked file in a folder that may be searched but not read

- **GIVEN** a generated skill is a link into a folder of mode 311, and the file
  there has a second hard link
- **WHEN** `cospec update`, `cospec update --dry-run`, `cospec doctor` or
  `cospec init --json` runs
- **THEN** the skill is inside the project and is updated, as for a file with
  one link, and no command fails for it

#### Scenario: A link whose text is longer than a path may be once joined to its folder

- **GIVEN** a generated skill is a link whose relative text, joined whole to the
  folder that holds it, is longer than macOS lets a path be (1023 bytes), and
  the file it leads to has a second hard link
- **WHEN** `cospec update`, `cospec update --dry-run`, `cospec doctor` or
  `cospec init --json` runs
- **THEN** the skill is inside the project and is updated, as for a file with
  one link, and no command fails for it

#### Scenario: A link spelled in another case than the file on disk

- **GIVEN** `openspec/config.yaml` has a second hard link, and a link under
  `openspec/specs/` leads to it spelled `CONFIG.YAML`, on a case-insensitive
  volume
- **WHEN** `cospec sync-specs` runs
- **THEN** the link stays inside the tree it copies, and the specs are synced

#### Scenario: A link spelled under a folding JavaScript does not model

- **GIVEN** `openspec/config.yaml` has a second hard link, and a link under
  `openspec/specs/` leads to it spelled `conﬁg.yaml` (the ligature ﬁ), which a
  case-insensitive APFS volume opens as `config.yaml`
- **WHEN** `cospec sync-specs` runs
- **THEN** the link stays inside the tree it copies, and the specs are synced,
  as on a machine at rest before this change

### Requirement: An edited header is an edit

A generated Markdown file SHALL count as unedited only when its body matches its
`contentHash` and its header, with the `generatedBy` and `contentHash` values
blanked, is one cospec wrote for that file: one this version, or the release
named in `generatedBy`, wrote for a skill, or for a command or agent file in the
same folder. CRLF and a BOM are ignored. Any other file with cospec's provenance
SHALL be treated as one with an edited body by every path that replaces or
removes it.

#### Scenario: an edited description is kept

- **WHEN** the `description:` of a generated skill or Markdown command is
  changed and `cospec update` runs
- **THEN** the file is unchanged, the generated text is written to
  `<path>.cospec-new`, the outcome is `preserved-modified` and the exit is 0
- **AND** `update --check` exits 1 and `doctor` says the file was hand-edited

#### Scenario: an added key is kept

- **WHEN** an `allowed-tools` line is added to a generated skill's header and
  `cospec init` or `cospec update` runs
- **THEN** the line is still in the file

#### Scenario: a header another tool writes is an edit

- **WHEN** `category` and `tags` are deleted from a generated Claude command, or
  `argument-hint` from an Auggie command, leaving a header cospec writes for
  another tool, and `cospec update` runs, or the delivery drops commands
- **THEN** the file is unchanged and reported as `preserved-modified`
- **AND** a `.cospec-new` side file cut the same way is left and named

#### Scenario: a description cut back to an older release's text is kept

- **WHEN** a skill stamped by the current release has its description cut back
  to the text release 0.7.1 wrote
- **THEN** it is reported as `preserved-modified`

#### Scenario: force replaces an edited header

- **WHEN** `cospec update --force` runs over a file with an edited header
- **THEN** the file holds the generated text and the outcome is `forced`

#### Scenario: an unedited file from any published release is not edited

- **WHEN** `cospec update` runs over an unedited project that any published
  release generated
- **THEN** no file is reported as `preserved-modified` or `preserved-foreign`

#### Scenario: an edited file cospec no longer generates stays

- **WHEN** a generated file with an edited header is no longer wanted, after a
  delivery change or as an orphan
- **THEN** it stays on disk with no side file, `update --check` exits 0 and
  `doctor` reports it as `kept-edited`

#### Scenario: an edited header under CRLF is an edit

- **WHEN** a generated file is checked out with CRLF line endings or a BOM
- **THEN** it is unedited if nothing else differs, and edited if its header was
  also changed

### Requirement: A side file cospec did not write is left alone

A `<path>.cospec-new` file SHALL be replaced only when its text is cospec's: a
generated Markdown file that is unedited, or a header-less text whose hash is
that of the text to write or the one the manifest recorded for the path. The
setup workflow's side file may also hold the text of releases 0.10.0 to 1.0.0 or
of the manifest's version. Any other text SHALL be left, reported by name and
marked `sidecarKept: true` in `--json`. `--force` SHALL NOT overwrite it.

#### Scenario: a hand-merged side file is left and named

- **WHEN** a line is added to a `.cospec-new` file and `cospec update` or
  `cospec init` runs
- **THEN** the side file is unchanged, the receipt names it, and the result has
  `sidecarKept: true`
- **AND** `--check` exits 1 and `--dry-run` plans no write for it and adds the
  `cospec_sidecar_kept` note

#### Scenario: a side file cospec wrote is replaced

- **WHEN** the side file holds the text the last run wrote there, or a CRLF copy
  of it
- **THEN** it is replaced with the new text

#### Scenario: a side file an older release left is replaced

- **WHEN** the side file is an unedited Markdown file that an older release
  wrote, or a header-less file whose hash the manifest still holds
- **THEN** it is replaced with the new text

#### Scenario: an unreadable side file is left

- **WHEN** the side file cannot be read for a permission
- **THEN** it is not written, it is named, and the run does not fail for it

#### Scenario: the setup workflow's side file follows the version

- **WHEN** a foreign `copilot-setup-steps.yml` stands beside a side file that
  releases 0.10.0 to 1.0.0, or the version the manifest names, wrote, and
  `cospec update` runs
- **THEN** the side file is replaced with the text that pins the running version
- **AND** one whose version was changed by hand is left and named

### Requirement: A file under two tools' names is judged at both

A generated file that is, through a link or a hard link, also a file cospec
writes at another path SHALL be judged by what cospec wrote at either path, and
so SHALL its `.cospec-new` side file.

#### Scenario: one file under two tools' names is not edited

- **WHEN** one tool's command folder, or command file, is through a link or a
  hard link another tool's, nothing was edited, and `cospec update` runs
- **THEN** no file is reported as `preserved-modified`, no side file is written
  and none is marked `sidecarKept`

#### Scenario: a side file another tool wrote to the same file is replaced

- **WHEN** two tools' commands are one folder, the shared file was edited, and
  one tool's side file holds the text the other wrote
- **THEN** it is replaced, and not marked `sidecarKept`
