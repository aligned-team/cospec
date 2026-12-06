# Design

## Context

`passthroughOpenspec` (`core/openspec.ts`) spawns the wrapped binary with the
threaded flags and, when cospec threaded `--json`, runs `enforcePassthroughJson`
on the result: stdout must parse as one JSON document or the call throws
`OpenspecCallError` ("did not emit a single parseable JSON document on stdout").
The invariant exists for a machine reader, and it is right for a success and for
a failure that printed a document.

It is wrong for a failure the binary answers in text. Probed against the pinned
1.17.0 dist, the actions that do this under `--json` are:

- `schema which`: no name and no `--all` (`console.error` then
  `process.exitCode = 1`), and its catch-all (`Error: <message>`, e.g. ENOTDIR
  when `openspec/schemas` is a regular file); stdout empty, exit 1. Every other
  `schema which` failure, and `schema validate|fork|init`, prints a JSON
  document under `--json`.
- `templates`: every failure after the parse (`failWithError(error)` with no
  JSON option).
- Commander's own parse rejection (`error: too many arguments …`, an unknown
  option) for any subcommand: stderr only, exit 1.

`templates` was fixed with a per-call `textFailure` flag threaded through
`callPassthrough`, and parse rejections with `forwardCall`, which catches the
`OpenspecCallError` and unwraps its result. Each is an opt-in or a catch layered
on a check that fires too early, so a command that is not opted in
(`schema which`) reports cospec's wrapper error for the binary's plain answer.
The `schema` and `templates` rows also differ from the rest only because
cospec's table parser refuses a missing required positional locally
(`schema fork`, `schema init` with no name) before any spawn;
`schema which [name]` takes an optional positional, so the missing name reaches
the binary.

The same wrapper error was reachable from every other caller that asks the
binary for `--json` and parses stdout: the passthroughs, and the native commands
that delegate one call. The rule is one rule for all of them, so the audit below
lists each.

## Every caller of the wrapped binary that asks for JSON

Found by grepping every spawn of the wrapped binary whose argv carries `--json`
(`passthroughOpenspec` with a threaded `--json`, and the typed callers that used
`runOpenspec`), and every spawn that does not (`archive`'s own `archive` spawn,
`feedback`, `config path`, the version probe), to prove those never ask. "Main"
is this change's base; "now" is one rule, through one of two front doors and one
printing helper:

- `passthroughOpenspec` returns the failure as a result, whatever post-condition
  the caller declared for its document, and the caller relays it with
  `relayTextFailure` (directly, or through `relayRespelled`, which calls it) or
  throws it with `rejectTextFailure`.
- `runOpenspecJson` is `runOpenspec` for a call cospec makes with `--json`; it
  throws `OpenspecTextFailure` (message: the binary's reason, remedies spelled
  `cospec`) before any exit-code or post-condition check.
- `relayTextFailure` (`core/forward-relay.ts`) prints the reason on stderr and
  returns the exit code; `cli.ts` applies it to an `OpenspecTextFailure` no
  command handled itself.

"Oracle" rows run the pinned binary on the same argv
(`test/contract/passthrough-text-failure.test.ts`); "stub" rows answer the
wrapped call from a `Bun.spawn` stub, in-process
(`test/integration/passthrough-text-failure-callers.test.ts`, `doctor`'s in
`doctor-relationship.test.ts`, `workset open`'s in `json-envelope.test.ts`),
because no argv makes the 1.17.0 binary fail those reads in text: it answers
them in JSON. Probing the binary with a regular file at `openspec/schemas`,
`openspec/specs` or `openspec/changes`, and with a directory where `config.yaml`
should be, confirmed it for `list`, `list --specs`, `status`, `validate`
(change, `--specs`, `--archived`), `instructions`, `schemas` and `doctor`;
`schema which` is the one that answers in text, and has oracle rows.

| Caller                                                                        | Wrapped call                                                                                                                                 | Main                                                                                                          | Now                                                                                              | Test                                                                                                                                                                     |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `schema which`, `validate`, `fork`, `init`                                    | `schema <sub> --json`                                                                                                                        | `schema which` with no name, and its catch-all: wrapper error; commander rejections: relayed by `forwardCall` | relayed (`relayRespelled`)                                                                       | oracle: no name, ENOTDIR catch-all, a rejected argv, `schema fork`/`init` with no name                                                                                   |
| `schemas`                                                                     | `schemas --json`                                                                                                                             | rejection relayed, any other text: wrapper error                                                              | relayed                                                                                          | oracle: `--bogus`, `x`; stub                                                                                                                                             |
| `show`                                                                        | `show --json`                                                                                                                                | as `schemas`                                                                                                  | relayed                                                                                          | stub (the binary answers every `show` failure in JSON)                                                                                                                   |
| `templates`                                                                   | `templates --json`                                                                                                                           | relayed by the `textFailure` opt-in                                                                           | relayed by the rule, opt-in removed                                                              | oracle: unknown `--schema`, `-- x`; stub                                                                                                                                 |
| `instructions <artifact>`                                                     | `instructions --json`                                                                                                                        | rejection relayed, other text: wrapper error                                                                  | relayed (`relayFailure`)                                                                         | stub; oracle for the failure document                                                                                                                                    |
| `instructions` source probe                                                   | `schema which <name> --json`                                                                                                                 | `exited 1 (expected 0)`                                                                                       | relayed (`runOpenspecJson`, `cli.ts`)                                                            | stub                                                                                                                                                                     |
| `context`                                                                     | `context --json`, and its text-mode calls                                                                                                    | rejection relayed, other text: wrapper error                                                                  | relayed                                                                                          | stub (json, text, `--code-workspace`)                                                                                                                                    |
| `workset list`, `create`, `remove`                                            | `workset <sub> --json`                                                                                                                       | as `schemas`                                                                                                  | relayed                                                                                          | oracle: `workset list nope`, `list --bogus`; stub                                                                                                                        |
| `workset open`                                                                | `workset open --json`, the piped call                                                                                                        | as `schemas`                                                                                                  | relayed                                                                                          | stub (the binary's own refusals are documents or the table's)                                                                                                            |
| `workset open` pre-flight                                                     | `workset list --json`                                                                                                                        | wrapper error (`did not emit parseable JSON`)                                                                 | the piped `workset open` answers (`isTextFailure`)                                               | stub (`json-envelope.test.ts`)                                                                                                                                           |
| `config list`                                                                 | `config list --json`                                                                                                                         | relayed by `refusedOnStderr`, a second copy of the rule                                                       | relayed by the rule, copy removed                                                                | oracle: `--json x`; stub                                                                                                                                                 |
| `store setup`, `register`, `unregister`, `remove`, `list`, `doctor`           | `store <sub> --json`                                                                                                                         | rejection relayed, other text: `cospec_store_wrapped_call` violation                                          | relayed (`relayTextFailure`)                                                                     | oracle: `store list nope`, `doctor --bogus`; stub (all subcommands)                                                                                                      |
| `store` post-condition                                                        | `store ls --json` after a mutation                                                                                                           | wrapper error                                                                                                 | relayed (`printCallError`)                                                                       | stub                                                                                                                                                                     |
| root selection                                                                | `store ls --json` (`--store`, pointer, default)                                                                                              | wrapper error                                                                                                 | relayed (`cli.ts`)                                                                               | stub                                                                                                                                                                     |
| `list --specs`                                                                | `list --json --specs`                                                                                                                        | wrapper error: `did not emit a single parseable JSON document`                                                | relayed                                                                                          | stub (json, text)                                                                                                                                                        |
| `list`                                                                        | `list --json` (changes mode, `--archived`, `--all`)                                                                                          | wrapper error                                                                                                 | relayed (`rejectTextFailure`, `cli.ts`)                                                          | stub                                                                                                                                                                     |
| `status` (`--change`, positional, none with one change, `--all`)              | `status --json`                                                                                                                              | wrapper error                                                                                                 | relayed (`rejectTextFailure`, `cli.ts`)                                                          | stub (five forms, text and `--json`)                                                                                                                                     |
| `view`                                                                        | `status --json --all`, `list --json --specs`                                                                                                 | wrapper error                                                                                                 | relayed                                                                                          | stub (both calls)                                                                                                                                                        |
| `validate` (change, `--all`, `--specs`)                                       | `validate --strict --json --no-interactive`                                                                                                  | wrapper error                                                                                                 | relayed (`runOpenspecJson`, `cli.ts`)                                                            | stub                                                                                                                                                                     |
| `validate --archived`                                                         | `validate --json --no-interactive --archived`                                                                                                | wrapper error                                                                                                 | relayed                                                                                          | stub (json, text)                                                                                                                                                        |
| `apply`, `instructions apply`                                                 | `instructions apply --json --change`                                                                                                         | wrapper error carried in cospec's refusal                                                                     | relayed (`apply.ts`)                                                                             | stub (json, text)                                                                                                                                                        |
| `new`                                                                         | `new change --json`                                                                                                                          | the reason as the refusal's message (`wrappedNewReason`)                                                      | relayed (`relayTextFailure`, `new.ts`); a document refusal and cospec's own refusals unchanged   | stub (json, text), and a document refusal stays cospec's                                                                                                                 |
| `doctor` relationship                                                         | `doctor --json`                                                                                                                              | finding: `did not emit parseable JSON`                                                                        | finding carries the binary's reason                                                              | stub                                                                                                                                                                     |
| `doctor` store facts                                                          | `store doctor --json`                                                                                                                        | finding: JSON parse error                                                                                     | finding carries the binary's reason                                                              | stub                                                                                                                                                                     |
| `doctor` rule keys                                                            | `schemas --json`                                                                                                                             | finding: `exited 1`                                                                                           | finding carries the binary's reason                                                              | stub                                                                                                                                                                     |
| `__complete`                                                                  | `list --json`, `list --json --specs`, `schemas --json`                                                                                       | silent, exit 1                                                                                                | unchanged: silent on every failure, by contract                                                  | stub                                                                                                                                                                     |
| `archive` (its own `archive` spawn), `feedback`, `config path`, version probe | no `--json` asked                                                                                                                            | not applicable                                                                                                | not applicable                                                                                   | `json-callers.test.ts`                                                                                                                                                   |
| `archive`, `sync-specs`, `apply` (the `validateChange` path)                  | `validate --strict --json --no-interactive <change> --type change` (a legacy change always; a cospec change with a proposal and delta specs) | wrapper error (`did not print one JSON document`), uncaught                                                   | relayed (`runOpenspecJson`, `cli.ts`): none of the three catches it, so it reaches the one relay | stub: `archive c1`, `archive c1 --json`, `sync-specs c1`, `apply c1` and `apply c1 --json` on a cospec change (a legacy `apply` goes to the binary's instructions first) |
| table-parser pre-run (`binaryParseRefusal`)                                   | the argv, in a scratch directory                                                                                                             | reads only whether the binary refused it                                                                      | unchanged: every other answer is discarded                                                       | `json-callers.test.ts` (named)                                                                                                                                           |

`__complete` is the deliberate exception. Its module contract and the
`cospec-shell-completion` spec ("The dynamic completion source fails silently")
say a mid-keystroke helper prints nothing on either stream on any failure, and
the generated scripts send its stderr to `/dev/null`; a text failure takes that
path, exit 1, so its relay is silence and not the reason. `new` relays the
wrapped call's text failure like every other caller: the earlier reason for
keeping it on its own refusal (a refusal document is the binary's failure shape
for `new change --json`) holds only when the binary prints a document, and a
text failure has none. A refusal the binary answers with a document, and every
refusal cospec makes itself before the spawn (unknown type, bad slug,
collision), keep `new`'s own refusal shape. A gated command whose delegated call
text-fails (`validate`, `apply`) relays the reason and no cospec document: the
binary printed none, and the spec already says a command answers with one
document "unless the binary answers in text".

## Goals / Non-Goals

**Goals:**

- A `--json` call the binary fails in text is relayed as the binary's answer for
  every caller, with no per-command opt-in.
- Same stderr text (remedies respelled through the allowlist), same stream, same
  exit code as the binary, shown by differential tests against 1.17.0 where an
  argv makes the binary fail in text, and by stubbed-spawn rows where none does.
- A malformed success document, an exit-0 abort and a failure that says nothing
  on either stream still fail loudly.
- `status --json --change <id> --all` carries the binary's `status` key.
- The comment, `docs/architecture.md` and the docs say what is true about a
  crash.
- The living `openspec-read-passthroughs` requirement for `schema fork` and
  `schema init` says what the code does.

**Non-Goals:**

- Changing `show`'s documented `missing_item` document or `config`'s global
  `--json` handling; the rest of "Existing differences, not changed here".
- Any change to a command's success output or exit code.
- A new cospec document for a text failure.

## Decisions

1. **One rule in the passthrough, no opt-in.** A call with a non-zero exit, an
   empty stdout and a non-empty stderr is the binary's own failure answer and is
   returned as it is. The rejected alternative is another per-command
   `textFailure: true` on `schema which`: it fixes the reported argv but leaves
   every command and every future binary version that answers in text one
   unreviewed argv away from the same wrapper error. `textFailure` is removed
   from `PassthroughOptions`, `PassthroughCommandOptions` and `templates.ts`.
2. **The rule needs all three signals, and says what they cannot tell.**
   `isTextFailure` needs exit non-zero, stdout empty (whitespace counts as
   empty), stderr non-empty. They cannot tell a refusal from a crash: an
   uncaught exception prints a stack trace on stderr, nothing on stdout, exit 1,
   and is relayed exactly as the binary printed it (the unit row names it). What
   they rule out stay violations: an exit-0 answer without the expected document
   (OpenSpec aborts with exit 0), any non-empty stdout that is not one document,
   and a silent non-zero exit. The earlier comment and `docs/architecture.md`
   said the three signals were evidence the binary "refused rather than
   crashed"; that was false and is corrected. This keeps "trust post-conditions,
   never exit codes alone", and means a silent `templates` failure, which the
   opt-in used to relay, now fails loudly; no such answer exists in 1.17.0.
3. **Two front doors, one printing helper.** The audit above found callers that
   parse the document after a failed call and callers that declare a
   post-condition about the document, both of which rejected a text failure
   before the rule saw it. The fix is structural, not per caller:
   - `passthroughOpenspec` skips a caller's post-condition for a text failure
     when `--json` is threaded (the post-condition describes a document the call
     did not print), so no caller's own check can turn the binary's answer into
     a violation. A caller that goes on to parse the document calls
     `rejectTextFailure`, which throws `OpenspecTextFailure`.
   - `runOpenspecJson` carries the same rule for the typed callers and the
     delegated validations, which used `runOpenspec` and so never saw it. A raw
     `runOpenspec` or `spawnOpenspec` is never handed `--json`
     (`test/unit/core/json-callers.test.ts` fails on a new one).
   - `OpenspecTextFailure`'s message is the binary's reason with remedies
     spelled `cospec`, so any place that folds a thrown error into text
     (`doctor`'s findings) reports the reason. `cli.ts` relays one no command
     handled, through `relayTextFailure`, the only code that prints it; every
     command that holds the result calls the same helper.
4. **`forwardCall` stays, unchanged in behavior.** With the general rule,
   commander's parse rejection no longer throws under `--json`, so
   `forwardCall`'s catch is not reached by any current row. It stays as the
   guard for a parse rejection that a caller's own declared expectation (an
   exit-code list) rejects, and because its unit rows in `forward-relay.test.ts`
   pin that contract. Its doc comment says what it is now for.
5. **Differential rows where an argv exists, stub rows where none does.** The
   contract file runs the binary and cospec on the same argv for `schema which`
   (no name; the catch-all via an `openspec/schemas` that is a regular file,
   which the binary answers
   `Error: ENOTDIR: not a directory, scandir '<path>'`), `templates` (unknown
   `--schema`) and the sibling rows, asserting the binary's stdout, stderr (with
   cospec's spelling of any allowlisted remedy) and exit code. The callers in
   the table the binary cannot be driven into a text failure on are covered with
   the wrapped call answered by a `Bun.spawn` stub. The negative rows (exit-0
   empty stdout, exit-1 unparseable stdout, silent exit 1, a crash at exit 0)
   are unit tests on `enforcePassthroughJson`, `runOpenspecJson` and
   `passthroughOpenspec`.
6. **`status --json --change <id> --all` carries the binary's `status` key.**
   The binary's failure document is
   `{changes: [], root: null, status: [{severity: "error", code: "change_error", message}]}`;
   cospec's was `{changes: [], root: null, error}`. The `error` key stays and
   `status` is added (additive JSON documents), and a key-oracle row in
   `cli-surface.test.ts` compares the two documents. Text mode is unchanged (see
   "Existing differences").
7. **The `schema fork`/`init` requirement is modified, not the code.**
   `commands/schema.ts` wraps both and `store-awareness` specs `schema init`;
   the living requirement said they SHALL NOT be wired. The only refusal left is
   a destination that is one of the 11 canon types. The delta modifies the
   requirement text, keeps every scenario name and adds two scenarios.

## Existing differences, not changed here

Each is a difference between cospec and the 1.17.0 binary that predates this
change, is not a text failure the passthrough relays, and is left as it is. Both
outputs are exact; `passthrough-text-failure.test.ts` section 3 pins them.

1. **The table parser's own refusal prefix** (`list`, `status`, `context`,
   `instructions`, `config`). Exit 1, nothing on stdout, both:

   ```text
   binary: error: too many arguments for 'list'. Expected 0 arguments but got 1.
   cospec: cospec list: too many arguments. Expected 0 arguments but got 1.
   binary: error: option '--change <id>' argument missing
   cospec: cospec status: option '--change <slug>' argument missing
   binary: error: option '--code-workspace <path>' argument missing
   cospec: cospec context: option '--code-workspace <path>' argument missing
   binary: error: unknown option '--bogus'
   cospec: cospec status: unknown option '--bogus'
   ```

   `workset open` with no name (the handover pre-validation) prints
   `cospec workset open: missing required argument 'name'` and
   `cospec workset open: usage — cospec workset open <name>` where the binary
   prints `error: missing required argument 'name'`. (The full set of twelve
   argvs is in the test.) `status --json extra` is also a positional change name
   to cospec: the binary prints
   `error: too many arguments for 'status'. Expected 0 arguments but got 1.`;
   cospec prints a `change_error` document naming `unknown change 'extra'`.

2. **cospec's own unknown-change message** in `status --json` and
   `instructions apply`. Exit 1, the `change_error` code on both:

   ```text
   binary: Change 'nope' not found. Available changes:\n  c1
   cospec: unknown change 'nope'
   ```

   Text form of `instructions apply --change nope`, binary stderr:
   `- Generating apply instructions...` then
   `✖ Error: Change 'nope' not found. Available changes:` and `  c1`; cospec
   stderr: `cospec apply: unknown change 'nope'`.

3. **The text-mode `list --specs --all` prefix.** Exit 1, both:

   ```text
   binary: ✖ Error: --archived and --all can only be used when listing changes.
   cospec: cospec list: --archived and --all can only be used when listing changes.
   ```

   The `--json` form matches byte for byte.

4. **The `--store` failure document on `schema` and `templates`.**
   `store-awareness` makes a failed explicit selection fail with cospec's
   document. Exit 1, both:

   ```text
   binary: (stderr) error: unknown option '--store'
   cospec: {"status":[{"severity":"error","code":"no_registered_stores","message":"unknown store 'nope' — register it with 'cospec store register <path>' or check 'cospec store ls'. Registered stores: (none registered)","target":"store.id","fix":"Run cospec store setup nope or cospec store register <path> first."}]}
   ```

5. **`show --json` with no item.** Exit 1, both:

   ```text
   binary: (stderr) Nothing to show. Try one of:\n  openspec show <item>\n  openspec change show\n  openspec spec show\nOr run in an interactive terminal.
   cospec: {"status":[{"severity":"error","code":"missing_item","message":"an item name is required (cospec show <change-or-spec>)"}]}
   ```

6. **`config … --json` accepting a global `--json`.** `config path`, `get`,
   `set`, `unset`, `reset`, `profile`: the binary rejects the option; cospec
   answers with its own envelope.

   ```text
   binary: exit 1, stderr: error: unknown option '--json'
   cospec: exit 0, {"version":1,"command":"config path","path":"<config.json>"}
   ```

   (`config get x --json`: cospec exit 1,
   `{"version":1,"command":"config get","key":"x","value":null,"found":false}`).

Also recorded, found while closing (a) and not in the directive's list: the text
form of the `status --all`/`--change` mutex refusal. Binary stderr
`✖ Error: The --all and --change options are mutually exclusive.`; cospec stderr
`cospec status: The --all and --change options are mutually exclusive.`

## Risks / Trade-offs

- A binary version in `>=1.0.0 <2.0.0` that prints a partial document and then
  fails is still a violation (non-empty stdout); one that fails with a stack
  trace on stderr and nothing on stdout is relayed as printed, which is what
  bare `openspec` shows.
- Bypassing a caller's post-condition for a text failure could hide a caller
  that forgot to check: the audit above lists every caller that parses stdout
  after a call, each now checks or throws, and the one that did not
  (`workset open`'s pre-flight) was found by this change and is covered.
- The silent-failure edge changes for `templates` (relayed → violation) →
  documented in decision 2, covered by a unit row; no real answer of the pinned
  binary is affected.

## Operational surface

The surface is a CLI answer, not a service. There is no bind address, container
or runner, secret, or connection limit. Binary versions and arches are
unchanged: the wrapped `@fission-ai/openspec` stays pinned at 1.17.0 and the
accepted range stays `>=1.0.0 <2.0.0`; the rule reads only the exit code and the
two streams of the spawned process, so it holds on every release target.
