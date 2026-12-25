# Design

## Context

`writeMarkdown` and `removeMarkdown` (`commands/update.ts`),
`migrateLegacySkills` and `classifyManagedMarkdown` each compare the body hash
only. `writeMarkdown` even sees that the whole text differs and reads it as "an
older release wrote it". Both side-file writes `put` without looking at what
stands there.

The managed-files manifest does not answer the header question. No release ever
recorded a skill or a Markdown command in it.

`npm view` of the main package omits 0.12.0, which was published for the
platform packages only, so the release list comes from a platform package (25
releases). Across them there are 148 distinct blanked headers. No tool,
delivery, profile or language adds a header outside its release's own set.

## Goals / Non-Goals

**Goals:**

- One question, asked by every path that replaces or removes a generated
  Markdown file.
- No unedited project from any published release is reported as edited.

**Non-Goals:**

- Changing the generated text, the header keys or the hash.
- Changing how header-less files (schemas, templates, TOML and plain commands,
  rules, markers, the setup workflow) are judged. Only their side files change.

## Decisions

**D1. The rule.** `classifyManagedMarkdown(text, path, current?)` answers
`managed` when the body matches `contentHash` and the blanked header's
fingerprint (sha256, 16 hex) is one cospec wrote for that file: that of the text
to write now, or one that `CANON_HEADERS`, or the `RELEASED_HEADERS` group of
the release the file names in `generatedBy`, lists for the file's place. The
place is `skill` for every `SKILL.md`, else the folder the file stands in. A
side file is judged at the place of the file beside it. Other text with cospec's
provenance is `modified`. No provenance stays `foreign`.

One file can stand in two places: a command folder linked to another tool's, or
a linked or hard-linked file. Both tools write it, so it carries the header of
whichever wrote last. `classifyManagedMarkdown` therefore takes an `alsoAt`
question, and accepts the header of every path cospec writes to that is the same
file (`fileIdentity`). The paths are asked about only when the file's own place
does not explain it, and the file system only about those that would.

The place is needed because tools' headers differ by whole lines: Claude's
command without `category` and `tags` is Trae's, and Auggie's without
`argument-hint` is OpenCode's. Skills roots are one place since every root is
given the same headers, and a copy left under a root that a release did not
write (`.codex/skills`) must still be judged. A place is a folder and not a
single path, so that the orphan sweep still removes an unedited copy under
another name. Deleting lines from any header cospec writes, or a release wrote,
gives no other header of the same place; a unit test holds that.

Rejected: one set of known headers for all tools. A deleted line would be
restored or the file removed, without a word, wherever the rest is another
tool's header.

Rejected: one flat set of known headers. 0.8.0 only appended a sentence to each
description, so a user who deletes it from a 1.0.0 skill gets a 0.7.1 header,
and a flat set would discard that edit. Rejected: a new header key or a
whole-file hash (the generated text must not change, and old files carry the
body hash). Rejected: comparing parsed YAML (it hides comment and layout edits,
and the body rule is a byte rule).

**D2. The table.** `harness/released-headers.ts` is generated and committed.
`mise run vendor:released-headers` downloads each release it lacks (`--all`:
every release) from the host's platform package, checks `dist.integrity`, runs
`init --harness all` (with `--copilot-cloud` where offered) in an environment
built from nothing, and collects the headers by the place each was written. It
also writes `test/fixtures/released-headers.json`, the text behind each
fingerprint. A unit test compares `CANON_HEADERS` with what the tree renders, so
a header cannot change without the task running, and the task then captures
every release published since. Run `mise run generate`, then the task, after
every header edit and before the next one: an unreleased header is known only to
the committed `CANON_HEADERS`. After two edits without the task, `generate`
keeps its own files as edited; `mise run generate -- --force` replaces them, and
the `.cospec-new` files are then deleted by hand. CI cannot run the task
(hundreds of megabytes). The Windows platform packages lack some releases, so
`--all` runs on macOS or Linux: the task fails when npm lists no release that
the table has, and drops none.

**D3. Side files.** After `put`'s containment check, read the side file. Nothing
there: write. Text cospec wrote: replace. Other text, or unreadable for a
permission: leave it and set `sidecarKept: true`. A directory: the write fails
as today. "cospec wrote it" comes from the text: a Markdown file proves itself
by D1, a header-less one has the hash of the text to write or the hash the
manifest held for the path when the run began. `--force` does not lift this. A
side file that stands under two names (D1) is cospec's when either test passes
at either name, so one tool knows the text the other wrote there.

The manifest records no hash for a Copilot setup workflow that is the user's
own. Every release wrote the same template, so the text to write now recognises
their side files. A later change of that template leaves the old side file named
until it is deleted.

Rejected: a table of released header-less texts (the manifest answers it, and
the texts depend on the profile). Rejected: treating an unreadable side file as
a failed write (exit 0 would become 1 and cancel the run's cleanup).

**D4. Reports.** The `Preserved` lines count only files whose new version was
written. `update`, `init` and `--check` list the side files left alone.
`--dry-run` plans nothing for them and adds `cospec_sidecar_kept`. The result
keeps `sidecar`, so such a file is still drift and not `isKeptEdited`.

The words are "not known to be cospec's", because an unreadable side file and an
older one that cannot be proven may well be cospec's. A plan whose only finding
is a kept side file does not say the files are up to date. A run that only kept
side files wrote nothing, so `update` prints no restart line for it.

**D5. Dead code.** `writeManaged`, `writeManagedManifestFile` and
`removeManagedFile` have no caller in `src` and hold a second copy of both
rules. Delete them.

## Operational surface

No server, bind address, secret or connection is involved, and the shipped
binaries and their arches do not change. The one new runtime need is the
maintainer task of D2: network access to the npm registry, and the platform
package for the host's OS and arch. It runs each downloaded binary in a private
home with no inherited environment.

## Risks / Trade-offs

- [A formatter that rewrites the header now counts as an edit] → as one that
  rewrites the body does today. The docs say to exclude the generated files.
- [A file a newer cospec stamped, with a header this version does not know, is
  kept] → the older version cannot tell, and before it wrote older text over it.
- [A 0.x side file of a header-less file whose manifest record is gone cannot be
  proven] → it is left and named. Deleting it and running again writes it.
