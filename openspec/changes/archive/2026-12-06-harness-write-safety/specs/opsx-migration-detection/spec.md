# Spec Delta

## ADDED Requirements

### Requirement: The pre-opsx openspec/AGENTS.md is a leftover

`cospec doctor` and `cospec init` SHALL list the pre-opsx `openspec/AGENTS.md`
the pinned binary's cleanup deletes, when it is a regular file reached without a
symlink at any path component and opens as the `agentsTemplate` that releases
0.2.0 through 0.23.0 wrote to it (no marker pair). `cospec init --remove-opsx`
SHALL remove it under the same consent as other leftovers, never `openspec/`.

#### Scenario: It is listed and removed with consent

- **WHEN** `openspec/AGENTS.md` holds the released pre-opsx template and
  `cospec init --remove-opsx` runs
- **THEN** the file is listed in `opsx.found`, reported by `cospec doctor` as an
  `opsx-leftover`, and removed

#### Scenario: Without consent it stays

- **WHEN** the same file exists and `cospec init` runs without `--remove-opsx`
  or `--yes`
- **THEN** the file is listed but not removed

#### Scenario: A user's own file at that path survives

- **WHEN** `openspec/AGENTS.md` does not open as the released template, or
  `openspec/` or the file is a symbolic link, and `cospec init --remove-opsx`
  runs
- **THEN** the file is neither listed nor removed

## MODIFIED Requirements

### Requirement: Root-level legacy config files are swept for OpenSpec blocks

The leftover scan SHALL also read the eight root files in the pinned
`LEGACY_CONFIG_FILES`, reporting one holding both `<!-- OPENSPEC:START -->` and
`<!-- OPENSPEC:END -->`. With `--remove-opsx` or `--yes` it SHALL remove the
block as the binary's `removeMarkerBlock` does, never deleting the file, keeping
other content byte-for-byte, except in a run where a file failed to write.
Without consent they SHALL only be listed.

#### Scenario: Every legacy config file name is read

- **WHEN** each of `CLAUDE.md`, `CLINE.md`, `CODEBUDDY.md`, `COSTRICT.md`,
  `QODER.md`, `IFLOW.md`, `AGENTS.md` and `QWEN.md` carries an OpenSpec block,
  and `cospec init` runs, then `cospec init --remove-opsx`
- **THEN** the first run lists all eight and changes none, and the second strips
  the block from each, deleting none of the files

#### Scenario: A block is stripped and the rest kept

- **WHEN** `AGENTS.md` holds `keep me`, a blank line and an OpenSpec block, and
  `cospec init --remove-opsx` runs
- **THEN** `AGENTS.md` is `keep me` and one newline, and the receipt says
  `Removed OpenSpec markers from AGENTS.md`

#### Scenario: A file that is only the block is kept, empty

- **WHEN** `CLAUDE.md` holds nothing but an OpenSpec block and
  `cospec init --remove-opsx` runs
- **THEN** `CLAUDE.md` still exists and is zero bytes, matching what
  `openspec init --force` leaves

#### Scenario: Without consent nothing changes

- **WHEN** `cospec init` runs without `--remove-opsx` or `--yes` over a root
  file carrying a block
- **THEN** the file is byte-identical, the receipt lists it, and `cospec doctor`
  reports an `opsx-leftover` WARNING naming it

#### Scenario: An inline mention is not a block

- **WHEN** a root file mentions the start marker inside a sentence, and the end
  marker on a line of its own
- **THEN** removal changes nothing, as the pinned binary's does

#### Scenario: CRLF files keep their line endings

- **WHEN** a root file with `\r\n` line endings carries a block and removal runs
- **THEN** the remaining lines end in `\r\n`

#### Scenario: Block removal follows removeMarkerBlock

- **WHEN** a block is removed
- **THEN** only a marker alone on its line counts, the lines from the start
  marker's through the end marker's are removed, runs of three or more line
  breaks become two, trailing whitespace is trimmed, the line-ending style is
  kept, and a file holding only the block is written empty

#### Scenario: A failed run strips no block

- **WHEN** a harness directory is not writable, `CLAUDE.md` carries a block, and
  `cospec init --remove-opsx` runs
- **THEN** `CLAUDE.md` is byte-identical, the failures are listed, and the
  receipt says `Cleanup skipped`
