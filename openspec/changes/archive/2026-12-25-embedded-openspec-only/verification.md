# Verification

## 1. Only the embedded OpenSpec runs [critical]

- [x] 1.1 @regression (agent) `test/integration/embedded-openspec-only.test.ts`, compiled binary and npm launcher, a project copy that records each run, in the project, a parent, beside the launcher and on `NODE_PATH` -> the rows fail without this change; with it the copy never runs and every command answers as without it -> before: 4 rows fail, the control passes; after: 5 pass, the copy never runs
- [x] 1.2 @regression (agent) same file, a source run of `schema which spec-driven` -> before, a path in the installed package; after, a path in the run's own cache -> before: `schema which` names the installed package under `node_modules`; after: a path in the run's own cache; the row passes
- [x] 1.3 @e2e (agent) 1.0.0 and the built branch, scratch projects with no copy, a 1.16.0 copy and a 2.0.0 copy, standalone and npm layouts, the same command list -> the branch's output and exit codes are equal across the projects, and no project copy runs -> 47 commands, 4 layouts, 5 project variants (also a parent's copy, the drift variable and `NODE_PATH`). Branch: 940 of 940 comparisons equal, no project copy ran. 1.0.0: in the standalone and npm layouts 8 or 9 of 47 equal, the project's own copy ran
- [x] 1.4 @integration (agent) `test/integration/compiled-module-lookup.test.ts` with the package list including `@fission-ai/openspec`, and `test/unit/bundled-modules.test.ts` -> fail before; after, cospec's bundle looks up nothing -> before: `compiled-module-lookup` 11 fail, `bundled-modules` 1 fail (the `Bun.resolveSync` line); after: 15 pass and 45 pass

- [x] 1.5 @regression (agent) `test/integration/embedded-openspec-only.test.ts`, a `tsconfig.json` and a parent's `jsconfig.json` in the working directory, piped and handed over, compiled and from source -> the wrapped runtime reads neither -> the standalone, npm and source rows fail without this change; with it 6 pass
- [x] 1.6 @regression (agent) same file, `BUN_OPTIONS` and `BUN_INSPECT_PRELOAD` set -> the wrapped runtime receives neither -> each variable's rows fail without this change; with it 6 pass
- [x] 1.7 @integration (agent) test files run in one process: `json-envelope` or `support-machine-isolation` before `openspec-embedded`, and `config-profile-handover` before the other contract and integration files -> no file starts another's removed copy -> 64 pass, 69 pass, 28 pass and 185 pass, 0 fail

## 2. An npm install carries no OpenSpec

- [x] 2.1 @regression (agent) `test/integration/pack.test.ts`, the packed tarball installed in an empty project -> before, OpenSpec and its dependencies are installed; after, only the `@aligned-team` scope -> before: the list holds OpenSpec's packages, 1 fail; after: 2 pass
- [x] 2.2 @manual (agent) `npm install` of the packed tarball in a scratch project -> the package count and `node_modules/.bin` hold cospec only -> `added 2 packages`: `@aligned-team/cospec` and `cospec-darwin-arm64`; `node_modules/.bin` holds `cospec` only

## 3. Reports and docs say what runs

- [x] 3.1 @integration (agent) `cospec version`, `version --json`, `doctor --json` and `feedback` in a project with a 2.0.0 copy -> `embedded 1.17.0`, the four `openspec` keys with their types, and no resolve or version finding -> `OpenSpec 1.17.0 (embedded)`; `openspec` is `"1.17.0"`, `"embedded"`, `true`, `"1.17.0"`; `doctor --json` has no findings; `feedback` prefills `openspec_version=embedded+1.17.0`; the project's copy never ran
- [x] 3.2 @manual (agent) the public pages, `docs/`, the READMEs and the shared agent block, read against the built binary -> each statement matches it, and no page states a range, a project copy that wins or a working drift setting -> compiled binary in a project with its own 2.0.0 copy and the drift variable set: `version`, `version --json`, `doctor`, `schema which`, `templates`, `validate --archived`, `list --archived` and `instructions archive` answered as the pages say, built-in schema paths were in the cache folder, and the copy never ran. A search of the pages, `docs/`, the READMEs and the agent block finds no range, no winning project copy, and the drift variable only as removed. `agents:check`, `format:check` and `docs:build` pass
