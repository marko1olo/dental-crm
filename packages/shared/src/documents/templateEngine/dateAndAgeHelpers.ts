import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "../../time/clinicTime.js";
import { formatKopecksRu, parseKopecks } from "../../money.js";
import type { PassportData } from "./types.js";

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
];

export function formatDateDdMmYyyy(val: unknown): string {
	if (!val) return "";
	if (typeof val === "string") {
		const trimmed = val.trim();
		if (/^\d{2}\.\d{2}\.\d{4}$/.test(trimmed)) return trimmed;
		const d = new Date(trimmed);
		if (Number.isNaN(d.getTime())) return trimmed;
		const day = String(d.getDate()).padStart(2, "0");
		const month = String(d.getMonth() + 1).padStart(2, "0");
		const year = d.getFullYear();
		return `${day}.${month}.${year}`;
	}
	if (val instanceof Date) {
		if (Number.isNaN(val.getTime())) return "";
		const day = String(val.getDate()).padStart(2, "0");
		const month = String(val.getMonth() + 1).padStart(2, "0");
		const year = val.getFullYear();
		return `${day}.${month}.${year}`;
	}
	return String(val);
}

export function formatDateFullRussian(val: unknown): string {
	if (!val) return "";
	let d: Date;
	if (val instanceof Date) {
		d = val;
	} else if (typeof val === "string") {
		const trimmed = val.trim();
		const dotMatch = trimmed.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
		if (dotMatch) {
			const day = Number.parseInt(dotMatch[1] ?? "1", 10);
			const month = Number.parseInt(dotMatch[2] ?? "1", 10) - 1;
			const year = Number.parseInt(dotMatch[3] ?? String(getClinicWallClockParts(new Date(), DEFAULT_CLINIC_TIMEZONE).year), 10);
			d = new Date(year, month, day);
		} else {
			d = new Date(trimmed);
		}
	} else {
		return String(val);
	}

	if (Number.isNaN(d.getTime())) return typeof val === "string" ? val : "";
	const day = d.getDate();
	const monthName = RU_MONTHS_GENITIVE[d.getMonth()] ?? "";
	const year = d.getFullYear();
	return `${day} ${monthName} ${year} г.`;
}

export function formatInitials(fullName: string | null | undefined): string {
	if (!fullName || !fullName.trim()) return "";
	const parts = fullName.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) return "";
	if (parts.length === 1) return parts[0] ?? "";
	const firstInitial = parts[1]?.[0] ? `${parts[1][0].toUpperCase()}.` : "";
	const secondInitial = parts[2]?.[0] ? `${parts[2][0].toUpperCase()}.` : "";
	return [parts[0], firstInitial, secondInitial].filter(Boolean).join(" ");
}

export interface MinorLegalCapacityResult {
	readonly ageYears: number | null;
	readonly isMinorUnder15: boolean;
	readonly isMinorUnder18: boolean;
	/** По ст. 20 323-ФЗ ИДС за несовершеннолетнего младше 15 лет подписывает законный представитель. */
	readonly requiresRepresentativeForConsent: boolean;
	/** По ГК РФ ст. 26/28 и ПП РФ № 736 договор платных медуслуг до 18 лет заключается через/с законным представителем. */
	readonly requiresRepresentativeForContract: boolean;
	readonly isAdult: boolean;
}

function parseCalendarPartsInTz(
	dateVal: unknown,
	effectiveTz: string,
): { year: number; month: number; day: number } | null {
	if (dateVal instanceof Date) {
		if (Number.isNaN(dateVal.getTime())) return null;
		const parts = getClinicWallClockParts(dateVal, effectiveTz);
		return { year: parts.year, month: parts.month, day: parts.day };
	}
	if (typeof dateVal === "number") {
		const d = new Date(dateVal);
		if (Number.isNaN(d.getTime())) return null;
		const parts = getClinicWallClockParts(d, effectiveTz);
		return { year: parts.year, month: parts.month, day: parts.day };
	}
	if (typeof dateVal === "string") {
		const trimmed = dateVal.trim();
		if (!trimmed) return null;
		const dotMatch = trimmed.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
		if (dotMatch) {
			const day = Number.parseInt(dotMatch[1] ?? "", 10);
			const month = Number.parseInt(dotMatch[2] ?? "", 10);
			const year = Number.parseInt(dotMatch[3] ?? "", 10);
			if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
				return { year, month, day };
			}
			return null;
		}
		const isoDateMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
		if (isoDateMatch) {
			const year = Number.parseInt(isoDateMatch[1] ?? "", 10);
			const month = Number.parseInt(isoDateMatch[2] ?? "", 10);
			const day = Number.parseInt(isoDateMatch[3] ?? "", 10);
			if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
				return { year, month, day };
			}
			return null;
		}
		const parsed = new Date(trimmed);
		if (Number.isNaN(parsed.getTime())) return null;
		const parts = getClinicWallClockParts(parsed, effectiveTz);
		return { year: parts.year, month: parts.month, day: parts.day };
	}
	return null;
}

export function calculatePatientAgeNumber(
	birthDateVal: unknown,
	clinicTimezone: string = DEFAULT_CLINIC_TIMEZONE,
	nowInstant: Date | string | number = new Date(),
): number | null {
	if (!birthDateVal) return null;
	const trimmedTz = clinicTimezone.trim();
	const effectiveTz =
		trimmedTz && isValidIanaTimeZone(trimmedTz) ? trimmedTz : DEFAULT_CLINIC_TIMEZONE;

	const birthParts = parseCalendarPartsInTz(birthDateVal, effectiveTz);
	if (!birthParts) return null;

	const nowParts = parseCalendarPartsInTz(nowInstant, effectiveTz);
	if (!nowParts) return null;

	let age = nowParts.year - birthParts.year;
	const mDiff = nowParts.month - birthParts.month;
	if (mDiff < 0 || (mDiff === 0 && nowParts.day < birthParts.day)) {
		age--;
	}
	return age < 0 ? 0 : age;
}

/**
 * SSOT определения возрастной дееспособности пациента на дату документа строго в часовом поясе клиники:
 * - < 15 лет: и ИДС (ст. 20 323-ФЗ), и договор платных услуг подписывает законный представитель.
 * - 15..17 лет: ИДС пациент вправе подписать сам, но договор на платные услуги требует законного представителя.
 * - >= 18 лет: полная дееспособность.
 * Учитывает високосный день рождения 29 февраля (в невисокосный год полные годы наступают 1 марта по ст. 192 ГК РФ).
 */
export function resolveMinorLegalCapacity(
	birthDateVal: unknown,
	clinicTimezone: string = DEFAULT_CLINIC_TIMEZONE,
	referenceInstant: Date | string | number = new Date(),
): MinorLegalCapacityResult {
	const ageYears = calculatePatientAgeNumber(birthDateVal, clinicTimezone, referenceInstant);
	if (ageYears === null) {
		return {
			ageYears: null,
			isMinorUnder15: false,
			isMinorUnder18: false,
			requiresRepresentativeForConsent: false,
			requiresRepresentativeForContract: false,
			isAdult: false,
		};
	}
	const isMinorUnder15 = ageYears < 15;
	const isMinorUnder18 = ageYears < 18;
	return {
		ageYears,
		isMinorUnder15,
		isMinorUnder18,
		requiresRepresentativeForConsent: isMinorUnder15,
		requiresRepresentativeForContract: isMinorUnder18,
		isAdult: ageYears >= 18,
	};
}

export function calculatePatientAgeString(birthDateVal: unknown): string {
	const age = calculatePatientAgeNumber(birthDateVal);
	if (age === null) return "";
	return String(age);
}

export function calculatePatientAgeWithUnit(birthDateVal: unknown): string {
	const age = calculatePatientAgeNumber(birthDateVal);
	if (age === null) return "";
	const rem10 = age % 10;
	const rem100 = age % 100;
	let unit = "лет";
	if (rem10 === 1 && rem100 !== 11) {
		unit = "год";
	} else if (rem10 >= 2 && rem10 <= 4 && (rem100 < 10 || rem100 >= 20)) {
		unit = "года";
	}
	return `${age} ${unit}`;
}

export function formatDateRussianDayMonthYear(val: unknown): string {
	if (!val) return "";
	let d: Date;
	if (val instanceof Date) {
		d = val;
	} else if (typeof val === "string") {
		const trimmed = val.trim();
		const dotMatch = trimmed.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
		if (dotMatch) {
			const day = Number.parseInt(dotMatch[1] ?? "1", 10);
			const month = Number.parseInt(dotMatch[2] ?? "1", 10) - 1;
			const year = Number.parseInt(dotMatch[3] ?? String(getClinicWallClockParts(new Date(), DEFAULT_CLINIC_TIMEZONE).year), 10);
			d = new Date(year, month, day);
		} else {
			d = new Date(trimmed);
		}
	} else {
		return String(val);
	}

	if (Number.isNaN(d.getTime())) return typeof val === "string" ? val : "";
	const day = d.getDate();
	const monthName = RU_MONTHS_GENITIVE[d.getMonth()] ?? "";
	const year = d.getFullYear();
	return `${day} ${monthName} ${year}`;
}

export function extractYearFromDate(val: unknown): string {
	if (!val) return "";
	if (typeof val === "string") {
		const match = val.match(/\b(\d{4})\b/);
		if (match) return match[1] ?? "";
	}
	if (val instanceof Date && !Number.isNaN(val.getTime())) {
		return String(val.getFullYear());
	}
	return "";
}

export function formatPassportFullString(
	passport?: PassportData | null | undefined,
): string {
	if (!passport) return "";
	const parts: string[] = [];
	const seriesNumber = [passport.series, passport.number]
		.filter(Boolean)
		.join(" ");
	if (seriesNumber) {
		parts.push(`Паспорт РФ: ${seriesNumber}`);
	}
	if (passport.issuedDate) {
		parts.push(`Выдан: ${formatDateDdMmYyyy(passport.issuedDate)}`);
	}
	if (passport.issuedBy) {
		parts.push(passport.issuedBy);
	}
	if (passport.divisionCode) {
		parts.push(`Код подразделения: ${passport.divisionCode}`);
	}
	return parts.join(", ");
}

export function formatMoney(
	amountKopecksOrUnits: number | string,
	_currency = "RUB",
): string {
	try {
		const raw =
			typeof amountKopecksOrUnits === "string"
				? amountKopecksOrUnits.trim().replace(",", ".")
				: amountKopecksOrUnits;
		const kopecks = parseKopecks(raw);
		return formatKopecksRu(kopecks);
	} catch {
		return formatKopecksRu(0);
	}
}
