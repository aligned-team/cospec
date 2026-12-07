---
title: Harness setup
description:
  What cospec init writes for each of the 50 agent tools — skills, commands, the
  shared .agents root and its writer marker, the one home-scoped root, the
  legacy moves — and how to confirm it loaded.
---

# Harness setup

`cospec init --harness <list>` wires cospec's workflows — `propose`, `new`,
`continue`, `ff`, `apply`, `verify`, `archive`, `bulk-archive`, `sync-specs`,
`explore`, `onboard`, `update` — into your agent harness by writing project
files directly. This is cospec's full parity set with opsx 1.17.0: every live
opsx workflow has a cospec-adapted counterpart (opsx `sync` maps to cospec
`sync-specs`, which merges a change's delta specs into the main specs without
archiving it through `cospec sync-specs`; opsx `update` maps to cospec
`update`). By default every configured harness gets all twelve. A narrower set
is written only when you choose one explicitly
([below](#choosing-the-workflow-set)). There is no marketplace and no plugin
package. Almost everything lands inside the repo, under version control, and
`cospec update` regenerates it in place. One tool is the exception:
`minimax-code` reads its skills only from your home directory, so those skills
are written there and shared by every project on the machine
([see below](#the-home-skills-root-minimax-code)). The only other things cospec
writes outside the repo are a shell completion script and its rc wiring, and
only when you run `cospec completion install`, plus the one-time
`completionTipSeen` flag in OpenSpec's global config (see
[Shell completion](/guide/installation#shell-completion)). Every generated
workflow body calls only `cospec` commands, never bare `openspec`, so a harness
needs exactly one permission entry to run the whole loop.

## Choosing the workflow set

A narrower set applies only when you set it. The built-in default that OpenSpec
reports for an unset `profile` does not count, so a machine that never set one
gets all twelve workflows.

- **Profile.** `cospec init --profile core|custom` sets it for one repo. The
  same key can be set in the machine-global config file
  (`cospec config profile core`, or `cospec config set profile custom`), and it
  applies only while present there. `core` installs six workflows: `propose`,
  `explore`, `apply`, `update`, `sync-specs` and `archive`. `custom` installs
  the `workflows` list from that same file.
- **Custom list.** Ids are spelled as upstream spells them, so `sync` means
  `sync-specs`. Ids cospec does not know are dropped. `sync-specs` is added
  before `archive` or `bulk-archive` when the list has one of those and not
  `sync-specs`.
- **Delivery.** `delivery` (`skills`, `commands` or `both`) chooses which
  surface each workflow is written to. Unset means `both`, which is what cospec
  has always written. A value other than `skills` or `commands` acts as `both`.

cospec reads these keys and never writes them. `cospec update` never removes an
installed workflow: it writes the profile's set plus every cospec workflow the
repo already has, so a profile that drops one leaves its files in place, and
`cospec doctor` names them. Delivery is the one exception: switching to one
surface removes the other surface's cospec files. Under a narrower set, a
handoff to a workflow that is not installed falls back to the raw `cospec`
command, so no generated body points at a missing workflow. The full key
reference, and the two BREAKING cases for an explicit `profile` or `delivery`,
are in
[Configuration](/reference/configuration#installed-workflows-and-delivery).

## Target table

Every tool cospec can configure is one row below. `--harness` takes any id in
the first column, a comma-separated list of them, `all` or `none`; `windsurf` is
still accepted as an alias of `devin`. Paths are relative to the repo unless
marked as home-scoped. `<workflow>` stands for one of the installed workflow ids
and `<skill>` for its skill name (`cospec-<skill>`, below).

| `--harness`      | Tool                                      | Skills                      | Command files                                     | Invoke                             | Restart         |
| ---------------- | ----------------------------------------- | --------------------------- | ------------------------------------------------- | ---------------------------------- | --------------- |
| `agents`         | Other / Universal (shared .agents skills) | `.agents/skills/` (shared)  | —                                                 | `/cospec-<skill>`                  | new session     |
| `amazon-q`       | Amazon Q Developer                        | `.amazonq/skills/`          | `.amazonq/prompts/cospec-<workflow>.md`           | `@cospec-<workflow>`               | restart IDE     |
| `amp`            | Amp                                       | `.agents/skills/` (shared)  | —                                                 | `/cospec-<skill>`                  | new session     |
| `antigravity`    | Antigravity                               | `.agents/skills/` (shared)  | `.agents/workflows/cospec-<workflow>.md`          | `/cospec-<workflow>`               | restart IDE     |
| `atomcode`       | AtomCode                                  | `.atomcode/skills/`         | `.atomcode/commands/cospec-<workflow>.md`         | `/cospec-<workflow>`               | —               |
| `auggie`         | Auggie (Augment CLI)                      | `.augment/skills/`          | `.augment/commands/cospec-<workflow>.md`          | `/cospec-<workflow>`               | —               |
| `bob`            | IBM Bob                                   | `.bob/skills/`              | `.bob/commands/cospec-<workflow>.md`              | `/cospec-<workflow>`               | —               |
| `claude`         | Claude Code                               | `.claude/skills/`           | `.claude/commands/cospec/<workflow>.md`           | `/cospec:<workflow>`               | restart session |
| `cline`          | Cline                                     | `.cline/skills/`            | `.clinerules/workflows/cospec-<workflow>.md`      | `/cospec-<workflow>`               | restart IDE     |
| `codeartsagent`  | CodeArts                                  | `.codeartsdoer/skills/`     | —                                                 | `/cospec-<skill>`                  | —               |
| `codeassistant`  | SourceCraft Code Assistant                | `.codeassistant/skills/`    | `.codeassistant/commands/cospec-<workflow>.md`    | `/cospec-<workflow>`               | —               |
| `codebuddy`      | CodeBuddy Code (CLI)                      | `.codebuddy/skills/`        | `.codebuddy/commands/cospec/<workflow>.md`        | `/cospec:<workflow>`               | —               |
| `codestudio`     | Code Studio                               | `.codestudio/skills/`       | `.codestudio/prompts/cospec-<workflow>.prompt.md` | `/cospec-<workflow>`               | restart IDE     |
| `codex`          | Codex                                     | `.agents/skills/` (shared)  | —                                                 | `$cospec-<skill>`                  | new session     |
| `command-code`   | Command Code                              | `.commandcode/skills/`      | `.commandcode/commands/cospec-<workflow>.md`      | `/cospec-<workflow>`               | —               |
| `continue`       | Continue                                  | `.continue/skills/`         | `.continue/prompts/cospec-<workflow>.prompt`      | `/cospec-<workflow>`               | restart IDE     |
| `costrict`       | CoStrict                                  | `.cospec/skills/`           | `.cospec/openspec/commands/cospec-<workflow>.md`  | `/cospec-<workflow>`               | restart IDE     |
| `crush`          | Crush                                     | `.crush/skills/`            | `.crush/commands/cospec/<workflow>.md`            | `/cospec:<workflow>`               | —               |
| `cursor`         | Cursor                                    | `.cursor/skills/`           | `.cursor/commands/cospec-<workflow>.md`           | `/cospec-<workflow>`               | restart IDE     |
| `devin`          | Devin Desktop (formerly Windsurf)         | `.devin/skills/`            | `.devin/workflows/cospec-<workflow>.md`           | `/cospec-<workflow>`               | restart IDE     |
| `dsh`            | DeepSeek Harness                          | `.dsh/skills/`              | —                                                 | `/cospec-<skill>`                  | —               |
| `easycode`       | EasyCode                                  | `.easycode/skills/`         | `.easycode/commands/cospec/<workflow>.toml`       | `/cospec:<workflow>`               | —               |
| `factory`        | Factory Droid                             | `.factory/skills/`          | `.factory/commands/cospec-<workflow>.md`          | `/cospec-<workflow>`               | —               |
| `forgecode`      | ForgeCode                                 | `.forge/skills/`            | —                                                 | `/cospec-<skill>`                  | —               |
| `gemini`         | Gemini CLI                                | `.gemini/skills/`           | `.gemini/commands/cospec/<workflow>.toml`         | `/cospec:<workflow>`               | —               |
| `gigacode`       | GigaCode                                  | `.gigacode/skills/`         | `.gigacode/commands/cospec-<workflow>.md`         | `/cospec-<workflow>`               | —               |
| `github-copilot` | GitHub Copilot                            | `.github/skills/`           | `.github/prompts/cospec-<workflow>.prompt.md`     | `/cospec-<workflow>`               | restart IDE     |
| `grok`           | Grok Build                                | `.grok/skills/`             | —                                                 | `/cospec-<skill>`                  | —               |
| `gsd`            | GSD                                       | `.agents/skills/` (shared)  | —                                                 | ask for the `cospec-<skill>` skill | —               |
| `hermes`         | Hermes Agent                              | `.hermes/skills/`           | —                                                 | `/cospec-<skill>`                  | —               |
| `iflow`          | iFlow                                     | `.iflow/skills/`            | `.iflow/commands/cospec-<workflow>.md`            | `/cospec-<workflow>`               | —               |
| `junie`          | Junie                                     | `.junie/skills/`            | `.junie/commands/cospec-<workflow>.md`            | `/cospec-<workflow>`               | restart IDE     |
| `kilocode`       | Kilo Code                                 | `.kilocode/skills/`         | `.kilo/command/cospec-<workflow>.md`              | `/cospec-<workflow>`               | restart IDE     |
| `kimi`           | Kimi Code                                 | `.kimi-code/skills/`        | —                                                 | `/skill:cospec-<skill>`            | —               |
| `kiro`           | Kiro                                      | `.kiro/skills/`             | `.kiro/prompts/cospec-<workflow>.prompt.md`       | `/cospec-<workflow>`               | restart IDE     |
| `lingma`         | Lingma                                    | `.lingma/skills/`           | `.lingma/commands/cospec/<workflow>.md`           | `/cospec:<workflow>`               | restart IDE     |
| `minimax-code`   | MiniMax Code                              | `~/.minimax/skills/` (home) | —                                                 | `/cospec-<skill>`                  | —               |
| `oh-my-pi`       | Oh My Pi                                  | `.omp/skills/`              | `.omp/commands/cospec-<workflow>.md`              | `/cospec-<workflow>`               | —               |
| `opencode`       | OpenCode                                  | `.opencode/skills/`         | `.opencode/commands/cospec-<workflow>.md`         | `/cospec-<workflow>`               | reload project  |
| `pi`             | Pi                                        | `.pi/skills/`               | `.pi/prompts/cospec-<workflow>.md`                | `/cospec-<workflow>`               | —               |
| `qoder`          | Qoder                                     | `.qoder/skills/`            | `.qoder/commands/cospec/<workflow>.md`            | `/cospec:<workflow>`               | restart IDE     |
| `qwen`           | Qwen Code                                 | `.qwen/skills/`             | `.qwen/commands/cospec-<workflow>.md`             | `/cospec-<workflow>`               | —               |
| `roocode`        | Zoo Code                                  | `.roo/skills/`              | `.roo/commands/cospec-<workflow>.md`              | `/cospec-<workflow>`               | restart IDE     |
| `rovodev`        | Rovo Dev CLI                              | `.rovodev/skills/`          | —                                                 | ask for the `cospec-<skill>` skill | —               |
| `trae`           | Trae                                      | `.trae/skills/`             | `.trae/commands/cospec-<workflow>.md`             | `/cospec-<workflow>`               | restart IDE     |
| `veai`           | Veai                                      | `.veai/skills/`             | —                                                 | `/cospec-<skill>`                  | —               |
| `vibe`           | Mistral Vibe                              | `.vibe/skills/`             | —                                                 | `/cospec-<skill>`                  | —               |
| `warp`           | Warp                                      | `.warp/skills/`             | —                                                 | `/cospec-<skill>`                  | —               |
| `zcode`          | ZCode                                     | `.zcode/skills/`            | `.zcode/commands/cospec/<workflow>.md`            | `/cospec:<workflow>`               | —               |
| `zed`            | Zed Agent                                 | `.agents/skills/` (shared)  | —                                                 | `/cospec-<skill>`                  | —               |

Skill names differ from workflow ids, so spell them through the table: `propose`
is `cospec-propose`, `new` is `cospec-new-change`, `continue` is
`cospec-continue-change`, `ff` is `cospec-ff-change`, `apply` is
`cospec-apply-change`, `verify` is `cospec-verify-change`, `archive` is
`cospec-archive-change`, `bulk-archive` is `cospec-bulk-archive-change`,
`sync-specs` is `cospec-sync-specs`, `explore` is `cospec-explore`, `onboard` is
`cospec-onboard` and `update` is `cospec-update-change`. Only four of the twelve
spell the same (`/cospec:apply` becomes `$cospec-apply-change` in Codex).

Each row also sets how its files are spelled:

- **Claude Code** writes `/cospec:<workflow>` commands in namespaced folders
  (`.claude/commands/cospec/`), and its commands point at the paired skill. Init
  also reads `.claude/settings.json` (creating `{}` if it doesn't exist yet) and
  additively merges `Bash(cospec *)` into `permissions.allow`. Nothing else in
  the file is touched, and nothing is removed. If the file doesn't parse as
  JSON, cospec prints the snippet to add by hand instead of guessing at your
  settings.
- **Codex** writes its skills to the shared `.agents/skills` root and also
  `.codex/rules/cospec.rules`, which pre-approves the read-only and gate
  `cospec` calls. Pick `agents` alone when you want the skills without those
  rules.
- **OpenCode** writes self-contained command bodies, so they work even when
  `.claude/` is absent.
- **agents** (`.agents/skills`, read by Zed, Antigravity and other
  AGENTS.md-aware assistants) emits no command files; its bodies name the skill
  (`$cospec-<skill>` in Codex, `/cospec-<skill>` elsewhere) rather than a slash
  command that would not resolve.
- **Antigravity**, **Zed**, **Amp** and **GSD** share the `.agents/skills` root
  with `codex` and `agents`. Only one of them writes it; see "The shared
  `.agents/skills` root" below.
- **Kimi Code** names skills with the `/skill:` prefix
  (`/skill:cospec-<skill>`), and its workflows are skills only.
- **Devin Desktop** (`devin`, formerly Windsurf) writes flat workflow commands
  and spells its skills differently from its commands, so its command bodies and
  skill bodies differ on purpose.
- **Rovo Dev** (`rovodev`) has no invocation syntax. Its bodies, and cospec's
  receipt hint, ask the tool by name:
  `ask <tool> to use the cospec-<skill> skill with <arguments>`. **GSD** (`gsd`)
  has no slash invocation for skills either, so its bodies ask by name the same
  way.
- **EasyCode** (`easycode`) writes TOML commands in a namespaced folder
  (`.easycode/commands/cospec/<workflow>.toml`), invoked as
  `/cospec:<workflow>`.
- **Code Studio** (`codestudio`) writes one `.prompt.md` file per workflow under
  `.codestudio/prompts/`.
- **Kilo Code** (`kilocode`) writes its commands to `.kilo/command/`; earlier
  releases wrote them to `.kilocode/workflows/` (see
  [Legacy tool roots](#legacy-tool-roots)).
- **GitHub Copilot** (`github-copilot`) writes skills under `.github/skills/`
  and one prompt file per workflow under `.github/prompts/`, each with a
  `description` frontmatter line and cospec's provenance. Its restart line comes
  from the row's restart flag. The cloud coding agent is a separate opt-in; see
  [GitHub Copilot cloud agent](#github-copilot-cloud-agent-opt-in) below.
- **Skills-only rows** (`amp`, `codeartsagent`, `dsh`, `forgecode`, `grok`,
  `gsd`, `hermes`, `kimi`, `minimax-code`, `rovodev`, `veai`, `vibe`, `warp`,
  `zed`) write no command files; invoke the skill instead.

Some workflows take a positional argument (a type and description, or a change
slug). Where a tool only forwards a command's arguments through an explicit
placeholder, cospec inserts one in the command body: `$ARGUMENTS` for OpenCode,
Command Code and AtomCode, `$@` for Pi and Oh My Pi. AtomCode's command
frontmatter also declares `args: optional` for a workflow that takes an argument
and `args: none` for one that does not. Tools that bind arguments implicitly get
no placeholder. Skill bodies never get one, so the command and skill bodies for
the same workflow can legitimately differ.

### Setup notes

Init prints each selected row's setup note in selection order:

- **Claude Code** — restart Claude Code to pick up `/cospec:*` commands.
- **Codex** — skills load per session from `.agents/skills`, invoked as
  `$cospec-<skill>`; start a new session.
- **OpenCode** — reload the project to pick up `/cospec-*` commands.
- **agents** — skills are read from `.agents/skills`; start a new session to
  load them. No slash commands are generated.
- **Hermes Agent** — Hermes only loads skills from `~/.hermes/skills` by
  default. Add this project's `.hermes/skills` directory to
  `skills.external_dirs` in `~/.hermes/config.yaml` so Hermes picks up the
  generated skills.
- **Amp** — Amp reads the shared `.agents/skills`; start a new session to load
  the skills. No slash commands are generated.
- **GSD** — GSD reads the shared `.agents/skills` and picks a skill by its
  description; ask it to use a cospec skill by name. No slash commands are
  generated.

Rows that set a restart flag (the table's **Restart** column says `restart IDE`)
make init print one more line after the notes:
`Restart your IDE to refresh commands.`, or `skills.` when the row writes skills
only. `cospec update` prints the same line after any write when a detected
harness's row sets the flag.

A note prints only when the
[delivery](/reference/configuration#installed-workflows-and-delivery) writes the
surface it is about: the Claude Code and OpenCode notes are about commands, so
delivery `skills` drops them; the agents and Hermes notes are about skills, so
delivery `commands` drops them. Codex's note stays under delivery `commands`,
because Codex has no commands surface and still gets its skills there. The
restart line follows the surface written for the flagged row, in the same way.

### Receipt hint

`cospec init`'s receipt ends with a `Try:` hint spelled for the first harness
selected: the first one you list in `--harness` (so `--harness opencode,claude`
prints OpenCode's spelling), otherwise the first selected in table order. Claude
Code gets `Try: /cospec:propose …`, OpenCode `Try: /cospec-propose …`, and Codex
and the shared-root rows
`Try: $cospec-propose (Codex) or /cospec-propose (other agents) …`. Rovo Dev
asks by name. With `--harness none` the hint keeps `/cospec:propose`.

The hint names only what was written. Under delivery `skills` a row that has
command files gets its skill reference (`Try: /cospec-propose …`), and when no
selected harness gets a skill or a command (delivery `commands` with only
skills-only harnesses) the receipt prints the
`No skills or commands were generated for …` line and no hint. When the profile
leaves out `propose` the hint names `/cospec:new` if that workflow is installed,
and otherwise `Try: cospec new feat <slug>` followed by a pointer at
`cospec config profile`.

## The shared `.agents/skills` root

`.agents/skills` is the vendor-neutral skills root read by Codex, Zed,
Antigravity and other AGENTS.md-aware assistants. Six rows write to it: `codex`,
`agents`, `zed`, `antigravity`, `amp` and `gsd`. Their skill files land at the
same paths, but Antigravity spells its skills as `/cospec-<skill>`, GSD asks for
them by name, and the others spell `$cospec-<skill>` in Codex, so the tree can
hold only one set of bytes. cospec therefore writes it from one **writer** and
records the writer in a marker file, `.agents/skills/.cospec-target`, which is
manifest-tracked like any managed file. The writer is chosen in this order:

1. the row the marker names, if it is one of the selected rows that writes the
   tree (a marker naming a row that is not selected does not count);
2. cospec's own evidence on disk — a `.codex/rules/cospec.rules` file, or a
   legacy `.codex/skills/cospec-*` skill, means `codex`;
3. a cospec skill already in the root means `agents`;
4. otherwise `codex`, then the first selected row in OpenSpec's own tool order
   (`antigravity`, `codex`, `zed`, `agents`), so `agents,zed` on a fresh root is
   written for `zed`.

When a later `cospec init` selects only rows beside a configured owner of the
root (`agents` was set up, then `zed,antigravity`), the owner stays in the run
and stays the writer, as OpenSpec does.

Rows without commands (`codex`, `agents`, `zed`) are preferred over
`antigravity` when any of them is selected. The receipt names the sharing rows
and the writer:

```txt
skills for codex/agents/antigravity/zed share the .agents/skills root (one tree, written for codex)
```

`cospec update` and `cospec doctor` ask the same question — is this row the
writer here? — so they agree with init. Rows whose skills root is detected only
through the shared tree are kept only when they are the writer, so a repo with
just an `AGENTS.md` (or notes under `.agents/`) is not a harness. Auto-detection
keys on `.agents/skills`, not a bare `.agents/` directory.

::: tip Coexisting with OpenSpec's own `.agents/skills/`

A project previously initialized with `openspec` **1.7.0+** (its vendor-neutral
`agents` target, or 1.8.0's Codex output, 1.10's `zed`, or 1.11's `antigravity`)
may already have `openspec-*` skills in this root. The two coexist: cospec owns
only its `cospec-*` directories and the marker, and `cospec init --remove-opsx`
still removes only openspec-authored files (frontmatter `author: openspec`) that
are exactly as an OpenSpec release wrote them, plus OpenSpec's ownership marker
`.agents/skills/.openspec-target` once no `openspec-*` skill is left beside it
and it holds one of the shared-root tool ids (`codex`, `agents`, `amp`,
`antigravity`, `gsd` or `zed`). An edited skill stays, and keeps the marker with
it. See [what is removed and what is kept](#what-remove-opsx-removes-and-keeps).

:::

## Legacy tool roots

Earlier releases of OpenSpec and cospec wrote some files to other roots. `init`
and `update` move them to the current root:

| Legacy root      | Tool          | When it moves                                 | Consent                                                                                                                    |
| ---------------- | ------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `.codex/skills/` | `codex`       | after generation, once the replacement exists | none                                                                                                                       |
| `.kimi/`         | `kimi`        | before generation                             | none                                                                                                                       |
| `.windsurf/`     | `devin`       | before generation                             | selecting `devin` in `init` is consent; `update` asks on a terminal, and a "no" leaves the files in place and reports them |
| `.agent/`        | `antigravity` | after generation                              | none                                                                                                                       |

A move carries OpenSpec's own files — `openspec-<skill>/SKILL.md` skills and
`opsx-*` commands. If the destination already holds an identical file, the
legacy copy is dropped; a differing one keeps both and is reported. Directories
are removed only when empty. cospec's own legacy skills under `.codex/skills`
follow the managed-file rule: a copy whose body still matches its stamped
`contentHash` is removed once its replacement exists under `.agents/skills`, and
a hand-edited copy is **left in place**, reported, and only discarded with
`--force`. `.codex/` itself is never removed, because the rules file lives
there. While a legacy file or a pending move remains, `cospec doctor` reports a
`legacy-layout` warning and `cospec update --check` exits `1`, so CI drift gates
catch it. Every move appears in init's or update's receipt and in the `--json`
`migration` array.

If the file at the new path holds the same bytes but is a link (a symbolic link,
or a hard link of the legacy copy), the legacy copy is kept: cospec drops a
legacy copy only when the copy at the new path is a separate regular file. The
receipt says
`Left 1 file in .kimi/ whose copy in .kimi-code/ is a link, so it was not deleted.`,
`migration` records the outcome `preserved-linked`, and `cospec update --check`
reports the same line without counting it as drift. Earlier cospec releases
dropped that copy (`removed`), as OpenSpec still does (see
[Deliberate differences in the legacy folders](#deliberate-differences-in-the-legacy-folders)).

A link on the new path that leads back to the legacy copy itself moves nothing.
The link may be the file (`.kimi-code/skills/openspec-explore/SKILL.md`), a
folder above it (`.kimi-code/skills/openspec-explore` or `.kimi-code/skills`),
or the new tool root (`.kimi-code`). The tool reads the legacy copy through that
link, so `cospec init --remove-opsx` keeps it (reason `link-target`, with the
link named), and keeps the file's name under the new root too when the scan
lists it, since both names are one file. No folder the link leads to is removed.
When cospec cannot tell where a link on the new path leads (a link loop, or a
folder it cannot search), it keeps the legacy copy as `unreadable`.

`cospec init` reports each legacy copy a move kept once: one `Left …` line and
one `migration` entry, as `cospec update` does. Earlier cospec releases printed
the line for a `.kimi/` copy twice.

Kilo Code's commands moved from `.kilocode/workflows/` to `.kilo/command/`.
`cospec update` prunes cospec's own `cospec-<workflow>.md` there as stale.
OpenSpec's `opsx-<workflow>.md`, `openspec-proposal.md`, `openspec-apply.md` and
`openspec-archive.md` are reported by `init` and `doctor` and removed by
`init --remove-opsx` when they are unedited, matched by known file name only,
and every other file there stays, so a note of your own survives.

Cline and Qwen Code have the same kind of leftovers, but they are OpenSpec's
files, so they follow the [opsx leftover](#coexisting-with-openspec-s-own-files)
consent rule rather than the migration above. The oldest OpenSpec releases wrote
three commands straight into the tool's own folder: `openspec-proposal.md`,
`openspec-apply.md` and `openspec-archive.md` under `.clinerules/` for Cline and
under `.qwen/commands/` for Qwen Code. `cospec init` and `cospec doctor` report
those exact-named files when they carry OpenSpec's `<!-- OPENSPEC:START -->`
markers, and `cospec init --remove-opsx` removes them by exact name, never by
wildcard, when they are also exactly as an OpenSpec release wrote them. No
question is asked: the flag is the consent. `cospec update` does not touch them,
and a same-named file without the markers, or an edited one, is left alone (the
edited one is listed). OpenSpec's own cleanup removes a file at these exact
names even without the markers, so this is a deliberate difference; see
[How it relates to OpenSpec](/concepts/how-it-relates-to-openspec#cleaning-up-openspec-s-own-files).
Every other file in those folders stays — `.clinerules/` also holds your own
rules.

## The home skills root (minimax-code)

`minimax-code` reads its skills only from `~/.minimax/skills`, so this one root
lives outside the repo. cospec resolves the home directory the way upstream
does: `USERPROFILE`, else `HOME`, else the operating system's home directory. An
empty value counts as unset. The skills it writes are visible to every project
on the machine.

- **Selection.** Init selects `minimax-code` in any repo when that home
  directory already holds a skill cospec or OpenSpec wrote, as upstream does, so
  the tool is picked up without a flag. You can also name it explicitly with
  `--harness minimax-code`.
- **Ownership.** `cospec update` rewrites and removes only the files cospec
  authored there, identified by their frontmatter provenance. A skill of your
  own with the same name is never touched.
- **Dry runs.** `cospec update --check` and `cospec doctor` read that root and
  never write it.
- **Leftovers.** An OpenSpec-authored skill under that root
  (`metadata.author: openspec`) is listed by its absolute path by `cospec init`
  and `cospec doctor`. `cospec init --remove-opsx` deletes it when it is
  unedited, and only once this run has written the cospec skill that replaces
  it. An edited one is kept and listed, and a skill that no cospec skill
  replaces this run is listed as not replaced; neither is touched.

::: tip Managed files, not hand-edited ones

Everything above is a _managed file_: cospec tracks it by content hash and
regenerates it on `cospec update`. If you've hand-edited one, cospec writes its
version alongside as `<file>.cospec-new` rather than overwriting your changes.
See [Configuration](/reference/configuration) for the full managed-file
protocol.

:::

## Writes that fail or leave the project

::: warning Failed writes

If a file cannot be written (permissions, a read-only filesystem, or a path that
is a file where a directory belongs), `init` and `update` skip only that file,
print a `Failed:` block naming its path and the reason, and exit `1`. Every
other file is still written, and the failed file is retried by the next run.
This holds for `init`'s own files too (the scaffold folders, the gate files and
`.claude/settings.json`, and a `.claude/settings.json` or `mise.toml` that
cannot be read, a directory say): one that fails is listed under `Failed:` and
in the `--json` document, which is still printed, not reported as a bare error.
So does a step of the cleanup that cannot be made: a leftover that cannot be
deleted, a `CLAUDE.md` block that cannot be stripped, a `.codex/skills` copy
that cannot be removed (one behind a link out of the project included) or a
legacy file that cannot be moved stays where it is and is listed under
`Failed:`, while the rest of the cleanup goes on (OpenSpec prints these as
warnings and exits `0`; cospec exits `1`). A `config.yaml` that cannot be
written is skipped instead, as OpenSpec skips it: the receipt says
`Config:  skipped (<reason>)`, `--json` carries the reason as `config.skipped`,
and the exit code is unchanged, unless `--language` needs the file, which
refuses the run before anything is written.

:::

::: warning Links out of the project

`init` and `update` check where a path really resolves right before each write
and each removal of a generated file: the harness files, the schemas, the
manifest, `config.yaml`, `.claude/settings.json` and the gate files (`hk.pkl`,
`commitlint.config.mjs`, `mise.toml`). A file whose directory is a link to
somewhere outside the project (a `.clinerules/workflows` pointing at a shared
folder, say) is never written or deleted through it: it is listed under
`Failed:` and the run exits `1`. A link that resolves back inside the project is
followed. A link to a directory cospec cannot read, a dangling link and a link
loop are refused too, a loop with a message of its own
(`refused: <path> is, or runs through, a link loop`). A loop is refused the same
way by `update --check`, `update --dry-run` and a real run, never left to end
the run with a bare error, and that holds for every path above, for a
home-scoped skill (where it resolves is not judged, but a loop is refused), for
the shared skills root's `.cospec-target` marker and for a root config file
(`CLAUDE.md`, `AGENTS.md`, ...) `init` reads for a leftover block. A Copilot
cloud-agent path that loops is a failed file for `update` too, not the warning a
link out of the project gets: `update` and both plans exit `1` and the run
removes nothing. A refused file is never reported as written: the receipt prints
no `Permissions: merged` or `Schemas:` line for it, and `--json` reports no
settings merge. The one write that is not a failure when refused is the
`githubCopilot.cloudAgent` save into an existing `config.yaml`, which prints a
warning and keeps the exit code, as OpenSpec's own save does.

`cospec doctor` reports each refused path as a `refused-path` finding at ERROR,
so it exits `1`, beside the drift it reports for the same file. The message is
`refused: <path> resolves outside the project; …` for a link out of the project
and `refused: <path> is, or runs through, a link loop; …` for a loop, each
ending `cospec will not write or remove it`. Doctor does not measure home-scoped
skills (`update` refuses a looping one; doctor reports nothing). A Copilot
cloud-agent file that links out of the project is a WARNING instead, as `update`
only warns about it; one that loops stays an ERROR.

:::

::: warning Cleanup after a failed write

When a file of a run fails to write (a tool's own file, the schemas, the
manifest, or for `init` the scaffold folders, the gate files or the Claude
settings, whether refused or failing for a permission or a path type), that run
removes nothing: no `--remove-opsx` removal and no block strip, and no pruning
of files cospec no longer generates. Whether anything may be removed is decided
once, before the first removal, so a failure found late (the Claude settings, a
gate file) counts as much as the first. The manifest, which is written after the
removals because it records them, is asked beforehand whether it can be written
(its folder, and the file itself when it is there: a directory in its place or
an immutable file), and a manifest that cannot be is a failed file like any
other. The receipt says `Cleanup skipped`, and the next successful run does the
cleanup. A legacy move that follows generation (`.codex` to `.agents`) still
runs for each tool that set up, as OpenSpec does it, and is skipped for a tool
with a failed file, for the `.codex/skills` migration when codex failed or
`.agents/skills` could not be written, and for every tool when the failed file
belongs to none (a schema, the manifest, a gate file); the moves that come
before generation (`.kimi`, `.windsurf`) precede generation and are not
affected. Only a failure writing a file blocks cleanup: a removal that is itself
refused (a Copilot cloud file `init` was told to take away included) is listed
under `Failed:` while the run's other removals and moves proceed, and the
receipt does not say `Cleanup skipped` for it. A refused Copilot cloud-agent
file fails the GitHub Copilot setup for `init`, as it does for OpenSpec's
`init`, and is one warning for `update`, as it is for OpenSpec's `update`.

A file that is already up to date, the manifest included, is not written, so it
is never checked or probed: a read-only checkout with nothing to change passes
`update --check` and `update --dry-run`, and `update` exits `0`. A manifest that
differs only in its line endings or a leading BOM is up to date. When the
manifest is the only thing a run would change (it still records a harness folder
you deleted, say, or an older cospec wrote it), `update --check` and
`update --dry-run` give the verdict they give on a writable checkout, whether or
not the manifest could be written (a locked folder, a link out of the project):
it is written after every other file, so it changes what a run does only when a
removal or a legacy move would follow it, and only then does a plan list it.
`update` itself, which has to write it, lists it under `Failed:` and exits `1`.
`update --dry-run` and `--check` run the same link check and ask the file system
whether each write, removal and move would be allowed, so for a permission, a
path type or an immutable file they list the failure a run would meet and exit
`1` as the run does (the manifest only as above); a write that would fail also
makes them say the cleanup would be skipped. They still name what the run would
do to that file, so `--check` reports the same change as before beside the
failure, a Copilot cloud file `update` would write or, under
`cloudAgent: false`, remove included (the dry run keeps exit `0` for a cloud
file, which the run only warns about). What a plan cannot foresee, a run meets
as it comes: an ACL that denies replacing a file, or a file system that changes
during the run. When that is the manifest, the removals before it have been
made; the run lists the manifest under `Failed:`, says `Cleanup stopped`, and
makes no removal or legacy move that would have followed.

:::

::: tip Kept, edited files

Under delivery `skills` or `commands`, a cospec file of the surface you switched
away from that you had edited is kept, since cospec no longer generates it; so
is any edited file a newer cospec stops generating. The receipt lists it as kept
(nothing is written beside it, so there is no `.cospec-new`), `update --check`
does not count it as drift, and `cospec doctor` mentions it once at INFO. Delete
it by hand when you no longer need it. Whether a file counts as edited is
decided by
[the managed-file protocol](/reference/configuration#the-managed-file-protocol).

:::

## GitHub Copilot cloud agent (opt-in)

The `github-copilot` row writes Copilot's editor files. The GitHub-hosted
Copilot coding agent (github.com) reads two more files, and cospec writes them
only when you opt in:

- `.github/workflows/copilot-setup-steps.yml`, the setup workflow. Its job is
  named `copilot-setup-steps`, as GitHub requires; it installs
  `@aligned-team/cospec` and runs `cospec --version`. The install is unpinned so
  the file doesn't change on every release, since cospec already pins the
  OpenSpec it wraps.
- `.github/agents/cospec.agent.md`, a custom agent that walks the loop:
  `cospec new`, `cospec instructions`, `cospec validate --strict`,
  `cospec apply` (with the gate's exit codes) and `cospec archive`.

The agent file is `cospec.agent.md`, not `openspec.agent.md`. OpenSpec's own
files are never read, overwritten or removed by cospec, so both tools can live
in one repo.

### How init decides

`cospec init` uses the first of these that applies:

1. **A flag on this run.** `--copilot-cloud` writes the files;
   `--no-copilot-cloud` skips them and removes cospec's untouched copies. If
   both are given, the last one wins.
2. **`githubCopilot.cloudAgent` in `openspec/config.yaml`**, when it is a
   boolean. `true` writes; `false` removes, even with no flag and even when the
   files exist. The key is described in
   [the configuration reference](/reference/configuration#the-copilot-cloud-agent-key).
3. **Files already there.** When cospec's managed copies exist, from an earlier
   opt-in, init keeps them current.
4. **A y/N question**, default No, asked only when `github-copilot` is selected
   and init can prompt: no `--harness` or `--json`, and not in CI, with
   `OPEN_SPEC_INTERACTIVE=0`, or with a non-terminal stdin.
5. **Otherwise, skip.** Init prints
   `Skipped GitHub Copilot cloud files (opt-in). Enable with 'cospec init --copilot-cloud'.`
   and saves nothing.

The two flags act only when `github-copilot` is among the harnesses. Without it,
init prints
`--copilot-cloud/--no-copilot-cloud was ignored because the github-copilot tool was not selected.`
and writes nothing. Under `--json` that line goes to stderr, so stdout stays one
document.

A flag or an answered question is saved as `githubCopilot.cloudAgent` in
`openspec/config.yaml` (or `config.yml`, when only that exists; init never adds
a `config.yaml` beside it), after init has written the config. Comments and
other keys stay as they are. OpenSpec's own `init` reads the same key, so a repo
that uses both tools shares one decision. A skipped question (including Ctrl-D
at it), a flag left off and `update` save nothing.

### Removal and updates

- `cospec update` re-syncs the files on every run while the decision is on. An
  untouched file is rewritten when cospec's content changes.
- When `github-copilot` is no longer configured, or `cloudAgent` is `false`,
  update removes the untouched copies and says why:
  `Removed: <n> Copilot cloud agent file(s) (opted out of cloud files)` or
  `(github-copilot not configured)`.
- A file you edited since cospec wrote it is never removed. Update reports it:
  `Left <path> in place: edited since cospec wrote it (opted out of cloud files).`
  A file with no cospec provenance is never touched.
- When nothing is decided and you are at a terminal, update prints
  `GitHub Copilot cloud coding-agent files are available (opt-in). Enable with 'cospec init --copilot-cloud'.`
  It never prompts or saves a choice, and it doesn't print this on `--check` or
  `--json`.
- `cospec update --check` and `cospec doctor` report cloud-file drift like any
  other managed file.

### Files cospec does not own

If `.github/workflows/copilot-setup-steps.yml` already exists and isn't cospec's
(OpenSpec's own copy, say), init leaves it alone, writes cospec's version beside
it as `copilot-setup-steps.yml.cospec-new`, and asks you to add the cospec
install step to your file by hand. Copilot also reads a custom-agent profile
named `cospec.md`, which cospec treats as an alternate. If it exists, cospec
doesn't write `cospec.agent.md`, though it does remove its own untouched copy.
If `cospec.md` and an unmanaged `cospec.agent.md` both exist, init reports
`Conflicting Copilot agent profiles: preserve either .github/agents/cospec.md or .github/agents/cospec.agent.md`
in its `Failed:` block and exits 1, and `update` prints
`Warning: failed to sync Copilot cloud agent files: <message>` and goes on.

## Restart or reload per harness

Agent harnesses cache their command and skill lists at different points in their
lifecycle, so pick up newly generated files with:

- **Claude Code** — restart the session. `/cospec:*` commands are read at
  startup.
- **Codex** — start a new session; skills are loaded per session from
  `.agents/skills`, invoked as `$cospec-<skill>`.
- **OpenCode** — reload the project.
- **agents, Zed, Antigravity, Amp, GSD** — however the assistant reading
  `.agents/skills` reloads. Antigravity also prints the restart line for its
  commands.
- **MiniMax Code** — start a new session; its skills live in
  `~/.minimax/skills`.
- **Other restart rows** — restart the IDE when init prints
  `Restart your IDE to refresh commands.` (or `skills.`).

cospec ships no hooks, so there's no `[features] hooks` configuration to add
anywhere.

## Smoke checks

Confirm each harness actually picked up the generated files before relying on
it:

1. **Claude Code** — after restarting, `/cospec:propose` appears in the command
   list, and `Bash(cospec *)` is present in `.claude/settings.json`.
2. **Codex** — start a session and confirm the `cospec-*` skills from
   `.agents/skills` are listed; a read-only call like `cospec status` should run
   without an approval prompt, while `cospec archive` still prompts (that's
   intentional — see below).
3. **OpenCode** — after reloading, `/cospec-propose` runs and drives the
   proposal loop even with `.claude/` absent, since OpenCode's bodies are full
   rather than pointers to a skill file.
4. **`/cospec:verify`** — the dress-rehearsal command users specifically expect
   coming from opsx exists in every harness's command/skill list; run it against
   an in-flight change and confirm it walks the verification ledger and names
   the two hard archive gates before handing off to `archive`.

All enforcement lives in the `cospec` CLI itself, not in the harness layer, so a
partially loaded skill can't bypass a gate — worst case, an agent has to be told
to run the right command by hand. Codex's `cospec.rules` deliberately leaves
`cospec archive` outside the pre-approved set, since it mutates
`openspec/changes/` on disk — `bulk-archive` and `onboard` call the same
`cospec archive` command under the hood, so Codex prompts once per change
archived, not just once per workflow invocation.

## Coexisting with OpenSpec's own files

If a project previously ran plain `openspec init`, cospec's `init` detects
OpenSpec's own generated files (frontmatter `author: openspec`, or, for
OpenCode's description-only command files, one of the 12 ids the pinned dist
ever generates plus its `PROJECT_ROOT_GUARD` lead sentence and command reference
in the body) and lists them with a warning rather than silently leaving two
competing command sets in place. `cospec init` and `cospec update` never delete
one unasked, apart from the [legacy tool-root moves](#legacy-tool-roots), which
drop a legacy copy identical to the one already in the new root: pass
`--remove-opsx` (or `--yes`, for project files) to clean them up. That flag is
the whole consent; no question is asked, on a terminal or off one.

### What `--remove-opsx` removes and keeps

A file goes only when two independent keys both hold, checked again from the
file's own bytes right before it is deleted:

1. **Released path.** The file sits at a path an OpenSpec release wrote it to
   (the pinned OpenSpec lists 1130 of them), so a copy you made under another
   name is never deleted.
2. **Released bytes.** The file is, after OpenSpec's own normalisation (one
   leading BOM, CRLF line endings, and on the `generatedBy` line its version
   value, quoting and trailing blanks), exactly a file one of OpenSpec's
   releases generated, `0.12.0–1.17.0` (the `<range>` below). Any other edit
   keeps it, unless the edited bytes happen to be exactly another release's
   output (one release's file without the final newline another release wrote it
   with, say). Output of releases before 0.12.0 is not in the table, so it is
   kept as `edited`.

A pre-opsx command (`openspec-*.md`, or one under a directory such as
`.claude/commands/openspec/`) also needs OpenSpec's `<!-- OPENSPEC:START -->`
and `<!-- OPENSPEC:END -->` markers, which every command those releases wrote
carries. Everything else is judged the same way: skills and commands of every
tool, OpenCode's description-only commands, `openspec/AGENTS.md`, the Codex
global prompts (`$CODEX_HOME/prompts`, default `~/.codex/prompts`) and the
minimax-code skills under your home directory (the last two only for a selected
harness whose cospec skill replaces them this run).

Nothing is deleted for a file that fails either key. It is **kept**, and listed
under the reason that explains why, in both modes (with `--remove-opsx` the
header reads `Kept K …`, without it `Found K …; --remove-opsx keeps them`),
whenever it still carries what marks a file as OpenSpec's: its frontmatter
(`author: openspec`, or a `name: "OPSX: …"`), its project-root guard, the
`OPENSPEC` markers, or an OpenCode command's own shape (`openspec/AGENTS.md`:
the opening every release wrote it with); a root config block and a Codex global
prompt are always listed. An edited file that carries none of these is left
alone without a listing, as a file of your own would be: several OpenSpec
releases wrote commands whose text has none of them (OpenSpec 1.0.0's Codex
prompts, for one), so an edit of one is not told apart from your own file.

| Reason               | What it means                                                                                                         | What to do                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `edited`             | Its bytes differ from every file OpenSpec `<range>` generated (likely edited, or written by a release before 0.12.0). | Move what you want into a cospec skill, delete it |
| `unrecognized-path`  | Its bytes are OpenSpec output, but at a path no release wrote it to (likely a copy).                                  | Delete it by hand if you no longer need the copy  |
| `markers-share-line` | An `OPENSPEC` block's markers share a line with other text, so the block's extent is ambiguous.                       | Remove the block by hand                          |
| `not-replaced`       | A home-scoped file, and this run wrote no cospec skill to replace it (other projects may still use it).               | Select the harness, or delete it by hand          |
| `skills-kept`        | The `.agents/skills/.openspec-target` marker, whose `openspec-*` skill is itself kept above.                          | Goes with the skill when you delete it            |
| `changed-during-run` | The file changed, or became a link, between the scan and the delete.                                                  | Run `cospec init --remove-opsx` again             |
| `unreadable`         | cospec cannot read it (its permissions, say), so it cannot tell what it is; listed with the error.                    | Fix its permissions, run `cospec init` again      |
| `hard-linked`        | A root config file with a hard link under another name, which may be outside the project.                             | Remove the block by hand                          |
| `link-target`        | A legacy copy (under `.kimi/`, `.windsurf/`, `.codex/` or `.agent/`) that a link on its new path leads to.            | Replace the link with a copy, then delete it      |

No flag deletes a kept file, `--force` included: `init --force` and `update`
never touch a leftover (apart from the
[legacy tool-root moves](#legacy-tool-roots)), and a kept file is yours to
delete by hand. An edited `CLAUDE.md`, `AGENTS.md` or other root config file's
OpenSpec block is left byte-identical and listed; a block exactly as a release
wrote it is stripped and the file is kept, never deleted. Two names of one file
(`CLAUDE.md` a link to `AGENTS.md`) are stripped once and both reported
stripped. A root config file with a hard link under some other name, which may
be outside the project, is not stripped, since writing it in place changes every
name: it is kept as `hard-linked` (OpenSpec writes through it).

If every leftover is edited, `--remove-opsx` deletes nothing, prints no
`Removed` line and still exits `0`. The receipt's `Removed N` is the number of
files the run actually deleted. After the files go, the folders they sat in are
removed only when empty, never recursively (a folder that still holds a kept
file stays). A legacy tool folder itself (`.windsurf/`, `.agent/`, `.codex/` or
`.kimi/`) goes only when it is empty after a copy a
[legacy move](#legacy-tool-roots) kept there is deleted. Deleting any other
leftover under it, such as a pre-opsx command in `.windsurf/workflows/`, removes
only the file's own emptied folder; OpenSpec's cleanup also leaves `.windsurf/`
in place there.

What the leftover scan cannot read is never judged or removed, and the scan
never ends the run on a bare error. A leftover candidate that earlier cospec
releases never read (one of the newly covered paths below, a home skill folder
under one of OpenSpec's skill names) or listed by name only (a Codex global
prompt) is kept as `unreadable`, and the run still exits `0`. A file or folder
they did read is listed under `Failed:` instead (exit `1`), with or without the
flag, and `cospec doctor` reports it as an `unreadable-file` error: a skill or
command under a harness's own folders, the home skills folder or a skill file in
it, `openspec/AGENTS.md`, a root config file. When it is one of the files or
folders those releases stopped on (a skill or command file, a root config file
cospec cannot even look at, the home skills folder or a skill file in it), the
run removes nothing they never reached either, and says
`Leftover cleanup skipped`. On macOS, Bun cannot resolve a file or folder of
mode 000, which those releases took for one outside the project: such a folder
is passed over, and such a root config file or `openspec/AGENTS.md` is kept as
`unreadable`. Anything else the scan cannot read, cospec's own skill folders
among it, is no leftover and not listed.

Some reads come before the leftover scan, and they still end the run on a bare
error when they fail, as in earlier cospec releases:

- Harness detection, in `init`, `update` and `doctor`, reads OpenSpec's skills
  in a home skills folder such as `~/.minimax/skills`. One it cannot read ends
  the run (`cospec: EACCES: permission denied, open '…/SKILL.md'`, exit `1`)
  unless a cospec skill there is found first. The scan lists such a skill file
  as above only when the run gets that far.
- A [legacy tool-root move](#legacy-tool-roots) reads a legacy copy to compare
  it with the copy at the new path. One it cannot read ends `init` and `update`
  the same way.
- On Linux, `cospec doctor` lists the harness folders before its leftover check,
  so a folder there it cannot list ends `doctor` the same way.

Fix the permissions, then run the command again.

Leftover locations now cover every path an OpenSpec release wrote, including
ones cospec's own harness rows never write: `.kimi/skills/`, and
`.windsurf/skills/`, `.windsurf/workflows/` and `.windsurf/commands/opsx/`. A
copy a [legacy move](#legacy-tool-roots) kept in the old root (it differed from
the new one) is listed as a leftover too, and `--remove-opsx` deletes it when it
is unedited; the `Left N file(s) in .kimi/` line counts only copies still on
disk afterwards.

#### Deliberate differences in the legacy folders

cospec handles OpenSpec's files under `.kimi/`, `.windsurf/`, `.codex/` and
`.agent/` differently from OpenSpec in four ways, each on purpose:

- OpenSpec's `update` moves `.windsurf/` into `.devin/` and `.kimi/` into
  `.kimi-code/` and then regenerates its files over what it moved, while cospec
  never regenerates OpenSpec's files and keeps an edited one byte for byte,
  listed as `edited`.
- When the copy at the new path holds the same bytes but is a symbolic or hard
  link, OpenSpec drops the legacy copy, while cospec keeps it
  (`preserved-linked`).
- When a link on the new path (the file, a folder above it, or the tool root)
  leads back to the legacy copy, OpenSpec keeps the copy but rewrites it through
  the link with its current file, while cospec leaves its bytes alone and keeps
  it under `--remove-opsx` too (`link-target`).
- When its cleanup empties a legacy folder, OpenSpec removes some (`.agent/`)
  and leaves others (`.windsurf/`), while cospec removes one only when it
  deleted a copy a legacy move kept there.

A released command that carries none of the provenance a leftover scan used to
look for (OpenCode 1.x `.opencode/command/opsx-*.md`, or
`.codex/prompts/opsx-*.md`) is listed and removed under the same consent, as
long as it is exactly a released file at a released path. Invalid UTF-8 is never
released, so a file that is not valid UTF-8 is never removed (OpenSpec decodes
it leniently).

`cospec doctor` reads the same classification and writes nothing: the
`opsx-leftover` warning lists exactly what `--remove-opsx` would delete or
strip, and the `opsx-leftover-kept` warning lists what it would keep, with the
reason and the by-hand remedy. See [Commands](/reference/commands) for the
`--json` keys.

### Files that stay out of the scan

Files you authored yourself are never touched, including one at a lookalike
OpenCode path or id, or one whose own prose happens to mention the same upstream
command. An old pre-opsx command such as `.cursor/commands/openspec-*.md` counts
as OpenSpec's only when it carries OpenSpec's `<!-- OPENSPEC:START -->` markers,
so a same-named file without them is left alone. OpenSpec's own cleanup removes
such a file by name, markers or not, and removes an edited one too under its
forced cleanup; cospec requires the markers and an unedited file, for every
pre-opsx command path and not only for Cline's and Qwen Code's. The pre-opsx
`openspec/AGENTS.md` is listed and removed the same way, when it opens as the
instructions file OpenSpec's pre-opsx releases (0.2.0 through 0.23.0) wrote
whole to that path (they never wrapped it in the marker pair) and is a regular
file reached without a link at any component, so a linked `openspec/` is never
read for it; an edited copy that keeps the opening is listed as edited, and its
folder is never removed. The scan also never descends into a nested git worktree
checkout (such as one under `.claude/worktrees/`, or a scan directory that is
itself an embedded clone or a symlink into such a checkout) — that copy of the
project is cleaned up by its own `cospec init --remove-opsx` — and never follows
a symlinked scan root (a `.claude` or `.agents/skills` that is itself a symlink
to a directory outside the project) out of the project either; a directory
outside your project is never listed or deleted by `--remove-opsx`, however it's
reached.

### The released-output table

The set of released files is OpenSpec 1.17.0's own table of fingerprints, copied
into cospec as a generated module
(`apps/cli/src/harness/released-fingerprints.ts`) rather than computed at run
time. A new OpenSpec pin refreshes it with `mise run vendor:openspec`, and the
build fails until it is refreshed, so the range above only grows when cospec's
pin does. See
[How it relates to OpenSpec](/concepts/how-it-relates-to-openspec#cleaning-up-openspec-s-own-files)
for how this differs from OpenSpec's own cleanup, and for the version pin this
wrapping relies on.
