# Design

## Context

A bare move of the pin to 1.17.0, with no other change, turns 59 tests red: 53
upstream-init captures, the `ported:` stamp check, two remedy-enumeration rows,
validation-parity 14.1, 34.12 and 34.12n, and the Cline/Qwen legacy-path unit
test and its two integration tests. The proposal lists what each one needs.
Reachability, the key oracle, the optional-workflow differential and the glob
differential stay green, and this repo's own tree trips nothing at 1.17.0
(`validate --all --strict`: 0 errors, 0 warnings).

Two constraints shape the approach. Every wrapped call already relays the
binary's issues at their own level (`validate.ts` `delegatedIssues`), and
`cospec archive` validates without `--strict`. The rule-view registry
(`core/rules/views.ts`) already has a class, `BINARY_COMMENT_RULES`, for a
finding that reads section boundaries verbatim but treats commented text as
absent. Its one member today is `deltas/dropped-text`.

## Goals / Non-Goals

**Goals:**

- Keep every gate verdict equal to the 1.17.0 binary's on the shapes this change
  touches. Each new or changed row is a differential row that fails before the
  implementation.
- Change only what the bump turns red, plus the pin facts and decisions 1 and 3
  (the plan's PR 1 row).

**Non-Goals:**

- A native rule ID for the scenario-step warning. The plan rules it out, and the
  relay already gives the right verdict.
- The unrecognized-section ERROR and archive refusal of upstream #2207, and
  every other parser change in 1.16.x (`spec-parsing-1-17`).
- Edit-aware leftover cleanup and the vendored fingerprint table
  (`edit-aware-leftover-cleanup`).

## Decisions

1. **Relay the scenario-step warning; do not port it.** cospec already relays
   the WARNING on every delegated lane (legacy changes, typed changes with a
   proposal, every living spec), and `buildReport` turns it into a strict
   failure. Only test coverage and teaching are missing: new contract rows, the
   canon instruction line, the `SCHEMA_LINES` entry, and a 14.1 fixture with
   real steps. _Rejected:_ native `deltas/scenario-steps` and
   `specs/scenario-steps` rules with delegated twins. They would give typed
   lanes a hint text, but they add a public rule ID the plan rules out. They
   would also duplicate a parser cospec does not need for parity.
2. **Orphan header on the masked line; sections verbatim.** In `readDelta`'s
   orphan branch (`core/deltas.ts`), the requirement-header match reads the
   comment-masked copy of the line that the one fence/comment scan already
   produces, while the section tracking keeps reading the verbatim line. This
   mirrors `findOrphanedRequirements` in the 1.17.0 dist, line for line. The
   rule moves into `BINARY_COMMENT_RULES`, so `views.test.ts` runs its
   commented-copy proof for it. The existing `## Notes` fixture already
   satisfies that proof. _Rejected:_ registering it in `ADVISORY_RULES`. The
   masked view would also blank a `## ` header inside a comment, which the
   binary still treats as a section boundary, and no gate accepts an advisory
   finding. That matters because `spec-parsing-1-17` raises this rule to ERROR
   for unrecognized sections.
3. **The 2.0 notice is an `exceptions.yaml` entry with a `surface`.** The entry
   is `{ kind: command, path: [update], surface: command-deprecation-notice }`,
   with a reason, beside the existing `self-upgrade-offer` entry. An exception
   with a `surface` is not a walked registry entry, so reachability resolution
   does not change. The exactly-one assertion becomes the exact pair, and the
   negative test becomes "a third entry fails". The docs page renders both from
   `parity.data.ts`, and the decision-1 paragraph explains the notice in prose.
   _Rejected:_ a doctor INFO or a cospec-spelled notice. Both assert something
   about cospec's own command files that nothing has decided.
4. **The Node floor is tested from the installed package.** A new test reads
   `engines.node` from `openspecPackageDir()/package.json` and from
   `apps/cli/package.json`, compares their minimum versions, and checks that
   `mise.toml`'s `node` pin satisfies both. A future pin that raises the floor
   then fails loudly instead of letting npm print `EBADENGINE`. _Rejected:_ a
   literal `>=22.12.0` assertion, which would pass silently on a later floor
   raise.
5. **Restamp only after a re-diff.** Each of the 51 `ported:` entries is
   compared against its 1.17.0 template file before its pin moves. The
   1.15.0→1.17.0 dist diff has no hunk under `core/templates/`, so no passage
   text should change. If a re-diff ever finds a change, that passage is ported
   before it is restamped, never restamped alone.

## Operational surface

- No new network call, process, or binary. The vendored bundle is rebuilt from
  1.17.0 through the existing `mise run vendor:openspec`, and the standalone
  binary embeds it as before.
- `npm i -g @aligned-team/cospec` declares Node `>=22.12.0`. The standalone
  binary, mise and Nix installs run no Node. The tests-only `mise.toml` Node pin
  (22.23.2) already satisfies the floor.
- Interactive output changes in only two places. A step-less scenario prints the
  relayed WARNING, and a commented-out orphan no longer prints one.

## Integration contract

- **Wrapped OpenSpec 1.17.0:** no new command, flag, tool id, workflow or
  `--json` key reaches cospec. Every consumed document is unchanged, and the key
  oracle stays green. The relayed scenario-step WARNING arrives through the
  existing `validate --strict --json` delegation as an ordinary issue.
- **Remedy text:** the two new `update` lines are classified as never relayed,
  and the `spec-driven` schema's scenario-step line gets a whole-line
  `SCHEMA_LINES` entry, so it is spelled only for a `source: package` schema.
- **Legacy paths:** the `cline` and `qwen` rows copy the 1.17.0
  `LEGACY_SLASH_COMMAND_PATHS` entries verbatim, which
  `legacy-command-paths.test.ts` checks against the dist.
- **Upstream-init captures:** re-taken from the 1.17.0 binary with
  `COSPEC_FIXTURE_WRITE=1` and then `mise run format:fix`, never edited by hand.

## Risks / Trade-offs

- [The orphan change narrows what warns, so cospec could pass a delta the binary
  refuses] → The section tracking stays verbatim, and validation-parity
  34.12/34.12n plus a unit row for a commented `## Notes` line pin both sides
  against the binary.
- [A user's existing step-less scenarios start failing `validate --strict`] →
  The pinned `openspec validate --strict` fails on them too, so this is parity,
  not a cospec choice. The specs instruction now teaches the rule, and this
  repo's own specs have 0 such scenarios.
- [Moving `engines.node` to `>=22.12.0` stops npm installs on Node 18/20 under
  `engine-strict`] → The wrapped dependency already refuses those versions, and
  both are past end of life. The docs point Node-less users to the standalone
  binary.
