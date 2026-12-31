/**
 * ═══════════════════════════════════════════════════════════════════════════
 * FNS TAX DEDUCTION STATUTORY SCHEMA SPECIFICATION (ПРИКАЗ ФНС № ЕА-7-11/824@)
 * Form KND 1151156 / Electronic XML Format KND 1184043 (UT_SVOPLMEDUSL 5.01)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Statutory references:
 * - Приказ ФНС России от 08.11.2023 № ЕА-7-11/824@
 * - XSD-схема ФНС: UT_SVOPLMEDUSL_1_278_00_05_01_02.xsd (Версия 5.01)
 * - Налоговый кодекс РФ (ст. 219 НК РФ: социальный налоговый вычет за медицинские услуги)
 * - Постановление Правительства РФ от 08.04.2020 № 458 (Перечень дорогостоящих видов лечения)
 */

import { z } from "zod";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts, isValidIanaTimeZone } from "../time/clinicTime.js";
import {
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB,
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB_2024,
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB_PRE2024,
	FNS_FORMAT_VERSION_501,
	FNS_ORDER_824_NAME,
	KND_CERTIFICATE_FORM,
	KND_REGISTRY_ELECTRONIC_FORMAT,
	TAX_DEDUCTION_RELATIONSHIP_MAP,
	type TaxDeductionRelationship,
} from "../finance/taxDeduction.js";

export {
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB,
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB_2024,
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB_PRE2024,
	FNS_FORMAT_VERSION_501,
	FNS_ORDER_824_NAME,
	KND_CERTIFICATE_FORM,
	KND_REGISTRY_ELECTRONIC_FORMAT,
	TAX_DEDUCTION_RELATIONSHIP_MAP,
	type TaxDeductionRelationship,
};

/** Нормативные константы регламента ФНС РФ */
export const KND_1151156 = KND_CERTIFICATE_FORM; // 1151156 Бумажная форма справки
export const KND_1184043 = KND_REGISTRY_ELECTRONIC_FORMAT; // 1184043 Электронный формат XML (UT_SVOPLMEDUSL)
export const FNS_XSD_VERSION_501 = FNS_FORMAT_VERSION_501; // 5.01
export const FNS_NOTICE_NUMBER_MAX_LENGTH = 12;

/**
 * Лимиты социального налогового вычета по ст. 219 НК РФ и прогрессивная шкала НДФЛ (176-ФЗ, ст. 224 НК РФ):
 * - С 01.01.2024: 150 000 ₽ / 15 000 000 копеек (Федеральный закон от 28.04.2023 № 159-ФЗ)
 * - До 01.01.2024: 120 000 ₽ / 12 000 000 копеек
 * - С 01.01.2025 (176-ФЗ): 5-ступенчатая шкала НДФЛ 13% / 15% / 18% / 20% / 22%
 */
export const NDFL_LIMITS = {
	CODE_1_MAX_EXPENSE_FROM_2024: 150000,
	CODE_1_MAX_EXPENSE_FROM_2024_KOPECKS: 15000000,
	CODE_1_MAX_EXPENSE_LEGACY: 120000,
	CODE_1_MAX_EXPENSE_LEGACY_KOPECKS: 12000000,
	TAX_RATE: 0.13,
	HIGH_INCOME_TAX_RATE: 0.15,
	PROGRESSIVE_TAX_RATES_PERCENT: [13, 15, 18, 20, 22] as const,
} as const;

export interface NdflProgressiveTier {
	readonly minIncomeKopecks: bigint;
	readonly maxIncomeKopecks: bigint | null;
	readonly ratePercent: 13 | 15 | 18 | 20 | 22;
	readonly labelRu: string;
}

/** 5-ступенчатая шкала НДФЛ с 2025 г. (Федеральный закон от 12.07.2024 № 176-ФЗ, ст. 224 НК РФ) */
export const FNS_NDFL_PROGRESSIVE_TIERS_2025: readonly NdflProgressiveTier[] = [
	{
		minIncomeKopecks: 0n,
		maxIncomeKopecks: 240_000_000n, // 2.4 млн ₽
		ratePercent: 13,
		labelRu: "13% (до 2,4 млн ₽/год)",
	},
	{
		minIncomeKopecks: 240_000_000n,
		maxIncomeKopecks: 500_000_000n, // 5 млн ₽
		ratePercent: 15,
		labelRu: "15% (свыше 2,4 до 5 млн ₽/год)",
	},
	{
		minIncomeKopecks: 500_000_000n,
		maxIncomeKopecks: 2_000_000_000n, // 20 млн ₽
		ratePercent: 18,
		labelRu: "18% (свыше 5 до 20 млн ₽/год)",
	},
	{
		minIncomeKopecks: 2_000_000_000n,
		maxIncomeKopecks: 5_000_000_000n, // 50 млн ₽
		ratePercent: 20,
		labelRu: "20% (свыше 20 до 50 млн ₽/год)",
	},
	{
		minIncomeKopecks: 5_000_000_000n,
		maxIncomeKopecks: null, // свыше 50 млн ₽
		ratePercent: 22,
		labelRu: "22% (свыше 50 млн ₽/год)",
	},
] as const;

export type NdflRatePercent = 13 | 15 | 18 | 20 | 22;

export function resolveNdflRatePercentForIncomeKopecks(
	annualIncomeKopecks: bigint | number,
	taxYear: number,
): NdflRatePercent {
	const income =
		typeof annualIncomeKopecks === "bigint"
			? annualIncomeKopecks
			: BigInt(Math.max(0, Math.round(annualIncomeKopecks)));
	if (taxYear < 2025) {
		return income > 500_000_000n ? 15 : 13;
	}
	for (let i = FNS_NDFL_PROGRESSIVE_TIERS_2025.length - 1; i >= 0; i--) {
		const tier = FNS_NDFL_PROGRESSIVE_TIERS_2025[i];
		if (tier && income > tier.minIncomeKopecks) {
			return tier.ratePercent;
		}
	}
	return 13;
}

export interface NdflRefundEstimateByRate {
	readonly ratePercent: NdflRatePercent;
	readonly refundCode1Kopecks: number;
	readonly refundCode2Kopecks: number;
	readonly totalRefundKopecks: number;
}

export interface NdflRefundCalculationResult {
	readonly taxYear: number;
	readonly code1LimitKopecks: number;
	readonly code1EligibleKopecks: number;
	readonly code2EligibleKopecks: number;
	readonly appliedRatePercent: NdflRatePercent;
	readonly refundCode1Kopecks: number;
	readonly refundCode2Kopecks: number;
	readonly totalRefundKopecks: number;
	readonly byRate: readonly NdflRefundEstimateByRate[];
}

/**
 * Точный целочисленный расчёт суммы возврата НДФЛ в копейках (BIGINT) по 5-ступенчатой шкале 176-ФЗ.
 */
export function calculateNdflRefundEstimateKopecks(input: {
	code1Kopecks: number | bigint;
	code2Kopecks: number | bigint;
	taxYear: number;
	taxpayerAnnualIncomeKopecks?: number | bigint | null | undefined;
	explicitRatePercent?: NdflRatePercent | null | undefined;
}): NdflRefundCalculationResult {
	const code1 =
		typeof input.code1Kopecks === "bigint"
			? input.code1Kopecks
			: BigInt(Math.max(0, Math.round(input.code1Kopecks)));
	const code2 =
		typeof input.code2Kopecks === "bigint"
			? input.code2Kopecks
			: BigInt(Math.max(0, Math.round(input.code2Kopecks)));

	const limitKopecks =
		input.taxYear >= 2024
			? BigInt(NDFL_LIMITS.CODE_1_MAX_EXPENSE_FROM_2024_KOPECKS)
			: BigInt(NDFL_LIMITS.CODE_1_MAX_EXPENSE_LEGACY_KOPECKS);
	const code1Eligible = code1 > limitKopecks ? limitKopecks : code1;

	const calcForRate = (rate: NdflRatePercent): NdflRefundEstimateByRate => {
		const r = BigInt(rate);
		const r1 = (code1Eligible * r + 50n) / 100n;
		const r2 = (code2 * r + 50n) / 100n;
		return {
			ratePercent: rate,
			refundCode1Kopecks: Number(r1),
			refundCode2Kopecks: Number(r2),
			totalRefundKopecks: Number(r1 + r2),
		};
	};

	const availableRates: readonly NdflRatePercent[] =
		input.taxYear >= 2025 ? [13, 15, 18, 20, 22] : [13, 15];
	const byRate = availableRates.map(calcForRate);

	const appliedRate: NdflRatePercent =
		input.explicitRatePercent ??
		(input.taxpayerAnnualIncomeKopecks != null
			? resolveNdflRatePercentForIncomeKopecks(
					input.taxpayerAnnualIncomeKopecks,
					input.taxYear,
				)
			: 13);

	const applied =
		byRate.find((b) => b.ratePercent === appliedRate) ?? calcForRate(appliedRate);

	return {
		taxYear: input.taxYear,
		code1LimitKopecks: Number(limitKopecks),
		code1EligibleKopecks: Number(code1Eligible),
		code2EligibleKopecks: Number(code2),
		appliedRatePercent: appliedRate,
		refundCode1Kopecks: applied.refundCode1Kopecks,
		refundCode2Kopecks: applied.refundCode2Kopecks,
		totalRefundKopecks: applied.totalRefundKopecks,
		byRate,
	};
}

/** Вычисляет поддерживаемые налоговые периоды относительно текущего года в clinicTimezone. */
export function getSupportedTaxYears(
	clinicTimezone: string = DEFAULT_CLINIC_TIMEZONE,
	now: Date | string | number = new Date(),
): readonly [number, number, number, number] {
	const trimmedTz = clinicTimezone.trim();
	const effectiveTz =
		trimmedTz && isValidIanaTimeZone(trimmedTz) ? trimmedTz : DEFAULT_CLINIC_TIMEZONE;
	const currentYear = getClinicWallClockParts(now, effectiveTz).year;
	return [currentYear - 2, currentYear - 1, currentYear, currentYear + 1] as const;
}

/** Поддерживаемые налоговые периоды */
export const SUPPORTED_TAX_YEARS: readonly [number, number, number, number] = getSupportedTaxYears();
export type SupportedTaxYear = number;

/** Справочник кодов документов, удостоверяющих личность налогоплательщика / пациента */
export const FNS_IDENTITY_DOC_TYPES = [
	{ code: "21", label: "Паспорт гражданина Российской Федерации" },
	{ code: "03", label: "Свидетельство о рождении" },
	{ code: "07", label: "Военный билет" },
	{ code: "10", label: "Паспорт иностранного гражданина" },
	{ code: "12", label: "Вид на жительство в Российской Федерации" },
	{ code: "14", label: "Временное удостоверение личности гражданина РФ" },
	{ code: "91", label: "Иные документы, признаваемые в РФ" },
] as const;

export type FnsIdentityDocCode = (typeof FNS_IDENTITY_DOC_TYPES)[number]["code"];

/** Степень родства пациента к налогоплательщику (Приказ № ЕА-7-11/824@) */
export const FNS_KINSHIP_PRESETS = {
	"1": {
		code: "1" as const,
		label: "1 — Сам налогоплательщик (пациент и плательщик одно лицо)",
		shortLabel: "Лично (сам пациент)",
		samePatientFlag: "1" as const,
		requiresKinshipDoc: false,
	},
	"2": {
		code: "2" as const,
		label: "2 — Супруг (супруга) налогоплательщика",
		shortLabel: "Супруг(а)",
		samePatientFlag: "0" as const,
		requiresKinshipDoc: true,
	},
	"3": {
		code: "3" as const,
		label: "3 — Родитель (мать / отец) налогоплательщика",
		shortLabel: "Родитель",
		samePatientFlag: "0" as const,
		requiresKinshipDoc: true,
	},
	"4": {
		code: "4" as const,
		label: "4 — Ребенок / подопечный (до 18 лет, или до 24 лет при очном обучении)",
		shortLabel: "Ребенок / Подопечный",
		samePatientFlag: "0" as const,
		requiresKinshipDoc: true,
	},
	"5": {
		code: "5" as const,
		label: "5 — Подопечный / брат / сестра (в установленных законом случаях)",
		shortLabel: "Подопечный",
		samePatientFlag: "0" as const,
		requiresKinshipDoc: true,
	},
} as const;

export type FnsKinshipCode = keyof typeof FNS_KINSHIP_PRESETS;

/** Коды медицинских услуг для социального вычета */
export const FNS_SERVICE_CODE_PRESETS = {
	"1": {
		code: "1" as const,
		title: "Код 1 — Обычные медицинские услуги (лечение, гигиена, терапия)",
		description: "Терапевтическая стоматология, эндодонтия, ортодонтия, профгигиена. Лимит базы 150 000 ₽.",
		hasLimit: true,
	},
	"2": {
		code: "2" as const,
		title: "Код 2 — Дорогостоящее лечение (Постановление Правительства РФ № 458)",
		description: "Дентальная имплантация, костная пластика, синус-лифтинг, сложное челюстно-лицевое протезирование. Без ограничений суммы вычета.",
		hasLimit: false,
	},
} as const;

export type FnsServiceDeductionCode = keyof typeof FNS_SERVICE_CODE_PRESETS;

/* ═══════════════════════════════════════════════════════════════════════════
 * ZOD СХЕМЫ СТРОГОГО КОНТРАКТА ДАННЫХ
 * ═══════════════════════════════════════════════════════════════════════════ */

export const fnsFullNameSchema = z.object({
	family: z.string().min(1, "Фамилия обязательна"),
	given: z.string().min(1, "Имя обязательно"),
	patronymic: z.string().optional().nullable(),
}).strict();

export const fnsIdentityDocumentSchema = z.object({
	docTypeCode: z.string().default("21"),
	seriesAndNumber: z.string().min(1, "Серия и номер документа обязательны"),
	issueDate: z.string().optional().nullable(),
	issuedBy: z.string().optional().nullable(),
	subdivisionCode: z.string().optional().nullable(),
}).strict();

export const fnsClinicSchema = z.object({
	inn: z.string().min(10).max(12),
	kpp: z.string().optional().nullable(),
	ogrn: z.string().min(13).max(15),
	name: z.string().default(""),
	organizationName: z.string().optional().nullable(),
	isIndividualEntrepreneur: z.boolean().optional(),
	ipFullName: fnsFullNameSchema.optional().nullable(),
	license: z
		.object({
			number: z.string(),
			date: z.string(),
			issuer: z.string().optional().nullable(),
		})
		.strict()
		.optional()
		.nullable(),
	directorName: z.string().optional().nullable(),
	directorSnils: z.string().optional().nullable(),
	phone: z.string().optional().nullable(),
}).strict();

export const fnsPersonSchema = z.object({
	fullName: fnsFullNameSchema,
	inn: z.string().optional().nullable(),
	snils: z.string().optional().nullable(),
	birthDate: z.string().min(1, "Дата рождения обязательна"),
	identityDocument: fnsIdentityDocumentSchema.optional().nullable(),
}).strict();

export const fnsPatientSchema = z.object({
	patientKinshipCode: z.enum(["1", "2", "3", "4", "5"]).default("1"),
	kinshipCode: z.enum(["1", "2", "3", "4", "5"]).optional().nullable(),
	fullName: fnsFullNameSchema.optional().nullable(),
	inn: z.string().optional().nullable(),
	snils: z.string().optional().nullable(),
	birthDate: z.string().optional().nullable(),
	identityDocument: fnsIdentityDocumentSchema.optional().nullable(),
}).strict();

export const fnsExpensesSchema = z.object({
	code1AmountRub: z.number().nonnegative().optional().nullable(),
	code2AmountRub: z.number().nonnegative().optional().nullable(),
	code1AmountKopecks: z.number().int().nonnegative().optional().nullable(),
	code2AmountKopecks: z.number().int().nonnegative().optional().nullable(),
	totalAmountKopecks: z.number().int().nonnegative().optional().nullable(),
}).strict();

export const fnsSignatorySchema = z.object({
	signatoryRole: z.enum(["1", "2"]).default("1"), // 1 = Руководитель/ИП, 2 = Уполномоченный представитель
	fullName: fnsFullNameSchema,
	snils: z.string().optional().nullable(),
	powerOfAttorneyNumber: z.string().optional().nullable(),
}).strict();

export const fnsFiscalReceiptItemSchema = z.object({
	id: z.string(),
	receiptNumber: z.string(),
	fiscalDocumentNumber: z.string().optional().nullable(),
	receiptDate: z.string(),
	serviceName: z.string(),
	deductionCode: z.enum(["1", "2"]),
	amountRub: z.number().positive(),
	amountKopecks: z.number().int().positive().optional().nullable(),
}).strict();

export const fnsTaxPayloadSchema = z.object({
	documentNumber: z.string().min(1, "Номер справки обязателен"),
	certificateNumber: z.string().min(1).optional().nullable(),
	documentDate: z.union([z.string(), z.date()]),
	taxYear: z.union([z.number(), z.string()]),
	taxInspectionCode: z.string().regex(/^\d{4}$/, "Укажите 4-значный код налогового органа (ИФНС)"),
	certificateKind: z.enum(["1", "2", "3"]).default("1"), // 1 = Первичная, 2 = Корректирующая, 3 = Аннулирующая
	correctionNumber: z.number().int().nonnegative().default(0),
	filePrefix: z.enum(["NO_MEDOPL", "UT_SVOPLMEDUSL"]).optional().nullable(),
	softwareVersion: z.string().optional().nullable(),
	clinic: fnsClinicSchema,
	payer: fnsPersonSchema,
	patient: fnsPatientSchema,
	expenses: fnsExpensesSchema,
	signatory: fnsSignatorySchema.optional().nullable(),
	signer: z
		.object({
			signerType: z.enum(["1", "2"]).optional(),
			fullName: fnsFullNameSchema,
			snils: z.string().optional().nullable(),
		})
		.strict()
		.optional()
		.nullable(),
	receipts: z.array(fnsFiscalReceiptItemSchema).optional().nullable(),
}).strict();

/* ═══════════════════════════════════════════════════════════════════════════
 * ТИПЫ ДЛЯ TYPESCRIPT
 * ═══════════════════════════════════════════════════════════════════════════ */

export interface FnsFullName {
	family: string;
	given: string;
	patronymic?: string | null | undefined;
}

export interface FnsIdentityDocument {
	docTypeCode?: string | null | undefined;
	seriesAndNumber: string;
	issueDate?: string | null | undefined;
	issuedBy?: string | null | undefined;
	subdivisionCode?: string | null | undefined;
}

export interface FnsClinicInfo {
	inn: string;
	kpp?: string | null | undefined;
	ogrn: string;
	name?: string | null | undefined;
	organizationName?: string | null | undefined;
	isIndividualEntrepreneur?: boolean | undefined;
	ipFullName?: FnsFullName | null | undefined;
	license?: {
		number: string;
		date: string;
		issuer?: string | null | undefined;
	} | null | undefined;
	directorName?: string | null | undefined;
	directorSnils?: string | null | undefined;
	phone?: string | null | undefined;
}

export interface FnsPersonInfo {
	fullName: FnsFullName;
	inn?: string | null | undefined;
	snils?: string | null | undefined;
	birthDate: string;
	identityDocument?: FnsIdentityDocument | null | undefined;
}

export type FnsPayerInfo = FnsPersonInfo;

export interface FnsPatientInfo {
	patientKinshipCode: FnsKinshipCode;
	fullName?: FnsFullName | null | undefined;
	inn?: string | null | undefined;
	snils?: string | null | undefined;
	birthDate?: string | null | undefined;
	identityDocument?: FnsIdentityDocument | null | undefined;
}

export interface FnsExpensesInfo {
	code1AmountRub?: number | null | undefined;
	code2AmountRub?: number | null | undefined;
	code1AmountKopecks?: number | null | undefined;
	code2AmountKopecks?: number | null | undefined;
	totalAmountKopecks?: number | null | undefined;
}

export interface FnsSignatoryInfo {
	signatoryRole: "1" | "2";
	fullName: FnsFullName;
	snils?: string | null | undefined;
	powerOfAttorneyNumber?: string | null | undefined;
}

export interface FnsFiscalReceiptItem {
	id: string;
	receiptNumber: string;
	fiscalDocumentNumber?: string | null | undefined;
	receiptDate: string;
	serviceName: string;
	deductionCode: FnsServiceDeductionCode;
	amountRub: number;
	amountKopecks?: number | null | undefined;
}

export interface FnsTaxPayload {
	documentNumber?: string | null | undefined;
	certificateNumber?: string | null | undefined;
	documentDate: string | Date;
	taxYear: number | string;
	taxInspectionCode?: string | null | undefined;
	certificateKind?: "1" | "2" | "3" | null | undefined;
	correctionNumber?: number | null | undefined;
	filePrefix?: "NO_MEDOPL" | "UT_SVOPLMEDUSL" | string | null | undefined;
	softwareVersion?: string | null | undefined;
	clinic: FnsClinicInfo;
	payer: FnsPersonInfo;
	patient: FnsPatientInfo;
	expenses: FnsExpensesInfo;
	signatory?: FnsSignatoryInfo | null | undefined;
	signer?: { signerType?: "1" | "2" | undefined; fullName: FnsFullName; snils?: string | null | undefined } | null | undefined;
	receipts?: FnsFiscalReceiptItem[] | null | undefined;
}

export interface FnsPreflightIssue {
	field: string;
	message: string;
	severity: "error" | "warning";
}
