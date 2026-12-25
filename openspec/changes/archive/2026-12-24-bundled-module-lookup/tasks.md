# Tasks

## 1. Regression test

- [x] 1.1 test(cli): run the compiled binary where modules of the same name
      exist. Share the compile in `test/fixtures/compiled-binary.ts` with
      `pack-standalone.test.ts`; verify the new rows fail on the unfixed source

## 2. Fix

- [x] 2.1 fix(cli): resolve every bundled module at build time. Patch `fdir`,
      rewrite OpenSpec's `require` in the bundle build, regenerate the bundle,
      resolve the paths handed to Bun and add the unit test over both bundles;
      verify that test and the one from 1.1 pass

- [x] 2.2 fix(cli): fail on more forms of module lookup left in a bundle. One
      scan of the bundles' syntax in `scripts/mise-tasks/vendor/`, run by the
      vendor build and the unit test; verify the unit test passes and the vendor
      build exits 1 on each form added to a copy of OpenSpec

- [x] 2.3 fix(cli): scan and test the build a release makes. Give the vendor
      build, the unit test and the tests' compile the release's `NODE_ENV` and
      `BUN_ENV`; verify the new rows fail without that and the vendored bundle
      does not change

- [x] 2.4 fix(cli): take cross-spawn 7.1.2 in the OpenSpec bundle. Add the exact
      root override, regenerate the bundle and notices, record the override with
      the pin rules; verify the new unit test fails without the override and
      `config edit` and `workset open` behave as from source

## 3. Docs

- [x] 3.1 docs(agents): state how bundled modules are resolved, in
      `docs/architecture.md` and `.agents/shared.md`, then
      `mise run agents:sync`; verify `mise run agents:check` passes
