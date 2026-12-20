import {
	formatDateKeyInTimeZone,
	parseStrictNonNegativeRublesToKopecks,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { useAppStore } from "../../store/appStore";

export const DEFAULT_MEDLEGAL_CLINIC_TIMEZONE = "Europe/Moscow";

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
	const dateKey = formatDateKeyInTimeZone(
		moment,
		resolveMedLegalClinicTimeZone(clinicTimezone),
	);
	const year = Number.parseInt(dateKey.slice(0, 4), 10);
	return Number.isFinite(year) ? year : new Date().getUTCFullYear();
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
