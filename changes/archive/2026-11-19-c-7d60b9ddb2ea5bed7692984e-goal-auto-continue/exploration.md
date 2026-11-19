# Exploration — goal auto-continuation

Mechanical facts for build. Paths under `agent-goal/` are relative to `~/Coding/pi-extensions/agent-goal` (repo `ricardoakrug/Pi-Agent-Goal`, upstream `KristjanPikhof/Pi-Agent-Goal`, integration branch `develop`, own `krug.toml`, `test_cmd = "npm run test"`).

Map fallback: the `repository_map` child did not run, because the surface sits outside this repository and `context.files` takes repo-relative paths. The map was built inline with Read, Grep, and Bash.

## Seams

- `agent-goal/src/runtime.ts:90-99` — flag registration: `goal-continuation` (boolean, default false), `goal-continuation-max-turns` (string, default "3").
- `agent-goal/src/runtime.ts:129-137` — `input` hook: a non-continuation prompt while a continuation is queued or running calls `stopGoalContinuation(..., "user-interrupt")`.
- `agent-goal/src/runtime.ts:139-146` — `agent_start` starts a queued continuation; `agent_settled` finishes the running one and considers the next.
- `agent-goal/src/runtime.ts:240-271` — `maybeQueueGoalContinuation`: gate order is flag → duplicate → idle → pending messages → active goal → sticky `no-progress` / `user-interrupt` → max turns → stale re-check → queue with `sendUserMessage(..., { deliverAs: "followUp" })`.
- `agent-goal/src/runtime.ts:287-288` — `turnCounts` increments per goal and never resets inside one process.
- `agent-goal/src/runtime.ts:322-328` — `no-progress`: `goal.updatedAt` did not advance during the continuation turn.
- `agent-goal/src/runtime.ts:375-377` — every decision past the flag writes a `goal-continuation` custom entry.
- `agent-goal/src/prompts.ts:97-119` — `renderContinuationPrompt`; `isContinuationPrompt` keys on the literal "Continue working toward the active goal." (`runtime.ts:371-373`).
- `agent-goal/src/types.ts:1` — `GoalStatus = "active" | "paused" | "complete"`; `GoalProgress` holds `blocked` (`prompts.ts:112`).
- `agent-goal/src/commands.ts:127-134` — `/goal pause` and `/goal resume` mutate status through `goal-state` events.
- `agent-goal/src/state.ts:146-171` — state is rebuilt from `ctx.sessionManager.getBranch()`, so it follows forks, `/tree`, reload, and resume.

## Invariants

- `agent-goal/AGENTS.md` "Behavior to preserve": "Continuation is opt-in via `--goal-continuation`; do not make it default automatic behavior." and "`--start` queues one handoff only." A change that turns continuation on without the flag must rewrite this line deliberately.
- Goal state stays branch-aware through `goal-state` custom entries; no global store.
- Imports stay read-only and path-safe.
- Peer range in `agent-goal/package.json` is `>=0.85.0 <0.86.0`; the machine runs Pi 1.5.2 and the extension loads.

## Precedent

- Codex Goals stop rules (see `research.md`): idle boundary, budget, interruption pauses, no-tool-call turn suppresses the next continuation.
- krug Pi extension `apps/krug/integrations/pi/extension/lifecycle.ts:127-173` queues one handoff through `sendUserMessage` and records each compaction outcome. It does not schedule goal turns, so it cannot conflict with a goal loop.

## Tests

- `agent-goal/tests/continuation.test.ts` — 14 tests, green on `develop` (`8a4e0a6`): "is disabled by default", "stops after a continuation turn with no progress", "continues after progress but stops at max turn cap", "registered hooks stop queued/running continuations on current Pi text input", and others.
- `agent-goal/tests/smoke-pi.mjs continuation` — the real-Pi smoke for continuation.

## Observed failure (from the diagnosis)

Session `01a1ef5c` in prospect-osint: 0 `goal-continuation` entries over 18 hours; 7 operator nudges; 4 normal `stop` ends and 2 operator aborts before the nudges.
