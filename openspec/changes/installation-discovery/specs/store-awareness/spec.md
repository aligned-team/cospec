# Spec Delta

## ADDED Requirements

### Requirement: update and doctor discover the installation they act on

`cospec update` and `cospec doctor` SHALL, without an explicit target, act on an
installation discovered by the same walk root resolution uses, SHALL name it on
an `Installation:` line, and SHALL carry it in `--json` as an appended
`installation` key. An explicit `update [path]` or `doctor --store` SHALL skip
discovery.

#### Scenario: A subdirectory acts on the nearest installation

- **WHEN** `cospec update --check` runs from `src/deep` inside an initialised
  project
- **THEN** it acts on the project root, prints `Installation: <root>`, and exits
  0 instead of refusing with `no openspec/ directory`

#### Scenario: A nested worktree with its own openspec acts on itself

- **WHEN** `cospec update --check` runs from a nested git worktree that has its
  own `openspec/` and whose parent repo also has one
- **THEN** it acts on the worktree and lists the parent on stderr as another git
  checkout

#### Scenario: A nested worktree without openspec acts on the parent

- **WHEN** `cospec update --check` runs from a nested git worktree with no
  `openspec/`
- **THEN** it acts on the parent repo and the `Installation:` line carries
  `(another git checkout)`

#### Scenario: An interactive choice is honoured

- **WHEN** two installations are found, a TTY is attached, and the user answers
  `2` to `Which installation?`
- **THEN** only the second installation is regenerated and the first tree is
  byte-identical

#### Scenario: Non-interactive runs never prompt

- **WHEN** two installations are found and the run is `--check`, `--dry-run`,
  `--json`, under `CI`, with `OPEN_SPEC_INTERACTIVE=0`, or without a TTY
- **THEN** no prompt is shown, the nearest installation is acted on, and the
  others are listed on stderr with a `cospec update <path>` or
  `cospec doctor --cwd <path>` hint

#### Scenario: doctor and update resolve the same installation

- **WHEN** `update --check --json`, `update --dry-run --json` and
  `doctor --json` run from the same directory
- **THEN** their `installation.path` values are equal

#### Scenario: JSON carries installation additively

- **WHEN** `update --json` or `doctor --json` runs
- **THEN** the document gains `installation` as its last key and no existing key
  or value changes
