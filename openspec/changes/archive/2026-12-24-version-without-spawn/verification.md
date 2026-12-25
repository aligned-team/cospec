# Verification

## 1. The assertion still holds [critical]

- [x] 1.1 @equivalence (agent) the live pinned binary's `--version` against `wrappedOpenspecVersion()` (`test/contract/version-tripwire.test.ts`) -> the same string, equal to the pin -> both answer 1.17.0; 8 pass
- [x] 1.2 @unit (agent) `wrappedOpenspecVersion()` and `assertOpenspecVersion()` with both spawn functions watched -> the pin, and no process started -> pass
- [x] 1.3 @unit (agent) a manifest with no version, a non-string one, `null` and broken JSON -> an empty version, which `checkVersion` refuses as `<unknown>`; a missing file -> its `ENOENT` -> pass
- [x] 1.4 @equivalence (agent) the unit files whose `Bun.spawn` stub no longer answers `--version` (passthrough, json-envelope, forward-relay, archive-refusals) -> all pass with unchanged expectations -> all pass; each stub now records a `--version` spawn as a call, and none is recorded
- [x] 1.5 @integration (agent) the `config` and `workset` handover rows against the pinned binary -> pass -> `config-profile-handover` passes whole and `handover-prevalidation` in every row but `yes | cospec config reset --all`, which passed its 60 s deadline alone and took as long on `main` (it misses its own 30 s deadline when the machine is loaded)
- [x] 1.6 @e2e (agent) a project whose `node_modules` holds an out-of-range OpenSpec, run through the compiled binary -> exit 1 with the refusal naming the range, and with `COSPEC_ALLOW_OPENSPEC_DRIFT=1` no refusal -> with OpenSpec 2.0.0 and 0.23.0 in `node_modules`, exit 1 and the refusal; 1.5.0 and the override run it; with none, the embedded copy answers; every line the same from a binary compiled from `main`
