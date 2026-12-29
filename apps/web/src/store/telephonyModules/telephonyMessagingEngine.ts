import {
	formatInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { normalizePhoneDigits } from "../telephonyHelpers";
import type {
	AppointmentConfirmationParams,
	OrthopedicReadyMessageParams,
} from "./telephonyClinicalTypes";

const RU_MONTHS_GENITIVE = [
	"января",
	"февраля",
	"марта",
	"апреля",
	"мая",
	"июня",
	"июля",
	"августа",
	"сентября",
	"октября",
	"ноября",
	"декабря",
] as const;

const RU_WEEKDAYS_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"] as const;

function formatClinicAppointmentDateRu(
	isoInstant: string,
	clinicTimezone?: string | undefined,
): { formattedDate: string; formattedTime: string } {
	const dateObj = new Date(isoInstant);
	if (Number.isNaN(dateObj.getTime())) {
		return { formattedDate: isoInstant.trim(), formattedTime: "" };
	}
	const tz = resolveClinicTimeZone(clinicTimezone);
	const formattedTime = formatInClinicTz(dateObj, tz, "HH:mm");
	const formattedDate = new Intl.DateTimeFormat("ru-RU", {
		day: "numeric",
		month: "long",
		weekday: "short",
		timeZone: tz,
	}).format(dateObj);
	if (formattedDate.trim()) {
		return { formattedDate, formattedTime };
	}
	const fallbackYmd = formatInClinicTz(dateObj, tz, "YYYY-MM-DD");
	const [, mm = "1", dd = "1"] = fallbackYmd.split("-");
	const mIdx = Math.max(0, Math.min(11, Number.parseInt(mm, 10) - 1));
	const dNum = Number.parseInt(dd, 10);
	const wdIdx = new Date(Date.UTC(Number.parseInt(fallbackYmd.slice(0, 4), 10), mIdx, dNum)).getUTCDay();
	return {
		formattedDate: `${RU_WEEKDAYS_SHORT[wdIdx] ?? ""}, ${dNum} ${RU_MONTHS_GENITIVE[mIdx] ?? ""}`.trim(),
		formattedTime,
	};
}

/**
 * Generates an appointment confirmation message for WhatsApp / SMS.
 */
export function generateAppointmentConfirmationMessage(
	params: AppointmentConfirmationParams,
): string {
	const { formattedDate, formattedTime } = formatClinicAppointmentDateRu(
		params.appointmentStartsAt,
		params.clinicTimezone,
	);
	const timePart = formattedTime ? ` в ${formattedTime}` : "";
	const doctor = params.doctorName?.trim() ? ` к врачу ${params.doctorName.trim()}` : "";
	const clinicRaw = params.clinicName?.trim() || "";
	const clinicPhrase = clinicRaw ? ` в ${clinicRaw}` : "";
	const address = params.clinicAddress?.trim() ? ` (${params.clinicAddress.trim()})` : "";
	const greeting = params.patientName.trim()
		? `Здравствуйте, ${params.patientName.trim()}!`
		: "Здравствуйте!";

	if (params.templateType === "urgent") {
		return `${greeting} Ждём вас на срочный приём${clinicPhrase}${address}: ${formattedDate}${timePart}${doctor}. При себе необходимо иметь паспорт. Подтвердите визит ответным сообщением ДА.`;
	}

	if (params.templateType === "reminder") {
		return `${greeting} Напоминаем о сегодняшнем визите${clinicPhrase}${address}: ${formattedDate}${timePart}${doctor}. Пожалуйста, приходите за 5-10 минут до начала приёма.`;
	}

	return `${greeting} Напоминаем о вашей записи${clinicPhrase}${address}: ${formattedDate}${timePart}${doctor}. Подтверждаете визит? Ответьте ДА или позвоните нам.`;
}

/**
 * Generates an orthopedic ready message for SMS / WhatsApp (Mandates 8b, 8d, 8e).
 * Strict zero emojis, polite natural clinical Russian tone with tooth FDI, material, and doctor.
 */
export function generateOrthopedicReadyMessage(
	params: OrthopedicReadyMessageParams,
): string {
	const firstName = params.patientName?.trim()
		? params.patientName.trim().split(/\s+/)[1] || params.patientName.trim().split(/\s+/)[0] || ""
		: "";
	const rawTeeth = Array.isArray(params.toothFdi)
		? params.toothFdi.map((t) => String(t).trim()).filter(Boolean).join(", ")
		: params.toothFdi !== undefined && params.toothFdi !== null
			? String(params.toothFdi).trim()
			: "";
	const teethSuffix = rawTeeth ? `, зуб ${rawTeeth}` : "";
	const mat = params.material?.trim() || "ортопедическая конструкция";
	const doc = params.doctorName?.trim() || "";
	const clinic = params.clinicName?.trim() || "";
	const phone = params.clinicPhone?.trim() || "";
	const bookingUrl = params.bookingUrl?.trim() || "";

	if (params.channel === "sms") {
		const contactSuffix = phone ? ` Запись: ${phone}` : "";
		const lead = firstName ? `${firstName}, ваша` : "Ваша";
		const docPart = doc ? ` к д-ру ${doc}` : "";
		const clinicPart = clinic ? ` в клинику ${clinic}` : " в клинику";
		return `${lead} работа (${mat}${teethSuffix}) поступила${clinicPart}. Ждём вас на примерку и фиксацию${docPart}.${contactSuffix}`;
	}

	const orderStr = params.orderNumber?.trim() ? ` по наряду № ${params.orderNumber.trim()}` : "";
	const phonePhrase = phone ? ` по тел. ${phone}` : "";
	const bookingPhrase = bookingUrl ? ` или запишитесь онлайн: ${bookingUrl}` : "";
	const greeting = firstName ? `Добрый день, ${firstName}!` : "Добрый день!";
	const clinicArrival = clinic ? ` в клинику ${clinic}` : " в клинику";
	const doctorSentence = doc
		? `Доктор ${doc} готов провести примерку и постоянную фиксацию.`
		: "Приглашаем на примерку и постоянную фиксацию.";
	const closing = clinic ? ` С заботой, стоматология ${clinic}!` : "";
	return `${greeting} Ваша ортопедическая работа${orderStr} (${mat}${teethSuffix}) готова и доставлена${clinicArrival}. ${doctorSentence} Сообщите удобное время для визита${phonePhrase}${bookingPhrase}.${closing}`;
}

/**
 * Creates a WhatsApp web/app link to trigger 1-click confirmation message.
 */
export function generateWhatsAppConfirmationUrl(
	phone: string,
	text: string,
): string {
	const clean = normalizePhoneDigits(phone);
	let e164 = clean;
	if (clean.length === 10) {
		e164 = `7${clean}`;
	} else if (clean.length === 11 && clean.startsWith("8")) {
		e164 = `7${clean.slice(1)}`;
	}
	return `https://wa.me/${e164}?text=${encodeURIComponent(text)}`;
}

/**
 * Creates an SMS URI to trigger 1-click SMS client.
 */
export function generateSmsConfirmationUrl(phone: string, text: string): string {
	const clean = normalizePhoneDigits(phone);
	let e164 = `+${clean}`;
	if (clean.length === 10) {
		e164 = `+7${clean}`;
	} else if (clean.length === 11 && clean.startsWith("8")) {
		e164 = `+7${clean.slice(1)}`;
	}
	return `sms:${e164}?body=${encodeURIComponent(text)}`;
}

/**
 * Creates a Telegram link for appointment confirmation.
 */
export function generateTelegramConfirmationUrl(
	phone: string,
	text: string,
): string {
	const clean = normalizePhoneDigits(phone);
	let e164 = `+${clean}`;
	if (clean.length === 10) {
		e164 = `+7${clean}`;
	} else if (clean.length === 11 && clean.startsWith("8")) {
		e164 = `+7${clean.slice(1)}`;
	}
	return `https://t.me/share/url?url=${encodeURIComponent(e164)}&text=${encodeURIComponent(text)}`;
}

/**
 * Opens WhatsApp chat via wa.me link.
 */
export function openWhatsAppChat(phone: string, text: string): void {
	if (typeof window === "undefined") return;
	const url = generateWhatsAppConfirmationUrl(phone, text);
	window.open(url, "_blank");
}
