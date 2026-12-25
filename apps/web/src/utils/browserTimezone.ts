import { DEFAULT_CLINIC_TIMEZONE, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { clientLogger } from "../services/logging/clientLogger";

/**
 * Определяет локальный часовой пояс браузера/ПК в формате IANA.
 * При недоступности Intl или некорректной строке безопасно возвращает DEFAULT_CLINIC_TIMEZONE ("Europe/Moscow").
 */
export function detectBrowserClinicTimezone(timeZoneCandidate?: string | null): string {
	let raw = timeZoneCandidate;
	if (raw === undefined) {
		try {
			raw =
				typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function"
					? Intl.DateTimeFormat().resolvedOptions().timeZone
					: undefined;
		} catch (err: unknown) {
			clientLogger.warn("[browserTimezone] Failed to detect local timezone, using default", err);
			raw = undefined;
		}
	}
	const trimmed = typeof raw === "string" ? raw.trim() : "";
	return trimmed && isValidIanaTimeZone(trimmed) ? trimmed : DEFAULT_CLINIC_TIMEZONE;
}
