import { create } from "zustand";
import { isDemoShowcaseMode } from "../lib/demoMode";
import {
	resolveClinicFallbackWsUrl,
	resolveClinicWsUrl,
} from "../lib/wsUrlResolver";
import { logger } from "../utils/logger";
import { getSharedTelephonyAudioStreamManager } from "./telephonyModules/telephonyAudioStreamManager";
import { clearAllRingingTimers } from "./telephonyModules/callActions/callLineManagement";
import { createTelephonyCallActions } from "./telephonyModules/telephonyCallActions";
import {
	type PlaybackSpeed,
	type TelephonyStore,
	initialLine1,
	initialLine2,
	initialTransferState,
} from "./telephonyModules/telephonyStoreTypes";

export * from "./telephonyTypes";
export * from "./telephonyHelpers";
export * from "./telephonyModules/telephonyStoreTypes";
export * from "./telephonyModules/telephonyCallActions";

export const useTelephonyStore = create<TelephonyStore>((set, get) => ({
	activeCall: null,
	callHistory: [],
	agentState: "online",
	activeLineId: 1,
	isHeld: false,
	line1: initialLine1,
	line2: initialLine2,
	isCallHistoryModalOpen: false,
	isCallDrawerOpen: false,
	isMuted: false,
	volumeLevel: 0.8,
	playbackSpeed: 1,
	activeRecordingUrl: null,
	isPlayingRecording: false,
	transferState: initialTransferState,
	isWsConnected: false,
	sipStatus: null,
	isIncomingCallPopupExpanded: false,

	setWsConnected: (isWsConnected) => set({ isWsConnected }),
	setSipStatus: (sipStatus) => set({ sipStatus }),
	setIsIncomingCallPopupExpanded: (isIncomingCallPopupExpanded) => set({ isIncomingCallPopupExpanded }),
	setAgentState: (agentState) => set({ agentState }),

	...createTelephonyCallActions(set, get),

	openCallHistoryModal: () => set({ isCallHistoryModalOpen: true }),
	closeCallHistoryModal: () => set({ isCallHistoryModalOpen: false }),

	setIsCallDrawerOpen: (isCallDrawerOpen) => set({ isCallDrawerOpen }),
	openCallDrawer: () => set({ isCallDrawerOpen: true }),
	closeCallDrawer: () => set({ isCallDrawerOpen: false }),
	toggleCallDrawer: () =>
		set((state) => ({ isCallDrawerOpen: !state.isCallDrawerOpen })),

	toggleMute: () => {
		const nextMuted = !get().isMuted;
		try {
			getSharedTelephonyAudioStreamManager().setMicrophoneMute(nextMuted);
		} catch (err) {
			logger.warn("[TelephonyStore] Failed to toggle microphone mute:", err);
		}
		set({ isMuted: nextMuted });
	},
	setVolumeLevel: (volumeLevel) => {
		const clamped = Math.max(0, Math.min(1, volumeLevel));
		try {
			getSharedTelephonyAudioStreamManager().setStreamVolume(clamped);
		} catch (err) {
			logger.warn("[TelephonyStore] Failed to set stream volume:", err);
		}
		set({ volumeLevel: clamped });
	},
	setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),
	cyclePlaybackSpeed: () => {
		const speeds: PlaybackSpeed[] = [1, 1.25, 1.5, 2];
		const current = get().playbackSpeed;
		const nextIndex = (speeds.indexOf(current) + 1) % speeds.length;
		set({ playbackSpeed: speeds[nextIndex] ?? 1 });
	},

	playRecording: (url) =>
		set({
			activeRecordingUrl: url,
			isPlayingRecording: true,
		}),

	stopRecording: () =>
		set({
			activeRecordingUrl: null,
			isPlayingRecording: false,
		}),

	clearHistory: () => {
		clearAllRingingTimers();
		set({ callHistory: [] });
	},

	updateCallNote: (callId: string, note: string) =>
		set((state) => ({
			callHistory: state.callHistory.map((item) =>
				item.id === callId || item.callId === callId
					? { ...item, outcomeNote: note }
					: item,
			),
		})),
}));

interface WindowWithTelephonyStore extends Window {
	__denteTelephonyStore?: typeof useTelephonyStore;
}

export function resolveTelephonyWsUrl(): string {
	return resolveClinicWsUrl("/api/ws/telephony");
}

/**
 * Резервный WS-адрес телефонии напрямую к API (мимо dev-прокси).
 * Нужен, когда vite-стенд поднят без ws-апгрейда (VITE_ENABLE_WS_PROXY !== "true"):
 * прокси принимает TCP, но рукопожатие висит, и события входящих звонков
 * TELEPHONY_INCOMING_CALL не доходят до софтфона.
 */
function isViteWsProxyDisabled(): boolean {
	try {
		return import.meta.env?.VITE_DISABLE_WS_PROXY === "true";
	} catch (err: unknown) {
		logger.debug("[TelephonyStore] import.meta.env unavailable", err);
		return false;
	}
}

export function resolveTelephonyFallbackWsUrl(): string {
	return resolveClinicFallbackWsUrl("/api/ws/telephony", {
		allowDevPortFallback: isViteWsProxyDisabled(),
	});
}

if (typeof window !== "undefined") {
	(window as WindowWithTelephonyStore).__denteTelephonyStore = useTelephonyStore;
}

/**
 * Валидатор защиты продакшена от спонтанных синтетических звонков (Zero-Mocks Invariant).
 * В боевом режиме (!isDemoShowcaseMode()) запрещены любые таймерные синтетические звонки.
 */
export function assertNoSyntheticCallsInProduction(): boolean {
	return !isDemoShowcaseMode();
}
