# Design

## Context

A file with more than one hard link has several names, all equal. Asked for the
real path of one of them, Bun 1.4.4 on macOS sometimes answers with another: the
name the kernel cached last. Measured on this machine (scripts and counts in the
change's scratch, `closeout/pr15/mech/`), each process creating a file outside a
folder, a hard link to it inside, reading the outside name, then asking for the
inside name's real path, 2000 times:

| Runtime and call                                 | 1 process | 12 processes at once |
| ------------------------------------------------ | --------- | -------------------- |
| Bun `fs.realpathSync`                            | 0         | 6 to 15 per process  |
| Bun `fs.realpathSync.native`                     | 0         | 8 to 19 per process  |
| Bun `fs.promises.realpath`                       | 1         | 12 to 23 per process |
| Bun: real path of the folder, joined with name   | 0         | 0                    |
| Bun: real path of a directory, either form       | 0         | 0                    |
| Bun: `stat` device and inode, `O_NOFOLLOW` fstat | 0         | 0                    |
| Node 22.23.2, all three `realpath` forms         | -         | 0 in 24,000          |
| Bun on Linux (container, uid 1000), all forms    | -         | 0 in 24,000          |
| C `realpath(3)`, alone and beside Bun            | 0         | 0 in 62,000          |
| C `realpath(3)` called from Bun through FFI      | -         | 0 in 24,000          |
| C `open` then `fcntl(F_GETPATH)`, C load only    | 0         | 0 in 24,000          |
| C `open` then `fcntl(F_GETPATH)`, beside Bun     | -         | 5 in 36,000          |

So the C library's `realpath`, which walks the path by name (and which Node's
`.native` form calls), is right; the kernel's name for an open file
(`F_GETPATH`) is the one that can be another link's, and Bun's answer behaves
like it. Bun's `realpath` opens the path, which is also why it refuses a mode
000 file on macOS, and why it refuses the real path of a folder the process may
search but not read (mode 111 or 311), though it resolves the files in that
folder. With nothing else running, the floor almost always answers right, which
is why every suite passed; under a parallel test run or a busy machine, it does
not. Two more measurements under the same load, 24,000 each: a file whose second
link was removed before the call, and a file of one link renamed from a folder
where its old name was cached, were answered right every time. One link is
enough to trust the answer. One shape is wrong even at rest: Bun names a FIFO
with a second link in another folder by that other link, every time.

cospec compares such answers to decide containment (every write and delete goes
through `resolveTarget`), whether two paths are one file, and where a link
leads. A wrong name moves a file across the project boundary in either
direction: a `CLAUDE.md` in the project hard-linked to a file elsewhere was
judged outside, so its block went unfound (4 to 8 times in 3000 under load); a
link in the project to an outside file that also has a name in the project was
judged inside (18 and 50 times in 9000, in two runs under a heavier load). The
ports of the binary's checks (`core/glob.ts`, `core/spec-paths.ts`, the schema
lookup) answered differently from the binary, which runs under Node.

## Goals / Non-Goals

**Goals:**

- Every real path cospec compares is right for a file with any number of links,
  however busy the machine is.
- At rest, every answer the runtime gives right is returned as it is, spelling
  included, and every refusal is the runtime's own, with its errno.
- A file with one link, a directory, and every system but macOS keep the
  runtime's call as the only thing that decides the answer.
- One rule in one place, and a test that fails on a real path taken any other
  way.

**Non-Goals:**

- Changing what a refusal is: a loop, a dangling link, a missing file, a file
  named with a trailing slash and a path the process may not search are refused
  by the same errno as before.
- Changing where Bun and Node differ outside the hard-link class (D1's list).
- Fixing Bun. The finding is reported outside this change.

## Decisions

### D1: the runtime answers first; its answer is replaced only when it is shown wrong

The invariant: for every path, `realPathByName(path)` and
`realPathByName.native(path)` (`apps/cli/src/core/real-path.ts`) return what a
correct real path returns, spelled as the runtime spells it at rest, or fail
with the errno the runtime's own call fails with. The helper never adds a
failure, never changes an answer the runtime gave right, and never names a path
inside the project when its real path is outside.

The structure that keeps it:

1. The runtime is asked with the call the site made before (`realpathSync` or
   `.native`). A refusal is thrown as it is.
2. On any system but macOS the answer is returned. `realPathOn(platform)` builds
   the helper for a platform; `realPathByName` is this process's.
3. On macOS, `stat` of the path counts its links (the non-native form starts
   from the path `resolve`d, as Bun's `realpathSync` folds a `..` in its input
   first). A directory or a file of one link: the answer is returned.
4. For a file of several links, the links at the end of the path are followed by
   hand. A relative link text is walked one name at a time from the real path of
   the folder that holds the link, as the kernel walks it: `.` is skipped, `..`
   takes the parent (exact, that path having no link in it), any other name is
   joined and `lstat`ed, and a link on the way is followed the same way. So a
   `..` after a linked folder goes where the kernel goes, and no path is built
   longer than the kernel's own walk: a relative text joined whole to a deep
   folder can be longer than macOS lets a path be (1023 bytes), though the
   kernel walks it. An absolute text is read as it is, no longer than the link
   itself. The target reached must be the file `stat` reached (device and
   inode).
5. Its folder's real path is taken. A directory's real path is never another
   name. A folder Bun refuses for a permission is resolved as the kernel reaches
   it: through the link it is (its text walked as in step 4), or as the real
   path of its parent joined with its own entry there, found as in step 6. A
   directory has one entry in its parent, so the last search of step 6 always
   finds it, under any folding the volume makes.
6. The runtime's answer is right when its folder is that folder and its name is
   the entry on disk the path's last name opens. The folder is that folder when
   it is the same string, or has as many names, each name that differs being
   that same folder on disk (device and inode) and not a link to it. A folder
   has one entry in its parent, so a name the volume opens as that entry, under
   any folding, is that folder; the runtime never answers through a link, so an
   answer whose folder is spelled through one is replaced. The entry is read
   from the folder's listing: the path's last name, when the folder has an entry
   of exactly that name; else the one entry equal to it under JavaScript's
   folding (NFD, then lower case) that is the file itself; else, when no entry
   equal to the name, exactly or under that folding, is the file itself, the one
   entry that is the file itself (`lstat` device and inode), which is how the
   entry is found when the volume opens the path's name under a folding
   JavaScript's lower case does not model (a case-insensitive APFS volume opens
   `STRASSE.md` as `straße.md`, and folds σ and ς, ſ and s, µ and μ, ﬁ and fi,
   among others). That last search reads at most 1024 entries, one `lstat` each;
   it runs only where neither of the first two finds the file, which at rest
   means such a folding, and the folders cospec resolves files in hold tens of
   entries. A larger folder keeps the name as the path spells it. A right answer
   is returned as it is, so it keeps the spelling on disk, as the floor did. A
   wrong one is replaced by the folder joined with that entry's name as it is on
   disk (the answer's own spelling of the folder when the folder is right).

   No entry is found in three cases: the folder cannot be listed (mode 111 or
   311), it holds more than 1024 entries, or two of its entries are the file
   (two hard links of it in that one folder) and the path spells neither as
   JavaScript folds names. Then an answer in that folder whose name equals the
   path's under JavaScript's folding is kept. When either name is not ASCII, the
   volume is asked instead of guessed: an answer whose name, in that folder, is
   the file itself (its own entry, by device and inode) is kept. Two ASCII names
   that differ under JavaScript's folding are two entries on any volume. Any
   other answer is replaced by the folder joined with the name as the path
   spells it, which is not always the spelling on disk.

7. The check is total. Everything after the runtime's first call sits inside one
   guard that returns the runtime's answer for anything thrown, of any shape.
   This hides no failure: what the guard returns is the floor's exact behaviour,
   the runtime's call and its answer. A step with an answer of its own for a
   failed system call takes it for an errno, a failure with a string `code`
   whatever else it carries (Bun's `ENAMETOOLONG` has no `syscall`): a folder
   that cannot be listed leaves the entry undecided, and an entry or a folder
   name that cannot be read is not the one sought. Anything else goes to the
   guard. A step that cannot be done (the path changed under the walk, a folder
   cannot be resolved) keeps the runtime's answer the same way.

The cases the check cannot decide, where the runtime's answer or the path's own
spelling stands:

- The path changes while it is checked (a link rewritten, a file renamed or
  removed, a folder replaced): the runtime's answer is kept, as the floor would
  keep it, unless the check reads the file's own name as it was just before or
  just after the change; the runtime's answer can name a link that is gone.
  Under load alone, nothing in the check changes.
- A folder Bun refuses whose parent cannot be resolved either: the runtime's
  answer.
- The folder the path leads into cannot be listed (mode 111 or 311), or holds
  more than 1024 entries, so the entry's name on disk is not read. An answer in
  that folder whose name is the path's name, or equal to it under folding, is
  kept; on a case-sensitive volume it could be another link whose name differs
  only in case. An answer naming another entry, or another folder, is replaced
  by the folder joined with the name as the path spells it: the folder is right,
  so containment holds, but a name spelled in another case or normalisation
  keeps that spelling. Beyond ASCII, an answer naming another link of the file
  in that folder is kept (the next case).
- Two hard links of one file in one folder, the path spelling neither as
  JavaScript folds names, and a name not ASCII (step 6): an answer naming, in
  the right folder, the other link cannot be told from the volume's right
  answer, as both are the file and the volume opens the path's name as one of
  them. It is kept, as on the floor. It needs the runtime's answer wrong. The
  folder is right, so no inside or outside decision can change; a same-file or
  name comparison between those two links could, as on the floor. An answer
  naming another folder is replaced by the path's spelling in the right folder.
- An answer that names the right folder under another spelling (another case, or
  a folding the volume applies) is kept as the runtime's spelling.
- A folder Bun refuses whose parent cannot be listed, or holds more than 1024
  entries, is named as the path spells it when the runtime's answer names
  another folder. It is the right folder, under its parent's real path, so
  containment holds. An answer naming it as it is on disk is kept (step 6). A
  folder whose parent can be listed is found by its entry there under any
  folding (step 5).
- A link on the way that the process may not read (mode 000, as `chmod -h 000`
  sets it): the kernel follows it, but `readlink` refuses it, so the walk
  cannot. Its text cannot be had any other way, so the runtime's answer stands,
  right or wrong, as on the floor.

At rest, the helper's answer differs from the runtime's in one shape, the FIFO
above (every folding the third confirmation probed included): the helper names
it by the entry the path reaches, as Node's `realpathSync` and Bun on Linux do.
The C library's `realpath` on macOS (Node's `.native`) answers the folder
reached joined with the other link's name, a path that does not exist. Bun and
Node also differ in shapes the helper keeps as Bun answers them, all outside the
hard-link class: Node's `realpathSync` keeps a name as spelled (`IN.md`, a
decomposed `é`) and reads a `..` in a link lexically; Bun refuses a file named
with a trailing slash, a mode 000 file and a socket, and stops at 32 links where
the C library follows more.

The other candidate was to never take a file's real path: compare the real path
of the containing folder for containment, and device plus inode for "the same
file". It was rejected. Containment still needs the final target of a link
chain, which is the same hand walk. Device and inode answer a different
question: two hard links of one file would become "the same path", which changes
outcomes the floor decides correctly at rest (a legacy copy hard-linked to its
destination is a separate copy, not a link back), and would give the binary's
ports an answer the binary never gives. Each site would need its own rewrite.

The first version of this change always built the answer from the folder and the
name as spelled. Its confirmation found it failed where Bun's own call did not
(Bun refuses the real path of a search-only folder, so `init` aborted and
`update`, `doctor` and `init --json` went from exit 0 to 1), spelled a
hard-linked file's own name as the path or link spelled it (`sync-specs` refused
a link spelled `CONFIG.YAML` at rest, and a legacy move reported
`preserved-linked` for a link to the copy spelled `skill.md`), and ran on every
system. Keeping the runtime's answer unless it is shown wrong removes each by
construction.

The second version joined a relative link text whole to the real path of its
folder. Its second confirmation found that string could be longer than macOS
lets a path be (1023 bytes) where the kernel's own walk is not: `lstat` failed
with `ENAMETOOLONG`, which Bun throws with a `code` and no `syscall`, and the
check rethrew what it did not recognise as an errno. `init`, `update`,
`update --dry-run`, `doctor`, `init --json` and `sync-specs` went from exit 0 to
1 when a file of two links was reached through such a link. The walk now goes
name by name, and the check is total (step 7). The same confirmation found an
answer whose folder was spelled through a link was kept, and an answer naming
the path's own spelling was kept without the folder's listing; step 6 now
replaces the first and reads the listing for the second.

The third version took a folder with no entry equal to the path's name under
JavaScript's folding for one that cannot be listed, and compared folders under
that folding first. Its third confirmation found that a case-insensitive APFS
volume opens names under foldings JavaScript's lower case does not model (ß and
SS, σ and ς, ſ, µ, ﬁ): at rest, 32 of 42 such shapes got the path's spelling
where Bun gives the name on disk, `sync-specs` exited 1 with a false escape for
a spec link spelled `conﬁg.yaml`, and a legacy move reported its destination's
link to the copy, spelled `ſKILL.md`, as a link to keep by hand. Step 6 now asks
the volume beyond ASCII, and compares the answer's folder by device and inode
alone.

The fourth version named a name the volume folds as JavaScript does not, when
the runtime's answer was wrong, as the path spells it: right folder, other
spelling. A gate run of the whole unit suite in parallel failed on it once: the
helper's own ask was wrong under the suite's load, and a search-only folder
`Straße` reached as `STRASSE` came back spelled `STRASSE`. Step 6 now finds the
entry by device and inode when no name matches, and step 5 finds a refused
folder the same way, so those answers are the real path under load too. The test
that failed (`real-path-shapes.test.ts`, then `real-path-at-rest`) now holds
every answer to the real path the tree was built with, and the runtime's answer
at rest is a second check, asked again until it is at rest.

### D2: the sites

Every `realpath` call under `apps/cli/src`, what it resolves, what the answer
decides, and whether a wrong name could change an outcome:

| Site                                                                                                                                          | Resolves                                     | Decides                                                            | Wrong name changes an outcome?               | Now                     |
| --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------- | ----------------------- |
| `harness/scan-walk.ts` `isOutsideProject`                                                                                                     | a scan root or root config file              | read it or not (`containmentOf`)                                   | yes: a block unfound                         | `realPathByName`        |
| `harness/scan-walk.ts` `resolveTarget`                                                                                                        | a write or delete target, or its ancestor    | every write and delete (`assertInsideProject`)                     | yes, both directions                         | `realPathByName.native` |
| `harness/scan-walk.ts` `isInsideNestedCheckout`                                                                                               | a root or a path to delete                   | skip a nested checkout                                             | yes                                          | `realPathByName`        |
| `harness/leftover-classify.ts` `resolvedOrMissing`                                                                                            | a legacy copy and its destination            | `legacyLink`: keep a copy a link leads to (scan, deleter)          | yes: the copy deleted                        | `realPathByName`        |
| `harness/leftover-remove.ts` `pruneLeftoverDirs` (kept links)                                                                                 | where a kept link leads                      | keep a folder a kept link leads into                               | no: a folder holding the file is never empty | `realPathByName`        |
| `harness/legacy-skills.ts` `realPathOf` (`samePath`, `sameFile`)                                                                              | a legacy file and its destination            | a move that is one file under two names moves nothing              | yes                                          | `realPathByName.native` |
| `core/glob.ts` `canonicalizeExistingPath`                                                                                                     | artifact outputs                             | which files an artifact has, their paths                           | yes: a path outside the change               | `realPathByName.native` |
| `core/glob.ts` `canonicalizePotentialPath`                                                                                                    | a path to confine                            | `assertPathWithin`                                                 | yes, both directions                         | `realPathByName.native` |
| `core/spec-paths.ts` `canonicalize`                                                                                                           | a `spec.md`, `config.yaml`                   | `assertPathWithin` for spec discovery and `init`                   | yes, both directions                         | `realPathByName`        |
| `core/change-metadata.ts` `schemaCandidateDir`                                                                                                | `schema.yaml`                                | which schema folder is used                                        | yes: a project schema skipped                | `realPathByName.native` |
| `commands/new.ts` `cospecSchemaInstalled`                                                                                                     | `schema.yaml`                                | whether a cospec schema is installed                               | yes                                          | `realPathByName`        |
| `core/scratch-root.ts` `copiedRoots`, `scanLinks`, `inProjectSpecLink`, `copyEntry`                                                           | config files, link targets, linked `spec.md` | an escaping link refuses `sync-specs`; where a scratch link points | yes: a false escape                          | `realPathByName`        |
| `core/completions/install.ts` `linkTarget`                                                                                                    | an rc file a link leads to                   | the path a receipt names                                           | yes: the wrong file named                    | `realPathByName.native` |
| `core/glob.ts` `assertPathWithinAllowingLinkedLeaf`                                                                                           | a managed folder that is a link              | only whether it resolves; the answer is not kept                   | no                                           | unchanged               |
| `core/root.ts` `canonicalize`, `core/installation.ts` `canonical`                                                                             | the invocation directory, a project root     | root selection                                                     | no: directories                              | unchanged               |
| `commands/archive.ts` `run`, `incompleteTrackedTasks`                                                                                         | the archived and the change folder           | output, a relative path                                            | no: directories                              | unchanged               |
| `core/scratch-root.ts` `linkKey`, `completions/install.ts` hops, `legacy-skills.ts` fallback, `new.ts` and `change-metadata.ts` schema folder | a folder holding a file or link              | as their callers                                                   | no: directories                              | unchanged               |
| every project-root `realpathSync(cwd)` in `harness/`                                                                                          | the project root                             | the base of every comparison                                       | no: a directory                              | unchanged               |

`core/git-origin.ts` (`cdTarget` is lexical) and `core/nested-checkout.ts`
(`existsSync` of `.git`) take no real path. No module uses `fs.promises` or a
`Bun` member for a real path.

### D3: the guard

`test/unit/read-site-inventory.test.ts` scans every module under `apps/cli/src`
with its existing lexer (no regular expression): a `realpathSync` or `realpath`
call outside `core/real-path.ts` must be a row of `DIRECTORY_REAL_PATHS`, with
the reason it only ever resolves a directory or keeps no answer, and a form the
scan cannot count (`fs.promises`, a default import) fails it. The scanner also
counts a call of `realPathByName` where it is made, so each site keeps its row
in the read-site inventory under the helper's name, with the same count as its
`realpathSync` before. The helper's own calls are rows too: the runtime's call
in `realPathOn`, whose failure goes to the caller, and the check's calls, none
of whose failures reaches the caller (D1 step 7). Only `realPathByName` leaves
`core/real-path.ts`: any other import of it under `apps/cli/src` (`realPathOn`,
a namespace, a re-export, a dynamic import) and any use of `realPathOn` outside
it is a form the scan reports, since `realPathOn('linux')` is the runtime's bare
call on macOS.

### D4: macOS alone

The check runs where the defect was measured: `process.platform === 'darwin'`.
On Linux, Bun gave 0 wrong answers in 24,000 under the same load, and the
runtime's call is the helper there, call for call. Windows was not measured; its
hard links keep the runtime's answer, as before this change. On macOS a file of
one link and a directory cost one `stat` after the call; the `stat` failing
keeps the answer. The tests build `realPathOn('darwin')`, so a Linux run (CI's
runners) holds what macOS does, and a row holds that every other platform makes
the runtime's call and nothing else.

## Risks / Trade-offs

- [One more `stat` per real path on macOS] → It is the only added call for a
  file of one link or a directory, after a `realpath` that already succeeded,
  and its failure keeps the runtime's answer, so it cannot add a failure. A file
  of several links costs an `lstat` and a `readlink` per link, an `lstat` per
  name of a relative link text, a folder `realpath` per hop, and a listing of
  the final folder; an answer whose folder is spelled otherwise, two `lstat`s
  per name that differs; where no entry equal to the name, exactly or under its
  JavaScript folding, is the file, one `lstat` per entry, for at most 1024; with
  no entry found beyond ASCII, one `lstat` more. A path that finds its name as
  spelled or under JavaScript's folding makes the same calls as before.
- [A race between the `realpath` and the check] → A path that changes while it
  is checked (another link removed, the file replaced, a link retargeted) keeps
  the runtime's answer, as the floor would, or is named as it was just before or
  just after the change; the runtime's answer can name a link that is gone. A
  file that gains a link is checked, which is right either way (D1's residual
  cases).
- [What the check cannot decide] → D1 lists each case. In every one either the
  folder is the right one, so containment holds, or the runtime's answer stands,
  exactly as the floor answered under the same conditions.
