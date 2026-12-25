# Proposal

## Why

cospec embeds OpenSpec but does not always run it. A
`node_modules/@fission-ai/openspec` in the working directory, a parent of it or
on `NODE_PATH` wins over the embedded copy, and an npm install runs the copy npm
installed. That was the documented order: the published 1.0.0 standalone binary
runs a project's own 1.16.0 copy for `cospec schemas`. A source run, and so the
contract suite, never runs the committed bundle.

## What Changes

- Every wrapped call, piped or handed over, from every install and from a source
  run, runs the embedded OpenSpec 1.17.0. The working directory, `node_modules`
  and the environment choose nothing.
- The wrapped runtime reads no `tsconfig.json` or `jsconfig.json` of the working
  directory: it gets `--tsconfig-override=<an empty tsconfig>`. It does not
  receive `BUN_OPTIONS` or `BUN_INSPECT_PRELOAD`, so a program it starts (an
  editor, a `workset open` tool) does not see those two either.
- A repository that installed its own OpenSpec at another version now gets
  cospec's pinned one. A copy outside `>=1.0.0 <2.0.0` no longer makes wrapped
  commands fail.
- The accepted range, the version assertion, `COSPEC_ALLOW_OPENSPEC_DRIFT` and
  doctor's `openspec-resolve` and `openspec-version` findings are removed. A set
  drift variable has no effect.
- `@fission-ai/openspec` becomes a devDependency. An npm install of cospec
  installs no OpenSpec and no `openspec` command; a script that used that
  command must install `@fission-ai/openspec` itself. `engines.node` stays
  `>=22.12.0`.
- `version --json` keeps every key of `openspec`: `source` is `"embedded"`,
  `inRange` is `true`, `range` is `"1.17.0"`, and `remedy` no longer occurs. The
  text report says `OpenSpec 1.17.0 (embedded)`.
- `validate --archived` and `list --archived` lose their version refusals, and
  `openspec_version_too_old` with them. The help text of `validate --archived`
  no longer names an OpenSpec version.
- The `feedback` footer says `embedded 1.17.0`. On an npm install,
  `schema which` and `templates` print paths in cospec's cache folder.
- Not in this change: compiling OpenSpec into the executable, so that nothing is
  unpacked.

## Capabilities

### New Capabilities

### Modified Capabilities

- `embedded-openspec`: only the embedded copy runs; an npm install carries no
  OpenSpec; the Node floor is the launcher's.
- `version-report`: the version and source of OpenSpec are constants.
- `cospec-feedback`: the footer names the embedded copy; `--upstream` asserts no
  version.
- `archive-integrity`: the gate and the move check no longer argue from a range.
- `change-progress-reporting`: apply advisories without an older binary.
- `openspec-list-validate-extensions`: no version refusal for `--archived`.
- `openspec-read-passthroughs`: handovers assert no version; instructions
  scenarios without an older binary.
- `openspec-config-passthrough`: config handovers assert no version.

## Impact

- `apps/cli/src/core/openspec.ts`, `core/openspec-embedded.ts`,
  `core/bun-isolation.ts`, `core/preload-file.ts`, `core/handover-preload.ts`,
  `core/change-metadata.ts`, `core/change.ts`, and `commands/` `version`,
  `doctor`, `feedback`, `list`, `validate`, `config`, `workset`.
- `apps/cli/package.json`, `bun.lock`.
- `tsconfig.empty.json`, beside `bunfig.empty.toml`, for source runs: the mise
  tasks, `scripts/generate-self` and the eval harness.
- Tests: the suites find the installed package through their own resolver, and
  source runs run the embedded copy.
- Docs: `apps/docs` (installation, how it relates to OpenSpec, configuration,
  commands, harness setup, apply and archive), both READMEs,
  `docs/architecture.md`, `docs/apply-archive.md`, `docs/release.md`,
  `.agents/shared.md`, `SECURITY.md`, `mise.toml` and the bug report form.
- No canon, schema or generated harness change. No command or flag change.

## Surfaces

- [x] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [x] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [ ] agent-behavior — prompts, tools, model routing, or agent output shape
