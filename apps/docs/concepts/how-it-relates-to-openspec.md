---
title: How cospec relates to OpenSpec
description:
  cospec is a drop-in replacement for OpenSpec, not a fork — the version pin,
  the reachability contract, and the three failure modes cospec closes.
---

# How cospec relates to OpenSpec

cospec is a wrapper, not a fork. It owns no spec-format logic that
[OpenSpec](https://github.com/Fission-AI/OpenSpec) already implements correctly
— it constrains, validates, and verifies the real OpenSpec binary, and closes a
handful of failure modes that make raw OpenSpec unsafe to hand to an agent.

If you already know OpenSpec, most of what you know still applies: the same
[concepts](https://github.com/Fission-AI/OpenSpec/blob/main/docs/concepts.md),
the same
[delta format](https://github.com/Fission-AI/OpenSpec/blob/main/docs/writing-specs.md),
the same
[glossary](https://github.com/Fission-AI/OpenSpec/blob/main/docs/glossary.md).
cospec adds typed schemas, a real gate, and a verified archive on top.

## The version pin

cospec accepts OpenSpec **`>=1.0.0 <2.0.0`** at runtime — that range is asserted
the first time cospec calls out to it in a process, and an out-of-range binary
is refused outright. cospec's own dev and CI pin one exact build inside that
range, **`1.17.0`**, which is the version its contract test suite runs against.
Those two numbers are meant to drift apart over time (the accepted range is
wide; the pin is narrow and load-bearing, and the floor is deliberately not
raised just because the pin moved) but never to fall out of sync with each other
— a version tripwire test fails first if they do.

To run against a binary outside the accepted range anyway, set
`COSPEC_ALLOW_OPENSPEC_DRIFT=1` (any other value does nothing). cospec then
skips the check that refuses an out-of-range binary before a wrapped call. The
refusal names this switch. `cospec doctor` still reports the version as an
`openspec-version` finding, `cospec version` still says it is out of range, and
the switch does not make an out-of-range binary safe to wrap.

A few cospec behaviors are explicitly **version-scoped** rather than uniform
across the whole accepted range, because upstream itself changed between 1.0.0
and the current pin:

- **The exit-0-on-abort failure mode is real only below 1.7.0.** From 1.7.0 on,
  an aborted `openspec archive` exits `1`. cospec's filesystem-verification
  discipline (below) doesn't relax because of this — the accepted floor is still
  `1.0.0`, where the old behavior is real, so success is still computed from
  what's actually on disk, with the exit code ANDed in as one term, never
  trusted alone.
- **The scenario-preservation defense is cospec's sole guard only below 1.8.0.**
  From 1.8.0 on, `openspec archive` ships its own overlapping scenario-loss
  check, making cospec's gate defence-in-depth rather than the only thing
  standing between an author and a silently thinned spec.
- **From 1.12.0, `openspec validate` dry-runs the archive merge and reports the
  result as INFO-level issues.** cospec relays these (deduped against its own
  `archive/*` findings so a single upstream precondition never doubles up as a
  second, cospec-native finding); an INFO never moves `valid` or the exit code.
- **From 1.13.0, `openspec archive` rewrites specs with a fence-aware blank-line
  collapse and treats `+`-bulleted scenario steps as real content** rather than
  refusing to merge them. cospec's post-merge filesystem verification and
  scenario-preservation check are unchanged by this — they re-verify whatever
  the merge actually produced, byte for byte.
- **From 1.13.1, `openspec archive` refuses four cases it previously merged
  silently or crashed on:** an unpaired `RENAMED` (a `FROM:` with no matching
  `TO:`, or vice versa); a `RENAMED` target or `ADDED` name that collides with a
  living requirement name in case or whitespace only; a delta file that carries
  delta section headers but isn't named `spec.md`; and a namespace folder
  mistaken for a change. cospec ports its own native ERROR for each of the first
  three (`deltas/unpaired-rename`, the widened `archive/added-exists`,
  `deltas/unread-file` — see [Validation rules](/reference/validation-rules)) so
  `cospec validate --strict` catches them before `cospec archive` ever
  delegates. The fourth, a namespace folder (`changes/mobile/refresh-token/`),
  cospec detects natively with a port of OpenSpec's own detector, matching a
  schema's `generates` globs as OpenSpec does (braces, ranges, extglobs,
  negation), so a change holding only its schema's outputs is never mistaken for
  a folder: `status` refuses it (`--change`) or reports it as a failure entry
  (`--all`), `list` marks its row `not a change`, and `validate` reports it as
  one `meta/nested-change` ERROR — each carrying OpenSpec's explanation
  verbatim.
- **1.13.1's change validator reports defects cospec's own rules already
  catch:** empty delta sections and a change with no parsed delta, skipped `###`
  headers, header-only and missing SHALL/MUST, a requirement with no scenario, a
  requirement one delta file both adds and removes, adds and modifies, or
  modifies and removes, duplicate ADDED, MODIFIED and REMOVED names, RENAMED
  pairs sharing a source or a target or landing on an ADDED name, a REMOVED of a
  RENAMED source, a MODIFIED of one, a requirement outside every delta section,
  and a delta with no delta section at all. On a cospec-typed change each
  delegated finding is deduped against its cospec twin (`archive/no-ops`,
  `deltas/skipped-header`, `archive/split-requirement`, `deltas/scenario-depth`,
  `deltas/requirement-shape`, `deltas/orphaned-requirement`,
  `deltas/header-present`, `archive/added-exists`, `archive/target-missing`,
  `archive/op-conflict`, `archive/new-spec-non-added`, `archive/target-invalid`)
  on the same file and the same name or header, at a native level no lower than
  the delegated one (a binary ERROR is never hidden behind a cospec WARNING),
  and cospec keeps its own severity where it is higher; a finding with no cospec
  twin is still relayed, and a legacy change relays all of them at OpenSpec's
  level. The pairing table is on
  [Validation rules](/reference/validation-rules).
- **OpenSpec's archive re-validates the spec it rebuilt, which its `validate`
  never does:** living content a delta never touches — a `### Notes` above the
  first requirement, a surviving requirement with no scenario, no `## Purpose`
  text — passes `openspec validate` and aborts `openspec archive`. cospec
  rebuilds the spec the same way and runs the same validation, so
  `archive/rebuilt-spec-invalid` refuses those changes at validate time instead.
- **From 1.14.0, an unknown `.openspec.yaml` key is a warning** and a key with a
  lowercase `x-` prefix is extension metadata. cospec reports the same keys as
  `change/unknown-metadata-key`, so `cospec validate --strict` fails on them as
  `openspec validate --strict` does, and it stamps its own schema version as
  `x-cospec-schema-version` so bare OpenSpec never flags a cospec change (see
  [Schema versioning](/concepts/types-and-artifacts#schema-versioning-and-grandfathering)).
- **From 1.14.1, a `## Workflow follow-up` section in `tasks.md` is not tracked
  and a requirement over 500 characters is a strict-mode warning.** cospec's
  task parser and its `specs/requirement-too-long` rule follow suit, so
  `cospec apply`, `cospec archive` and the delegated archive reach the same
  verdict (see [Validation rules](/reference/validation-rules)).
- **From 1.16.0, `openspec validate` warns on a scenario with no trigger or no
  outcome step.** cospec has no rule of its own for it and relays the binary's
  warning, which only 1.16.0 or newer emits (see
  [Scenario steps](/reference/validation-rules#scenario-steps-relayed)).

## cospec is an opinionated implementation of OpenSpec

cospec spawns OpenSpec; it never imports it — functionally a drop-in
replacement, with compatibility upheld. Three rules keep the boundary solid:

- **Resolved by path, never `$PATH`.** cospec looks for a project-local install
  first, falls back to an embedded copy bundled into the compiled binary, and
  always spawns by resolved path with a fixed working directory — never whatever
  happens to be on your shell's `$PATH`. The project-local install is looked for
  in the directory containing the cospec executable and in the directory you run
  cospec from (and its parents), so a project that installed
  `@fission-ai/openspec` itself gets that copy, by design; it is the one thing
  in the invocation directory that chooses what cospec runs (see
  [The process environment](/reference/configuration#the-process-environment)
  for everything else, which chooses nothing). Without one, you get the same
  OpenSpec behavior regardless of what else is installed on the machine.
- **Version-asserted before every session.** See the pin above — cospec refuses
  to drive a binary outside the accepted range rather than silently behaving
  unpredictably against it.
- **Lists come out in OpenSpec's order.** cospec runs OpenSpec with its own
  runtime, not Node, and the two list a directory differently: Node returns the
  entries sorted by name on macOS and Linux, cospec's runtime in whatever order
  the filesystem keeps them. So every OpenSpec call runs behind a small preload
  that sorts each directory listing the way Node does, and every list OpenSpec
  prints — the available changes an `instructions` refusal names, specs, schemas
  — comes out in the order OpenSpec itself prints it. On Windows, where Node
  does not sort either, nothing changes. cospec keeps the preload in its cache,
  beside the one described in
  [Configuration](/reference/configuration#machine-global-openspec-config).

On top of that wrapped binary, cospec adds:

- **Typed schemas** — eleven schemas, one per conventional-commit type, each
  with its own required/optional/forbidden artifact matrix instead of one
  generic workflow. See [Types and artifacts](/concepts/types-and-artifacts).
- **Real validation** — stable, greppable rule IDs as a superset of the OpenSpec
  checks that actually apply to your change.
- **A gated `apply`** — a deterministic exit code an agent can't rationalize
  past. See [Apply and archive](/concepts/apply-and-archive).
- **A verified `archive`** — filesystem verification that catches the
  silent-abort failure mode below, plus a scenario-preservation check.
- **A verification ledger** — a machine-parsed acceptance-evidence artifact that
  archive gates on. See [Verification](/concepts/verification).

None of this touches how OpenSpec itself parses or merges specs — for that,
OpenSpec's own
[commands reference](https://github.com/Fission-AI/OpenSpec/blob/main/docs/commands.md)
and
[getting-started guide](https://github.com/Fission-AI/OpenSpec/blob/main/docs/getting-started.md)
are the source of truth, and cospec links out to them rather than restating
them.

cospec is also **store-aware**: the same typed workflow — schemas, the gate, the
verified archive, the blocking-changes ledger — runs identically against a
registered OpenSpec store as it does against the local repo, via a `--store`
flag. Store lifecycle itself is now a first-class cospec command too —
`cospec store setup|register|unregister|remove|list|doctor`, plus
`cospec context` and `cospec workset` — each a disciplined wrap or passthrough
rather than a bare `openspec` call. See [Stores](/concepts/stores) for the
mechanics and the full split of what each CLI owns.

Every OpenSpec capability has a cospec counterpart — a passthrough, a mirror, or
an improved version — so any OpenSpec user can switch with zero regressions: the
change lifecycle, `store`/`context`/`workset`, `show`/`view`/`schemas`/`schema`/
`templates`, `list --archived`/`--all`, `version`, `install`, the machine-global
`config` (`cospec config <sub>`), native shell `completion`, and `feedback`.
`init` and `update` (`--dry-run` included) stay cospec-native by design —
passing them through would write the opsx files cospec's own leftover scan flags
— so there is never a reason to call bare `openspec`. See
[Configuration](/reference/configuration#machine-global-openspec-config) for
`config`, and [Installation](/guide/installation#shell-completion) for
`completion`, and [Commands](/reference/commands) for `install`, which installs
cospec's own standalone binary rather than OpenSpec's.

Where cospec owns the facts, its counterpart reports more than upstream's:
`view` is a native dashboard that adds each change's gate state,
verification-ledger progress and archive readiness; `version` reports cospec and
the wrapped OpenSpec (embedded or package) in one document; each
`list --archived` row carries its commit type and archive date; and each
`update --dry-run` entry names its harness row and the reason. See
[Commands](/reference/commands) for each.

<script setup>
import { data as parity } from '../.vitepress/parity.data.ts'
</script>

## Upstream spellings cospec also accepts

Some of OpenSpec's own spellings differ from cospec's canonical ones —
`openspec init --tools`, the hidden `experimental` alias of `init`,
`new change <name>`, `completion generate [shell]`. cospec accepts each verbatim
(so an existing `openspec` invocation keeps working after you swap in `cospec`)
beside its own canonical spelling, and marks the pairing in the command table so
the reachability test can never let one drift out of sync with the other:

<ul>
  <li v-for="a in parity.aliases" :key="a.surface">
    <code>{{ a.surface }}</code> — same as <code>{{ a.cospec }}</code>
  </li>
</ul>

One upstream flag the gate declines: `openspec instructions apply --change <id>`
accepts `--schema <name>` and answers from that schema's apply requirements,
while `cospec instructions apply --change <id>` is the gate, which enforces the
change's own. cospec refuses `--schema` there before the gate runs rather than
print a verdict and a payload that disagree — see
[Commands](/reference/commands). `cospec status --schema <name>`, by contrast,
takes OpenSpec's own meaning: a schema override for every change it reports, not
a filter.

## The OpenSpec 2.0 notice

OpenSpec 1.17.0's `update` ends by announcing that its generated command files
are deprecated and go away in OpenSpec 2.0 (its skills stay). cospec prints no
such notice: it never runs upstream's `update`, and the announcement is about
OpenSpec's own `/opsx` command files, which cospec does not generate. cospec's
`/cospec:*` commands are its own and are unaffected. Nothing changes for the
version range either: cospec accepts OpenSpec `>=1.0.0 <2.0.0`. To install
skills only, run `cospec config set delivery skills && cospec update`; the
[delivery key](/reference/configuration#installed-workflows-and-delivery) owns
the details. See
[OpenSpec's tracking issue](https://github.com/Fission-AI/OpenSpec/issues/2022).
It is recorded as a named exception below.

## Shell detection

`cospec completion` picks a shell when you name none. Two differences from
OpenSpec 1.17.0 matter here:

- On Windows with `$SHELL` unset, OpenSpec takes any set `PSModulePath` for
  PowerShell. Windows sets it for cmd.exe too, so OpenSpec's completion install
  edits a PowerShell profile from there. cospec requires a per-user module
  folder.
- Off Windows, OpenSpec asks the parent process for its name before it reads
  `$SHELL`. cospec reads the environment only and starts no process.

[Installation](/guide/installation#shell-completion) owns cospec's rule and its
limits.

## The update check

`cospec version --check` is cospec's own check, not a port of OpenSpec's. It
asks the npm registry for the latest `@aligned-team/cospec` on every install
type, and the update-check opt-out turns it off (see
[Installation](/guide/installation#opt-out-switches), which owns the switch
rules). OpenSpec 1.16.1 changed its own check in two ways, and cospec ports
neither, because both describe OpenSpec's updater:

- An explicit `openspec version --check` no longer honours the telemetry
  opt-outs or CI detection. cospec's check never read either, so neither stops
  it (the opt-out switch and a registry URL that is not https still do).
- The OpenSpec standalone binary now looks for its update in GitHub releases,
  not on npm. cospec asks the registry for every install type, the standalone
  binary included.

## Cleaning up OpenSpec's own files

OpenSpec 1.17.0 deletes the files its earlier releases generated, but only the
ones that are byte-for-byte what a release wrote, judged against a table of
fingerprints it ships. cospec uses the same evidence, copied from the pinned
package into a generated module that `mise run vendor:openspec` refreshes on
each pin bump, with the same normalisation (one BOM, CRLF, the `generatedBy`
stamp). It applies it more conservatively, because cospec never cleans up
unasked. The rule itself, and what is kept and why, is on
[Harness setup](/guide/harness-setup#what-remove-opsx-removes-and-keeps); the
differences from OpenSpec's cleanup are:

- **Consent.** `cospec init` and `cospec update` never delete an OpenSpec file,
  apart from the
  [legacy tool-root moves](/guide/harness-setup#legacy-tool-roots), which drop a
  legacy copy identical to the one already in the new root.
  `cospec init --remove-opsx` does, and asks no question; OpenSpec's `update`
  cleans up on its own, and its `--force` or a yes overrides its own checks.
- **Per file, not all or nothing.** OpenSpec's unasked cleanup leaves everything
  when one file is edited. cospec removes each unedited file and keeps each
  edited one, and no flag deletes an edited file, `--force` included.
- **No regenerating over an edit.** Off a terminal, OpenSpec's `update` moves
  its `.windsurf/` and `.kimi/` files into `.devin/` and `.kimi-code/` when no
  copy is there yet, then regenerates them, so an edit to one of them is lost.
  cospec never regenerates OpenSpec's files: an edited one stays, byte for byte,
  and is listed as `edited`.
- **Links at the new path.** When the copy at a legacy file's new path holds the
  same bytes but is a link, OpenSpec drops the legacy copy; cospec keeps it and
  says the copy in the new folder is a link (`preserved-linked`). A legacy copy
  that a link on its new path leads back to (the file, a folder above it, or the
  tool root) is kept under `--remove-opsx` too (`link-target`), byte for byte,
  where OpenSpec rewrites it through the link.
- **A released path is required.** An unedited copy under another name is kept
  as `unrecognized-path`.
- **Pre-opsx commands need their markers.** OpenSpec checks the
  `<!-- OPENSPEC:START -->` pair only for directory-scoped legacy command paths
  and removes a file at an exact legacy name (Cline's and Qwen Code's
  `openspec-proposal.md`, `openspec-apply.md`, `openspec-archive.md`, among
  others) without it, markers or not, under its forced cleanup. cospec requires
  the markers and an unedited file at every pre-opsx command path.
- **No sweep preconditions.** OpenSpec's all-or-nothing rule and its checks that
  the replacement exists first are not ported; cospec's consent and per-file
  rule stand in for them.
- **Old-release legacy copies.** A copy a legacy-root move kept under any
  [legacy tool root](/guide/harness-setup#legacy-tool-roots) (`.agent/`,
  `.codex/`, `.kimi/` or `.windsurf/`) is a leftover, deleted only under
  `--remove-opsx`, where OpenSpec drops an unedited one on its own. When every
  copy the receipt's `Left N file(s) in <legacy root>/` line counts is unedited
  and one the leftover scan lists as removable, the line says they are unedited
  files from an older OpenSpec release and that `cospec init --remove-opsx`
  deletes them, instead of asking you to compare them by hand.
- **Strict UTF-8.** A file that is not valid UTF-8 is never recognised as
  released, where OpenSpec decodes it leniently.
- **Hard links.** OpenSpec strips a root config file's block in place, which
  changes the file under every hard link it has; cospec keeps a file with a hard
  link under another name, which may be outside the project, and lists it as
  `hard-linked`.
- **One file under two names.** Under delivery `commands`, OpenSpec removes the
  skills of a tool that writes commands, and when that tool's skills folder is a
  link to the shared `.agents/skills`, that removes the skills it has just
  reported up to date for Codex. cospec never removes a file that is one it
  generated in the same run under another name
  ([Writes that fail or leave the project](/guide/harness-setup#writes-that-fail-or-leave-the-project)).

## Named exceptions

"Every capability has a counterpart" is a checked claim, not a promise: a
[reachability contract test](https://github.com/aligned-team/cospec/blob/main/apps/cli/test/contract/reachability.test.ts)
walks every command, flag, tool id and workflow the pinned OpenSpec binary
exposes and fails the build the moment one stops resolving to a cospec surface.
Two kinds of entry resolve to a named exception instead of a command:

<ul>
  <li v-for="e in parity.exceptions" :key="e.surface">
    <code>{{ e.surface }}</code> — {{ e.reason }}
  </li>
  <li v-for="d in parity.deprecated" :key="d.surface">
    <code>{{ d.surface }}</code> — {{ d.note }} upstream; cospec never had
    partial coverage of it and doesn't add one now.
  </li>
</ul>

<div v-if="parity.pending.length">

<h3 id="still-being-implemented">Still being implemented</h3>

<p>
Reachable in principle, not yet reachable from cospec — each is owed to a
named change:
</p>

<ul>
  <li v-for="p in parity.pending" :key="p.surface">
    <code>{{ p.surface }}</code> — tracked by <code>{{ p.owner }}</code>
  </li>
</ul>

</div>

### Where OpenSpec's own wording still reaches you

cospec prints each remedy OpenSpec gives as the cospec command of the same
shape, so the next step you read names `cospec`. The one place it can't is a
live terminal-handover session — `cospec config profile` with no preset, and
`cospec workset open`, on a terminal (see
[Configuration](/reference/configuration#machine-global-openspec-config)) —
where OpenSpec itself drives the terminal cospec handed over and nothing is
relayed: `config profile`'s menu path (its drift warning, its apply guidance,
its other-projects line, and the output of the `update` it runs), and
`workset open` when the workset's tool can't be found or launched (its
install-or-rerun and alternative-tool lines). `config edit` and
`config reset --all` print none. That is wording cospec can't respell, not a
capability it lacks, so it is no named exception: the contract suite lists each
such line of the pinned OpenSpec with the session that prints it
([`remedy-sources.ts`](https://github.com/aligned-team/cospec/blob/main/apps/cli/test/contract/support/remedy-sources.ts)),
and a pin that adds one fails the build until it is classified.

## Three failure modes cospec defends against

Raw OpenSpec has a few behaviors that are easy to miss in a terminal but
dangerous when an agent — not a human — is reading the exit code.

**1. It can exit 0 having done nothing.** When an archive can't actually merge —
say a delta targets a requirement that no longer exists — OpenSpec prints an
abort notice and exits `0` anyway. An agent that trusts the exit code alone
would report success on a change that never moved. cospec's archive checks the
filesystem directly (the change directory must actually be gone, a dated archive
entry must actually exist) and refuses to call it done until it verifies that.

**2. It can quietly thin a spec.** A modified requirement that drops acceptance
scenarios merges cleanly with no complaint — the spec loses coverage and nothing
in the output says so. cospec re-parses each delta against the current spec at
archive time and refuses the merge unless every scenario that disappears is
either explicitly marked removed or accounted for by a `REMOVED` operation.

**3. It can leave a change half-verified.** OpenSpec has no concept of
acceptance evidence — nothing stops a change from being archived before anyone
confirmed the behavior it claims to add. cospec's verification ledger requires
every tracked behavior to resolve to evidence or an explicit, on-the-record
deferral before archive will proceed.

::: tip We eat our own dogfood

cospec self-hosts — this repo's own `openspec/` tree is managed by cospec, using
the same schemas, gates, and archive verifier documented here.

:::

## See also

- [OpenSpec docs index](https://github.com/Fission-AI/OpenSpec/tree/main/docs)
- [OpenSpec concepts](https://github.com/Fission-AI/OpenSpec/blob/main/docs/concepts.md)
- [Writing specs](https://github.com/Fission-AI/OpenSpec/blob/main/docs/writing-specs.md)
- [Glossary](https://github.com/Fission-AI/OpenSpec/blob/main/docs/glossary.md)
- [Commands reference](https://github.com/Fission-AI/OpenSpec/blob/main/docs/commands.md)
- [Getting started](https://github.com/Fission-AI/OpenSpec/blob/main/docs/getting-started.md)
- [Team workflow](https://github.com/Fission-AI/OpenSpec/blob/main/docs/team-workflow.md)
- [Types and artifacts](/concepts/types-and-artifacts)
- [Apply and archive](/concepts/apply-and-archive)
- [Verification](/concepts/verification)
- [Stores](/concepts/stores)
