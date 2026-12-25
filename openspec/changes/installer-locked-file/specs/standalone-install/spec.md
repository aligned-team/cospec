# Spec Delta

## ADDED Requirements

### Requirement: The Windows installer keeps the installed cospec.exe until the new one is in place

`install.ps1` SHALL rename the old `cospec.exe` aside and then rename the new
one into place. It SHALL try each step that reads, copies, starts or renames the
archive or a `cospec.exe` up to ten times, 500 ms apart, only while another
program holds the file. On any failure it SHALL put the old file back and remove
its staged file.

#### Scenario: A file held for a moment

- **WHEN** another program holds the downloaded archive, the old file or the new
  file for about a second, at any step
- **THEN** the install succeeds

#### Scenario: A file that stays held

- **WHEN** another program still holds one of those files after ten tries
- **THEN** the install fails naming the file, and the previous `cospec.exe` is
  in place and unchanged
- **AND** the staged file is removed, or named in a warning when it is still
  held

#### Scenario: A running cospec.exe

- **WHEN** the installer runs while the installed `cospec.exe` is running
- **THEN** the new `cospec.exe` is installed, and the old copy stays beside it
  as `cospec.exe.old-<id>` until a later install removes it
- **AND** the installer removes no file beside `cospec.exe` that it did not name
  itself

#### Scenario: A failure that is not a lock

- **WHEN** a step fails for another reason, such as a full disk or access denied
  on a file no other program holds
- **THEN** the installer fails at once with that error, keeps the previous
  `cospec.exe` and does not blame antivirus software

### Requirement: The Windows installer names antivirus software when the new binary vanishes or does not start

`install.ps1` SHALL run the new file with `--version` before it replaces the old
one. When a file it needs vanishes, the new file does not start, or Windows
reports a virus, it SHALL name antivirus software as the likely cause and show
`npm install -g @aligned-team/cospec`.

#### Scenario: The new file vanished

- **WHEN** the downloaded archive disappears while the installer still needs it,
  or the new `cospec.exe` disappears before, during or right after the replace
- **THEN** the installer fails with the antivirus message, and the previous
  `cospec.exe` is in place

#### Scenario: The new file does not start

- **WHEN** the new file cannot be started for a reason other than another
  program holding it, or `--version` exits nonzero
- **THEN** the installer fails with the reason and the antivirus message, and
  the previous `cospec.exe` is unchanged

#### Scenario: A failure with another cause

- **WHEN** the checksum does not match, the binary is for another machine, the
  download fails, or the archive holds no `cospec.exe`
- **THEN** the message does not name antivirus software
