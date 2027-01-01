import type { WorldCurrencyCode } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { activeStaffUiLocaleState } from "../../../../i18n/activeLocaleState.js";
import {
	formatMajorDisplayMoney,
	type FormatDisplayMoneyOptions,
} from "../../../../i18n/formatDisplayMoney.js";

export function resolvePortalClinicTimeZone(clinicTimezone?: string | null): string {
	const candidate = typeof clinicTimezone === "string" ? clinicTimezone.trim() : "";
	return candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
}

export function getPortalClinicTodayYmd(
	clinicTimezone?: string | null,
	now: Date | string | number = new Date(),
): string {
	return getClinicTodayYmd(resolvePortalClinicTimeZone(clinicTimezone), now);
}

export function formatPortalCalendarDate(
	instant: Date | string | number,
	clinicTimezone?: string | null,
): string {
	if (typeof instant === "string") {
		const trimmed = instant.trim();
		if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
	}
	return formatDateIsoInTimeZone(instant, resolvePortalClinicTimeZone(clinicTimezone));
}

export function getPortalClinicYear(
	clinicTimezone?: string | null,
	now: Date | string | number = new Date(),
): number {
	return getClinicWallClockParts(now, resolvePortalClinicTimeZone(clinicTimezone)).year;
}

export interface CheckupDaysCalculation {
	readonly daysRemaining: number;
	readonly isOverdue: boolean;
	readonly isUrgent: boolean;
	readonly formattedDueDateRu: string;
	readonly labelRu: string;
}

export interface WarrantyDaysCalculation {
	readonly daysRemaining: number;
	readonly isExpired: boolean;
	readonly formattedExpirationDateRu: string;
	readonly labelRu: string;
}

export function formatRubles(
	rub: number,
	optionsOrCurrency?: FormatDisplayMoneyOptions | WorldCurrencyCode,
	locale?: string,
): string {
	const opts: FormatDisplayMoneyOptions =
		typeof optionsOrCurrency === "string"
			? { currencyCode: optionsOrCurrency, ...(locale !== undefined ? { locale } : {}) }
			: optionsOrCurrency ?? {};
	const currencyCode: WorldCurrencyCode =
		opts.currencyCode ?? activeStaffUiLocaleState.currencyCode ?? "RUB";
	return formatMajorDisplayMoney(rub, {
		...opts,
		currencyCode,
		...(currencyCode === "RUB" && opts.displayFractionDigits === undefined && opts.trimWholeFraction === undefined
			? { trimWholeFraction: true }
			: {}),
	});
}

export { formatKopecksToRub } from "@dental/shared";

export function formatRussianDateIso(isoDate: string): string {
	if (!isoDate) return "—";
	const parts = isoDate.split("T")[0]?.split("-");
	if (!parts || parts.length !== 3) return isoDate;
	const [year, month, day] = parts;
	const months = [
		"января", "февраля", "марта", "апреля", "мая", "июня",
		"июля", "августа", "сентября", "октября", "ноября", "декабря",
	];
	const mIndex = parseInt(month || "1", 10) - 1;
	return `${parseInt(day || "1", 10)} ${months[mIndex] || month} ${year}`;
}

export function calculateCheckupDaysRemaining(nextCheckupDateIso: string, fromDateIso?: string): CheckupDaysCalculation {
	const now = fromDateIso ? new Date(fromDateIso).getTime() : Date.now();
	const target = new Date(nextCheckupDateIso).getTime();
	const diffMs = target - now;
	const days = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
	const isOverdue = days < 0;
	const isUrgent = days >= 0 && days <= 14;

	let labelRu = "";
	if (isOverdue) {
		labelRu = `Просрочен на ${Math.abs(days)} дн. (риск аннулирования гарантии)`;
	} else if (days === 0) {
		labelRu = "Сегодня (обязательный визит)";
	} else if (days === 1) {
		labelRu = "Завтра (обязательный визит)";
	} else {
		labelRu = `Через ${days} дн.`;
	}

	return {
		daysRemaining: days,
		isOverdue,
		isUrgent,
		formattedDueDateRu: formatRussianDateIso(nextCheckupDateIso),
		labelRu,
	};
}

export function calculateWarrantyValidity(expirationDateIso: string, fromDateIso?: string): WarrantyDaysCalculation {
	const now = fromDateIso ? new Date(fromDateIso).getTime() : Date.now();
	const target = new Date(expirationDateIso).getTime();
	const diffMs = target - now;
	const days = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
	const isExpired = days <= 0;

	let labelRu = "";
	if (isExpired) {
		labelRu = "Срок гарантии истек";
	} else {
		labelRu = `Действует еще ${days} дн.`;
	}

	return {
		daysRemaining: Math.max(0, days),
		isExpired,
		formattedExpirationDateRu: formatRussianDateIso(expirationDateIso),
		labelRu,
	};
}
