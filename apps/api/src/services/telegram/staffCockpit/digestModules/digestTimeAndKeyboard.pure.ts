import { wallClockToUtcInTimeZone } from "@dental/shared";
import { resolveConfiguredPublicBaseUrl } from "../../../../lib/publicOrigin.js";
import {
	formatPatientInitials,
	sanitizePhoneForCall,
	sanitizeStaffPushFor323FZ,
} from "../sanitizers.js";
import type {
	DoctorEventPushParams,
	DoctorEventPushResult,
	StaffCockpitRole,
} from "../types.js";

export const COCKPIT_UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function mustWallClockUtc(
	dateKey: string,
	hours: number,
	minutes: number,
	timeZone: string,
): Date {
	return (
		wallClockToUtcInTimeZone(dateKey, hours, minutes, timeZone) ??
		new Date(`${dateKey}T00:00:00.000Z`)
	);
}

export function formatTimeInZone(
	dateInput: Date | string,
	timeZone: string,
	onInvalidTimeZone?: ((err: unknown, tz: string) => void) | undefined,
): string {
	const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
	try {
		return new Intl.DateTimeFormat("ru-RU", {
			timeZone,
			hour: "2-digit",
			minute: "2-digit",
			hour12: false,
		}).format(d);
	} catch (err) {
		if (onInvalidTimeZone) {
			onInvalidTimeZone(err, timeZone);
		}
		return d.toISOString().slice(11, 16);
	}
}

export function formatDateKeyRu(dateKey: string): string {
	return dateKey.split("-").reverse().join(".");
}

export function toBigIntKopecksSafe(raw: unknown): bigint | null {
	if (typeof raw === "bigint") return raw;
	if (typeof raw === "number") {
		if (!Number.isFinite(raw)) return null;
		return BigInt(Math.trunc(raw));
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (/^-?\d+$/.test(trimmed)) {
			return BigInt(trimmed);
		}
	}
	return null;
}

export function buildStaffRoleMenuKeyboard(
	role: StaffCockpitRole | "unknown",
	crmBaseUrl: string,
	options?: { isSoloDoctor?: boolean },
): {
	inline_keyboard: Array<
		Array<{ text: string; url?: string; callback_data?: string }>
	>;
} {
	if (role === "unknown") {
		return { inline_keyboard: [] };
	}
	const cleanBaseUrl = crmBaseUrl.trim().replace(/\/+$/, "");
	const crmRow = (text: string): Array<Array<{ text: string; url?: string; callback_data?: string }>> =>
		cleanBaseUrl ? [[{ text, url: cleanBaseUrl }]] : [];

	if (options?.isSoloDoctor && (role === "chief_doctor" || role === "dentist")) {
		return {
			inline_keyboard: [
				[
					{ text: "📅 Расписание на сегодня", callback_data: "cockpit:doctor_schedule" },
					{ text: "📊 Итоги дня", callback_data: "cockpit:executive_fin" },
				],
				[
					{ text: "📆 На завтра", callback_data: "cockpit:tomorrow" },
					{ text: "📦 Остатки на складе", callback_data: "cockpit:stock_alert" },
				],
				...crmRow("Открыть CRM клиники"),
			],
		};
	}

	switch (role) {
		case "chief_doctor":
			return {
				inline_keyboard: [
					[{ text: "📊 Вечерний финансовый отчет", callback_data: "cockpit:executive_fin" }],
					[
						{ text: "📦 Остатки на складе", callback_data: "cockpit:stock_alert" },
						{ text: "🪑 Загрузка кресел", callback_data: "cockpit:chair_occupancy" },
					],
					...crmRow("Открыть CRM клиники"),
				],
			};
		case "dentist":
			return {
				inline_keyboard: [
					[
						{ text: "📅 Расписание на сегодня", callback_data: "cockpit:doctor_schedule" },
						{ text: "🌅 Утренний дайджест", callback_data: "cockpit:doctor_digest" },
					],
					[{ text: "📆 Расписание на завтра", callback_data: "cockpit:tomorrow" }],
					...crmRow("Открыть CRM клиники"),
				],
			};
		case "administrator":
			return {
				inline_keyboard: [
					[
						{ text: "📅 Расписание клиники", callback_data: "cockpit:doctor_schedule" },
						{ text: "🛎️ Пациенты в холле", callback_data: "cockpit:hall_patients" },
					],
					[{ text: "💬 Вызов врача (Интерком)", callback_data: "dente:intercom" }],
					...crmRow("Открыть CRM клиники"),
				],
			};
		case "assistant":
			return {
				inline_keyboard: [
					[
						{ text: "📅 Мои приёмы на сегодня", callback_data: "cockpit:doctor_schedule" },
						{ text: "📦 Заявка на расходники", callback_data: "cockpit:stock_alert" },
					],
					[{ text: "💬 Интерком кабинета", callback_data: "dente:intercom" }],
					...crmRow("Открыть CRM клиники"),
				],
			};
		default:
			return {
				inline_keyboard: [
					[
						{ text: "📅 Расписание", callback_data: "cockpit:doctor_schedule" },
						...(cleanBaseUrl ? [{ text: "CRM клиники", url: cleanBaseUrl }] : []),
					],
				],
			};
	}
}

export function buildDoctorEventPush(
	params: DoctorEventPushParams,
): DoctorEventPushResult {
	const safeInitials = formatPatientInitials(params.patientFullName);
	const crmBaseUrl =
		resolveConfiguredPublicBaseUrl({
			explicitUrl: params.crmBaseUrl,
			allowLocalhostFallback: false,
		}) ?? "";
	let rawText = "";

	switch (params.eventType) {
		case "patient_arrived":
			rawText = `🛎️ Пациент ${safeInitials} подошла в холл клиники (визит на ${params.time}).`;
			break;
		case "appointment_cancelled":
			rawText = `⚠️ Пациент ${safeInitials} отменил запись на ${params.time} — слот освободился.`;
			break;
		case "cito_acute_pain": {
			const toothPart = params.tooth ? `зуб ${params.tooth}` : "";
			const notePart = params.note ? params.note : "пульпит";
			const detail = [toothPart, notePart].filter(Boolean).join(", ");
			rawText = `🚨 CITO: Пациент с острой болью на ${params.time}${detail ? ` (${detail})` : ""}. Требуется неотложная помощь!`;
			break;
		}
		case "lab_work_delivered": {
			const item = params.labItemName || "коронка";
			const orderNum = params.labOrderNumber || "142";
			rawText = `🦷 Зуботехническая лаборатория: ${item} по наряду №${orderNum} доставлена в клинику.`;
			break;
		}
	}

	const sanitization = sanitizeStaffPushFor323FZ(rawText);
	const safeText = sanitization.safeText;

	const keyboard: Array<
		Array<{ text: string; url?: string; callback_data?: string }>
	> = [];
	const row1: Array<{ text: string; url?: string; callback_data?: string }> = [];

	if (crmBaseUrl) {
		if (params.appointmentId) {
			row1.push({
				text: "👁️ Медкарта в CRM",
				url: `${crmBaseUrl}/#/patient/record/${params.appointmentId}`,
			});
		} else {
			row1.push({
				text: "👁️ Медкарта в CRM",
				url: `${crmBaseUrl}/#/schedule`,
			});
		}
	}

	const phone = sanitizePhoneForCall(params.patientPhone);
	if (phone) {
		row1.push({
			text: "📞 Позвонить пациенту",
			url: `tel:${phone}`,
		});
	}

	if (row1.length > 0) {
		keyboard.push(row1);
	}

	const ackKey = `cockpit:ack:${params.eventType}:${params.appointmentId || params.labOrderNumber || "event"}`;
	keyboard.push([{ text: "✓ Принято", callback_data: ackKey }]);

	return {
		text: rawText,
		safeText,
		replyMarkup: { inline_keyboard: keyboard },
		sanitization,
	};
}
