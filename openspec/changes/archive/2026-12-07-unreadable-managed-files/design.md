# Design

## Context

Every read below was found by grepping `readFileSync`, `readdirSync`,
`lstatSync`, `statSync`, `realpathSync` and `existsSync` in
`commands/update.ts`, `commands/init.ts`, `commands/doctor.ts`,
`core/managed-files.ts`, `core/project-config-read.ts` and `harness/`, and every
cell of the table further down was run against this tree (the floor) and, where
the binary has the behaviour, against the pinned OpenSpec 1.17.0 binary. Four
review rounds each found a consumer that grep had left out, so the reads are now
held by a test instead of a search (D14): every read site is a row of
`test/unit/read-site-inventory.test.ts`.

`generate()` already answers a permission or path-type errno of a read it makes
while it measures a file (`writeMarkdown`, `writeFrontmatterless`,
`removeMarkdown`, `removeFrontmatterless`, the orphan sweeps' `readdirSync`):
each runs inside `attempt`, so the file is one `{ path, error }` entry of
`failed`. Four root causes remain, each a class and not a case:

1. Reads outside `attempt` that nothing isolates. Detection (`isManagedFile`,
   `isManagedCommand` behind `detectHarnesses` and `installedWorkflowIds`,
   `hasHomeSkillEvidence`), the shared-root marker, the Copilot opt-in read of
   `config.yaml`, the `.codex/skills` migration and legacy-root moves
   (`migrateLegacySkills`, `equivalent`), `homeSkillLeftovers`, the visit
   callbacks of `walkProjectFiles` (doctor's harness-document read and init's
   leftover scan), and the directory listings of those walks, end the run with
   the errno. `update`, `update --check`, `update --dry-run`, `doctor` and
   `init` reach different ones, and which one a run reaches depends on the
   profile and the delivery: under a profile or a delivery `skills` the
   installed-set read crashes `update`, which the plain case does not.
2. Reads that swallow the errno. `readManifest` has a bare `catch`, so an
   unreadable manifest is "no manifest" and every tracked file is
   `preserved-foreign` (exit 0). `gateAlreadyPresent` has a bare `catch`, so an
   unreadable `mise.toml` is "no gate". `existsSync` answers `false` for a file
   behind an unsearchable directory.
3. A containment check that conflates "cannot be resolved" with "outside". On
   macOS `realpath` of a mode-000 file or directory fails (it opens the file),
   so `isOutsideProject` returns `true` and the leftover scan, the root config
   block scan and `openspec/AGENTS.md` skip the file without a word; on Linux
   the same file is read and fails with `EACCES`. The same path therefore skips
   on one platform and ends the run on the other.
4. Walk roots that are not directories. A scan root that is a regular file
   (`.claude` replaced by a file) ends doctor's three walks with `ENOTDIR`,
   though there is nothing to walk.

The 1.17.0 binary answers by tool: a skill it cannot open or `realpath` makes
`✗ Failed: <Tool> (EACCES: permission denied, realpath '…')`, every other tool
is updated, and it exits 1 (`update`, `update --force` and `init` alike). It
ignores an unreadable `openspec/config.yaml` with
`Warning: could not parse <path> (EACCES: …); ignoring it.` and exits 0, treats
an unreadable shared-root marker as no marker, skips a legacy root file it
cannot resolve with
`Skipping legacy <path> migration because it resolves outside this project`
(exit 0, or a tool failure when the destination is the unreadable one), deletes
`openspec/AGENTS.md` without reading it, and aborts `init` with a bare `EACCES`
on an unreadable `CLAUDE.md`. cospec keeps its per-file granularity (the report
names the file, not the tool).

## Goals / Non-Goals

**Goals:**

- One definition of "a read that fails for an expected reason", used by every
  read of a managed file, so a new read cannot end a run on a bare errno.
- Each cell of the table below answers the same way on macOS and Linux.
- A file cospec cannot read is never reported as absent, current or "no drift",
  and is never the reason something is written or removed.

**Non-Goals:**

- A file or directory cospec has no way to know exists. Markdown skills and
  commands carry their provenance inside the file and the manifest records only
  frontmatter-less files, so an unsearchable `.claude/` that nothing tracked
  lives under is not a managed file cospec can name; it stays undetected, as for
  the binary (cells marked `A`).
- Changing a cell PR 6 already answers (a write, a refusal, a link loop, the
  cleanup decision's inputs): those stay byte for byte and keep their tests.
- Any change to the pinned binary or to its wrapped calls.

## Decisions

**D1. One read primitive, one set of errnos.** `core/managed-read.ts` exports
`readManaged(abspath)` returning `{ state: 'absent' }`,
`{ state: 'text', text }` or `{ state: 'unreadable', error }`. `ENOENT` and
`ENOTDIR` are absence (as `existsSync` answers, and as the binary's `fileExists`
answers); `ELOOP` is absence for a read, because PR 6 already refuses the loop
where a write or removal meets it; `EACCES`, `EPERM` and `EISDIR` are
`unreadable`, with the message `isolatedWriteFailure` gives (so a staging name
never shows); every other errno rethrows, unless the read stands in for an
`existsSync` gate (`{ existenceTest: true }`, D11). A sibling
`statManaged(abspath)` answers the same three states for a probe that only needs
existence or a type. A `ReadFailures` collector (`add(path, error)`, dedupe by
path, first reason wins) is passed down to the reads that happen outside
`attempt`; `generate()` folds its entries into `failed` and `init` and `doctor`
fold theirs into their own lists. Alternative rejected: widening `existsSync`
call sites one by one with their own `try`, which is how the unisolated reads
arose.

**D2. Evidence reads count an unreadable file as present and record it.**
`isManagedFile`, `isManagedCommand`, `installedWorkflowIds`,
`hasHarnessEvidence` and `hasHomeSkillEvidence` take the collector. An
unreadable candidate counts as cospec's for detection (it exists at a path only
cospec's generate writes, and the binary's detection also tests existence only),
so the harness stays selected and the failure is recorded; its workflow is
`unknown` (D13): never removed, and never rendered from a guess about what the
file says. A skill under a legacy root (`.codex/skills`) is the one exception to
the role: it is what a migration removes, so its failure is recorded
non-blocking (D4) and the same path is listed once, by the migration's own read
too; a copy a directory nothing may search hides is not measured (D13), never a
failure. A home-scoped OpenSpec skill is evidence only when the read asks about
OpenSpec's (init's auto-selection), never for cospec's detection, and an
unreadable one is recorded as blocking nothing: its name alone makes it
evidence, as the binary's existence test does, so what it says decides nothing
the run writes, and it is a leftover candidate, which the home leftover scan
decides (edit-aware-leftover-cleanup design U). Which skill the search meets
first therefore changes no outcome. Alternative rejected: counting an unreadable
file as absent, which can leave a harness whose only evidence is unreadable
unselected and unreported, the "no drift" this change exists to end. An
`existsSync` that hid an unsearchable ancestor becomes `statEvidence` or
`readEvidence`, which answer `unmeasured` (D13): no evidence, whatever names the
path, so a row whose only evidence is hidden is not detected (cells marked `A`),
as for the floor, a home row (R5-X) as much as a project one (R1-X). A hidden
path the manifest names (the TOML commands, the rules file) is told as not
measured, once per directory (D13); a write that meets the same directory fails
per file, as PR 6 decided.

**D3. Where a failure is told.** `update` and `init` list it under `Failed:` and
in the existing `failed` array, and exit 1; `update --dry-run` lists it in the
plan's `failures` (human and `--json`) and exits 1; `update --check` exits 1 and
prints the `Failed:` block, never "no drift"; `doctor` reports one
`unreadable-file` ERROR per path (message
`<path> cannot be checked against canon (<error>)`, or, for a file doctor reads
for another reason, `<path> cannot be read (<error>)`;
`… to look for a leftover openspec file …` for a scan candidate), deduped across
`checkDrift`, the harness-document read, the leftover scan, the home leftover
scan and the stale-sidecar walk by `UnreadableFiles`, and listed after every
other finding of cospec's own checks (`openspec-version`, `openspec-resolve` and
`openspec-global-profile` among them), before the findings folded from
OpenSpec's own doctor (`openspec-root`, `openspec-doctor`, `openspec-stderr` and
`openspec-<status>-<code>`): the leftover scan's `unreadable-file` ERROR too,
which the floor listed in place, before the `opsx-leftover` findings (the set of
findings and the exit code are the floor's; only the order moves). A path is
listed once, however many reads meet it: `generate()`, `update` (its listed
failures, its plan's `failures` and `--json`, across the failures of generation
and of the legacy moves) and `init` dedupe by exact path, and `generate()`
returns its own `failed` deduped, so no caller lists a path twice (two of its
reads, the installed set and the orphan sweep, can meet the same file); `init`'s
own rule for its leftover scan stays as it was (a directory the scan cannot list
is not listed when a failed write under it already names it), and a directory
and a file below it that two different reads fail are both listed. A home-scoped
file is listed by its absolute path, as `update` already lists home skills. A
plan never calls a file it could not measure current: a Copilot cloud file it
could not read (`GenerateResult.unmeasured`: a classified file, a path guard
that could not look, or a write whose planned twin cannot read it) is a failure
for `--check` and `--dry-run`, which exit 1, where a real `update` keeps the
binary's one warning and exit 0; and a plan with no change to list and a failure
says `No changes planned beyond the failures below.`, never that managed files
are up to date. The failures add no key: the entries are `{ path, error }`,
`{ tool, error, path, row }` in `failures`, and the existing finding shape. What
a run could not measure (D13) is the one added key, `notMeasured`, present only
when there is something in it.

**D4. Cleanup counts a read by the role it plays.** A read made to decide what a
run writes or keeps is a failed write for PR 6's decision (it lands in `failed`
before `cleanupBlocked` is computed): detection and the installed set, the
marker, the manifest, the file being measured, the gate-adoption read of
`mise.toml`, the Copilot decision. A caller that reads before `generate()`
(`update`'s detection, `init`'s selection, gate adoption, Copilot decision and
shared-root owners, `doctor`'s drift check) passes what it could not read as
`GenerateOptions.readFailures`, and `generate()` folds the entries marked
`blocks` into `failed` before the decision. Such a failure belongs to no tool,
so it sets `setupBlocked` and every tool's legacy copies stay put (a Copilot
cloud file's is the binary's one warning for `update`, as a cloud write's is).
That includes the root moves that run before generation, as the binary orders
them (`.kimi` to `.kimi-code`, and the consent-gated `.windsurf`): they run
before detection, so `update` and `init` first ask `setupReadsBlocked`, a dry
run of the generation over the harnesses detected now (and, for `init`, the
selected ones, once chosen), whether such a read already fails, and when it does
they plan the moves, move nothing, and tell them as withheld (`Cleanup skipped`,
no `Migrated` line, nothing in `migration` or a plan's `changes`). `init`'s plan
covers the roots it would have moved and no other (`asApplied`): the
consent-gated `.windsurf` only for a selected `devin`, so a hold reads nothing
the run would not have read, and each root is planned once. A move that a later,
narrower read fails (an unreadable legacy file itself) holds nothing else, as
before. A read made only to decide whether one file is removed or moved (an
orphan, a tracked file, a `.codex/skills` copy, a legacy-root file, a folder the
leftover scan cannot list) is listed after the decision, leaves that file in
place and blocks nothing, as PR 6 decided for a refused removal. A path read in
both roles counts in the stricter one. A leftover candidate the scan cannot read
is decided by edit-aware-leftover-cleanup's design U, which this change keeps: a
candidate the scan before it ended the run on is listed and stops the removals
in its scope, one it never read is kept as `unreadable`. Alternative rejected:
blocking on every unreadable file, which would let an unreadable stray file
under a scan root stop `--remove-opsx` from removing the files it can prove are
OpenSpec's.

**D5. The manifest.** `readManifest` returns `undefined` for a missing or
unparseable file as before and reports an unreadable one through the collector.
With the manifest unreadable, `generate()` measures only the self-describing
markdown files; every frontmatter-less file (schemas, templates, the rules file,
TOML commands, the marker, the cloud workflow) is left alone, neither sidecar'd
nor given an outcome, and is not individually listed (the manifest is the one
failed file); `pendingRecords` is empty, so nothing tracked is removed; the
manifest is not rewritten (a rewrite would drop what it recorded); and cleanup
is blocked. `doctor` reports the manifest as `unreadable-file` and not as
`manifest` ("missing or unparseable"), which keeps its meaning for a file that
is not there or does not parse. A directory where the manifest belongs is the
exception to D1: `readManifest` reads it as no manifest and records nothing, so
the manifest's own write is what is refused and listed, and PR 6's plan rule for
a manifest that cannot be written (`harness-manifest-cells.test.ts`, every `dir`
row) stays exactly as it is. `manifestUpToDate`'s own swallow is left (it
already means "write it, and the write fails with its own error").

**D6. The shared-root marker.** An unreadable marker (`EACCES`, `EPERM`) makes
the writer of that root unknown. `resolveSharedSkillWriters` records the failure
against the marker path and adds no writer for the root's group, so the run
renders no project skills there and writes no marker; cleanup is blocked, so the
orphan sweep that then sees every skill of the root as unclaimed removes
nothing. The binary reads an unreadable marker as no signal and picks the next
owner, which can flip the root to another dialect for a run that will be redone
once the permission is fixed; cospec refuses to guess and says so. An `EISDIR`,
`ENOTDIR` or loop marker stays no signal, as it is today, because the marker is
also a generated file and `generate()` then reports it through its own write.
`isProjectPath` stops rethrowing `EACCES`/`EPERM` from the containment check (it
is the marker's unreadable case) and answers through the collector.

**D7. `openspec/config.yaml`.** `readCopilotCloudOptIn` and
`persistCopilotCloudOptIn` read through `readManaged`; an unreadable file reads
as undecided and warns `Warning: could not parse <path> (<error>); ignoring it.`
on stderr, as the binary's `readProjectConfig` does (exit unchanged, no failure,
no `--json` change). `doctor`'s `config` check already reports an unreadable
config as an ERROR naming the code and stays the one place it is told.
`--language` keeps PR 6's refusal.

**D8. Scans and walks.** `isOutsideProject` keeps `true` for `ENOENT`, `ENOTDIR`
and `ELOOP` (nothing resolves, or PR 6's refusal) and no longer maps `EACCES` or
`EPERM` to `true`: it throws, and `containmentOf` answers the permission as
`unreadable`. The walk records such a directory as unreadable, so macOS and
Linux agree on every folder a walk meets. The leftover scan's own callers
(`probeAgentsFile`, `findLegacyConfigBlocks`) ask `containmentOf` and keep
edit-aware-leftover-cleanup's design U for a file: one whose real path macOS
cannot take is kept as `unreadable` (exit 0), as the scan before it passed it
over, and Linux, which reads it and fails, lists it. The deleter
(`harness/leftover-remove.ts`) answers every errno of its own steps through its
one table (that change's design R1). `walkProjectFiles` treats a root that is
not a directory (`ENOTDIR` from the listing) as absent, and, as the `existsSync`
that gated it did, a root whose stat fails for anything but a permission (an
over-long link target) as absent and reports a directory it cannot list through
`onUnreadable`; every caller now passes one (`doctor`'s `harnessMarkdownFiles`,
`checkStaleSidecars` and `checkOpsx` included). `harnessMarkdownFiles` reads
through `readManaged` and records an unreadable file against its own path; the
leftover scan's reads (`leftoverScanFiles`, `probeAgentsFile`, `homeSkillFiles`)
record theirs in `ScanReads` by design U. `reachesWithoutLink` answers `EACCES`
and `EPERM` from its `lstat` through the same recorder. A file doctor cannot
read is left out of the stale, mixed-version and dangling-reference checks,
never guessed. Doctor's comparisons with canon tell a directory above a file
canon names that nothing may search (R1-P, R5-P) as that directory
(`unsearchableFailure`), not as the file "missing" and not as a workflow
`update` would "install"; a reference's target behind such a directory is not a
dangling reference (`checkDanglingRefs` takes the same recorder); and `noteWalk`
uses the one D1 classifier (`classify`), so it notes only what a read notes and
an absence or any other errno never reaches it as a failure.

**D9. Legacy copies.** `migrateLegacySkills` and `moveOne` read through
`readManaged`: an unreadable file stays, is listed against its own path (source
or destination, whichever failed), is never reported as `moved`, `removed` or
`preserved-modified`, and blocks nothing in the removal role (D4). The same read
is skipped nowhere: a held-back migration (`holdMigration`) still reads, and
records, because "held back" is about writing, not about reading. `moveOne`
first asks whether the two paths name one file (a link at the destination that
leads back to the copy), as the floor did, through a real path that needs no
permission on the file itself (`realPathOf`: on macOS the real path of a
mode-000 file cannot be taken, so it is the folder's real path joined with the
name, a leaf link followed by hand), so a link back moves nothing on either
platform, readable or not. It then reads both files only when the destination
exists, as the binary does to tell the same file from a different one; a source
with no destination is renamed without a read, as the binary renames it.
`consentLegacyMoves`' discovery pass hands the same recorder to the same reads,
and the callers record each path once. A file a directory nothing may search
hides (a `.codex/skills` copy, a legacy tool-root source, the legacy root
itself) is not measured (D13): it is not moved, removed or listed, and is told
once under `Not measured`; a hidden destination is where the move writes, so the
move is attempted and fails per file, as the floor's did. A `.codex/skills` copy
goes only once its replacement is on disk and current after the run
(`MigrateOptions.current`): a held replacement (D13) is never written, so its
copy stays and is reported as a copy with no replacement is
(`preserved-modified`); the legacy moves after generation likewise count no held
file as written (`emittedPaths(results, held)`). A copy kept with no current
replacement (its workflow is not rendered, or its replacement is held) differs
from nothing, so the receipt tells it on a line of its own,
`Left N file(s) in .codex/skills that have no current copy in .agents/skills this run — nothing was removed. Each stays until a run writes its copy there; delete it by hand if you no longer use that skill.`,
and its `migration` entry carries `noReplacement: true` (additive: the outcome
stays `preserved-modified`), as edit-aware-leftover-cleanup gave a copy beside a
link its own line. The line for a copy that differs from a current replacement
is unchanged byte for byte. The binary reads an unreadable pair as "differs",
keeps both and exits `0`; cospec keeps both and lists the file with its errno
(exit `1`): the one place this change deliberately differs from the binary's
exit code, because an OpenSpec file cospec cannot read is a file the person
should be told about.

**D10. Gate adoption.** `gateAlreadyPresent` reads through `readManaged`: an
unreadable `mise.toml` is a failed setup file (it is the one read that decides
whether an adopted gate is kept in sync), so `init` lists it and exits 1; TOML
that does not parse stays "not adopted", as before. Only run without `--gate` or
`--no-gate`, as today.

**D11. Propagation, by what the read replaced.** Only `EACCES`, `EPERM`,
`EISDIR`, and the absences above are expected; what any other errno
(`ENAMETOOLONG` for a link whose target name is over-long, `EIO`) does is
decided by what the read replaced, so no input that `HEAD` answered ends a run
here. A read that replaced an `existsSync` gate (detection and the installed
set, the manifest, a home skill, a `.codex/skills` copy, a walk's root, the
`mise.toml`, the cloud-file and `updateReason` existence tests) is
`readManaged(path, { existenceTest: true })` (or `statManaged`, and
`readEvidence`/`statEvidence`, which are always this): a failed existence test
other than a permission one means the file is not there, as `existsSync`
answered every failure, and once the file is there the read's own errors are
strict. A read that nothing gated (the shared-root marker, a root config file, a
directory listing, the visit callbacks' reads of files a listing named)
propagates, as it did. `test/unit/init/write-failure.test.ts` pins both halves
(one case per read, "behind an `existsSync` gate the file is not there" and
"with no gate it still ends the run with its own error"), and a differential
sweep of 21 managed paths replaced by an over-long link, over `update --check`,
`doctor` and `init`, was run against `HEAD` and this change with identical exit
codes and first error lines.

**D12. Platform.** The table's outcomes are defined by effect (a path, an exit
code, a finding), never by syscall: on macOS a mode-000 file fails at `realpath`
and on Linux at `open`, so tests assert `code` and the path through
`test/fixtures/errno.ts` and never the syscall or the platform's sentence, and
use `CAN_LOCK` (not root, not Windows) as the existing rows do. The floor is the
one thing that differs by platform: where its walk meets a directory below a
scan root that nothing may list, its `doctor` skips the directory in silence on
macOS and ends on a bare `EACCES` on Linux, and its `init` exits 0 on macOS and
lists the directory and exits 1 on Linux. Every other cell, `update`, `--check`
and `--dry-run` in all of them, is the same on both. So the D13 oracle compares
each platform with that platform's floor run, recorded from `main` at `5922811`
(edit-aware-leftover-cleanup merged, `git archive origin/main`) on macOS
(`unreadable-managed-files.floor.darwin.json`) and on Linux as a user other than
root (`unreadable-managed-files.floor.linux.json`, in a container), and the
change's test files pass on both. Earlier recordings of those cells, from an
older `main` commit, differ from these in no cell they held. Against the
recordings from `origin/main` (`397ac0e`), the same two cells differ on both
platforms, each for that change's design U: in
`detection / X the home skills root`, `doctor` and `init` no longer end on a
bare errno (its home leftover scan lists `~/.minimax/skills`, and `init` lists
the skills its writes then fail on); in
`home leftovers / P a hidden OpenSpec skill folder`, `doctor` adds the
`opsx-leftover-kept` WARNING for the skill it keeps as `unreadable`. Every other
cell is byte-identical. Three cells are new, the reads before the leftover scan
below. Both recordings were taken from `main` at `5922811`, on macOS and in the
Linux container as a user other than root: each of the 32 earlier cells is
byte-identical to its earlier recording on both platforms, so no cell changed.
Seventeen cells are new: the sixteen of the installed set's stopping point (D15:
a command the delivery `skills` no longer renders, or a skill the delivery
`commands` no longer renders, mode 000 or a directory, with and without a
profile, for claude and opencode) and one for a hidden OpenSpec-named folder
under a project skills base, which this tree tells as not measured.

**D13. What cospec could not measure changes nothing it can measure.** A path is
_measured_ when the run can say it is there or not: it read the file, a `stat`
found it, or a `stat` found nothing. A path that a directory above it hides
(nothing may search that directory: `EACCES` or `EPERM` on the way down) is _not
measured_: it cannot be told from a missing one, and it is never "there", never
"absent", never "current" and never "created". The invariant every consumer
below derives from: for everything the run can measure, the result (what is
written, created, rewritten, removed or moved, the exit code, and `doctor`'s
findings) is exactly the floor's (`HEAD`, which read such a path as absent
through `existsSync`), and what it could not measure is told once, as its own
outcome. The D13 table below has every cell.

- **A directory proves nothing in particular.** One that can hold exactly one
  workflow's file (a skill's own folder, `cospec-explore/`) hides that one
  workflow; one that holds several (the shared `cospec` commands folder, a
  skills root, `.claude`) hides each of them. Neither is evidence that anything
  is below it, since nothing written from that guess could be checked:
  `readEvidence` and `statEvidence` answer `unmeasured`, with the directory, and
  record nothing.
- **The installed set** (`workflowPresence`, which `update`, `init` and
  `doctor`'s drift share through `generate()`): the surfaces of a workflow are
  read in the floor's order (each skills base, then the command) and the read
  stops at the first one read as cospec's, where the floor's
  `some(…) || isManagedCommand(…)` stopped, so a surface the floor never read (a
  command the delivery no longer renders, behind a readable skill) is neither
  read nor recorded, and the delivery prune and `doctor`'s drift are the
  floor's. A workflow is `installed` when the run read its skill or command;
  `unknown` when it read neither and could not read one, because a cospec file
  stands there unreadable (a failure, D2) or a directory hides one; absent
  otherwise. An unknown workflow is never rendered beside the profile's set, so
  nothing of it is written, created or removed in any surface, and it is neither
  "installed outside the profile" nor a workflow `update` "would install". A row
  renders the profile's set plus what the run read: the floor's set, wherever
  the floor did not end on a bare errno. With no profile nothing is unknown to
  `update`, which renders every workflow anyway.
- **A file whose text depends on an unknown workflow is held.** Each conditional
  of a canon body names one workflow and blocks never nest, so `generate()`
  renders once more per unknown workflow with it installed, and a file whose
  text then differs is held: measured as a plan that probes measures it (a
  failure is listed as the write's would be, an unchanged file is `unchanged`),
  and a change is never written, created, rewritten or written beside. A held
  file that would change is told as not measured, and `--check` still counts it,
  since the floor's `--check` found that drift (`GenerateResult.held`). Only the
  outcome that depends on the unknown workflow is held: a plan (and so `doctor`)
  measures the file against every text it could have been given (one render per
  non-empty set of the unknown workflows its text names, at most six, so at most
  63), and where every candidate gives the same outcome (the file is absent, so
  `created`; edited since cospec wrote it by its own hash, so
  `preserved-modified`; foreign; or different from every candidate, so
  `updated`) it reports that outcome with the floor's label and `doctor` its
  finding (`schema-missing`, `drift`). Only where the candidates disagree (the
  file is one of them) is nothing reported but the hold. `update` writes nothing
  for a held file either way, not even a sidecar.
- **A write** to a hidden path is the failure it always was (the floor's write
  failed at its `mkdir`); a plan lists the failure and plans nothing for it,
  never `created` (`WriteOpts.measure`).
- **A removal** of a hidden path (a tracked file, an orphan, the delivery prune,
  the orphan sweep's base directory) is not made, keeps its manifest record, and
  is told as not measured: never a failure, since the floor saw "nothing to
  remove" there and its run went on.
- **Detection**: a hidden path is no evidence, a hidden file the manifest names
  is told as not measured, and a row whose only evidence is hidden is not
  detected, as for the floor. A home row is no exception, so an unsearchable
  `~/.minimax/skills` selects nothing (R5-X), as an unsearchable `.claude/` does
  (R1-X).
- **How it is told**: once, under `Not measured (left as they are):` in
  `update`, `update --check`, `update --dry-run` and `init`, and as
  `notMeasured: [{ path, error }]` in their `--json` (inside the plan for
  `--dry-run`), present only when there is something to tell: one entry per
  hidden directory (unless a listed failure names it or a path below it) and per
  held change. It is not a failure: it blocks no cleanup, holds no legacy move
  and changes the exit code of no `update`, `--check` or `--dry-run` run, except
  that `--check` exits `1` for a held change, where the floor's `--check` exited
  `1` too. One scan is the exception, the D8 walk: a directory below a scan root
  that nothing may list is a failure of `init`'s leftover scan, so `init` lists
  it under `Failed:` and exits `1` (it does not tell it under `Not measured`),
  as `doctor` reports it as an `unreadable-file` ERROR; on Linux the floor's
  `init` did the same, and on macOS it skipped the directory and exited `0`. A
  hidden directory alone leaves `--check` saying `no drift` beside the block;
  `--dry-run` with nothing else to list says
  `No changes planned beyond what could not be measured below.`. `doctor` tells
  each hidden directory as one `unreadable-file` ERROR, the finding its walks
  make for a directory under a scan root nothing may list (D8), and otherwise
  reports the floor's findings: no `drift` or `schema-missing` for a held or
  hidden file, no "outside the profile" for an unknown workflow, and an
  `installed-workflows` INFO that names every workflow it can see missing where
  `update` would write it, leaving out only one whose every such surface is
  hidden.

**D14. Every read is a row.** `test/unit/read-site-inventory.test.ts` lists
every file-system read, stat, existence test, listing, realpath, open and access
check on a `generate()`, `init`, `update` or `doctor` path. Its scope is the
import graph, not a list: `commands/update.ts`, `commands/init.ts`,
`commands/doctor.ts` and every module under `harness/`, and every module under
`apps/cli/src` they import at run time, transitively. Each module on that graph
that touches the file system is inventoried, or named in `OUT_OF_SCOPE` with the
reason no read of its is a read of a managed file on those paths (the change
folders `doctor` lists, git's hooks, `init --language`'s write probe, the
installation and root resolvers, the terminal, cospec's own canon and the
wrapped binary's cache), or, for `core/glob.ts`, inventoried for the functions
the marker's containment uses (`PARTIAL_SCOPE`, with the reason for the rest).
An entry that names a module the graph no longer reaches, or one that touches no
file system, fails. Each call site is a row: the file and top-level function,
the call, how many calls it holds, what it reads, and the measuring path it goes
through (a `managed-read.ts` helper, the bounded walker with its unreadable
callback, or a named exemption with the reason, such as cospec's own canon, a
path at the project root, a probe or a containment check whose errno is the
write's own failure, the deleter's one error table, or a read the floor already
answered the same way). The scan lexes each module once, blanking comments,
string and template text and regular expressions, with no regex of its own, and
counts the reads of `node:fs`, `node:fs/promises`, tinyglobby and `bun` (named
imports under any alias, and namespace members), `openSync`, `readSync`,
`createReadStream`, `copyFileSync`, `cpSync` and `globSync` among them, and
`Bun.file`, `Bun.Glob` and `Bun.resolveSync`, also through `globalThis.Bun`. A
read it cannot count fails by itself: an import form it cannot follow (a default
import of a read module, a re-export of one, `require`, `createRequire`,
`import.meta.require`, `process.getBuiltinModule`, a dynamic `import()` of one
or of a computed specifier, that is any argument but a lone string literal) and
a `Bun` member that is neither counted nor one of the known non-reads (`spawn`,
`spawnSync`, `which`, `TOML`, `FileSink`), and a use of an imported read or
namespace member that is not a counted call (passed as a value, a call split
across lines, `fs.promises`). A read with no row fails, and a row whose read is
gone fails, so a later change (edit-aware-leftover-cleanup's leftover
classifier, say) fails the test until its reads have rows. The test's self-test
block appends, to a copy of the tree, each form a review found the earlier
scanner let through (a default import, `Bun.file`, `filter(existsSync)`,
`require`, `nfs.promises.readFile`, a call split across lines, `openSync`,
tinyglobby's `globSync`, a read in an object-literal method, a new core module
whose read a harness module calls) and `process.getBuiltinModule`, a dynamic
`import()`, and (from the confirmation) a computed dynamic specifier, a named
import from `bun`, `createRequire`, `globalThis.Bun.file` and
`import.meta.require`, and requires each to be named, beside the control the
earlier scanner already caught. Walking the rows found the consumers round 5
fixed: the `.codex/skills` migration and its root, the legacy tool-root moves
and their root, the home OpenSpec leftover scan and the global prompts, each of
which read a hidden path as a failure or as absent without telling it. After the
rebase onto edit-aware-leftover-cleanup, its leftover classification, global
prompts and deleter are rows too (`leftover-classify.ts`, `global-prompts.ts`,
`leftover-remove.ts`, the changed `legacy-config-blocks.ts`, `legacy-skills.ts`
and `scan-walk.ts` sites): each read goes through the bounded walker,
`ScanReads` by that change's design U, or the deleter's one error table (its
design R1), named per row. Widening the scope to the import graph found no read
of a managed file left unmeasured: the new rows are the deleter's two `openSync`
calls (its error table) and `update`'s read of the terminal for a consent
answer. Alternative rejected: another grep in the design, which is how four
rounds missed a consumer each.

**D15. A read keeps the stopping point of what it replaced.** Every place this
change replaced a short-circuiting floor expression (`some`, `||`, `&&`, `??`,
`find`, an early return) reads in the floor's order and stops where the floor
stopped, so it reads nothing the floor never read and records no failure the
floor never met. The installed set (`workflowPresence`) was the one site that
read every surface; it now stops at the first surface read as cospec's (D13).
The sites, each checked against `origin/main`: detection (`hasHarnessEvidence`:
the legacy roots' `some`, the skills root `&&` the shared-root writer, the home
skills, the commands' `some`, the rules file, in that order and each an early
return; `hasManagedSkill` and `hasManagedCommand`, a `some` each, stopping at
the first file that stands there, where the floor stopped or ended on a bare
errno; `detectHarnesses`' `retry ||` evidence); the installed set (now stopping,
above); the shared-root owner (`resolveSharedSkillWriters`,
`reconcileSharedSkillTargets` and `sharedSkillRootOwner` read the marker first,
as the first operand of the floor's `??` and `||`, and `hasCurrentSkills` and
`preMarkerOwner` are the floor's `some` and `||`); `availableHarnesses`
(`detectionPaths.some(…) || hasHomeSkillEvidence(…)`, unchanged); home evidence
(`hasHomeSkillEvidence`, the floor's `some` over cospec's names then OpenSpec's,
stopping at the first skill one of the asked authors wrote; it reads past an
unreadable skill only where the floor ended on it); the legacy moves
(`migrateLegacySkills` asks whether shared skills were rendered before it stats
the root, reading less, then lists and reads each copy before the replacement
check, as the floor did; `moveLegacyToolRoots` skips the same consent-gated
roots, `asApplied` keeping a held `init` to the roots it would have moved;
`moveOne` reads both files only where the destination exists, as the floor's
`equivalent` did, and reads the destination past an unreadable source only where
the floor ended on that source); the Copilot cloud tiers
(`implicitCopilotCloudDirective` and `decideCopilotCloud` keep their order,
`hasManagedCloudFiles` classified both files on the floor too, the removal
classifies both files once the guard passed, as the floor's `removalRan` branch
did, and `classifyCopilotAgentReconciliation` asks the alternate profile first);
the manifest (`readManifest`, one read); `init`'s gate adoption
(`state === 'A' ? … : gateAlreadyPresent`, unchanged) and its held moves
(`holdEarlyMoves || setupReadsBlocked(…)`); and `doctor`'s
`reportAbsentWorkflows` (stats surfaces only of a workflow no surface proved
installed, every one of which the floor's `installedWorkflowIds` read) and
`checkDanglingRefs` (both targets, as the floor tested both).

## Every read, failure and command

Each class of file, the read that touches it, and each failure, with what the
floor does, then what this change makes it do. The floor is `main` at `5922811`
(edit-aware-leftover-cleanup merged): that change already answers what the
leftover scan itself cannot read (its design U), so the rows for leftover
candidates (R14–R17, R20, and the scan's part of R21 and R5) say where the
floor's answer stands as it is. Every cell marked as walked below was run
against the floor and against this change by
`test/integration/unreadable-managed-files.test.ts` (the floor by the same file
copied over a `git archive` of `HEAD`); the others were read from the code and
say so. Failures: **A** the file itself, mode 000 (`EACCES`; `EPERM` takes the
same path); **D** a directory where the file belongs (`EISDIR`); **P** its
parent directory, mode 000; **X** a directory further up, mode 000; **N** a
regular file where a parent directory belongs (`ENOTDIR`); **L** the file or a
parent is a link loop (`ELOOP`). Commands: **U** `update` (`--check`,
`--dry-run`, a run), **D** `doctor`, **I** `init` (a refresh of the same
harnesses). `--json` and human output agree in every cell.

Symbols: `✗` a bare `cospec: E…` line, exit 1, no report; `·` silent, exit 0 and
nothing said; `F` a failure of its own file (D3), exit 1, the rest of the report
printed; `Fb` the same, blocking nothing (D4); `W` the binary's
`could not parse … ignoring it` warning, exit unchanged; `A` absent or
unknowable, nothing said; `=` unchanged from the floor. `✗→F` reads "floor →
this change". A cell naming no arrow is one the floor already answered as
listed, and a test pins it.

| #   | Class (read)                                                                                         | Cells that change (floor → now)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Cells that stay                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Project skill `SKILL.md` (detection, installed set, the measuring read)                              | A: D ✗→F, I ✗→F, and U ✗→F under a global `profile`. D (dir): D ✗→F, and U, I ✗→F under a global `profile` with delivery `commands` (the installed-set read meets the skill first, as the floor did). P (`.claude/skills/cospec-explore` 000): D `missing`→F (the directory, not the file), and under delivery `skills` no `drift` for the sibling skills when the hidden one is another workflow's (D13); a plan (`--check`, `--dry-run`, and `files`/`changes` of `--json`) over P: `created`/`add (missing)`→ nothing planned, the file listed as failed. X (`.claude` 000, nothing tracked): U `·` stays, D `·`→F (the walk lists the directory), I `F` | A: U `F` (also under delivery `skills`). D: U, I `F` with no profile. P, N, L: U, I `F` (L: the refusal)                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| R2  | Markdown command (`.claude/commands/cospec/*.md`, cursor, opencode, copilot)                         | A: D ✗→F, I ✗→F; a command the delivery no longer renders: D ✗→F (doctor's walk read it)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | A command the run renders: A: U `F`. D: U, D, I `F`. P: U, I `F`. A command the delivery no longer renders (delivery `skills`, with or without a profile), behind a readable skill: the installed set never reads it, as the floor's `some(…) \|\| …` never did (D13, D15), so every outcome is the floor's: A: U, I `F` (the orphan sweep's read), the other 11 commands removed; D (dir): U, D, I exit 0, the sweep passes the directory over and the other 11 are removed (`doctor`: 11 `drift (removed)`), `--check` exit 1 for those removals |
| R3a | Frontmatter-less tracked command under a scan root (`.gemini/commands/…toml`)                        | A: D ✗→F, I ✗→F. X (`.gemini` 000, tracked below it): U `·` stays, with `.gemini` told under `Not measured` and the records kept (D13), D `·`→F (the walk lists the directory), I `F` (=, its writes fail per file)                                                                                                                                                                                                                                                                                                                                                                                                                                         | A: U `F`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| R3b | Frontmatter-less tracked file outside the scan roots (rules file, schemas)                           | none (the rules file is a `stat`, the rest are `generate()`'s own measuring reads, in `attempt`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | all, `F` everywhere                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| R4  | Shared-root marker `.agents/skills/.cospec-target` (D6: no writer)                                   | A: U, D, I ✗→F                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | D (dir): no signal, the write's `F`. N: U, I `F`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| R5  | Home-scoped skill (`~/.minimax/skills/cospec-*/SKILL.md`, absolute path)                             | A: D ✗→F, I ✗→F (also under delivery `skills`). D (dir): D ✗→F. P (one skill's directory 000): D `would install`→F (the directory), and under delivery `skills` no `drift` for the sibling skills (D13). X (`~/.minimax/skills` 000): U `·` stays, since hidden evidence selects no row (D13); D and I: the floor's home leftover scan already lists the directory (edit-aware-leftover-cleanup design U), and `init`'s writes fail per file (=)                                                                                                                                                                                                            | A: U `F` (also under delivery `skills`). D (dir): U, I `F`. N (`skills` a file): I `F`; D: the floor's home leftover scan lists the folder (U), and this change's reads answer absence (=)                                                                                                                                                                                                                                                                                                                                                         |
| R6  | Copilot cloud file (`cospec.agent.md`, `copilot-setup-steps.yml`)                                    | A: D ✗→F, I ✗→F. A plan (`--check`, `--dry-run`) over an unreadable cloud file: `no drift`, exit 0→F, exit 1 (a real run keeps the one warning). Remove directive (opted out, or github-copilot not configured), A (the file itself 000): U ✗→W (a plan: ✗→F), D `drift (removed)`→F, I ✗→F; the file and its manifest record are kept, and the other cloud file, which can be read and is proven cospec's, is still removed (`update`). P (`.github/workflows` 000): U, D and I as for A, but nothing is removed: the guard that checks the cloud paths cannot look, so the readable agent file stays too (`update`, `--check`)                            | A: U (the binary's one warning, exit 0). The binary aborts its removal at the first cloud file it cannot read and keeps the later one (`test/contract/unreadable-managed-files.test.ts`); cospec decides per file                                                                                                                                                                                                                                                                                                                                  |
| R7  | Orphan cospec skill or command (the sweep's read, `Fb`)                                              | A: D ✗→F, I ✗→F                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | A: U `F`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| R8  | Manifest `openspec/.cospec-manifest.json` (D5: files unmeasured, not rewritten)                      | A: U `·`→F, D `·`→F, I `·`→F (no sidecar, manifest as it was, cleanup skipped)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | D (dir): the write's `F` and PR 6's plan rule, every `harness-manifest-cells` `dir` row                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| R9  | `openspec/config.yaml` (the opt-in read and its save; doctor's `config` check)                       | A and D (dir): U ✗→W, I ✗→W, D ✗→ its one `config` ERROR (D7)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | P, X, N: `A` as the binary (`existsSync`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| R10 | `.codex/skills/cospec-*/SKILL.md` (evidence; the migration's read, `Fb`)                             | A and D (dir): U, D, I ✗→F. A legacy root that cannot be listed: listed as the root                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | N (`.codex/skills` a file): `init` lists the migration's own removal failure, `doctor` says nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| R11 | OpenSpec file under a legacy tool root, destination present (`Fb`)                                   | A: U ✗→F, I ✗→F (source or destination named, whichever failed); `doctor` moves nothing and keeps the leftover scan's outcome (U: `opsx-leftover-kept`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | A without a destination: moved, as the binary renames it. A when the legacy root links to the current one (`.kimi` → `.kimi-code`), so both paths name one file: nothing moves and nothing is read, on either platform (macOS ✗→=, Linux =). D (dir destination): listed, EISDIR                                                                                                                                                                                                                                                                   |
| R12 | `.claude/settings.json` (init's merge read)                                                          | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | A, D, N: `F` or `·` as `harness-failure-isolation.test.ts` pins                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| R13 | `mise.toml` (gate adoption; `init` without `--gate`/`--no-gate`)                                     | A, D (dir): I `·`→F                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | U, D never read it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| R14 | OpenSpec leftover candidate under a scan root (`Fb`)                                                 | none: the floor lists it (`init` `Failed:`, `doctor` ERROR) and stops the project's removals (edit-aware-leftover-cleanup design U), and this change keeps that                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | D (dir): not a file, never visited                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| R15 | `openspec/AGENTS.md` (leftover probe, `Fb`)                                                          | none: the floor (design U) keeps it as `unreadable` on macOS (exit 0, an `opsx-leftover-kept` WARNING) and lists it on Linux (exit 1, an ERROR), and this change keeps that                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | D (dir): not a file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| R16 | Root config file with an OpenSpec block (`CLAUDE.md`, …, `Fb`)                                       | none: as R15 (design U)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | D (dir): not a file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| R17 | OpenSpec skill left in a home skills directory (`Fb`)                                                | Read before the scan, by detection (an OpenSpec-only home skills folder, A): U, D, I ✗→ reported ("Reads before the leftover scan" below). The scan's own read: none (design U lists it and stops the home removals). P: never told as not measured (design U keeps it as `unreadable`)                                                                                                                                                                                                                                                                                                                                                                     | U: the orphan sweep's `F` (A)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| R18 | Sidecar `*.cospec-new`                                                                               | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | named, never read (not walked: no read)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| R19 | Gate files other than `mise.toml` (`hk.pkl`, commitlint)                                             | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | existence only (not walked: no read)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| R20 | Global OpenSpec prompts (`$CODEX_HOME/prompts/opsx-*.md`)                                            | none (design U: a prompt that cannot be read is kept as `unreadable`; a prompts folder it cannot search says nothing, never `Not measured`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `lstat` and the classification's read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| R21 | A directory a walk lists (doctor's three walks, the leftover scan, the sweeps)                       | A (a scan root with nothing generated below, mode 000): D ✗→F (Linux; `·`→F on macOS), I F (Linux =; `·`→F on macOS). A folder of leftovers below a scan root (`.claude/commands/opsx` in a cursor project): D ✗→F (Linux; `·`→F on macOS), I F (Linux =; `·`→F on macOS). N (a scan root that is a regular file): D ✗→A, I A                                                                                                                                                                                                                                                                                                                               | the sweeps' `readdir` in `attempt`: U `F`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| R22 | A file doctor compares with canon or a reference names (absent-workflow INFO, `dangling-ref` target) | P (R1, R5): D `·`/`missing`→F, the directory once. A skill a reference names behind a directory nothing may search: D `dangling-ref`→F, the directory once, no `dangling-ref`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | the walks' own directory findings (R21)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Notes that keep the table honest:

- **Binary column.** R1, R2, R3a, R5, R10: the binary fails the tool
  (`✗ Failed: <Tool> (EACCES …)`), updates the rest, exits 1; cospec fails the
  file, writes the rest, exits 1. R4: the binary reads no marker and carries on
  silently, exit 0; cospec lists it (D6). R9: the binary warns and ignores, exit
  0; cospec says the same sentence and exits 0 (D7). R11: the binary keeps the
  pair as a file that differs and exits 0; cospec keeps both and lists the file
  with its errno (D9). R8, R12, R13, R18: no binary counterpart. R15: the binary
  deletes the file unread; cospec cannot prove provenance without reading, so it
  lists it and keeps it. R16: the binary aborts `init` with a bare `EACCES`;
  cospec lists the file, goes on, and exits 1.
  `test/contract/unreadable-managed-files.test.ts` runs the binary on R1, R4, R9
  and R11 beside cospec.
- **Cells marked `A`** are unknowable, not unhandled: no manifest entry names
  the file, so cospec cannot say it exists. They stay silent as the binary does
  and are pinned by a row that proves no new failure appears for them (`R1-X`:
  `update --check` says nothing and exits 0).
- **R1 and R5 under a profile or delivery**: a plain `update` already lists the
  file because `generate()` visits it; the profile variant is where the
  installed-set read met it first and crashed.
- **Order of reports**: a path reported by detection and again by the measuring
  read appears once (D3), in `update`, `init` and `doctor`.
- **JSON**: `update --json` and `init --json` add entries to `failed`;
  `update --dry-run --json` adds entries to `failures`; `doctor --json` adds
  findings. A leftover candidate the scan lists as a failure is not in
  `opsx.found`; one it keeps as `unreadable` is in `opsx.found` and `opsx.kept`
  (edit-aware-leftover-cleanup design U).

### The D13 table: where a command derives "present" from the file system

Rows are every consumer that derives installed, present or absent from the file
system; columns are the shapes of unreadable: **A** the file itself (`EACCES`;
`EPERM` takes the same path), **Po** its own directory (`cospec-<skill>/`, which
can hold that one workflow's file), **Ps** a shared directory (the `cospec`
commands folder, a skills root, `.cursor/commands`, `.agents/skills`), **X** a
parent of both surfaces (`.claude`, `.gemini`, `~/.minimax/skills`), **D** a
directory where the file belongs (`EISDIR`), **N** a regular file where a
directory belongs (`ENOTDIR`), **L** a link loop (`ELOOP`). Each cell reads
"floor → this tree", for every configuration below unless it says otherwise. `✗`
a bare `cospec: E…` line and exit 1; `abs` absent, as `existsSync` answers; `F`
a listed failure, exit 1; `nm` not measured: nothing written, created, rewritten
or removed because of it, told once under `Not measured`, exit unchanged; `held`
a file whose text depends on an unknown workflow, measured and never written;
`=` the floor's answer, unchanged; `ref` PR 6's link-loop refusal.
Configurations: no profile (`update` renders every workflow, so no workflow is
unknown to it, and a write below a hidden directory fails per file, as the
floor's did); a profile narrowing the set (`init` without one, then a global
`profile`, so seven installed workflows lie outside it); a profile `init` ran
under (five installed); delivery `skills`, `commands` or `both`, also switched
after `init` (the delivery prune); one harness, and two (`claude,gemini`), which
answer row by row as one does.

| Consumer                                                                                                                                                           | A                                                                                                                                                                                                                                                                              | Po                                                                                                                                                                       | Ps                                                                                                                                                  | X                                                                                                                     | D                                                                                            | N   | L       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --- | ------- |
| `update`'s and `init`'s selection (the set a row renders, under a profile)                                                                                         | a surface read before any surface proved the workflow (the floor read it and ended on a bare errno): ✗ → F (the file), the workflow unknown unless a later surface proves it, rendered only when the profile names it; a surface after one that proved it: never read (=, D15) | abs → nm; the workflow is unknown, not rendered, `held` where its siblings name it                                                                                       | abs per workflow → nm; nothing of an unknown workflow is created or rewritten in the readable surface; the profile's files below fail as before (F) | as Ps; `.claude` and `.gemini` with nothing else selecting the row: not detected (=)                                  | as A: ✗ → F where the floor read it, never read after a surface that proved the workflow (=) | =   | = (ref) |
| `update --check`, `update --dry-run` (a plan's `files`, `changes`, verdict)                                                                                        | F, nothing planned (=)                                                                                                                                                                                                                                                         | `created` + F → F, nothing planned; a `held` change: nm, and `--check` exits 1 as the floor did                                                                          | `created` + F → F, nothing planned                                                                                                                  | as Ps; a hidden directory alone leaves `no drift` (exit 0) beside `Not measured`                                      | ✗ → F                                                                                        | =   | = (ref) |
| Detection (`hasHarnessEvidence`, home skills, rules file)                                                                                                          | ✗ → evidence, F                                                                                                                                                                                                                                                                | abs (=): no evidence                                                                                                                                                     | abs (=): no evidence                                                                                                                                | abs (=); a tracked file below it (`.gemini`): nm, exit 0; `~/.minimax/skills`: abs (=), no longer F                   | ✗ → evidence, F                                                                              | =   | =       |
| Removal of a tracked frontmatter-less file (the delivery prune)                                                                                                    | F, record kept (=)                                                                                                                                                                                                                                                             | skipped, record dropped, exit 0 → nm, record kept; `update` exit 0; `init` exits as its leftover scan says (D8: on macOS 0 → 1 when that scan cannot list the directory) | as Po                                                                                                                                               | as Po                                                                                                                 | F (=)                                                                                        | =   | = (ref) |
| Orphan markdown and the sweep's base directory                                                                                                                     | F (=)                                                                                                                                                                                                                                                                          | skipped → nm, an OpenSpec-named folder under a project skills base too (it could hold anything)                                                                          | the base itself unlistable: F (=)                                                                                                                   | skipped → nm                                                                                                          | F (=)                                                                                        | =   | = (ref) |
| `doctor`'s drift and `schema-missing` (comparison with canon, no probe)                                                                                            | ✗ → F (the file)                                                                                                                                                                                                                                                               | `schema-missing`, and `drift` for a sibling that names it → F (the directory), no guess                                                                                  | `schema-missing` per hidden file → F (the directory)                                                                                                | as Ps                                                                                                                 | ✗ → F                                                                                        | =   | =       |
| `doctor`'s `dangling-ref` target                                                                                                                                   | present (=)                                                                                                                                                                                                                                                                    | `dangling-ref` → F (the directory), not dangling                                                                                                                         | as Po                                                                                                                                               | as Po                                                                                                                 | present (=)                                                                                  | =   | =       |
| `doctor`'s `installed-workflows` INFO (no profile)                                                                                                                 | ✗ → the workflow is there, not listed                                                                                                                                                                                                                                          | listed → left out when every surface `update` writes it to is hidden                                                                                                     | listed → listed while one surface `update` writes it to is readable and missing (=)                                                                 | as Ps                                                                                                                 | ✗ → not listed                                                                               | =   | =       |
| `doctor`'s "installed outside the profile" INFO                                                                                                                    | ✗ → listed only when another surface was read                                                                                                                                                                                                                                  | not listed (=)                                                                                                                                                           | not listed (=)                                                                                                                                      | not listed (=)                                                                                                        | ✗ → as A                                                                                     | =   | =       |
| `doctor`'s and `init`'s walks (a directory below a scan root)                                                                                                      | the file (D8)                                                                                                                                                                                                                                                                  | macOS `·`, Linux ✗ or F → F (D8)                                                                                                                                         | as Po                                                                                                                                               | as Po (a scan root itself, R21)                                                                                       | not a directory                                                                              | =   | =       |
| `.codex/skills` migration (`migrateLegacySkills`, R10)                                                                                                             | ✗ → F, blocking nothing (D4)                                                                                                                                                                                                                                                   | abs → nm: an empty folder or one holding a copy, with or without a profile; nothing removed, exit unchanged                                                              | `.codex/skills` unlistable: ✗ → F (the root)                                                                                                        | `.codex` hidden: abs → nm                                                                                             | ✗ → F                                                                                        | =   | =       |
| Legacy tool-root moves (`moveOne`, `moveLegacyToolRoots`, `consentLegacyMoves`, R11)                                                                               | with a destination: F (=); without one: moved (=)                                                                                                                                                                                                                              | the source's folder: abs → nm, nothing moved; the destination's folder: the move writes there and fails per file (=)                                                     | as Po                                                                                                                                               | the legacy root (`.kimi`) hidden below it: abs → nm; a run's cleanup of the emptied root fails as the floor's did (=) | F (=)                                                                                        | =   | =       |
| A `.codex/skills` copy whose replacement is held                                                                                                                   | —                                                                                                                                                                                                                                                                              | removed with no replacement written → kept (`preserved-modified`, `noReplacement`, told on its own receipt line), the replacement nm                                     | as Po                                                                                                                                               | as Po                                                                                                                 | —                                                                                            | —   | —       |
| Detection's read of an OpenSpec skill in a home skills dir (`hasHomeSkillEvidence`, before the leftover scan)                                                      | ✗ → evidence for `init`'s auto-selection, F blocking nothing; no evidence of a cospec skill, so nothing said (`update`, `doctor`, `init --harness` of another row)                                                                                                             | abs (=): no evidence                                                                                                                                                     | abs (=)                                                                                                                                             | abs (=)                                                                                                               | ✗ → as A                                                                                     | =   | =       |
| The leftover classification (`classifyLeftovers`, `leftoverScanFiles`, `probeAgentsFile`, `findLegacyConfigBlocks`, `linkLeadingHere`, `sharedSkillEntriesOnDisk`) | design U (=): listed and a stop, kept as `unreadable`, or passed over                                                                                                                                                                                                          | a folder under a root the scan walks: F on both platforms (D8; macOS `·` → F, Linux =)                                                                                   | as Po                                                                                                                                               | as Po                                                                                                                 | not a file                                                                                   | =   | = (ref) |
| The deleter (`removeLeftover`, `dropLegacyCopy`, `stripReleasedBlock`, `pruneLeftoverDirs`)                                                                        | its one error table (=, design R1)                                                                                                                                                                                                                                             | =                                                                                                                                                                        | =                                                                                                                                                   | =                                                                                                                     | =                                                                                            | =   | = (ref) |
| Home OpenSpec skills and global prompts (`homeSkillFiles`, `findGlobalPromptLeftovers`, R17, R20; `init`, `doctor`)                                                | F, the home removals stopped (=, edit-aware-leftover-cleanup design U)                                                                                                                                                                                                         | an OpenSpec-named folder: kept as `unreadable` (=, design U), never `nm`, also not by the orphan sweep of a home skills dir; cospec's own folder: `doctor` F (R5-P)      | the home skills dir unlistable: F (=, design U)                                                                                                     | `$CODEX_HOME/prompts` hidden: nothing said (=, design U); `~/.minimax` hidden: `nm` for cospec's own skills only      | F (=)                                                                                        | =   | =       |
| A held file's own outcome (a plan's label, `doctor`'s finding)                                                                                                     | —                                                                                                                                                                                                                                                                              | the same for every candidate render (absent, edited, foreign, different from all): the floor's label and finding (=); the candidates disagree: no finding, nm            | as Po                                                                                                                                               | as Po                                                                                                                 | —                                                                                            | —   | —       |

Round 3 ran 140 projects, 980 runs per side, and wrote that every `update`,
`--check` and `--dry-run` exit code was the floor's. That was not true for a
consumer its projects never exercised: the `.codex/skills` migration listed a
copy behind a folder nothing may search as a failure, so `update`, `--check`,
`--dry-run` and `init` exited 1 where the floor exited 0. Round 5 fixed that and
the other consumers D14's rows found, and re-ran the reviewer's sweep against
`origin/main`: 72 projects (claude, cursor, opencode, codex, gemini, kimi,
minimax-code, github-copilot and pairs of them, every configuration above, real
OpenSpec leftovers, `.kimi` and `.codex/skills` copies, and the held-file and
legacy-copy cases of this round), each by `update --check`, `update --dry-run`
and `update` (human and `--json`), `doctor` (human and `--json`) and `init`, 648
runs per side, on macOS. The floor ended on a bare errno in 72 runs; this tree
in none. Of the 432 `update`, `--check` and `--dry-run` runs, 18 exit
differently, each a cell the table names: a plan over an unreadable Copilot
cloud file (R6, 12 runs, 0 → 1), the opted-out removal of an unreadable cloud
file (R6, 2 runs, the floor's bare errno → the warning and 0), and an unreadable
manifest (R8, 4 runs, 0 → 1). Of the 144 `doctor` runs, 46 exit 1 where the
floor exited 0, each for a hidden directory told as `unreadable-file`, and 2
exit 0 where the floor ended on a bare errno (R5-N). Of the 72 `init` runs, 22
exit 1 where the floor exited 0: 21 for a directory its leftover scan cannot
list (D8) and 1 for the unreadable manifest (R8). No run writes, creates or
removes a file the floor did not: the tree differs only where this tree leaves a
held file as it is (234 files the floor rewrote, 32 it created, sidecars
included), keeps a file the floor removed (21 entries: a `.codex/skills` copy
whose replacement is held, and a `.kimi` move an unreadable manifest holds), or
keeps manifest records the floor dropped (17 runs). Round 6 re-ran the sweep,
extended by six projects (the three reads before the leftover scan, a link back
at the destination, a `.claude` leftover folder in a cursor project and a
retired `.codex/skills` copy), against the new floor `2c9c37b`: 74 projects, 666
runs per side, on macOS. The floor ended on a bare errno in 88 runs; this tree
in none. Of the 444 `update`, `--check` and `--dry-run` runs, 30 exit
differently, each a named cell: a plan over an unreadable Copilot cloud file
(R6, 12 runs, 0 → 1), the opted-out removal of an unreadable cloud file (R6, 2
runs, bare errno → the warning and 0), an unreadable manifest (R8, 4 runs, 0 →
1), and the OpenSpec-only home skills (12 runs, bare errno → 0, "Reads before
the leftover scan"). Of the 148 `doctor` runs, 44 exit 1 where the floor exited
0, each for a hidden directory told as `unreadable-file` or a folder its walk
cannot list (D8). Of the 74 `init` runs, 19 exit 1 where the floor exited 0 (18
for a directory its leftover scan cannot list, D8, and 1 for the unreadable
manifest, R8) and 1 exits 0 where the floor ended on a bare errno (the
OpenSpec-only home skills, `init --harness claude`). The trees differ where this
tree leaves a held file or the manifest's records as they are (as in round 5),
and where the floor ended on a bare errno and this tree goes on: `init` with no
`--harness` writes minimax-code's skills, which auto-selection picks by the
OpenSpec skills' names as the binary's existence test does, `init --yes` removes
the proven leftover `.kimi-code` copy beside an unreadable `.kimi` one, and the
opted-out run removes the readable cloud agent file (R6). Round 7 re-ran the
sweep against the floor, `main` at `5922811`, extended by three projects (an
unreadable `.windsurf` copy with the manifest unreadable, under
`init --harness devin` and `init --harness claude`, and a `.kimi-code` skill
folder that links back to an unreadable `.kimi` copy): 77 projects, 693 runs per
side, on macOS. The floor ended on a bare errno in 108 runs; this tree in none.
For the 74 earlier projects every exit code pair and every count of tree
differences is the round-6 one against `2c9c37b` (88 of the bare errnos). The
three new projects add: the `.windsurf` projects end on a bare errno on the
floor in every `update`-family run and in `init --harness devin`, and exit 1
here with the copy or the manifest listed; `init --harness claude` goes 0 → 1
for the unreadable manifest (R8), listing the manifest alone and reading no
`.windsurf` file (D4), where the floor removed the readable leftover and wrote
its sidecars; the folder-level link back goes from the floor's bare errno to 0
in `init`, `update` and its two plans (6 `update`-family runs, 1 `init`; "Reads
before the leftover scan"). Round 8 re-ran the reviewer's prune-class cells
against `origin/main` (`5922811`): 162 projects (claude, gemini, kilocode and
opencode, a command under delivery `skills` or a skill under delivery
`commands`, after `init` or under a profile, every mutation) by six commands,
972 runs per side, on macOS. The floor ended on a bare errno in 84 runs; this
tree in none. No `update`, `--check` or `--dry-run` run exits differently
(before the fix of D15, the delivery prune of a command behind a readable skill
kept 11 files and exited 1 where the floor exited 0). 96 `doctor` and `init`
runs go 0 → 1, each for a directory above the file nothing may search (D8, D13).
No run writes, creates or removes a file the floor did not; the manifest alone
differs (25 runs), keeping the records of the files it could not measure.

`test/integration/unreadable-managed-files.test.ts` ("D13") holds 49 of these
cells as data, at least one per row and column, among them every configuration
the confirmations named, the installed set's stopping point (a surface the
delivery no longer renders, mode 000 or a directory, under delivery `skills` and
`commands`, with and without a profile, for claude and opencode: where the
floor's read stopped at the readable skill, every outcome is the floor's, the
delivery prune's eleven removals and `doctor`'s eleven `drift (removed)`
findings included), a hidden OpenSpec-named folder under a project skills base
(told as not measured), the legacy-root consumers (an empty
`.codex/skills/cospec-explore` and one holding a copy, with and without a
profile; a held replacement; a hidden `.kimi` source; a hidden home OpenSpec
skill; a hidden prompts folder) and the held files (candidates that disagree, a
hand-edited sibling, a missing sibling of an installed workflow), the new cells
human and `--json`. It compares each command with the floor's own run on the
same platform (D12): the exit code, the failures (never one path twice), the
tree, a plan's changes and `doctor`'s findings, allowing only the differences
above, named per cell, requiring the floor's guesses about a hidden file to be
gone, the findings that do not depend on them to stay, and no hidden file to be
planned. `test/unit/init/workflow-presence.test.ts` holds the first row by
shape, for a project row and a home-scoped one, and the generation that must not
write from a guess.

### Reads before the leftover scan

edit-aware-leftover-cleanup's design U left three reads that come before the
leftover scan ending the run on a bare errno, "as before", for this change to
answer. This table replaces its "Read before the scan" table; that change is
archived (`openspec/changes/archive/2026-12-07-edit-aware-leftover-cleanup/`)
and its design stays as it was archived. The floor is `main` at `5922811`; every
cell was run on macOS and on Linux, human and `--json`
(`leftover-unreadable.test.ts`, block "reads before the leftover scan", and the
three D13 cells `reads before the scan / …`).

| Read before the scan                                                                                                           | Floor (`5922811`)                                                                                                                | Now                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Harness detection reads the skills in a home skills folder holding only OpenSpec's, one mode 000 (`hasHomeSkillEvidence`)      | every command ends on `cospec: EACCES: … open '<skill>'`, exit 1                                                                 | `init --harness minimax-code` and `init` with no `--harness` (auto-selection, which counts the skill as OpenSpec's evidence and records it blocking nothing): the skill listed once under `Failed:`, the home removals stopped by the leftover scan (design U), the project leftovers still removed, exit 1. `init --harness claude`, `update`, `update --check`, `update --dry-run`: an OpenSpec skill is no evidence of a cospec skill, so nothing is said, exit 0. `doctor`: its home leftover scan lists the skill, one `unreadable-file` ERROR, exit 1 |
| A legacy-root move compares a mode 000 `.kimi` copy with its `.kimi-code` replacement (`moveOne`)                              | `init`, `update`, `update --check`, `update --dry-run` end on `cospec: EACCES: …` (`realpath` on macOS, `open` on Linux), exit 1 | the copy listed against its own path under `Failed:` (`Failures:` for the plan), never moved or dropped, blocking nothing (D9), exit 1; the leftover scan keeps it as `unreadable` (a root the scan before edit-aware cleanup never walked); `doctor`, which moves nothing, keeps the floor's `opsx-leftover-kept` WARNING, exit 0                                                                                                                                                                                                                          |
| `doctor`'s harness-markdown walk lists a folder under a scan root it cannot list (`.claude/commands/opsx` in a cursor project) | Linux: `doctor` ends on `cospec: EACCES: … scandir`, `init` lists the folder (exit 1); macOS: both pass the folder over, exit 0  | the folder is one `unreadable-file` ERROR in `doctor` and one `Failed:` entry in `init`, exit 1, on both platforms (D8)                                                                                                                                                                                                                                                                                                                                                                                                                                     |

The exit codes that differ from the floor's are the first row's: where the floor
ended on a bare errno (exit 1), `update`, its two plans and `init` of a row
other than minimax-code exit 0, because the file they would have crashed on is
neither evidence of anything they write nor a file they measure; and the third
row's macOS `doctor` and `init`, 0 → 1, which D8 names; and, for the second
row's move, a folder-level link back on macOS, below. A link at the destination
that leads back to the copy, at the file or at its folder, or a legacy root that
links to the current one, is still one file under two names: the move reads
nothing and moves nothing, on both platforms. On macOS the floor ended `init`,
`update` and its two plans on `realpath` for the folder-level link and for the
root link. For the folder-level link they now exit 0, the copy kept by the
leftover scan as `unreadable` (design U), and `doctor` keeps the floor's
`opsx-leftover-kept` WARNING and exit 0. For the root link the copy's one real
path is in the current root, where the floor's own read of a mode 000 OpenSpec
skill lists it and exits 1 with no link at all; they list it the same way, exit
1, as the floor's exit code.

The archive of edit-aware-leftover-cleanup put its requirement "What the
leftover scan cannot read is never worse than before" in the main
`opsx-migration-detection` spec. It says that a read before the scan ends the
run as before (its scenarios "An unreadable OpenSpec home skill still ends
detection" and "An unreadable legacy copy still ends the move"), and the
scenario for cospec's own home skill folder of mode 000 in "An unreadable
candidate the earlier scan never read is kept" says `doctor` exits 0, where this
change's R5-P cell tells the folder and exits 1. This change's delta replaces
that rule: it removes the first requirement and adds it back as "What the
leftover scan cannot read is never judged, removed or fatal", keeping its first
scenario word for word (a modification could not drop the two scenario names,
which `archive/scenario-preservation` refuses), beside "No read before the
leftover scan ends the run", and it modifies the second so that scenario allows
R5-P's `unreadable-file` ERROR.

## Risks / Trade-offs

- [A harness is now selected, and listed as failing, because one file under it
  is unreadable] → deliberate (D2); the alternative is silence. The failure
  names the file and goes away with the permission.
- [A directory failure line stands in for the files below it] → one line per
  unsearchable directory; the per-file lines of PR 6 stay for files a write
  visits, deduped by prefix (D3).
- [`isOutsideProject` now throws for `EACCES`/`EPERM`] → every caller is audited
  and tested (D8); a caller that forgot would crash, which the propagation test
  and the table would show.
- [An unreadable manifest suppresses the measurement of every frontmatter-less
  file] → one clear failure beats 75 invented sidecars; `update --check` still
  exits 1.
- [macOS and Linux differ in where a mode-000 file fails] → outcomes are defined
  by effect (D12); the floor differs by platform only in the D8 walk cells, so
  the oracle keeps one floor run per platform, and the change's test files were
  run on Linux as a user other than root (CI runs Linux).
- [Scope] → a defect found while implementing that is not a cell here is
  reported to the roadmap, not fixed in passing.

## Operational surface

Local CLI only: no bind address, container or runner change, no secrets, no
connection limits. The wrapped binary stays the pinned 1.17.0 (accepted range
unchanged). The interactive surface is the `update`, `update --check`,
`update --dry-run` and `init` receipts and exit codes and `doctor` findings;
`--json` keys stay additive.
