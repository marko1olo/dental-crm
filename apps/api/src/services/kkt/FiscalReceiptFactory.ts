/**
 * Production-Grade 54-FZ Fiscal Receipt Factory (FFD 1.2 / ФФД 1.2).
 * Formats, validates, and builds compliant fiscal receipts with full lifecycle:
 * - Advance / Prepayment (признак 1..3: advance, full_prepayment, prepayment)
 * - Advance Offset / Final Settlement (признак 4: full_payment, advance_offset)
 * - Split payments (Cash + Electronic/Card + SBP + Advance Offset) with kopeck-exact arithmetic
 * - Tag mappings: 1054, 1212, 1214, 1081, 1031, 1215, 1199 (Без НДС ст. 149 НК РФ), 2108, 1055
 * - Tag 2000 / Tag 1162 / Tag 1163: DataMatrix GS1 / Честный ЗНАК / МДЛП Marking Codes
 */

import { z } from "zod";
import {
	buildFfd12Tag2000MarkingPayload,
	type CreateFiscalReceiptPayloadInput,
	type CreateFiscalReceiptPayloadOutput,
	FFD12_TAG_1054_OPERATION_CODES,
	FFD12_TAG_1055_TAXATION_CODES,
	FFD12_TAG_1057_AGENT_CODES,
	FFD12_TAG_1199_VAT_CODES,
	FFD12_TAG_1212_SUBJECT_CODES,
	FFD12_TAG_1214_METHOD_CODES,
	FFD12_TAG_1222_AGENT_CODES,
	FFD12_TAG_2108_MEASURE_CODES,
	type Ffd12AgentSign,
	type Ffd12OperationType,
	type Ffd12PaymentMethod,
	type Ffd12PaymentSubject,
	type Ffd12QuantityMeasure,
	type Ffd12TaxationSystem,
	type Ffd12VatRate,
	type FiscalReceiptItemInput,
	kopecksToNumericString,
	normalizeTaxDeductionCode,
	parseChestnyZnakDataMatrix,
} from "@dental/shared";

export interface Ffd12ItemPayload {
	name: string;
	priceKopecks: number;
	quantity: number;
	amountKopecks: number;
	tag1030_subjectName: string;
	tag1079_unitPriceRub: string;
	tag1023_quantity: number;
	tag1043_amountRub: string;
	tag1212_paymentSubject: number;
	tag1214_paymentMethod: number;
	tag1199_vatRate: number;
	tag2108_quantityMeasure: number;
	tag1222_agentSign?: number | null | undefined;
	medicalServiceCodeMzk?: string | null | undefined;
	markingCode?: string | null | undefined;
	isMedicalTaxDeductible?: boolean | undefined;
	taxDeductionCode?: string | null | undefined;
	tag2000_markingPayload?: {
		readonly tag1163_markingCode: string;
		readonly tag2106_checkResult: number;
		readonly tag2107_productStatus: number;
		readonly gtin: string;
		readonly serialNumber: string;
	} | null | undefined;
}

export interface Ffd12ReceiptPayload {
	tag1054_operationType: number;
	tag1055_taxationSystem: number;
	tag1057_agentSign?: number | null | undefined;
	tag1009_paymentAddress?: string | undefined;
	tag1187_paymentPlace?: string | undefined;
	tag1021_cashierName: string;
	tag1203_cashierInn?: string | null | undefined;
	tag1008_customerContact: string;
	tag1227_customerName?: string | null | undefined;
	tag1228_customerInn?: string | null | undefined;
	tag1020_totalRub: string;
	totalKopecks: number;
	payments: {
		tag1031_cashRub: string;
		cashKopecks: number;
		tag1081_electronicRub: string;
		electronicCardKopecks: number;
		sbpKopecks: number;
		tag1215_prepaidAdvanceOffsetRub: string;
		prepaidKopecks: number;
		tag1216_creditRub?: string | undefined;
		creditKopecks?: number | undefined;
	};
	items: Ffd12ItemPayload[];
	taxDeductionCategory: "1" | "2";
	tag1192_additionalAttribute?: string | undefined;
	isCorrection?: boolean | undefined;
	correctionDetails?: {
		readonly correctionType: "self_initiated" | "by_instruction";
		readonly tag1173_correctionType: 0 | 1;
		readonly tag1178_correctionDocDate?: string | undefined;
		readonly tag1179_correctionDocNumber?: string | undefined;
		readonly correctionDescription?: string | undefined;
	} | undefined;
}

export interface Ffd12OrderedTlvEntry {
	readonly tag: number;
	readonly value: string | number;
}

export interface Mine27Shift24hGuardResult {
	readonly shiftExceeded24h: boolean;
	readonly rotationRequired: boolean;
	readonly elapsedMinutes: number | null;
	readonly remainingMinutes: number | null;
	readonly expiresAtIso: string | null;
}

const MINE27_SHIFT_THRESHOLD_MINUTES = 23 * 60 + 55; // 1435 min (23h 55m)
const MINE27_SHIFT_LIMIT_MINUTES = 24 * 60; // 1440 min (24h)

/**
 * MINE-27: Checks whether FN shift has reached >= 23h 55m (1435 min) and requires rotation
 * before dispatching a new fiscal receipt to KKT.
 */
export function evaluateFnShift24hMine27Guard(params: {
	readonly shiftOpenedAt?: Date | string | null | undefined;
	readonly nowMs?: number | undefined;
}): Mine27Shift24hGuardResult {
	if (!params.shiftOpenedAt) {
		return {
			shiftExceeded24h: false,
			rotationRequired: false,
			elapsedMinutes: null,
			remainingMinutes: null,
			expiresAtIso: null,
		};
	}
	const openedMs =
		params.shiftOpenedAt instanceof Date
			? params.shiftOpenedAt.getTime()
			: Date.parse(params.shiftOpenedAt);
	if (Number.isNaN(openedMs)) {
		return {
			shiftExceeded24h: false,
			rotationRequired: false,
			elapsedMinutes: null,
			remainingMinutes: null,
			expiresAtIso: null,
		};
	}
	const nowMs = params.nowMs ?? Date.now();
	const elapsedMinutes = Math.max(0, Math.floor((nowMs - openedMs) / 60_000));
	const remainingMinutes = MINE27_SHIFT_LIMIT_MINUTES - elapsedMinutes;
	const rotationRequired = elapsedMinutes >= MINE27_SHIFT_THRESHOLD_MINUTES;
	return {
		shiftExceeded24h: remainingMinutes <= 0,
		rotationRequired,
		elapsedMinutes,
		remainingMinutes,
		expiresAtIso: new Date(openedMs + MINE27_SHIFT_LIMIT_MINUTES * 60_000).toISOString(),
	};
}

const REQUIRED_FFD12_CORE_TAGS = [1054, 1055, 1020, 1031, 1081, 1215] as const;
const FORBIDDEN_NON_FFD12_TAGS = new Set<number>([10531, 701]);
const PAYMENT_BREAKDOWN_TAGS = [1031, 1081, 1215, 1216] as const;

/**
 * WebTruth (Order FNS No. ED-7-20/662@, Table 114):
 * - 0 = piece/unit, 10 = gram, 11 = kilogram, 255 = other
 * - 70 = day (сутки), 71 = hour (час), 72 = minute (минута)
 * Explicit 70/71/72 values guard runtime until L1 rebuilds `@dental/shared/dist`
 * after fixing `packages/shared/src/fiscal/ffd12Types.ts` (previously 20/21/22 = cm/dm/m).
 */
const STATUTORY_FFD12_TAG_2108_CODES: Readonly<Record<Ffd12QuantityMeasure, number>> = {
	piece: FFD12_TAG_2108_MEASURE_CODES.piece,
	gram: FFD12_TAG_2108_MEASURE_CODES.gram,
	kilogram: FFD12_TAG_2108_MEASURE_CODES.kilogram,
	day: 70,
	hour: 71,
	minute: 72,
	other: FFD12_TAG_2108_MEASURE_CODES.other,
};

function resolveCodeFromMap<TKey extends string>(
	map: Readonly<Record<TKey, number>>,
	key: string | null | undefined,
	label: string,
): number {
	if (typeof key === "string" && key.length > 0) {
		for (const [entryKey, entryValue] of Object.entries(map)) {
			if (entryKey === key && typeof entryValue === "number") {
				return entryValue;
			}
		}
	}
	throw new RangeError(`${label} не задан или неизвестен: ${String(key ?? "undefined")}.`);
}

/**
 * Validates statutory FFD 1.2 TLV tag ordering and forbids MDLP/non-FFD tags (10531, 701):
 * - Header tags (1054, 1055) must appear strictly before receipt total (1020)
 * - Receipt total (1020) must appear strictly before payment breakdown tags (1031, 1081, 1215, 1216)
 * - Required core FFD 1.2 tags (1054, 1055, 1020, 1031, 1081, 1215) must be present
 */
export function assertValidFfd12TlvTags(tags: readonly Ffd12OrderedTlvEntry[]): void {
	for (const entry of tags) {
		if (FORBIDDEN_NON_FFD12_TAGS.has(entry.tag)) {
			throw new Error(
				`FFD 1.2 TLV invariant violation: tag ${entry.tag} is not a statutory FFD 1.2 receipt tag (10531 is an MDLP schema code).`,
			);
		}
	}
	for (const requiredTag of REQUIRED_FFD12_CORE_TAGS) {
		if (!tags.some((entry) => entry.tag === requiredTag)) {
			throw new Error(
				`FFD 1.2 TLV invariant violation: required tag ${requiredTag} is missing`,
			);
		}
	}
	const idx1054 = tags.findIndex((entry) => entry.tag === 1054);
	const idx1055 = tags.findIndex((entry) => entry.tag === 1055);
	const idx1020 = tags.findIndex((entry) => entry.tag === 1020);
	if (idx1054 > idx1020 || idx1055 > idx1020) {
		throw new Error(
			`FFD 1.2 TLV invariant violation: header tags 1054/1055 must precede total tag 1020`,
		);
	}
	for (const payTag of PAYMENT_BREAKDOWN_TAGS) {
		const idxPay = tags.findIndex((entry) => entry.tag === payTag);
		if (idxPay !== -1 && idx1020 > idxPay) {
			throw new Error(
				`FFD 1.2 TLV invariant violation: total tag 1020 (index ${idx1020}) must precede payment tag ${payTag} (index ${idxPay})`,
			);
		}
	}
}

export function buildOrderedFfd12TlvTags(
	receipt: Ffd12ReceiptPayload,
): Ffd12OrderedTlvEntry[] {
	const entries: Ffd12OrderedTlvEntry[] = [
		{ tag: 1054, value: receipt.tag1054_operationType },
		{ tag: 1055, value: receipt.tag1055_taxationSystem },
	];
	if (typeof receipt.tag1057_agentSign === "number") {
		entries.push({ tag: 1057, value: receipt.tag1057_agentSign });
	}
	entries.push({ tag: 1021, value: receipt.tag1021_cashierName });
	if (receipt.tag1203_cashierInn) {
		entries.push({ tag: 1203, value: receipt.tag1203_cashierInn });
	}
	if (receipt.tag1008_customerContact) {
		entries.push({ tag: 1008, value: receipt.tag1008_customerContact });
	}
	if (receipt.tag1227_customerName) {
		entries.push({ tag: 1227, value: receipt.tag1227_customerName });
	}
	if (receipt.tag1228_customerInn) {
		entries.push({ tag: 1228, value: receipt.tag1228_customerInn });
	}
	for (const item of receipt.items) {
		entries.push({ tag: 1059, value: item.tag1030_subjectName });
	}
	entries.push(
		{ tag: 1020, value: receipt.tag1020_totalRub },
		{ tag: 1031, value: receipt.payments.tag1031_cashRub },
		{ tag: 1081, value: receipt.payments.tag1081_electronicRub },
		{ tag: 1215, value: receipt.payments.tag1215_prepaidAdvanceOffsetRub },
	);
	if (receipt.payments.tag1216_creditRub !== undefined) {
		entries.push({ tag: 1216, value: receipt.payments.tag1216_creditRub });
	}
	if (receipt.tag1192_additionalAttribute) {
		entries.push({ tag: 1192, value: receipt.tag1192_additionalAttribute });
	}
	assertValidFfd12TlvTags(entries);
	return entries;
}

export interface KktExecutionResult {
	success: boolean;
	fnSerial: string;
	fiscalDocumentNumber: string;
	fiscalSign: string;
	receiptIssuedAt: string;
	ofdVerificationUrl: string;
	queueStatus: "printed" | "hardware_offline";
	errorMessage?: string | undefined;
}

export class FiscalReceiptFactory {
	/**
	 * Tag 1054: Operation type (1=Income, 2=Income Return, 3=Expense, 4=Expense Return)
	 */
	public static resolveTag1054(operationType?: Ffd12OperationType | null): number {
		return resolveCodeFromMap(
			FFD12_TAG_1054_OPERATION_CODES,
			operationType,
			"Тип операции (тег 1054)",
		);
	}

	/**
	 * Tag 1212: Payment Subject (SSOT: FFD12_TAG_1212_SUBJECT_CODES)
	 */
	public static resolveTag1212(subject?: Ffd12PaymentSubject | null): number {
		return resolveCodeFromMap(
			FFD12_TAG_1212_SUBJECT_CODES,
			subject,
			"Предмет расчёта (тег 1212)",
		);
	}

	/**
	 * Tag 1214: Payment Method (SSOT: FFD12_TAG_1214_METHOD_CODES)
	 */
	public static resolveTag1214(method?: Ffd12PaymentMethod | null): number {
		return resolveCodeFromMap(
			FFD12_TAG_1214_METHOD_CODES,
			method,
			"Способ расчёта (тег 1214)",
		);
	}

	/**
	 * Tag 1199: VAT rate (SSOT: FFD12_TAG_1199_VAT_CODES; fail-closed on undefined/unknown)
	 */
	public static resolveTag1199(vatRate?: Ffd12VatRate | null): number {
		return resolveCodeFromMap(
			FFD12_TAG_1199_VAT_CODES,
			vatRate,
			"Ставка НДС (тег 1199)",
		);
	}

	/**
	 * Tag 2108: Quantity measure per Order FNS No. ED-7-20/662@, Table 114
	 * (0=piece, 10=gram, 11=kilogram, 70=day, 71=hour, 72=minute, 255=other)
	 */
	public static resolveTag2108(measure?: Ffd12QuantityMeasure | null): number {
		return resolveCodeFromMap(
			STATUTORY_FFD12_TAG_2108_CODES,
			measure,
			"Мера количества (тег 2108)",
		);
	}

	/**
	 * Tag 1055: Taxation system (1=OSN, 2=USN Income, 4=USN Income-Expense, 16=ESXN, 32=PSN)
	 */
	public static resolveTag1055(taxation?: Ffd12TaxationSystem | null): number {
		return resolveCodeFromMap(
			FFD12_TAG_1055_TAXATION_CODES,
			taxation,
			"Система налогообложения (тег 1055)",
		);
	}

	/**
	 * Tag 1057: Agent Sign in receipt
	 */
	public static resolveTag1057(agentSign?: Ffd12AgentSign | null): number | null {
		if (!agentSign) return null;
		return Object.prototype.hasOwnProperty.call(FFD12_TAG_1057_AGENT_CODES, agentSign)
			? FFD12_TAG_1057_AGENT_CODES[agentSign]
			: null;
	}

	/**
	 * Tag 1222: Agent Sign per subject
	 */
	public static resolveTag1222(agentSign?: Ffd12AgentSign | null): number | null {
		if (!agentSign) return null;
		return Object.prototype.hasOwnProperty.call(FFD12_TAG_1222_AGENT_CODES, agentSign)
			? FFD12_TAG_1222_AGENT_CODES[agentSign]
			: null;
	}

	/**
	 * Constructs structured FFD 1.2 compliant receipt payload.
	 */
	public static buildFfd12Receipt(
		input: Omit<
			CreateFiscalReceiptPayloadOutput | CreateFiscalReceiptPayloadInput,
			"patientId"
		> & {
			readonly patientId?: string | null | undefined;
			readonly additionalAttribute1192?: string | undefined;
			readonly creditKopecks?: number | undefined;
		},
	): Ffd12ReceiptPayload {
		const items: Ffd12ItemPayload[] = input.items.map((item) => {
			const tag1212 = this.resolveTag1212(item.subject ?? "service");
			const tag1214 = this.resolveTag1214(item.method ?? "full_payment");
			const tag1199 = this.resolveTag1199(item.vatRate);
			const tag2108 = this.resolveTag2108(item.measure ?? "piece");
			const tag1222 = this.resolveTag1222(item.agentSign);
			const quantity =
				item.quantity === undefined
					? 1
					: typeof item.quantity === "number" &&
						  Number.isFinite(item.quantity) &&
						  item.quantity > 0
						? item.quantity
						: (() => {
								throw new RangeError(
									`Некорректное количество в позиции "${item.name}": ${String(item.quantity)}.`,
								);
							})();

			let markingPayload: Ffd12ItemPayload["tag2000_markingPayload"] = null;
			if (item.markingCode && item.markingCode.trim().length > 0) {
				const parsed = parseChestnyZnakDataMatrix(item.markingCode);
				if (parsed.isValid && parsed.gtin && parsed.serialNumber) {
					markingPayload = buildFfd12Tag2000MarkingPayload({
						rawDataMatrix: item.markingCode,
						gtin: parsed.gtin,
						serialNumber: parsed.serialNumber,
						cryptoKey: parsed.cryptoKey,
						cryptoTail: parsed.cryptoTail,
					});
				}
			}

			const isMedicalTaxDeductible =
				"isMedicalTaxDeductible" in item &&
				typeof item.isMedicalTaxDeductible === "boolean"
					? item.isMedicalTaxDeductible
					: undefined;
			const taxDeductionCode =
				"taxDeductionCode" in item && typeof item.taxDeductionCode === "string"
					? item.taxDeductionCode
					: null;

			return {
				name: item.name,
				priceKopecks: item.priceKopecks,
				quantity,
				amountKopecks: item.amountKopecks,
				tag1030_subjectName: item.name,
				tag1079_unitPriceRub: kopecksToNumericString(item.priceKopecks),
				tag1023_quantity: quantity,
				tag1043_amountRub: kopecksToNumericString(item.amountKopecks),
				tag1212_paymentSubject: tag1212,
				tag1214_paymentMethod: tag1214,
				tag1199_vatRate: tag1199,
				tag2108_quantityMeasure: tag2108,
				tag1222_agentSign: tag1222,
				medicalServiceCodeMzk: item.medicalServiceCode804n ?? null,
				markingCode: item.markingCode ?? null,
				...(isMedicalTaxDeductible !== undefined
					? { isMedicalTaxDeductible }
					: {}),
				...(taxDeductionCode ? { taxDeductionCode } : {}),
				tag2000_markingPayload: markingPayload,
			};
		});

		const cashKopecks = input.cashKopecks ?? 0;
		const electronicCardKopecks = input.electronicCardKopecks ?? 0;
		const sbpKopecks = input.sbpKopecks ?? 0;
		const prepaidKopecks = input.prepaidKopecks ?? 0;
		const creditKopecks = input.creditKopecks ?? 0;
		const totalElectronicKopecks = electronicCardKopecks + sbpKopecks;

		const isCorrection = input.isCorrection === true;
		const rawCorrectionType =
			input.correctionType === "by_instruction" ? "by_instruction" : "self_initiated";
		const rawCorrectionDocDate =
			typeof input.correctionDocDate === "string" && input.correctionDocDate.trim().length > 0
				? input.correctionDocDate.trim()
				: undefined;
		const rawCorrectionDocNumber =
			typeof input.correctionDocNumber === "string" && input.correctionDocNumber.trim().length > 0
				? input.correctionDocNumber.trim()
				: undefined;
		const rawCorrectionDescription =
			"correctionDescription" in input &&
			typeof input.correctionDescription === "string" &&
			input.correctionDescription.trim().length > 0
				? input.correctionDescription.trim()
				: undefined;

		return {
			tag1054_operationType: this.resolveTag1054(input.operationType ?? "income"),
			tag1055_taxationSystem: this.resolveTag1055(input.taxationSystem),
			tag1057_agentSign: this.resolveTag1057(input.agentSign),
			tag1021_cashierName:
				typeof input.cashierFullName === "string" ? input.cashierFullName.trim() : "",
			tag1203_cashierInn: typeof input.cashierInn === "string" ? input.cashierInn : null,
			tag1008_customerContact: typeof input.customerContact === "string" ? input.customerContact : "",
			tag1227_customerName: typeof input.customerName === "string" ? input.customerName : null,
			tag1228_customerInn: typeof input.customerInn === "string" ? input.customerInn : null,
			tag1009_paymentAddress: typeof input.paymentAddress === "string" ? input.paymentAddress : undefined,
			tag1187_paymentPlace: typeof input.paymentPlace === "string" ? input.paymentPlace : undefined,
			tag1020_totalRub: kopecksToNumericString(input.totalKopecks),
			totalKopecks: input.totalKopecks,
			payments: {
				tag1031_cashRub: kopecksToNumericString(cashKopecks),
				cashKopecks,
				tag1081_electronicRub: kopecksToNumericString(totalElectronicKopecks),
				electronicCardKopecks,
				sbpKopecks,
				tag1215_prepaidAdvanceOffsetRub: kopecksToNumericString(prepaidKopecks),
				prepaidKopecks,
				tag1216_creditRub: kopecksToNumericString(creditKopecks),
				creditKopecks,
			},
			items,
			taxDeductionCategory: (() => {
				const rawDeduction = input.taxDeductionSummaryCode;
				if (rawDeduction === undefined || rawDeduction === null || rawDeduction.trim() === "") {
					return "1";
				}
				const normalized = normalizeTaxDeductionCode(rawDeduction);
				if (normalized === null) {
					throw new RangeError(
						`Неизвестный код налогового вычета: "${String(rawDeduction)}".`,
					);
				}
				return normalized === "02" ? "2" : "1";
			})(),
			...(typeof input.additionalAttribute1192 === "string" &&
			input.additionalAttribute1192.trim().length > 0
				? { tag1192_additionalAttribute: input.additionalAttribute1192.trim() }
				: {}),
			...(isCorrection
				? {
						isCorrection: true,
						correctionDetails: {
							correctionType: rawCorrectionType,
							tag1173_correctionType: rawCorrectionType === "by_instruction" ? 1 : 0,
							...(rawCorrectionDocDate ? { tag1178_correctionDocDate: rawCorrectionDocDate } : {}),
							...(rawCorrectionType === "by_instruction" && rawCorrectionDocNumber
								? { tag1179_correctionDocNumber: rawCorrectionDocNumber }
								: {}),
							...(rawCorrectionDescription ? { correctionDescription: rawCorrectionDescription } : {}),
						},
					}
				: {}),
		};
	}


	/**
	 * Builds OFD verification URL for patient check lookup.
	 */
	public static buildOfdUrl(params: {
		fn: string;
		fd: string;
		fpd: string;
		amountKopecks: number;
		operationType: string;
	}): string {
		const n =
			params.operationType === "income_return"
				? "2"
				: params.operationType === "expense"
					? "3"
					: params.operationType === "expense_return"
						? "4"
						: "1";
		const sumRub = kopecksToNumericString(params.amountKopecks);
		return `https://ofd.ru/check?fn=${encodeURIComponent(params.fn)}&fd=${encodeURIComponent(params.fd)}&fpd=${encodeURIComponent(params.fpd)}&s=${sumRub}&n=${n}`;
	}
}
