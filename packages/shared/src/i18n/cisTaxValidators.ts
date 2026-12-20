/**
 * packages/shared/src/i18n/cisTaxValidators.ts
 *
 * Wave W17 & W09:
 * - Strict 12-digit Kazakhstan BIN/IIN modulo-11 (2-pass weights) validator
 * - Strict 17-digit Uzbekistan IKPU (MXIK tasnif.soliq.uz) validator
 * - Pure BigInt RF KND 1151156 Code "1" (150 000 RUB cap) vs Code "2" (expensive, unlimited) resolver
 */

import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "../time/clinicTime.js";
import { resolveTaxDeductionCategoryShared } from "../finance/tax/classification.js";
import { coerceMinorUnitsBigInt } from "./cisCurrencies.js";

export type KzBinIinKind = "iin" | "bin" | "unknown";

export interface KzBinIinValidationResult {
	readonly valid: boolean;
	readonly normalized: string;
	readonly kind: KzBinIinKind;
	readonly controlDigitExpected: number | null;
	readonly passUsed: 1 | 2 | null;
	readonly reason?: string | undefined;
}

const KZ_WEIGHTS_PASS_1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const KZ_WEIGHTS_PASS_2 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2] as const;

/**
 * Validates a 12-digit Kazakhstan BIN (legal entity) or IIN (individual) using
 * the official two-pass modulo-11 weighted checksum algorithm.
 */
export function validateKzBinIin(raw: string): KzBinIinValidationResult {
	const normalized = raw.replace(/[\s-]+/g, "").trim();
	if (!/^\d{12}$/.test(normalized)) {
		return {
			valid: false,
			normalized,
			kind: "unknown",
			controlDigitExpected: null,
			passUsed: null,
			reason: "БИН/ИИН Казахстана обязан содержать ровно 12 цифр.",
		};
	}

	if (normalized === "000000000000") {
		return {
			valid: false,
			normalized,
			kind: "unknown",
			controlDigitExpected: null,
			passUsed: null,
			reason: "Нулевой БИН/ИИН не допускается.",
		};
	}

	const digits: number[] = [];
	for (let i = 0; i < 12; i += 1) {
		digits.push(normalized.charCodeAt(i) - 48);
	}

	let sum1 = 0;
	for (let i = 0; i < 11; i += 1) {
		sum1 += (digits[i] ?? 0) * (KZ_WEIGHTS_PASS_1[i] ?? 0);
	}
	let check = sum1 % 11;
	let passUsed: 1 | 2 = 1;

	if (check === 10) {
		let sum2 = 0;
		for (let i = 0; i < 11; i += 1) {
			sum2 += (digits[i] ?? 0) * (KZ_WEIGHTS_PASS_2[i] ?? 0);
		}
		check = sum2 % 11;
		passUsed = 2;
	}

	if (check === 10) {
		return {
			valid: false,
			normalized,
			kind: "unknown",
			controlDigitExpected: null,
			passUsed,
			reason:
				"Контрольный разряд БИН/ИИН равен 10 после обоих проходов по модулю 11 (недопустимый идентификатор).",
		};
	}

	const fifthDigit = digits[4] ?? 0;
	const month = (digits[2] ?? 0) * 10 + (digits[3] ?? 0);
	const kind: KzBinIinKind =
		fifthDigit >= 4 && fifthDigit <= 6
			? "bin"
			: month >= 1 && month <= 12 && fifthDigit >= 0 && fifthDigit <= 3
				? "iin"
				: "unknown";

	const actualCheck = digits[11] ?? -1;
	if (actualCheck !== check) {
		return {
			valid: false,
			normalized,
			kind,
			controlDigitExpected: check,
			passUsed,
			reason: `Неверная контрольная цифра БИН/ИИН: ожидалась ${check}, получена ${actualCheck}.`,
		};
	}

	return {
		valid: true,
		normalized,
		kind,
		controlDigitExpected: check,
		passUsed,
	};
}

export interface UzIkpuValidationResult {
	readonly valid: boolean;
	readonly normalized: string;
	readonly groupCode: string | null;
	readonly classCode: string | null;
	readonly positionCode: string | null;
	readonly subPositionCode: string | null;
	readonly brandCode: string | null;
	readonly attributeCode: string | null;
	readonly isMedicalServiceGroup: boolean;
	readonly reason?: string | undefined;
}

/**
 * Validates a 17-digit Uzbekistan IKPU (MXIK) code from tasnif.soliq.uz.
 * Structure: GGG CC PPP SSS BBB AAA (3+2+3+3+3+3 = 17 digits).
 */
export function validateUzIkpu(raw: string): UzIkpuValidationResult {
	const normalized = raw.replace(/[\s-]+/g, "").trim();
	if (!/^\d{17}$/.test(normalized)) {
		return {
			valid: false,
			normalized,
			groupCode: null,
			classCode: null,
			positionCode: null,
			subPositionCode: null,
			brandCode: null,
			attributeCode: null,
			isMedicalServiceGroup: false,
			reason: "Код ИКПУ (MXIK) Узбекистана обязан содержать ровно 17 цифр.",
		};
	}

	if (/^0{17}$/.test(normalized)) {
		return {
			valid: false,
			normalized,
			groupCode: null,
			classCode: null,
			positionCode: null,
			subPositionCode: null,
			brandCode: null,
			attributeCode: null,
			isMedicalServiceGroup: false,
			reason: "Нулевой код ИКПУ не допускается в реестре tasnif.soliq.uz.",
		};
	}

	const groupCode = normalized.slice(0, 3);
	const classCode = normalized.slice(3, 5);
	const positionCode = normalized.slice(5, 8);
	const subPositionCode = normalized.slice(8, 11);
	const brandCode = normalized.slice(11, 14);
	const attributeCode = normalized.slice(14, 17);

	if (groupCode === "000") {
		return {
			valid: false,
			normalized,
			groupCode,
			classCode,
			positionCode,
			subPositionCode,
			brandCode,
			attributeCode,
			isMedicalServiceGroup: false,
			reason: "Код группы ИКПУ не может начинаться с 000.",
		};
	}

	const isMedicalServiceGroup = groupCode === "086" || groupCode === "107";

	return {
		valid: true,
		normalized,
		groupCode,
		classCode,
		positionCode,
		subPositionCode,
		brandCode,
		attributeCode,
		isMedicalServiceGroup,
	};
}

export type NdflDeductionCode = "1" | "2";

export interface ResolveNdflDeductionInput {
	readonly fiscalTaxDeductionCode?: string | null | undefined;
	readonly explicitCode?: string | null | undefined;
	readonly isDecree458Expensive?: boolean | null | undefined;
	readonly code804n?: string | null | undefined;
	readonly serviceName?: string | null | undefined;
}

export interface NdflDeductionResolution {
	readonly code: NdflDeductionCode;
	readonly isExpensiveTreatment: boolean;
	readonly annualLimitKopecks: bigint | null;
	readonly source:
		| "country_fiscal_codes"
		| "decree_458_flag"
		| "explicit_code"
		| "nomenclature_classifier";
	readonly labelRu: string;
}

export const NDFL_CODE1_ANNUAL_LIMIT_KOPECKS_2024_PLUS = 15_000_000n;
export const NDFL_CODE1_ANNUAL_LIMIT_KOPECKS_PRE_2024 = 12_000_000n;

export function getNdflCode1AnnualLimitKopecks(taxYear: number): bigint {
	return taxYear >= 2024
		? NDFL_CODE1_ANNUAL_LIMIT_KOPECKS_2024_PLUS
		: NDFL_CODE1_ANNUAL_LIMIT_KOPECKS_PRE_2024;
}

/**
 * Resolves RF KND 1151156 tax deduction code ("1" standard up to 150 000 RUB vs
 * "2" expensive treatment under PP RF No. 458 with no statutory cap).
 */
export function resolveNdflDeductionCode(
	input: ResolveNdflDeductionInput,
	taxYear: number = getClinicWallClockParts(new Date(), DEFAULT_CLINIC_TIMEZONE).year,
): NdflDeductionResolution {
	const limitKop = getNdflCode1AnnualLimitKopecks(taxYear);
	const buildResult = (
		code: NdflDeductionCode,
		source: NdflDeductionResolution["source"],
	): NdflDeductionResolution =>
		code === "2"
			? {
					code: "2",
					isExpensiveTreatment: true,
					annualLimitKopecks: null,
					source,
					labelRu:
						"Дорогостоящее лечение (Код 2 — без лимита по ПП РФ № 458)",
				}
			: {
					code: "1",
					isExpensiveTreatment: false,
					annualLimitKopecks: limitKop,
					source,
					labelRu:
						"Обычное лечение (Код 1 — лимит 150 000 ₽ в год по ст. 219 НК РФ)",
				};

	const dbCode = input.fiscalTaxDeductionCode?.trim();
	if (dbCode === "1" || dbCode === "2") {
		return buildResult(dbCode, "country_fiscal_codes");
	}

	if (input.isDecree458Expensive === true) {
		return buildResult("2", "decree_458_flag");
	}

	const explicit = input.explicitCode?.trim();
	if (explicit === "1" || explicit === "2") {
		return buildResult(explicit, "explicit_code");
	}

	const classified = resolveTaxDeductionCategoryShared(
		input.code804n ?? undefined,
		input.serviceName ?? undefined,
	);
	return buildResult(classified, "nomenclature_classifier");
}

export interface NdflSplitLineInput {
	readonly amountKopecks: bigint | number | string;
	readonly deductionCode: NdflDeductionCode;
	readonly isRefund?: boolean | undefined;
}

export interface NdflSplitSummaryBigInt {
	readonly taxYear: number;
	readonly code1GrossKopecks: bigint;
	readonly code2GrossKopecks: bigint;
	readonly code1RefundKopecks: bigint;
	readonly code2RefundKopecks: bigint;
	readonly code1NetKopecks: bigint;
	readonly code2NetKopecks: bigint;
	readonly code1LimitKopecks: bigint;
	readonly code1EligibleKopecks: bigint;
	readonly code2EligibleKopecks: bigint;
	readonly totalPaidNetKopecks: bigint;
	readonly totalEligibleKopecks: bigint;
	readonly estimatedRefund13Kopecks: bigint;
	readonly estimatedRefund15Kopecks: bigint;
}

/**
 * Pure BigInt KND 1151156 Code 1 / Code 2 deduction split & refund engine (0 float drift).
 */
export function calculateNdflDeductionSplitBigInt(
	lines: readonly NdflSplitLineInput[],
	taxYear: number = getClinicWallClockParts(new Date(), DEFAULT_CLINIC_TIMEZONE).year,
): NdflSplitSummaryBigInt {
	let code1GrossKopecks = 0n;
	let code2GrossKopecks = 0n;
	let code1RefundKopecks = 0n;
	let code2RefundKopecks = 0n;

	for (const line of lines) {
		const raw = coerceMinorUnitsBigInt(line.amountKopecks);
		if (raw === 0n) continue;
		const isRefund = line.isRefund === true || raw < 0n;
		const absKop = raw < 0n ? -raw : raw;
		if (isRefund) {
			if (line.deductionCode === "2") {
				code2RefundKopecks += absKop;
			} else {
				code1RefundKopecks += absKop;
			}
		} else if (line.deductionCode === "2") {
			code2GrossKopecks += absKop;
		} else {
			code1GrossKopecks += absKop;
		}
	}

	const code1NetKopecks =
		code1GrossKopecks > code1RefundKopecks
			? code1GrossKopecks - code1RefundKopecks
			: 0n;
	const code2NetKopecks =
		code2GrossKopecks > code2RefundKopecks
			? code2GrossKopecks - code2RefundKopecks
			: 0n;

	const code1LimitKopecks = getNdflCode1AnnualLimitKopecks(taxYear);
	const code1EligibleKopecks =
		code1NetKopecks > code1LimitKopecks ? code1LimitKopecks : code1NetKopecks;
	const code2EligibleKopecks = code2NetKopecks;
	const totalPaidNetKopecks = code1NetKopecks + code2NetKopecks;
	const totalEligibleKopecks = code1EligibleKopecks + code2EligibleKopecks;

	const estimatedRefund13Kopecks = (totalEligibleKopecks * 13n + 50n) / 100n;
	const estimatedRefund15Kopecks = (totalEligibleKopecks * 15n + 50n) / 100n;

	return {
		taxYear,
		code1GrossKopecks,
		code2GrossKopecks,
		code1RefundKopecks,
		code2RefundKopecks,
		code1NetKopecks,
		code2NetKopecks,
		code1LimitKopecks,
		code1EligibleKopecks,
		code2EligibleKopecks,
		totalPaidNetKopecks,
		totalEligibleKopecks,
		estimatedRefund13Kopecks,
		estimatedRefund15Kopecks,
	};
}
