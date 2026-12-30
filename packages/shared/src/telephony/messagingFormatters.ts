import { formatInClinicTz, resolveClinicTimeZone } from "../time/clinicTime.js";
import { parseClinicInstantMs } from "./clinicInstantParsing.js";
import { normalizePhoneDigits } from "./phoneFormatters.js";

/**
 * Messaging URL & Confirmation Templates (WhatsApp, SMS, Telegram)
 */

export function generateAppointmentConfirmationMessage(params: {
	patientName: string;
	doctorName?: string | null | undefined;
	appointmentStartsAt: string;
	clinicName?: string | undefined;
	clinicAddress?: string | null | undefined;
	clinicTimezone?: string | undefined;
	templateType?: "confirmation" | "reminder" | "urgent" | undefined;
}): string {
	const tz = resolveClinicTimeZone(params.clinicTimezone);
	const startsMs = parseClinicInstantMs(params.appointmentStartsAt, tz);
	const formattedDate =
		startsMs === null
			? params.appointmentStartsAt.trim()
			: new Intl.DateTimeFormat("ru-RU", {
					day: "numeric",
					month: "long",
					weekday: "short",
					timeZone: tz,
				}).format(new Date(startsMs));
	const formattedTime = startsMs === null ? "" : formatInClinicTz(startsMs, tz, "HH:mm");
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

export function generateWhatsAppConfirmationUrl(phone: string, text: string): string {
	const clean = normalizePhoneDigits(phone);
	const e164 = clean.startsWith("8") ? `7${clean.slice(1)}` : clean;
	return `https://wa.me/${e164}?text=${encodeURIComponent(text)}`;
}

export function formatWhatsAppUrl(phone: string, text?: string): string {
	const clean = normalizePhoneDigits(phone);
	const waDigits = clean.startsWith("8") ? `7${clean.slice(1)}` : clean;
	const query = text ? `?text=${encodeURIComponent(text)}` : "";
	return `https://wa.me/${waDigits}${query}`;
}

export function generateSmsConfirmationUrl(phone: string, text: string): string {
	const clean = normalizePhoneDigits(phone);
	const e164 = clean.startsWith("8") ? `+7${clean.slice(1)}` : `+${clean}`;
	return `sms:${e164}?body=${encodeURIComponent(text)}`;
}

export function generateTelegramConfirmationUrl(phone: string, text: string): string {
	const clean = normalizePhoneDigits(phone);
	const e164 = clean.startsWith("8") ? `+7${clean.slice(1)}` : `+${clean}`;
	return `https://t.me/share/url?url=${encodeURIComponent(e164)}&text=${encodeURIComponent(text)}`;
}

interface WindowWithOpen {
	open: (url: string, target: string) => unknown;
}

function isWindowWithOpen(candidate: unknown): candidate is WindowWithOpen {
	return (
		candidate !== null &&
		typeof candidate === "object" &&
		"open" in candidate &&
		typeof candidate.open === "function"
	);
}

export function openWhatsAppChat(phone: string, text: string): void {
	if (typeof window !== "undefined" && typeof window.open === "function") {
		const url = generateWhatsAppConfirmationUrl(phone, text);
		window.open(url, "_blank");
		return;
	}
	const globalWindow: unknown = Reflect.get(globalThis, "window");
	if (isWindowWithOpen(globalWindow)) {
		const url = generateWhatsAppConfirmationUrl(phone, text);
		globalWindow.open(url, "_blank");
	}
}
