/**
 * FNS MEDICAL TAX DEDUCTION PRESETS & VALIDATORS
 * Russian Tax Identification Number (ИНН), SNILS, Passport & Deduction Presets
 */

import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared";
import { getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";

export * from "./fnsInnValidators";
export * from "./fnsSnilsValidators";
export * from "./fnsKinshipPresets";

/** Нормализует часовой пояс клиники до валидного IANA-идентификатора (SSOT DEFAULT_CLINIC_TIMEZONE). */
export function resolveClinicTimeZone(timeZone?: string | null): string {
	const trimmed = typeof timeZone === "string" ? timeZone.trim() : "";
	return trimmed && isValidIanaTimeZone(trimmed) ? trimmed : DEFAULT_CLINIC_TIMEZONE;
}

/** Возвращает текущий налоговый год в часовом поясе клиники (SSOT clinicTime.ts). */
export function getCurrentClinicTaxYear(
	timeZone?: string | null,
	now: Date | string | number = new Date(),
): number {
	return Number.parseInt(getClinicTodayYmd(resolveClinicTimeZone(timeZone), now).slice(0, 4), 10);
}

/** Поддерживаемые налоговые периоды (текущий год в таймзоне клиники и 3 предыдущих года). */
export function getSupportedTaxYears(
	timeZone?: string | null,
	now: Date | string | number = new Date(),
): readonly [number, number, number, number] {
	const currentYear = getCurrentClinicTaxYear(timeZone, now);
	return [currentYear, currentYear - 1, currentYear - 2, currentYear - 3] as const;
}

/** Поддерживаемые налоговые периоды (текущий и до 3 предыдущих лет). */
export const SUPPORTED_TAX_YEARS: readonly [number, number, number, number] = getSupportedTaxYears();
export type SupportedTaxYear = number;

/** Лимиты социального налогового вычета по обычному лечению (Код 1). */
export const NDFL_LIMITS = {
	CODE_1_MAX_EXPENSE_FROM_2024: 150_000,
	CODE_1_MAX_EXPENSE_LEGACY: 120_000,
	TAX_RATE: 0.13,
} as const;

export type FnsServiceDeductionCode = "1" | "2";

export interface FnsServiceCodePreset {
	code: FnsServiceDeductionCode;
	label: string;
	shortTitle: string;
	description: string;
	hasLimit: boolean;
	typicalDentalServices: readonly string[];
}

export const FNS_SERVICE_CODE_PRESETS: Record<FnsServiceDeductionCode, FnsServiceCodePreset> = {
	"1": {
		code: "1",
		label: "Код 01 — Обычное лечение (Терапия, ортодонтия, гигиена, удаление)",
		shortTitle: "Код 1 (Обычное)",
		description: "Услуги по лечению с ограничением базы вычета 150 000 ₽ в год (максимальный возврат 19 500 ₽).",
		hasLimit: true,
		typicalDentalServices: [
			"Терапевтическое лечение кариеса и пульпита",
			"Профессиональная гигиена полости рта и AirFlow",
			"Ортодонтическое лечение (брекеты, элайнеры)",
			"Простое удаление зубов",
			"Периодонтологическое лечение",
			"Рентгенодиагностика (ОПТГ, КЛКТ, визиография)",
		],
	},
	"2": {
		code: "2",
		label: "Код 02 — Дорогостоящее лечение (Имплантация, костная пластика, синус-лифтинг)",
		shortTitle: "Код 2 (Дорогостоящее)",
		description: "Дорогостоящие медицинские услуги. Вычет 13% рассчитывается от ПОЛНОЙ суммы без ограничения.",
		hasLimit: false,
		typicalDentalServices: [
			"Дентальная имплантация (установка имплантатов)",
			"Костная пластика и направленная костная регенерация (НКР)",
			"Синус-лифтинг (открытый / закрытый)",
			"Сложные реконструктивные челюстно-лицевые хирургические операции",
			"Пластика мягких тканей и расщепление альвеолярного гребня",
		],
	},
};

export const FNS_IDENTITY_DOC_TYPES = [
	{ code: "21", label: "Паспорт гражданина РФ (Код 21)" },
	{ code: "03", label: "Свидетельство о рождении (Код 03)" },
	{ code: "10", label: "Паспорт иностранного гражданина (Код 10)" },
	{ code: "12", label: "Вид на жительство в РФ (Код 12)" },
	{ code: "07", label: "Военный билет (Код 07)" },
	{ code: "91", label: "Иные документы (Код 91)" },
] as const;

export const DEFAULT_FNS_CLINIC_PRESET = {
	clinicName: "",
	inn: "",
	kpp: "",
	ogrn: "",
	taxOfficeCode: "",
	licenseNumber: "",
	licenseDate: "",
	directorName: "",
	directorSnils: "",
	phone: "",
} as const;
