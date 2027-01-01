import type {
	TelephonyPatientLike,
	DashboardResponse,
	TelephonyProvider,
	TelephonyCallStatus,
	CallStatus,
	CallDirection,
	AgentPresenceState,
	TelephonyAgentState,
	PatientCategory,
	PlaybackSpeed,
	CallTransferType,
	CallTransferState,
	SpeechTranscriptUtterance,
	CallTranscriptUtterance,
	IncomingCallPayload,
	TelephonyCallPayload,
	CallOutcome,
	CallHistoryItem,
	TelephonyLineSession,
	PatientFinancialSummary,
	PatientLastVisitSummary,
	PatientUpcomingAppointmentSummary,
	PatientSomaticAlert,
	PatientNextVisitSummary,
	TelephonyPatientCategory,
	PatientActiveTreatmentPlanSummary,
	PatientTreatmentPlanSummary,
	CallerLookupResult,
} from "@dental/shared";

export type PatientRecord = TelephonyPatientLike;
export type {
	DashboardResponse,
	TelephonyPatientLike,
	TelephonyProvider,
	TelephonyCallStatus,
	CallStatus,
	CallDirection,
	AgentPresenceState,
	TelephonyAgentState,
	PatientCategory,
	PlaybackSpeed,
	CallTransferType,
	CallTransferState,
	SpeechTranscriptUtterance,
	CallTranscriptUtterance,
	IncomingCallPayload,
	TelephonyCallPayload,
	CallOutcome,
	CallHistoryItem,
	TelephonyLineSession,
	PatientFinancialSummary,
	PatientLastVisitSummary,
	PatientUpcomingAppointmentSummary,
	PatientSomaticAlert,
	PatientNextVisitSummary,
	TelephonyPatientCategory,
	PatientActiveTreatmentPlanSummary,
	PatientTreatmentPlanSummary,
	CallerLookupResult,
};

export type PatientUpcomingAppointment = PatientUpcomingAppointmentSummary;
export type SomaticAlertItem = PatientSomaticAlert;
export type PatientFinancialStatus = PatientFinancialSummary;
export type PatientTreatmentPlanSummaryAlias = PatientActiveTreatmentPlanSummary;


export interface CallOutcomeConfig {
	id: CallOutcome;
	label: string;
	shortLabel: string;
	iconName: string;
	color: string;
	badgeBg: string;
	badgeBorder: string;
	descriptionRu: string;
}

export const CALL_OUTCOME_REGISTRY: Record<CallOutcome, CallOutcomeConfig> = {
	booked: {
		id: "booked",
		label: "Записан на приём",
		shortLabel: "Записан",
		iconName: "CalendarCheck",
		color: "#0d9488",
		badgeBg: "rgba(13, 148, 136, 0.12)",
		badgeBorder: "rgba(13, 148, 136, 0.35)",
		descriptionRu:
			"Пациент записан в расписание на консультацию или лечение",
	},
	consultation_booked: {
		id: "consultation_booked",
		label: "Записан на консультацию",
		shortLabel: "Записан (конс.)",
		iconName: "CalendarCheck",
		color: "#0d9488",
		badgeBg: "rgba(13, 148, 136, 0.12)",
		badgeBorder: "rgba(13, 148, 136, 0.35)",
		descriptionRu:
			"Пациент записан в расписание на консультационный приём",
	},
	callback_15m: {
		id: "callback_15m",
		label: "Перезвонить через 15 мин",
		shortLabel: "Перезвонить",
		iconName: "Clock",
		color: "#eab308",
		badgeBg: "rgba(234, 179, 8, 0.12)",
		badgeBorder: "rgba(234, 179, 8, 0.35)",
		descriptionRu:
			"Пациент занят или просил уточнить график врача и перезвонить позже",
	},
	consultation: {
		id: "consultation",
		label: "Консультация по ценам / услугам",
		shortLabel: "Консультация",
		iconName: "MessageCircle",
		color: "#0284c7",
		badgeBg: "rgba(2, 132, 199, 0.12)",
		badgeBorder: "rgba(2, 132, 199, 0.35)",
		descriptionRu:
			"Предоставлена справка по прейскуранту, режиму работы или врачам",
	},
	accepted: {
		id: "accepted",
		label: "Принят / Обработан",
		shortLabel: "Обработан",
		iconName: "CheckCircle2",
		color: "#10b981",
		badgeBg: "rgba(16, 185, 129, 0.12)",
		badgeBorder: "rgba(16, 185, 129, 0.35)",
		descriptionRu: "Звонок завершён администратором или врачом",
	},
	rejected: {
		id: "rejected",
		label: "Отклонён",
		shortLabel: "Отклонён",
		iconName: "PhoneOff",
		color: "#f43f5e",
		badgeBg: "rgba(244, 63, 94, 0.12)",
		badgeBorder: "rgba(244, 63, 94, 0.35)",
		descriptionRu:
			"Вызов был отклонён администратором или завершён без результата",
	},
	dismissed: {
		id: "dismissed",
		label: "Пропущен / Свёрнут",
		shortLabel: "Пропущен",
		iconName: "BellOff",
		color: "#64748b",
		badgeBg: "rgba(100, 116, 139, 0.12)",
		badgeBorder: "rgba(100, 116, 139, 0.35)",
		descriptionRu:
			"Уведомление о звонке было закрыто без явного фиксирования исхода",
	},
	transferred: {
		id: "transferred",
		label: "Переведён на добавочный",
		shortLabel: "Переведён",
		iconName: "PhoneForwarded",
		color: "#8b5cf6",
		badgeBg: "rgba(139, 92, 246, 0.12)",
		badgeBorder: "rgba(139, 92, 246, 0.35)",
		descriptionRu: "Звонок перенаправлен на другого сотрудника или кабинет",
	},
	spam: {
		id: "spam",
		label: "Спам / Ошиблись",
		shortLabel: "Спам / Ошибка",
		iconName: "XCircle",
		color: "#e11d48",
		badgeBg: "rgba(225, 29, 72, 0.12)",
		badgeBorder: "rgba(225, 29, 72, 0.35)",
		descriptionRu: "Спам-звонок, рекламный робот или ошибочный номер",
	},
	missed: {
		id: "missed",
		label: "Пропущенный вызов",
		shortLabel: "Пропущен",
		iconName: "PhoneMissed",
		color: "#ef4444",
		badgeBg: "rgba(239, 68, 68, 0.12)",
		badgeBorder: "rgba(239, 68, 68, 0.35)",
		descriptionRu: "Пропущенный входящий вызов от пациента",
	},
	whatsapp_sent: {
		id: "whatsapp_sent",
		label: "Отправлено в WhatsApp",
		shortLabel: "WhatsApp",
		iconName: "MessageCircle",
		color: "#22c55e",
		badgeBg: "rgba(34, 197, 94, 0.12)",
		badgeBorder: "rgba(34, 197, 94, 0.35)",
		descriptionRu: "Пациенту отправлено сервисное сообщение в WhatsApp",
	},
	sms_sent: {
		id: "sms_sent",
		label: "Отправлено SMS",
		shortLabel: "SMS",
		iconName: "MessageSquare",
		color: "#0284c7",
		badgeBg: "rgba(2, 132, 199, 0.12)",
		badgeBorder: "rgba(2, 132, 199, 0.35)",
		descriptionRu: "Пациенту отправлено SMS-напоминание или подтверждение",
	},
};

export const CALL_OUTCOME_PRESETS = CALL_OUTCOME_REGISTRY;

export interface TelephonyAtsConnectionSnapshot {
	readonly localPbxOnline: boolean;
	readonly cloudWebhookActive: boolean;
	readonly activeMode?: string | undefined;
	readonly primaryProvider?: string | undefined;
	readonly fallbackProvider?: string | null | undefined;
	readonly localPbxLatencyMs?: number | undefined;
	readonly lastEvaluatedAt?: string | undefined;
	readonly fallbackReason?: string | null | undefined;
}

export interface TelephonyStore {
	activeCall: IncomingCallPayload | null;
	callHistory: CallHistoryItem[];
	agentState: TelephonyAgentState;
	activeLineId: 1 | 2;
	isHeld: boolean;
	line1: TelephonyLineSession;
	line2: TelephonyLineSession;
	isCallHistoryModalOpen: boolean;
	isCallDrawerOpen: boolean;
	isMuted: boolean;
	volumeLevel: number;
	playbackSpeed: PlaybackSpeed;
	activeRecordingUrl: string | null;
	isPlayingRecording: boolean;
	transferState: CallTransferState;
	isWsConnected: boolean;
	sipStatus: TelephonyAtsConnectionSnapshot | null;
	isIncomingCallPopupExpanded: boolean;

	// Actions
	setWsConnected: (connected: boolean) => void;
	setSipStatus: (status: TelephonyAtsConnectionSnapshot | null) => void;
	setIsIncomingCallPopupExpanded: (expanded: boolean) => void;
	setAgentState: (agentState: TelephonyAgentState) => void;
	switchLine: (lineId: 1 | 2) => void;
	holdCall: () => void;
	unholdCall: () => void;
	toggleHold: () => void;
	triggerIncomingCall: (call: IncomingCallPayload) => void;
	startOutboundCall: (call: IncomingCallPayload) => void;
	answerCall: () => void;
	connectCall: () => void;
	acceptCall: () => void;
	rejectCall: () => void;
	endCall: (recordingUrl?: string | null) => void;
	dismissCall: () => void;
	recordCallOutcome: (outcome: CallOutcome, note?: string) => void;
	logAcutePainCall: (
		phone: string,
		patientName?: string,
		reason?: string,
	) => void;
	startCallTransfer: (
		targetExtension: string,
		transferType?: CallTransferType,
	) => void;
	completeCallTransfer: () => void;
	cancelCallTransfer: () => void;
	openCallHistoryModal: () => void;
	closeCallHistoryModal: () => void;
	setIsCallDrawerOpen: (open: boolean) => void;
	openCallDrawer: () => void;
	closeCallDrawer: () => void;
	toggleCallDrawer: () => void;
	toggleMute: () => void;
	setVolumeLevel: (volume: number) => void;
	setPlaybackSpeed: (speed: PlaybackSpeed) => void;
	cyclePlaybackSpeed: () => void;
	playRecording: (url: string) => void;
	stopRecording: () => void;
	clearHistory: () => void;
	fetchCallHistory: () => Promise<void>;
	updateCallNote: (callId: string, note: string) => void;
}

export interface PatientInsuranceSummary {
	readonly hasInsurance: boolean;
	readonly insuranceName: string | null;
	readonly policyNumber: string | null;
}

export interface CallerIdentificationResult {
	readonly isKnownPatient: boolean;
	readonly patient: TelephonyPatientLike | null;
	readonly matchedBy: "e164" | "national10" | "representative" | "none";
	readonly formattedPhone: string;
	readonly initials: string;
	readonly upcomingAppointment: PatientUpcomingAppointmentSummary | null;
	readonly somaticAlerts: PatientSomaticAlert[];
	readonly activeTreatmentPlan?: PatientActiveTreatmentPlanSummary | null;
	readonly financialSummary: PatientFinancialSummary;
	readonly nextVisit: PatientNextVisitSummary;
	readonly lastVisit?: PatientLastVisitSummary | null;
	readonly patientCategory?: TelephonyPatientCategory;
}


