---
name: cospec-archive-change
description: Archive a completed change — validate, merge specs, verify, and fan blockers out. Also use when the user says "cospec archive" or "openspec archive".
license: MIT
compatibility: Requires the cospec CLI (@aligned-team/cospec).
metadata:
  author: cospec
  generatedBy: cospec@1.0.0
  contentHash: sha256:151b1c20db24fbee47e10ae0c9b535ff0af33d454decefe89b1983e002f99c54
---

Archive a completed change. `cospec archive` validates it, merges its spec
deltas into the living specs, verifies the move actually happened, and fans
blocker check-offs out to sibling changes — as one coupled step.

**Project check:** These steps expect a project that already uses cospec. Before
the first step that writes anything (`cospec new`, `cospec archive`,
`cospec sync-specs`, or authoring an artifact file), confirm the project has a
root: run `cospec list --json` (with `--store <id>` when a store is selected,
since the store is then the root) and read `root`. A root object means the
project is set up. `"root": null` means it is not — there is no `openspec/`
directory here, and a write such as `cospec new` would create one as a side
effect. The command also exits non-zero, which is that answer rather than a
broken CLI, so read the JSON instead of retrying or working around it.

One `"root": null` is not about setup: when a `status` entry's `message` starts
with `Declared in` or `Invalid store declaration in` and names this project's
`openspec/config.yaml` (or `config.yml`), the project does use cospec through a
store it declares, which this machine cannot resolve (the store is not
registered, or the `store:` line is malformed). Do not treat it as uninitialized
and do not take either branch below: stop before writing and show the user that
entry's `message` and `fix`.

Otherwise, with no root, what happens next depends on how this workflow was
reached:

- **Auto-selected**: you chose this workflow yourself, without the user naming
  cospec, naming this skill, or running its command. Stop using cospec and
  answer the request normally, as you would with no cospec installed. Do not ask
  them to set anything up and do not mention cospec setup.
- **Explicit cospec request**: the user named cospec, named this skill, or ran
  its command. Stop before writing and ask how to proceed: set this project up
  (`cospec init`), target a store they already have (`--store <id>`), or
  continue without cospec for this request. Wait for their answer.

In both branches, never create the root as a side effect: do not run
`cospec init` until the user asks for it, do not hand-create `openspec/` files,
and do not let a command create it.

**Choosing a change:** When a step asks you to choose among changes and the
choice is not obvious, run `cospec list --json` (with `--store <id>` when a
store is selected) and keep its order, which is most recently modified first.
Never pass `--sort name`. Present the top 3-4 changes as options, each showing
its name, its type, its gate state, its task progress (for example "0/5 tasks",
"complete", or "no tasks"), and how recently it was modified, read from the
`lastModified` field. Mark the first option "(Recommended)", since the most
recently modified change is the likeliest one. Ask the user to pick, and never
guess.

## 1. Select the change

If the user named one, use it. Otherwise run `cospec list --json`: if exactly
one active change exists, use it and announce `Using change: <slug>`. When
several active changes exist, choose as **Choosing a change** above says.

**Load the project's archive inputs before the archive checks.** After the
change is selected, run

```
cospec instructions archive --change "<slug>" --json
```

with `--store <id>` when a store is selected, as for every command here. This
lookup is advisory and optional: it only supplies extra prompt inputs, so it
must never block archiving. If it exits non-zero or returns invalid JSON,
continue the archive workflow with no context and no operation guidance. Do not
report an error and do not stop.

A successful response may omit both optional fields. Treat `context` as a
required prompt-level input: read and consider it, and apply relevant project
facts, conventions, and constraints. Treat `operationGuidance` as optional
additive advice: read and consider every entry, and follow entries that are
applicable and compatible with the built-in archive workflow.

Keep both fields separate from built-in steps, explicit user choices, resolved
paths, CLI checks, and command contracts. If context conflicts with one of those
controlling inputs, report the conflict and preserve the controlling value. If
guidance is inapplicable or conflicts with a controlling input, do not follow it
and explain why. Do not infer replacement paths, skipped prompts, or flags from
either field, and do not copy their text verbatim into specs, change artifacts,
or archive summaries unless the user separately asks for it. These are
prompt-level behavior contracts, not enforceable checks.

## 2. Check task progress

Run `cospec list --json` and find the one `changes` entry whose `name` is the
slug exactly. Its `totalTasks` and `completedTasks` count every file the
change's schema tracks — custom artifact names, output paths, and globs
included — so do not infer completion from artifact status or from whether a
top-level `tasks.md` exists. Only `x`/`X` boxes count as done, and plain bullets
under `## Workflow follow-up` are not tracked. If the lookup fails, returns
invalid JSON, omits or duplicates the change, or returns counts that are not
nonnegative integers with `completedTasks <= totalTasks`, report the problem and
stop before archiving.

If `completedTasks` is below `totalTasks`, show how many are incomplete and ask
the user whether to proceed (see step 4 for the flag). A `totalTasks` of zero
needs no task warning.

## 3. Archive

```
cospec archive <slug>
```

Relay the summary it prints verbatim: what was archived, which spec deltas were
applied (`+a ~m -r →n`) or skipped, which sibling changes had blocker boxes
checked, and which changes are now unblocked.

A change that introduces a brand-new capability (no living spec yet) may ADD
requirements there, and a REMOVED there is a no-op the merge warns about;
`cospec validate` refuses a MODIFIED or RENAMED op targeting it before archive
ever runs the merge.

A change whose specs were synced early with `$cospec-sync-specs (Codex) or /cospec-sync-specs (other agents)` archives as a
no-op merge: the summary says the specs were already in sync, and both hard
gates (`archive/verification-incomplete`, `archive/scenario-preservation`) still
run.

## 4. On failure

If it exits non-zero, relay the error output verbatim. Do NOT hand-`mv` the
change directory into `openspec/changes/archive/`, and do NOT re-run with a flag
you do not understand:

- "archived nothing (exited 0 but aborted)" means the spec deltas did not apply
  — fix the delta errors it printed, or, if this change genuinely should not
  touch specs, re-run `cospec archive <slug> --skip-specs`.
- Required artifacts that were never written block the archive. Write each file
  it names, or re-run with `--force-incomplete` only after the user confirms the
  change is archived unfinished. The flag never lifts `verification.md`.
- Incomplete tasks block the archive. Finish them, or re-run with
  `--force-incomplete` only after the user confirms the remaining tasks are
  intentionally abandoned.
- A blocking condition in the spec merge (for example a capability retirement it
  could not complete) is a failed sync: stop there. The change stays in place
  and nothing has moved, so the user can fix the condition and archive again.
  Never finish the move by hand with the living specs unchanged.

## 5. Retiring a capability

A change whose REMOVED operations take the last requirement out of a capability
is retiring that capability, and the merge deletes its
`openspec/specs/<capability-path>/spec.md` outright (the file's `## Purpose`
goes with it). That only happens when the change's `.openspec.yaml` declares
`retire_capabilities: true`. Without the marker the merge refuses rather than
leaving an empty `## Requirements` section behind — so if archive reports that,
the fix is either to add the marker (when the retirement is intended) or to keep
at least one requirement in the delta.

When a capability is retired, say so in the summary: name the deleted `spec.md`,
quote its Purpose, and tell the user how to recover it (a `git checkout` of that
path when the spec lived in this checkout).

Never bypass validation. If a change is reported as now unblocked, offer to
`$cospec-apply-change (Codex) or /cospec-apply-change (other agents)` it next.
