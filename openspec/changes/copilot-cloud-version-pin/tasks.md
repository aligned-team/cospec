# Tasks

## 1. Regression tests

- [x] 1.1 `test(harness)`: add failing rows for the pinned Copilot cloud install
      to `update-copilot-cloud.test.ts` and `init-copilot-cloud.test.ts`, and
      verify they fail on the unfixed code

## 2. Fix

- [x] 2.1 `fix(harness)`: pin the cospec version in the Copilot cloud files
      (both templates, `copilot-cloud.ts`, unit rows, the pack row), and verify
      the rows of 1.1 and the new rows pass

- [x] 2.2 `fix(harness)`: keep the side file beside a foreign setup workflow
      cospec's after a version change, and verify its row fails first and then
      passes

## 3. Docs

- [x] 3.1 `docs`: say in `apps/docs/guide/harness-setup.md` that the Copilot
      cloud files pin the cospec version, and verify by reading the page against
      the generated files
- [x] 3.2 `docs`: state the side-file rule in
      `apps/docs/reference/configuration.md` and `docs/harness-integration.md`,
      with the agent file's body moving on a version bump, and verify by reading
      both against `update.ts`. The archive commit follows this one
