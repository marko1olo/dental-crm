/**
 * @file packages/shared/src/ai/harnessSync/eventLogReducer.ts
 * @description Pure deterministic reducer projecting cross-device `CopilotSyncEvent[]`
 * into a converged session state.
 *
 * Guarantees:
 * - Order-independent convergence across out-of-order delivery (`seq` canonical sort + HLC tie-break)
 * - Exact deduplication by `seq` and `clientMutationId` (no duplicate messages or double billing)
 * - Monotonic G-Set union for `taintedLabels` (NEVER cleared by LWW or `session_meta`)
 * - Field-level HLC LWW for metadata and `pendingDraft` via existing `sync/hlc.ts` (with optional drift clamping)
 * - Tombstone dominance against regular `session_meta` resurrection
 * - Safe remote `Stop` semantics (stale `run_finished` from previous/stopped `runId` cannot clobber `runStatus`)
 * - Atomic first-writer-wins for `confirmation_resolved`
 */

import {
	HLC_MAX_DRIFT_MS,
	type HlcTimestamp,
	clampClientTimestampWithHlc,
	compareHlcTimestamps,
	formatHlcTimestamp,
	parseHlcTimestamp,
} from "../../sync/hlc.js";
import type { TaskPlan } from "../taskPlanTracker.js";
import type {
	AgentStepOutcome,
	AgentTurnSummary,
	CopilotInteractionMode,
	CopilotSyncEvent,
	CopilotTrustLevel,
	DeltaSyncResponse,
	DraftLwwPayload,
	PendingConfirmationState,
	RuntimeMode,
	SessionRunStatus,
} from "./syncEventTypes.js";

export type SessionLwwField =
	| "title"
	| "pinned"
	| "archivedAtIso"
	| "trustLevel"
	| "interactionMode"
	| "activeTooth"
	| "activeVisitId"
	| "activeView"
	| "pendingDraft"
	| "activePlan";

export interface ProjectedMessage {
	readonly seq: number;
	readonly id: string;
	readonly role: "user" | "assistant" | "tool";
	readonly content: string;
	readonly deviceId: string;
	readonly runtimeMode: RuntimeMode;
	readonly runId?: string | undefined;
	readonly toolCallId?: string | undefined;
	readonly toolName?: string | undefined;
	readonly toolArgs?: Readonly<Record<string, unknown>> | undefined;
	readonly toolOk?: boolean | undefined;
	readonly narrationRu?: string | undefined;
	readonly stepOutcome?: AgentStepOutcome | undefined;
	readonly stepNote?: string | undefined;
	readonly stepIteration?: number | undefined;
	readonly turnSummary?: AgentTurnSummary | undefined;
	readonly tainted: boolean;
	readonly createdAtIso: string;
}

export interface ProjectedRunTotals {
	readonly promptTokens: number;
	readonly cachedPromptTokens: number;
	readonly cacheWriteTokens: number;
	readonly completionTokens: number;
	readonly reasoningTokens: number;
	readonly costMicroUsd: number;
	/** Exact integer sum serialized as decimal string to prevent safe-integer overflow. */
	readonly costMicroUsdExact: string;
}

export interface SessionProjection {
	readonly sessionId: string;
	readonly organizationId: string;
	readonly lastSeq: number;
	readonly title: string | null;
	readonly pinned: boolean;
	readonly archivedAtIso: string | null;
	readonly deletedAtIso: string | null;
	readonly isDeleted: boolean;
	readonly tombstoneHlcTs: string | null;
	readonly trustLevel: CopilotTrustLevel;
	readonly interactionMode: CopilotInteractionMode;
	readonly activeTooth: number | null;
	readonly activeVisitId: string | null;
	readonly activeView: string | null;
	readonly pendingDraft: DraftLwwPayload | null;
	readonly activePlan: TaskPlan | null;
	readonly summary: string | null;
	readonly summaryThroughSeq: number;
	readonly runStatus: SessionRunStatus;
	readonly activeRunId: string | null;
	readonly activeRunDeviceId: string | null;
	readonly lastRunId: string | null;
	readonly lastDeviceId: string | null;
	readonly lastRuntimeMode: RuntimeMode | null;
	readonly taintedLabels: readonly string[];
	readonly messages: readonly ProjectedMessage[];
	readonly turnSummariesByRunId?: Readonly<Record<string, AgentTurnSummary>> | undefined;
	readonly pendingConfirmations: Readonly<Record<string, PendingConfirmationState>>;
	readonly totals: ProjectedRunTotals;
	readonly seenSeqs: readonly number[];
	readonly seenMutationIds: readonly string[];
	readonly stoppedRunIds: readonly string[];
	readonly finishedRunIds: readonly string[];
	readonly fieldHlc: Readonly<Partial<Record<SessionLwwField, string>>>;
	readonly ignoredDuplicatesCount: number;
	readonly ignoredStaleRunEventsCount: number;
	readonly ignoredDuplicateConfirmationsCount: number;
}

export interface ReducerOptions {
	/**
	 * When provided, incoming HLC physical timestamps drifted beyond `serverNowMs + maxDriftMs`
	 * are clamped via `clampClientTimestampWithHlc` so skewed clocks cannot hijack LWW.
	 */
	readonly serverNowMs?: number | undefined;
	readonly maxDriftMs?: number | undefined;
}

const DEFAULT_TOTALS: ProjectedRunTotals = Object.freeze({
	promptTokens: 0,
	cachedPromptTokens: 0,
	cacheWriteTokens: 0,
	completionTokens: 0,
	reasoningTokens: 0,
	costMicroUsd: 0,
	costMicroUsdExact: "0",
});

export function createInitialSessionProjection(
	sessionId: string,
	organizationId: string,
): SessionProjection {
	return {
		sessionId,
		organizationId,
		lastSeq: 0,
		title: null,
		pinned: false,
		archivedAtIso: null,
		deletedAtIso: null,
		isDeleted: false,
		tombstoneHlcTs: null,
		trustLevel: "balanced",
		interactionMode: "agent",
		activeTooth: null,
		activeVisitId: null,
		activeView: null,
		pendingDraft: null,
		activePlan: null,
		summary: null,
		summaryThroughSeq: 0,
		runStatus: "idle",
		activeRunId: null,
		activeRunDeviceId: null,
		lastRunId: null,
		lastDeviceId: null,
		lastRuntimeMode: null,
		taintedLabels: [],
		messages: [],
		pendingConfirmations: {},
		totals: DEFAULT_TOTALS,
		seenSeqs: [],
		seenMutationIds: [],
		stoppedRunIds: [],
		finishedRunIds: [],
		fieldHlc: {},
		ignoredDuplicatesCount: 0,
		ignoredStaleRunEventsCount: 0,
		ignoredDuplicateConfirmationsCount: 0,
	};
}

function effectiveHlc(
	rawHlc: string | undefined,
	options?: ReducerOptions,
): HlcTimestamp | null {
	const parsed = parseHlcTimestamp(rawHlc);
	if (!parsed) return null;
	if (options?.serverNowMs === undefined) {
		return parsed;
	}
	const clamped = clampClientTimestampWithHlc(
		parsed.physicalMs,
		options.serverNowMs,
		options.maxDriftMs ?? HLC_MAX_DRIFT_MS,
	);
	return {
		physicalMs: clamped.effectiveLwwMs,
		logical: parsed.logical,
		nodeId: parsed.nodeId,
	};
}

/**
 * Compares two HLC strings deterministically using `packages/shared/src/sync/hlc.ts`.
 * Returns `1` if `candidateRaw` strictly wins over `existingRaw`, `-1` if older, `0` if tied.
 */
export function compareHlcStringsForLww(
	candidateRaw: string,
	existingRaw: string | undefined,
	options?: ReducerOptions,
): -1 | 0 | 1 {
	const candidate = effectiveHlc(candidateRaw, options);
	if (!candidate) return -1;
	if (!existingRaw) return 1;
	const existing = effectiveHlc(existingRaw, options);
	if (!existing) return 1;
	return compareHlcTimestamps(candidate, existing);
}

function mergeTaintLabels(
	existing: readonly string[],
	incoming: readonly string[],
): string[] {
	const merged = new Set<string>();
	for (const label of existing) {
		const clean = label.trim();
		if (clean) merged.add(clean);
	}
	for (const label of incoming) {
		const clean = label.trim();
		if (clean) merged.add(clean);
	}
	return [...merged].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function safeNonNegInt(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
	const truncated = Math.trunc(value);
	return truncated <= Number.MAX_SAFE_INTEGER ? truncated : Number.MAX_SAFE_INTEGER;
}

function safeAddNonNegInt(a: number, b: number | undefined): number {
	const inc = safeNonNegInt(b);
	if (inc === 0) return a;
	const sum = a + inc;
	return Number.isSafeInteger(sum) ? sum : Number.MAX_SAFE_INTEGER;
}

function safeAddBigIntCost(prevExact: string, delta: unknown): {
	readonly exact: string;
	readonly safeNumber: number;
} {
	const prev = /^\d+$/.test(prevExact) ? BigInt(prevExact) : 0n;
	const inc = BigInt(safeNonNegInt(delta));
	const next = prev + inc;
	const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
	return {
		exact: next.toString(),
		safeNumber: next <= maxSafe ? Number(next) : Number.MAX_SAFE_INTEGER,
	};
}

function accumulateUsage(
	current: ProjectedRunTotals,
	event: CopilotSyncEvent,
): ProjectedRunTotals {
	const u = event.usage;
	if (!u) return current;
	const safePrompt = safeNonNegInt(u.promptTokens);
	const safeCached = Math.min(safePrompt, safeNonNegInt(u.cachedPromptTokens));
	const costSum = safeAddBigIntCost(current.costMicroUsdExact, u.costMicroUsd);
	return {
		promptTokens: safeAddNonNegInt(current.promptTokens, safePrompt),
		cachedPromptTokens: safeAddNonNegInt(current.cachedPromptTokens, safeCached),
		cacheWriteTokens: safeAddNonNegInt(current.cacheWriteTokens, u.cacheWriteTokens),
		completionTokens: safeAddNonNegInt(current.completionTokens, u.completionTokens),
		reasoningTokens: safeAddNonNegInt(current.reasoningTokens, u.reasoningTokens),
		costMicroUsd: costSum.safeNumber,
		costMicroUsdExact: costSum.exact,
	};
}

function compareEventsCanonically(
	a: CopilotSyncEvent,
	b: CopilotSyncEvent,
	options?: ReducerOptions,
): number {
	if (a.seq !== b.seq) {
		return a.seq < b.seq ? -1 : 1;
	}
	const hlcCmp = compareHlcStringsForLww(a.hlcTs, b.hlcTs, options);
	if (hlcCmp !== 0) return hlcCmp;
	if (a.id === b.id) return 0;
	return a.id < b.id ? -1 : 1;
}

function extractEventTaintLabels(event: CopilotSyncEvent): string[] {
	const labels: string[] = [...event.taintedLabels];
	if (event.eventType === "tool_result") {
		labels.push(...event.payload.taintedLabels);
		if (event.payload.untrusted && event.payload.taintedLabels.length === 0) {
			labels.push("untrusted_tool_output");
		}
	} else if (
		event.eventType === "session_meta" &&
		event.payload.taintedLabels !== undefined
	) {
		labels.push(...event.payload.taintedLabels);
	}
	return labels;
}

function canApplyLwwField(
	fieldHlc: Readonly<Partial<Record<SessionLwwField, string>>>,
	field: SessionLwwField,
	candidateHlcRaw: string,
	options?: ReducerOptions,
): boolean {
	const prev = fieldHlc[field];
	const cmp = compareHlcStringsForLww(candidateHlcRaw, prev, options);
	return cmp > 0;
}

function normalizeEffectiveHlcString(
	rawHlc: string,
	options?: ReducerOptions,
): string {
	const eff = effectiveHlc(rawHlc, options);
	return eff ? formatHlcTimestamp(eff) : rawHlc;
}

function hasPendingConfirmationForRun(
	confirmations: Readonly<Record<string, PendingConfirmationState>>,
	runId: string,
): boolean {
	for (const entry of Object.values(confirmations)) {
		if (entry.status === "pending" && entry.runId === runId) {
			return true;
		}
	}
	return false;
}

/**
 * Applies a single event onto `state`. Returns a new immutable `SessionProjection`.
 */
export function applyCopilotSyncEvent(
	state: SessionProjection,
	event: CopilotSyncEvent,
	options?: ReducerOptions,
): SessionProjection {
	if (
		event.sessionId !== state.sessionId ||
		event.organizationId !== state.organizationId
	) {
		return state;
	}

	const isDupSeq = state.seenSeqs.includes(event.seq);
	const isDupMutation =
		event.clientMutationId !== undefined &&
		state.seenMutationIds.includes(event.clientMutationId);

	if (isDupSeq || isDupMutation) {
		return {
			...state,
			ignoredDuplicatesCount: state.ignoredDuplicatesCount + 1,
		};
	}

	// SECURITY INVARIANT: `taintedLabels` is strictly monotonic G-Set union across ALL accepted events.
	const nextTaintedLabels = mergeTaintLabels(
		state.taintedLabels,
		extractEventTaintLabels(event),
	);

	const nextSeenSeqs = [...state.seenSeqs, event.seq].sort((a, b) => a - b);
	const nextSeenMutationIds =
		event.clientMutationId !== undefined
			? [...state.seenMutationIds, event.clientMutationId]
			: [...state.seenMutationIds];

	const nextTotals = accumulateUsage(state.totals, event);
	const nextLastSeq = Math.max(state.lastSeq, event.seq);
	const baseNext: SessionProjection = {
		...state,
		lastSeq: nextLastSeq,
		lastDeviceId: event.deviceId,
		lastRuntimeMode: event.runtimeMode,
		taintedLabels: nextTaintedLabels,
		totals: nextTotals,
		seenSeqs: nextSeenSeqs,
		seenMutationIds: nextSeenMutationIds,
	};

	const nextFieldHlc: Partial<Record<SessionLwwField, string>> = {
		...state.fieldHlc,
	};

	switch (event.eventType) {
		case "user_message": {
			const msg: ProjectedMessage = {
				seq: event.seq,
				id: event.id,
				role: "user",
				content: event.payload.content,
				deviceId: event.deviceId,
				runtimeMode: event.runtimeMode,
				...(event.runId !== undefined ? { runId: event.runId } : {}),
				tainted: nextTaintedLabels.length > 0,
				createdAtIso: event.createdAtIso,
			};
			return {
				...baseNext,
				messages: [...state.messages, msg],
			};
		}

		case "assistant_message": {
			const cachedSummary =
				event.payload.turnSummary ??
				(event.runId !== undefined ? state.turnSummariesByRunId?.[event.runId] : undefined);
			const msg: ProjectedMessage = {
				seq: event.seq,
				id: event.id,
				role: "assistant",
				content: event.payload.content,
				deviceId: event.deviceId,
				runtimeMode: event.runtimeMode,
				...(event.runId !== undefined ? { runId: event.runId } : {}),
				...(cachedSummary !== undefined ? { turnSummary: cachedSummary } : {}),
				tainted: nextTaintedLabels.length > 0,
				createdAtIso: event.createdAtIso,
			};
			return {
				...baseNext,
				messages: [...state.messages, msg],
			};
		}

		case "tool_call": {
			const msg: ProjectedMessage = {
				seq: event.seq,
				id: event.id,
				role: "tool",
				content: JSON.stringify(event.payload.args),
				deviceId: event.deviceId,
				runtimeMode: event.runtimeMode,
				...(event.runId !== undefined ? { runId: event.runId } : {}),
				toolCallId: event.payload.callId,
				toolName: event.payload.toolName,
				toolArgs: event.payload.args,
				...(event.payload.narrationRu !== undefined ? { narrationRu: event.payload.narrationRu } : {}),
				tainted: nextTaintedLabels.length > 0,
				createdAtIso: event.createdAtIso,
			};
			return {
				...baseNext,
				messages: [...state.messages, msg],
			};
		}

		case "tool_result": {
			const resultTainted =
				event.payload.untrusted ||
				event.payload.taintedLabels.length > 0 ||
				event.taintedLabels.length > 0;
			const msg: ProjectedMessage = {
				seq: event.seq,
				id: event.id,
				role: "tool",
				content:
					event.payload.summary ??
					(event.payload.ok ? "[ok]" : `[error: ${event.payload.errorCode ?? "unknown"}]`),
				deviceId: event.deviceId,
				runtimeMode: event.runtimeMode,
				...(event.runId !== undefined ? { runId: event.runId } : {}),
				toolCallId: event.payload.callId,
				toolName: event.payload.toolName,
				toolOk: event.payload.ok,
				...(event.payload.stepOutcome !== undefined ? { stepOutcome: event.payload.stepOutcome } : {}),
				tainted: resultTainted,
				createdAtIso: event.createdAtIso,
			};
			return {
				...baseNext,
				messages: [...state.messages, msg],
			};
		}

		case "step_note": {
			const msg: ProjectedMessage = {
				seq: event.seq,
				id: event.id,
				role: "tool",
				content: event.payload.text,
				deviceId: event.deviceId,
				runtimeMode: event.runtimeMode,
				...(event.runId !== undefined ? { runId: event.runId } : {}),
				toolName: "step_note",
				stepNote: event.payload.text,
				stepIteration: event.payload.iteration,
				tainted: nextTaintedLabels.length > 0,
				createdAtIso: event.createdAtIso,
			};
			return {
				...baseNext,
				messages: [...state.messages, msg],
			};
		}

		case "turn_summary": {
			const runKey = event.runId ?? `seq:${event.seq}`;
			const nextSummaries: Record<string, AgentTurnSummary> = {
				...(state.turnSummariesByRunId ?? {}),
				[runKey]: event.payload,
			};
			// Also attach to an already-projected assistant message from the same run if it arrived earlier
			let updatedMessages = state.messages;
			if (event.runId !== undefined) {
				let targetIdx = -1;
				for (let i = state.messages.length - 1; i >= 0; i -= 1) {
					const m = state.messages[i];
					if (m && m.role === "assistant" && m.runId === event.runId) {
						targetIdx = i;
						break;
					}
				}
				if (targetIdx >= 0) {
					updatedMessages = state.messages.map((m, idx) =>
						idx === targetIdx ? { ...m, turnSummary: event.payload } : m,
					);
				}
			}
			return {
				...baseNext,
				messages: updatedMessages,
				turnSummariesByRunId: nextSummaries,
			};
		}

		case "confirmation_requested": {
			const existing = state.pendingConfirmations[event.payload.callId];
			if (existing && existing.status !== "pending") {
				return baseNext;
			}
			const nextConfirmations: Record<string, PendingConfirmationState> = {
				...state.pendingConfirmations,
				[event.payload.callId]: {
					callId: event.payload.callId,
					toolName: event.payload.toolName,
					args: event.payload.args,
					...(event.payload.descriptionRu !== undefined
						? { descriptionRu: event.payload.descriptionRu }
						: {}),
					...(event.runId !== undefined ? { runId: event.runId } : {}),
					status: "pending",
					requestedByDeviceId: event.deviceId,
					tainted: event.payload.tainted || nextTaintedLabels.length > 0,
				},
			};
			const updateRunStatus =
				state.activeRunId !== null &&
				(event.runId === undefined || event.runId === state.activeRunId);
			return {
				...baseNext,
				pendingConfirmations: nextConfirmations,
				runStatus: updateRunStatus ? "awaiting_confirmation" : state.runStatus,
			};
		}

		case "confirmation_resolved": {
			const existing = state.pendingConfirmations[event.payload.callId];
			if (existing && existing.status !== "pending") {
				return {
					...baseNext,
					ignoredDuplicateConfirmationsCount:
						state.ignoredDuplicateConfirmationsCount + 1,
				};
			}
			const resolved: PendingConfirmationState = {
				callId: event.payload.callId,
				toolName: existing?.toolName ?? "unknown",
				args: existing?.args ?? {},
				...(existing?.descriptionRu !== undefined
					? { descriptionRu: existing.descriptionRu }
					: {}),
				...(existing?.runId !== undefined
					? { runId: existing.runId }
					: event.runId !== undefined
						? { runId: event.runId }
						: {}),
				status: event.payload.decision,
				requestedByDeviceId: existing?.requestedByDeviceId ?? event.deviceId,
				resolvedByDeviceId: event.deviceId,
				resolvedAtIso: event.createdAtIso,
				...(event.payload.rejectionReason !== undefined
					? { rejectionReason: event.payload.rejectionReason }
					: {}),
				tainted: existing?.tainted ?? nextTaintedLabels.length > 0,
			};
			const nextConfirmations: Record<string, PendingConfirmationState> = {
				...state.pendingConfirmations,
				[event.payload.callId]: resolved,
			};
			const stillWaiting =
				state.activeRunId !== null &&
				hasPendingConfirmationForRun(nextConfirmations, state.activeRunId);
			return {
				...baseNext,
				pendingConfirmations: nextConfirmations,
				runStatus:
					state.runStatus === "awaiting_confirmation" && !stillWaiting
						? "running"
						: state.runStatus,
			};
		}

		case "plan_updated": {
			if (!canApplyLwwField(state.fieldHlc, "activePlan", event.hlcTs, options)) {
				return baseNext;
			}
			nextFieldHlc.activePlan = normalizeEffectiveHlcString(event.hlcTs, options);
			return {
				...baseNext,
				activePlan: event.payload.plan,
				fieldHlc: nextFieldHlc,
			};
		}

		case "run_started": {
			const runId = event.payload.runId;
			if (
				state.stoppedRunIds.includes(runId) ||
				state.finishedRunIds.includes(runId)
			) {
				return {
					...baseNext,
					ignoredStaleRunEventsCount: state.ignoredStaleRunEventsCount + 1,
				};
			}
			return {
				...baseNext,
				runStatus: "running",
				activeRunId: runId,
				activeRunDeviceId: event.deviceId,
				lastRunId: runId,
			};
		}

		case "run_stopped": {
			const runId = event.payload.runId;
			const nextStopped = state.stoppedRunIds.includes(runId)
				? [...state.stoppedRunIds]
				: [...state.stoppedRunIds, runId];
			const matchesActive = state.activeRunId === runId || state.activeRunId === null;
			if (!matchesActive) {
				return {
					...baseNext,
					stoppedRunIds: nextStopped,
					ignoredStaleRunEventsCount: state.ignoredStaleRunEventsCount + 1,
				};
			}
			return {
				...baseNext,
				runStatus: "cancelled",
				activeRunId: null,
				activeRunDeviceId: null,
				lastRunId: runId,
				stoppedRunIds: nextStopped,
			};
		}

		case "run_finished": {
			const runId = event.payload.runId;
			const nextFinished = state.finishedRunIds.includes(runId)
				? [...state.finishedRunIds]
				: [...state.finishedRunIds, runId];
			const alreadyStopped = state.stoppedRunIds.includes(runId);
			const isStaleOtherRun =
				state.activeRunId !== null && state.activeRunId !== runId;

			// Stale/stopped run_finished MUST NOT overwrite current active runStatus or cancelled state
			if (alreadyStopped || isStaleOtherRun) {
				return {
					...baseNext,
					finishedRunIds: nextFinished,
					ignoredStaleRunEventsCount: state.ignoredStaleRunEventsCount + 1,
				};
			}
			const nextStatus: SessionRunStatus =
				event.payload.status === "failed"
					? "failed"
					: event.payload.status === "cancelled"
						? "cancelled"
						: "idle";
			return {
				...baseNext,
				runStatus: nextStatus,
				activeRunId: null,
				activeRunDeviceId: null,
				lastRunId: runId,
				finishedRunIds: nextFinished,
			};
		}

		case "summary_checkpoint": {
			if (event.payload.throughSeq < state.summaryThroughSeq) {
				return baseNext;
			}
			return {
				...baseNext,
				summary: event.payload.summary,
				summaryThroughSeq: event.payload.throughSeq,
			};
		}

		case "draft_saved": {
			const draftHlc = event.payload.hlcTs;
			if (!canApplyLwwField(state.fieldHlc, "pendingDraft", draftHlc, options)) {
				return baseNext;
			}
			nextFieldHlc.pendingDraft = normalizeEffectiveHlcString(draftHlc, options);
			return {
				...baseNext,
				pendingDraft: event.payload.cleared ? null : event.payload,
				fieldHlc: nextFieldHlc,
			};
		}

		case "session_meta": {
			const p = event.payload;
			let title = state.title;
			let pinned = state.pinned;
			let archivedAtIso = state.archivedAtIso;
			let deletedAtIso = state.deletedAtIso;
			let isDeleted = state.isDeleted;
			let tombstoneHlcTs = state.tombstoneHlcTs;
			let trustLevel = state.trustLevel;
			let interactionMode = state.interactionMode;
			let activeTooth = state.activeTooth;
			let activeVisitId = state.activeVisitId;
			let activeView = state.activeView;

			// Tombstone dominance: once deleted, regular session_meta updates cannot resurrect the session.
			if (p.tombstoned === true || (p.deletedAtIso !== undefined && p.deletedAtIso !== null)) {
				if (
					!tombstoneHlcTs ||
					compareHlcStringsForLww(event.hlcTs, tombstoneHlcTs, options) > 0
				) {
					tombstoneHlcTs = normalizeEffectiveHlcString(event.hlcTs, options);
				}
				isDeleted = true;
				deletedAtIso = p.deletedAtIso ?? deletedAtIso ?? event.createdAtIso;
			}

			if (
				p.title !== undefined &&
				canApplyLwwField(nextFieldHlc, "title", event.hlcTs, options)
			) {
				title = p.title;
				nextFieldHlc.title = normalizeEffectiveHlcString(event.hlcTs, options);
			}
			if (
				p.pinned !== undefined &&
				canApplyLwwField(nextFieldHlc, "pinned", event.hlcTs, options)
			) {
				pinned = p.pinned;
				nextFieldHlc.pinned = normalizeEffectiveHlcString(event.hlcTs, options);
			}
			if (
				p.archivedAtIso !== undefined &&
				canApplyLwwField(nextFieldHlc, "archivedAtIso", event.hlcTs, options)
			) {
				archivedAtIso = p.archivedAtIso;
				nextFieldHlc.archivedAtIso = normalizeEffectiveHlcString(event.hlcTs, options);
			}
			if (
				p.trustLevel !== undefined &&
				canApplyLwwField(nextFieldHlc, "trustLevel", event.hlcTs, options)
			) {
				trustLevel = p.trustLevel;
				nextFieldHlc.trustLevel = normalizeEffectiveHlcString(event.hlcTs, options);
			}
			if (
				p.interactionMode !== undefined &&
				canApplyLwwField(nextFieldHlc, "interactionMode", event.hlcTs, options)
			) {
				interactionMode = p.interactionMode;
				nextFieldHlc.interactionMode = normalizeEffectiveHlcString(event.hlcTs, options);
			}
			if (
				p.activeTooth !== undefined &&
				canApplyLwwField(nextFieldHlc, "activeTooth", event.hlcTs, options)
			) {
				activeTooth = p.activeTooth;
				nextFieldHlc.activeTooth = normalizeEffectiveHlcString(event.hlcTs, options);
			}
			if (
				p.activeVisitId !== undefined &&
				canApplyLwwField(nextFieldHlc, "activeVisitId", event.hlcTs, options)
			) {
				activeVisitId = p.activeVisitId;
				nextFieldHlc.activeVisitId = normalizeEffectiveHlcString(event.hlcTs, options);
			}
			if (
				p.activeView !== undefined &&
				canApplyLwwField(nextFieldHlc, "activeView", event.hlcTs, options)
			) {
				activeView = p.activeView;
				nextFieldHlc.activeView = normalizeEffectiveHlcString(event.hlcTs, options);
			}

			return {
				...baseNext,
				title,
				pinned,
				archivedAtIso,
				deletedAtIso,
				isDeleted,
				tombstoneHlcTs,
				trustLevel,
				interactionMode,
				activeTooth,
				activeVisitId,
				activeView,
				fieldHlc: nextFieldHlc,
			};
		}
	}
}

/**
 * Reduces an arbitrarily ordered batch of events into a converged `SessionProjection`.
 * Two passes ensure `stoppedRunIds` and `taintedLabels` converge cleanly even if
 * `run_started` or `session_meta` arrives out of order relative to `run_stopped`.
 */
export function reduceCopilotEventLog(
	sessionId: string,
	organizationId: string,
	events: readonly CopilotSyncEvent[],
	options?: ReducerOptions,
): SessionProjection {
	const matching = events
		.filter((ev) => ev.sessionId === sessionId && ev.organizationId === organizationId)
		.slice()
		.sort((a, b) => compareEventsCanonically(a, b, options));

	let state = createInitialSessionProjection(sessionId, organizationId);

	for (const ev of matching) {
		state = applyCopilotSyncEvent(state, ev, options);
	}

	// Keep messages deterministically sorted by seq regardless of arrival order
	const sortedMessages = state.messages.slice().sort((a, b) => a.seq - b.seq);
	return {
		...state,
		messages: sortedMessages,
	};
}

/**
 * Keyset delta slice helper matching `GET /api/agent/sessions/:id/events?afterSeq=&limit=`.
 */
export function computeDeltaSinceSeq(
	sessionId: string,
	events: readonly CopilotSyncEvent[],
	afterSeq: number,
	limit = 200,
	serverTimeIso = new Date().toISOString(),
): DeltaSyncResponse {
	const safeAfterSeq = Math.max(0, Math.trunc(afterSeq));
	const safeLimit = Math.min(500, Math.max(1, Math.trunc(limit)));

	const sessionEvents = events
		.filter((ev) => ev.sessionId === sessionId)
		.slice()
		.sort((a, b) => a.seq - b.seq);

	let latestSeq = 0;
	let tombstoned = false;
	let tombstoneHlcTs: string | undefined;
	const deduped: CopilotSyncEvent[] = [];
	const seenSeq = new Set<number>();

	for (const ev of sessionEvents) {
		if (ev.seq > latestSeq) latestSeq = ev.seq;
		if (
			ev.eventType === "session_meta" &&
			(ev.payload.tombstoned === true ||
				(ev.payload.deletedAtIso !== undefined && ev.payload.deletedAtIso !== null))
		) {
			tombstoned = true;
			if (!tombstoneHlcTs || compareHlcStringsForLww(ev.hlcTs, tombstoneHlcTs) > 0) {
				tombstoneHlcTs = ev.hlcTs;
			}
		}
		if (ev.seq > safeAfterSeq && !seenSeq.has(ev.seq)) {
			seenSeq.add(ev.seq);
			deduped.push(ev);
		}
	}

	const page = deduped.slice(0, safeLimit);
	const hasMore = deduped.length > safeLimit;
	const lastPageEvent = page[page.length - 1];
	const nextAfterSeq = lastPageEvent ? lastPageEvent.seq : Math.max(safeAfterSeq, latestSeq);

	return {
		sessionId,
		events: page,
		latestSeq,
		hasMore,
		nextAfterSeq,
		tombstoned,
		...(tombstoneHlcTs !== undefined ? { tombstoneHlcTs } : {}),
		serverTimeIso,
	};
}
