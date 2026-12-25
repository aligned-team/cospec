# Spec Delta

## MODIFIED Requirements

### Requirement: A side file cospec did not write is left alone

A `<path>.cospec-new` file SHALL be replaced only when its text is cospec's: a
generated Markdown file that is unedited, or a header-less text whose hash is
that of the text to write or the one the manifest recorded for the path. The
setup workflow's side file may also hold the text of releases 0.10.0 to 1.0.0 or
of the manifest's version. Any other text SHALL be left, reported by name and
marked `sidecarKept: true` in `--json`. `--force` SHALL NOT overwrite it.

#### Scenario: a hand-merged side file is left and named

- **WHEN** a line is added to a `.cospec-new` file and `cospec update` or
  `cospec init` runs
- **THEN** the side file is unchanged, the receipt names it, and the result has
  `sidecarKept: true`
- **AND** `--check` exits 1 and `--dry-run` plans no write for it and adds the
  `cospec_sidecar_kept` note

#### Scenario: a side file cospec wrote is replaced

- **WHEN** the side file holds the text the last run wrote there, or a CRLF copy
  of it
- **THEN** it is replaced with the new text

#### Scenario: a side file an older release left is replaced

- **WHEN** the side file is an unedited Markdown file that an older release
  wrote, or a header-less file whose hash the manifest still holds
- **THEN** it is replaced with the new text

#### Scenario: an unreadable side file is left

- **WHEN** the side file cannot be read for a permission
- **THEN** it is not written, it is named, and the run does not fail for it

#### Scenario: the setup workflow's side file follows the version

- **WHEN** a foreign `copilot-setup-steps.yml` stands beside a side file that
  releases 0.10.0 to 1.0.0, or the version the manifest names, wrote, and
  `cospec update` runs
- **THEN** the side file is replaced with the text that pins the running version
- **AND** one whose version was changed by hand is left and named
