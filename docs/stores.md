# Stores (`--store`)

An OpenSpec **store** (openspec 1.17.0) is a standalone, registered planning
repo: its own `openspec/` tree of specs and changes, versioned and shared over
git like any repo. cospec is **store-aware** — every change-lifecycle command
takes a `--store <id>` global flag and runs its full typed workflow against that
store instead of the local repo, and the store lifecycle itself
(`cospec store setup|register|unregister|remove|list|doctor`, plus
`cospec context` and `cospec workset`) is a first-class cospec command, never a
bare `openspec` call.

## Root resolution order

Each command resolves exactly one operating root — a qualifying-ancestor walk
ported from upstream's own resolver, so cospec and bare `openspec` agree on
which root a command targets from any directory:

1. an explicit `--store <id>` flag selects that store outright;
2. else cospec walks upward from the canonical cwd for the nearest `openspec/`
   that has a **planning shape** (`specs/` or `changes/` existing as a
   directory, not a store checkout's own metadata) or, failing that, a config
   file (`config.yaml`, else `config.yml`). A bare `openspec/` with neither is
   skipped — this is what stops a `~/openspec/<id>` store layout from making
   `$HOME` a phantom root;
3. at that ancestor, a planning root always wins (a `store:` pointer inside one
   is ignored, with a one-time stderr warning except on `templates` and
   `schema`); only a config-only `openspec/` follows its pointer — and a
   malformed one there (unparseable YAML, or a non-string `store:` value)
   hard-errors with `invalid_store_pointer` rather than falling through;
4. else, once the walk finds nothing, the machine-global `defaultStore` as the
   last **fallback**, read raw from the global config file at the path
   `openspec config path` prints and parsed as JSON, as upstream's
   `getGlobalConfig()` reads it (no trimming or stringifying; falsy is unset; a
   file that can't be read or parsed — missing, a directory, unreadable, not
   JSON — or a non-object root is unset, and a file that isn't JSON prints
   upstream's `Warning: Invalid JSON in <path>, using defaults` once, except on
   `templates` and `schema`);
5. else, with any stores registered, a hard error
   (`no_root_with_registered_stores`) that names the registered store whose id
   is the kebab-cased repository name of the cwd's `git remote get-url origin`
   with `--store <id>` and `store: <id>` as the two ways to use it, or, with no
   such match, lists the registered ids. The origin match only suggests and
   never selects (two orgs' `api` repositories would both match a store `api`).
   `core/git-origin.ts` ports the probe: git runs only here (never when a root
   resolves, no store is registered, or on `templates`/`schema`), with the
   repository-location variables a git hook exports (`GIT_DIR`, `GIT_WORK_TREE`,
   `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`,
   `GIT_COMMON_DIR`) removed, a 15 s timeout and a 16 MiB output limit, and no
   suggestion on any git failure (a probe that hits either limit also prints one
   `OpenSpecGitProbeWarning` on stderr, but only where the binary's reaches
   stderr: with `--json` on every command, and in text mode on `context` and
   `doctor` alone, since the other commands' text-mode failure path ends in
   `process.exit(1)` before the warning's tick, so `cospec list` prints none, as
   `openspec list` prints none). `cospec doctor` carries this error's diagnostic
   as its relationship report without running the wrapped `openspec doctor`, so
   the probe runs once. `git` is found as `execvp` finds it, on Node and on Bun
   alike: each PATH entry's `git` in order (an empty, `.` or other relative
   entry is read against the probed directory, where the binary runs, never the
   process's own current directory, so `--cwd` never runs the invocation
   directory's `git`; an entry at least `PATH_MAX` long is skipped, as libuv
   skips it; the `git` it starts also runs in the probed directory, so a wrapper
   that re-executes `git` or a `#!/usr/bin/env` shebang searches from there too;
   its `PWD` is what a shell's `cd` gives the binary: the inherited one,
   untouched, with no `--cwd`, and `--cwd <path>`'s path as given, made absolute
   lexically and not resolved through a link, so an `includeIf "gitdir:<link>/"`
   rule matches for `cospec --cwd <link>` as for `cd <link> && openspec`; its
   environment is the invoking shell's alone, with no `.env` from the invocation
   directory; and a unit row compares every input of the spawn with the binary's
   child), moving past a `git` that cannot start (`ENOENT`, `ENOTDIR`, `EACCES`,
   such as a shim whose interpreter is missing or not executable) and stopping
   at any other failure. Every failure of the spawn, whatever its errno, means
   no suggestion, as upstream's `gitProbe` answers; the pinned binary is the
   oracle, so that is not a swallowed error. `cospec doctor`'s `--json` report
   folds a degraded probe's `OpenSpecGitProbeWarning` in as one
   `openspec-stderr` WARNING finding (it is still printed on stderr once, in
   text and `--json` alike). The probe runs where the binary's twin spawns `git`
   and nowhere else: `resolveRoot` takes one option, `probe` (`false`, or a
   function asked just before the probe), and every command path matches the
   binary's count of `git remote get-url origin` calls in a valid argv and in
   each kind of invalid one (the table is design D12 of `store-suggestion`, held
   by `test/contract/store-suggestion-probe.test.ts`). A forward row's argv
   parse refusal is decided before the probe (`probe` is the function that asks
   the binary), so `cospec schemas --bogus` makes no `git` call; the scratch run
   that asks the binary for it has an empty store registry, so an argv that
   parses, such as `cospec schemas`, probes `origin` once. `__complete` passes
   `probe: false` (a Tab press prints no root failure, so it never probes, and
   `core/git-origin.ts` is loaded only at the line that probes, so it is not in
   its import graph), and `new <type> <slug>` passes whether the slug is valid
   (the binary refuses an invalid name before it selects a root). With no store
   registered, the cwd is an **implicit** root, and each command's own
   missing-`openspec/` check reports it from there.

`cospec init` ports the binary's pointer guard (`initPointerCheck`,
`core/root.ts`): at its target it finds the nearest `openspec/` at or above it,
and acts only when that directory is config-only (no planning shape). A config
it cannot read as YAML, or a `store:` value that is not a string, is refused. A
`store:` id is refused when the target is below that directory. At the root
itself the store is resolved (`selectRoot`) and init runs with
`integrationsOnly`. The order is a bad `--language` value, then the pointer,
then `--language` against the target (always refused with `integrationsOnly`),
all before any legacy tool-root move or any write. A planning root's `store:`
line is ignored, as everywhere else. What a user sees is on the site:
[`cospec init` in a project that points to a store](https://cospec.aligned.team/concepts/stores#cospec-init-in-a-project-that-points-to-a-store).

Every store selection (steps 1, 3's pointer branch, and 4) is verified on disk —
identity metadata, then root health — before it is used, and announced once on
stderr in human mode by the store banner (never on `templates` or `schema`:
upstream never selects a root for them, so `resolveRoot({ quiet: true })` prints
none of the resolver's lines there), whose user-visible contract the site owns:
[Store verification](https://cospec.aligned.team/concepts/stores#store-verification).

Every command resolves the enclosing root from a subdirectory this way, not only
the exact cwd. `update` and `doctor` share the same walk through
`findInstallations` in `root.ts`, which lists every qualifying root, nearest
first, so they can prompt or name the others. `cospec templates` and
`cospec schema which|validate|fork|init` go further and spawn the wrapped call
inside the resolved root itself — a deliberate superset of `openspec`, which
reads its own working directory there and so can't see a project's schemas from
a subdirectory. When selection fails with no explicit `--store`, those two spawn
in the invocation cwd instead and answer as the binary does there
(`isCwdFallback`, `passthrough-command.ts`). Every other wrapped call threads
`--store <id>` only for an explicit `--store`; a pointer- or
`defaultStore`-selected root spawns in the invocation cwd instead and lets the
binary re-derive the same root itself, so relayed JSON reports upstream's own
`declared`/`global_default` `root.source`.

The full user-facing account — setup, the config.yaml `store:` pointer, the
resolution order, `cospec context`/`workset`, and what cospec owns vs. what
OpenSpec owns — is owned by the site:
[Stores](https://cospec.aligned.team/concepts/stores).

```sh
cospec new feat cross-repo-epic --store platform     # authored in the store
cospec apply cross-repo-epic --store platform        # the gate, over the store
cospec archive cross-repo-epic --store platform      # verified move, in the store
```

## Relays

`cospec store` and `cospec workset` answer a missing or unknown subcommand with
the binary's own refusal (`core/forward-relay.ts` `relayGroupRefusal`), its one
document under `--json`; `store`'s rendered and relayed diagnostics, `workset`'s
next-step lines and every failed relay spell the binary's remedies through
`core/remedies.ts`. `workset open` refuses its argv and `--json` before any
handover. With no terminal it then hands the run over at once, and the OpenSpec
run spells its own stderr remedies. On a terminal it runs piped when its
read-only `workset list --json` pre-flight shows the binary would refuse the
open (an unreadable worksets file, an unsaved name, no member folder on this
machine). The site's [Commands](https://cospec.aligned.team/reference/commands)
page owns the user-facing account.

## How it works (internals)

A resolved `Root` carries three things: the store's on-disk `base` (cospec's
filesystem readers key on it — a store's layout is identical to a repo's,
`<base>/openspec/…`), the `cwd` wrapped calls spawn in, and `storeArgs` — the
`--store <id>` args a wrapped call appends. `storeArgs` is set only for an
explicit `--store` selection (`source: store`); a pointer- or
`defaultStore`-selected root gets `storeArgs: []` and the wrapped call spawns in
`cwd` instead, letting the binary re-derive the same root itself. `templates`
and `schema` never take `storeArgs` at all and instead spawn with
`cwd: root.base` (`spawnInRoot`, `passthrough-command.ts`), since both wrapped
subcommands reject `--store`. The store's path is resolved from the machine
registry via `openspec store ls --json`, wrapped with the same expected-exit /
post-condition discipline as every other wrapped call — see
[architecture.md](architecture.md).
