# Design

## Context

`colorsEnabled` in `core/report.ts` reads `--no-color` and `NO_COLOR` only.
`colorEnabled` in `commands/view.ts` also asks whether stdout is a terminal.
`renderHuman` is a pure function with unit tests, and all its callers write the
report to stdout.

## Goals / Non-Goals

**Goals:**

- One colour rule, decided by the stream the text is written to.
- Terminal output identical to today's, byte for byte.

**Non-Goals:**

- `FORCE_COLOR`, `CLICOLOR` or a `--color` flag.
- Relayed OpenSpec output.

## Decisions

- `core/color.ts` exports
  `colorEnabled(noColor, stream, env = process.env): boolean`. `stream` has no
  default, so each caller names the stream it writes to. Importing the rule from
  `commands/view.ts` is rejected: core would depend on a command.
- `RenderOptions.noColor?` becomes a required `color: boolean`, so `renderHuman`
  reads no environment and no stream. A TTY check inside it is rejected: unit
  results would depend on the runner's terminal. An optional `color` is
  rejected: a caller that forgets it would silently lose colour on a terminal.
- Setting `NO_COLOR` at boot when stdout is no terminal is rejected: child
  processes inherit it.

## Risks / Trade-offs

- [A CI log or hook runner that pipes stdout loses colour] → intended. It is the
  rule `view` already follows.
- [`cospec()` in the test helpers sets `NO_COLOR=1`, which hides this defect] →
  the piped rows delete the variable.

## Operational surface

A local CLI: no bind address, container, secret, connection or binary version
changes. The one runtime difference is where codes appear. A process whose
stdout is a pipe or a file, a CI step or hook runner included, gets plain text
on macOS, Linux and Windows alike.
