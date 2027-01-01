import type {
	AgentPresenceState,
	CallDirection,
	CallHistoryItem,
	CallOutcome,
	CallStatus,
	CallTranscriptUtterance,
	CallTransferState,
	CallTransferType,
	IncomingCallPayload,
	PatientCategory,
	PatientFinancialSummary,
	PatientLastVisitSummary,
	PatientSomaticAlert,
	PatientTreatmentPlanSummary,
	PatientUpcomingAppointment,
	PlaybackSpeed,
	TelephonyLineSession,
	TelephonyProvider,
	TelephonyStore,
	TelephonyAtsConnectionSnapshot,
} from "../telephonyTypes";

export type {
	AgentPresenceState,
	CallDirection,
	CallHistoryItem,
	CallOutcome,
	CallStatus,
	CallTranscriptUtterance,
	CallTransferState,
	CallTransferType,
	IncomingCallPayload,
	PatientCategory,
	PatientFinancialSummary,
	PatientLastVisitSummary,
	PatientSomaticAlert,
	PatientTreatmentPlanSummary,
	PatientUpcomingAppointment,
	PlaybackSpeed,
	TelephonyLineSession,
	TelephonyProvider,
	TelephonyStore,
	TelephonyAtsConnectionSnapshot,
};

/**
 * Единый предикат реального подключения АТС/телефонии (SSOT).
 * Голый realtime WebSocket НЕ означает подключение локальной или облачной АТС.
 */
export function isTelephonyAtsConnected(
	status:
		| {
				readonly localPbxOnline?: boolean | undefined;
				readonly cloudWebhookActive?: boolean | undefined;
		  }
		| null
		| undefined,
): boolean {
	return status?.localPbxOnline === true || status?.cloudWebhookActive === true;
}

export type SipWebRtcLineStatus =
	| "unregistered"
	| "registering"
	| "registered"
	| "in_call"
	| "on_hold"
	| "degraded";

export interface TelephonyQueueEntry {
	id: string;
	callId: string;
	phone: string;
	patientId: string | null;
	patientName: string;
	enqueuedAt: number;
	priority: "cito" | "vip" | "standard";
	virtualNumber?: string;
	utmSource?: string;
}

export interface MissedCallSlaItem {
	call: CallHistoryItem;
	missedAtMs: number;
	slaDeadlineMs: number;
	remainingSeconds: number;
	isOverdue: boolean;
}

export interface MissedCallsSlaSummary {
	totalUnhandledCount: number;
	overdueCount: number;
	withinSlaCount: number;
	nearestRemainingSeconds: number | null;
	items: MissedCallSlaItem[];
}

export const SLA_CALLBACK_WINDOW_MS = 15 * 60 * 1000;

export const initialTransferState: CallTransferState = {
	isTransferring: false,
	targetExtension: "",
	transferType: "blind",
	status: "idle",
	failureReason: undefined,
};

export const initialLine1: TelephonyLineSession = {
	lineId: 1,
	call: null,
	state: "idle",
	durationSeconds: 0,
	isMuted: false,
};

export const initialLine2: TelephonyLineSession = {
	lineId: 2,
	call: null,
	state: "idle",
	durationSeconds: 0,
	isMuted: false,
};

/**
 * Единый канонический резолвер статуса звонка (SSOT Mandate 8aj, Ось №3).
 * Хранится на уровне типов/домена стора, чтобы исключить циклический импорт
 * между `telephonyStore` и UI-каталогом (`telephonyCatalogData`).
 */
export function resolveCanonicalCallStatus(
	apiStatus?: string,
	durationSeconds?: number,
): CallStatus {
	if (apiStatus === "ringing" || apiStatus === "connected") {
		return apiStatus;
	}
	if (apiStatus === "held") {
		return "connected";
	}
	if (apiStatus === "rejected") {
		return "rejected";
	}
	if (durationSeconds !== undefined && durationSeconds === 0) {
		return "missed";
	}
	if (apiStatus === "needs_call" || apiStatus === "missed" || apiStatus === "failed") {
		return "missed";
	}
	if (apiStatus === "completed" || apiStatus === "answered") {
		return "answered";
	}
	return "answered";
}
