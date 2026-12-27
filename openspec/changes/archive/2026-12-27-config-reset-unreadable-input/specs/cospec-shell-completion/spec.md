# Spec Delta

## MODIFIED Requirements

### Requirement: Completion uninstall confirms before removing

`cospec completion uninstall [shell] [-y|--yes]` SHALL remove the script and rc
block independently, failing with `✗ Completion script is not installed` on
stderr and exit 1 only when neither exists. Without `-y` it SHALL confirm on a
terminal, remove only on `y`/`yes`, and otherwise print `Uninstall cancelled.`
and exit 0; with no terminal on stdin it SHALL exit 1 naming `-y` and remove
nothing, as it SHALL when the terminal cannot be read. An rc marker error SHALL
exit 1.

#### Scenario: A non-interactive uninstall needs -y

- **WHEN** `cospec completion uninstall zsh` runs with stdin not a terminal and
  no `-y`
- **THEN** it exits 1 naming `-y`, and the script and the rc block are still
  present

#### Scenario: Declining the prompt removes nothing

- **WHEN** `cospec completion uninstall zsh` runs on a terminal and the answer
  is `n`
- **THEN** it prints `Uninstall cancelled.`, exits 0, and the script and the rc
  block are still present

#### Scenario: Uninstalling what was never installed fails

- **WHEN** `cospec completion uninstall zsh -y` runs under an empty `HOME`
- **THEN** it exits 1 printing that the completion script is not installed

#### Scenario: An orphaned rc block is still removed

- **WHEN** the script was deleted by hand and
  `cospec completion uninstall zsh -y` runs
- **THEN** the rc block is removed and the command exits 0

#### Scenario: A terminal that cannot be read removes nothing

- **WHEN** `cospec completion uninstall bash` runs on macOS or Linux with stdin
  a terminal opened for writing only and no `-y`
- **THEN** it asks nothing, exits 1 with one line saying stdin cannot be read,
  and removes nothing
