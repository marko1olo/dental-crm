import type { StoreApi } from "zustand";
import { logger } from "../../../utils/logger.js";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { normalizePhone } from "../../telephonyHelpers";
import { getSharedTelephonyAudioStreamManager } from "../telephonyAudioStreamManager";
import {
	type CallHistoryItem,
	type IncomingCallPayload,
	type TelephonyStore,
	initialLine1,
	initialLine2,
	initialTransferState,
} from "../telephonyStoreTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

let telephonyCallSeq = 0;
const ringingTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function clearRingingTimer(callId: string | null | undefined): void {
	if (!callId) return;
	const timer = ringingTimers.get(callId);
	if (timer) {
		clearTimeout(timer);
		ringingTimers.delete(callId);
	}
}

export function clearAllRingingTimers(): void {
	for (const timer of ringingTimers.values()) {
		clearTimeout(timer);
	}
	ringingTimers.clear();
}

export function getActiveRingingTimerCount(): number {
	return ringingTimers.size;
}

function syncLineMicrophoneMute(muted: boolean): void {
	try {
		getSharedTelephonyAudioStreamManager().setMicrophoneMute(muted);
	} catch (err) {
		logger.warn("[TelephonyStore] Failed to sync line microphone mute state", { err, muted });
	}
}

export type SetState = StoreApi<TelephonyStore>["setState"];
export type GetState = StoreApi<TelephonyStore>["getState"];

/**
 * Управление телефонными линиями, удержанием (Hold) и регистрацией входящих звонков.
 * Обеспечивает мгновенное переключение между Линией 1 и Линией 2 без потери звука и состояния.
 */
export function createCallLineManagementActions(set: SetState, get: GetState) {
	return {
		switchLine: (targetLineId: 1 | 2) => {
			const { activeLineId, line1, line2, isMuted } = get();
			if (activeLineId === targetLineId) return;

			let updatedLine1 = { ...line1 };
			let updatedLine2 = { ...line2 };

			if (activeLineId === 1 && line1.state === "connected") {
				updatedLine1 = { ...line1, state: "held" };
			} else if (activeLineId === 2 && line2.state === "connected") {
				updatedLine2 = { ...line2, state: "held" };
			}

			const targetLine = targetLineId === 1 ? updatedLine1 : updatedLine2;
			syncLineMicrophoneMute(targetLine.state === "held" ? true : isMuted);

			set({
				activeLineId: targetLineId,
				line1: updatedLine1,
				line2: updatedLine2,
				activeCall: targetLine.call,
				isHeld: targetLine.state === "held",
			});
		},

		holdCall: () => {
			const { activeLineId, line1, line2 } = get();
			syncLineMicrophoneMute(true);
			if (activeLineId === 1 && line1.call) {
				set({ isHeld: true, line1: { ...line1, state: "held" } });
			} else if (activeLineId === 2 && line2.call) {
				set({ isHeld: true, line2: { ...line2, state: "held" } });
			} else {
				set({ isHeld: true });
			}
		},

		unholdCall: () => {
			const { activeLineId, line1, line2, isMuted } = get();
			syncLineMicrophoneMute(isMuted);
			if (activeLineId === 1 && line1.call) {
				set({ isHeld: false, line1: { ...line1, state: "connected" } });
			} else if (activeLineId === 2 && line2.call) {
				set({ isHeld: false, line2: { ...line2, state: "connected" } });
			} else {
				set({ isHeld: false });
			}
		},

		toggleHold: () => {
			if (get().isHeld) get().unholdCall();
			else get().holdCall();
		},

		triggerIncomingCall: (call: IncomingCallPayload) => {
			if (!isDemoShowcaseMode() && (!call.phone || call.phone.trim().length < 4)) {
				logger.warn("[TelephonyStore] Production reject: call without valid phone number is prohibited.");
				return;
			}

			let patientId = call.patientId;
			let patientName = call.patientName;
			let phone = call.phone;

			// В демо-режиме не подставляем вымышленных пациентов (Мандат DEF-TEL-01)
			// При отсутствии переданного имени не выдумываем ФИО, сохраняем честный номер абонента
			if (isDemoShowcaseMode()) {
				if (!phone || phone.trim().length < 4) {
					phone = "+7 916 234-56-78";
				}
			}

			const effectiveCall: IncomingCallPayload = {
				...call,
				patientId,
				patientName,
				phone,
			};

			const state = get();
			const now = Date.now();

			const latestHistory = state.callHistory[0];
			if (
				latestHistory &&
				latestHistory.status === "ringing" &&
				!latestHistory.actionTaken &&
				latestHistory.callStartedAt &&
				now - latestHistory.callStartedAt < 2000 &&
				((effectiveCall.callId && latestHistory.callId === effectiveCall.callId) ||
					(!effectiveCall.callId && latestHistory.phone === effectiveCall.phone))
			) {
				return;
			}

			const normalizedPhone = normalizePhone(effectiveCall.phone) || effectiveCall.phone;
			const id = effectiveCall.callId || `call-${now}-${++telephonyCallSeq}`;
			const callStartedAt = effectiveCall.callStartedAt ?? now;
			const incomingPayload: IncomingCallPayload = {
				...effectiveCall,
				phone: normalizedPhone,
				id,
				status: effectiveCall.status ?? "ringing",
				callStartedAt,
			};

			const historyItem: CallHistoryItem = {
				...incomingPayload,
				id,
				status: call.status ?? "ringing",
				callStartedAt,
				actionTaken: undefined,
				transcript: undefined,
			};

			if (typeof window !== "undefined") {
				try {
					emitClinicEvent("telephony:incoming-call", historyItem);
				} catch (err) {
					logger.warn("[TelephonyStore] Failed to emit incoming call clinic event", { err, callId: historyItem.id });
				}
			}

			let assignedLineId: 1 | 2 = 1;
			let updatedLine1 = { ...state.line1 };
			let updatedLine2 = { ...state.line2 };
			let replacedCallId: string | null = null;

			if (state.line1.state === "idle") {
				assignedLineId = 1;
				replacedCallId = state.line1.call?.id || state.line1.call?.callId || null;
				updatedLine1 = { lineId: 1, call: incomingPayload, state: "ringing", durationSeconds: 0, isMuted: false };
			} else if (state.line2.state === "idle") {
				assignedLineId = 2;
				replacedCallId = state.line2.call?.id || state.line2.call?.callId || null;
				updatedLine2 = { lineId: 2, call: incomingPayload, state: "ringing", durationSeconds: 0, isMuted: false };
			} else {
				assignedLineId = state.activeLineId === 1 ? 2 : 1;
				if (assignedLineId === 2) {
					replacedCallId = state.line2.call?.id || state.line2.call?.callId || null;
					updatedLine2 = { lineId: 2, call: incomingPayload, state: "ringing", durationSeconds: 0, isMuted: false };
				} else {
					replacedCallId = state.line1.call?.id || state.line1.call?.callId || null;
					updatedLine1 = { lineId: 1, call: incomingPayload, state: "ringing", durationSeconds: 0, isMuted: false };
				}
			}

			if (replacedCallId && replacedCallId !== id) {
				clearRingingTimer(replacedCallId);
			}

			const isCurrentlyInCall = Boolean(
				state.activeCall &&
					(state.activeCall.status === "connected" ||
						state.activeCall.status === "answered" ||
						state.line1.state === "connected" ||
						state.line2.state === "connected"),
			);

			set({
				activeCall: isCurrentlyInCall ? state.activeCall : incomingPayload,
				activeLineId: isCurrentlyInCall ? state.activeLineId : assignedLineId,
				line1: updatedLine1,
				line2: updatedLine2,
				callHistory: [historyItem, ...state.callHistory.slice(0, 49)],
				transferState: initialTransferState,
			});

			// Авто-перевод звонка в missed/idle при отсутствии серверных событий дольше 90с
			clearRingingTimer(id);
			if (typeof window !== "undefined") {
				const timer = setTimeout(() => {
					ringingTimers.delete(id);
					const current = get();
					const isStillRinging =
						(current.activeCall && (current.activeCall.id === id || current.activeCall.callId === id) && current.activeCall.status === "ringing") ||
						(current.line1.call && (current.line1.call.id === id || current.line1.call.callId === id) && current.line1.state === "ringing") ||
						(current.line2.call && (current.line2.call.id === id || current.line2.call.callId === id) && current.line2.state === "ringing");

					if (isStillRinging) {
						const updatedHistory = current.callHistory.map((item) =>
							item.id === id || item.callId === id
								? { ...item, status: "missed" as const, actionTaken: "missed" as const }
								: item,
						);
						const nextL1 =
							current.line1.call && (current.line1.call.id === id || current.line1.call.callId === id)
								? initialLine1
								: current.line1;
						const nextL2 =
							current.line2.call && (current.line2.call.id === id || current.line2.call.callId === id)
								? initialLine2
								: current.line2;

						set({
							activeCall:
								current.activeCall && (current.activeCall.id === id || current.activeCall.callId === id)
									? null
									: current.activeCall,
							line1: nextL1,
							line2: nextL2,
							callHistory: updatedHistory,
							transferState: initialTransferState,
						});
					}
				}, 90_000);
				if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
					timer.unref();
				}
				ringingTimers.set(id, timer);
			}
		},

		startOutboundCall: (call: IncomingCallPayload) => {
			const state = get();
			const now = Date.now();
			const normalizedPhone = normalizePhone(call.phone) || call.phone;
			const id = call.callId || `outbound-${now}-${++telephonyCallSeq}`;
			const callStartedAt = call.callStartedAt ?? now;
			const outboundPayload: IncomingCallPayload = {
				...call,
				phone: normalizedPhone,
				id,
				direction: "outbound",
				status: "ringing",
				callStartedAt,
			};

			const historyItem: CallHistoryItem = {
				...outboundPayload,
				id,
				direction: "outbound",
				status: "ringing",
				callStartedAt,
				actionTaken: undefined,
				transcript: undefined,
			};

			let assignedLineId: 1 | 2 = 1;
			let updatedLine1 = { ...state.line1 };
			let updatedLine2 = { ...state.line2 };
			let replacedCallId: string | null = null;

			if (state.line1.state === "idle") {
				assignedLineId = 1;
				replacedCallId = state.line1.call?.id || state.line1.call?.callId || null;
				updatedLine1 = { lineId: 1, call: outboundPayload, state: "ringing", durationSeconds: 0, isMuted: false };
			} else if (state.line2.state === "idle") {
				assignedLineId = 2;
				replacedCallId = state.line2.call?.id || state.line2.call?.callId || null;
				updatedLine2 = { lineId: 2, call: outboundPayload, state: "ringing", durationSeconds: 0, isMuted: false };
			} else {
				assignedLineId = state.activeLineId === 1 ? 1 : 2;
				if (assignedLineId === 2) {
					replacedCallId = state.line2.call?.id || state.line2.call?.callId || null;
					updatedLine2 = { lineId: 2, call: outboundPayload, state: "ringing", durationSeconds: 0, isMuted: false };
				} else {
					replacedCallId = state.line1.call?.id || state.line1.call?.callId || null;
					updatedLine1 = { lineId: 1, call: outboundPayload, state: "ringing", durationSeconds: 0, isMuted: false };
				}
			}

			if (replacedCallId && replacedCallId !== id) {
				clearRingingTimer(replacedCallId);
			}

			set({
				activeCall: outboundPayload,
				activeLineId: assignedLineId,
				line1: updatedLine1,
				line2: updatedLine2,
				callHistory: [historyItem, ...state.callHistory.slice(0, 49)],
				transferState: initialTransferState,
			});
		},
	};
}
