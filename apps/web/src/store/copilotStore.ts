/**
 * @file copilotStore.ts
 * @description SSOT Zustand store for DENTE AI Copilot: Settings, Trust Levels,
 * Dialog History & Threads, Long-term Clinical Memory, Tool Execution Logs & Diffs,
 * and cross-device live sync / offline outbox integration (08S-SYNC).
 */

import { create } from "zustand";
import { logger } from "../utils/logger";
import { showToast } from "../components/GlobalToast";
import {
	safeLocalStorageGetJson,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
	safeLocalStorageSetJson,
} from "../lib/safeLocalStorage";
import { buildOrgScopedStorageKey, resolveActiveOfflineOrgScope } from "../lib/orgScope";
import { emitClinicEvent } from "../lib/clinicEventBus";
import { useAppStore } from "./appStore";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { hasClinicalAuthToken } from "../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../lib/demoMode";
import {
	executeRemoteAgentAction, fetchRemoteMessagesWithStatus, fetchRemoteSessionByIdWithStatus, fetchRemoteSessions, fetchRemoteMemoryFacts,
	fetchRemoteSettings, saveRemoteSettings, generateSessionUuid, isSessionUuid, stopRemoteCopilotRun,
} from "./copilotSessionApi";
import { normalizeLegacyRuntimeMode, type SessionProjection } from "@dental/shared";
import {
	type CopilotLiveStep,
	resolveToolHumanLabel,
} from "../components/copilot/copilotToolHumanLabels";
import {
	CopilotCrossDeviceSyncEngine,
	dispatchOrQueueCopilotMutation,
	flushPendingCopilotOutbox,
	getCopilotDeviceId,
	nextCopilotHlcTs,
} from "../services/sync/copilotCrossDeviceSync";
import {
	buildRemoteSettingsPayload,
	DEFAULT_SETTINGS,
	detectRuntimeEnvironment,
	getInitialCopilotState,
	sanitizeSettingsForLocalStorage,
} from "./copilotStoreDefaults";

export { DEFAULT_SETTINGS, detectRuntimeEnvironment, getInitialCopilotState, sanitizeSettingsForLocalStorage };

const COPILOT_THREADS_STORAGE_KEY = "dente_copilot_threads";
const COPILOT_THREAD_MESSAGES_STORAGE_KEY = "dente_copilot_thread_messages";
const COPILOT_MEMORY_STORAGE_KEY = "dente_copilot_memory";
const COPILOT_SETTINGS_STORAGE_KEY = "dente_copilot_settings";
const MAX_COPILOT_THREADS_LOCAL = 50;

export function resolveCopilotThreadsStorageKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey(COPILOT_THREADS_STORAGE_KEY, explicitOrgId);
}

export function resolveCopilotThreadMessagesStorageKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey(COPILOT_THREAD_MESSAGES_STORAGE_KEY, explicitOrgId);
}

export function resolveCopilotMemoryStorageKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey(COPILOT_MEMORY_STORAGE_KEY, explicitOrgId);
}

export function resolveCopilotSettingsStorageKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey(COPILOT_SETTINGS_STORAGE_KEY, explicitOrgId);
}

export function clearLegacyUnscopedCopilotStorage(): void {
	safeLocalStorageRemoveItem(COPILOT_THREADS_STORAGE_KEY);
	safeLocalStorageRemoveItem(COPILOT_THREAD_MESSAGES_STORAGE_KEY);
	safeLocalStorageRemoveItem(COPILOT_MEMORY_STORAGE_KEY);
	safeLocalStorageRemoveItem(COPILOT_SETTINGS_STORAGE_KEY);
	safeLocalStorageRemoveItem("dente_copilot_draft_text");
}

function readOrgScopedCopilotSettings(explicitOrgId?: string | null): Partial<CopilotSettings> {
	return safeLocalStorageGetJson(resolveCopilotSettingsStorageKey(explicitOrgId), DEFAULT_SETTINGS) || {};
}

function readOrgScopedCopilotThreads(explicitOrgId?: string | null): CopilotThread[] {
	const fallback = isDemoShowcaseMode() ? getInitialCopilotState().threads : [];
	return safeLocalStorageGetJson(resolveCopilotThreadsStorageKey(explicitOrgId), fallback) || [];
}

function readOrgScopedCopilotThreadMessages(explicitOrgId?: string | null): Record<string, CopilotMessage[]> {
	return safeLocalStorageGetJson(resolveCopilotThreadMessagesStorageKey(explicitOrgId), {}) || {};
}

function readOrgScopedCopilotMemory(explicitOrgId?: string | null): AiMemoryFact[] {
	const fallback = isDemoShowcaseMode() ? getInitialCopilotState().memoryFacts : [];
	return safeLocalStorageGetJson(resolveCopilotMemoryStorageKey(explicitOrgId), fallback) || [];
}

export function reloadCopilotStateForActiveOrg(explicitOrgId?: string | null): void {
	copilotAuthEpoch += 1;
	crossDeviceSyncEngine?.stop();
	const orgId = resolveActiveOfflineOrgScope(explicitOrgId);
	const threads = readOrgScopedCopilotThreads(orgId);
	const threadMessages = readOrgScopedCopilotThreadMessages(orgId);
	const memoryFacts = readOrgScopedCopilotMemory(orgId);
	const settings = {
		...DEFAULT_SETTINGS,
		...sanitizeSettingsForLocalStorage({
			...DEFAULT_SETTINGS,
			...readOrgScopedCopilotSettings(orgId),
		}),
		runtimeMode: detectRuntimeEnvironment(),
	};
	useCopilotStore.setState({
		settings,
		memoryFacts,
		threads,
		activeThreadId: threads[0]?.id || "",
		threadMessages,
		threadSearchQuery: "",
		activeDiff: null,
		undoBatches: [],
		unconfirmedDraft: null,
		focusedEntity: null,
		pendingLaunchPrompt: null,
	});
}

export function capCopilotThreads(
	threads: readonly CopilotThread[],
	maxUnpinned = MAX_COPILOT_THREADS_LOCAL,
	preserveThreadIds: readonly string[] = [],
): CopilotThread[] {
	const safeMax = Math.max(0, Math.floor(maxUnpinned));
	const preserveSet = new Set(preserveThreadIds.filter(Boolean));
	const preserved: CopilotThread[] = [];
	const unpinned: CopilotThread[] = [];
	for (const thread of threads) {
		if (thread.pinned || preserveSet.has(thread.id)) {
			preserved.push(thread);
		} else {
			unpinned.push(thread);
		}
	}
	return [...preserved, ...unpinned.slice(0, safeMax)];
}

export function pruneCopilotThreadMessagesByThreads(
	threadMessages: Record<string, CopilotMessage[]>,
	keptThreads: readonly CopilotThread[],
	preserveThreadIds: readonly string[] = [],
): Record<string, CopilotMessage[]> {
	const allowedIds = new Set<string>();
	for (const t of keptThreads) allowedIds.add(t.id);
	for (const id of preserveThreadIds) {
		if (id) allowedIds.add(id);
	}
	const pruned: Record<string, CopilotMessage[]> = {};
	for (const [threadId, msgs] of Object.entries(threadMessages)) {
		if (allowedIds.has(threadId)) {
			pruned[threadId] = msgs;
		}
	}
	return pruned;
}

export function saveCopilotThreadMessagesCapped(
	threadMessages: Record<string, CopilotMessage[]>,
	keptThreads: readonly CopilotThread[],
	options?: {
		readonly immediate?: boolean | undefined;
		readonly preserveThreadIds?: readonly string[] | undefined;
	},
): Record<string, CopilotMessage[]> {
	const immediate = options?.immediate ?? false;
	const preserveThreadIds = options?.preserveThreadIds ?? [];
	const preserveSet = new Set(preserveThreadIds.filter(Boolean));
	const pinnedSet = new Set(keptThreads.filter((t) => t.pinned).map((t) => t.id));
	const pruned = pruneCopilotThreadMessagesByThreads(threadMessages, keptThreads, preserveThreadIds);
	const storageKey = resolveCopilotThreadMessagesStorageKey();
	if (safeLocalStorageSetJson(storageKey, pruned, immediate)) {
		return pruned;
	}

	const dropOrder = [...keptThreads]
		.reverse()
		.map((t) => t.id)
		.filter((id) => !pinnedSet.has(id) && !preserveSet.has(id) && id in pruned);
	const working: Record<string, CopilotMessage[]> = { ...pruned };
	for (const id of dropOrder) {
		delete working[id];
		if (safeLocalStorageSetJson(storageKey, working, immediate)) {
			logger.warn("[copilotStore] Storage quota reached saving copilot thread messages, trimmed oldest unpinned histories");
			return working;
		}
	}
	if (dropOrder.length === 0) {
		const pinnedOrActive: Record<string, CopilotMessage[]> = {};
		for (const [id, msgs] of Object.entries(working)) {
			if (pinnedSet.has(id) || preserveSet.has(id)) {
				pinnedOrActive[id] = msgs;
			}
		}
		if (safeLocalStorageSetJson(storageKey, pinnedOrActive, immediate)) {
			logger.warn("[copilotStore] Storage quota reached saving copilot thread messages, kept pinned/active histories only", {
				count: Object.keys(pinnedOrActive).length,
			});
			return pinnedOrActive;
		}
	}
	logger.warn("[copilotStore] Failed persisting copilot thread messages (storage unavailable/full); keeping in-memory histories", {
		count: Object.keys(pruned).length,
	});
	return pruned;
}

export function saveCopilotThreadsCapped(
	threads: readonly CopilotThread[],
	options?: {
		readonly immediate?: boolean | undefined;
		readonly maxUnpinned?: number | undefined;
		readonly preserveThreadIds?: readonly string[] | undefined;
	},
): CopilotThread[] {
	const immediate = options?.immediate ?? false;
	const maxUnpinned = options?.maxUnpinned ?? MAX_COPILOT_THREADS_LOCAL;
	const preserveThreadIds = options?.preserveThreadIds ?? [];
	const preserveSet = new Set(preserveThreadIds.filter(Boolean));
	const nextThreads = capCopilotThreads(threads, maxUnpinned, preserveThreadIds);
	const storageKey = resolveCopilotThreadsStorageKey();
	if (safeLocalStorageSetJson(storageKey, nextThreads, immediate)) {
		return nextThreads;
	}

	// Trim in-memory list ONLY when persistence succeeds with a smaller snapshot;
	// if storage is unavailable/blocked, preserve all in-memory threads for the session.
	const protectedThreads = nextThreads.filter((t) => t.pinned || preserveSet.has(t.id));
	let unpinned = nextThreads.filter((t) => !t.pinned && !preserveSet.has(t.id));
	let triedProtectedOnly = unpinned.length === 0;
	while (unpinned.length > 0) {
		unpinned = unpinned.slice(0, Math.floor(unpinned.length / 2));
		if (unpinned.length === 0) triedProtectedOnly = true;
		const candidate = [...protectedThreads, ...unpinned];
		if (safeLocalStorageSetJson(storageKey, candidate, immediate)) {
			logger.warn("[copilotStore] Storage quota reached saving copilot threads, trimmed unpinned threads", {
				before: nextThreads.length,
				after: candidate.length,
			});
			return candidate;
		}
	}
	if (!triedProtectedOnly && safeLocalStorageSetJson(storageKey, protectedThreads, immediate)) {
		logger.warn("[copilotStore] Storage quota reached saving copilot threads, kept protected threads only", {
			before: nextThreads.length,
			after: protectedThreads.length,
		});
		return protectedThreads;
	}
	logger.warn("[copilotStore] Failed persisting copilot threads (storage unavailable/full); keeping in-memory threads", {
		count: nextThreads.length,
	});
	return nextThreads;
}

function resolveCopilotClinicTimezone(): string {
	const rawTz = useAppStore.getState().dashboard?.clinicSettings?.profile?.timezone;
	return typeof rawTz === "string" && isValidIanaTimeZone(rawTz)
		? rawTz.trim()
		: DEFAULT_CLINIC_TIMEZONE;
}

export function formatCopilotClinicTime(
	instant: Date | string | number = new Date(),
): string {
	const parsed = instant instanceof Date ? instant : new Date(instant);
	const validInstant = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
	return formatInClinicTz(validInstant, resolveCopilotClinicTimezone(), "HH:mm");
}

export function syncCopilotStreamThread(params: {
	resolvedServerSessionId: string;
	activeThreadId: string;
	patientId?: string | null | undefined;
	patientName?: string | null | undefined;
	query: string;
	timestamp: string;
	cleanUuid: string | null | undefined;
}): string {
	const { resolvedServerSessionId, activeThreadId, patientName, query, timestamp, cleanUuid } = params;
	const cleanPatientName = typeof patientName === "string" ? patientName.trim() : "";
	if (resolvedServerSessionId && resolvedServerSessionId !== activeThreadId) {
		useCopilotStore.setState((state) => {
			const exists = state.threads.some((t) => t.id === resolvedServerSessionId);
			const nextThreads = exists
				? state.threads
				: [
						{
							id: resolvedServerSessionId,
							title: query.slice(0, 60) || "Клинический диалог",
							updatedAt: timestamp,
							createdAt: new Date().toISOString(),
							patientName: cleanPatientName,
							...(cleanUuid ? { patientId: cleanUuid } : {}),
							messageCount: 0,
						},
						...state.threads,
				  ];
			return { threads: nextThreads, activeThreadId: resolvedServerSessionId };
		});
		return resolvedServerSessionId;
	}
	if (!resolvedServerSessionId && !isDemoShowcaseMode()) {
		return useCopilotStore.getState().createThread(
			cleanPatientName,
			query.slice(0, 60) || "Клинический диалог",
			cleanUuid ?? undefined,
		);
	}
	return resolvedServerSessionId;
}

export * from "./copilotStoreTypes";
import type {
	CopilotSettings,
	CopilotThread,
	AiMemoryFact,
	ToolExecutionLog,
	CopilotMessage,
	CopilotUnconfirmedDraft,
	CopilotUndoBatchRecord,
	CopilotFocusedEntity,
	CopilotPendingLaunchPrompt,
	CopilotStoreState,
} from "./copilotStoreTypes";

export function launchCopilotWithContext(params: {
	readonly prompt: string;
	readonly focusedEntity?: CopilotFocusedEntity | null | undefined;
	readonly sourceView?: string | null | undefined;
	readonly autoSend?: boolean | undefined;
}): void {
	const cleanedPrompt = params.prompt.trim();
	if (!cleanedPrompt) return;
	const normalizedEntity: CopilotFocusedEntity | null | undefined =
		params.focusedEntity === undefined
			? undefined
			: params.focusedEntity === null
				? null
				: {
						...params.focusedEntity,
						...(params.focusedEntity.sourceView !== undefined
							? { sourceView: params.focusedEntity.sourceView }
							: params.sourceView !== undefined
								? { sourceView: params.sourceView }
								: {}),
					};
	const launchPayload: CopilotPendingLaunchPrompt = {
		prompt: cleanedPrompt,
		...(normalizedEntity !== undefined ? { focusedEntity: normalizedEntity } : {}),
		...(params.sourceView !== undefined ? { sourceView: params.sourceView } : {}),
		...(params.autoSend !== undefined ? { autoSend: params.autoSend } : {}),
	};
	useCopilotStore.getState().requestCopilotLaunch(launchPayload);
	emitClinicEvent("copilot:open", { tab: "dialog", prompt: cleanedPrompt });
}

const initialState = getInitialCopilotState();
let copilotAuthEpoch = 0;
let crossDeviceSyncEngine: CopilotCrossDeviceSyncEngine | null = null;

function applyProjectionToStore(sessionId: string, projection: SessionProjection): void {
	useCopilotStore.setState((state) => {
		const nowTime = formatCopilotClinicTime();
		const stepsByRunId = new Map<string, CopilotLiveStep[]>();
		const callIdxByRunAndCallId = new Map<string, number>();
		for (const m of projection.messages) {
			if (m.role !== "tool" || !m.runId) continue;
			let runSteps = stepsByRunId.get(m.runId);
			if (!runSteps) {
				runSteps = [];
				stepsByRunId.set(m.runId, runSteps);
			}
			if (m.stepNote) {
				runSteps.push({
					id: m.id,
					kind: "note",
					toolName: "step_note",
					category: "system",
					labelInProgressRu: m.stepNote,
					labelDoneRu: m.stepNote,
					narrationRu: m.stepNote,
					...(m.stepIteration !== undefined ? { iteration: m.stepIteration } : {}),
					status: "done",
					startedAtMs: 0,
				});
				continue;
			}
			const toolName = m.toolName || "tool";
			const meta = resolveToolHumanLabel(toolName, {
				args: m.toolArgs ? { ...m.toolArgs } : undefined,
			});
			const callKey = m.toolCallId ? `${m.runId}:${m.toolCallId}` : "";
			const existingIdx = callKey ? callIdxByRunAndCallId.get(callKey) : undefined;
			if (existingIdx !== undefined && runSteps[existingIdx]) {
				const prev = runSteps[existingIdx];
				const outcomeStatus =
					m.stepOutcome?.status ?? (m.toolOk === false ? "error" : "done");
				runSteps[existingIdx] = {
					...prev,
					...(m.narrationRu ? { narrationRu: m.narrationRu } : {}),
					...(m.stepOutcome ? { outcome: m.stepOutcome } : {}),
					status: outcomeStatus,
					...(m.stepOutcome?.whatDoneRu
						? { resultSummaryRu: m.stepOutcome.whatDoneRu }
						: m.content && !m.content.startsWith("{")
							? { resultSummaryRu: m.content }
							: {}),
				};
			} else {
				const nextIdx = runSteps.length;
				const outcomeStatus =
					m.stepOutcome?.status ??
					(m.toolOk === false ? "error" : m.toolOk === true ? "done" : "done");
				runSteps.push({
					id: m.toolCallId || m.id,
					kind: "tool",
					toolName,
					category: meta.category,
					labelInProgressRu: meta.inProgressRu,
					labelDoneRu: meta.doneRu,
					...(m.narrationRu ? { narrationRu: m.narrationRu } : {}),
					...(m.stepOutcome ? { outcome: m.stepOutcome } : {}),
					status: outcomeStatus,
					startedAtMs: 0,
					...(m.stepOutcome?.whatDoneRu
						? { resultSummaryRu: m.stepOutcome.whatDoneRu }
						: {}),
					...(meta.technicalCode ? { technicalCode: meta.technicalCode } : {}),
				});
				if (callKey) {
					callIdxByRunAndCallId.set(callKey, nextIdx);
				}
			}
		}

		const projectedMessages: CopilotMessage[] = projection.messages
			.filter((m) => m.role === "user" || m.role === "assistant")
			.map((m) => {
				const runSteps = m.role === "assistant" && m.runId ? stepsByRunId.get(m.runId) : undefined;
				const resolvedSummary =
					m.turnSummary ??
					(m.role === "assistant" && m.runId
						? projection.turnSummariesByRunId?.[m.runId]
						: undefined);
				return {
					id: m.id,
					role: m.role === "assistant" ? "assistant" : "user",
					text: m.content,
					createdAt: m.createdAtIso,
					timestamp: formatCopilotClinicTime(m.createdAtIso),
					...(runSteps && runSteps.length > 0 ? { executedSteps: runSteps } : {}),
					...(resolvedSummary ? { turnSummary: resolvedSummary } : {}),
					seq: m.seq,
					deviceId: m.deviceId,
					runtimeMode: m.runtimeMode,
				};
			});

		const existingThread = state.threads.find((t) => t.id === sessionId);
		const lastMsg = projectedMessages[projectedMessages.length - 1];
		const previewText = lastMsg?.text?.trim().slice(0, 120);
		const updatedThread: CopilotThread = existingThread
			? {
					...existingThread,
					...(projection.title ? { title: projection.title } : {}),
					pinned: projection.pinned,
					lastSeq: projection.lastSeq,
					runStatus: projection.runStatus,
					activeRunId: projection.activeRunId,
					...(projection.lastRuntimeMode ? { lastRuntimeMode: projection.lastRuntimeMode } : {}),
					taintedLabels: projection.taintedLabels,
					...(projectedMessages.length > 0
						? { messageCount: projectedMessages.length, updatedAt: nowTime }
						: {}),
					...(previewText ? { previewText } : {}),
				}
			: {
					id: sessionId,
					title: projection.title || "Клинический диалог",
					updatedAt: nowTime,
					updatedAtIso: new Date().toISOString(),
					createdAt: new Date().toISOString(),
					pinned: projection.pinned,
					lastSeq: projection.lastSeq,
					runStatus: projection.runStatus,
					activeRunId: projection.activeRunId,
					...(projection.lastRuntimeMode ? { lastRuntimeMode: projection.lastRuntimeMode } : {}),
					taintedLabels: projection.taintedLabels,
					messageCount: projectedMessages.length,
					...(previewText ? { previewText } : {}),
				};

		const nextThreads = existingThread
			? state.threads.map((t) => (t.id === sessionId ? updatedThread : t))
			: [updatedThread, ...state.threads];
		const preserveIds = [state.activeThreadId, sessionId];
		const cappedThreads = saveCopilotThreadsCapped(nextThreads, { preserveThreadIds: preserveIds });

		if (projectedMessages.length > 0) {
			const nextMessages = saveCopilotThreadMessagesCapped(
				{ ...state.threadMessages, [sessionId]: projectedMessages },
				cappedThreads,
				{ preserveThreadIds: preserveIds },
			);
			return { threads: cappedThreads, threadMessages: nextMessages };
		}
		const prunedMessages = saveCopilotThreadMessagesCapped(state.threadMessages, cappedThreads, {
			preserveThreadIds: preserveIds,
		});
		return { threads: cappedThreads, threadMessages: prunedMessages };
	});
}

export function markCopilotSessionTombstoned(sessionId: string): void {
	if (!sessionId.trim()) return;
	getCrossDeviceSyncEngine().markSessionTombstoned(sessionId);
}

export function replaceTombstonedCopilotThread(
	deadSessionId: string,
	freshSessionId: string,
): void {
	const deadKey = deadSessionId.trim().toLowerCase();
	getCrossDeviceSyncEngine().markSessionTombstoned(deadSessionId);
	if (!isSessionUuid(freshSessionId)) return;
	const nowTime = formatCopilotClinicTime();
	const hlcTs = nextCopilotHlcTs();
	const runtimeMode = normalizeLegacyRuntimeMode(useCopilotStore.getState().settings.runtimeMode);
	useCopilotStore.setState((state) => {
		const filtered = state.threads.filter((t) => t.id.toLowerCase() !== deadKey);
		const alreadyHasFresh = filtered.some((t) => t.id === freshSessionId);
		const nextThreads: CopilotThread[] = alreadyHasFresh
			? filtered
			: [
					{
						id: freshSessionId,
						title: "Новый клинический диалог",
						updatedAt: nowTime,
						createdAt: new Date().toISOString(),
						patientName: "",
						messageCount: 0,
						lastSeq: 0,
						hlcTs,
						lastRuntimeMode: runtimeMode,
					},
					...filtered,
			  ];
		const cappedThreads = saveCopilotThreadsCapped(nextThreads, {
			preserveThreadIds: [freshSessionId],
		});
		const nextMessages: Record<string, CopilotMessage[]> = {};
		for (const [k, v] of Object.entries(state.threadMessages)) {
			if (k.toLowerCase() !== deadKey) nextMessages[k] = v;
		}
		const savedMsgs = saveCopilotThreadMessagesCapped(nextMessages, cappedThreads, {
			preserveThreadIds: [freshSessionId],
		});
		return {
			threads: cappedThreads,
			threadMessages: savedMsgs,
			activeThreadId: freshSessionId,
		};
	});
}

function getCrossDeviceSyncEngine(): CopilotCrossDeviceSyncEngine {
	if (!crossDeviceSyncEngine) {
		crossDeviceSyncEngine = new CopilotCrossDeviceSyncEngine({
			onProjectionUpdated: (sessionId, projection) => {
				applyProjectionToStore(sessionId, projection);
			},
			onSessionTombstoned: (sessionId) => {
				const deadKey = sessionId.toLowerCase();
				useCopilotStore.setState((state) => {
					const nextThreads = state.threads.filter((t) => t.id.toLowerCase() !== deadKey);
					const nextActive =
						state.activeThreadId.toLowerCase() === deadKey ? (nextThreads[0]?.id || "") : state.activeThreadId;
					const restMsgs: typeof state.threadMessages = {};
					for (const [k, v] of Object.entries(state.threadMessages)) {
						if (k.toLowerCase() !== deadKey) restMsgs[k] = v;
					}
					const cappedThreads = saveCopilotThreadsCapped(nextThreads, {
						preserveThreadIds: nextActive ? [nextActive] : [],
					});
					const savedMsgs = saveCopilotThreadMessagesCapped(restMsgs, cappedThreads, {
						preserveThreadIds: nextActive ? [nextActive] : [],
					});
					return { threads: cappedThreads, activeThreadId: nextActive, threadMessages: savedMsgs };
				});
			},
			getRuntimeMode: () => normalizeLegacyRuntimeMode(useCopilotStore.getState().settings.runtimeMode),
		});
	}
	return crossDeviceSyncEngine;
}

export const useCopilotStore = create<CopilotStoreState>((set, get) => ({
	settings: {
		...DEFAULT_SETTINGS,
		...sanitizeSettingsForLocalStorage({
			...DEFAULT_SETTINGS,
			...readOrgScopedCopilotSettings(),
		}),
		runtimeMode: detectRuntimeEnvironment(),
	},
	memoryFacts: initialState.memoryFacts,
	threads: initialState.threads,
	activeThreadId: initialState.activeThreadId,
	threadMessages: readOrgScopedCopilotThreadMessages(),
	threadSearchQuery: "",
	toolExecutionLogs: initialState.toolExecutionLogs,
	activeDiff: null,
	isSettingsOpen: false,
	isHistoryOpen: false,
	isStudioOpen: false,
	isHudOpen: false,
	telemetry: initialState.telemetry,
	undoBatches: [],
	unconfirmedDraft: null,
	focusedEntity: null,
	pendingLaunchPrompt: null,

	setUnconfirmedDraft: (draft) => { set({ unconfirmedDraft: draft }); },
	savePendingDictationDraft: (patch) => {
		set((state) => {
			const current = state.unconfirmedDraft || { timestamp: new Date().toISOString() };
			const next: CopilotUnconfirmedDraft = {
				...current,
				...patch,
				timestamp: new Date().toISOString(),
				...(patch.toothUpdates ? { toothUpdates: [...(current.toothUpdates || []), ...patch.toothUpdates] } : {}),
				...(patch.soapPatch ? { soapPatch: { ...(current.soapPatch || {}), ...patch.soapPatch } } : {}),
				...(patch.billingServices ? { billingServices: [...(current.billingServices || []), ...patch.billingServices] } : {}),
			};
			return { unconfirmedDraft: next };
		});
	},
	clearUnconfirmedDraft: () => { set({ unconfirmedDraft: null }); },

	updateSettings: async (patch) => {
		let nextSettings: CopilotSettings | null = null;
		set((state) => {
			const next = { ...state.settings, ...patch };
			nextSettings = next;
			safeLocalStorageSetJson(resolveCopilotSettingsStorageKey(), sanitizeSettingsForLocalStorage(next));
			return { settings: next };
		});
		if (isDemoShowcaseMode() || !nextSettings) {
			return true;
		}
		const resolved: CopilotSettings = nextSettings;
		const remotePayload = buildRemoteSettingsPayload(resolved);
		const rawByokKey = typeof patch.byokApiKey === "string" ? patch.byokApiKey.trim() : "";
		const runtimeMode = normalizeLegacyRuntimeMode(resolved.runtimeMode);
		if (rawByokKey.length > 0 && resolved.modelRoutingMode === "custom_byok") {
			// Security (08S §5.3): never enqueue raw BYOK secret into persistent offline outbox
			return saveRemoteSettings({ ...remotePayload, byokApiKey: rawByokKey }, { runtimeMode, silentToast: true });
		}
		const syncRes = await dispatchOrQueueCopilotMutation(
			{ kind: "save_settings", settings: remotePayload },
			{ runtimeMode },
		);
		return syncRes.sent;
	},

	setTrustLevel: (level) => { get().updateSettings({ trustLevel: level }); },
	setRuntimeMode: (mode) => { get().updateSettings({ runtimeMode: mode }); },
	refreshRuntimeEnvironment: () => { const detected = detectRuntimeEnvironment(); get().updateSettings({ runtimeMode: detected }); return detected; },
	updateTelemetry: (patch) => { set((state) => ({ telemetry: { ...state.telemetry, ...patch } })); },

	addMemoryFact: (category, fact) => {
		const newFact: AiMemoryFact = {
			id: `mem-${Date.now()}`,
			category,
			fact: fact.trim(),
			createdAt: getClinicTodayYmd(resolveCopilotClinicTimezone()),
		};
		set((state) => {
			const next = [newFact, ...state.memoryFacts];
			safeLocalStorageSetJson(resolveCopilotMemoryStorageKey(), next);
			if (!isDemoShowcaseMode()) {
				void dispatchOrQueueCopilotMutation(
					{ kind: "save_memory_facts", memoryFacts: next },
					{ runtimeMode: state.settings.runtimeMode },
				);
			}
			return { memoryFacts: next };
		});
	},

	updateMemoryFact: (id, fact, category) => {
		set((state) => {
			const next = state.memoryFacts.map((f) => (f.id === id ? { ...f, fact: fact.trim(), ...(category ? { category } : {}) } : f));
			safeLocalStorageSetJson(resolveCopilotMemoryStorageKey(), next);
			if (!isDemoShowcaseMode()) {
				void dispatchOrQueueCopilotMutation(
					{ kind: "save_memory_facts", memoryFacts: next },
					{ runtimeMode: state.settings.runtimeMode },
				);
			}
			return { memoryFacts: next };
		});
	},

	removeMemoryFact: (id) => {
		set((state) => {
			const next = state.memoryFacts.filter((f) => f.id !== id);
			safeLocalStorageSetJson(resolveCopilotMemoryStorageKey(), next);
			if (!isDemoShowcaseMode()) {
				void dispatchOrQueueCopilotMutation(
					{ kind: "save_memory_facts", memoryFacts: next },
					{ runtimeMode: state.settings.runtimeMode },
				);
			}
			return { memoryFacts: next };
		});
	},

	clearMemory: () => {
		set((state) => {
			safeLocalStorageSetJson(resolveCopilotMemoryStorageKey(), []);
			if (!isDemoShowcaseMode()) {
				void dispatchOrQueueCopilotMutation(
					{ kind: "save_memory_facts", memoryFacts: [] },
					{ runtimeMode: state.settings.runtimeMode },
				);
			}
			return { memoryFacts: [] };
		});
	},

	createThread: (patientName = "", title = "Новый клинический диалог", patientId?: string) => {
		const newId = generateSessionUuid();
		const nowTime = formatCopilotClinicTime();
		const hlcTs = nextCopilotHlcTs();
		const deviceId = getCopilotDeviceId();
		const runtimeMode = normalizeLegacyRuntimeMode(get().settings.runtimeMode);
		const newThread: CopilotThread = {
			id: newId,
			title,
			updatedAt: nowTime,
			createdAt: new Date().toISOString(),
			patientName,
			...(patientId ? { patientId } : {}),
			messageCount: 0,
			lastSeq: 0,
			hlcTs,
			lastRuntimeMode: runtimeMode,
		};
		set((state) => {
			const next = [newThread, ...state.threads];
			const capped = saveCopilotThreadsCapped(next, { preserveThreadIds: [newId] });
			const prunedMsgs = saveCopilotThreadMessagesCapped(state.threadMessages, capped, {
				preserveThreadIds: [newId],
			});
			return {
				threads: capped,
				threadMessages: prunedMsgs,
				activeThreadId: newId,
				telemetry: {
					...state.telemetry,
					activeTokens: 0,
					cachedTokens: undefined,
					promptTokens: undefined,
					contextFillPct: undefined,
					compactionTier: undefined,
					lastCompactedAt: undefined,
				},
			};
		});
		if (!isDemoShowcaseMode()) {
			void dispatchOrQueueCopilotMutation(
				{
					kind: "create_session",
					sessionId: newId,
					payload: {
						id: newId,
						patientId: patientId || null,
						title,
						summary: title,
						activeView: "Одонтограмма",
						hlcTs,
						deviceId,
						runtimeMode,
					},
				},
				{ runtimeMode },
			)
				.then((result) => {
					// Subscribe only AFTER POST /api/agent/sessions commits so GET /events never races into 404.
					if (
						result.sent &&
						get().activeThreadId === newId &&
						!getCrossDeviceSyncEngine().isSessionTombstoned(newId)
					) {
						getCrossDeviceSyncEngine().setActiveSession(newId);
					}
				})
				.catch((err: unknown) => {
					logger.warn("[copilotStore] create_session sync deferred:", err);
				});
		}
		return newId;
	},

	selectThread: (id) => {
		set((state) => ({
			activeThreadId: id,
			isHistoryOpen: false,
			...(state.activeThreadId !== id
				? {
						telemetry: {
							...state.telemetry,
							activeTokens: 0,
							cachedTokens: undefined,
							promptTokens: undefined,
							contextFillPct: undefined,
							compactionTier: undefined,
							lastCompactedAt: undefined,
						},
					}
				: {}),
		}));
		if (isSessionUuid(id)) {
			void get().loadThreadMessages(id);
			if (!isDemoShowcaseMode() && hasClinicalAuthToken()) {
				getCrossDeviceSyncEngine().setActiveSession(id);
			}
		} else {
			getCrossDeviceSyncEngine().setActiveSession(null);
		}
	},

	deleteThread: (id) => {
		let nextPinnedIds: string[] | null = null;
		const runtimeMode = normalizeLegacyRuntimeMode(get().settings.runtimeMode);
		set((state) => {
			const next = state.threads.filter((t) => t.id !== id);
			const provisionalActive = state.activeThreadId === id ? (next[0]?.id || "") : state.activeThreadId;
			const capped = saveCopilotThreadsCapped(next, {
				preserveThreadIds: provisionalActive ? [provisionalActive] : [],
			});
			const activeId = state.activeThreadId === id ? (capped[0]?.id || "") : state.activeThreadId;
			const prunedMsgs = saveCopilotThreadMessagesCapped(state.threadMessages, capped, {
				preserveThreadIds: activeId ? [activeId] : [],
			});
			const pinnedIds = capped.filter((t) => t.pinned).map((t) => t.id);
			const prevPinned = state.settings.pinnedThreadIds ?? [];
			if (pinnedIds.length !== prevPinned.length || pinnedIds.some((pid, i) => pid !== prevPinned[i])) {
				nextPinnedIds = pinnedIds;
				const nextSettings = { ...state.settings, pinnedThreadIds: pinnedIds };
				safeLocalStorageSetJson(resolveCopilotSettingsStorageKey(), sanitizeSettingsForLocalStorage(nextSettings));
				return { threads: capped, activeThreadId: activeId, threadMessages: prunedMsgs, settings: nextSettings };
			}
			return { threads: capped, activeThreadId: activeId, threadMessages: prunedMsgs };
		});
		if (!isDemoShowcaseMode()) {
			if (nextPinnedIds !== null) {
				void dispatchOrQueueCopilotMutation(
					{ kind: "save_settings", settings: { pinnedThreadIds: nextPinnedIds } },
					{ runtimeMode },
				);
			}
			if (isSessionUuid(id)) {
				void dispatchOrQueueCopilotMutation(
					{ kind: "delete_session", sessionId: id },
					{ runtimeMode },
				);
			}
		}
	},

	clearThreads: () => {
		const uuidsToDelete = get().threads.map((t) => t.id).filter((id) => isSessionUuid(id));
		const runtimeMode = normalizeLegacyRuntimeMode(get().settings.runtimeMode);
		set((state) => {
			saveCopilotThreadsCapped([]);
			safeLocalStorageSetJson(resolveCopilotThreadMessagesStorageKey(), {});
			const nextSettings = { ...state.settings, pinnedThreadIds: [] };
			safeLocalStorageSetJson(resolveCopilotSettingsStorageKey(), sanitizeSettingsForLocalStorage(nextSettings));
			return { threads: [], activeThreadId: "", threadMessages: {}, settings: nextSettings };
		});
		getCrossDeviceSyncEngine().setActiveSession(null);
		if (!isDemoShowcaseMode()) {
			void dispatchOrQueueCopilotMutation(
				{ kind: "save_settings", settings: { pinnedThreadIds: [] } },
				{ runtimeMode },
			);
			for (const id of uuidsToDelete) {
				void dispatchOrQueueCopilotMutation(
					{ kind: "delete_session", sessionId: id },
					{ runtimeMode },
				);
			}
		}
	},

	togglePinThread: (id) => {
		let nextPinnedIds: string[] = [];
		let toggledPinned = false;
		const hlcTs = nextCopilotHlcTs();
		const deviceId = getCopilotDeviceId();
		const runtimeMode = normalizeLegacyRuntimeMode(get().settings.runtimeMode);
		set((state) => {
			const next = state.threads.map((t) => {
				if (t.id !== id) return t;
				toggledPinned = !t.pinned;
				return { ...t, pinned: toggledPinned, hlcTs };
			});
			const capped = saveCopilotThreadsCapped(next, {
				preserveThreadIds: state.activeThreadId ? [state.activeThreadId] : [],
			});
			nextPinnedIds = capped.filter((t) => t.pinned).map((t) => t.id);
			const nextSettings = { ...state.settings, pinnedThreadIds: nextPinnedIds };
			safeLocalStorageSetJson(resolveCopilotSettingsStorageKey(), sanitizeSettingsForLocalStorage(nextSettings));
			return { threads: capped, settings: nextSettings };
		});
		if (!isDemoShowcaseMode()) {
			void dispatchOrQueueCopilotMutation(
				{ kind: "save_settings", settings: { pinnedThreadIds: nextPinnedIds } },
				{ runtimeMode },
			);
			if (isSessionUuid(id)) {
				void dispatchOrQueueCopilotMutation(
					{
						kind: "update_session",
						sessionId: id,
						payload: { pinned: toggledPinned, hlcTs, deviceId, runtimeMode },
					},
					{ runtimeMode },
				);
			}
		}
	},

	renameThread: (id, title) => {
		const hlcTs = nextCopilotHlcTs();
		const deviceId = getCopilotDeviceId();
		const runtimeMode = normalizeLegacyRuntimeMode(get().settings.runtimeMode);
		set((state) => {
			const next = state.threads.map((t) => (t.id === id ? { ...t, title, hlcTs } : t));
			const capped = saveCopilotThreadsCapped(next, {
				preserveThreadIds: state.activeThreadId ? [state.activeThreadId, id] : [id],
			});
			return { threads: capped };
		});
		if (!isDemoShowcaseMode() && isSessionUuid(id)) {
			void dispatchOrQueueCopilotMutation(
				{
					kind: "update_session",
					sessionId: id,
					payload: { title, summary: title, hlcTs, deviceId, runtimeMode },
				},
				{ runtimeMode },
			);
		}
	},

	setThreadSearchQuery: (query) => set({ threadSearchQuery: query }),

	saveThreadMessages: (threadId, messages) => {
		const nowTime = formatCopilotClinicTime();
		set((state) => {
			const last = Array.isArray(messages) && messages.length > 0 ? messages[messages.length - 1] : undefined;
			const lastPreview = last ? String(last.text || last.content || "").trim().slice(0, 120) : "";
			const hasThread = state.threads.some((t) => t.id === threadId);
			const nextThreads = hasThread
				? state.threads.map((t) =>
						t.id === threadId ? { ...t, messageCount: messages.length, updatedAt: nowTime, ...(lastPreview ? { previewText: lastPreview } : {}) } : t,
					)
				: state.threads;
			const preserveIds = state.activeThreadId ? [state.activeThreadId, threadId] : [threadId];
			const cappedThreads = hasThread
				? saveCopilotThreadsCapped(nextThreads, { preserveThreadIds: preserveIds })
				: nextThreads;
			const nextMessages = saveCopilotThreadMessagesCapped(
				{ ...state.threadMessages, [threadId]: messages },
				cappedThreads,
				{ preserveThreadIds: preserveIds },
			);
			return { threadMessages: nextMessages, ...(hasThread ? { threads: cappedThreads } : {}) };
		});
	},

	hydrateSessionsFromBackend: async () => {
		if (isDemoShowcaseMode() || !hasClinicalAuthToken()) return;
		const reqEpoch = copilotAuthEpoch;
		try {
			const remoteFacts = await fetchRemoteMemoryFacts();
			if (reqEpoch !== copilotAuthEpoch || !hasClinicalAuthToken()) return;
			if (remoteFacts && Array.isArray(remoteFacts) && remoteFacts.length > 0) {
				set({ memoryFacts: remoteFacts });
				safeLocalStorageSetJson(resolveCopilotMemoryStorageKey(), remoteFacts);
			}
		} catch (err) {
			logger.warn("[copilotStore] Offline fallback for memory facts:", err);
		}
		if (reqEpoch !== copilotAuthEpoch || !hasClinicalAuthToken()) return;
		await get().loadRemoteSettings();
		if (reqEpoch !== copilotAuthEpoch || !hasClinicalAuthToken()) return;
		try {
			const remote = await fetchRemoteSessions();
			if (reqEpoch !== copilotAuthEpoch || !hasClinicalAuthToken()) return;
			if (!remote || !Array.isArray(remote)) return;
			let resolvedNextActiveId = "";
			set((state) => {
				const existingMap = new Map(state.threads.map((t) => [t.id, t]));
				const remoteIds = new Set(remote.map((r) => r.id));
				const pinnedSet = new Set(state.settings.pinnedThreadIds ?? []);
				const merged: CopilotThread[] = remote.map((r) => {
					const local = existingMap.get(r.id);
					return pinnedSet.has(r.id) || local?.pinned ? { ...r, pinned: true } : r;
				});
				const nowMs = Date.now();
				for (const local of state.threads) {
					if (remoteIds.has(local.id)) continue;
					if (getCrossDeviceSyncEngine().isSessionTombstoned(local.id)) continue;
					// Keep only non-UUID local drafts or brand-new optimistic sessions (< 30s old)
					const createdMs = Date.parse(local.createdAt ?? "");
					const isFreshOptimistic = Number.isFinite(createdMs) && nowMs - createdMs < 30_000;
					if (!isSessionUuid(local.id) || isFreshOptimistic) {
						merged.push(local);
					}
				}
				const cappedMerged = saveCopilotThreadsCapped(merged, {
					preserveThreadIds: state.activeThreadId ? [state.activeThreadId] : [],
				});
				const prunedMsgs = saveCopilotThreadMessagesCapped(state.threadMessages, cappedMerged, {
					preserveThreadIds: state.activeThreadId ? [state.activeThreadId] : [],
				});
				const nextActiveId =
					state.activeThreadId && cappedMerged.some((t) => t.id === state.activeThreadId)
						? state.activeThreadId
						: (cappedMerged[0]?.id || "");
				resolvedNextActiveId = nextActiveId;
				return { threads: cappedMerged, threadMessages: prunedMsgs, activeThreadId: nextActiveId };
			});
			getCrossDeviceSyncEngine().setActiveSession(
				resolvedNextActiveId && isSessionUuid(resolvedNextActiveId) ? resolvedNextActiveId : null,
			);
		} catch (err) {
			logger.warn("[copilotStore] Offline fallback for remote sessions:", err);
		}
	},

	loadRemoteSettings: async () => {
		if (isDemoShowcaseMode() || !hasClinicalAuthToken()) return;
		const reqEpoch = copilotAuthEpoch;
		try {
			const remoteSettings = await fetchRemoteSettings();
			if (reqEpoch !== copilotAuthEpoch || !hasClinicalAuthToken()) return;
			if (remoteSettings && typeof remoteSettings === "object" && Object.keys(remoteSettings).length > 0) {
				set((state) => {
					const {
						byokApiKey: _ignoredRemoteKey,
						runtimeMode: _ignoredRemoteRuntimeMode,
						...safeRemoteSettings
					} = remoteSettings;
					const merged = {
						...state.settings,
						...safeRemoteSettings,
						byokApiKey: state.settings.byokApiKey,
						runtimeMode: detectRuntimeEnvironment(),
					};
					safeLocalStorageSetJson(resolveCopilotSettingsStorageKey(), sanitizeSettingsForLocalStorage(merged));
					const rawPinned = Reflect.get(remoteSettings, "pinnedThreadIds");
					if (Array.isArray(rawPinned)) {
						const pinnedSet = new Set(rawPinned.filter((x): x is string => typeof x === "string"));
						const syncedThreads = state.threads.map((t) => ({ ...t, pinned: pinnedSet.has(t.id) }));
						const cappedSynced = saveCopilotThreadsCapped(syncedThreads, {
							preserveThreadIds: state.activeThreadId ? [state.activeThreadId] : [],
						});
						return { settings: merged, threads: cappedSynced };
					}
					return { settings: merged };
				});
			}
		} catch (err) {
			logger.warn("[copilotStore] Offline fallback for remote settings:", err);
		}
	},

	loadThreadMessages: async (threadId: string): Promise<CopilotMessage[]> => {
		const cached = get().threadMessages[threadId];
		if (isDemoShowcaseMode() || !isSessionUuid(threadId) || !hasClinicalAuthToken()) {
			return cached || [];
		}
		if (getCrossDeviceSyncEngine().isSessionTombstoned(threadId)) {
			return [];
		}
		const reqEpoch = copilotAuthEpoch;
		try {
			const hasThreadMeta = get().threads.some((t) => t.id === threadId);
			if (!hasThreadMeta) {
				const remoteMetaRes = await fetchRemoteSessionByIdWithStatus(threadId);
				if (remoteMetaRes.status === "not_found") {
					getCrossDeviceSyncEngine().markSessionTombstoned(threadId);
					return [];
				}
				if (remoteMetaRes.status === "ok" && remoteMetaRes.thread && reqEpoch === copilotAuthEpoch && hasClinicalAuthToken()) {
					const remoteMeta = remoteMetaRes.thread;
					set((state) => {
						if (state.threads.some((t) => t.id === remoteMeta.id)) return state;
						const nextThreads = [remoteMeta, ...state.threads];
						const cappedThreads = saveCopilotThreadsCapped(nextThreads, {
							preserveThreadIds: [state.activeThreadId, threadId],
						});
						return { threads: cappedThreads };
					});
				}
			}
			const remoteMsgsRes = await fetchRemoteMessagesWithStatus(threadId);
			if (reqEpoch !== copilotAuthEpoch || !hasClinicalAuthToken()) return cached || [];
			if (remoteMsgsRes.status === "not_found") {
				getCrossDeviceSyncEngine().markSessionTombstoned(threadId);
				return [];
			}
			const remoteMsgs = remoteMsgsRes.status === "ok" ? remoteMsgsRes.messages : null;
			if (Array.isArray(remoteMsgs) && remoteMsgs.length > 0) {
				const parsed: CopilotMessage[] = remoteMsgs.map((raw: unknown, idx: number): CopilotMessage => {
					const rec = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {};
					const rawId = Reflect.get(rec, "id");
					const rawRole = Reflect.get(rec, "role");
					const rawContent = Reflect.get(rec, "content");
					const rawText = Reflect.get(rec, "text");
					const rawCreatedAt = Reflect.get(rec, "createdAt");
					const rawToolCalls = Reflect.get(rec, "toolCalls");
					const rawSeq = Reflect.get(rec, "seq");
					const rawDeviceId = Reflect.get(rec, "deviceId");
					const rawRuntimeMode = Reflect.get(rec, "runtimeMode");
					return {
						id: typeof rawId === "string" && rawId ? rawId : `msg-${idx}`,
						role: rawRole === "assistant" || rawRole === "system" ? rawRole : "user",
						text:
							(typeof rawContent === "string" ? rawContent : undefined) ??
							(typeof rawText === "string" ? rawText : undefined) ??
							"",
						timestamp:
							typeof rawCreatedAt === "string" && rawCreatedAt
								? formatCopilotClinicTime(rawCreatedAt)
								: "",
						toolCalls: rawToolCalls,
						...(typeof rawSeq === "number" ? { seq: rawSeq } : {}),
						...(typeof rawDeviceId === "string" && rawDeviceId ? { deviceId: rawDeviceId } : {}),
						...(typeof rawRuntimeMode === "string" && rawRuntimeMode
							? { runtimeMode: normalizeLegacyRuntimeMode(rawRuntimeMode) }
							: {}),
					};
				});
				set((state) => {
					const next = saveCopilotThreadMessagesCapped(
						{ ...state.threadMessages, [threadId]: parsed },
						state.threads,
						{ preserveThreadIds: [state.activeThreadId, threadId] },
					);
					return { threadMessages: next };
				});
				return parsed;
			}
			if (Array.isArray(remoteMsgs) && remoteMsgs.length === 0) {
				set((state) => {
					const next = saveCopilotThreadMessagesCapped(
						{ ...state.threadMessages, [threadId]: [] },
						state.threads,
						{ preserveThreadIds: [state.activeThreadId, threadId] },
					);
					return { threadMessages: next };
				});
				return [];
			}
		} catch (err) {
			logger.warn("[copilotStore] Offline fallback for thread messages:", err);
		}
		return cached || [];
	},

	syncThreadEvents: async (threadId: string): Promise<number> => {
		if (isDemoShowcaseMode() || !isSessionUuid(threadId) || !hasClinicalAuthToken()) {
			return 0;
		}
		return getCrossDeviceSyncEngine().catchUpSession(threadId);
	},

	stopActiveRun: async (threadId: string, runId?: string): Promise<boolean> => {
		const markThreadStopped = () => {
			set((state) => ({
				threads: state.threads.map((t) =>
					t.id === threadId ? { ...t, runStatus: "stopped", activeRunId: null } : t,
				),
			}));
		};
		if (isDemoShowcaseMode() || !isSessionUuid(threadId) || !hasClinicalAuthToken()) {
			if (threadId) markThreadStopped();
			return false;
		}
		const targetRunId =
			runId ??
			get().threads.find((t) => t.id === threadId)?.activeRunId ??
			undefined;
		if (!targetRunId || !isSessionUuid(targetRunId)) {
			markThreadStopped();
			return false;
		}
		try {
			const ok = await stopRemoteCopilotRun(threadId, targetRunId, {
				deviceId: getCopilotDeviceId(),
				runtimeMode: normalizeLegacyRuntimeMode(get().settings.runtimeMode),
				hlcTs: nextCopilotHlcTs(),
			});
			return ok;
		} catch (err) {
			logger.warn("[copilotStore] stopRemoteCopilotRun failed, resetting local runStatus:", err);
			return false;
		} finally {
			markThreadStopped();
		}
	},

	flushCopilotOutbox: async () => {
		if (isDemoShowcaseMode() || !hasClinicalAuthToken()) {
			return { flushed: 0, remaining: 0 };
		}
		return flushPendingCopilotOutbox();
	},

	resetSessionState: () => {
		copilotAuthEpoch += 1;
		crossDeviceSyncEngine?.stop();
		set({
			memoryFacts: [],
			threads: [],
			activeThreadId: "",
			threadMessages: {},
			threadSearchQuery: "",
			toolExecutionLogs: [],
			activeDiff: null,
			undoBatches: [],
			unconfirmedDraft: null,
			focusedEntity: null,
			pendingLaunchPrompt: null,
		});
	},

	addToolLog: (log) => {
		const newLog: ToolExecutionLog = {
			...log,
			id: `log-${Date.now()}`,
			timestamp: formatCopilotClinicTime(),
		};
		set((state) => ({ toolExecutionLogs: [newLog, ...state.toolExecutionLogs.slice(0, 49)] }));
	},

	setActiveDiff: (diff) => set({ activeDiff: diff }),
	applyActiveDiff: async () => {
		const diff = get().activeDiff;
		if (!diff) return false;
		if (diff.applied) return true;
		const rawMode = get().settings.runtimeMode;
		const runtime: "desktop_native" | "android_capacitor" | "web_browser" =
			rawMode === "desktop_native"
				? "desktop_native"
				: rawMode === "android_capacitor"
					? "android_capacitor"
					: "web_browser";
		const isReplace =
			diff.mode === "replace"
				? true
				: diff.mode === "overwrite"
					? false
					: Boolean(diff.beforeText && diff.beforeText.trim().length > 0);
		const toolName = isReplace ? "replace_file_content" : "write_clinical_file";
		const args = isReplace
			? { targetFile: diff.targetEntity, targetContent: diff.beforeText, replacementContent: diff.afterText }
			: { targetFile: diff.targetEntity, content: diff.afterText };
		const fileLabel = diff.targetEntity.split(/[/\\]/).pop() || diff.targetEntity;
		try {
			const res = await executeRemoteAgentAction({
				...(diff.callId ? { callId: diff.callId, decision: "confirm" as const } : {}),
				toolName,
				args,
				confirmed: true,
				...(get().activeThreadId ? { sessionId: get().activeThreadId } : {}),
				runtimeMode: runtime,
			});
			set((state) => ({ activeDiff: state.activeDiff ? { ...state.activeDiff, applied: res.ok } : null }));
			get().addToolLog({
				toolName,
				category: "workstation",
				status: res.ok ? "success" : "rejected",
				args,
				resultSummary: res.ok ? `Применен дифф: ${fileLabel}` : `Сбой диффа: ${res.errorText ?? "ошибка"}`,
			});
			showToast(
				res.ok ? "Изменения файла применены" : `Не удалось применить изменения: ${res.errorText ?? ""}`,
				res.ok ? "success" : "error",
			);
			return res.ok;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			set((state) => ({ activeDiff: state.activeDiff ? { ...state.activeDiff, applied: false } : null }));
			get().addToolLog({ toolName, category: "workstation", status: "rejected", args, resultSummary: `Ошибка сети при диффе: ${msg}` });
			showToast(`Ошибка сети при применении изменений: ${msg}`, "error");
			return false;
		}
	},
	rejectActiveDiff: () => set({ activeDiff: null }),
	setSettingsOpen: (open) => set({ isSettingsOpen: open }), setHistoryOpen: (open) => set({ isHistoryOpen: open }),
	setIsStudioOpen: (open) => set({ isStudioOpen: open }), setStudioOpen: (open) => set({ isStudioOpen: open }),
	setIsHudOpen: (open) => set({ isHudOpen: open }), setHudOpen: (open) => set({ isHudOpen: open }),
	expandToStudio: () => set({ isStudioOpen: true, isHudOpen: false }), collapseToHud: () => set({ isStudioOpen: false, isHudOpen: true }),
	registerUndoBatch: (batch) => {
		const record: CopilotUndoBatchRecord = {
			...batch,
			createdAt: batch.createdAt ?? new Date().toISOString(),
		};
		set((state) => {
			const filtered = state.undoBatches.filter((b) => b.undoBatchId !== record.undoBatchId);
			return { undoBatches: [record, ...filtered].slice(0, 12) };
		});
	},
	markUndoBatchOutcome: (undoBatchId, outcome) => {
		set((state) => ({
			undoBatches: state.undoBatches.map((b) =>
				b.undoBatchId === undoBatchId
					? {
							...b,
							revertedCount: outcome.revertedCount,
							skippedCount: outcome.skippedCount,
							isReverted: outcome.revertedCount > 0 && outcome.skippedCount === 0,
							isSettled: true,
						}
					: b,
			),
		}));
	},
	setFocusedEntity: (entity) => set({ focusedEntity: entity }),
	requestCopilotLaunch: (launch) => {
		const cleanedPrompt = launch.prompt.trim();
		if (!cleanedPrompt) return;
		const normalizedEntity: CopilotFocusedEntity | null | undefined =
			launch.focusedEntity === undefined
				? undefined
				: launch.focusedEntity === null
					? null
					: {
							...launch.focusedEntity,
							...(launch.focusedEntity.sourceView !== undefined
								? { sourceView: launch.focusedEntity.sourceView }
								: launch.sourceView !== undefined
									? { sourceView: launch.sourceView }
									: {}),
						};
		const activeOrgId = resolveActiveOfflineOrgScope(launch.organizationId);
		const normalized: CopilotPendingLaunchPrompt = {
			prompt: cleanedPrompt,
			organizationId: activeOrgId,
			...(normalizedEntity !== undefined ? { focusedEntity: normalizedEntity } : {}),
			...(launch.sourceView !== undefined ? { sourceView: launch.sourceView } : {}),
			...(launch.autoSend !== undefined ? { autoSend: launch.autoSend } : {}),
		};
		safeLocalStorageSetItem(buildOrgScopedStorageKey("dente_copilot_draft_text", activeOrgId), cleanedPrompt);
		set((state) => ({
			pendingLaunchPrompt: normalized,
			focusedEntity: normalizedEntity !== undefined ? normalizedEntity : state.focusedEntity,
		}));
	},
	consumePendingCopilotLaunch: () => {
		const current = get().pendingLaunchPrompt;
		if (!current) return null;
		set({ pendingLaunchPrompt: null });
		return current;
	},
}));

if (typeof window !== "undefined") {
	const syncAuthenticatedCopilot = (event?: Event) => {
		if (
			event &&
			"key" in event &&
			(event.key === "dente_organization_id" ||
				event.key === "dente_active_organization_id" ||
				event.key === "dental-crm:organization-id")
		) {
			reloadCopilotStateForActiveOrg();
		}
		if (!hasClinicalAuthToken()) {
			if (!isDemoShowcaseMode()) {
				useCopilotStore.getState().resetSessionState();
			}
			return;
		}
		const engine = getCrossDeviceSyncEngine();
		engine.start();
		void useCopilotStore.getState().hydrateSessionsFromBackend();
	};
	const initialSyncTimer = setTimeout(syncAuthenticatedCopilot, 50);
	if (typeof initialSyncTimer === "object" && initialSyncTimer !== null && "unref" in initialSyncTimer) {
		const unrefFn = Reflect.get(initialSyncTimer, "unref");
		if (typeof unrefFn === "function") Reflect.apply(unrefFn, initialSyncTimer, []);
	}
	window.addEventListener("dente:auth-updated", syncAuthenticatedCopilot);
	window.addEventListener("storage", syncAuthenticatedCopilot);
	let resizeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
	window.addEventListener("resize", () => {
		if (resizeDebounceTimer) clearTimeout(resizeDebounceTimer);
		resizeDebounceTimer = setTimeout(() => {
			const current = useCopilotStore.getState().settings.runtimeMode, detected = detectRuntimeEnvironment();
			if (current !== detected) useCopilotStore.getState().setRuntimeMode(detected);
		}, 150);
	});
}
