# Tasks

## 1. Move the pin

- [x] 1.1 Set `@fission-ai/openspec` to `1.17.0` in `apps/cli/package.json` and
      `mise.toml`, set `PINNED_OPENSPEC_VERSION` in
      `apps/cli/src/core/openspec.ts`, regenerate `bun.lock` (drop any unrelated
      entry the install adds), and run `mise run lock`; verify with
      `test/contract/version-tripwire.test.ts` and `mise run lock:check`
- [x] 1.2 Run `mise run vendor:openspec` to rebuild
      `apps/cli/src/vendor/openspec.bundle.js.tpl` and
      `apps/cli/THIRD-PARTY-LICENSES.md`; verify with
      `mise run vendor:openspec:check`
- [x] 1.3 Re-take the 53 upstream-init captures with
      `COSPEC_FIXTURE_WRITE=1 bun test test/contract/upstream-init-fixtures.test.ts`
      in `apps/cli`, then `mise run format:fix`; verify the same file passes
      without the variable and that the diff touches only version, `generatedBy`
      and `sha256` lines
- [x] 1.4 Diff each of the 51 `ported:` entries' template file between the
      extracted 1.15.0 and 1.17.0 packages, then restamp each `pin: 1.17.0` in
      `apps/cli/src/canon/workflows/harness.yaml` and `PINNED` in
      `test/unit/canon-render.test.ts`; verify with
      `test/contract/ported-provenance.test.ts` and
      `test/unit/canon-render.test.ts`
- [x] 1.5 Confirm the gates the bump leaves green still pass at 1.17.0:
      `test/contract/reachability.test.ts`,
      `test/contract/parity-docs-loader.test.ts` and
      `test/contract/glob.test.ts`, then run `mise run cospec -- version --json`
      from source; verify `openspec.version` is `1.17.0` with `inRange: true`
- [x] 1.6 Update the stale pin comments: `core/root.ts`'s header (ported at
      1.13.1, re-read at 1.17.0, whose only change there is the no-root store
      suggestion that `store-suggestion` owns), `remedy-sources.ts`'s header,
      and the `.github/ISSUE_TEMPLATE/bug_report.yml` OpenSpec-version
      placeholder; verify with a `git grep 1.15.0` that leaves only historical
      port notes and archived changes

## 2. Classify the new update lines

- [x] 2.1 List `core/update.js`'s
      `Run "openspec update --force" to remove     them.` line and
      `core/command-surface.js`'s
      `Switch now: openspec config     set delivery skills && openspec update`
      line in `REMEDY_SOURCES` with `notRelayed.UPDATE`, with no `remedies.ts`
      entry; verify with `test/contract/remedy-enumeration.test.ts`

## 3. Relay and teach the scenario-step warning

- [x] 3.1 Write the failing validation-parity rows first: a change whose ADDED
      scenario is prose only (`cospec validate` with and without `--strict`
      against the pinned binary), a living spec whose scenario lacks a THEN step
      (`--specs --strict`), and `cospec archive` of a change whose only finding
      is that WARNING; verify each row runs against the 1.17.0 binary and passes
      on the existing relay
- [x] 3.2 Give the 14.1 fixture's "Explain the cache" scenario real WHEN/THEN
      steps, keeping its fenced `<!--` opener; verify validation-parity 14.1
      passes and still fails if the fence masking is removed
- [x] 3.3 Port the 1.17.0 specs-instruction sentence into
      `apps/cli/src/canon/artifacts/specs/meta.yaml` right after the "Each
      scenario:" sentence, spelled `cospec validate` /
      `cospec validate --strict`, and note the 1.17.0 port in its header
      comment; run `mise run generate` and refresh the schema goldens and the
      rule-test strings that echo the instruction; verify with
      `test/unit/schemas/`, `test/unit/canon-render.test.ts` and
      `mise run generate:check`
- [x] 3.4 Add a `SCHEMA_LINES` entry (`spec-driven/specs-scenario-steps`) in
      `core/remedies.ts` for the built-in schema's sentence, with its
      `REMEDY_SOURCES`/`REACHABLE_OWNED` rows in `remedy-sources.ts`; verify
      with `test/unit/core/remedies.test.ts`,
      `test/contract/remedy-enumeration.test.ts`, and an instructions row
      showing `cospec instructions specs` on a `spec-driven` change prints the
      cospec spelling
- [x] 3.5 Document the relayed warning (delegated, strict-only, no native rule
      ID, nothing until a typed change has a `proposal.md`) in the
      `### Scenario steps (relayed)` section of
      `apps/docs/reference/validation-rules.md` and in `docs/validation.md`'s
      parser tolerances; verify with `mise run docs:build`

## 4. Stop reporting a commented-out requirement as an orphan

- [x] 4.1 Add the unit rows first in `test/unit/parsers/deltas.test.ts`: a
      commented requirement above the first section is no orphan, an uncommented
      one still is, and a requirement after an HTML comment holding a `## Notes`
      line is an orphan under `## Notes`; confirm the `## Notes` shape against
      the pinned binary's `validate --strict --json`; verify the first row fails
      before 4.2
- [x] 4.2 In `core/deltas.ts`'s orphan branch, match the requirement header on
      the comment-masked line while section tracking stays verbatim, and add
      `deltas/orphaned-requirement` to `BINARY_COMMENT_RULES` in
      `core/rules/views.ts`; verify with `test/unit/rules/views.test.ts`,
      `test/unit/parsers/deltas.test.ts`, and validation-parity rows 34.12 and
      34.12n
- [x] 4.3 Move `deltas/orphaned-requirement` from the verbatim-view list to the
      binary-comment-rule paragraph in `docs/validation.md` and
      `apps/docs/reference/validation-rules.md`, and note the comment rule in
      its table row; verify with `mise run docs:build`

## 5. Find Cline and Qwen legacy command files

- [x] 5.1 Add `.clinerules/openspec-{proposal,apply,archive}.md` to the `cline`
      row and `.qwen/commands/openspec-{proposal,apply,archive}.md` to the
      `qwen` row's `legacyCommandPaths` in `apps/cli/src/harness/adapters.ts`;
      verify with `test/unit/harness/legacy-command-paths.test.ts`,
      `test/integration/legacy-command-sweep.test.ts`, and the two integration
      rows that plant every legacy pattern (pre-opsx `--remove-opsx` removal;
      doctor and `init --json` reporting), plus a row that plants
      marker-carrying Cline and Qwen files beside a markerless
      `.clinerules/openspec-archive.md` and checks that only the first two are
      listed and removed

## 6. Record decision 1: no 2.0 notice

- [x] 6.1 Add the second `exceptions.yaml` entry,
      `{ kind: command, path: [update], surface: command-deprecation-notice }`,
      with its reason, and update the file's header comment; change
      `reachability.test.ts`'s exactly-one assertion and named test to the exact
      pair and its negative row to a third entry; verify with
      `test/contract/reachability.test.ts` and
      `test/contract/parity-docs-loader.test.ts`
- [x] 6.2 Add the paragraph to
      `apps/docs/concepts/how-it-relates-to-openspec.md`: cospec never spawns
      upstream's `update`, so it prints no 2.0 command-deprecation notice, and
      delivery `skills` already works through
      `cospec config set delivery     skills && cospec update`; link upstream
      issue #2022; verify with `mise run docs:build` showing both named
      exceptions and the paragraph

## 7. Record decision 3: the Node floor

- [x] 7.1 Write the engines-floor test first, reading `engines.node` from
      `openspecPackageDir()/package.json` and `apps/cli/package.json` and the
      `node` pin from `mise.toml`, with a negative case for a higher wrapped
      floor; verify it fails while `engines.node` is `>=18`
- [x] 7.2 Set `apps/cli/package.json` `engines.node` to `>=22.12.0`; verify the
      engines-floor test passes
- [x] 7.3 Say in `README.md`, `apps/cli/README.md` and the npm section of
      `apps/docs/guide/installation.md`: the installation page says npm installs
      want Node 22.12+ (npm warns with `EBADENGINE`, and refuses under
      `engine-strict`) while the standalone binary, mise and Nix need none, and
      both READMEs link to it instead of restating the floor; verify with
      `mise run docs:build` and a grep for the note

## 8. Pin docs and shared guidance

- [x] 8.1 Move the pin to `1.17.0` on
      `apps/docs/concepts/how-it-relates-to-openspec.md` (the page that owns it)
      and in `apps/docs/guide/harness-setup.md`, `docs/architecture.md`,
      `docs/harness-integration.md`, `docs/stores.md`, `docs/bench.md`,
      `README.md` and `apps/cli/README.md`; verify with `mise run docs:build`
      and a grep that finds no pin text still naming `1.15.0`
- [x] 8.2 Update `.agents/shared.md`: pin `1.17.0` in the project context, stack
      table and route-through-cospec paragraph, and the dependency rule's
      `EXPECTED_OPENSPEC_VERSION` corrected to `PINNED_OPENSPEC_VERSION`; run
      `mise run agents:sync`; verify with `mise run agents:check`
- [x] 8.3 Run `mise run cospec -- validate --all --strict` at the 1.17.0 pin and
      record the change's verification evidence; verify exit 0 with 0 errors and
      0 warnings. The archive commit follows this one
