# Spec Delta

## MODIFIED Requirements

### Requirement: Template and schema inspection spawn in every resolved root

`cospec templates` and `cospec schema` subcommands SHALL never pass `--store` to
the binary, spawning instead in every resolved root's directory (store, pointer,
`defaultStore`, walked or implicit), a `--store` before or after the command
selecting it. Output and mapped exit code SHALL otherwise be unchanged. A failed
selection without `--store` SHALL run in the invocation directory; an explicit
`--store` failure or a missing invocation directory SHALL still fail.

#### Scenario: Templates succeed for a store selected by flag

- **WHEN** `cospec templates --json --store platform` runs from an unrelated
  directory
- **THEN** the command exits 0 with one parseable JSON document resolved against
  `platform`'s tree, and the wrapped call carried no `--store`

#### Scenario: Schema which succeeds for a store selected by pointer or default

- **WHEN** `cospec schema which feat --json` runs from a config-only directory
  whose pointer names `platform`, and again from a rootless directory whose
  global `defaultStore` is `platform`
- **THEN** both runs exit 0 and report the schema as `platform`'s tree resolves
  it

#### Scenario: Templates from a subdirectory use the enclosing root

- **WHEN** `cospec templates --json --schema feat` runs from a subdirectory of a
  repository whose `openspec/schemas/feat/` exists
- **THEN** the template paths resolve to that repository's project schema

#### Scenario: A templates failure under --json is the binary's text answer

- **WHEN** `cospec templates --schema nope --json` runs in a root that has no
  `nope` schema
- **THEN** the command exits 1 with nothing on stdout and the wrapped binary's
  `✖ Error: Schema 'nope' not found. …` on stderr, exactly as bare `openspec`
  prints it, and no wrapped-call violation

#### Scenario: A failed selection without --store runs templates and schema in the cwd

- **WHEN** `cospec templates --json` or `cospec schema init s1 --description d`
  runs from a rootless directory on a machine with registered stores, or from a
  directory whose `store:` pointer or global `defaultStore` names a missing or
  broken store
- **THEN** the command exits as bare `openspec` does in that directory, with the
  same stdout, stderr and files written, and no root-selection error

#### Scenario: Templates and schema print no resolver line

- **WHEN** `cospec templates --json`, `cospec schema which spec-driven` or
  `cospec schema validate spec-driven` runs in a planning root whose config
  declares `store: platform` (from the root or a subdirectory), from a
  config-only `store: platform` directory, under `defaultStore` `platform`, or
  with `--store platform`
- **THEN** stderr carries neither the ignored-pointer warning nor the store
  banner, only the wrapped binary's own lines, byte for byte as bare `openspec`
  prints them for the same command

#### Scenario: A failed explicit --store still fails templates and schema

- **WHEN** `cospec templates --json --store nope` runs and `nope` is not
  registered
- **THEN** the command exits 1 with the `unknown_store` diagnostic and writes
  nothing

#### Scenario: A store before the command name selects the root

- **WHEN** `cospec --store platform schema which feat` runs and only
  `platform`'s tree holds `feat`
- **THEN** the command exits 0 and reports `platform`'s `feat` schema

#### Scenario: Schema init names cospec in its next step

- **WHEN** `cospec schema init my-flow --description d` succeeds
- **THEN** the output is the wrapped binary's, except that its last line reads
  `3. Use with: cospec new my-flow <slug>`, and a directory in the schema's path
  that reads like that line is printed unchanged

#### Scenario: Why every root spawns in place

- **WHEN** these commands run in any resolved root
- **THEN** spawning there is a deliberate superset of the binary, which reads
  its own working directory; the store-backed roots were the broken case, not
  the limit

#### Scenario: Bare openspec remedies are respelled

- **WHEN** the binary names a remedy as a bare `openspec` command
- **THEN** it names the cospec command of the same shape: `schema`'s
  `"openspec schema fork"` on a failed call, in text and `--json`, and the last
  next step of a successful `schema init`, spelled only where the binary alone
  writes it

#### Scenario: A text-answered templates failure carries no cospec document

- **WHEN** a failed `templates --json` call is answered by the binary in text
  with nothing on stdout
- **THEN** it is relayed as that answer, exit 1, with no document of cospec's

#### Scenario: A cwd fallback is the binary's run

- **WHEN** selection fails without `--store` and the call runs in the invocation
  directory
- **THEN** its output, exit code and files written are the binary's there

#### Scenario: Stderr is the binary's alone

- **WHEN** these commands select a root by any route
- **THEN** none of the resolver's lines (the ignored-pointer warning, the store
  banner, the invalid-global-config warning) is printed, because the binary
  never runs root selection for them

#### Scenario: Schema which with no name is the binary's text answer

- **WHEN** `cospec schema which --json` runs with no schema name and without
  `--all`
- **THEN** the command exits 1 with nothing on stdout and the binary's
  `Note: Schema commands are experimental and may change.` and
  `Error: Schema name is required (or use --all to list all schemas)` lines on
  stderr, as bare `openspec` prints them, and no wrapped-call violation

#### Scenario: A text answer holds for every wrapped read, not one command

- **WHEN** any disciplined passthrough with a `--json` form (`schema which`,
  `templates`, and every other) is run on an argv the binary refuses in text
- **THEN** the refusal is relayed by the one shared rule, never by a per-command
  opt-in, while a success that is not one JSON document, or a failure that
  printed anything unparseable on stdout, is still a wrapped-call violation
