# Design

## Context

`core/openspec-embedded.ts` extracts the bundle and a manifest only. OpenSpec
finds its package schemas at `../../../schemas` from the bundle's own file,
which from `<version folder>/vendor/bin/` is one level above the version folder.
cospec's own readers (`resolveSchema`, `packageSchemasDir`) call
`openspecPackageDir()` and read its throw as "no such schema". A source run
never shows either: it uses the installed package.

## Goals / Non-Goals

**Goals:** the standalone binary resolves the built-in schemas everywhere a
source run does; the embedded copy is known to one module.

**Non-Goals:** the resolution order, and which OpenSpec an npm install or a
project with its own copy runs.

## Decisions

- **One generated JSON document,** `vendor/openspec-schemas.json`, maps each
  file under `schemas/` to its text. A pin that adds a file needs no new import,
  and a CRLF checkout cannot change the texts. One `{ type: 'file' }` import per
  schema file was rejected: a new upstream file would be missed.
- **Layout:** `cli/package.json`, `cli/vendor/bin/openspec.js` and `schemas/`
  under the version folder, so `../../package.json` and `../../../schemas` both
  land inside it. Rewriting the lookup at build time was rejected: one more
  source transform to keep.
- **One list of path and bytes** drives the hash and the writes. Each file is
  compared with its expected bytes on every run. All writes stay inside
  `withExtractionRoot`, so the private fallback covers the schema files.
- **Files are staged in the version folder,** not beside the target.
  `schema fork` copies a schema folder as it finds it, so a staged file there
  could reach the user's project.
- **cospec's own code reads the embedded texts,** not the extracted files. The
  bytes are the same. Commands that delegate nothing, such as text `status` on
  typed changes, extract nothing and work with no usable cache, and several
  callers would turn an extraction failure into a wrong fact about a schema.
- **A name is read as a path under `schemas/`,** as a lookup in an installed
  package reads it. `./spec-driven` and `../schemas/spec-driven` are
  `spec-driven` everywhere. `Spec-Driven` names it on a volume that folds case,
  so only such a name extracts the copy and asks the file system. A name that
  climbs above the package folder finds nothing: what it reaches in an installed
  package depends on where that package sits. Folding the name in memory was
  rejected: Linux does not fold, and each volume folds by its own rules.
- **`resolveSchema` keeps its test for an installed copy:** the file exists. The
  stricter test, that it stays inside its schema folder, stays in `findSchema`.
  A linked `schema.yaml` in a project's own copy answers as before.
- **An extracted schema file needs its owner write bit,** because `schema fork`
  copies the mode and then rewrites `schema.yaml`. One without it is written
  again. When neither the cache nor the temp directory takes that, the cache's
  read-only copy is used as it is. A `chmod` was rejected: it changes a cache
  someone locked.
- **`status --schema` never exits 1 silently.** When cospec finds no such schema
  and the binary's answer holds no refusal, cospec prints its own. Under
  `--json` that refusal replaces the binary's document, as for any unknown
  schema. This applies to every install, npm included.
- **One path to the binary:** `openspecBin` is exported and replaces the copies
  in `commands/workset.ts` and `commands/config.ts`. Each handover calls
  `assertOpenspecVersion` first, as `spawnOpenspec` does for every other call.
  For the embedded copy that reads the pin and extracts nothing.
- **Copying `spec-driven` into the project at `init` was rejected:** it changes
  user projects, does nothing before `init`, and a project copy turns off the
  respelling of built-in schema lines.

## Risks / Trade-offs

- [In the private directory, the paths that `schema which` and `templates` print
  are gone when the command ends] → documented; `schema fork` and `instructions`
  are complete before that.
- [Old version folders stay in the cache] → accepted, as after any re-vendoring.

## Operational surface

- No server, port, bind address, secret or connection limit: cospec is a local
  CLI, run on the host or in a container.
- Binary: every published standalone target. No new runtime or version
  requirement, and OpenSpec stays at 1.17.0.
- The version folder gains about 20 KB of schema files, under the same cache
  root and private fallback as the bundle.
