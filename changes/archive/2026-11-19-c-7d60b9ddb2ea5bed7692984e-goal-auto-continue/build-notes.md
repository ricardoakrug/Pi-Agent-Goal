# Build notes — c-7d60b9ddb2ea5bed7692984e-goal-auto-continue

## Deviations

### D1 — Operator commands clear a stop through the Pi event bus

- **Plan-said:** A recorded stop holds until typed input, `/goal auto on`, or `/goal resume` clears it. Step 03 resets streaks in the `input` hook.
- **Found:** Pi runs extension commands before it emits `input` (`agent-session.js` `prompt()`), so `/goal auto on` and `/goal resume` never reach the `input` hook. The command module has no handle on the runtime's continuation state.
- **Did:** `commands.ts` emits `GOAL_OPERATOR_EVENT` (`state.ts`, outside the contract files) on `pi.events` after `/goal auto on` and `/goal resume`. `runtime.ts` subscribes and clears the stop and both counters. No exported shape changed; `contract-check` stays green.
- **Tier:** fact

### D2 — The integration test expected the old single-turn no-progress stop

- **Plan-said:** Step 03 touches `src/runtime.ts` and `tests/continuation.test.ts`.
- **Found:** `tests/integration/session-lifecycle.test.ts` asserts that one empty continuation turn stops with `no-progress`. Under the new rules that turn stops with `no-tool-call` first.
- **Did:** Changed that one expectation to `no-tool-call`.
- **Tier:** fact

### D3 — The dev Pi type has no `aborted` on `agent_settled`

- **Plan-said:** The `agent_settled` hook reads `aborted` (claim 2, Pi 1.5.2).
- **Found:** The dev dependency is Pi 0.85, whose `AgentSettledEvent` declares only `type`.
- **Did:** The hook reads `aborted` through a narrow cast, with a comment. The peer-range widening stays deferred (`L-9eabc519`).
- **Tier:** fact

### D4 — `/goal auto <text>` stays an objective

- **Plan-said:** Parse `/goal auto on|off` into kind `auto`.
- **Found:** An objective can start with the word "auto", for example `/goal auto deploy the app`.
- **Did:** Only `auto`, `auto on`, and `auto off` parse as kind `auto`. Bare `auto` reports the usage line. Any other text after `auto` stays a create objective.
- **Tier:** fact

### D5 — The format check and the contract check disagree on `contract.json`

- **Plan-said:** Verify with `npm run format`.
- **Found:** The design-bundle commits landed the change-folder artifacts without Prettier formatting, so `prettier --check .` failed on 8 files. Prettier reformats `contract.json`, and `krug contract-check` then refuses it because it compares the file with its contract commit.
- **Did:** Formatted the other 7 artifacts, as commits `ce0f21a` and `e34461a` did for earlier changes. Added `.prettierignore` with `changes/*/contract.json`, so `contract.json` stays byte-identical.
- **Tier:** fact

### D6 — Review round 1: auto on starts work, auto off skips the idle wait, model goals record the switch

- **Plan-said:** Step 02 keys the create default on the owner, and `/goal auto` runs as one more command case after `waitForIdle`.
- **Found:** The review showed three faults. A command fires no `agent_settled`, so `/goal auto on` queued nothing. `waitForIdle` can hold `/goal auto off` behind a running loop. An owner-keyed default replays an old model goal with no switch value as off.
- **Did:** `/goal auto` runs before `waitForIdle`. `/goal auto on` on an active goal then waits for idle and offers the existing start handoff, as `/goal resume` does. `create_goal` writes `autoContinue: false` into its event, and the reducer default is `true` for every missing value.
- **Tier:** fact
