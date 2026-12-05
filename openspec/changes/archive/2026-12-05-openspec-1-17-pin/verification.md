# Verification

## 1. Every pin fact names 1.17.0 [critical]

- [x] 1.1 @regression (agent) `test/contract/version-tripwire.test.ts`, `mise run vendor:openspec:check` and `mise run lock:check` -> `test/contract/version-tripwire.test.ts` 8 pass 0 fail; `mise run vendor:openspec:check` exit 0; `mise run lock:check` exit 0 (no drift)
- [x] 1.2 @equivalence (agent) `test/contract/upstream-init-fixtures.test.ts` without `COSPEC_FIXTURE_WRITE` -> `test/contract/upstream-init-fixtures.test.ts` without `COSPEC_FIXTURE_WRITE` 54 pass 0 fail (all 53 capture rows plus the coverage row)
- [x] 1.3 @integration (agent) `test/contract/reachability.test.ts` and `test/contract/parity-docs-loader.test.ts` against the 1.17.0 dist -> `test/contract/reachability.test.ts` 29 pass 0 fail and `test/contract/parity-docs-loader.test.ts` 3 pass 0 fail; `parity-pending.yaml` stays `[]`
- [x] 1.4 @regression (agent) `test/contract/ported-provenance.test.ts` and the provenance block of `test/unit/canon-render.test.ts` -> `test/contract/ported-provenance.test.ts` 3 pass 0 fail and `test/unit/canon-render.test.ts` 47 pass 0 fail; `grep -c 'pin: 1.17.0'` of `harness.yaml` is 51 (0 at 1.15.0); `diff` of each of the 11 distinct template files between the extracted 1.15.0 and 1.17.0 packages reports no difference
- [x] 1.5 @integration (agent) `mise run cospec -- version --json` from source -> `mise run cospec -- version --json` printed `openspec.version` `1.17.0`, `inRange` `true`, range `>=1.0.0 <2.0.0`
- [x] 1.6 @equivalence (agent) `test/contract/glob.test.ts` at the 1.17.0 pin -> `test/contract/glob.test.ts` 4 pass 0 fail at the 1.17.0 pin

## 2. Upstream's new update lines are classified

- [x] 2.1 @integration (agent) `test/contract/remedy-enumeration.test.ts` against the 1.17.0 dist -> `test/contract/remedy-enumeration.test.ts` 127 pass 0 fail against the 1.17.0 dist

## 3. The scenario-step warning is relayed and taught [critical]

- [x] 3.1 @equivalence (agent) new validation-parity rows: a change whose ADDED scenario is prose only, run through `cospec validate <slug>` with and without `--strict` and through the pinned `openspec validate` the same way -> `test/contract/validation-parity.test.ts -t '37\.'` 39 pass 0 fail: rows 37.1 to 37.14 and 37.x variants run `cospec validate` plain and `--strict` beside the pinned binary for ADDED and MODIFIED scenarios in typed and legacy changes, and assert the relayed `scenario "Size a widget" is missing ...` WARNING at the binary's level with plain 0 and strict nonzero; prose-only is row 37.5
- [x] 3.2 @equivalence (agent) a living spec whose scenario has a WHEN step and no THEN step, through `cospec validate --specs --strict` and the pinned binary -> `test/contract/validation-parity.test.ts -t '37\.18'` 3 pass 0 fail: rows 37.18 write a main spec with a well-formed scenario, a WHEN-only scenario and an AND-only scenario, run the binary's `validate --specs --strict --json` and cospec's, and assert the same exit codes (0, 1, 1) and the relayed WARNING verbatim, including the `is missing a THEN step` shape; rows `37.Ns` run the same specs through `validate <name> --type spec`
- [x] 3.3 @integration (agent) `cospec archive` on a change whose only finding is the scenario-step WARNING -> manual, in a temp repo (`cospec init --tools claude`, then `cospec new change sd2 --schema spec-driven` with a proposal, design, an ADDED scenario holding only an `- **AND**` line, and a checked task): `cospec validate sd2 --strict` printed the WARNING `ADDED "Gadget sizing": scenario "Size a gadget" is missing a WHEN/GIVEN step and a THEN step. ...` and `0 errors, 1 warning — validation failed`; `cospec archive sd2 --yes` then printed `Archived: sd2 (spec-driven) → openspec/changes/archive/2026-12-05-sd2/` and `Specs:    +1 ~0 -0 →0 applied and verified`, exit 0; `openspec/changes` held no `sd2` and `archive/2026-12-05-sd2` existed
- [x] 3.4 @equivalence (agent) validation-parity row 14.1 with its fixture's "Explain the cache" scenario given real WHEN/THEN steps -> `test/contract/validation-parity.test.ts -t '14.1 '` 1 pass 0 fail against 1.17.0
- [x] 3.5 @integration (agent) `cospec instructions specs --change <id>` on a typed `feat` change and on a change using the built-in `spec-driven` schema -> manual: `cospec instructions specs --change demo` (typed `feat`) and `--change sd1` (built-in `spec-driven`) both printed `Every scenario MUST have a WHEN/GIVEN step ...` ending in `` `cospec validate` flags it as a warning ... `cospec validate --strict` fails on it``; a grep for `openspec ` in the specs instruction found only filesystem paths and `openspec/specs/` directories, no bare `openspec` command
- [x] 3.6 @e2e (agent) in a temp repo at the 1.17.0 pin, `cospec init`, `cospec new feat demo`, a proposal and a delta whose ADDED scenario has only `- **AND**` lines, then `cospec validate demo --strict` in a terminal, then the scenario given WHEN/THEN steps and the same command again -> manual, in a temp repo: `cospec init --tools claude`, `cospec new feat demo`, all five artifacts written, a delta whose ADDED scenario had only `- **AND** the ledger is balanced`; `cospec validate demo --strict` printed `WARNING specs/widgets/spec.md  openspec/validate  ADDED "Widget sizing": scenario "Size a widget" is missing a WHEN/GIVEN step and a THEN step. ...` and `0 errors, 1 warning — validation failed`, exit 1; with the artifacts complete and WHEN/THEN steps the same command printed `0 errors, 0 warnings — validation passed`, exit 0
- [x] 3.7 @regression (agent) `mise run generate:check` and the schema golden tests (`test/unit/schemas/`) -> `mise run generate:check` printed `cospec update --check: no drift`; `test/unit/schemas` 136 pass 0 fail, the five spec-bearing goldens (feat, fix, perf, refactor, revert) carry the sentence

## 4. A commented-out requirement is not an orphan [critical]

- [x] 4.1 @equivalence (agent) validation-parity rows 34.12 (`dt-commented-orphan`) and 34.12n (never delegated) against 1.17.0 -> `test/contract/validation-parity.test.ts -t '34.12'` 2 pass 0 fail (34.12 and 34.12n) against 1.17.0, and `-t '38\.'` 10 pass 0 fail
- [x] 4.2 @unit (agent) `test/unit/rules/views.test.ts` -> `test/unit/rules/views.test.ts` 26 pass 0 fail
- [x] 4.3 @unit (agent) `test/unit/parsers/deltas.test.ts` rows for the orphan header match -> `test/unit/parsers/deltas.test.ts` 128 pass 0 fail: a commented header above the first section is no orphan, a header after a comment holding `## Notes` is an orphan under `Notes`, and the 15 `ORPHAN_FIXTURES` (uncommented orphans included) answer as the pinned binary's `parseDeltaSpec` does
- [x] 4.4 @equivalence (agent) the pinned binary's `validate --strict --json` on the `## Notes`-in-a-comment delta from 4.3 -> `test/unit/parsers/deltas.test.ts` "every fixture answers as the pinned binary's parseDeltaSpec" passes (15 fixtures, including `<!--\n## Notes\n-->` before a header), and validation-parity rows 38.* (10 pass 0 fail) compare against the binary's own `validate --strict --json` findings

## 5. Cline and Qwen legacy command files are found [critical]

- [x] 5.1 @unit (agent) `test/unit/harness/legacy-command-paths.test.ts` -> `test/unit/harness/legacy-command-paths.test.ts` 51 pass 0 fail
- [x] 5.2 @integration (agent) `test/integration/legacy-command-sweep.test.ts` and the integration rows "pre-opsx leftovers ... --remove-opsx removes exactly those" and "doctor and init --json report each marker-carrying file" -> `test/integration/legacy-command-sweep.test.ts` 5 pass 0 fail, including the row that plants marker-carrying `.clinerules/openspec-proposal.md` and `.qwen/commands/openspec-apply.md` beside a markerless `.clinerules/openspec-archive.md` and `.clinerules/own-rules.md`: doctor and `init --json` name only the first two, and `--remove-opsx` removes them and keeps the other two

## 6. Decisions 1 and 3 hold

- [x] 6.1 @integration (agent) `test/contract/reachability.test.ts` exception rows -> `test/contract/reachability.test.ts` 29 pass 0 fail, including the exact-pair and third-entry negative rows
- [x] 6.2 @unit (agent) the new engines-floor test -> `test/unit/core/engines-floor.test.ts` 3 pass 0 fail

## 7. Docs match the shipped behaviour

- [x] 7.1 @regression (agent) `mise run docs:build` plus a grep of `apps/docs`, `docs/`, `README.md` and `apps/cli/README.md` -> `mise run docs:build` exit 0; `git grep 1.15.0` over `apps/docs`, `docs/`, both READMEs, `.agents`, `CLAUDE.md` and `AGENTS.md` finds nothing; `22.12` appears in `apps/docs/guide/installation.md`, which says npm warns (`EBADENGINE`) on an older Node and refuses under `engine-strict`, and `README.md` and `apps/cli/README.md` link to that page without restating the floor; the how-it-relates page links issue #2022; `docs/validation.md` and `validation-rules.md` carry the scenario-step warning text
- [x] 7.2 @regression (agent) `mise run agents:check` -> `mise run agents:check` exit 0; `grep -c PINNED_OPENSPEC_VERSION` of `.agents/shared.md`, `CLAUDE.md` and `AGENTS.md` is 1 each and `grep -c EXPECTED_OPENSPEC_VERSION` is 0 each; the Dependencies rule also names `test/unit/core/engines-floor.test.ts`

## 8. The repo's own tree stays valid at 1.17.0

- [x] 8.1 @regression (agent) `mise run cospec -- validate --all --strict` at the 1.17.0 pin -> `mise run cospec -- validate --all --strict` printed `1 change, 29 specs ... 0 errors, 0 warnings - validation passed`, exit 0
