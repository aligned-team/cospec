# Verification

## 1. Text carries the document's warnings [critical]

- [x] 1.1 @regression (agent) contract rows in `upstream-spellings.test.ts` against the pinned binary, with `tracker: ABC` in `.openspec.yaml`: `design`, blocked `tasks`, skipped `specs`, and a key that looks like an envelope tag, in text and `--json` -> 166 pass 0 fail after the fix; before it the 4 text rows of block 4.6 failed and the 4 `--json` rows passed
- [x] 1.2 @manual (agent) run `cospec instructions design` and the pinned binary on a scratch change with an unknown key -> exit 0 from both on a scratch `feat` change with `tracker: ABC`; stdout and stderr compare equal byte for byte and open with the unknown-key `<warning>` block
- [x] 1.3 @regression (agent) a rule and an apply guidance entry holding U+2028, U+202E and U+0085 in text against the pinned binary (`upstream-spellings.test.ts` 4.1, `operation-guidance.test.ts`), and `inline-text.test.ts` comparing `sanitizeInline` with the binary's over every UTF-16 code unit -> all pass; with the 1.13.1 character class restored the two contract rows and both unit rows failed
- [x] 1.4 @regression (agent) contract rows 4.8: a collection key and an unresolved tag in `.openspec.yaml`, text and `--json`; stderr carries the YAML warning as often as the binary's does -> 6 pass; with cospec's parse left loud all 6 failed
- [x] 1.5 @regression (agent) contract rows 4.9: `goal: !custom ship` on a blocked `chore` change; `status` (text and `--json`), `validate`, `list`, `view`, `apply`, `instructions apply`, `archive` and `doctor` still print the YAML warning -> 9 pass; with every metadata parse quiet all 9 failed

## 2. cospec's own stamp is not an unknown key [critical]

- [x] 2.1 @regression (agent) contract rows with `schemaVersion: 2`, text and `--json` -> both rows pass; before the fix the `--json` row failed and the text row passed (the renderer printed no warning at all)
- [x] 2.2 @regression (agent) contract row with `schemaVersion: 2` and `tracker: ABC` -> both rows pass, one warning naming `tracker` only; both failed before the fix
- [x] 2.3 @equivalence (agent) contract row with `x-cospec-schema-version: 2` -> text and `--json` rows equal the binary, which names no unknown key
- [x] 2.4 @unit (agent) `change-metadata-keys.test.ts` rows for the shared function -> `change-metadata-keys.test.ts`: 30 pass 0 fail
- [x] 2.5 @regression (agent) unit row: cospec's unknown-key message lists a key holding U+2028, U+202E and U+0085, a quoted key and a 101-character key as the binary's formatter lists them -> passes; failed with the 1.13.1 character class restored

## 3. Neighbours are unchanged

- [x] 3.1 @regression (agent) `apply.test.ts` and `apply-relay-guard.test.ts`, unedited -> `apply.test.ts` 13 pass, `apply-relay-guard.test.ts` 4 pass, neither file edited
- [x] 3.2 @integration (agent) `read-site-inventory.test.ts` and `remedy-enumeration.test.ts`, unedited -> `read-site-inventory.test.ts` 26 pass, `remedy-enumeration.test.ts` 127 pass, neither file edited

## 4. Docs

- [x] 4.1 @manual (agent) build the docs site and read the edited pages -> the warning is stated on the types-and-artifacts page and linked from the `cospec instructions` row -> `mise run docs:build` exit 0; the built types-and-artifacts page holds the sentence, and the `cospec instructions` row links to its `#the-artifact-matrix` anchor, which exists; `table-shape.test.ts` and its two neighbours in `test/unit/docs` 67 pass 0 fail; the built validation-rules row names `instructions`
