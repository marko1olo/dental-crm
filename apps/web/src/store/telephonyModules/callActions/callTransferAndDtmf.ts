import type { StoreApi } from "zustand";
import { extractErrorMessageFromPayload, isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { logger } from "../../../utils/logger.js";
import { showToast } from "../../../components/GlobalToast";
import {
	readDenteClinicToken,
	readDenteStaffToken,
} from "../../../lib/safeLocalStorage";
import { getSharedTelephonyAudioStreamManager } from "../telephonyAudioStreamManager";
import { clearRingingTimer } from "./callLineManagement";
import {
	type CallHistoryItem,
	type CallTransferType,
	type TelephonyStore,
	SLA_CALLBACK_WINDOW_MS,
	initialLine1,
	initialLine2,
	initialTransferState,
} from "../telephonyStoreTypes";
import { fetchCallHistoryAction } from "../telephonySlaAndLeadActions";

let acutePainCallSeq = 0;

export type SetState = StoreApi<TelephonyStore>["setState"];
export type GetState = StoreApi<TelephonyStore>["getState"];

/**
 * Перевод звонка (Transfer) на врача/администратора, фиксация исходов,
 * экстренная регистрация острой боли и завершение разговора (End Call).
 */
export function createCallTransferAndDtmfActions(set: SetState, get: GetState) {
	return {
		endCall: (recordingUrl?: string | null) => {
			const { activeCall, callHistory, activeLineId, line1, line2 } = get();
			if (!activeCall) return;

			const endedAt = Date.now();
			const updatedCallId = activeCall.id || activeCall.callId;
			clearRingingTimer(updatedCallId);
			const resolvedRecUrl = recordingUrl || activeCall.recordingUrl || undefined;
			const finalDuration =
				typeof activeCall.durationSeconds === "number" && activeCall.durationSeconds > 0
					? activeCall.durationSeconds
					: Math.max(0, Math.floor((endedAt - (activeCall.callStartedAt || endedAt)) / 1000));

			const updatedHistory = callHistory.map((item) =>
				(updatedCallId && (item.id === updatedCallId || item.callId === updatedCallId)) ||
				item.phone === activeCall.phone
					? {
							...item,
							status: "ended" as const,
							actionTaken: item.actionTaken || ("accepted" as const),
							recordingUrl: resolvedRecUrl || item.recordingUrl,
							endedAt,
							durationSeconds: finalDuration,
						}
					: item,
			);

			const nextL1 = activeLineId === 1 ? initialLine1 : line1;
			const nextL2 = activeLineId === 2 ? initialLine2 : line2;
			if (nextL1.state === "idle" && nextL2.state === "idle") {
				try {
					getSharedTelephonyAudioStreamManager().dispose();
				} catch (err) {
					logger.warn("[Telephony] Failed to dispose audio stream manager on endCall:", err);
				}
			}

			set({
				activeCall: null,
				line1: nextL1,
				line2: nextL2,
				callHistory: updatedHistory,
			});

			// Full stack CTI propagation: persist call completion in PostgreSQL 18 and refresh journal
			try {
				const staffToken = readDenteStaffToken();
				const clinicToken = readDenteClinicToken();
				const idempotencyKey =
					typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
						? crypto.randomUUID()
						: undefined;
				void fetch("/api/telephony/calls/end", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
						...(staffToken ? { "x-dente-staff-token": staffToken } : {}),
						...(clinicToken ? { "x-dente-clinic-token": clinicToken } : {}),
					},
					body: JSON.stringify({
						callId: updatedCallId,
						phone: activeCall.phone,
						patientId: activeCall.patientId || undefined,
						durationSeconds: finalDuration,
						recordingUrl: resolvedRecUrl,
						notes: activeCall.patientName ? `Пациент: ${activeCall.patientName}` : undefined,
					}),
				})
					.then(async (res) => {
						if (!res.ok) {
							logger.warn(`[callTransferAndDtmf] /api/telephony/calls/end returned HTTP ${res.status}`);
						}
						await fetchCallHistoryAction(set, get);
					})
					.catch((err: unknown) => {
						logger.warn("[callTransferAndDtmf] Failed to notify backend of call end:", err);
					});
			} catch (err: unknown) {
				logger.warn("[callTransferAndDtmf] Unexpected error initiating call end request:", err);
			}
		},

		recordCallOutcome: (outcome: NonNullable<CallHistoryItem["outcome"]>, note?: string) => {
			const { activeCall, callHistory, activeLineId, line1, line2 } = get();
			const now = Date.now();
			const callbackDueAt =
				outcome === "callback_15m"
					? new Date(now + SLA_CALLBACK_WINDOW_MS).toISOString()
					: undefined;

			let updatedHistory = [...callHistory];
			let nextL1 = line1;
			let nextL2 = line2;
			if (activeCall) {
				const updatedCallId = activeCall.id || activeCall.callId;
				clearRingingTimer(updatedCallId);
				nextL1 = activeLineId === 1 ? initialLine1 : line1;
				nextL2 = activeLineId === 2 ? initialLine2 : line2;
				let found = false;
				updatedHistory = callHistory.map((item) => {
					if (
						(updatedCallId && (item.id === updatedCallId || item.callId === updatedCallId)) ||
						item.phone === activeCall.phone
					) {
						found = true;
						return {
							...item,
							status: outcome === "rejected" || outcome === "spam" ? ("rejected" as const) : ("answered" as const),
							actionTaken: outcome,
							outcome,
							outcomeNote: note || item.outcomeNote,
							callbackDueAt: callbackDueAt || item.callbackDueAt,
						};
					}
					return item;
				});

				const fallbackFirst = callHistory[0];
				if (!found && fallbackFirst) {
					updatedHistory[0] = {
						...fallbackFirst,
						status: outcome === "rejected" || outcome === "spam" ? ("rejected" as const) : ("answered" as const),
						actionTaken: outcome,
						outcome,
						outcomeNote: note || fallbackFirst.outcomeNote,
						callbackDueAt: callbackDueAt || fallbackFirst.callbackDueAt,
					};
				}
			}

			set({
				activeCall: null,
				line1: nextL1,
				line2: nextL2,
				callHistory: updatedHistory,
				transferState: initialTransferState,
			});
		},

		logAcutePainCall: (phone: string, patientName?: string, reason?: string) => {
			const now = Date.now();
			const item: CallHistoryItem = {
				id: `pain-${now}-${++acutePainCallSeq}`,
				phone,
				patientId: null,
				patientName: patientName || "Пациент с острой болью",
				status: "answered",
				actionTaken: "accepted",
				acutePain: true,
				callStartedAt: now,
				outcomeNote: reason || "Срочный звонок: острая зубная боль",
			};
			set((state) => ({
				callHistory: [item, ...state.callHistory.slice(0, 49)],
			}));
		},

		startCallTransfer: (targetExtension: string, transferType: CallTransferType = "blind") => {
			const { activeCall, callHistory, activeLineId, line1, line2 } = get();
			const updatedCallId = activeCall?.id || activeCall?.callId;
			if (transferType === "blind") {
				clearRingingTimer(updatedCallId);
				const updatedHistory = callHistory.map((item) =>
					(updatedCallId && (item.id === updatedCallId || item.callId === updatedCallId)) ||
					(activeCall && item.phone === activeCall.phone)
						? {
								...item,
								actionTaken: "transferred" as const,
								outcome: "transferred" as const,
								transferTarget: targetExtension,
								outcomeNote: `Переведён на доб. ${targetExtension}`,
							}
						: item,
				);

				const nextL1 = activeLineId === 1 ? initialLine1 : line1;
				const nextL2 = activeLineId === 2 ? initialLine2 : line2;
				if (nextL1.state === "idle" && nextL2.state === "idle") {
					try {
						getSharedTelephonyAudioStreamManager().dispose();
					} catch (err) {
						logger.warn("[Telephony] Failed to dispose audio stream manager on blind transfer:", err);
					}
				}

				set({
					activeCall: null,
					line1: nextL1,
					line2: nextL2,
					callHistory: updatedHistory,
					transferState: {
						isTransferring: true,
						targetExtension,
						transferType: "blind",
						status: "transferred",
						failureReason: undefined,
					},
				});

				// Dispatch real SIP blind transfer to backend API
				try {
					const staffToken = readDenteStaffToken();
					const clinicToken = readDenteClinicToken();
					void (async () => {
						try {
							const res = await fetch("/api/telephony/sip/transfer", {
								method: "POST",
								headers: {
									"Content-Type": "application/json",
									...(staffToken ? { "x-dente-staff-token": staffToken } : {}),
									...(clinicToken ? { "x-dente-clinic-token": clinicToken } : {}),
								},
								body: JSON.stringify({
									callId: updatedCallId || `call-${Date.now()}`,
									targetExtensionOrPhone: targetExtension,
									transferType: "blind",
								}),
							});
							if (!res.ok) {
								let errMsg = `Ошибка перевода звонка (${res.status})`;
								try {
									const errRaw: unknown = await res.json();
									const unwrapped = unwrapApiEnvelope(errRaw);
									const payloadForMsg =
										isPlainRecord(unwrapped) && (typeof unwrapped.message === "string" || typeof unwrapped.error === "string")
											? unwrapped
											: errRaw;
									errMsg = extractErrorMessageFromPayload(payloadForMsg, "Ошибка перевода звонка", res.status);
								} catch (parseErr) {
									logger.warn("[Telephony] SIP transfer error JSON parse failed", parseErr);
								}
								logger.warn("[Telephony] SIP transfer error:", { status: res.status, errMsg });
								showToast(errMsg, "error");
							} else {
								showToast(`Звонок переведён на ${targetExtension}`, "success");
							}
						} catch (err) {
							logger.warn("[Telephony] SIP transfer network error:", err);
							showToast("Сетевая ошибка при переводе звонка", "error");
						}
					})();
				} catch (err) {
					logger.warn("[Telephony] SIP transfer dispatch error:", err);
				}
				return;
			}

			set({
				transferState: {
					isTransferring: true,
					targetExtension,
					transferType: "attended",
					status: "dialing",
					failureReason: undefined,
				},
			});
		},

		completeCallTransfer: () => {
			const { activeCall, transferState } = get();
			const callId = activeCall?.id || activeCall?.callId;
			const targetExtension = transferState.targetExtension;
			if (activeCall) {
				get().recordCallOutcome("transferred", `Переведён на доб. ${targetExtension}`);
			}
			if (targetExtension) {
				try {
					const staffToken = readDenteStaffToken();
					const clinicToken = readDenteClinicToken();
					void (async () => {
						try {
							const res = await fetch("/api/telephony/sip/transfer", {
								method: "POST",
								headers: {
									"Content-Type": "application/json",
									...(staffToken ? { "x-dente-staff-token": staffToken } : {}),
									...(clinicToken ? { "x-dente-clinic-token": clinicToken } : {}),
								},
								body: JSON.stringify({
									callId: callId || `call-${Date.now()}`,
									targetExtensionOrPhone: targetExtension,
									transferType: "attended",
								}),
							});
							if (!res.ok) {
								let errMsg = `Ошибка перевода звонка (${res.status})`;
								try {
									const errRaw: unknown = await res.json();
									const unwrapped = unwrapApiEnvelope(errRaw);
									const payloadForMsg =
										isPlainRecord(unwrapped) && (typeof unwrapped.message === "string" || typeof unwrapped.error === "string")
											? unwrapped
											: errRaw;
									errMsg = extractErrorMessageFromPayload(payloadForMsg, "Ошибка перевода звонка", res.status);
								} catch (parseErr) {
									logger.warn("[Telephony] Attended SIP transfer error JSON parse failed", parseErr);
								}
								logger.warn("[Telephony] Attended SIP transfer error:", { status: res.status, errMsg });
								showToast(errMsg, "error");
							} else {
								showToast(`Звонок переведён на ${targetExtension}`, "success");
							}
						} catch (err) {
							logger.warn("[Telephony] Attended SIP transfer network error:", err);
							showToast("Сетевая ошибка при переводе звонка", "error");
						}
					})();
				} catch (err) {
					logger.warn("[Telephony] Attended SIP transfer dispatch error:", err);
				}
			}
			set({
				transferState: {
					...transferState,
					isTransferring: false,
					status: "transferred",
				},
			});
		},

		cancelCallTransfer: () => {
			set({ transferState: initialTransferState });
		},
	};
}
