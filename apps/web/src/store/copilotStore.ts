/**
 * @file copilotStore.ts
 * @description SSOT Zustand store for DENTE AI Copilot: Settings, Trust Levels,
 * Dialog History & Threads, Long-term Clinical Memory, Tool Execution Logs & Diffs (Mandate 8b <= 450 lines).
 * Mandate 8wy: Strict Production vs Showcase separation via isDemoShowcaseMode().
 */

import { create } from "zustand";
import { logger } from "../utils/logger";
import { showToast } from "../components/GlobalToast";
import {
	safeLocalStorageGetJson,
	safeLocalStorageSetJson,
} from "../lib/safeLocalStorage";
import { hasClinicalAuthToken } from "../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../lib/demoMode";
import { type ContextTelemetryData, PRODUCTION_TELEMETRY, SHOWCASE_TELEMETRY } from "../components/copilot/telemetry/telemetryTypes";
import { SHOWCASE_MEMORY_FACTS, SHOWCASE_THREADS, SHOWCASE_TOOL_LOGS } from "./copilotShowcaseData";
import {
	createRemoteSession, deleteRemoteSession, executeRemoteAgentAction, fetchRemoteMessages,
	fetchRemoteSessions, fetchRemoteMemoryFacts, saveRemoteMemoryFacts, fetchRemoteSettings,
	saveRemoteSettings, generateSessionUuid, isSessionUuid, updateRemoteSession,
} from "./copilotSessionApi";
import {
	buildRemoteSettingsPayload,
	DEFAULT_SETTINGS,
	detectRuntimeEnvironment,
	getInitialCopilotState,
	sanitizeSettingsForLocalStorage,
} from "./copilotStoreDefaults";

export { DEFAULT_SETTINGS, detectRuntimeEnvironment, getInitialCopilotState, sanitizeSettingsForLocalStorage };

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
							patientName: patientName || "Пациент",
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
			patientName || "Новый пациент",
			query.slice(0, 60) || "Клинический диалог",
			cleanUuid ?? undefined,
		);
	}
	return resolvedServerSessionId;
}

export * from "./copilotStoreTypes";
import type {
	CopilotThread,
	AiMemoryFact,
	ToolExecutionLog,
	CopilotMessage,
	CopilotUnconfirmedDraft,
	CopilotUndoBatchRecord,
	CopilotStoreState,
} from "./copilotStoreTypes";

const initialState = getInitialCopilotState();
let copilotAuthEpoch = 0;

export const useCopilotStore = create<CopilotStoreState>((set, get) => ({
	settings: {
		...DEFAULT_SETTINGS,
		...sanitizeSettingsForLocalStorage({
			...DEFAULT_SETTINGS,
			...(safeLocalStorageGetJson("dente_copilot_settings", DEFAULT_SETTINGS) || {}),
		}),
		runtimeMode: detectRuntimeEnvironment(),
	},
	memoryFacts: initialState.memoryFacts,
	threads: initialState.threads,
	activeThreadId: initialState.activeThreadId,
	threadMessages: safeLocalStorageGetJson("dente_copilot_thread_messages", {}) || {},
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

	updateSettings: (patch) => {
		set((state) => {
			const next = { ...state.settings, ...patch };
			safeLocalStorageSetJson("dente_copilot_settings", sanitizeSettingsForLocalStorage(next));
			if (!isDemoShowcaseMode()) {
				const remotePayload = buildRemoteSettingsPayload(next);
				const rawByokKey = typeof patch.byokApiKey === "string" ? patch.byokApiKey.trim() : "";
				if (rawByokKey.length > 0 && next.modelRoutingMode === "custom_byok") {
					void saveRemoteSettings({ ...remotePayload, byokApiKey: rawByokKey });
				} else {
					void saveRemoteSettings(remotePayload);
				}
			}
			return { settings: next };
		});
	},

	setTrustLevel: (level) => { get().updateSettings({ trustLevel: level }); },
	setRuntimeMode: (mode) => { get().updateSettings({ runtimeMode: mode }); },
	refreshRuntimeEnvironment: () => { const detected = detectRuntimeEnvironment(); get().updateSettings({ runtimeMode: detected }); return detected; },
	updateTelemetry: (patch) => { set((state) => ({ telemetry: { ...state.telemetry, ...patch } })); },

	addMemoryFact: (category, fact) => {
		const newFact: AiMemoryFact = { id: `mem-${Date.now()}`, category, fact: fact.trim(), createdAt: new Date().toISOString().slice(0, 10) };
		set((state) => {
			const next = [newFact, ...state.memoryFacts];
			safeLocalStorageSetJson("dente_copilot_memory", next);
			if (!isDemoShowcaseMode()) void saveRemoteMemoryFacts(next);
			return { memoryFacts: next };
		});
	},

	updateMemoryFact: (id, fact, category) => {
		set((state) => {
			const next = state.memoryFacts.map((f) => (f.id === id ? { ...f, fact: fact.trim(), ...(category ? { category } : {}) } : f));
			safeLocalStorageSetJson("dente_copilot_memory", next);
			if (!isDemoShowcaseMode()) void saveRemoteMemoryFacts(next);
			return { memoryFacts: next };
		});
	},

	removeMemoryFact: (id) => {
		set((state) => {
			const next = state.memoryFacts.filter((f) => f.id !== id);
			safeLocalStorageSetJson("dente_copilot_memory", next);
			if (!isDemoShowcaseMode()) void saveRemoteMemoryFacts(next);
			return { memoryFacts: next };
		});
	},

	clearMemory: () => {
		set(() => {
			safeLocalStorageSetJson("dente_copilot_memory", []);
			if (!isDemoShowcaseMode()) void saveRemoteMemoryFacts([]);
			return { memoryFacts: [] };
		});
	},

	createThread: (patientName = "Новый пациент", title = "Новый клинический диалог", patientId?: string) => {
		const newId = generateSessionUuid();
		const nowTime = new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", hour12: false });
		const newThread: CopilotThread = {
			id: newId,
			title,
			updatedAt: nowTime,
			createdAt: new Date().toISOString(),
			patientName,
			...(patientId ? { patientId } : {}),
			messageCount: 0,
		};
		set((state) => {
			const next = [newThread, ...state.threads];
			safeLocalStorageSetJson("dente_copilot_threads", next);
			return { threads: next, activeThreadId: newId };
		});
		if (!isDemoShowcaseMode()) {
			void createRemoteSession({ id: newId, patientId: patientId || null, title, summary: title, activeView: "Одонтограмма" });
		}
		return newId;
	},

	selectThread: (id) => {
		set({ activeThreadId: id, isHistoryOpen: false });
		if (isSessionUuid(id)) void get().loadThreadMessages(id);
	},

	deleteThread: (id) => {
		let nextPinnedIds: string[] | null = null;
		set((state) => {
			const next = state.threads.filter((t) => t.id !== id);
			safeLocalStorageSetJson("dente_copilot_threads", next);
			const activeId = state.activeThreadId === id ? (next[0]?.id || "") : state.activeThreadId;
			const pinnedIds = next.filter((t) => t.pinned).map((t) => t.id);
			const prevPinned = state.settings.pinnedThreadIds ?? [];
			if (pinnedIds.length !== prevPinned.length || pinnedIds.some((pid, i) => pid !== prevPinned[i])) {
				nextPinnedIds = pinnedIds;
				const nextSettings = { ...state.settings, pinnedThreadIds: pinnedIds };
				safeLocalStorageSetJson("dente_copilot_settings", sanitizeSettingsForLocalStorage(nextSettings));
				return { threads: next, activeThreadId: activeId, settings: nextSettings };
			}
			return { threads: next, activeThreadId: activeId };
		});
		if (!isDemoShowcaseMode()) {
			if (nextPinnedIds !== null) void saveRemoteSettings({ pinnedThreadIds: nextPinnedIds });
			if (isSessionUuid(id)) void deleteRemoteSession(id);
		}
	},

	clearThreads: () => {
		const uuidsToDelete = get().threads.map((t) => t.id).filter((id) => isSessionUuid(id));
		set((state) => {
			safeLocalStorageSetJson("dente_copilot_threads", []);
			safeLocalStorageSetJson("dente_copilot_thread_messages", {});
			const nextSettings = { ...state.settings, pinnedThreadIds: [] };
			safeLocalStorageSetJson("dente_copilot_settings", sanitizeSettingsForLocalStorage(nextSettings));
			return { threads: [], activeThreadId: "", threadMessages: {}, settings: nextSettings };
		});
		if (!isDemoShowcaseMode()) {
			void saveRemoteSettings({ pinnedThreadIds: [] });
			for (const id of uuidsToDelete) void deleteRemoteSession(id);
		}
	},

	togglePinThread: (id) => {
		let nextPinnedIds: string[] = [];
		set((state) => {
			const next = state.threads.map((t) => (t.id === id ? { ...t, pinned: !t.pinned } : t));
			safeLocalStorageSetJson("dente_copilot_threads", next);
			nextPinnedIds = next.filter((t) => t.pinned).map((t) => t.id);
			const nextSettings = { ...state.settings, pinnedThreadIds: nextPinnedIds };
			safeLocalStorageSetJson("dente_copilot_settings", sanitizeSettingsForLocalStorage(nextSettings));
			return { threads: next, settings: nextSettings };
		});
		if (!isDemoShowcaseMode()) void saveRemoteSettings({ pinnedThreadIds: nextPinnedIds });
	},

	renameThread: (id, title) => {
		set((state) => {
			const next = state.threads.map((t) => (t.id === id ? { ...t, title } : t));
			safeLocalStorageSetJson("dente_copilot_threads", next);
			return { threads: next };
		});
		if (!isDemoShowcaseMode() && isSessionUuid(id)) void updateRemoteSession(id, { summary: title });
	},

	setThreadSearchQuery: (query) => set({ threadSearchQuery: query }),

	saveThreadMessages: (threadId, messages) => {
		const nowTime = new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", hour12: false });
		set((state) => {
			const nextMessages = { ...state.threadMessages, [threadId]: messages };
			safeLocalStorageSetJson("dente_copilot_thread_messages", nextMessages);
			const last = Array.isArray(messages) && messages.length > 0 ? messages[messages.length - 1] : undefined;
			const lastPreview = last ? String(last.text || last.content || "").trim().slice(0, 120) : "";
			const hasThread = state.threads.some((t) => t.id === threadId);
			const nextThreads = hasThread
				? state.threads.map((t) =>
						t.id === threadId ? { ...t, messageCount: messages.length, updatedAt: nowTime, ...(lastPreview ? { previewText: lastPreview } : {}) } : t,
					)
				: state.threads;
			if (hasThread) safeLocalStorageSetJson("dente_copilot_threads", nextThreads);
			return { threadMessages: nextMessages, ...(hasThread ? { threads: nextThreads } : {}) };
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
				safeLocalStorageSetJson("dente_copilot_memory", remoteFacts);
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
					// Keep only non-UUID local drafts or brand-new optimistic sessions (< 30s old)
					const createdMs = Date.parse(local.createdAt ?? "");
					const isFreshOptimistic = Number.isFinite(createdMs) && nowMs - createdMs < 30_000;
					if (!isSessionUuid(local.id) || isFreshOptimistic) {
						merged.push(local);
					}
				}
				const nextActiveId =
					state.activeThreadId && merged.some((t) => t.id === state.activeThreadId)
						? state.activeThreadId
						: (merged[0]?.id || "");
				safeLocalStorageSetJson("dente_copilot_threads", merged);
				return { threads: merged, activeThreadId: nextActiveId };
			});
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
					const { byokApiKey: _ignoredRemoteKey, ...safeRemoteSettings } = remoteSettings;
					const merged = {
						...state.settings,
						...safeRemoteSettings,
						byokApiKey: state.settings.byokApiKey,
					};
					safeLocalStorageSetJson("dente_copilot_settings", sanitizeSettingsForLocalStorage(merged));
					const rawPinned = (remoteSettings as { pinnedThreadIds?: unknown }).pinnedThreadIds;
					if (Array.isArray(rawPinned)) {
						const pinnedSet = new Set(rawPinned.filter((x): x is string => typeof x === "string"));
						const syncedThreads = state.threads.map((t) => ({ ...t, pinned: pinnedSet.has(t.id) }));
						safeLocalStorageSetJson("dente_copilot_threads", syncedThreads);
						return { settings: merged, threads: syncedThreads };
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
		const reqEpoch = copilotAuthEpoch;
		try {
			const remoteMsgs = await fetchRemoteMessages(threadId);
			if (reqEpoch !== copilotAuthEpoch || !hasClinicalAuthToken()) return cached || [];
			if (Array.isArray(remoteMsgs) && remoteMsgs.length > 0) {
				const parsed: CopilotMessage[] = (remoteMsgs as unknown[]).map((raw: unknown, idx: number): CopilotMessage => {
					const m = (typeof raw === "object" && raw !== null ? raw : {}) as {
						id?: string;
						role?: "user" | "assistant" | "system";
						content?: string;
						text?: string;
						createdAt?: string;
						toolCalls?: unknown;
					};
					return {
						id: m.id || `msg-${idx}`,
						role: m.role === "assistant" || m.role === "system" ? m.role : "user",
						text: m.content || m.text || "",
						timestamp: m.createdAt
							? new Date(m.createdAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", hour12: false })
							: "10:00",
						toolCalls: m.toolCalls,
					};
				});
				set((state) => {
					const next = { ...state.threadMessages, [threadId]: parsed };
					safeLocalStorageSetJson("dente_copilot_thread_messages", next);
					return { threadMessages: next };
				});
				return parsed;
			}
			if (Array.isArray(remoteMsgs) && remoteMsgs.length === 0) {
				set((state) => {
					const next = { ...state.threadMessages, [threadId]: [] };
					safeLocalStorageSetJson("dente_copilot_thread_messages", next);
					return { threadMessages: next };
				});
				return [];
			}
		} catch (err) {
			logger.warn("[copilotStore] Offline fallback for thread messages:", err);
		}
		return cached || [];
	},

	resetSessionState: () => {
		copilotAuthEpoch += 1;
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
		});
	},

	addToolLog: (log) => {
		const newLog: ToolExecutionLog = {
			...log,
			id: `log-${Date.now()}`,
			timestamp: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", hour12: false }),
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
		const isReplace = Boolean(diff.beforeText && !diff.beforeText.startsWith("(") && diff.beforeText.trim().length > 0);
		const toolName = isReplace ? "replace_file_content" : "write_clinical_file";
		const args = isReplace
			? { targetFile: diff.targetEntity, targetContent: diff.beforeText, replacementContent: diff.afterText }
			: { filePath: diff.targetEntity, content: diff.afterText };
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
				res.ok ? "Изменения файла успешно применены" : `Не удалось применить изменения: ${res.errorText ?? ""}`,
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
						}
					: b,
			),
		}));
	},
}));

if (typeof window !== "undefined") {
	const syncAuthenticatedCopilot = () => {
		if (!hasClinicalAuthToken()) {
			if (!isDemoShowcaseMode()) {
				useCopilotStore.getState().resetSessionState();
			}
			return;
		}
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
