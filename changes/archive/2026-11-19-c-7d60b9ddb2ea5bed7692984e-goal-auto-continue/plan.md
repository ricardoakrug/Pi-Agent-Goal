---
track: F
---

# Plan — goal-auto-continue

Make an active goal keep running after each turn with no CLI flag, and make every stop of that loop deliberate and visible.

## Context

Today the continuation scheduler in `src/runtime.ts` sits behind the opt-in `--goal-continuation` flag, which no launch passes, so it returns `disabled` on every settle. Even with the flag, it allows only 3 automatic turns per goal for the life of the process, and one typed message stops it for good. This plan replaces the flag gate with a per-goal `autoContinue` switch in goal state, replaces the lifetime cap with consecutive-turn rules taken from Codex Goals, and turns an Esc abort into a goal pause. The type contract is already landed in commit `400c1fe` over `src/types.ts`, `src/runtime.ts`, `src/commands.ts`, `src/tools.ts`, and `src/ui.ts`; the cards below fill its bodies and change no exported shape. The why, the rejected options, and the operator's decisions live in `proposal.md`; mechanical seams live in `exploration.md`.

## Acceptance criteria

These are the criteria from `proposal.md`, numbered for the cards below.

- AC-1: An active goal the user started, after a normal end of turn and with no CLI flag, queues one follow-up continuation turn. → test: queues a continuation after a normal stop without the CLI flag
- AC-2: `/goal auto off` stops queueing for the goal, and `/goal auto on` restores it. → test: goal auto off stops continuation and auto on restores it
- AC-3: A goal created by the model does not queue until `/goal auto on`. → test: does not auto-continue a model-created goal
- AC-4: A goal state with no autoContinue field queues as on. → test: treats a missing autoContinue field as on
- AC-5: A continuation turn that makes no tool call stops the loop with reason `no-tool-call`. → test: stops after a continuation turn with no tool call
- AC-6: Three automatic turns in a row with no goal update stop the loop with reason `no-progress`. → test: stops after three continuation turns with no goal update
- AC-7: Fifty automatic turns in a row stop the loop with reason `max-turns`, and `--goal-continuation-max-turns` changes the cap. → test: stops at the consecutive turn cap
- AC-8: A typed message resets the consecutive-turn count. → test: typed input resets the consecutive turn count
- AC-9: `update_goal_progress` with `needsUser` stops the loop with reason `needs-user`. → test: stops when progress reports needsUser
- AC-10: After a typed message settles, the loop queues again for an active auto goal. → test: resumes continuation after a typed message settles
- AC-11: An aborted settle pauses the goal and queues nothing. → test: an aborted settle pauses the goal
- AC-12: `--goal-continuation` is accepted and prints a notice that it no longer changes behavior. → test: accepts the legacy continuation flag with a notice
- AC-13: The scheduler still does not queue while Pi is busy or a message is pending. → keeps: does not queue while busy or while user messages are pending
- AC-14: The scheduler still does not queue a paused, complete, or cleared goal. → keeps: does not queue for paused, complete, or cleared goals
- AC-15: The scheduler still refuses a duplicate queue. → keeps: prevents duplicate queueing

## Data flow

- (settle) `agent_settled` → finish the running continuation, then decide whether to queue the next one.
- (decide) Queue only when the goal is active, `autoContinue` is true, Pi is idle, no message is pending, no stop is recorded for the goal, and `progress.needsUser` is empty.
- (run) `agent_start` marks the queued continuation running; `tool_execution_start` marks that the turn made a tool call.
- (finish) A running turn that made no tool call, a third turn in a row with no goal update, or the turn that reaches the cap records a stop.
- (operator) Typed input (`source` other than `"extension"`) clears the stop and both streak counters; an aborted settle pauses the goal.

## Build steps

### 01 · Tracer: the switch replaces the flag

touches: `src/state.ts`, `src/runtime.ts`, `src/ui.ts`, `tests/continuation.test.ts`, `tests/command-parser.test.ts`, `tests/import.test.ts`, `tests/prompts.test.ts`, `tests/ui.test.ts`

Give every goal a real `autoContinue` value: `createGoalState` sets it from the event, defaulting to true; the snapshot loader fills true when a stored entry has none. In `maybeQueueGoalContinuation`, drop the flag check and refuse with `disabled` when the loaded goal has `autoContinue` false. Remove the sticky `user-interrupt` branches the contract retired, and fill `renderContinuationStatus` so the status line works again. Add `autoContinue: true` to the goal fixtures that no longer typecheck. After this slice, a normal end of turn on an active user goal queues one follow-up with no flag.

in code: one default in the reducer, one fill in the snapshot loader, one changed gate, one status-line body, fixture fields.

satisfies: AC-1 · AC-4 · AC-13 · AC-14 · AC-15

done: [x]

### 02 · The operator owns the switch

touches: `src/state.ts`, `src/commands.ts`, `src/ui.ts`, `src/tools.ts`, `tests/command-parser.test.ts`, `tests/state.test.ts`, `tests/tools.test.ts`, `tests/continuation.test.ts`

Reduce the new `auto` event into `autoContinue` for the current goal. Parse `/goal auto on|off` into kind `auto` with `enabled`, save the event, notify, and add the line to `GOAL_USAGE`. A goal created by the `create_goal` tool (owner `model`) starts with `autoContinue` false, so it never loops until the operator turns it on.

in code: one reducer case, one parser branch, one command case, one create default keyed on owner.

satisfies: AC-2 · AC-3

done: [x]

### 03 · Consecutive stop rules

touches: `src/runtime.ts`, `tests/continuation.test.ts`

Register `tool_execution_start` to set `runningMadeToolCall` while a continuation runs. In `finishRunningGoalContinuation`, stop with `no-tool-call` when the turn made no call; count `noProgressTurns` when `updatedAt` did not advance and stop with `no-progress` at `GOAL_CONTINUATION_NO_PROGRESS_LIMIT`, resetting it on progress; keep `turnCounts` as the consecutive count and stop with `max-turns` at the cap (default 50, `--goal-continuation-max-turns` overrides). In the `input` hook, an input whose `source` is not `"extension"` clears the recorded stop and both counters for the goal, so the next settle queues again.

in code: one new hook, three counters checked in finish, one reset in the input hook.

satisfies: AC-5 · AC-6 · AC-7 · AC-8 · AC-10

done: [x]

### 04 · The model can ask for the operator

touches: `src/tools.ts`, `src/state.ts`, `src/runtime.ts`, `src/prompts.ts`, `tests/continuation.test.ts`, `tests/tools.test.ts`

Pass `needsUser` from `update_goal_progress` into the progress event. The reducer replaces `progress.needsUser` on each progress event, so a later update without it clears it. The scheduler refuses to queue with `needs-user` while it is set. The continuation prompt tells the model to set `needsUser` only when no further work is possible without the operator, and to keep `blocked` for informational blockers.

in code: one tool field passed through, one reducer rule, one gate, two prompt lines.

satisfies: AC-9

done: [x]

### 05 · Abort pauses, and every stop is visible

touches: `src/runtime.ts`, `src/ui.ts`, `tests/continuation.test.ts`

In the `agent_settled` hook, an event with `aborted` true and an active goal saves a `pause` event with reason `aborted`, records a stop, and queues nothing. Each stop of an active auto goal writes one `goal-continuation` entry and sets the status line through `renderContinuationStatus("stopped", reason)`; idle noise reasons (`busy`, `pending-messages`, `not-active`) stay silent.

in code: one branch on `aborted`, one shared record-and-status path for stops.

satisfies: AC-11

done: [x]

### 06 · Legacy flag and docs

touches: `src/runtime.ts`, `README.md`, `AGENTS.md`, `tests/continuation.test.ts`

Keep `--goal-continuation` registered; on `session_start`, when it is set, notify once that continuation is now per goal and the flag changes nothing. Rewrite the README "State and autonomy" section and the AGENTS.md "Behavior to preserve" and "Avoid obsolete claims" lines to describe the per-goal switch, the stop set, and `/goal auto`.

in code: one notify on session start, prose edits.

satisfies: AC-12

done: [x]

## Risks

| Risk                                                                   | Sev  | Mitigation                                                                                                                          |
| ---------------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------- |
| A loop runs all night with no real work, as in the Codex forum report. | HIGH | The no-tool-call rule stops it after one empty turn, and the no-progress rule after three; the cap bounds the rest.                 |
| An old session upgrades and a forgotten active goal starts looping.    | MED  | A missing switch counts as on by the operator's decision; the stop status line and `/goal auto off` make it visible and reversible. |
| `needsUser` stays set after the operator answers and blocks the loop.  | MED  | Each progress event replaces the field, so the model's next update clears it.                                                       |
| The status-line stub throws and breaks every hook until filled.        | MED  | Slice 01 fills `renderContinuationStatus` first.                                                                                    |

## Open questions

### resolved: typed input is detected by source, not prompt text

Pi 1.5.2 passes `source` on every `input` event and stamps extension messages `"extension"` (`agent-session.js:1736`, `:2038`). The plan resets streaks on any other source instead of matching "Continue working toward the active goal.".

decide with: settled in plan

### resolved: a recorded stop holds until the operator acts

After `no-tool-call`, `no-progress`, `max-turns`, or `aborted`, the scheduler stays stopped for that goal until typed input, `/goal auto on`, or `/goal resume` clears it, so a stop never re-arms by itself.

decide with: settled in plan

## Critical files

- `src/runtime.ts` — the scheduler, its hooks, and every stop rule.
- `src/state.ts` — the `autoContinue` default, the load fill, and the `auto` and `needsUser` reducer rules.
- `src/commands.ts` — `/goal auto on|off`.
- `src/tools.ts` — `needsUser` on `update_goal_progress`; model-owned create.
- `src/ui.ts` — usage text and the stop status line.
- `tests/continuation.test.ts` — the new scheduler tests named in the proposal.

## Out of scope

A token or wall-clock budget, the upstream PR, and the Pi peer-range widening (`L-9eabc519`); see proposal `## Scope`.

## Verify

- `npm run test`
- `npm run typecheck`
- `npm run lint`
- `npm run format`
- `npm run smoke:pi:goal-continuation`
