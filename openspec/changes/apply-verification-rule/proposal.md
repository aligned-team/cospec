# Proposal

## Why

The apply workflow body tells agents to "Pair every code task with its
test/verification task", while the `tasks` artifact instruction says each task
states its own verification and reserves a separate verification task for
integration or system behavior spanning several tasks. An agent following apply
adds a redundant verification task per code task, and nothing compares the two
texts, so they drifted apart (issue #91).

The apply sentence is cospec's own text: it is absent from the pinned OpenSpec
1.15.0 apply template, so no ported passage is involved.

## What Changes

- `apps/cli/src/canon/workflows/apply.md` states the tasks rule instead of the
  pairing rule: run each task's own verification before ticking it, and add no
  separate verification task for a single code task.
- A unit test compares the apply body with the composed `tasks` instruction for
  every type, so the two cannot contradict each other again.
- Generated harness files and render goldens are regenerated; nothing else
  moves.

## Capabilities

### Modified Capabilities

None. No spec was wrong; only workflow text contradicted the tasks guidance.

## Impact

- `apps/cli/src/canon/workflows/apply.md`, its generated skill and command
  copies, and the harness render goldens and snapshot.
- New `apps/cli/test/unit/canon/verification-task-rule.test.ts`.
- `apps/docs` and `docs/`: no page states the pairing rule (grep-verified), so
  no docs change. `.agents/shared.md` needs no update.
- Follow-up, not fixed here: the per-type `tasksInstruction` notes in
  `types/ci.yaml` ("one verification task") and `types/refactor.yaml` are
  type-specific and outside this test's scope.

## Surfaces

- [ ] interactive — a user-visible/interactive surface (UI, TUI, CLI UX)
- [ ] deploy — deploy/runtime/CI-execution topology (infra, Dockerfile, workflow
      runtime, secrets, bind address)
- [ ] integration — a third-party/external contract (SDK, OAuth, schema/id-type
      reconciliation)
- [x] agent-behavior — prompts, tools, model routing, or agent output shape
