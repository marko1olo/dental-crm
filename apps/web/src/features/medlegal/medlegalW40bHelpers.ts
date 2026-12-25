import {
	formatDateKeyInTimeZone,
	isValidDateParts,
	isValidTimeParts,
	parseStrictNonNegativeRublesToKopecks,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../store/appStore";

export const DEFAULT_MEDLEGAL_CLINIC_TIMEZONE = DEFAULT_CLINIC_TIMEZONE;

/**
 * Resolves active clinic IANA timezone (explicit -> store draft/profile -> Europe/Moscow).
 */
export function resolveMedLegalClinicTimeZone(
	explicitTimezone?: string | null | undefined,
): string {
	const storeState = useAppStore.getState();
	const draftTz = storeState.clinicProfileDraft?.timezone;
	const dashboardTz = storeState.dashboard?.clinicSettings?.profile?.timezone;
	const candidate =
		(typeof explicitTimezone === "string" && explicitTimezone.trim()) ||
		(typeof draftTz === "string" && draftTz.trim()) ||
		(typeof dashboardTz === "string" && dashboardTz.trim()) ||
		DEFAULT_MEDLEGAL_CLINIC_TIMEZONE;
	return resolveValidIanaTimeZone(candidate, DEFAULT_MEDLEGAL_CLINIC_TIMEZONE);
}

/**
 * Returns YYYY-MM-DD for the clinic's calendar day (never shifts via raw machine local clock / UTC slice).
 */
export function resolveClinicTodayDateKey(
	clinicTimezone?: string | null | undefined,
	now: Date = new Date(),
): string {
	return formatDateKeyInTimeZone(now, resolveMedLegalClinicTimeZone(clinicTimezone));
}

/**
 * Returns calendar year in clinic's IANA timezone (prevents Dec 31 / Jan 1 UTC drift).
 */
export function resolveClinicCalendarYear(
	moment: Date | string | number = new Date(),
	clinicTimezone?: string | null | undefined,
): number {
	const tz = resolveMedLegalClinicTimeZone(clinicTimezone);
	const parsed = moment instanceof Date ? moment : new Date(moment);
	if (Number.isNaN(parsed.getTime())) {
		return getClinicWallClockParts(new Date(), tz).year;
	}
	const dateKey = formatDateKeyInTimeZone(parsed, tz);
	const year = Number.parseInt(dateKey.slice(0, 4), 10);
	return Number.isFinite(year) ? year : getClinicWallClockParts(new Date(), tz).year;
}

/**
 * Returns quarter key like "2026-Q4" in clinic's IANA timezone (zero hardcoded quarters).
 */
export function resolveClinicQuarterKey(
	moment: Date | string | number = new Date(),
	clinicTimezone?: string | null | undefined,
): string {
	const tz = resolveMedLegalClinicTimeZone(clinicTimezone);
	const parsed = moment instanceof Date ? moment : new Date(moment);
	const safeInstant = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
	const parts = getClinicWallClockParts(safeInstant, tz);
	const quarter = Math.floor((parts.month - 1) / 3) + 1;
	return `${parts.year}-Q${quarter}`;
}

/**
 * Formats an instant as `YYYY-MM-DDTHH:mm` in clinic's IANA timezone for `<input type="datetime-local">`.
 */
export function formatClinicDateTimeLocalInput(
	moment: Date | string | number,
	clinicTimezone?: string | null | undefined,
): string {
	const tz = resolveMedLegalClinicTimeZone(clinicTimezone);
	const parsed = moment instanceof Date ? moment : new Date(moment);
	const safeInstant = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
	return formatInClinicTz(safeInstant, tz, "ISO_LOCAL").slice(0, 16);
}

const LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Parses a `<input type="datetime-local">` value as wall-clock time in `clinicTimezone` and returns UTC ISO string.
 * Returns `null` when the string is empty or invalid.
 */
export function parseClinicDateTimeLocalToIso(
	rawValue: string,
	clinicTimezone?: string | null | undefined,
): string | null {
	const trimmed = rawValue.trim();
	if (!trimmed) return null;
	const match = LOCAL_DATETIME_RE.exec(trimmed);
	if (match) {
		const year = Number.parseInt(match[1] ?? "", 10);
		const month = Number.parseInt(match[2] ?? "", 10);
		const day = Number.parseInt(match[3] ?? "", 10);
		const hour = Number.parseInt(match[4] ?? "", 10);
		const minute = Number.parseInt(match[5] ?? "", 10);
		const second = match[6] ? Number.parseInt(match[6], 10) : 0;
		if (!isValidDateParts(year, month, day) || !isValidTimeParts(String(hour), String(minute), String(second))) {
			return null;
		}
		const tz = resolveMedLegalClinicTimeZone(clinicTimezone);
		const targetUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
		let candidateMs = targetUtcMs;
		for (let iter = 0; iter < 4; iter += 1) {
			const wall = getClinicWallClockParts(new Date(candidateMs), tz);
			const wallAsUtcMs = Date.UTC(
				wall.year,
				wall.month - 1,
				wall.day,
				wall.hour,
				wall.minute,
				wall.second,
				0,
			);
			const diffMs = wallAsUtcMs - targetUtcMs;
			if (diffMs === 0) break;
			candidateMs -= diffMs;
		}
		return new Date(candidateMs).toISOString();
	}
	const fallback = new Date(trimmed);
	return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

export type OrthoHandoverAmountsResult =
	| {
			readonly ok: true;
			readonly totalCoursePriceKopecks: number;
			readonly totalPaidKopecks: number;
			readonly incurredActualCostKopecks: number;
			readonly doctorEarnedKopecks: number;
	  }
	| {
			readonly ok: false;
			readonly fieldLabelRu: string;
			readonly error: string;
	  };

function buildMoneyInputErrorRu(fieldLabelRu: string, exampleRub: string): string {
	return `${fieldLabelRu}: введите сумму числом в рублях без слова «руб» и минуса, например ${exampleRub}.`;
}

export function validateOrthoHandoverAmounts(input: {
	readonly contractRub: string;
	readonly paidRub: string;
	readonly incurredRub: string;
	readonly doctorEarnedRub: string;
}): OrthoHandoverAmountsResult {
	const totalCoursePriceKopecks = parseStrictNonNegativeRublesToKopecks(input.contractRub);
	if (totalCoursePriceKopecks === null) {
		return {
			ok: false,
			fieldLabelRu: "Стоимость курса по договору",
			error: buildMoneyInputErrorRu("Стоимость курса по договору", "180 000"),
		};
	}

	const totalPaidKopecks = parseStrictNonNegativeRublesToKopecks(input.paidRub);
	if (totalPaidKopecks === null) {
		return {
			ok: false,
			fieldLabelRu: "Внесено пациентом",
			error: buildMoneyInputErrorRu("Внесено пациентом", "120 000"),
		};
	}

	const incurredActualCostKopecks = parseStrictNonNegativeRublesToKopecks(input.incurredRub);
	if (incurredActualCostKopecks === null) {
		return {
			ok: false,
			fieldLabelRu: "Фактические расходы клиники",
			error: buildMoneyInputErrorRu("Фактические расходы клиники", "85 000"),
		};
	}

	const doctorEarnedKopecks = parseStrictNonNegativeRublesToKopecks(input.doctorEarnedRub);
	if (doctorEarnedKopecks === null) {
		return {
			ok: false,
			fieldLabelRu: "Выполнено врачом",
			error: buildMoneyInputErrorRu("Выполнено врачом", "35 000"),
		};
	}

	return {
		ok: true,
		totalCoursePriceKopecks,
		totalPaidKopecks,
		incurredActualCostKopecks,
		doctorEarnedKopecks,
	};
}

export type TaxCorrectionAmountsResult =
	| {
			readonly ok: true;
			readonly refundedCode1Kopecks: number;
			readonly refundedCode2Kopecks: number;
	  }
	| {
			readonly ok: false;
			readonly error: string;
	  };

export function validateTaxCorrectionAmounts(input: {
	readonly forceCancel999: boolean;
	readonly refundCode1Rub: string;
	readonly refundCode2Rub: string;
}): TaxCorrectionAmountsResult {
	if (input.forceCancel999) {
		return {
			ok: true,
			refundedCode1Kopecks: 0,
			refundedCode2Kopecks: 0,
		};
	}

	const code1 = parseStrictNonNegativeRublesToKopecks(input.refundCode1Rub);
	if (code1 === null) {
		return {
			ok: false,
			error: buildMoneyInputErrorRu("Уменьшение по коду 1", "15 000"),
		};
	}

	const code2 = parseStrictNonNegativeRublesToKopecks(input.refundCode2Rub);
	if (code2 === null) {
		return {
			ok: false,
			error: buildMoneyInputErrorRu("Уменьшение по коду 2", "15 000"),
		};
	}

	return {
		ok: true,
		refundedCode1Kopecks: code1,
		refundedCode2Kopecks: code2,
	};
}
