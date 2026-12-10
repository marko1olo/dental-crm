/**
 * useRealtimeSyncAndToastStore.ts — Изолированный Zustand v5 стор WS-статуса, Outbox и тостов (Wave W22 / 08F).
 *
 * КРИТИЧЕСКИЙ ИНВАРИАНТ ПРОИЗВОДИТЕЛЬНОСТИ:
 * - Полностью вынесен из корневого React Context (`AppLogicContext`).
 * - Любые частые события (тосты, обратный отсчёт rollback, тики WS/heartbeat, счётчик Outbox)
 *   мутируют ТОЛЬКО этот стор и вызывают **0 ре-рендеров** в `App.tsx`, `AppSidebar`,
 *   расписании (`useScheduleSurfaceStore`) и ЭМК (`useActivePatientWorkspaceStore`).
 * - Очередь тостов жёстко ограничена (`MAX_TOAST_QUEUE = 20`) для защиты от утечек памяти на 12ч смене.
 */

import { create } from "zustand";
import { type Updater, resolveUpdater } from "./updater";

export type RealtimeToastType = "success" | "error" | "info" | "warning";

export interface RealtimeToastAction {
	readonly label: string;
	readonly onAction: () => void;
	readonly ariaLabel?: string | undefined;
}

export interface RealtimeToastInput {
	readonly type: RealtimeToastType;
	readonly text: string;
	readonly duration?: number | undefined;
	readonly action?: RealtimeToastAction | undefined;
}

export interface ActiveToastEntry {
	readonly id: number;
	readonly type: RealtimeToastType;
	readonly text: string;
	readonly duration: number;
	readonly action?: RealtimeToastAction | undefined;
	readonly createdAtMs: number;
}

export type WsConnectionState = "connected" | "connecting" | "reconnecting" | "offline";

export const EMPTY_TOAST_QUEUE: readonly ActiveToastEntry[] = Object.freeze([]);
const MAX_TOAST_QUEUE = 20;

export interface RealtimeSyncAndToastState {
	readonly isOnline: boolean;
	readonly wsConnectionState: WsConnectionState;
	readonly wsTickSequence: number;
	readonly lastWsHeartbeatAtMs: number | null;
	readonly pendingOutboxCount: number;
	readonly pendingVisitSaveCount: number;
	readonly pendingSpeechChunkCount: number;
	readonly isSyncingOutbox: boolean;
	readonly isPendingVisitSyncing: boolean;
	readonly browserContinuityCritical: boolean;
	readonly lastSyncAtIso: string | null;
	readonly lastSyncError: string | null;
	readonly globalError: string | null;
	readonly uiPreferencesSyncError: string | null;
	readonly activeToast: ActiveToastEntry | null;
	readonly toastQueue: readonly ActiveToastEntry[];

	readonly pushToast: (input: RealtimeToastInput) => ActiveToastEntry;
	readonly dismissToast: (id?: number) => void;
	readonly clearToasts: () => void;
	readonly setIsOnline: (val: Updater<boolean>) => void;
	readonly setWsConnectionState: (status: WsConnectionState) => void;
	readonly recordWsHeartbeat: (timestampMs?: number) => void;
	readonly setPendingOutboxCount: (val: Updater<number>) => void;
	readonly setPendingVisitSaveCount: (val: Updater<number>) => void;
	readonly setPendingSpeechChunkCount: (val: Updater<number>) => void;
	readonly setIsSyncingOutbox: (syncing: boolean) => void;
	readonly setIsPendingVisitSyncing: (syncing: boolean) => void;
	readonly setBrowserContinuityCritical: (critical: boolean) => void;
	readonly setLastSyncResult: (lastSyncAtIso: string | null, lastSyncError: string | null) => void;
	readonly setGlobalError: (val: Updater<string | null>) => void;
	readonly setUiPreferencesSyncError: (val: Updater<string | null>) => void;
	readonly resetSyncAndToasts: () => void;
}

let toastIdSequence = 0;

function detectInitialOnlineState(): boolean {
	return typeof navigator === "undefined" ? true : navigator.onLine;
}

export const useRealtimeSyncAndToastStore = create<RealtimeSyncAndToastState>((set) => ({
	isOnline: detectInitialOnlineState(),
	wsConnectionState: detectInitialOnlineState() ? "connected" : "offline",
	wsTickSequence: 0,
	lastWsHeartbeatAtMs: null,
	pendingOutboxCount: 0,
	pendingVisitSaveCount: 0,
	pendingSpeechChunkCount: 0,
	isSyncingOutbox: false,
	isPendingVisitSyncing: false,
	browserContinuityCritical: false,
	lastSyncAtIso: null,
	lastSyncError: null,
	globalError: null,
	uiPreferencesSyncError: null,
	activeToast: null,
	toastQueue: EMPTY_TOAST_QUEUE,

	pushToast: (input) => {
		toastIdSequence += 1;
		const duration = input.duration ?? (input.action ? 5000 : 4000);
		const entry: ActiveToastEntry = {
			id: toastIdSequence,
			type: input.type,
			text: input.text,
			duration,
			...(input.action !== undefined ? { action: input.action } : {}),
			createdAtMs: Date.now(),
		};
		set((state) => {
			const nextQueue = [...state.toastQueue, entry];
			const boundedQueue =
				nextQueue.length > MAX_TOAST_QUEUE
					? nextQueue.slice(nextQueue.length - MAX_TOAST_QUEUE)
					: nextQueue;
			return {
				activeToast: entry,
				toastQueue: boundedQueue,
			};
		});
		return entry;
	},

	dismissToast: (id) =>
		set((state) => {
			if (state.activeToast === null && state.toastQueue.length === 0) {
				return state;
			}
			if (id === undefined) {
				const remaining = state.toastQueue.slice(0, -1);
				return {
					activeToast: null,
					toastQueue: remaining.length === 0 ? EMPTY_TOAST_QUEUE : remaining,
				};
			}
			const remaining = state.toastQueue.filter((item) => item.id !== id);
			const nextActive =
				state.activeToast?.id === id ? null : state.activeToast;
			return {
				activeToast: nextActive,
				toastQueue: remaining.length === 0 ? EMPTY_TOAST_QUEUE : remaining,
			};
		}),

	clearToasts: () =>
		set((state) =>
			state.activeToast === null && state.toastQueue.length === 0
				? state
				: { activeToast: null, toastQueue: EMPTY_TOAST_QUEUE },
		),

	setIsOnline: (val) =>
		set((state) => {
			const nextOnline = resolveUpdater(val, state.isOnline);
			if (state.isOnline === nextOnline) return state;
			return {
				isOnline: nextOnline,
				wsConnectionState: nextOnline
					? state.wsConnectionState === "offline"
						? "connected"
						: state.wsConnectionState
					: "offline",
			};
		}),

	setWsConnectionState: (wsConnectionState) =>
		set((state) =>
			state.wsConnectionState === wsConnectionState ? state : { wsConnectionState },
		),

	recordWsHeartbeat: (timestampMs) =>
		set((state) => ({
			wsTickSequence: state.wsTickSequence + 1,
			lastWsHeartbeatAtMs: timestampMs ?? Date.now(),
			wsConnectionState: state.isOnline ? "connected" : "offline",
		})),

	setPendingOutboxCount: (val) =>
		set((state) => {
			const next = Math.max(0, resolveUpdater(val, state.pendingOutboxCount));
			return state.pendingOutboxCount === next ? state : { pendingOutboxCount: next };
		}),

	setPendingVisitSaveCount: (val) =>
		set((state) => {
			const next = Math.max(0, resolveUpdater(val, state.pendingVisitSaveCount));
			return state.pendingVisitSaveCount === next ? state : { pendingVisitSaveCount: next };
		}),

	setPendingSpeechChunkCount: (val) =>
		set((state) => {
			const next = Math.max(0, resolveUpdater(val, state.pendingSpeechChunkCount));
			return state.pendingSpeechChunkCount === next
				? state
				: { pendingSpeechChunkCount: next };
		}),

	setIsSyncingOutbox: (isSyncingOutbox) =>
		set((state) =>
			state.isSyncingOutbox === isSyncingOutbox ? state : { isSyncingOutbox },
		),

	setIsPendingVisitSyncing: (isPendingVisitSyncing) =>
		set((state) =>
			state.isPendingVisitSyncing === isPendingVisitSyncing
				? state
				: { isPendingVisitSyncing },
		),

	setBrowserContinuityCritical: (browserContinuityCritical) =>
		set((state) =>
			state.browserContinuityCritical === browserContinuityCritical
				? state
				: { browserContinuityCritical },
		),

	setLastSyncResult: (lastSyncAtIso, lastSyncError) =>
		set((state) =>
			state.lastSyncAtIso === lastSyncAtIso && state.lastSyncError === lastSyncError
				? state
				: { lastSyncAtIso, lastSyncError },
		),

	setGlobalError: (val) =>
		set((state) => {
			const next = resolveUpdater(val, state.globalError);
			return state.globalError === next ? state : { globalError: next };
		}),

	setUiPreferencesSyncError: (val) =>
		set((state) => {
			const next = resolveUpdater(val, state.uiPreferencesSyncError);
			return state.uiPreferencesSyncError === next
				? state
				: { uiPreferencesSyncError: next };
		}),

	resetSyncAndToasts: () =>
		set({
			activeToast: null,
			toastQueue: EMPTY_TOAST_QUEUE,
			globalError: null,
			uiPreferencesSyncError: null,
			lastSyncError: null,
		}),
}));

export const selectActiveToast = (s: RealtimeSyncAndToastState): ActiveToastEntry | null =>
	s.activeToast;
export const selectIsOnline = (s: RealtimeSyncAndToastState): boolean => s.isOnline;
export const selectWsConnectionState = (s: RealtimeSyncAndToastState): WsConnectionState =>
	s.wsConnectionState;
export const selectPendingOutboxCount = (s: RealtimeSyncAndToastState): number =>
	s.pendingOutboxCount;
export const selectTotalPendingSyncCount = (s: RealtimeSyncAndToastState): number =>
	s.pendingOutboxCount + s.pendingVisitSaveCount + s.pendingSpeechChunkCount;
export const selectGlobalError = (s: RealtimeSyncAndToastState): string | null =>
	s.globalError;
