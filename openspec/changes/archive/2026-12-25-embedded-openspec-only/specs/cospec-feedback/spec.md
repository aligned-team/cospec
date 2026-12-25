## ADDED Requirements

### Requirement: Upstream feedback is an explicit verbatim relay

`cospec feedback --upstream` SHALL relay the invocation to the wrapped
`openspec feedback`, which files at `Fission-AI/OpenSpec`, after one stderr note
naming that destination. The relay SHALL spawn the embedded copy piped, and
relay stdout, stderr, and exit code verbatim. It SHALL declare no
`expect.exitCodes` allow-list — the documented exception, since upstream
propagates gh's arbitrary exit status.

#### Scenario: The destination is named before relaying

- **WHEN** `cospec feedback --upstream "<message>"` runs
- **THEN** a stderr note states that the issue is being filed at
  `Fission-AI/OpenSpec` rather than `aligned-team/cospec`, and the wrapped
  `openspec feedback` is invoked

#### Scenario: The child's exit code survives the relay

- **WHEN** the wrapped `openspec feedback` exits with a code the shared
  passthrough allow-list would reject
- **THEN** `cospec feedback --upstream` exits with exactly that code and relays
  the wrapped stdout and stderr unchanged

#### Scenario: The upstream relay needs no terminal

- **WHEN** `cospec feedback --upstream "<message>"` runs with no TTY attached
- **THEN** the wrapped `openspec feedback` is spawned piped, prompts for
  nothing, and its `gh auth status` check still runs

## MODIFIED Requirements

### Requirement: Feedback files against cospec's own tracker by default

`cospec feedback "<message>" [--body <text>]` SHALL file at
`aligned-team/cospec`, not OpenSpec's tracker, titled `Feedback: <message>`
(whitespace collapsed, grapheme-safe cut at 72). The body SHALL use the
`.github/ISSUE_TEMPLATE/bug_report.yml` headings, carry `--body` as details, say
reproduction steps are missing, and end with an environment footer. Submission
SHALL use `gh issue create`, array argv, `shell: false`, no `--label`.

#### Scenario: Title truncation is grapheme-safe

- **WHEN** a feedback message longer than 72 graphemes, containing
  multi-code-unit characters, is formatted
- **THEN** the title is truncated at 72 graphemes with an ellipsis and no
  character is split

#### Scenario: The message reaches gh as argv, never as shell text

- **WHEN** a feedback message containing shell metacharacters is submitted
- **THEN** the `gh issue create` argv is an array containing the raw message and
  body as separate elements, no shell is invoked, and the argv names
  `aligned-team/cospec` and contains no `--label`

#### Scenario: The body records how OpenSpec resolved

- **WHEN** an issue body is generated
- **THEN** it names the cospec version, the OpenSpec it ran as `embedded` and
  the version, the platform, and an ISO timestamp

#### Scenario: The body follows the bug form

- **WHEN** an issue body is generated without reproduction steps
- **THEN** its sections are the bug form's headings in order and the
  reproduction section says the steps are missing

#### Scenario: The footer names the environment

- **WHEN** an issue body is generated
- **THEN** its footer names the cospec version, the OpenSpec source and version,
  the platform, and an ISO timestamp

## REMOVED Requirements

### Requirement: Upstream feedback is an explicit, version-asserted verbatim relay

**Reason**: cospec runs one embedded copy, so there is no version to assert.

**Migration**: None. See "Upstream feedback is an explicit verbatim relay".
