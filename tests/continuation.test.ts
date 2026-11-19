import { describe, expect, it, vi } from "vitest";
import {
	createGoalContinuationState,
	DEFAULT_GOAL_CONTINUATION_MAX_TURNS,
	finishRunningGoalContinuation,
	GOAL_CONTINUATION_CUSTOM_TYPE,
	maybeQueueGoalContinuation,
	registerGoalRuntime,
	startQueuedGoalContinuation,
} from "../src/runtime.js";
import { handleGoalCommand } from "../src/commands.js";
import { GOAL_OPERATOR_EVENT, loadGoalState, saveGoalState } from "../src/state.js";
import { executeCreateGoal, executeUpdateGoalProgress } from "../src/tools.js";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GoalState, GoalStateEntry, GoalStateEvent } from "../src/types.js";

function persist(event: GoalStateEvent, current: GoalState | null) {
	const appendEntry = vi.fn();
	const state = saveGoalState({ appendEntry }, event, current);
	return { entry: appendEntry.mock.calls[0][1] as GoalStateEntry, state };
}

function customEntry(data: GoalStateEntry) {
	return { type: "custom", customType: "goal-state", data };
}

function createGoal() {
	return persist(
		{
			action: "create",
			goalId: "goal-1",
			objective: "Finish continuation safely",
			now: 1,
			acceptanceCriteria: ["queues only when idle"],
			progress: { lastSummary: "created" },
		},
		null,
	);
}

function createHarness(
	options: {
		maxTurns?: number | string;
		idle?: boolean;
		pending?: boolean;
		branch?: Array<{ type: string; customType?: string; data?: unknown }>;
	} = {},
) {
	const appendEntry = vi.fn();
	const sendUserMessage = vi.fn();
	const ui = { setStatus: vi.fn(), notify: vi.fn() };
	const ctx = {
		sessionManager: { getBranch: vi.fn(() => options.branch ?? []) },
		isIdle: vi.fn(() => options.idle ?? true),
		hasPendingMessages: vi.fn(() => options.pending ?? false),
		ui,
	};
	const api = {
		appendEntry,
		sendUserMessage,
		getFlag: vi.fn((name: string) => {
			if (name === "goal-continuation-max-turns") return options.maxTurns;
			return undefined;
		}),
	};
	return { api, ctx, appendEntry, sendUserMessage, ui };
}

function createCommandHarness(branch: Array<{ type: string; customType?: string; data?: unknown }>) {
	const pi = {
		appendEntry: vi.fn((customType: string, data: unknown) => {
			branch.push({ type: "custom", customType, data });
		}),
		sendUserMessage: vi.fn(),
	} as unknown as ExtensionAPI;
	const ctx = {
		cwd: process.cwd(),
		hasUI: true,
		sessionManager: { getBranch: () => branch },
		waitForIdle: vi.fn(async () => undefined),
		ui: {
			notify: vi.fn(),
			confirm: vi.fn(async () => false),
			editor: vi.fn(async () => undefined),
			setStatus: vi.fn(),
			setWidget: vi.fn(),
		},
	};
	return { pi, ctx };
}

type Branch = Array<{ type: string; customType?: string; data?: unknown }>;

function registerHarness(flags: Record<string, unknown> = {}, branch?: Branch) {
	const handlers = new Map<string, (event: unknown, ctx?: unknown) => Promise<unknown>>();
	const listeners = new Map<string, (data: unknown) => void>();
	const pi = {
		registerFlag: vi.fn(),
		on: vi.fn((event: string, handler) => handlers.set(event, handler)),
		appendEntry: vi.fn((customType: string, data: unknown) => {
			branch?.push({ type: "custom", customType, data });
		}),
		sendUserMessage: vi.fn(),
		getFlag: vi.fn((name: string) => flags[name]),
		events: {
			emit: vi.fn(),
			on: vi.fn((channel: string, handler: (data: unknown) => void) => {
				listeners.set(channel, handler);
				return () => listeners.delete(channel);
			}),
		},
	};
	registerGoalRuntime(pi as unknown as ExtensionAPI);
	return {
		pi,
		get: (name: string) => handlers.get(name),
		settle: (ctx: unknown, event: unknown = { type: "agent_settled" }) =>
			handlers.get("agent_settled")?.(event, ctx),
		emit: (channel: string, data: unknown) => listeners.get(channel)?.(data),
	};
}

function hookContext(branch: Branch) {
	return {
		sessionManager: { getBranch: vi.fn(() => branch) },
		isIdle: vi.fn(() => true),
		hasPendingMessages: vi.fn(() => false),
		ui: { setStatus: vi.fn(), notify: vi.fn() },
	};
}

async function runContinuationTurn(
	api: Parameters<typeof maybeQueueGoalContinuation>[0],
	state: ReturnType<typeof createGoalContinuationState>,
	ctx: Parameters<typeof maybeQueueGoalContinuation>[2],
	options: { toolCall?: boolean; progressBranch?: Branch; now?: number } = {},
) {
	const decision = await maybeQueueGoalContinuation(api, state, ctx);
	if (!decision.queued) return decision.reason;
	startQueuedGoalContinuation(api, state, ctx);
	if (options.toolCall) state.runningMadeToolCall = true;
	if (options.progressBranch) {
		const progress = persist(
			{
				action: "progress",
				goalId: "goal-1",
				now: options.now ?? Date.now(),
				progress: { lastSummary: "moved" },
			},
			loadGoalState(ctx),
		);
		options.progressBranch.push(customEntry(progress.entry));
	}
	return finishRunningGoalContinuation(api, state, ctx);
}

describe("goal continuation scheduler", () => {
	it("goal auto off stops continuation and auto on restores it", async () => {
		const created = createGoal();
		const branch: Array<{ type: string; customType?: string; data?: unknown }> = [customEntry(created.entry)];
		const command = createCommandHarness(branch);
		const { api, ctx } = createHarness({ branch });

		await handleGoalCommand(command.pi, "auto off", command.ctx);
		expect(command.ctx.ui.notify).toHaveBeenLastCalledWith(expect.stringContaining("off"), "info");
		await expect(maybeQueueGoalContinuation(api, createGoalContinuationState(), ctx)).resolves.toMatchObject({
			queued: false,
			reason: "disabled",
		});

		await handleGoalCommand(command.pi, "auto on", command.ctx);
		expect(command.ctx.ui.notify).toHaveBeenLastCalledWith(expect.stringContaining("on"), "info");
		await expect(maybeQueueGoalContinuation(api, createGoalContinuationState(), ctx)).resolves.toEqual({
			queued: true,
			goalId: "goal-1",
		});
	});

	it("does not auto-continue a model-created goal", async () => {
		const branch: Array<{ type: string; customType?: string; data?: unknown }> = [];
		const command = createCommandHarness(branch);
		executeCreateGoal({ objective: "Model goal", explicit_request: true }, command.ctx, command.pi);
		const { api, ctx, sendUserMessage } = createHarness({ branch });

		await expect(maybeQueueGoalContinuation(api, createGoalContinuationState(), ctx)).resolves.toMatchObject({
			queued: false,
			reason: "disabled",
		});
		expect(sendUserMessage).not.toHaveBeenCalled();

		await handleGoalCommand(command.pi, "auto on", command.ctx);
		await expect(maybeQueueGoalContinuation(api, createGoalContinuationState(), ctx)).resolves.toMatchObject({
			queued: true,
		});
	});

	it("queues a continuation after a normal stop without the CLI flag", async () => {
		const handlers = new Map<string, (event: unknown, ctx?: unknown) => Promise<unknown>>();
		const pi = {
			registerFlag: vi.fn(),
			on: vi.fn((event: string, handler) => handlers.set(event, handler)),
			appendEntry: vi.fn(),
			sendUserMessage: vi.fn(),
			getFlag: vi.fn(() => undefined),
		} as unknown as ExtensionAPI;
		const created = createGoal();
		const ctx = {
			sessionManager: { getBranch: vi.fn(() => [customEntry(created.entry)]) },
			isIdle: vi.fn(() => true),
			hasPendingMessages: vi.fn(() => false),
			ui: { setStatus: vi.fn() },
		};

		registerGoalRuntime(pi);
		await handlers.get("agent_settled")?.({ type: "agent_settled", aborted: false }, ctx);

		const sendUserMessage = (pi as unknown as { sendUserMessage: ReturnType<typeof vi.fn> }).sendUserMessage;
		expect(sendUserMessage).toHaveBeenCalledOnce();
		expect(sendUserMessage).toHaveBeenCalledWith(
			expect.stringContaining("Continue working toward the active goal."),
			{ deliverAs: "followUp" },
		);
	});

	it("treats a missing autoContinue field as on", async () => {
		const created = createGoal();
		const legacyState = { ...created.state } as Partial<GoalState>;
		delete legacyState.autoContinue;
		const legacyEntry = { action: "set", state: legacyState } as unknown as GoalStateEntry;
		const { api, ctx, sendUserMessage } = createHarness({ branch: [customEntry(legacyEntry)] });

		await expect(maybeQueueGoalContinuation(api, createGoalContinuationState(), ctx, 10)).resolves.toEqual({
			queued: true,
			goalId: "goal-1",
		});
		expect(sendUserMessage).toHaveBeenCalledOnce();
	});

	it("queues a continuation only when active, idle, and no pending messages exist", async () => {
		const created = createGoal();
		const { api, ctx, appendEntry, sendUserMessage, ui } = createHarness({
			branch: [customEntry(created.entry)],
		});
		const state = createGoalContinuationState();

		const decision = await maybeQueueGoalContinuation(api, state, ctx, 10);

		expect(decision).toEqual({ queued: true, goalId: "goal-1" });
		expect(sendUserMessage).toHaveBeenCalledWith(
			expect.stringContaining("Continue working toward the active goal."),
			{ deliverAs: "followUp" },
		);
		expect(appendEntry).toHaveBeenCalledWith(
			GOAL_CONTINUATION_CUSTOM_TYPE,
			expect.objectContaining({ action: "queued", goalId: "goal-1", turnCount: 0 }),
		);
		expect(ui.setStatus).toHaveBeenLastCalledWith("goal-continuation", "goal: continuation queued");
	});

	it("does not queue while busy or while user messages are pending", async () => {
		const created = createGoal();
		const busy = createHarness({ idle: false, branch: [customEntry(created.entry)] });
		await expect(
			maybeQueueGoalContinuation(busy.api, createGoalContinuationState(), busy.ctx),
		).resolves.toMatchObject({
			queued: false,
			reason: "busy",
		});

		const pending = createHarness({ pending: true, branch: [customEntry(created.entry)] });
		await expect(
			maybeQueueGoalContinuation(pending.api, createGoalContinuationState(), pending.ctx),
		).resolves.toMatchObject({ queued: false, reason: "pending-messages" });
	});

	it("does not queue for paused, complete, or cleared goals", async () => {
		const created = createGoal();
		const paused = persist({ action: "pause", goalId: "goal-1", now: 2 }, created.state);
		const completed = persist({ action: "complete", goalId: "goal-1", now: 3 }, created.state);
		const cleared = persist({ action: "clear", goalId: "goal-1", now: 4 }, created.state);

		for (const entry of [paused.entry, completed.entry, cleared.entry]) {
			const { api, ctx } = createHarness({
				branch: [customEntry(created.entry), customEntry(entry)],
			});
			await expect(
				maybeQueueGoalContinuation(api, createGoalContinuationState(), ctx),
			).resolves.toMatchObject({
				queued: false,
				reason: "not-active",
			});
		}
	});

	it("prevents duplicate queueing", async () => {
		const created = createGoal();
		const { api, ctx, sendUserMessage } = createHarness({
			branch: [customEntry(created.entry)],
		});
		const state = createGoalContinuationState();

		await maybeQueueGoalContinuation(api, state, ctx);
		await expect(maybeQueueGoalContinuation(api, state, ctx)).resolves.toMatchObject({
			queued: false,
			reason: "duplicate-queue",
			goalId: "goal-1",
		});
		expect(sendUserMessage).toHaveBeenCalledTimes(1);
	});

	it("re-checks goalId before marking queued continuation as running", () => {
		const created = createGoal();
		const replacement = persist(
			{ action: "replace", goalId: "goal-2", objective: "Replacement", now: 2 },
			created.state,
		);
		const state = createGoalContinuationState();
		state.queuedGoalId = "goal-1";
		const { api, ctx, appendEntry } = createHarness({
			branch: [customEntry(created.entry), customEntry(replacement.entry)],
		});

		startQueuedGoalContinuation(api, state, ctx, 20);

		expect(state.runningGoalId).toBeUndefined();
		expect(state.stoppedReason).toBe("stale-goal");
		expect(appendEntry).toHaveBeenCalledWith(
			GOAL_CONTINUATION_CUSTOM_TYPE,
			expect.objectContaining({ action: "stopped", goalId: "goal-1", reason: "stale-goal" }),
		);
	});

	it("marks a queued continuation running and updates UI", () => {
		const created = createGoal();
		const state = createGoalContinuationState();
		state.queuedGoalId = "goal-1";
		const { api, ctx, ui } = createHarness({ branch: [customEntry(created.entry)] });

		startQueuedGoalContinuation(api, state, ctx, 20);

		expect(state.runningGoalId).toBe("goal-1");
		expect(state.queuedGoalId).toBeUndefined();
		expect(ui.setStatus).toHaveBeenLastCalledWith("goal-continuation", "goal: continuation running");
	});

	it("stops running continuation when the goal is paused, completed, cleared, or replaced", () => {
		const created = createGoal();
		const paused = persist({ action: "pause", goalId: "goal-1", now: 2 }, created.state);
		const completed = persist({ action: "complete", goalId: "goal-1", now: 3 }, created.state);
		const cleared = persist({ action: "clear", goalId: "goal-1", now: 4 }, created.state);
		const replaced = persist(
			{ action: "replace", goalId: "goal-2", objective: "Replacement", now: 5 },
			created.state,
		);

		for (const entry of [paused.entry, completed.entry, cleared.entry, replaced.entry]) {
			const branch = [customEntry(created.entry)];
			const state = createGoalContinuationState();
			state.queuedGoalId = "goal-1";
			const { api, ctx } = createHarness({ branch });
			startQueuedGoalContinuation(api, state, ctx, 20);
			branch.push(customEntry(entry));

			expect(finishRunningGoalContinuation(api, state, ctx, 30)).toBe("stale-goal");
			expect(state.stoppedReason).toBe("stale-goal");
		}
	});

	it("stops after a continuation turn with no tool call", async () => {
		const handlers = registerHarness();
		const created = createGoal();
		const ctx = hookContext([customEntry(created.entry)]);

		await handlers.settle(ctx);
		await handlers.get("agent_start")?.({}, ctx);
		await handlers.settle(ctx);

		expect(handlers.pi.appendEntry).toHaveBeenCalledWith(
			GOAL_CONTINUATION_CUSTOM_TYPE,
			expect.objectContaining({ action: "stopped", reason: "no-tool-call", turnCount: 1 }),
		);
		expect(handlers.pi.sendUserMessage).toHaveBeenCalledOnce();
		expect(ctx.ui.setStatus).toHaveBeenLastCalledWith(
			"goal-continuation",
			"goal: continuation stopped (no-tool-call)",
		);
	});

	it("stops after three continuation turns with no goal update", async () => {
		const created = createGoal();
		const branch = [customEntry(created.entry)];
		const { api, ctx } = createHarness({ branch });
		const state = createGoalContinuationState();

		expect(await runContinuationTurn(api, state, ctx, { toolCall: true })).toBeUndefined();
		expect(await runContinuationTurn(api, state, ctx, { toolCall: true })).toBeUndefined();
		expect(await runContinuationTurn(api, state, ctx, { toolCall: true })).toBe("no-progress");
		expect(api.appendEntry).toHaveBeenLastCalledWith(
			GOAL_CONTINUATION_CUSTOM_TYPE,
			expect.objectContaining({ action: "stopped", reason: "no-progress", turnCount: 3 }),
		);
		await expect(maybeQueueGoalContinuation(api, state, ctx)).resolves.toMatchObject({
			queued: false,
			reason: "no-progress",
		});
	});

	it("resets the no-progress streak when the goal updates", async () => {
		const created = createGoal();
		const branch = [customEntry(created.entry)];
		const { api, ctx } = createHarness({ branch });
		const state = createGoalContinuationState();

		await runContinuationTurn(api, state, ctx, { toolCall: true });
		await runContinuationTurn(api, state, ctx, { toolCall: true });
		await runContinuationTurn(api, state, ctx, { toolCall: true, progressBranch: branch, now: 5 });
		expect(state.noProgressTurns.get("goal-1")).toBe(0);
		expect(await runContinuationTurn(api, state, ctx, { toolCall: true })).toBeUndefined();
	});

	it("stops at the consecutive turn cap", async () => {
		const created = createGoal();
		const branch = [customEntry(created.entry)];
		const capped = createHarness({ maxTurns: "2", branch });
		const cappedState = createGoalContinuationState();

		expect(
			await runContinuationTurn(capped.api, cappedState, capped.ctx, {
				toolCall: true,
				progressBranch: branch,
				now: 2,
			}),
		).toBeUndefined();
		expect(
			await runContinuationTurn(capped.api, cappedState, capped.ctx, {
				toolCall: true,
				progressBranch: branch,
				now: 3,
			}),
		).toBe("max-turns");
		await expect(maybeQueueGoalContinuation(capped.api, cappedState, capped.ctx)).resolves.toMatchObject({
			queued: false,
			reason: "max-turns",
		});

		const defaults = createHarness({ branch });
		const defaultState = createGoalContinuationState();
		const reasons = [];
		for (let turn = 0; turn < DEFAULT_GOAL_CONTINUATION_MAX_TURNS; turn += 1) {
			reasons.push(
				await runContinuationTurn(defaults.api, defaultState, defaults.ctx, {
					toolCall: true,
					progressBranch: branch,
					now: 10 + turn,
				}),
			);
		}
		expect(DEFAULT_GOAL_CONTINUATION_MAX_TURNS).toBe(50);
		expect(reasons.slice(0, -1).every((reason) => reason === undefined)).toBe(true);
		expect(reasons.at(-1)).toBe("max-turns");
	});

	it("typed input resets the consecutive turn count", async () => {
		const handlers = registerHarness();
		const created = createGoal();
		const ctx = hookContext([customEntry(created.entry)]);

		await handlers.settle(ctx);
		await handlers.get("agent_start")?.({}, ctx);
		await handlers.get("tool_execution_start")?.({ type: "tool_execution_start" }, ctx);
		await handlers.settle(ctx);
		expect(handlers.pi.appendEntry).toHaveBeenLastCalledWith(
			GOAL_CONTINUATION_CUSTOM_TYPE,
			expect.objectContaining({ action: "queued", turnCount: 1 }),
		);

		await handlers.get("input")?.({ type: "input", text: "keep going", source: "extension" }, ctx);
		await handlers.get("input")?.({ type: "input", text: "focus on tests", source: "interactive" }, ctx);
		await handlers.get("agent_start")?.({}, ctx);
		expect(handlers.pi.appendEntry).toHaveBeenLastCalledWith(
			GOAL_CONTINUATION_CUSTOM_TYPE,
			expect.objectContaining({ action: "started", turnCount: 1 }),
		);
	});

	it("resumes continuation after a typed message settles", async () => {
		const handlers = registerHarness();
		const created = createGoal();
		const ctx = hookContext([customEntry(created.entry)]);

		await handlers.settle(ctx);
		await handlers.get("agent_start")?.({}, ctx);
		await handlers.settle(ctx);
		await handlers.settle(ctx);
		expect(handlers.pi.sendUserMessage).toHaveBeenCalledOnce();

		await handlers.get("input")?.(
			{ type: "input", text: "try the other approach", source: "interactive" },
			ctx,
		);
		await handlers.get("agent_start")?.({}, ctx);
		await handlers.settle(ctx);
		expect(handlers.pi.sendUserMessage).toHaveBeenCalledTimes(2);
	});

	it("stops when progress reports needsUser", async () => {
		const created = createGoal();
		const branch: Branch = [customEntry(created.entry)];
		const command = createCommandHarness(branch);
		const { api, ctx } = createHarness({ branch });

		executeUpdateGoalProgress({ needsUser: "Choose the database vendor." }, command.ctx, command.pi);
		await expect(maybeQueueGoalContinuation(api, createGoalContinuationState(), ctx)).resolves.toMatchObject({
			queued: false,
			reason: "needs-user",
		});

		executeUpdateGoalProgress({ summary: "Vendor chosen." }, command.ctx, command.pi);
		expect(loadGoalState(ctx)?.progress.needsUser).toBeUndefined();
		await expect(maybeQueueGoalContinuation(api, createGoalContinuationState(), ctx)).resolves.toMatchObject({
			queued: true,
		});
	});

	it("an aborted settle pauses the goal", async () => {
		const created = createGoal();
		const branch: Branch = [customEntry(created.entry)];
		const handlers = registerHarness({}, branch);
		const ctx = hookContext(branch);

		await handlers.settle(ctx);
		await handlers.get("agent_start")?.({}, ctx);
		await handlers.settle(ctx, { type: "agent_settled", aborted: true });

		expect(loadGoalState(ctx)?.status).toBe("paused");
		const pauseEntry = branch.filter((entry) => entry.customType === "goal-state").at(-1)
			?.data as GoalStateEntry;
		expect(pauseEntry).toMatchObject({ action: "pause", reason: "aborted" });
		expect(handlers.pi.appendEntry).toHaveBeenCalledWith(
			GOAL_CONTINUATION_CUSTOM_TYPE,
			expect.objectContaining({ action: "stopped", reason: "aborted" }),
		);
		expect(ctx.ui.setStatus).toHaveBeenCalledWith(
			"goal-continuation",
			"goal: continuation stopped (aborted)",
		);

		await handlers.settle(ctx);
		expect(handlers.pi.sendUserMessage).toHaveBeenCalledOnce();
	});

	it("records one visible stop for needs-user and stays silent for idle noise", async () => {
		const created = createGoal();
		const branch: Branch = [customEntry(created.entry)];
		const command = createCommandHarness(branch);
		executeUpdateGoalProgress({ needsUser: "Pick a vendor." }, command.ctx, command.pi);
		const { api, ctx, appendEntry, ui } = createHarness({ branch });
		const state = createGoalContinuationState();

		await maybeQueueGoalContinuation(api, state, ctx);
		await maybeQueueGoalContinuation(api, state, ctx);
		const stops = appendEntry.mock.calls.filter(
			([customType, record]) =>
				customType === GOAL_CONTINUATION_CUSTOM_TYPE &&
				(record as { reason?: string }).reason === "needs-user",
		);
		expect(stops).toHaveLength(1);
		expect(ui.setStatus).toHaveBeenLastCalledWith(
			"goal-continuation",
			"goal: continuation stopped (needs-user)",
		);

		const busy = createHarness({ idle: false, branch: [customEntry(created.entry)] });
		await maybeQueueGoalContinuation(busy.api, createGoalContinuationState(), busy.ctx);
		expect(busy.appendEntry).not.toHaveBeenCalled();
		expect(busy.ui.setStatus).not.toHaveBeenCalled();
	});

	it("accepts the legacy continuation flag with a notice", async () => {
		const legacy = registerHarness({ "goal-continuation": true });
		expect(legacy.pi.registerFlag).toHaveBeenCalledWith(
			"goal-continuation",
			expect.objectContaining({ type: "boolean", default: false }),
		);
		expect(legacy.pi.registerFlag).toHaveBeenCalledWith(
			"goal-continuation-max-turns",
			expect.objectContaining({ type: "string", default: "50" }),
		);
		const ctx = hookContext([]);
		await legacy.get("session_start")?.({ type: "session_start" }, ctx);
		await legacy.get("session_start")?.({ type: "session_start" }, ctx);
		expect(ctx.ui.notify).toHaveBeenCalledOnce();
		expect(ctx.ui.notify).toHaveBeenCalledWith(
			expect.stringMatching(/--goal-continuation no longer changes behavior.*\/goal auto on\|off/),
			"info",
		);
		expect(ctx.ui.notify.mock.calls[0][0]).not.toMatch(/\berror\b/i);

		const plain = registerHarness();
		const plainCtx = hookContext([]);
		await plain.get("session_start")?.({ type: "session_start" }, plainCtx);
		expect(plainCtx.ui.notify).not.toHaveBeenCalled();
	});

	it("operator auto on and resume events clear a recorded stop", async () => {
		const handlers = registerHarness();
		const created = createGoal();
		const ctx = hookContext([customEntry(created.entry)]);

		await handlers.settle(ctx);
		await handlers.get("agent_start")?.({}, ctx);
		await handlers.settle(ctx);
		expect(handlers.pi.sendUserMessage).toHaveBeenCalledOnce();

		handlers.emit(GOAL_OPERATOR_EVENT, { goalId: "goal-1" });
		await handlers.settle(ctx);
		expect(handlers.pi.sendUserMessage).toHaveBeenCalledTimes(2);
	});

	it("registered hooks respect queued follow-ups before scheduling another continuation", async () => {
		const handlers = new Map<string, (event: unknown, ctx?: unknown) => Promise<unknown>>();
		const pi = {
			registerFlag: vi.fn(),
			on: vi.fn((event: string, handler) => handlers.set(event, handler)),
			appendEntry: vi.fn(),
			sendUserMessage: vi.fn(),
			getFlag: vi.fn((name: string) => (name === "goal-continuation" ? true : undefined)),
		} as unknown as ExtensionAPI;
		const created = createGoal();
		const ctx = {
			sessionManager: { getBranch: vi.fn(() => [customEntry(created.entry)]) },
			isIdle: vi.fn(() => true),
			hasPendingMessages: vi.fn(() => true),
			ui: { setStatus: vi.fn() },
		};

		registerGoalRuntime(pi);
		expect(handlers.has("agent_end")).toBe(false);
		await handlers.get("agent_settled")?.({}, ctx);
		expect(
			(pi as unknown as { sendUserMessage: ReturnType<typeof vi.fn> }).sendUserMessage,
		).not.toHaveBeenCalled();

		ctx.hasPendingMessages.mockReturnValue(false);
		await handlers.get("agent_settled")?.({}, ctx);
		await handlers.get("agent_settled")?.({}, ctx);
		expect(
			(pi as unknown as { sendUserMessage: ReturnType<typeof vi.fn> }).sendUserMessage,
		).toHaveBeenCalledOnce();
		expect(
			(pi as unknown as { sendUserMessage: ReturnType<typeof vi.fn> }).sendUserMessage,
		).toHaveBeenCalledWith(expect.stringContaining("Continue working toward the active goal."), {
			deliverAs: "followUp",
		});
	});

	it("finalizes a running continuation once only after the agent settles", async () => {
		const handlers = new Map<string, (event: unknown, ctx?: unknown) => Promise<unknown>>();
		const pi = {
			registerFlag: vi.fn(),
			on: vi.fn((event: string, handler) => handlers.set(event, handler)),
			appendEntry: vi.fn(),
			sendUserMessage: vi.fn(),
			getFlag: vi.fn((name: string) => (name === "goal-continuation" ? true : undefined)),
		} as unknown as ExtensionAPI;
		const created = createGoal();
		const progress = persist(
			{
				action: "progress",
				goalId: "goal-1",
				now: 2,
				progress: { lastSummary: "settled progress" },
			},
			created.state,
		);
		const branch = [customEntry(created.entry)];
		const ctx = {
			sessionManager: { getBranch: vi.fn(() => branch) },
			isIdle: vi.fn(() => true),
			hasPendingMessages: vi.fn(() => false),
			ui: { setStatus: vi.fn() },
		};

		registerGoalRuntime(pi);
		await handlers.get("agent_settled")?.({}, ctx);
		await handlers.get("agent_start")?.({}, ctx);
		await handlers.get("tool_execution_start")?.({ type: "tool_execution_start" }, ctx);
		branch.push(customEntry(progress.entry));

		expect(handlers.has("agent_end")).toBe(false);
		expect((pi as unknown as { appendEntry: ReturnType<typeof vi.fn> }).appendEntry).not.toHaveBeenCalledWith(
			GOAL_CONTINUATION_CUSTOM_TYPE,
			expect.objectContaining({ action: "completed-turn" }),
		);

		await handlers.get("agent_settled")?.({}, ctx);
		await handlers.get("agent_settled")?.({}, ctx);
		const continuationRecords = (
			pi as unknown as { appendEntry: ReturnType<typeof vi.fn> }
		).appendEntry.mock.calls.filter(
			([customType, record]) =>
				customType === GOAL_CONTINUATION_CUSTOM_TYPE &&
				(record as { action?: string }).action === "completed-turn",
		);
		expect(continuationRecords).toHaveLength(1);
		expect(
			(pi as unknown as { sendUserMessage: ReturnType<typeof vi.fn> }).sendUserMessage,
		).toHaveBeenCalledTimes(2);
	});

	it("keeps a queued continuation through typed input and clears queued state on shutdown", async () => {
		const handlers = registerHarness();
		const created = createGoal();
		const ctx = hookContext([customEntry(created.entry)]);

		await handlers.settle(ctx);
		await handlers.get("input")?.({ type: "input", text: "user note", source: "interactive" }, ctx);
		expect(handlers.pi.appendEntry).toHaveBeenLastCalledWith(
			GOAL_CONTINUATION_CUSTOM_TYPE,
			expect.objectContaining({ action: "queued" }),
		);

		await handlers.get("session_shutdown")?.({ reason: "reload" }, ctx);
		expect(handlers.pi.appendEntry).toHaveBeenLastCalledWith(
			GOAL_CONTINUATION_CUSTOM_TYPE,
			expect.objectContaining({ action: "stopped", reason: "stale-goal" }),
		);
		expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("goal-continuation", undefined);
	});
});
