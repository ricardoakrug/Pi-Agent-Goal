---
title: Keep an active goal running until it is done, blocked, or paused
track: F
resolves: []
depends: []
---

# goal-auto-continue

## TL;DR

An active goal continues by itself after each turn, with no CLI flag. A per-goal switch, a Codex-style stop set, and a visible stop record replace the opt-in flag and the 3-turn cap.

## Problem

Automatic continuation is opt-in through `--goal-continuation`, and Pi reads extension flags only from the command line. No launch passes the flag, so the scheduler returns `disabled` silently on every settle. In the prospect-osint session `01a1ef5c` the operator nudged the agent 7 times in 18 hours (krug-flow diagnosis `c-270123a88a338ac33b1f324b`). With the flag on, the 3-turns-per-goal cap and the no-progress rule still stop a long goal.

## Goal / outcome

The operator sets a long goal once, and Pi works on it until it is complete, needs the operator, or is paused, with no "continue" from the operator. A loop that makes no progress stops by itself and names its reason.

## Scope

- **In:** a per-goal `autoContinue` switch in goal state (on for a goal the user starts or approves, off for a goal the model creates, missing = on); `/goal auto on|off`; a `needsUser` field on `update_goal_progress`; the stop set (complete, pause, clear, `needsUser`, a turn with no tool call, 3 automatic turns in a row with no goal update, a cap of 50 automatic turns in a row); an abort pauses the goal; a typed message runs and the loop resumes; a `goal-continuation` entry and a status line for each stop; `--goal-continuation-max-turns` overrides the cap; `--goal-continuation` becomes a no-op with a notice; README and AGENTS.md updates.
- **Out:** a token or wall-clock budget (see Rejected directions).
- **Out:** sending this change upstream to `KristjanPikhof/Pi-Agent-Goal`.

**Out (deferred):**

- Widen the Pi peer range to the 1.x line. → L-9eabc519

## Claims

| #   | Claim                                                                                                           | Status    | Evidence                                                                                                                                        |
| --- | --------------------------------------------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Pi reads extension flags only from the CLI or the registered default                                            | confirmed | Pi 1.5.2 `dist/core/extensions/loader.js:272-278,447`                                                                                           |
| 2   | Pi 1.5.2 fires `agent_settled` with an `aborted` boolean                                                        | confirmed | Pi 1.5.2 `dist/core/extensions/types.d.ts:821-825`                                                                                              |
| 3   | The `blocked` progress list stays non-empty during productive work                                              | confirmed | session `01a1ef5c`: `blocked` held 1-3 items in 20 of 26 `goal-state` entries while commits landed                                              |
| 4   | Goal state saved today has no `autoContinue` field                                                              | confirmed | session `01a1ef5c` `goal-state` keys: acceptanceCriteria … version, no switch                                                                   |
| 5   | Codex suppresses the next continuation after a turn with no tool call, and an interruption pauses the objective | confirmed | `research.md` claims 2 and 3 (OpenAI cookbook)                                                                                                  |
| 6   | The scheduler can see whether a continuation turn made a tool call                                              | confirmed | Pi 1.5.2 `dist/core/extensions/types.d.ts:873-880` `tool_execution_start`, nested codemode calls included                                       |
| 7   | A typed message during a running continuation reaches the `input` hook before `agent_start`                     | confirmed | Pi 1.5.2 `dist/core/agent-session.js:1736` runs input handlers in `prompt()` preflight; `:2038` stamps extension messages `source: "extension"` |

## Acceptance criteria

- An active goal the user started, after a normal end of turn and with no CLI flag, queues one follow-up continuation turn. → test: queues a continuation after a normal stop without the CLI flag
- `/goal auto off` stops queueing for the goal, and `/goal auto on` restores it. → test: goal auto off stops continuation and auto on restores it
- A goal created by the model does not queue until `/goal auto on`. → test: does not auto-continue a model-created goal
- A goal state with no autoContinue field queues as on. → test: treats a missing autoContinue field as on
- A continuation turn that makes no tool call stops the loop with reason `no-tool-call`. → test: stops after a continuation turn with no tool call
- Three automatic turns in a row with no goal update stop the loop with reason `no-progress`. → test: stops after three continuation turns with no goal update
- Fifty automatic turns in a row stop the loop with reason `max-turns`, and `--goal-continuation-max-turns` changes the cap. → test: stops at the consecutive turn cap
- A typed message resets the consecutive-turn count. → test: typed input resets the consecutive turn count
- `update_goal_progress` with `needsUser` stops the loop with reason `needs-user`. → test: stops when progress reports needsUser
- After a typed message settles, the loop queues again for an active auto goal. → test: resumes continuation after a typed message settles
- An aborted settle pauses the goal and queues nothing. → test: an aborted settle pauses the goal
- `--goal-continuation` is accepted and prints a notice that it no longer changes behavior. → test: accepts the legacy continuation flag with a notice
- The scheduler still does not queue while Pi is busy or a message is pending. → keeps: does not queue while busy or while user messages are pending
- The scheduler still does not queue a paused, complete, or cleared goal. → keeps: does not queue for paused, complete, or cleared goals
- The scheduler still refuses a duplicate queue. → keeps: prevents duplicate queueing

## Negative constraints

- Does NOT change `/goal start` and `--start`: each still queues exactly one start handoff.
- Does NOT add a global or file-based goal store; goal state stays branch-aware `goal-state` entries.
- Does NOT queue while Pi is busy, while a message is pending, or for a stale goal id.
- Does NOT stop the loop on a non-empty `blocked` list alone (claim 3).
- Does NOT change import safety: imports stay read-only and path-safe.

## File ownership

| File                                                                         | Exclusive | Notes                                                            |
| ---------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------- |
| `src/runtime.ts`                                                             | yes       | scheduler, stop set, abort pause, flag handling                  |
| `src/types.ts`                                                               | yes       | `autoContinue`, `needsUser`, new stop reasons                    |
| `src/state.ts`                                                               | yes       | reducer default for a missing `autoContinue`; auto events        |
| `src/commands.ts`                                                            | yes       | `/goal auto on                                                   | off` |
| `src/tools.ts`                                                               | yes       | `needsUser` on `update_goal_progress`; model-created default off |
| `src/prompts.ts`                                                             | no        | continuation prompt mentions `needsUser`                         |
| `src/ui.ts`                                                                  | no        | stop-reason status line                                          |
| `tests/continuation.test.ts`                                                 | yes       | new and changed scheduler tests                                  |
| `tests/state.test.ts`, `tests/tools.test.ts`, `tests/command-parser.test.ts` | no        | switch, tool field, command parse                                |
| `README.md`, `AGENTS.md`                                                     | no        | rewrite the opt-in continuation lines                            |

## Open questions resolved

- Home → this fork (`ricardoakrug/Pi-Agent-Goal`), not a krug companion or a vendored copy; the scheduler and its tests live here.
- Switch → a per-goal `autoContinue` bit in goal state, not an env var or a launcher flag; Pi has no persistent flag config (claim 1).
- Stop rules → the Codex-style set with a 50-turn consecutive cap; the blocker signal is an explicit `needsUser` field, because the `blocked` list stays non-empty during real work (claim 3).
- Input → a typed message runs, then the loop resumes; an abort pauses the goal (claim 2 supplies `aborted`).
- Old goals → a missing `autoContinue` counts as on; model-created goals default off.
- Old flags → `--goal-continuation-max-turns` overrides the cap; `--goal-continuation` is a no-op with a notice.
- The repo invariant "Continuation is opt-in via `--goal-continuation`; do not make it default automatic behavior" (`AGENTS.md`) is overturned on purpose by the operator's choice; the build rewrites that line.
- Origin: krug-flow diagnosis `changes/c-270123a88a338ac33b1f324b-why-is-the-goal-skill-plugin-in-pi-simply-not-working-pi-agent-goal-auto/` (Linear document `89c69b4c-3cca-400a-949a-ab14928f6014`). That record closes as `fixed-elsewhere` against this change's commit.
- Mechanical facts → `changes/c-7d60b9ddb2ea5bed7692984e-goal-auto-continue/exploration.md`; prior art → `research.md`.
- Lesson → `https://claude.ai/artifact/DkdkXxiv3hs8D6GNKsNp5J`, file `changes/c-7d60b9ddb2ea5bed7692984e-goal-auto-continue/lesson.html`. Decisions made 2026-11-19: Fork 1 plugin fork, Fork 2 per-goal switch, Fork 3 Codex-style stop set, Fork 4 typed resumes and Esc pauses.

## Affected areas

`src/`, `tests/`, `README.md`, `AGENTS.md`.

## Rejected directions

- **Token or wall-clock budget as the stop rule:** Pi exposes usage per message only, and any number is a guess; the no-tool-call and no-progress rules catch the documented runaway at a fraction of the cost.
- **Stop on a non-empty `blocked` list:** the list stays non-empty during productive work and would have stopped the observed session after its fourth progress update.
- **Launcher flag or env var as the switch:** spawned sessions skip a wrapper, and an env var is invisible inside the session.
