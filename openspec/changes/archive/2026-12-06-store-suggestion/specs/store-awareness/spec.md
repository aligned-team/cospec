# Spec Delta

## ADDED Requirements

### Requirement: The no-root error names the store matching the origin

When no `--store`, qualifying root or `defaultStore` resolves and stores are
registered, the system SHALL derive a name from the `origin` remote of the
invocation directory's repository as the binary does (the URL's last path
segment, without `.git`, kebab-cased). When that name is a registered store id,
the `no_root_with_registered_stores` error SHALL carry the binary's suggestion
message and fix verbatim.

#### Scenario: A matching origin names the store

- **WHEN** `cospec list` runs in a git repository with no `openspec/` root,
  whose `origin` is `git@github.com:team/my-project.git`, with no `defaultStore`
  and with stores `my-project` and `other` registered
- **THEN** it exits 1 with nothing on stdout, and stderr is
  `cospec: No OpenSpec root found in the current directory or its ancestors. This repo's origin name matches the registered store "my-project". To use it, rerun with --store my-project, or add "store: my-project" to openspec/config.yaml so every command here uses it.`
  followed by
  `Fix: Rerun with --store my-project, or add "store: my-project" to openspec/config.yaml.`,
  the same message and fix the pinned binary gives in the same repository

#### Scenario: The repository name is normalized as the binary normalizes it

- **WHEN** the `origin` is `https://github.com/team/MyProject.git`,
  `ssh://git@github.com/team/my-project.git`,
  `git@gitlab.example.com:group/subgroup/my-project`,
  `https://github.com/team/my-project.git/` or
  `git@github.com:team/My-Project.GIT`, and `my-project` is registered
- **THEN** the error suggests `my-project`, as the binary does for the same
  `origin`

#### Scenario: No matching store keeps the registered-stores message

- **WHEN** the repository's `origin` names `my-project` and only `other-project`
  is registered
- **THEN** the error is the registered-stores message naming `other-project`,
  with `cospec init` where the binary says `openspec init`, and it does not say
  `matches the registered store`

#### Scenario: The suggestion is printed verbatim

- **WHEN** the error suggests a store
- **THEN** its message and fix are the binary's text byte for byte: they name no
  bare `openspec` command, only the `--store <id>` flag, the `store: <id>` line
  and the path `openspec/config.yaml`, so cospec respells nothing

#### Scenario: The suggestion under --json is the one failure document

- **WHEN** `cospec list --json`, `cospec context --json`,
  `cospec schemas --json`, `cospec show <item> --json` or
  `cospec instructions <artifact> --change <id> --json` runs where the error
  suggests a store
- **THEN** stdout is exactly one JSON document whose `status` array holds one
  diagnostic with the binary's `severity`, `code`, `message`, `target`
  (`openspec.root`) and `fix`, behind the same empty payload the command prints
  for any resolver failure, every key the binary's document carries is present
  with its value, and the command exits 1

#### Scenario: Doctor carries the binary's suggestion

- **WHEN** `cospec doctor --json` runs in a repository with no `openspec/` root
  whose `origin` name matches a registered store
- **THEN** `findings` has the one `initialized` ERROR, `status` carries the
  binary's suggestion diagnostic unchanged, and the command exits 1

### Requirement: A store suggestion never selects a store

The system SHALL only name a suggested store in the no-root error, never select
it. Root precedence stays `--store`, then the nearest qualifying root, then
`defaultStore`, then the error. The system SHALL run the `origin` probe only on
the no-root path with stores registered, never when a root resolves, when no
store is registered, or for `templates` and `schema`, for which the binary
selects no root.

#### Scenario: defaultStore outranks a matching origin

- **WHEN** `defaultStore` names the registered store `intended-store`, a store
  `api` is also registered, and a command runs in a rootless repository whose
  `origin` is `https://github.com/company-a/api.git`, and again in one whose
  `origin` is `https://github.com/company-b/api.git`
- **THEN** both runs operate on `intended-store` with provenance
  `global_default`, as the binary selects

#### Scenario: A local root outranks a matching origin

- **WHEN** a command runs in a repository with a planning `openspec/` root whose
  `origin` name matches a registered store
- **THEN** the command operates on the local root with provenance `nearest`

#### Scenario: Git is not run off the no-root path

- **WHEN** a command runs with a `git` on `PATH` that records each call, in a
  repository whose `origin` names a store, first with no store registered and
  then with a qualifying root
- **THEN** the root resolves (`implicit`, then `nearest`) and `git` was never
  called
- **AND** on the no-root failure itself a forward command (`schemas`, `context`,
  `show`) calls `git remote get-url origin` exactly once: the scratch run that
  asks the binary for an argv parse refusal has an empty store registry, so it
  never probes a second time
- **AND** a forward command whose argv the binary refuses (`schemas --bogus`)
  calls no `git` at all: the refusal is decided before the probe, as the binary
  parses before it selects a root, so a wedged `git` cannot delay it or add a
  probe warning

#### Scenario: templates and schema never probe

- **WHEN** `cospec templates` or `cospec schema which` runs with a `git` on
  `PATH` that records each call, in a rootless repository whose `origin` names a
  registered store
- **THEN** `git` was never called, and the output, exit code and stderr are the
  binary's in the invocation directory

#### Scenario: The suggested remedies select the store

- **WHEN** the error suggests `my-project`, and the command is rerun with
  `--store my-project`, and separately after `openspec/config.yaml` holding only
  `store: my-project` is added to the repository
- **THEN** the first run operates on `my-project` with provenance `store` and
  the second with provenance `declared`

### Requirement: The origin probe runs where the binary spawns git

The system SHALL spawn the `origin` probe for a command and argv only when the
pinned binary's twin spawns `git remote get-url origin` for it, in a directory
with no root and stores registered: the number of calls for every command path
of the command table, in a valid argv and in each kind of invalid argv, equals
the binary's. An argv the binary refuses before it selects a root makes no call,
and neither does the completion path, which prints no root failure.

#### Scenario: Completion never probes

- **WHEN** `cospec __complete changes`, `specs`, `schemas` or `archived-changes`
  runs in a rootless repository whose `origin` names a registered store, with a
  `git` on `PATH` that records each call and then sleeps
- **THEN** it exits 1 at once with nothing on stdout, `git` was never called,
  and no `OpenSpecGitProbeWarning` is printed

#### Scenario: A name the binary refuses first is not probed for

- **WHEN** `cospec new feat Bad_Slug`, with or without `--json`, runs in a
  rootless repository whose `origin` names a registered store, with a `git` that
  records each call and then sleeps
- **THEN** it exits 1 at once with the registered-stores message (cospec refuses
  the name after the root, as before), `git` was never called, and no probe
  warning is printed; `cospec new change Bad_Slug` is the binary's refusal of
  the name and calls no `git` either

#### Scenario: Every command path probes as many times as the binary

- **WHEN** each command path of the command table runs in a rootless repository
  whose `origin` names a registered store, once with a valid argv and once for
  each kind of invalid argv that applies (a missing required argument, an
  unknown option, a bad value, too many arguments), beside the pinned binary's
  twin, with a `git` on `PATH` that records each call
- **THEN** the number of `git remote get-url origin` calls is equal for cospec
  and the binary in every cell, except the cells the design lists as unresolved,
  where cospec's count is the one the design states and the binary's is measured

### Requirement: The origin probe reads the target repository and never fails

The system SHALL read the origin with
`git -C <invocation directory> remote get-url origin`, started in the invocation
directory with the `PWD` and environment a shell's `cd` then the binary would
give it, minus `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`,
`GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES` and `GIT_COMMON_DIR`,
bounded by a 15-second timeout with `SIGKILL` and a 16 MiB output buffer. A
failed probe SHALL mean no suggestion and never change the command's outcome.

#### Scenario: A hook's repository variables do not redirect the probe

- **WHEN** a command runs in a rootless repository whose `origin` names the
  registered store `my-project`, with `GIT_DIR` (and in another run
  `GIT_COMMON_DIR`, the two variables that change what `git remote get-url`
  reads) pointing at a repository whose `origin` names the registered store
  `other-project`, as a git hook exports them
- **THEN** the error suggests `my-project`, as the binary does with the same
  environment; the other four variables are removed too, which the unit rows
  show (the dist's list equals cospec's and a recording `git` sees none of the
  six)

#### Scenario: A run from inside another repository's hook reads its own target

- **WHEN** a `pre-commit` hook of one repository runs a cospec command against a
  rootless repository whose `origin` names a registered store
- **THEN** the error suggests that store, not one named by the hook's own
  repository

#### Scenario: No git, no repository or no origin gives the plain message

- **WHEN** the invocation directory is a git repository with no `origin`, or is
  not inside a repository, or `git` is not on `PATH`, and stores are registered
- **THEN** the command fails with the registered-stores message naming every
  registered id, exit 1, and stderr holds only that message and its `Fix:` line,
  with no warning

#### Scenario: A git that ends by a signal gives the plain message

- **WHEN** the `git` on `PATH` is killed by a signal (`SIGTERM`, `SIGSEGV`)
  while it answers the `origin` probe, and stores are registered
- **THEN** the command fails with the registered-stores message, in human mode
  and under `--json`, as the binary does, with no warning and no crash

#### Scenario: A git that cannot start does not hide the real git

- **WHEN** an earlier `PATH` entry holds a `git` that cannot start (a script
  whose interpreter is missing) and the real `git` is later on `PATH`, in a
  rootless repository whose `origin` names a registered store
- **THEN** the error suggests that store, as the binary does when it runs under
  Node, whichever runtime cospec itself runs under
- **AND** the same holds when that `git` fails with `EACCES` (an interpreter
  that is a directory or not executable), and when an empty, `.` or other
  relative `PATH` entry names the probed directory holding its own `./git`,
  which is the one run, as `execvp` runs it from there
- **AND** a `git` that is not an executable at all (`ENOEXEC`) or a symlink loop
  (`ELOOP`) ends the search with no suggestion, and no `git` behind it runs
- **AND** a relative, empty or `.` `PATH` entry is the probed directory's, as it
  is for the binary run from there: with `--cwd <target>` run from another
  directory that holds its own `git`, the target's `git` runs and the invocation
  directory's never does
- **AND** the `git` the probe starts runs in the probed directory, as for the
  binary run from there, so a PATH search that `git` itself makes (a wrapper
  that re-executes `git`, or a `#!/usr/bin/env` shebang) reads a relative, empty
  or `.` entry as the target's: with `--cwd <target>` a file planted in the
  invocation directory never runs
- **AND** a spawn failure of any other errno (a `PATH` component over `NAME_MAX`
  fails with `ENAMETOOLONG`) is no suggestion, as upstream's `gitProbe` answers
  for every error, never a crash, and an entry at least `PATH_MAX` long is
  skipped as libuv skips it

#### Scenario: A probe that exceeds its bounds warns and suggests nothing

- **WHEN** the `origin` probe is killed at its timeout or overflows its output
  buffer
- **THEN** the error is the registered-stores message, and one
  `OpenSpecGitProbeWarning` reading
  `git remote get-url origin did not complete in <dir>; store Git facts are unavailable for this run.`
  reaches stderr exactly where the binary's does: with `--json` on every
  command, and in text mode on `context` and `doctor` only (the other commands'
  failure path ends the process before the warning's tick, so `cospec list`
  prints none, as `openspec list` prints none)

#### Scenario: A .env in the invocation directory does not reach the probe

- **WHEN** a command runs in a rootless repository whose `origin` names a
  registered store, from a directory holding a `.env` that sets
  `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_0` and `GIT_CONFIG_VALUE_0` to a url
  rewrite pointing `origin` at another store's name, and a marker variable, with
  a logging `git` on `PATH`; in another run with `--cwd` the repository and the
  `.env` in the directory the command was run from
- **THEN** the error suggests the store the real `origin` names, as the binary
  under Node does, and the logging `git` never sees the marker

#### Scenario: The probe's git sees the PWD a shell's cd gives the binary

- **WHEN** a command runs in a rootless repository reached through a symlink,
  whose git configuration holds an `includeIf "gitdir:<link>/"` rule that
  changes the `origin` url
- **THEN** `cd <link> && cospec list`, `cospec --cwd <link> list` (also with a
  trailing slash, a `..` and a relative path read against the shell's `PWD`) and
  `--cwd <real path>` from inside the link each suggest what the corresponding
  `cd <path> && openspec list` suggests, and with no `--cwd` the probe's `git`
  runs in the process's own directory with the inherited `PWD` unchanged

## MODIFIED Requirements

### Requirement: Deterministic root resolution

The system SHALL resolve one root per command as the wrapped binary does,
recording provenance (`store`, `declared`, `nearest`, `global_default`,
`implicit`) matching its `root.source`: `--store <id>`; else the nearest
qualifying `openspec/` above the canonical invocation directory; else the global
`defaultStore`; else, only with no store registered, the invocation directory.
Resolver failures SHALL exit non-zero with the binary's code and a fix that
never names bare `openspec`.

#### Scenario: Unknown store id is rejected

- **WHEN** a command is given `--store` naming a store not in the machine
  registry
- **THEN** the command exits non-zero and names the registered stores

#### Scenario: A references list is not a root override

- **WHEN** the local config declares `references:` but no `store:` pointer
- **THEN** the command operates on the local repository

#### Scenario: defaultStore is used when no local root resolves

- **WHEN** a command runs from a directory with no qualifying `openspec/` root
  at or above it and the machine's global config declares a registered
  `defaultStore`
- **THEN** the command targets that store's tree with provenance
  `global_default`, the same root bare `openspec` would target

#### Scenario: A local root outranks defaultStore

- **WHEN** the same command runs inside a repository that has its own
  `openspec/` root while a `defaultStore` is configured
- **THEN** the command operates on the local repository and the global config is
  not consulted

#### Scenario: An explicit selection outranks defaultStore

- **WHEN** `--store <id>`, or a `store:` pointer in a config-only `openspec/`,
  selects a store while a different `defaultStore` is configured
- **THEN** the explicitly selected store wins

#### Scenario: A stale defaultStore fails loudly

- **WHEN** no local root resolves and the configured `defaultStore` names a
  store that is no longer registered
- **THEN** the command exits non-zero with the actionable unknown-store error
  rather than silently falling back

#### Scenario: A defaultStore is validated as written

- **WHEN** the global config sets `defaultStore` to `" beta "` and `beta` is
  registered, and a command runs from a rootless directory
- **THEN** the command fails with `invalid_store_id`, as bare `openspec` does,
  and does not select `beta`

#### Scenario: An unreadable global config carries no defaultStore

- **WHEN** the global config path is a directory, a file the user may not read,
  or a file that is not JSON, and a command runs from a rootless directory
- **THEN** the command answers as it does with no global config file, and only
  for the file that is not JSON prints the wrapped binary's invalid-JSON
  warning, once; `templates` and `schema` print no warning, as the wrapped
  binary does not

#### Scenario: An unreadable store registry fails selection

- **WHEN** the machine's store registry file is not valid YAML and a command
  selects its root with `--store`, a `store:` pointer, `defaultStore`, or from a
  rootless directory
- **THEN** the command exits 1 with the wrapped binary's
  `invalid_store_registry` diagnostic, behind the same origin prefix for a
  pointer or `defaultStore`, and never reports a wrapped-call violation

#### Scenario: A store registry the user may not read fails as the binary does

- **WHEN** the machine's store registry file cannot be opened (no read
  permission) and a command selects its root with `--store`, a `store:` pointer,
  `defaultStore`, or from a rootless directory
- **THEN** the command exits 1 with the wrapped binary's message for that
  failure, verbatim, with no origin prefix and no fix line, as the wrapped
  binary rethrows a failure that is not one of its store errors

#### Scenario: A selected store that cannot be read fails as the binary does

- **WHEN** a store selected with `--store`, a `store:` pointer or `defaultStore`
  has a `.openspec-store/store.yaml` that is a directory or unreadable, or an
  `openspec/` directory the user may not search
- **THEN** the command exits 1 with the message the wrapped binary prints under
  Node for that errno, verbatim (a path is in it only when Node's own message
  for that errno carries one — a failed `read`, `EISDIR`, does not), with no
  origin prefix and no fix line; under `--json` it prints exactly one document
  whose `status` entry carries that message; and `templates` and `schema` with
  no `--store` answer as the wrapped binary does in the invocation directory

#### Scenario: A subdirectory resolves the enclosing root

- **WHEN** a command runs from `<repo>/src/deep` and `<repo>/openspec/` has a
  `changes/` directory
- **THEN** the command operates on `<repo>` with provenance `nearest`, and the
  subdirectory is never treated as a root

#### Scenario: A config-only openspec directory is a root

- **WHEN** a command runs inside, or below, a directory whose `openspec/` holds
  only a `config.yaml` with no `store:` key
- **THEN** that directory is the root with provenance `nearest`

#### Scenario: A planning root ignores its store pointer and warns

- **WHEN** a command runs in a repository whose `openspec/` has a `changes/`
  directory and whose `config.yaml` declares `store: platform`
- **THEN** the command operates on the local repository, not on `platform`, and
  stderr carries exactly one warning naming the config file and `platform`,
  unless the command is `templates` or `schema`, whose stderr carries no such
  warning

#### Scenario: A config-only pointer is followed

- **WHEN** a command runs in a directory whose `openspec/` holds only a
  `config.yaml` declaring a registered `store: platform`
- **THEN** the command operates on `platform` with provenance `declared`

#### Scenario: A config.yml pointer is followed

- **WHEN** a command runs in a directory whose `openspec/` holds only a
  `config.yml`, with no `config.yaml`, declaring a registered `store: platform`
- **THEN** the command operates on `platform` with provenance `declared`, as it
  would for the same pointer in `config.yaml`

#### Scenario: A malformed store pointer fails the command

- **WHEN** a config-only `openspec/config.yaml` cannot be parsed as YAML, or
  declares `store:` as a list or mapping
- **THEN** the command exits non-zero with `invalid_store_pointer` and a fix
  line naming the config file, and no root is used

#### Scenario: Registered stores without a local root fail the command

- **WHEN** a command runs from a directory with no qualifying `openspec/` root
  at or above it, no `defaultStore` is set, stores `alpha` and `beta` are
  registered, and the directory's repository has no `origin` whose name matches
  a registered store
- **THEN** the command exits non-zero with `no_root_with_registered_stores`, and
  the message names `alpha` and `beta`

#### Scenario: The home store layout is not a phantom root

- **WHEN** stores are registered at `$HOME/openspec/<id>` and a command runs
  from `$HOME` or from a directory under it with no project root of its own
- **THEN** `$HOME` is not selected as a root, and the command fails with
  `no_root_with_registered_stores`

#### Scenario: A bare openspec directory is skipped by the walk

- **WHEN** a command runs below a directory whose `openspec/` holds neither
  `specs/`, `changes/` nor a config file, inside a repository that is a planning
  root
- **THEN** the walk skips the bare directory and the repository is the root

#### Scenario: A broken store fails the command

- **WHEN** a registered store has lost its `.openspec-store/store.yaml`, carries
  a different id there, or has no `openspec/config.yaml` or
  `openspec/config.yml`, and a command selects it
- **THEN** the command exits non-zero with `store_identity_mismatch` or
  `unhealthy_store_root` and a fix naming `cospec store doctor <id>`, and does
  not operate on that store

#### Scenario: A store-selected root is announced once

- **WHEN** a command other than `templates` and `schema` runs in human mode
  against a root selected by `--store`, a `store:` pointer or `defaultStore`,
  including a command that relays the wrapped binary's stderr
- **THEN** stderr carries `Using OpenSpec root: <id> (<path>)` exactly once, and
  the same command with `--json` carries no such line

#### Scenario: Relayed JSON reports the binary's own provenance

- **WHEN** `cospec show <item> --json` runs from a config-only directory whose
  pointer names a registered store
- **THEN** the relayed document's `root.source` is `declared`, as bare
  `openspec show <item> --json` reports, and with an explicit `--store` it is
  `store`

#### Scenario: A missing invocation directory fails cleanly

- **WHEN** a command runs with `--cwd <path>` and `<path>` does not exist, even
  below a planning root or with an explicit `--store`
- **THEN** the command exits 1 with `cospec: directory not found: <path>` on
  stderr, nothing on stdout, and no mention of the runtime or its spawn path

#### Scenario: A resolver failure under --json is one JSON document

- **WHEN** a command runs with `--json` and root resolution fails
- **THEN** stdout is exactly one JSON document whose `status` array holds the
  diagnostic with its code and fix, and the command exits 1

#### Scenario: context and schemas keep their payload in the failure document

- **WHEN** `cospec context --json` or `cospec schemas --json` runs and root
  resolution fails
- **THEN** the one document carries the command's empty payload ahead of
  `status` (`root: null, members: []` for `context`; `schemas: [], root: null`
  for `schemas`), keys in the wrapped binary's order, as bare `openspec` prints
  it

#### Scenario: An empty store id fails selection

- **WHEN** `cospec list --store=` runs, and again with `--json`
- **THEN** the command exits 1 with `cospec: Store id must not be empty` and a
  `Fix:` line, and under `--json` with one document whose `status[0]` equals the
  wrapped binary's `invalid_store_id` diagnostic

#### Scenario: The binary's parse refusal outranks a selection failure

- **WHEN** `cospec schemas --bogus --store nosuch` runs and `nosuch` is not a
  registered store
- **THEN** the command exits 1 with the wrapped binary's
  `error: unknown option '--bogus'`, exactly as `openspec` prints it, and
  nothing is written under the invocation directory

#### Scenario: What qualifies as a root on the walk

- **WHEN** the walk meets an `openspec/` directory
- **THEN** it qualifies when it has a planning shape (a `specs/` or `changes/`
  directory carrying no store identity metadata) or a project config
  (`openspec/config.yaml`, else `openspec/config.yml`); one with neither is
  walked past, so a home holding stores at `~/openspec/<id>` is never a root;
  and the resolved local root's path is canonical

#### Scenario: Store pointer rules

- **WHEN** the qualifying directory's config carries a `store:` pointer
- **THEN** it is followed only when the directory has no planning shape; a
  planning root uses the local root and prints one stderr warning naming the
  config file and the ignored store id (never for `templates` or `schema`); and
  a followed pointer that is not YAML or whose `store` is not a string fails
  with `invalid_store_pointer`, an empty string with `invalid_store_id`

#### Scenario: defaultStore is read as the binary reads it

- **WHEN** no qualifying root exists and `defaultStore` is consulted
- **THEN** it is probed only after the earlier tiers miss, never outranks a
  local root, and is read from the global config at the path the binary reports
  as the raw JSON value: false-y counts as unset, anything else reaches store-id
  validation and registry lookup unchanged

#### Scenario: An unparseable global config has no defaultStore

- **WHEN** the global config cannot be read or parsed (a directory, no read
  permission, not JSON)
- **THEN** it counts as having no `defaultStore`, and a non-JSON file prints the
  binary's `Warning: Invalid JSON in <path>, using defaults` once per invocation
  on stderr, except for `templates` and `schema`

#### Scenario: Registered stores without any root

- **WHEN** no qualifying root and no `defaultStore` exist but a store is
  registered, and no `origin` name of the invocation directory's repository
  matches a registered store
- **THEN** the command fails with `no_root_with_registered_stores` naming every
  registered store id

#### Scenario: Unregistered ids never fall back locally

- **WHEN** a store id from `--store`, a `store:` pointer or `defaultStore` is
  unregistered
- **THEN** the command fails loudly rather than falling back to the local
  repository, except where the template-and-schema requirement runs in the
  invocation directory instead

#### Scenario: A selected store is verified on disk

- **WHEN** a store is selected by any route
- **THEN** missing or mismatched identity metadata fails with
  `store_identity_mismatch`, unreadable metadata with `invalid_store_metadata`,
  and a root without a usable `openspec/` directory and config with
  `unhealthy_store_root`, each with a fix naming `cospec store doctor <id>`

#### Scenario: Banner and --store threading

- **WHEN** a store-selected root is used
- **THEN** human mode prints `Using OpenSpec root: <id> (<path>)` on stderr once
  per command other than `templates` and `schema`, `--json` prints no such line,
  and wrapped calls receive `--store` only when the user passed it

#### Scenario: Resolver failure shapes

- **WHEN** root resolution fails
- **THEN** under `--json` exactly one JSON document with a `status` array
  carrying the diagnostic is printed on stdout with exit 1; an empty `--store`
  reaches the resolver on every command selecting through `--store` and fails
  with `invalid_store_id`; and on a command whose arguments the binary parses,
  the binary's parse refusal outranks the selection failure without running
  anything in the invocation directory

#### Scenario: The invocation directory is checked first

- **WHEN** the invocation directory (`--cwd <path>` or the process cwd) is not
  an existing directory
- **THEN** before any walk or spawn the command fails with
  `directory not found: <path>`, code `directory_not_found`, exit 1, never with
  the runtime's spawn error and never by resolving an ancestor
