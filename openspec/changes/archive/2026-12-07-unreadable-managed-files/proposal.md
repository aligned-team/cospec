# Proposal

## Why

A managed file that cospec cannot read ends the run on a bare errno. After
`cospec init --harness claude,cursor --yes --no-gate`,
`cospec config set delivery skills` and
`chmod 000 .claude/skills/cospec-explore/SKILL.md`, both `cospec update --check`
and `cospec doctor` print the one line
`cospec: EACCES: permission denied, open '…/SKILL.md'` and no report, where the
pinned OpenSpec 1.17.0 binary lists the file as a failure of its tool and
carries on. `cospec init` ends the same way, and so do `update` and `init`
whenever the unreadable file is one a read outside `generate()` meets first: a
skill, command or leftover candidate, a home-scoped skill, the shared-root
marker, a `.codex/skills` copy, a legacy-root file, an OpenSpec leftover.

Other reads do not crash but lie. An unreadable `openspec/.cospec-manifest.json`
reads as no manifest, so `cospec update` marks 75 tracked files
`preserved-foreign`, writes a sidecar for each, drops them from the rewritten
manifest and exits 0. On macOS, where `realpath` of a mode-000 file or directory
fails, the containment check calls it "outside the project" and the leftover
scan skips an unreadable `CLAUDE.md` or `openspec/AGENTS.md` without a word,
while on Linux the same file is an error. An unreadable `mise.toml` silently
means "no gate adopted".

## What Changes

- Every read of a file cospec manages or measures, by every command and mode
  that makes it (`update`, `update --check`, `update --dry-run`, `init`,
  `doctor`, human and `--json`), answers an unreadable file the same way: the
  file is one per-file failure with its path and the errno's reason, the rest of
  the report still prints, and no bare errno ends the run. A permission failure
  (`EACCES`, `EPERM`) and a directory where the file belongs (`EISDIR`) are
  failures; an unsearchable directory above the file hides it, which is an
  outcome of its own (below); a missing file, and a path under a regular file
  (`ENOTDIR`), are absence, as for the binary; a link loop stays PR 6's refusal.
  Any other errno still propagates.
- `update` and `init` exit 1 for such a file, listing it under `Failed:` and in
  the existing `failed` array of `--json`; `update --dry-run` lists it in
  `failures`; `update --check` exits 1 and never says "no drift" for a file it
  could not read; `doctor` reports an `unreadable-file` ERROR once per path. No
  `--json` key is removed or retyped; the one key added is `notMeasured`
  (below), present only when it has an entry.
- A read that decides what a run writes or keeps (detection, the installed set,
  the shared-root marker, the manifest, the file being measured) is a failed
  write for cleanup: the run removes nothing, as PR 6 decides. A read that only
  decides whether one file is removed (an orphan, a legacy copy, a leftover
  candidate) is listed, leaves that file, and blocks nothing.
- An unreadable manifest is one failed file: the files it tracks are not
  measured (no sidecar is written for them, no outcome invented), the manifest
  is not rewritten, and `doctor` names its permission instead of "missing or
  unparseable". An unreadable shared-root marker leaves that root with no writer
  for the run. An unreadable `config.yaml` is ignored with the binary's
  `could not parse` warning, as the binary ignores it.
- The containment check no longer reads "cannot be resolved" as "outside the
  project": an unreadable file or directory is reported on macOS and Linux
  alike, not skipped on one and fatal on the other. `doctor`'s three directory
  walks and `init`'s leftover scan list a directory they cannot list instead of
  ending the run, and treat a scan root that is a regular file as absent.
- An unreadable `mise.toml` (the gate-adoption read) and an unreadable
  `.codex/skills` copy or legacy-root file are failed files, never silently "no
  gate" or a crash.
- A Copilot cloud file that a removal (the config opts out, or github-copilot is
  not configured) cannot read stays, keeps its manifest record and is told: the
  binary's one warning for `update` (exit 0), a failed setup file for `init`,
  one `unreadable-file` finding for `doctor`. `update --check` and `--dry-run`
  never call an unreadable cloud file current: they list it and exit 1, as for
  every other file they could not measure, and a plan whose only news is a
  failure does not say managed files are up to date. A path is listed once in
  `update` however many reads and moves met it.
- `doctor` tells a directory above a file canon names (or a skill a reference
  names) that nothing may search as that directory, never as a missing file, a
  workflow `update` would install, or a dangling reference.
- What cospec could not measure changes nothing it can measure. A file a
  permission hides (a directory above it that nothing may search) is a third
  answer beside present and absent, in every place a command derives
  "installed", "present" or "absent" from the file system, and for everything a
  run can measure the result (writes, creations, rewrites, removals, moves, the
  exit code, `doctor`'s findings) is the one the code before this change gave.
  No directory proves what is below it. A workflow none of whose files a run
  could read is not rendered, so nothing of it is written in any surface, and a
  file whose text depends on it is left as it is; a plan lists a hidden file it
  would write as a failure and plans nothing for it (never `created` or `add`);
  a removal behind such a directory (the delivery prune of a tracked or orphan
  file) is not made and keeps its manifest record; hidden evidence selects no
  harness. What could not be measured is told once, under `Not measured` and as
  `notMeasured` in `--json`, without failing the run, and by `doctor` as an
  `unreadable-file` finding for the directory. A read that decides what a run
  writes also holds the legacy tool-root moves that run before generation
  (`.kimi` to `.kimi-code`), which were moved while the receipt said cleanup was
  skipped.
- No input the code before this change answered ends a run: a read that replaced
  an `existsSync` gate still answers an errno outside the expected set (an
  over-long link target) as "not there"; only a read nothing gated propagates
  it.
- Not changed: a file that is not there, a directory cospec can only learn about
  from a file it cannot see (an unsearchable `.claude/` that nothing in the
  manifest names) stays unknowable, as for the binary; nothing is ever written
  or removed outside the project; PR 6's write, refusal and cleanup behaviour
  stays as it is.

## Capabilities

### New Capabilities

### Modified Capabilities

- `harness-workflows`: the requirement that a cleanup step or a read that fails
  is one file's failure now covers every managed read; new requirements for
  evidence reads, the manifest, the shared-root marker, legacy and
  `.codex/skills` copies, scans and walks, `doctor`'s one finding per path, and
  platform-neutral containment.
- `opsx-migration-detection`: an unreadable leftover candidate is listed and
  never hides or fails the scan.
- `copilot-cloud-agent`: an unreadable `config.yaml` reads as undecided with the
  binary's warning, for `update`, `init` and `doctor`.

## Impact

- `apps/cli/src/core/managed-files.ts` (`readManifest`), a new
  `apps/cli/src/core/managed-read.ts`, `apps/cli/src/commands/update.ts`
  (`isManagedFile`, `isManagedCommand`, `installedWorkflowIds`,
  `detectHarnesses`, `generate`), `apps/cli/src/commands/init.ts`
  (`gateAlreadyPresent`, `leftoverScanFiles`, `probeAgentsFile`,
  `homeSkillLeftovers`), `apps/cli/src/commands/doctor.ts` (the harness-document
  read, `checkStaleSidecars`, `checkOpsx`, the manifest check),
  `apps/cli/src/harness/scan-walk.ts` (`isOutsideProject`, `walkProjectFiles`,
  `reachesWithoutLink`), `harness/shared-root.ts`, `harness/home-root.ts`,
  `harness/legacy-skills.ts`, `harness/legacy-config-blocks.ts`,
  `harness/copilot-cloud.ts`.
- Docs on the pages that own the facts: `apps/docs/guide/harness-setup.md`,
  `apps/docs/reference/commands.md` (the `doctor` row),
  `apps/docs/reference/configuration.md` (the unreadable config), and
  `docs/harness-integration.md`; and `.agents/shared.md` (then
  `mise run agents:sync`).
- No `--json` key is added, removed or retyped: a failure is an entry of the
  existing `failed` (`update`, `init`), `failures` (`update --dry-run`) or
  `findings` (`doctor`) lists. `parity-pending.yaml` stays `[]`.

## Surfaces

- [x] interactive — `update`, `update --check`, `update --dry-run`, `init` and
      `doctor` receipts, findings and exit codes for an unreadable file
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
