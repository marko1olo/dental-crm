import type { CommunicationChannel, CommunicationStatus } from "@dental/shared";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { formatShortDate, formatTime } from "../../../utils/dateTimeUtils";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import type { PatientCommunicationEntry, PatientCommunicationLogResponse, StatusTone } from "./timelineTypes";

export const COMMUNICATIONS_SECTION_TITLE = "Связь";

export const INBOUND_TITLES: Record<CommunicationChannel, string> = {
	phone: "Входящий звонок",
	sms: "Входящее SMS",
	whatsapp: "Сообщение в WhatsApp",
	telegram: "Сообщение в Telegram",
	vk: "Сообщение во ВКонтакте",
	max: "Сообщение в MAX",
	email: "Письмо от пациента",
	in_person: "Разговор в клинике",
};

export const OUTBOUND_TITLES: Record<CommunicationChannel, string> = {
	phone: "Исходящий звонок",
	sms: "Отправлено SMS",
	whatsapp: "Отправлено в WhatsApp",
	telegram: "Отправлено в Telegram",
	vk: "Отправлено во ВКонтакте",
	max: "Отправлено в MAX",
	email: "Отправлено письмо",
	in_person: "Разговор в клинике",
};

export function entryTitle(entry: PatientCommunicationEntry): string {
	return entry.direction === "inbound" ? INBOUND_TITLES[entry.channel] : OUTBOUND_TITLES[entry.channel];
}

export const STATUS_VIEW: Record<CommunicationStatus, { label: string; tone: StatusTone }> = {
	delivered: { label: "доставлено", tone: "success" },
	completed: { label: "выполнено", tone: "success" },
	sent: { label: "отправлено", tone: "success" },
	queued: { label: "в очереди на отправку", tone: "waiting" },
	scheduled: { label: "запланировано", tone: "waiting" },
	needs_call: { label: "нужно позвонить руками", tone: "waiting" },
	failed: { label: "не доставлено", tone: "failed" },
	skipped: { label: "не отправляли", tone: "skipped" },
};

export const TONE_CLASSES: Record<StatusTone, string> = {
	success: "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800",
	waiting: "bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-800",
	failed: "bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950 dark:text-rose-300 dark:border-rose-800",
	skipped: "bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--glass-border)]",
};

export function formatMoment(value: string | null): string | null {
	if (!value) return null;
	const parsed = new Date(value);
	if (Number.isNaN(parsed.getTime())) return null;
	return `${formatShortDate(value)} ${formatTime(value)}`;
}

export function formatDay(value: string | null): string | null {
	if (!value) return null;
	const parsed = new Date(value);
	if (Number.isNaN(parsed.getTime())) return null;
	return formatShortDate(value);
}

export function countFromServer(value: unknown): number {
	const parsed = parseStrictFiniteNumber(value);
	return parsed === null ? 0 : Math.max(0, Math.trunc(parsed));
}

function isCommunicationChannel(value: unknown): value is CommunicationChannel {
	return typeof value === "string" && value in INBOUND_TITLES;
}

function isCommunicationStatus(value: unknown): value is CommunicationStatus {
	return typeof value === "string" && value in STATUS_VIEW;
}

export function asLog(payload: unknown): PatientCommunicationLogResponse | null {
	if (!isPlainRecord(payload) || !Array.isArray(payload.entries)) return null;
	const entries: PatientCommunicationEntry[] = [];
	for (const raw of payload.entries) {
		if (!isPlainRecord(raw)) continue;
		if (
			typeof raw.id !== "string" ||
			!isCommunicationChannel(raw.channel) ||
			(raw.direction !== "inbound" && raw.direction !== "outbound") ||
			!isCommunicationStatus(raw.status) ||
			typeof raw.message !== "string" ||
			typeof raw.createdAt !== "string"
		) {
			continue;
		}
		entries.push({
			id: raw.id,
			channel: raw.channel,
			direction: raw.direction,
			status: raw.status,
			message: raw.message,
			actorName: typeof raw.actorName === "string" ? raw.actorName : null,
			createdAt: raw.createdAt,
			...(typeof raw.recordingUrl === "string" || raw.recordingUrl === null
				? { recordingUrl: raw.recordingUrl }
				: {}),
			...(typeof raw.durationSeconds === "number" || raw.durationSeconds === null
				? { durationSeconds: raw.durationSeconds }
				: {}),
		});
	}
	return {
		entries,
		totalEvents: countFromServer(payload.totalEvents),
		shownEvents: countFromServer(payload.shownEvents),
		truncated: Boolean(payload.truncated),
		needsCallCount: countFromServer(payload.needsCallCount),
		lastNeedsCallAt: typeof payload.lastNeedsCallAt === "string" ? payload.lastNeedsCallAt : null,
		firstEventAt: typeof payload.firstEventAt === "string" ? payload.firstEventAt : null,
		lastEventAt: typeof payload.lastEventAt === "string" ? payload.lastEventAt : null,
	};
}
