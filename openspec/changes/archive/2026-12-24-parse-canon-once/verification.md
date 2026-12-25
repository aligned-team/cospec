# Verification

## 1. Behaviour is identical [critical]

- [x] 1.1 @equivalence (agent) the unit rows that pin rendered output, unchanged: the canon renders, the full-set and narrowed goldens, every `test/unit/harness` file -> all pass with no golden rewritten -> 1136 pass, 0 fail across the 37 files of `test/unit/canon`, `test/unit/harness`, `canon-render`, `read-site-inventory`; `git status` shows no golden changed
- [x] 1.2 @unit (agent) `test/unit/canon/yaml.test.ts` -> the shared document equals a fresh parse, is the same object on every read, refuses a change by a caller, and composing a type twice gives the same output -> 5 pass
- [x] 1.3 @unit (agent) `test/unit/read-site-inventory.test.ts` -> passes with the new module listed as embedded canon -> pass; it failed the scan's scope check without the row
- [x] 1.4 @e2e (agent) `init`, `update --check` and `doctor` from source, on this branch and on `main`, in identical empty repositories -> the same files, output and exit codes -> `init` (claude, codex, opencode, gemini), `update --check`, `doctor`, `doctor --json` and `new feat` print the same text and exit codes, and the sha1 of all 150 files written is the same
