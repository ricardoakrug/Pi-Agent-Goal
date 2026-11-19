# Research — goal auto-continuation for long goals

## Question

How does a coding agent keep working on a long goal without a person who types "continue" after each turn, and which stop rules keep that loop from running away?

## Subquestions

1. What switch turns continuation on, and where does it persist?
2. Which stop conditions does prior art use (budget, no progress, blocker, interruption)?
3. What does a person's typed message or an abort do to the loop?
4. What failure did a real runaway loop show?

## Prior art & community practice

- **Codex Goals continue only at a safe boundary.** "Codex checks for continuation only at safe boundaries: after a turn has finished, when no other work is pending, when no user input is queued, and when the thread is idle." Source: OpenAI cookbook, "Using Goals in Codex", `https://developers.openai.com/cookbook/examples/codex/using_goals_in_codex` (retrieved through `krug search --intent scrape`, 2026-11-19).
- **Codex stop set.** "The stopping condition may be success, pause, clear, interruption, budget limit, or a blocker that requires user input." Same source.
- **Codex anti-spin rule.** "Interruptions pause the objective. ... If a continuation turn makes no tool call, the next automatic continuation is suppressed so Codex does not spin." Same source.
- **Codex goal lifecycle is explicit.** `/goal pause`, `/goal resume`, `/goal clear`, and "stopped by budget". The Goal is "a scoped, user-controlled completion contract", not "background autonomy without boundaries". Same source.
- **A real runaway loop.** A Codex Desktop user reports 3,994 "remain paused" replies over 5.5 hours, about 896.8 million tokens processed, after a context compaction made the model believe the goal was paused. Their ask: "Thousands of identical, non-progressing replies should trigger a stop or backoff rather than continue indefinitely." Source: `https://community.openai.com/t/goal-auto-continuation-loop-3-994-remain-paused-replies-over-5-5-hours/1395985` (retrieved through `krug search --intent scrape`, 2026-11-19).
- Library search (`research search "agent stopping condition autonomous loop runaway"`) returned only general agentic-RAG chapters (`mastering-rag/04`, `gen-ai-design-patterns/10`) with no stop-rule guidance. No library citation applies.

## Library / API reality

- Pi 1.5.2 emits `agent_settled` after retries, auto-compaction retries, and queued continuations (`~/.pi/agent/install/releases/1.5.2/node_modules/@earendil-works/pi-coding-agent/dist/core/agent-session.js`).
- Pi 1.5.2 fills an extension flag from the CLI or from its registered default only (`dist/core/extensions/loader.js:272-278,447`). `settings.json` has no field for extension flags.
- `pi.sendUserMessage(text, { deliverAs: "followUp" })` queues a user turn; the plugin and krug's own extension both use it (`src/runtime.ts:269` in the plugin; `apps/krug/integrations/pi/extension/lifecycle.ts:131`).

## In-repo precedent

- The plugin already has a conservative scheduler: idle, no pending messages, active goal, stale-goal re-check, no-progress stop, max-turn cap (`~/Coding/pi-extensions/agent-goal/src/runtime.ts:240-342`).
- The plugin records progress through `update_goal_progress` with `done`, `current`, `next`, and `blocked` fields (`src/tools.ts:205`), and has `pause` and `resume` statuses (`src/types.ts:1`, `src/commands.ts:127-134`).
- krug's Pi extension consumes one queued handoff after compaction and records `krug.context-lifecycle` entries; it has no goal loop (`apps/krug/integrations/pi/extension/lifecycle.ts:157-173`).

## Source hierarchy

1. Plugin source and tests (`~/Coding/pi-extensions/agent-goal`), Pi 1.5.2 dist and docs — primary.
2. OpenAI cookbook (vendor doc of the system the plugin mirrors) — primary for Codex semantics.
3. OpenAI community forum report — secondary; one user's measured incident.

## Claims

| #   | Claim                                                                                                      | Status    | Evidence                                    |
| --- | ---------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------- |
| 1   | Codex continues only when the thread is idle, no input is queued, and the goal is active and within budget | confirmed | cookbook text quoted above                  |
| 2   | Codex suppresses the next continuation after a continuation turn with no tool call                         | confirmed | cookbook text quoted above                  |
| 3   | Codex pauses the objective on an interruption                                                              | confirmed | cookbook text quoted above                  |
| 4   | A no-progress continuation loop can run for hours and burn hundreds of millions of tokens                  | confirmed | forum report, 3,994 replies, ~896.8M tokens |
| 5   | Pi has no persistent config for extension flags                                                            | confirmed | `loader.js:272-278,447`                     |

Verification fallback: the falsification pass ran inline against the retrieved text and the Pi dist, not through `krug evidence-run`, because the plugin files sit outside this repository and `context.files` takes repo-relative paths.

## Open questions for /kgrill

1. Where does the fixed code live: the plugin fork, krug's Pi extension, or a krug companion?
2. What turns continuation on, and where does that switch persist?
3. What stop rules replace "3 turns per goal per process"?
4. What does a typed message do, and what does an Esc abort do?
