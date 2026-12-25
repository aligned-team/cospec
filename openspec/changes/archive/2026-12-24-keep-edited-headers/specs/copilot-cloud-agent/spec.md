# Spec Delta

## MODIFIED Requirements

### Requirement: Removal only ever touches files cospec wrote and you left alone

An opt-out SHALL delete a cloud file only when cospec wrote it unedited: the
workflow when the manifest has its path and its hash still matches, the agent
file when its frontmatter says `metadata.author: cospec`, its `contentHash`
matches its body and its header is one cospec wrote for it. An edited file SHALL
be left and reported as left in place. A file with no cospec provenance, such as
OpenSpec's own `openspec.agent.md` or `copilot-setup-steps.yml`, SHALL never be
removed or overwritten.

#### Scenario: Opt-in, opt-out, opt-in

- **WHEN** `cospec init --harness github-copilot` runs with `--copilot-cloud`,
  then with `--no-copilot-cloud`, then with `--copilot-cloud`
- **THEN** after the first both files exist, after the second neither exists and
  the config holds `cloudAgent: false`, and after the third both exist again and
  the config holds `cloudAgent: true`

#### Scenario: An edited cloud file survives opt-out

- **WHEN** both files were written, a line is appended to the agent file, and
  `cospec init --harness github-copilot --no-copilot-cloud` runs
- **THEN** the workflow is removed, the edited agent file is still on disk with
  the appended line, and the receipt says it was left in place

#### Scenario: A foreign workflow is never removed or overwritten

- **WHEN** `.github/workflows/copilot-setup-steps.yml` holds `name: mine` and
  `cospec init --harness github-copilot --copilot-cloud` runs
- **THEN** the file still holds `name: mine`,
  `copilot-setup-steps.yml.cospec-new` holds cospec's version, and the receipt
  says
  `Left your existing .github/workflows/copilot-setup-steps.yml untouched — add the cospec install step by hand so the Copilot cloud agent can run cospec.`
- **AND** a later `--no-copilot-cloud` run leaves `name: mine` in place

#### Scenario: OpenSpec's agent file is not cospec's

- **WHEN** OpenSpec's `.github/agents/openspec.agent.md` exists and the cloud
  files are enabled then disabled
- **THEN** that file is never read as managed and is still on disk afterwards

#### Scenario: A write over a foreign or edited file lands beside it

- **WHEN** cospec would write a cloud file over one it did not write, or wrote
  and you edited
- **THEN** the new version is written as `<path>.cospec-new` and the original is
  reported as preserved
