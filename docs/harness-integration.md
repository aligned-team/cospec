# Harness integration

cospec generates agent files by **direct project-file injection** — the same
model OpenSpec uses. No marketplaces, no plugin packages. Files land in the
repo, with one deliberate home-directory root: `minimax-code` reads its skills
only from `~/.minimax/skills`, so cospec writes them there. Global prompts
(`~/.codex/prompts`), `CODEX_HOME` and `~/.claude` stay out of scope. Shell
completion is not a harness file: `cospec completion install` writes one outside
the repo only when asked (see `apps/docs/guide/installation.md`). A Claude
marketplace plugin could be layered later without changing this contract.

## What gets written

Twelve workflows — `propose`, `new`, `continue`, `ff`, `apply`, `verify`,
`archive`, `bulk-archive`, `sync-specs`, `explore`, `onboard`, `update` —
single-sourced in `canon/workflows/*.md` and rendered per harness. This is
cospec's full opsx 1.17.0 parity set: every live opsx workflow (`propose`,
`new`, `explore`, `continue`, `apply`, `ff`, `sync`, `archive`, `bulk-archive`,
`verify`, `onboard`, `update`) has a cospec-adapted counterpart — `sync` maps to
`sync-specs` (see below). By default every configured harness gets the full
twelve. A narrower set (`core` or `custom`) and a `delivery` mode apply only
when set explicitly, by `cospec init --profile` or a `profile` / `delivery` key
present in the machine-global config; see
[Harness setup](https://cospec.aligned.team/guide/harness-setup#choosing-the-workflow-set).

The exact per-harness file tree each `cospec init` writes, the slash-syntax
substitution, the restart/reload notes, and the smoke-test checklist are owned
by the site: [Harness setup](https://cospec.aligned.team/guide/harness-setup).
This page covers what each generated workflow body actually does and the canon
internals behind it — content the site intentionally keeps at a higher level.

Workflow bodies are single-sourced from `canon/workflows/*.md`; the manifest
`canon/workflows/harness.yaml` carries only their identity (`id`, `command`,
`skill`, `title`, `takesArguments`). _Where_ a body lands is declared once, per
tool, as a row of `HARNESS_TABLE` in `apps/cli/src/harness/adapters.ts`, and
nothing else keeps a copy of a layout fact. A row declares:

- **Skills.** `skillsDir` (project) or `globalSkillsDir` (home-relative, used
  only when there is no `skillsDir`), the skills root; `legacySkillsDirs`, the
  older skills roots that detection and the leftover scan read.
- **Commands.** `commands` (`dir`, `namespacing`, `file` template with
  `{command}`, `extension`, `serializer`, an optional `frontmatter` builder and
  `injectArguments`, the placeholder `$ARGUMENTS` or `$@`).
- **Spelling.** `invocationPrefix` (`/` or `@`), `bodyDialect` (what its command
  bodies say), `skillDialect` (what its skill bodies say, when different), and
  `skillInvocationPrefix` (`/skill:` for Kimi).
- **Install state.** `rulesPath` (Codex's prefix-rule allowlist),
  `requiresIdeRestart`, `detectionPaths`, `setupNote`, `setupNoteSurface`,
  `searchAliases`.
- **Migration.** `legacyToolRoots` (`root`, `needsConsent`, `timing`,
  `consentNotice`), `legacyCommandPaths` and `legacyGlobalPrompts`, which the
  leftover scan reads.

Dialects (`BodyDialect`): `canonical` writes `/cospec:<id>`, `flat` writes
`/cospec-<id>`, `shared` writes `$cospec-<id>` in Codex and `/cospec-<id>`
elsewhere, `skill` names the skill with `skillInvocationPrefix`, and `prose`
asks the tool by skill name. Serializers (`CommandSerializer`): `markdown`
carries YAML provenance frontmatter; `toml` (Gemini, EasyCode),
`markdown-header` (Cline, Zoo Code) and `plain` (Command Code, Kilo Code) carry
none, so they are tracked in `openspec/.cospec-manifest.json` like
`.cospec-target` and the Codex rules file.

`init` (the `--harness` value list and its aliases, detection paths, leftover
scan roots, setup notes, the receipt line naming the rows that share one skills
root), `update` (skills, legacy and rules roots for detection, the removal roots
manifest keys are contained to, and the command extensions its orphan sweep
matches), and `doctor` (scan roots, the files its frontmatter and reference
checks read, the row a file belongs to, and the invocation prefix its references
are spelled with) all read the table. A new tool is a new row. Anything a row
cannot express is a `harness/` dialect, serializer or helper, never a branch in
`commands/` (`no-tool-branches.test.ts` fails on a tool-id literal there and on
an imported constant holding one); `harness-matrix.test.ts` compares each
production row's render with the pinned oracle. A shape no production row uses
yet is exercised by a unit test through a fixture row passed via
`RenderOptions.adapters`.

The opsx leftover scan (`isLeftoverCandidate` and `leftoverScanFiles` in
`harness/leftover-classify.ts`, which `init` and doctor's `opsx-leftover` and
`opsx-leftover-kept` checks read) is wider than doctor's harness-file read,
because upstream's own command paths (`.claude/commands/opsx/<id>.md`,
`.opencode/commands/opsx-<id>.md`) are not cospec's and provenance, never the
path, decides what is a leftover. It reads every `.md` file under each top-level
dir that holds a row's skills or legacy skills root, each row's files with its
command extension under its commands dir (the `.toml`, `.prompt` and
`.prompt.md` ones included), the top-level folder of every released path
(`RELEASED_GENERATED_PATHS`, which adds `.kimi/skills` and
`.windsurf/{skills,workflows,commands/opsx}`, 46 paths no row's roots reach),
every path a row's `legacyCommandPaths` names (so each tool's legacy
slash-command locations, directory-scoped names such as
`.claude/commands/openspec/` among them), and the shared `.agents/skills` root.
Every project scan descends with one bounded walker, `walkProjectFiles` in
`harness/scan-walk.ts`, which doctor's harness-file read and its `stale-sidecar`
check use too, so none can drift from its two boundaries. First, a directory
holding its own `.git` entry (a `git worktree add` checkout, where `.git` is a
file, or an embedded clone, where it is a directory) is never descended into;
the same holds for a scan root that holds its own `.git`, sits inside a
directory that does, or is a symlink resolving into one, and the deleter
re-checks that test on the path and its resolved target immediately before every
delete. Second, a scan root is never read if it resolves (symlinks followed)
outside the project, checked by realpath containment so a multi-segment root
(`.agents/skills`) is caught whichever segment is the link, while a symlink
resolving back inside the project is harmless; removal re-checks the containment
too. A directory the walk cannot list for a permission or path-type errno is
handed to the walker's `onUnreadable` callback: under a root the scan walked
before edit-aware cleanup, `init` reports it under `Failed:` (and exits 1)
rather than hiding it, and without a callback the error propagates; under a root
only the released paths add (`.kimi`) it is passed over, as that scan never read
it. The scan only finds candidates and judges them (`classifyLeftovers`:
removable, or kept with a reason); it never deletes. Every deletion of another
tool's file goes through the one deleter, `harness/leftover-remove.ts`
(`removeLeftover`, `stripReleasedBlock`, `dropLegacyCopy`, `pruneLeftoverDirs`),
which takes a target and a rule, never a verdict, and decides again from the
bytes it reads itself: `lstat` the leaf (a link is kept as
`changed-during-run`), containment, `open` with `O_NOFOLLOW`, `fstat` a regular
file, read through the handle, apply the rule (`removalProof`), check
containment again, compare the handle's identity, size and times with `lstat`,
then `unlink`. A file changed between the scan and that read is therefore kept,
never deleted on the scan's say-so; the remaining window is the few instructions
between the final compare and the `unlink`.
`test/unit/harness/leftover-delete-sites.test.ts` fails on any other site in
`commands/{init,doctor,update}.ts` or `harness/*.ts` that unlinks or rewrites
such a file, through `node:fs`, Bun's runtime API (every member but the
read-only `Bun.TOML`) or an import of `child_process`. After the files go,
`pruneLeftoverDirs` removes a deleted file's folder and each
`legacyCommandPaths` directory entry's folder once nothing is left in it, with
`rmdir` alone, never recursively, and never when it is a link or leaves the
project. The pre-opsx releases wrote three commands (`openspec-proposal.md`,
`openspec-apply.md`, `openspec-archive.md`) straight into `.clinerules/` and
`.qwen/commands/`; the `cline` and `qwen` rows name them by exact path
(`LEGACY_THREE_COMMAND_FILES` in `harness/adapters.ts`), never a wildcard,
because `.clinerules/` also holds the user's own rules.

Two behaviours sit outside the table on purpose. Init merges cospec's permission
into `.claude/settings.json` only when `claude` is selected, and selects
`claude` on a fresh repo where nothing is detected. The receipt's closing hint
is not Claude-only: `receiptHintLines` passes its lines through the first
selected row's body dialect and invocation prefix with `transformBody`, so it
reads `/cospec:propose` for Claude, `/cospec-propose` for OpenCode, and
`$cospec-propose (Codex) or /cospec-propose (other agents)` for the shared
roots. A `prose` row gets the ask-by-name form.

Shared skills roots are arbitrated in `harness/shared-root.ts`: a group of
selected rows that resolve to one root gets exactly one writer, chosen by
upstream's precedence, and `generate()` writes a marker,
`<root>/.cospec-target`, naming it. Detection on `update` and `doctor` reads the
same arbiter. The home skills root (`globalSkillsDir`) is a managed root:
`generate()` writes it under `USERPROFILE`, `HOME` or the OS home directory,
prunes only cospec-authored orphans there, and never records a home path as a
manifest key. A `generate()` dry run (`--check`, doctor) reads the home root and
never writes it.

Legacy roots move by row data plus one mover in `harness/legacy-skills.ts`,
ported from upstream's `migrateLegacyToolDirs`: OpenSpec-managed files move from
each `legacyToolRoots` entry to the row's current root, `before-generation`
entries first and `after-generation` ones after cospec's replacement exists.
Consent comes from `needsConsent`, not from the row's name. `init` moves a
selected tool's root without asking, because selecting it is the consent;
`update` asks only on an interactive terminal without `--json` or `--force`, and
a "no" leaves the root and reports it. A cospec-authored skill in a legacy root
follows the managed-file rule: it is removed only while it is unedited, body and
header (`classifyManagedMarkdown`).

Failures are isolated per file. `generate()` catches only the errno codes
`EACCES`, `EPERM`, `EROFS`, `ENOTDIR` and `EISDIR` on a write, sidecar or
removal (and `EEXIST` from `mkdir`, a file where a directory belongs), records
`{ path, error }` (`error` is `<code>: <syscall> <path>`), skips that file's
manifest entry so the next run retries it, and continues; init and update print
a `Failed:` block and exit 1. `init`'s own writes (`containedWrite`) isolate the
same errnos, so a read-only `settings.json` or `mise.toml`, an unwritable
`openspec/` or a `.claude` that is a regular file is a `Failed:` entry and a
printed `--json` document, not a bare errno. Any other error propagates.

Every generated write, sidecar write, manifest write and orphan delete goes
through `assertInsideProject` (`harness/scan-walk.ts`) right before the
operation: `commands/update.ts` `put`/`drop` for the generated files,
`writeManifest` in `core/managed-files.ts` for the manifest, and
`containedWrite` in `commands/init.ts` for the scaffold folders, `config.yaml`,
`.claude/settings.json` and the three gate files. It judges the deepest existing
ancestor by realpath (`realPathByName` in `core/real-path.ts`, the one way
cospec takes the real path of what may be a file: Bun on macOS can answer a file
with several hard links with another of its names while the machine is busy with
file-system work, the name the kernel cached last. The helper asks the runtime
first, with the call the site made before, and keeps its answer unless it is
shown wrong. On macOS, for a file of several links, the links at the end of the
path are followed by hand to the folder the path leads into, a relative link's
text walked one name at a time as the kernel walks it, and an answer that does
not name, in that folder and not through a link to it, the entry on disk the
path opens there is replaced by that folder's real path joined with the entry's
name as it is on disk. The entry is the path's name, or one equal to it under
JavaScript's case and Unicode folding, or else, where the volume folds as
JavaScript's lower case does not (`STRASSE.md` for `straße.md`, `ﬁ` for `fi`),
the one entry that is the file (device and inode, among at most 1024 entries); a
folder Bun refuses (mode 111 or 311) is found in its parent the same way. No
entry is found when the folder cannot be listed, holds more entries, or holds
two links of the file. Then, when either name is not ASCII, an answer whose name
in that folder is the file itself is kept, and any other answer is replaced by
the folder joined with the name as the path spells it, not as it is on disk. On
every other system, and for a file with one link or a directory, the runtime's
call is the helper. Every refusal is the runtime's own. The check after the call
is total: anything it throws, a step it cannot do, and a link on the way the
process may not read (mode 000, which the kernel follows but `readlink` refuses)
keep the runtime's answer, right or wrong, as before the helper), so a directory
linked outside the project is refused (an `OutsideProjectError`, recorded in
`failed` with the other isolated failures) while a link resolving back inside is
followed; home-scoped files are exempt from containment but still refused when
they loop (`assertNoLinkLoop`, through `put`/`drop`'s `refuseLoops`). The walk
up passes only a missing path, a path below a directory the process may not
search, or a real directory or file it may not resolve; a link that exists but
cannot be resolved (unreadable target, dangling) is refused as leaving the
project, a link loop is a `LinkLoopError` (its own message, still a refusal,
`isLoopRefusal`), and any other errno propagates. A loop is the same refusal in
a plan and a run on every path a run reads or writes, never a bare `ELOOP`: a
manifest that loops is not up to date (`manifestUpToDate`) and is refused by its
containment check; a Copilot cloud path that loops fails its path guard with the
loop message and, because `main` ended every mode there, is a failed file for
`update` too (`cloudLoop`: it blocks cleanup and holds every move); a loop at
the shared root's marker is no ownership signal (`isProjectPath`), so the
marker's write refuses it; a root config file that loops is recorded in
`unreadable` as one that cannot be read is. `doctor` reports a refused path as a
`refused-path` ERROR, a WARNING for a Copilot cloud file that links out (as
`update` only warns), and a root config file it cannot read as an
`unreadable-file` ERROR. What `containedWrite` returns is what the receipt and
`--json` report: a refused file is never a merged permission, a written schema
or a gate file written. `reachesWithoutLink` is the binary's own
component-by-component link test, used for the one `openspec/AGENTS.md` probe.

Cleanup is all-or-nothing per run for every removal, and per tool for the moves
after generation. `generate()` decides `cleanupBlocked` once, after its writes
and before its first removal, from every write that failed: its own, the
manifest (its containment and a `probeWrite` of its folder and of the file
itself when it is there, asked ahead of the removals though the manifest is
written after them), and the files of `init`'s own setup (scaffold folders, gate
files, Claude settings, written or read), which `init` handles before generating
and passes in as `setupFailures`. A manifest whose bytes already equal the run's
(`manifestUpToDate`; known before the removals when no record of a path no
longer emitted is pending) is neither written, checked nor probed. When any
write failed it removes nothing, plans the removals in a dry run into `withheld`
for the receipt's `Cleanup skipped` line, and keeps those files' manifest
entries; `init` then skips `--remove-opsx` removal and block stripping on
`generation.writeFailed` (`cleanupBlocked`, or a manifest write that failed
after its probe passed, which also sets `setupBlocked` and prints
`Cleanup stopped`; the manifest is written before the `.codex/skills` migration
so that holds the migration too, and its staging file is removed). A Copilot
cloud failure follows the binary per command: a failed GitHub Copilot setup for
`init` (`cloudFailureBlocks`), one warning for `update`. Only a failure writing
a file blocks: the failed-tool set, `setupBlocked` and the `.agents/skills` test
read the failures recorded up to the decision (`writeFailures`), so a removal
that is itself refused (a Copilot cloud removal guard included) goes to `failed`
after it while the run's other removals and moves proceed. Every read, removal,
strip and move goes through one `failureRecorder` (`commands/update.ts`; the
legacy moves take it as `OnFailure` in `harness/legacy-skills.ts`): a refused
link or an `isolatedWriteFailure` errno is a failure of its own file, anything
else propagates. Every read of a file cospec manages or measures goes through
`core/managed-read.ts`, never a bare `readFileSync`, `existsSync` or
`readdirSync` whose errno nothing isolates: `readManaged` (and `listManaged`,
`statManaged`) answers `absent` for `ENOENT`, `ENOTDIR` and `ELOOP` (a loop is
PR 6's refusal where a write meets it), `unreadable` for `EACCES`, `EPERM` and
`EISDIR`, and rethrows every other errno, except when the read replaced an
`existsSync` gate and passes `{ existenceTest: true }`: then any failure but a
permission one means the file is not there, as `existsSync` answered, so no
input the code before it answered ends a run; `readEvidence` and `statEvidence`
are always that, and read a file whose presence is evidence: a path a directory
nothing may search hides answers `unmeasured`, with that directory, and is no
evidence. A read outside `generate()`'s own per-file isolation records the file
in a `ReadFailures` collector (`GenerateOptions.readFailures` carries a
caller's, deduped by path) in the role it plays: `blocks: true` for a read that
decides what a run writes or keeps (detection, the installed set, the marker,
the manifest, the Copilot decision, `mise.toml`), which `generate()` folds into
`failed` before cleanup is decided and counts as a failure no tool owns;
`blocks: false` for a read that only decides one removal or move, which is
listed after and blocks nothing. A new read takes the collector and the role,
and a new walk passes `onUnreadable`. `isOutsideProject` throws for
`EACCES`/`EPERM` (`containmentOf` answers it), so a mode-000 path is unreadable
on macOS and Linux alike and never "outside the project". An unreadable manifest
is not an absent one: `generate()` measures no frontmatter-less file against it
and does not rewrite it. A file a permission hides, a directory above it that
nothing may search, is a third answer beside present and absent, and what cospec
could not measure changes nothing it can measure (design D13 of
`unreadable-managed-files`): for everything a run can measure, what it writes,
creates, rewrites, removes or moves, its exit code and `doctor`'s findings are
what they were when `existsSync` read such a file as absent. No directory proves
what is below it, whatever its name (`readEvidence` and `statEvidence` answer
`unmeasured` and record nothing). `workflowPresence` answers `installed` (a
skill or command the run read) or `unknown` (one it could not read: an
unreadable file, or one a hidden directory holds): `generate()` renders the
profile's set plus the installed ones only, so nothing of an unknown workflow is
written in any surface, and renders once more per unknown workflow to find the
files whose text depends on it, which it holds (`GenerateResult.held`: measured
as a probing plan measures them, never written; `--check` counts one that would
change). Only the outcome that depends on the unknown workflow is held: a plan
measures a held file against every text it could have been given (2^n - 1 more
renders for the n unknown workflows its text names), and where every candidate
gives the same outcome (absent, edited by its own hash, foreign, or different
from all of them) it reports that outcome with its own label, so `--check`,
`--dry-run` and `doctor` keep the finding. A legacy copy goes only once its
replacement is on disk and current after the run (`MigrateOptions.current`,
`emittedPaths(results, held)`), so a held replacement keeps its copy; a copy
kept with no current replacement carries `noReplacement: true` in `migration`
and its own receipt line (`migrationLines`), never the line for a copy that
differs. A write to a hidden path fails as before and a plan plans nothing for
it; a removal of a hidden path (a tracked file, an orphan, the delivery prune, a
sweep's base directory) is not made and keeps its manifest record; a legacy copy
a hidden directory holds (a `.codex/skills` copy, a legacy tool-root file) is
not moved or removed and is noted as not measured. Only two hidden places are
left to the leftover scan's `recordRead` (edit-aware-leftover-cleanup decision
U) and never noted as not measured: an OpenSpec skill folder in a home skills
directory (`removeOrphanMarkdown` passes it over) and the global prompts folder.
A hidden folder under a project's managed skills base is noted as not measured
whatever its name, an OpenSpec-named one included, since it could hold anything
(exit codes and tree stay as before). `workflowPresence` reads a workflow's
surfaces in the old order (each skills base, then the command) and stops at the
first one read as cospec's, so a surface the old `some(…) || …` never read is
neither read nor recorded; every read that replaced a short-circuiting one keeps
its order and stopping point. Every read on a `generate()`, `init`, `update` or
`doctor` path is a row of `test/unit/read-site-inventory.test.ts`, which names
what it reads and the measuring helper it goes through or why it needs none. Its
scope is the import graph of `update`, `init`, `doctor` and `harness/`: every
module they reach that touches the file system is inventoried, or named in
`OUT_OF_SCOPE` with the reason. A new read fails it until its row is added, and
so does a read the scanner cannot count (a default import of `node:fs`,
`require`, `createRequire`, `import.meta.require`, `process.getBuiltinModule`, a
dynamic `import()` of a read module or of a computed specifier, a `Bun` member
that is no known non-read one, a read passed as a value, a call split across
lines, `fs.promises`). What a run could not measure is noted in `ReadFailures`
(`addUnmeasured`), never a failure: it blocks nothing and changes no exit code,
and is told once, under `Not measured (left as they are):` and as `notMeasured`
in `--json` (only when there is any), and by `doctor` as an `unreadable-file`
finding for the directory, whose drift, missing-file, outside-the-profile and
would-install findings are otherwise the ones it made before. A refused
`config.yaml` is the binary's `createConfig` `skipped` (receipt
`Config:  skipped`, `--json` `config.skipped`), not a failure, unless
`--language` needs it. The legacy tool-root moves after generation follow the
binary, which moves each tool that set up whichever other tool failed:
`afterGenerationMoves` (`commands/update.ts`) runs them for every selected row
without a failed file (`GenerateResult.failedTools`) and plans a failed row's in
a dry run for the receipt. A failed write that belongs to no tool (a schema, the
manifest, a gate file) sets `GenerateResult.setupBlocked`, which keeps every
tool's in place, and the `.codex/skills` migration is held back by that, by a
failed codex row, and by a failed file under `.agents/skills`. The moves before
generation (`.kimi`, `.windsurf`) run before any write, so no failed write gates
them; `update` and `init` hold them only when `setupReadsBlocked` (a dry run of
the generation) finds a read that decides what they write failing: they move
nothing, the receipt says `Cleanup skipped` and no `Migrated` line, and
`migration` and a plan's `changes` carry none of them. Held, `init` plans the
roots it would have moved and reads no other (`moveLegacyToolRoots`'
`asApplied`): `.windsurf` only for a selected `devin`. A `--dry-run` or
`--check` runs the same containment check and, with `probeWrites`, asks the file
system (`probeWrite`: `access` on the nearest existing directory, then a
directory or an immutable file already at the path; `probeRemove` for a removal
or a move, in `harness/scan-walk.ts`) whether each write, delete and legacy move
would be allowed, so it lists the permission, path-type or immutable-file
failure a run would meet and withholds the removals as the run does. Every write
and removal goes through `attemptPlanned` (and the plan branches of
`migrateLegacySkills` and `moveOne`): a plan whose attempt is refused or fails
the probe still records what the operation would do, so `--check` names the
drift `main` named for every class, a Copilot cloud write or removal included.
An up-to-date file is never written, so never probed; the manifest is compared
through `normalizeEquivalent` too. A plan sets a manifest it could not write
aside (`uncountedManifestFailure`) and plans again counting it
(`countManifestFailure`) only when `manifestHoldsBack`: a removal, the
`.codex/skills` migration or a legacy move after generation is pending, the only
steps a manifest written last can hold back. A manifest-only difference keeps
`main`'s verdict; a real run always counts it. A plan cannot foresee an ACL that
denies the change or a race. `doctor` does not probe and never counts the
manifest. A removal that leaves an edited file in place has `preserved-modified`
and no sidecar (`isKeptEdited`): it is a kept file in the receipt,
`update --check` and `doctor` (INFO `kept-edited`), never drift.
`normalizeEquivalent` is the equivalence in the protocol above. Tool ids may be
retired: `HARNESS_ID_ALIASES` in `adapters.ts` maps `windsurf` to `devin` before
the `--harness` list is checked.

The oracle the rows are checked against is the pinned binary's own output, not
cospec's. `apps/cli/test/fixtures/upstream-init/<id>.json` records each
`init --tools <id>` run (the argv, global config, exit code, stdout, stderr and
every file's path, length, sha256 and wrapper head, with sandbox paths respelled
`<HOME>` or `<PROJECT>`). `test/contract/support/upstream-init-capture.ts` takes
those captures in a private sandbox, and `upstream-init-fixtures.test.ts`
re-takes every capture to prove the committed files match the pin. After a pin
bump, re-take them with
`COSPEC_FIXTURE_WRITE=1 bun test test/contract/upstream-init-fixtures.test.ts`
and run `mise run format:fix`.

## What each workflow does

- **propose** — parse `<type>: <desc>` or ask via the eleven-type table; run
  `cospec new`; loop `cospec status --json` → `cospec instructions <artifact>` →
  write the artifact, until every `apply.requires` artifact is done. Each
  artifact in the status JSON carries `ready` (its `requires` are all done, so
  it can be authored next) alongside `done` and `required`, so the loop can pick
  what to write without re-deriving the dependency graph. A change with no
  artifacts yet carries `artifacts: []`, and its `next` names the first one to
  write.
- **new** — scaffold-only entry point: pick the type, run
  `cospec new <type> <slug>`, print the typed artifact plan and the first
  artifact's instructions, then **stop** without authoring anything. Hands off
  to `ff` (author everything in one pass) or `continue` (author one artifact at
  a time).
- **continue** — resume the propose loop for a partially-built change.
- **ff** — fast-forward: run the propose author-cycle on an already-scaffolded
  change until every `apply.requires` artifact is done, then
  `cospec validate <c> --strict` and hand off to `apply`. Never re-scaffolds and
  never adds an artifact the type's plan forbids.
- **apply** — run `cospec apply <c> --json` and obey the exit code (0 work the
  tasks, 2 stop and relay blockers, 3 confirm then `--allow-soft`). Never
  re-derive the gate from files. On exit 0 the `apply` object may carry the
  project's `context` and `operationGuidance`, which the workflow reads as
  prompt-level inputs (the contract is in
  [Apply and archive](https://cospec.aligned.team/concepts/apply-and-archive)).
- **verify** — the archive dress rehearsal: `cospec validate <c> --strict`, then
  walk `verification.md` recording an observed result after `->` for every row
  (`[x]` done, or `[~] defer: <reason>` — no bare `[ ]` may remain), confirm
  every `tasks.md` box is checked, and name the two hard archive gates
  (`archive/verification-incomplete`, `archive/scenario-preservation` — no
  `--force`) before handing off to `archive`.
- **archive** — run `cospec archive <c>`, relay the summary; on exit 1 relay the
  error verbatim and **never** hand-`mv` the directory.
- **bulk-archive** — archive a batch: `cospec list --json`, one archive-inputs
  lookup for the batch, order providers-before-consumers (read each change's
  `blocking-changes.md`, else creation order), resolve any capability collision
  by editing only the colliding delta files (include, exclude or retarget a
  requirement), then loop `cospec validate <c> --strict` (for an edited change)
  and `cospec archive <c>` — each archive call runs its own per-change
  validation, hard gates, filesystem-verified move, and blocker fan-out. A
  failure is reported and the loop continues; it is never fatal to the batch.
  Never hand-`mkdir`/`mv`, and never `--force` a spec collision. The procedure
  is in
  [Apply and archive](https://cospec.aligned.team/concepts/apply-and-archive).
- **sync-specs** — merges a change's delta specs into the main specs without
  archiving it: preview with `cospec validate <c>` and the delta files, then run
  `cospec sync-specs <c>`, which runs the binary's own archive merge on a
  scratch copy, so a later `cospec archive` is a no-op merge with both hard
  gates still run. Maps to opsx's `sync` workflow — see the name-mapping note
  below.
- **explore** — thinking-mode exploration; may create artifacts, never
  implementation code.
- **onboard** — guided first real change, EXPLAIN→DO→SHOW→PAUSE: steers to a
  light type (`chore`/`docs`) on a small task, then walks `new` → author →
  `apply` → implement → `cospec archive` — the real CLI archive path, never a
  divergent manual move. Exits gracefully if the user stops.
- **update** — revise an already-scaffolded change's **existing** artifacts and
  keep them coherent with one another; never creates an artifact that doesn't
  exist yet (hands off to `continue` for that) and never edits code (hands off
  to `apply` for that). Built entirely from `cospec status`,
  `cospec instructions`, and `cospec validate` — there is no
  `cospec update <slug>` CLI command backing it (the unrelated `cospec update`
  subcommand regenerates this repo's own managed harness/schema files and has
  nothing to do with a change's artifacts).

### Name mapping

- `/opsx:sync` maps to `/cospec:sync-specs` — same job (merge the delta specs
  into the main specs without archiving), kept under its existing cospec name
  rather than renamed to avoid churning tests, docs, and muscle memory for zero
  gain.
- `/opsx:update` maps to `/cospec:update` — see **update** above.
- opsx's `feedback` workflow has no cospec workflow counterpart; not part of
  parity. (Wrapping `openspec feedback` itself as a disciplined passthrough CLI
  surface, alongside `config` and `completion`, is a follow-up — see
  `proposal.md`'s non-goals.)

## Canon bodies: the shared fragment and `ported:`

The twelve workflow bodies in `apps/cli/src/canon/workflows/` are rendered per
harness row, and two mechanisms keep their shared text in one place.

- **Fragments.** A body may name a `_shared/` fragment with a registered token.
  The registry is `FRAGMENTS` in `harness/render.ts`; it has one entry today,
  `{{ROOT_GUARD}}`, which reads `_shared/root-guard.md` (the project check, the
  store-declaration carve-out and the change picker). Every body carries that
  token exactly once, after its opening paragraph and before its first step. A
  body that lacks it, repeats it, or carries an unregistered `{{NAME}}` token
  fails the render; `{{TYPE_TABLE}}` is the one other token, injected per
  workflow.
- **Order.** Fragments interpolate first, then the conditional
  `[[opsx:if-workflow]]` resolver runs on the raw body, then the type table is
  injected, and only then does the per-dialect transform run. A conditional
  therefore sees fragment text, and fragment text is transformed like the rest
  of its body.
- **`ported:`.** Each workflow's entry in `canon/workflows/harness.yaml` lists
  the upstream passages its text was ported from: the passage name, the template
  `file` relative to the pinned `@fission-ai/openspec` package, and the `pin`.
  It is provenance only. Manifest validation and the `ported-provenance`
  contract test read it; render never does, and no generated file carries it.

## Provenance & the managed-file protocol

Every generated file carries provenance frontmatter:

```yaml
---
name: cospec-apply-change
description: …
metadata:
  author: cospec
  generatedBy: 'cospec@<version>'
  contentHash: 'sha256:<hash of the body below the frontmatter>'
---
```

`contentHash` covers only the body, so a version bump alone changes one
frontmatter line. The exception is `.github/agents/cospec.agent.md`: its install
command names the version, so its body and `contentHash` change too. The header
is judged separately (below). `cospec update` re-composes every managed file and
reports a per-file outcome:

```
writeMarkdown(path, content):                          # commands/update.ts
  not exists                                → CREATED
  classifyManagedMarkdown(existing, path, content):
    foreign    (no author: cospec or no contentHash)
                                            → PRESERVED_FOREIGN (write beside)
    managed    (body hashes to contentHash, header is one cospec wrote)
      normalize(existing) == content        → UNCHANGED (no write)
      else                                  → UPDATED (rewrite)
    modified   (body or header edited)
      --force                               → FORCED (rewrite)
      else                                  → PRESERVED_MODIFIED (write beside)

write beside (putBeside):
  <path>.cospec-new absent, or its text is cospec's → write it
  other text, or unreadable for a permission        → leave it, sidecarKept: true
```

Files with no frontmatter (schemas, templates, TOML and plain commands, rules)
use hashes in `openspec/.cospec-manifest.json` with the same outcomes. A side
file with a header is cospec's when `classifyManagedMarkdown` calls it managed;
one without is cospec's when it hashes to the text to write or to the hash the
manifest held for the path. The Copilot setup workflow's side file is also
cospec's when it hashes to the unpinned text of releases 0.10.0 to 1.0.0, or to
the text of the version the manifest's `cospecVersion` names
(`earlierSetupStepsHashes`, `harness/copilot-cloud.ts`): a foreign workflow gets
no manifest record, and its text differs per version. A directory at the side
path holds no text, so the write is tried and fails. `normalize` is
`normalizeEquivalent`: a leading BOM and CRLF line endings are dropped before
hashing and comparing, nothing else, so a CRLF checkout of an unedited file is
unchanged and is not rewritten, and LF text keeps every hash ever stamped. All
writes are atomic (tmp + rename). Files the current version no longer emits are
deleted only when unmodified; an edited one is kept and reported as kept, with
no `.cospec-new`. **Idempotence is a tested property**: a second consecutive
`init`/`update` returns UNCHANGED for every file and leaves `git status` clean.

### The header rule

Every path that replaces or removes a generated Markdown file asks
`classifyManagedMarkdown` (`core/managed-files.ts`). `headerFingerprint` is the
sha256, cut to 16 hex digits, of the normalised frontmatter block with the
values of `generatedBy` and `contentHash` blanked. A header is one cospec wrote
when its fingerprint is that of the text to write (where the caller has it), or
is listed for the file's place in `CANON_HEADERS` (what this tree writes) or in
`RELEASED_HEADERS` under the release the file's `generatedBy` names. The
releases are asked one by one: later releases appended to descriptions, so a
user who cuts that text back writes an older release's header.

The place (`headerSurface`) is `skill` for every `SKILL.md`, since every skills
root is given the same headers, and otherwise the folder the file stands in.
Another folder's header does not count: Claude's command without `category` and
`tags` is Trae's, and Auggie's without `argument-hint` is OpenCode's. A side
file is judged at the place of the file beside it. A test takes each line, each
key and each pair of neighbouring keys out of every generated header and fails
if the rest is read as cospec's.

One file can stand under two tools' paths: a command folder linked to another
tool's, or a linked or hard-linked file. It carries the header of whichever tool
wrote last, so the judge takes an `alsoAt` question beside the path, and
`update.ts` answers it from every command and skill path of every row that is
the same file (`fileIdentity`). The side file is asked about the same way, and a
side file with no header is also cospec's when the hash rule above accepts it at
one of those paths.

Both lists live in `apps/cli/src/harness/released-headers.ts`, generated and
committed. `mise run vendor:released-headers` reads each published release the
table lacks (`--all`: every one) from its platform package on npm, checks the
sha512 integrity, runs its `init` in a throwaway project with an environment
built from nothing, and collects the headers with the place each was written. It
also writes `apps/cli/test/fixtures/released-headers.json`, one blanked header
per released fingerprint. `released-headers.test.ts` fails when `CANON_HEADERS`
differs from what the tree renders. CI does not run the task.

After every header edit, and before the next one, run `mise run generate`, then
the task: the files on disk may carry a header that no release wrote and only
the committed `CANON_HEADERS` knows. If a header changed again before the task
ran, `generate` reports its own files as `preserved-modified`, and running the
task afterwards does not help, since it records the newest header only. Run
`mise run generate -- --force`, delete the `.cospec-new` files (git ignores
them), then run the task.

### Reconciling `.cospec-new`

When you have hand-edited a managed file and `update` wants to change it, cospec
writes its version to `<file>.cospec-new` rather than clobbering yours. Diff the
two, fold in what you want, delete the `.cospec-new`. `cospec doctor` nags about
stale `.cospec-new` files. A side file whose text is not cospec's is left and
named (`sidecarKept`; dry-run note `cospec_sidecar_kept`). If you meant to
discard your edits, `cospec update --force` overwrites. It prints
`forced <path>`, no diff.

## Claude settings merge

If `claude` is in the harness set, init reads `.claude/settings.json` (creating
`{}` if absent). If it parses, cospec additively merges `Bash(cospec *)` into
`permissions.allow` — no other keys touched, nothing removed — and reports the
merged entry. If it does not parse, cospec prints the snippet and skips.

## Coexistence with OpenSpec's own files

- **opsx files** — OpenSpec's own generated files (frontmatter
  `generatedBy: "1.3.x"` + `author: openspec` for a skill; `name: "OPSX: …"` for
  most tools' command files) are never generated and never required.
  Pre-existing ones are listed with a warning at init and removed with
  `--remove-opsx` (`--yes` also consents for project files); no question is ever
  asked. User-authored files (no `generatedBy`, no `name: "OPSX: …"`) are never
  touched. A file is removed only when two keys hold, re-checked at delete time:
  its path is one an OpenSpec release wrote (`isReleasedPath`) and its bytes,
  after OpenSpec's normalisation (one BOM, CRLF, the `generatedBy` version), are
  a released file (`isReleasedContent`); a pre-opsx command also needs its
  marker pair. A recognised file failing a key is kept and listed: `edited` (not
  released bytes), `unrecognized-path` (released bytes at a path no release
  wrote), plus `markers-share-line`, `not-replaced`, `changed-during-run` and
  `skills-kept` for blocks, home files, the target marker and a mid-run change.
  An edited file whose edit left none of the provenance `isOpsxLeftover` reads
  is not recognised and stays unlisted (design non-goal). Two names of one root
  config file share one strip (`stripReleasedBlocks`), and one with a hard link
  under another name is kept (`hard-linked`; `configFileNames` groups the names
  for both). A legacy copy that its legacy-move destination reaches through a
  symbolic link (the file, a folder above it, or the new tool root) is kept,
  under its own name and the destination's (`link-target`, `legacyLink`; the
  deleter asks `linkLeadingHere` again right before the unlink; a loop or an
  unsearchable folder on the way keeps it `unreadable`), no folder such a link
  leads to is pruned (`keptLinks`), and a legacy-root move keeps a copy whose
  destination is a link to the same bytes (`preserved-linked`, plan and run
  alike). What the scan cannot read is sorted by `recordRead`
  (`harness/scan-walk.ts`, `ScanReads`) by what the scan before edit-aware
  cleanup did with the same read, so no outcome is worse: a read it made is
  `failed` (`init` `Failed:`, doctor `unreadable-file`), and one it ended the
  run on also sets `stopped`, so `init` removes nothing that run never reached;
  a candidate it never read, or listed by name only, is `unread` and kept as
  `unreadable` (exit 0, a doctor WARNING); anything else it never read is
  nothing. Reads before the scan (harness detection's `hasHomeSkillEvidence`,
  the legacy-root move's compare, doctor's harness-markdown walk) are not the
  scan's: they go through `core/managed-read.ts`, as above, and none ends the
  run on a bare errno. An unreadable OpenSpec skill in a home skills directory
  is evidence only for `init`'s auto-selection and is recorded blocking nothing
  (its name alone is the evidence); `moveOne` asks `samePath` first, through
  `realPathOf`, which needs no permission on the file, so a link back moves
  nothing on macOS and Linux alike, then reads both copies and lists an
  unreadable one, blocking nothing. A legacy tool root is pruned only after a
  copy its move kept is deleted under it (`pruneLeftoverDirs`' `legacyCopies`).
  `--force` never deletes a leftover. The released-output table is vendored from
  the pinned package as `harness/released-fingerprints.ts` (generated by
  `scripts/mise-tasks/vendor/released-fingerprints.ts` from `vendor:openspec`,
  drift-gated by `vendor:openspec:check` and
  `test/contract/released-fingerprints-drift.test.ts`); the pinned release's own
  output is proved recognised by
  `test/contract/released-output-coverage.test.ts`, whose
  `COSPEC_FIXTURE_WRITE=1` run writes the empty-at-1.17.0 supplement
  `released-fingerprints-pinned.ts`. `doctor` warns while both command sets
  coexist, because two propose commands confuse agents. The pre-opsx
  `openspec/AGENTS.md` (`OPSX_AGENTS_FILE`) is probed directly, since
  `openspec/` holds user content: it is a leftover only as a regular file
  reached without a link at any component (`reachesWithoutLink`, the binary's
  own test, repeated right before the delete) and opening as the
  `agentsTemplate` every release from 0.2.0 to 0.23.0 wrote whole to it (title,
  purpose line, `## TL;DR Quick Checklist`; it never carried the marker pair;
  `test/fixtures/openspec-released-agents-md.ts` holds verbatim 0.16.0 and
  0.23.0 captures), and its directory is never removed. The binary deletes it
  whatever it holds; cospec requires the opening and an unedited file, so a
  user's own file there survives and an edited copy is listed as `edited`.
  OpenCode's command adapter writes frontmatter with only `description` — no
  `name`, no `metadata` — so neither marker above ever matches its own
  `.opencode/commands/opsx-<id>.md` leftovers. Those are detected instead by the
  combination of the adapter's exact path restricted to one of the 12 workflow
  ids the pinned dist ever generates (`propose`, `explore`, `new`, `continue`,
  `apply`, `update`, `ff`, `sync`, `archive`, `bulk-archive`, `verify`,
  `onboard`), a frontmatter with no key but `description`, and the pinned dist's
  `PROJECT_ROOT_GUARD` template's literal lead sentence
  (`**Project check:** These steps expect a project that already uses OpenSpec.`)
  plus its backtick-quoted `` `openspec list --json` `` command reference —
  never on path shape, frontmatter shape, or the bare command reference alone,
  so a hand-written file at the same path with its own prose body, an id the
  pinned dist never generates, or a body that merely quotes the same command for
  its own reasons, is left untouched. Under `.opencode/commands/` that shape is
  the only test; elsewhere a command's root guard (`openspec list --json`) or,
  at a path a row's `legacyCommandPaths` names, the pre-opsx
  `<!-- OPENSPEC:START -->` / `<!-- OPENSPEC:END -->` pair is the proof. The
  leftover scan also walks `.agents/skills/` (`OPSX_SHARED_SKILL_ROOT`)
  whichever rows the table carries: openspec 1.8.0+ writes its Codex (and
  1.7.0's `agents`, 1.10's `zed`, 1.11's `antigravity`) skills to that shared
  root instead of under a per-harness `.<tool>/` dir, so an install done with
  any of those targets leaves no trace under the three `.<harness>` dirs cospec
  otherwise scans. cospec now writes its own skills to that same root (targets
  `codex`, `agents`, `zed` and `antigravity`), so the two toolchains' output
  coexists there: cospec owns only its `cospec-*` dirs, and `--remove-opsx`
  still removes only openspec-authored files. The superset walk of `.agents/`
  and the subset walk of `.agents/skills/` are deduped, so a leftover is
  reported once. The one non-frontmatter file it lists is the binary's ownership
  marker `.agents/skills/.openspec-target` (a file holding one tool id), and
  only once no `openspec-*` skill is left under the root for it to describe, and
  when it holds exactly one of the six shared-root tool ids and a newline (a
  kept leftover skill keeps it too, as `skills-kept`), so a skill you wrote
  under that name keeps it. A pre-opsx command at a file-pattern legacy path
  (`.cursor/commands/openspec-*.md`) is a leftover only when it carries the
  `<!-- OPENSPEC:START -->`/`<!-- OPENSPEC:END -->` markers: the binary's own
  cleanup removes such a file by name (the markers are checked only for its
  directory-scoped paths), and cospec deliberately does not, because a
  same-named file without the markers is yours, and it also requires the file to
  be unedited. That holds for every pre-opsx command path
  (`isPreOpsxCommandPath`), Cline's and Qwen Code's exact names included.
- **Shared `.agents/skills` root** — four rows write to it: `codex`, `agents`,
  `zed` and `antigravity`. Their skill paths coincide, but Antigravity spells
  its skill bodies `/cospec-<skill>` (`flat`) while `codex`, `agents` and `zed`
  use the `shared` dialect, so the tree holds one set of bytes from one writer.
  `harness/shared-root.ts` picks the writer in upstream's
  `resolveSharedSkillWriters` order: the row named by the marker
  `.agents/skills/.cospec-target` when it is selected; cospec's pre-marker
  evidence (a `.codex/rules/cospec.rules` file or a legacy
  `.codex/skills/cospec-*` skill means `codex`); an existing cospec skill means
  `agents`; then `codex`, then the first selected row in the pinned OpenSpec's
  tool order (antigravity, codex, zed, agents). `init` also keeps a configured
  owner of the root in the run when it selects only rows beside it (as the
  binary does), so `init --harness agents` followed by
  `init --harness zed,antigravity` leaves `agents` the writer. Rows with no
  commands form the preferred pool when any is selected. `generate()` passes the
  writer set to the renderer, so no two rows emit one path; the render-conflict
  error remains as the guard for a caller that bypasses the arbiter. The marker
  is manifest-tracked, and cospec never reads or writes upstream's
  `.openspec-target`, which names the owner of OpenSpec's own `openspec-*`
  skills. Detection on `init`, `update` and `doctor` asks the same question, is
  this row the writer here (`isSharedSkillTargetActive`), so a row detected only
  through the shared tree is kept only when it is the writer. Because the codex
  row's `detectionPaths` now match upstream's (`.agents/skills` and
  `.codex/skills`), an agents-only repo is not mis-detected as Codex.
  Auto-detection still keys on `.agents/skills`, not a bare `.agents/`, so a
  repo with only `AGENTS.md` there is not a harness.
- **Legacy tool roots** — earlier releases wrote some files outside the current
  roots: `.codex/skills` (Codex), `.kimi` (Kimi Code), `.windsurf` (Devin) and
  `.agent` (Antigravity). Each row's `legacyToolRoots` names its legacy roots,
  with `needsConsent` and `timing`. `legacy-skills.ts` moves OpenSpec's files
  from them and cospec's own legacy Codex skills follow the managed-file rule:
  an unedited copy (body and header) is removed once the replacement exists
  under `.agents/skills`, and a hand-edited copy is left in place and reported
  until `--force`. Empty directories are pruned with `rmdir`, never `rm -r`, and
  `.codex/` itself is never removed (the rules file lives there). While a legacy
  file or a pending move remains, `doctor` reports a `legacy-layout` warning and
  `cospec update --check` exits `1`. The site's
  [Harness setup](https://cospec.aligned.team/guide/harness-setup#legacy-tool-roots)
  page lists each root and its consent rule.
- **Setup notes** — init ends by printing each selected row's `setupNote` in
  selection order (restart Claude Code, reload the OpenCode project, start a new
  Codex or agents session for `.agents/skills`, and so on). After those, it
  prints upstream's single `Restart your IDE to refresh commands.` (or
  `skills.`) line whenever any selected row's `requiresIdeRestart` is set;
  `update` prints the same line after a write when a detected harness's row sets
  it. `ideRestartLine` (in `harness/delivery.ts`) prefers the commands wording
  whenever the delivery writes commands for a flagged row. A row's `setupNote`
  prints only when the delivery writes the surface named by its
  `setupNoteSurface` (`commands`, else `skills`), and the start hint is spelled
  for the first row that generates anything, with none printed when no selected
  row does. cospec ships no hooks, so no `[features] hooks` config is needed.

## Per-harness smoke checklist

Codex and OpenCode project-level skill loading is inferred from real repos, not
vendor docs — that inference is why this note exists here rather than only on
the site. All enforcement lives in the CLI, so a half-loaded skill still cannot
bypass a gate. The actual checklist to run after `init` is owned by the site:
[Harness setup](https://cospec.aligned.team/guide/harness-setup#smoke-checks).
