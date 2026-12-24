---
title: Stores
description:
  What an OpenSpec store is, how cospec resolves its operating root, and the
  split between what cospec owns and what OpenSpec owns.
---

# Stores

An OpenSpec **store** is a standalone, registered planning repo: its own
`openspec/` tree of specs and changes, versioned and shared over git like any
repo. Stores exist for cross-repo work — one plan that several code repos
implement against, or requirements one team owns and others consume.

cospec is **store-aware**: every change-lifecycle command takes a `--store <id>`
global flag and runs its full typed workflow — schemas, the `apply` gate, the
verified `archive`, the blocking-changes ledger — against that store instead of
the local repo. Nothing about the workflow changes; only the operating root
does.

```sh
cospec new feat cross-repo-epic --store platform     # authored in the store
cospec validate cross-repo-epic --store platform --strict
cospec apply cross-repo-epic --store platform        # the gate, over the store
cospec archive cross-repo-epic --store platform      # verified move, in the store
cospec status --store platform                        # list/status against the store
```

## What cospec owns vs. what OpenSpec owns

cospec wraps OpenSpec; it does not reimplement the store registry or its
resolution semantics. But every store-management, cross-repo-context, and
workset surface is a **first-class cospec command** — you never have to drop out
to bare `openspec` for an everyday operation:

- **cospec** owns everything a user runs:
  - the change lifecycle — `new`, `validate`, `apply`, `archive`, `status`,
    `list`, `instructions`, `sync-blockers`, `migrate` — each with `--store`;
  - the store lifecycle — `cospec store setup|register|unregister|remove|list`
    (`ls`)`|doctor`, which verifies each mutation on disk rather than trusting
    the wrapped exit code, and, on a successful `setup`/`register`, **auto-runs
    `cospec init <root> --harness none`** so a new or newly-registered store
    gets cospec's eleven typed schemas in the same command (opt out with
    `--no-cospec-init`);
  - the read-only cross-repo brief — `cospec context` (with `--json` and
    `--code-workspace`/`--force`);
  - personal working views — `cospec workset create|list|remove|open`.
- **OpenSpec** still owns the underlying machine registry, the on-disk store
  format, and the `references:` config key (upstream specs surfaced into a code
  repo's instructions). cospec spawns the pinned binary for all of it, under the
  same
  [disciplined-passthrough](/reference/commands#read-only-and-personal-commands)
  rigor as every other wrapped call; nothing about the registry format itself is
  reimplemented.

`store`, `context`, and `workset` carry no cospec gate — they're read-only or
personal, not change-lifecycle steps — but they still get wrapped-call rigor
(declared exit codes, a stdout deny-list, an observable post-condition) and,
where the root is store-backed, the same `--store` threading as everything else.

## Setup

Creating a store is a single command — `cospec store setup` registers the root
**and** stamps it with cospec's typed schemas in one step:

```sh
# Create + register the store, and give it cospec's typed schemas in one go.
# (Auto-runs `cospec init <root> --harness none` on success — a store is
# planning-only, so no harness. Pass --no-cospec-init to skip that step.)
cospec store setup platform --path ./platform-store --remote git@github.com:acme/platform-store.git

# Work the store from anywhere by id.
cospec new feat some-epic --store platform
```

To adopt an already-existing OpenSpec root instead of creating one,
`cospec store register <path>` registers it and runs the same auto
`cospec init`. `cospec store ls` lists the registered stores,
`cospec store doctor [id]` reports per-store health (git facts, metadata, root
completeness — folded automatically into plain `cospec doctor` too, see below),
and `cospec store unregister`/`remove` inherit OpenSpec's confirmation contract
(`unregister` forgets the registry entry and leaves files on disk; `remove` also
deletes the folder).

A code repo can also point at a store by default instead of passing `--store`
every time, via its own `openspec/config.yaml`:

```yaml
schema: feat
store: platform # cospec + openspec resolve commands against this store
references:
  - platform # read-only upstream specs surfaced in instructions
```

The full key reference for `openspec/config.yaml` lives on
[Configuration](/reference/configuration).

## Resolution order

Each command resolves exactly one operating root — a qualifying-ancestor walk
ported from OpenSpec's own resolver, so cospec and bare `openspec` agree on
which root a command targets from any directory:

1. an explicit `--store <id>` flag selects that store outright;
2. else cospec walks upward from the canonical current directory looking for the
   nearest `openspec/` that qualifies: either a **planning shape**
   (`openspec/specs/` or `openspec/changes/` existing as a directory, not a
   store checkout's own metadata) or, failing that, a config file
   (`openspec/config.yaml`, else `openspec/config.yml`). A bare `openspec/` with
   neither is skipped and the walk keeps going upward — this is what stops a
   `~/openspec/<id>` store layout from making your home directory a phantom
   root;
3. at the qualifying ancestor, a **planning root always wins**. A `store:`
   pointer sitting inside a real planning root is ignored — with a one-time
   stderr warning naming the config file and the ignored id (except on
   `templates` and `schema`, below) — because a real root is never redirected
   out from under itself. Only a **config-only** `openspec/` (a config file with
   no planning shape) follows its `store:` pointer;
4. else, once the walk finds no qualifying ancestor at all, the machine-global
   `defaultStore` is consulted as the last fallback. cospec reads it as
   `openspec` does, from the global config file `cospec config path` names: the
   JSON value exactly as written, so `" beta "`, `"beta\n"` or `["beta"]` fail
   the same way they fail there. An empty string, `false`, a root that isn't an
   object, and a config file that can't be read or parsed at all (a directory,
   no read permission, not JSON) count as unset, as they do for `openspec`; a
   file that isn't JSON also prints `openspec`'s own
   `Warning: Invalid JSON in <path>, using defaults` on stderr, once (except on
   `templates` and `schema`, below);
5. else, with any stores registered, cospec hard-errors
   (`no_root_with_registered_stores`) rather than silently falling back to an
   empty cwd. If the repository's `origin` name, kebab-cased, is a registered
   store id, the error names that store and the two ways to use it:
   `--store <id>`, or a `store: <id>` line in `openspec/config.yaml`. Otherwise
   it lists the registered ids. The suggestion never selects: a repository name
   is not enough to redirect a command's writes, so the command still fails.
   cospec reads `origin` with git only on this failure path, ignoring the
   `GIT_DIR`-style variables a git hook exports so it reads the current
   directory's repository. The probe is bounded at 15 seconds and 16 MiB of
   output; a probe that hits either bound gives no suggestion and prints one
   `OpenSpecGitProbeWarning` line on stderr (its prefix is your runtime's) where
   OpenSpec's own reaches it: with `--json` on every command, and in text mode
   on `context` and `doctor` only (every other command's text-mode failure ends
   the process before the warning is delivered, so `cospec list` prints none, as
   `openspec list` prints none). Any other git failure, such as no git, no
   repository, no `origin`, a git that crashes or one that cannot be started at
   all, just means no suggestion and prints nothing. The probe's `git` runs in
   the probed directory, with the environment of the shell that started cospec
   (a `.env` in the invocation directory is not part of it) and the `PWD` a
   shell's `cd` would give OpenSpec: unchanged without `--cwd`, and
   `--cwd <path>`'s path as given (a link is not resolved, so a git
   `includeIf "gitdir:<link>/"` rule matches as it does for
   `cd <link> && openspec`). A relative, empty or `.` entry on `PATH` names that
   directory's own `git`, as it does for OpenSpec run from there, so `--cwd`
   never runs the invocation directory's `git`, nor a file that a wrapper or
   `#!/usr/bin/env` shebang finds there. A command whose arguments OpenSpec
   refuses (`cospec schemas --bogus`) is refused before any probe, so it makes
   no `git` call, and neither does shell completion (a Tab press) or
   `cospec new <type> <invalid-slug>`: cospec runs `git` exactly where OpenSpec
   does. With none registered, the cwd is an **implicit** root and each
   command's own missing-`openspec/` check reports it from there.

`references:` is read-only context, never a root override at any step above — it
does not change where a change is created or gated.

### `cospec init` in a project that points to a store

A project points to a store when its `openspec/` has a config file with a
`store:` line and no `specs/` or `changes/` directory. What `cospec init` does
there depends on where you run it, or on the path you give it:

- **At the project's root**, it installs the harness files and copies the typed
  schemas into `openspec/schemas/`. It writes the gate files under the
  [same rule as anywhere](/guide/installation#scaffolding-a-project): with
  `--gate`, or when the project has already adopted the gate. It leaves the
  config file as it is, so it saves no
  [Copilot cloud choice](/guide/harness-setup#how-init-decides), and creates no
  `openspec/specs/` or `openspec/changes/`. The store must resolve first: an
  unregistered or empty id fails with the same message and `Fix:` line as any
  other [selection error](#errors). `--language` is refused, since the context
  belongs in the store's own config.
- **Below the root**, it refuses
  (`This repo's planning is externalized to store '<id>' …`) and says to run it
  from the root. `init` goes by the nearest `openspec/` at or above the target,
  so a subproject with its own `openspec/` is judged by that one instead.
- **With a config file that is not valid YAML, or a `store:` value that is not a
  string**, it refuses in either place
  (`The store declaration in <path> is invalid …`).

Each of these refusals exits `1` before anything is written or moved. They are
text on stderr, even with `--json`.

Changes are still created in the store with the store's schemas, so the store
needs its own `cospec init` (`cospec store setup` and `register` run it). To
turn the project into a local root instead, remove the `store:` line and run
`cospec init` again. In a project that has its own `openspec/specs/` or
`openspec/changes/`, the `store:` line is ignored and `init` runs as usual.

### Store verification

Every store selection above — by `--store`, by a `store:` pointer, or by
`defaultStore` — is verified on disk before it is used, not trusted from the
registry listing. cospec reads the store's own `.openspec-store/store.yaml` and
confirms it exists, parses, and names the same id the registry has
(`store_identity_mismatch` if it's missing or names a different id;
`invalid_store_metadata` if the file itself won't parse), then checks the
store's root is a healthy OpenSpec tree — `openspec/` exists, a config file
exists, and none of `specs/`, `changes/`, `changes/archive/` exists as something
other than a directory (`unhealthy_store_root` otherwise, naming each problem it
found).

A store selected this way is announced on stderr, before the command's own
output, on every human-mode invocation that resolves to a store — by `--store`,
a `store:` pointer, or `defaultStore` — except `templates` and `schema`
([below](#templates-and-schema-reach-every-root-by-working-directory)):

```
Using OpenSpec root: <id> (<path>)
```

It is the same line bare `openspec` prints, and it prints exactly once per
command even when a relayed wrapped call prints it too. It is printed as soon as
the store is selected, so it still appears when the command then fails. It is
never printed under `--json`, and never for a local or implicit root. Scripts
that read cospec's stderr for a store-backed root should expect this line, or
pass `--json`.

### Errors

A resolution failure exits `1` with a message and, where there is something to
suggest, a `Fix:` line (both name `cospec`, never `openspec`) — the same as any
other unhandled failure; see the tip below for how this differs from a gate
result. Under `--json` the same failure is one document on stdout and nothing on
stderr (apart from the one `OpenSpecGitProbeWarning` line a probe that hits its
bounds prints, step 5 above, which also appears in text mode on `context` and
`doctor` only), the diagnostic in OpenSpec's `status` envelope (no `fix` key
when there is nothing to suggest):

```json
{
  "status": [
    {
      "severity": "error",
      "code": "invalid_store_id",
      "message": "Store id must not be empty",
      "target": "store.id",
      "fix": "Use kebab-case with lowercase letters, numbers, and single hyphen separators."
    }
  ]
}
```

Two commands differ. `cospec init` prints its refusals as text on stderr, with
or without `--json` ([above](#cospec-init-in-a-project-that-points-to-a-store)),
and `cospec doctor --json` reports the failure as a finding in its own document.

`cospec context --json` and `cospec schemas --json` put their command's empty
payload ahead of `status`, exactly as OpenSpec does (`"root": null`,
`"members": []` for `context`; `"schemas": []`, `"root": null` for `schemas`).
`cospec list --json` does the same (`"changes": []`, `"root": null`), while
`show`, `status` and `instructions` print the envelope alone, as OpenSpec does.

| code                             | when                                                                        |
| -------------------------------- | --------------------------------------------------------------------------- |
| `invalid_store_pointer`          | a `store:` value that isn't parseable YAML, or isn't a single id string     |
| `invalid_store_id`               | a followed pointer, `--store` or `defaultStore` is an empty or malformed id |
| `unknown_store`                  | a `--store`, pointer, or `defaultStore` id that isn't registered            |
| `no_registered_stores`           | the same, on a machine with no stores registered at all                     |
| `no_root_with_registered_stores` | no root, no `defaultStore`, stores registered (names an `origin` match)     |
| `store_identity_mismatch`        | a selected store's metadata is missing, or names a different id             |
| `invalid_store_metadata`         | a selected store's `.openspec-store/store.yaml` doesn't parse               |
| `unhealthy_store_root`           | a selected store's OpenSpec tree is incomplete or damaged                   |
| `invalid_store_registry`         | the machine's store registry file doesn't parse as a registry               |
| `directory_not_found`            | `--cwd` names a path that is not an existing directory                      |

`directory_not_found` is cospec's own (OpenSpec has no `--cwd`): it is checked
before anything else, prints `cospec: directory not found: <path>` with no
`Fix:` line, and never resolves an ancestor of the missing path.

A pointer or `defaultStore` failure is prefixed with its origin —
`Declared in <config path>: ` or `Global defaultStore '<id>': ` — so the message
names where the bad id came from, not just that it's bad.

A file cospec can't read at all isn't a selection error either — the store
registry, or a selected store's `.openspec-store/store.yaml` or `openspec/`
tree, when it is (for example) a directory where a file belongs or has no read
permission. The command fails with the operating system's message, as `openspec`
prints it — for instance
`cospec: EACCES: permission denied, open '<registry path>'` or
`cospec: EISDIR: illegal operation on a directory, read` (a failed `read` names
no path, unlike `open` and `stat`) — with no origin prefix and no `Fix:` line,
exit 1, and under `--json` that message is the one `status` entry. A `store:`
pointer file that can't be read fails like one that isn't YAML
(`invalid_store_pointer`), and an `openspec/` directory the walk can't look
inside is not a root, as in `openspec`.

An unregistered `--store` id fails loudly rather than silently falling back to
the local repo, so a typo can never write a change to the wrong place:

```
cospec: unknown store 'bogus-id' — register it with 'cospec store register <path>' or check 'cospec store ls'. Registered stores: platform
Fix: Pass a registered store id, or run cospec store list.
```

::: tip Not a gate result

This is a usage/resolution error, not a blocked gate — it exits `1`, the same
code as any other unhandled failure, not the `2` `apply`/`archive` use for a
blocked change. Don't script against it as if it were a gate outcome; see
[Apply and archive](/concepts/apply-and-archive) for the codes that are.

:::

### `templates` and `schema` reach every root by working directory

`cospec templates` and `cospec schema which|validate|fork|init` spawn the
wrapped call inside the resolved root itself, rather than the invocation
directory, since every `schema` subcommand (and `templates`) rejects `--store`
on the wrapped binary. This is a deliberate **superset** of `openspec`, which
reads its own `process.cwd()` for these two commands: run from a subdirectory,
`openspec templates --schema feat` can't see the project's `feat` schema, and
`openspec schema fork`/`init` would create a stray `openspec/` in the
subdirectory instead of writing into the project. `cospec` resolves the
enclosing root first and spawns there, so the same commands work from anywhere
under the project.

These two commands never fail on root selection alone, since `openspec` never
selects a root for them. When selection fails and you passed no `--store` — no
qualifying root with stores registered, a malformed or unregistered `store:`
pointer, a stale or broken `defaultStore`, or a store registry or selected store
that can't be read — cospec runs them in your working directory, with the same
output, exit code and files written as `openspec` there.

`openspec` never selects a root for these two commands, so it prints none of the
lines root selection prints elsewhere, and neither does cospec: no
ignored-pointer warning on a planning root with a `store:` pointer, no
`Using OpenSpec root: …` banner on a store-selected root (even with `--store`),
and no `Warning: Invalid JSON …` line for a global config that isn't JSON. Their
stderr is `openspec`'s alone. Every other command that selects a root prints
each of those lines once, as `openspec` does. With an explicit `--store` the
selection error stands (the Errors table above), since `openspec` has no
`--store` on these commands to fall back to.

### `--store` on the wrapped call

Every wrapped call other than `templates`/`schema` (which never take it)
receives `--store <id>` only when you passed `--store` explicitly. A root
selected through a `store:` pointer or `defaultStore` spawns the wrapped call in
your own working directory instead, letting the binary re-derive the same root
itself from the same pointer or global config — so relayed JSON (`show --json`,
`list --specs --json`, and the like) reports upstream's own
`root.source: "declared"` or `"global_default"`, matching what bare `openspec`
would report, instead of always reading `"store"`.

## Cross-repo context and worksets

Two more store-domain surfaces are first-class `cospec` commands, not gated
change-lifecycle steps:

- **`cospec context [--json] [--code-workspace <path>] [--force]`** — a
  read-only brief of the current working set across a repo and its `references:`
  stores: which stores are in play, and what they contribute.
  `--code-workspace <path>` additionally writes a multi-root VS Code workspace
  file; cospec checks that the file actually landed on disk before reporting
  success, rather than trusting the wrapped exit code alone.
- **`cospec workset create|list|remove|open`** — personal, local working views
  over a store or repo. `create`/`list`/`remove` behave exactly like their
  OpenSpec counterparts, relayed as OpenSpec answers them with its next steps
  and remedies spelled `cospec`, and a missing or unknown subcommand gets
  OpenSpec's own refusal. `open` is different in kind: it hands the terminal
  over to whatever editor or agent session the workset points at — inherited
  stdio, the child's exact exit code — once nothing OpenSpec would refuse is
  left; under `--json` it opens nothing and relays OpenSpec's refusal of the
  mode, and with no terminal it runs piped (the `workset` row on
  [Commands](/reference/commands) has the details). Worksets never take a
  `--store` flag at all — they're local views, not store operations — so
  `cospec workset` never threads `--store` the way every other command on this
  page does.

## `cospec doctor` also checks store health

Plain `cospec doctor` — no `--store` needed — folds in OpenSpec's own
relationship diagnostics on every root: root-relationship and reference health
from OpenSpec's doctor, and, for a store-backed root, the same git/metadata
facts `cospec store doctor` reports, as `openspec-*` findings alongside cospec's
own checks, with OpenSpec's report itself carried in `cospec doctor --json`.
This is additive and read-only — it never repairs anything, only surfaces what's
already there. An explicit `--store <id>`, a `store:` pointer or the global
`defaultStore` makes the store the operating root, and cospec's own checks run
on it — not on the directory you run it in — so `cospec doctor --store <id>`
from a bare workspace with no `openspec/`, or from inside another project,
checks the store and exits as `openspec doctor --store <id>` does. See the
`doctor` row on [Commands](/reference/commands) for the full finding set and the
`--json` keys.

## How it works

Under the hood a resolved root carries three things: the store's on-disk base
path (cospec's filesystem readers key on it — a store's layout is identical to a
repo's), the working directory a wrapped `openspec` call spawns in, and the
`--store <id>` args appended to that call. For most commands the working
directory is unchanged — your actual shell location — and only the base path and
the appended store args vary with the resolved root, so relative-path flags you
pass elsewhere on the command line still resolve against where you ran the
command, not the store's. `templates` and `schema` are the exception: they spawn
inside the resolved root's own base path instead (see above), and never receive
`--store` args at all, since both wrapped subcommands reject the flag.
