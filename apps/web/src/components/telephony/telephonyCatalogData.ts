/**
 * apps/web/src/components/telephony/telephonyCatalogData.ts
 *
 * DENTE Dental CRM — Canonical Telephony & Calls SSOT.
 * Russian Phone Normalizer, Call Types, Safe Web Audio Fallback & Fast Actions.
 * Mandates 8b (Sweet Spot <= 350 lines), 8e (Doctor Autonomy), 8x (Domain Purity).
 */

import {
	fuzzyMatchPhone,
	normalizePhoneRu,
	formatPhoneRu,
	maskPhoneDisplay,
	maskPhoneRu,
	formatWhatsAppUrl,
} from "@dental/shared";
import type { SpeechTranscriptUtterance } from "../../store/telephonyTypes";
import { resolveCanonicalCallStatus } from "../../store/telephonyModules/telephonyStoreTypes";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { useAppStore } from "../../store/appStore";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";

export { normalizePhoneRu, formatPhoneRu, maskPhoneRu, formatWhatsAppUrl, resolveCanonicalCallStatus };


export type TelephonyCallType =
	| "incoming_answered"
	| "incoming_missed"
	| "outgoing_success"
	| "outgoing_missed";

/**
 * Единый канонический резолвер типа звонка для интерфейса Студии.
 */
export function resolveCanonicalCallType(
	direction?: string,
	status?: string,
	durationSeconds?: number,
): TelephonyCallType {
	const isIncoming = direction !== "outbound";
	const canonicalStatus = resolveCanonicalCallStatus(status, durationSeconds);
	const isMissed = canonicalStatus === "missed" || canonicalStatus === "rejected";
	if (isIncoming) {
		return isMissed ? "incoming_missed" : "incoming_answered";
	}
	return isMissed ? "outgoing_missed" : "outgoing_success";
}

export interface TelephonyCallTypeConfig {
	id: TelephonyCallType;
	label: string;
	shortLabel: string;
	badgeClass: string;
	dotClass: string;
	isMissed: boolean;
	isIncoming: boolean;
}

export const TELEPHONY_CALL_TYPES: Record<TelephonyCallType, TelephonyCallTypeConfig> = {
	incoming_answered: {
		id: "incoming_answered", label: "Входящий принятый", shortLabel: "Входящий",
		badgeClass: "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]",
		dotClass: "bg-[var(--primary)]", isMissed: false, isIncoming: true,
	},
	incoming_missed: {
		id: "incoming_missed", label: "Входящий пропущенный", shortLabel: "Пропущен",
		badgeClass: "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/20",
		dotClass: "bg-[var(--danger)]", isMissed: true, isIncoming: true,
	},
	outgoing_success: {
		id: "outgoing_success", label: "Исходящий успешный", shortLabel: "Исходящий",
		badgeClass: "bg-[var(--paper-secondary)] text-[var(--ink-secondary)] border-[var(--line)]",
		dotClass: "bg-[var(--primary)]", isMissed: false, isIncoming: false,
	},
	outgoing_missed: {
		id: "outgoing_missed", label: "Исходящий неотвеченный", shortLabel: "Не отвечен",
		badgeClass: "bg-[var(--paper-secondary)] text-[var(--ink-muted)] border-[var(--line)]",
		dotClass: "bg-[var(--ink-muted)]", isMissed: true, isIncoming: false,
	},
};

/**
 * Compares two phone strings using national 10-digit suffix matching (SSOT delegation).
 */
export function fuzzyMatchPhoneRu(a: string, b: string): boolean {
	return fuzzyMatchPhone(a, b);
}

/**
 * Formats seconds into MM:SS display timer.
 */
export function formatCallDuration(seconds: number): string {
	if (!seconds || seconds <= 0 || isNaN(seconds)) return "00:00";
	const mins = Math.floor(seconds / 60);
	const secs = Math.floor(seconds % 60);
	const mm = mins < 10 ? `0${mins}` : `${mins}`;
	const ss = secs < 10 ? `0${secs}` : `${secs}`;
	return `${mm}:${ss}`;
}

/**
 * Safe Audio Confirmation Controller.
 * Mandate 8s (Pillar II): Procedural AudioContext oscillators are eradicated from the hot runtime path.
 * Retains safe no-op signature for API parity without noise.
 */
export function playSafeWebAudioTone(_frequency = 520, _durationMs = 250): void {
	// Silent non-blocking fallback (0 procedural noise)
}

/**
 * 1-Click Fast Action Triggers (Mandates 8e & 8aq).
 */
export function triggerOpenPatientCard(patientId: string): void {
	if (typeof window === "undefined") return;
	useModalOrchestratorStore.getState().openStudio({ kind: "patient_card" });
	if (patientId) {
		navigateClinicHash(`#patient-card?id=${encodeURIComponent(patientId)}`);
	}
}

export function triggerBookAppointment(patientId?: string, phone?: string, patientName?: string): void {
	if (typeof window === "undefined") return;
	useModalOrchestratorStore.getState().openStudio({ kind: "quick_booking" });
	navigateClinicHash({
		view: "schedule",
		...(patientId ? { patientId } : {}),
		preserveParams: true,
	});
}

export function triggerCreatePatient(phone?: string): void {
	if (typeof window === "undefined") return;
	useModalOrchestratorStore.getState().openStudio({ kind: "patient_card", mode: "create" });
	const query = phone ? `?phone=${encodeURIComponent(phone)}` : "";
	navigateClinicHash(`#new-patient${query}`);
}

/**
 * Clean WhatsApp & SMS links generator (0 emojis, Mandate 8d).
 */
export function getWhatsAppUrl(phone: string, text?: string): string {
	const digits = normalizePhoneRu(phone).replace(/\D/g, "");
	const dash = useAppStore.getState().dashboard;
	const clinicTitle = dash?.clinicName?.trim() || dash?.clinicSettings?.profile?.clinicName?.trim() || "";
	const defaultText =
		text ||
		(clinicTitle
			? `Здравствуйте! ${clinicTitle} готова ответить на ваши вопросы.`
			: "Здравствуйте! Готовы ответить на ваши вопросы.");
	return `https://wa.me/${digits}?text=${encodeURIComponent(defaultText)}`;
}

export function getSmsUrl(phone: string, text?: string): string {
	const normalized = normalizePhoneRu(phone);
	const dash = useAppStore.getState().dashboard;
	const clinicTitle = dash?.clinicName?.trim() || dash?.clinicSettings?.profile?.clinicName?.trim() || "";
	const defaultText = text || (clinicTitle ? `${clinicTitle}: подтверждение визита.` : "Подтверждение визита.");
	return `sms:${normalized}?body=${encodeURIComponent(defaultText)}`;
}

export interface DialpadKeyDef {
	digit: string;
	sub: string;
}

export const TELEPHONY_FILTER_TABS = [
	{ id: "all", label: "Все звонки" },
	{ id: "missed", label: "Пропущенные" },
	{ id: "recorded", label: "С записью" },
] as const;
export type TelephonyFilterType = (typeof TELEPHONY_FILTER_TABS)[number]["id"];

export const DIALPAD_KEYS: readonly DialpadKeyDef[] = [
	{ digit: "1", sub: "" },
	{ digit: "2", sub: "abc" },
	{ digit: "3", sub: "def" },
	{ digit: "4", sub: "ghi" },
	{ digit: "5", sub: "jkl" },
	{ digit: "6", sub: "mno" },
	{ digit: "7", sub: "pqrs" },
	{ digit: "8", sub: "tuv" },
	{ digit: "9", sub: "wxyz" },
	{ digit: "*", sub: "" },
	{ digit: "0", sub: "+" },
	{ digit: "#", sub: "" },
];

export interface TelephonyCallApiRecord {
	id: string | number;
	direction?: "inbound" | "outbound" | string;
	status?: string;
	durationSeconds?: number;
	patientPhone?: string;
	callerPhone?: string;
	patientName?: string;
	patientId?: string | number | null;
	createdAt?: string | Date;
	message?: string;
	recordingUrl?: string | null;
	transcriptText?: string | null;
	aiSummary?: string | null;
	transcript?: SpeechTranscriptUtterance[] | string | null;
}

export interface TelephonyCatalogCall {
	id: string;
	callType: TelephonyCallType;
	phone: string;
	callerName: string;
	patientId: string | null;
	patientCategory: "Постоянный" | "Первичный" | "Долг" | "VIP";
	balanceRub?: number | null | undefined;
	lastVisitDate: string | null;
	attendingDoctor: string | null;
	clinicalNote?: string | undefined;
	somaticAlert?: string | null | undefined;
	durationSeconds: number;
	timestampText: string;
	hasRecording: boolean;
	recordingUrl?: string | undefined;
	transcript?: SpeechTranscriptUtterance[] | undefined;
	transcriptSnippet?: string | undefined;
	aiSummary?: string | undefined;
}

/**
 * Demo and fixture calls catalog (isolated in telephonyDemoCalls.ts for demo mode & tests).
 */
export { TELEPHONY_DEMO_CALLS, TELEPHONY_CATALOG_DATA } from "./telephonyDemoCalls";
