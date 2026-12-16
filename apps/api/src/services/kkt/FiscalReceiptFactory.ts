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
	FFD12_TAG_1057_AGENT_CODES,
	FFD12_TAG_1222_AGENT_CODES,
	type Ffd12AgentSign,
	type Ffd12OperationType,
	type Ffd12PaymentMethod,
	type Ffd12PaymentSubject,
	type Ffd12QuantityMeasure,
	type Ffd12TaxationSystem,
	type Ffd12VatRate,
	type FiscalReceiptItemInput,
	kopecksToNumericString,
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
	tag1021_cashierName: string | null;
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

/**
 * Guarantees FFD 1.2 TLV sequence invariant: Tag 10531 (receipt/settlement attribute)
 * is strictly ordered BEFORE Tag 701 whenever both are emitted.
 */
export function assertTag10531StrictlyBeforeTag701(tags: readonly Ffd12OrderedTlvEntry[]): void {
	const idx10531 = tags.findIndex((entry) => entry.tag === 10531);
	const idx701 = tags.findIndex((entry) => entry.tag === 701);
	if (idx10531 === -1) {
		throw new Error("FFD 1.2 TLV invariant violation: Tag 10531 is missing");
	}
	if (idx701 !== -1 && idx10531 > idx701) {
		throw new Error(
			`FFD 1.2 TLV invariant violation: Tag 10531 (index ${idx10531}) must precede Tag 701 (index ${idx701})`,
		);
	}
}

export function buildOrderedFfd12TlvTags(
	receipt: Ffd12ReceiptPayload,
	options?: { readonly includeTag701Value?: string | undefined },
): Ffd12OrderedTlvEntry[] {
	const entries: Ffd12OrderedTlvEntry[] = [
		{ tag: 1054, value: receipt.tag1054_operationType },
		{ tag: 1055, value: receipt.tag1055_taxationSystem },
		// Tag 1021 is emitted only when a real cashier is known — no fabricated names
		// on an official fiscal document.
		...(receipt.tag1021_cashierName
			? [{ tag: 1021, value: receipt.tag1021_cashierName }]
			: []),
		// Tag 10531 MUST appear strictly BEFORE Tag 701
		{ tag: 10531, value: receipt.tag1020_totalRub },
		{ tag: 1020, value: receipt.tag1020_totalRub },
		{ tag: 1031, value: receipt.payments.tag1031_cashRub },
		{ tag: 1081, value: receipt.payments.tag1081_electronicRub },
		{ tag: 1215, value: receipt.payments.tag1215_prepaidAdvanceOffsetRub },
	];
	if (receipt.payments.tag1216_creditRub !== undefined) {
		entries.push({ tag: 1216, value: receipt.payments.tag1216_creditRub });
	}
	if (receipt.tag1192_additionalAttribute) {
		entries.push({ tag: 1192, value: receipt.tag1192_additionalAttribute });
	}
	if (options?.includeTag701Value) {
		entries.push({ tag: 701, value: options.includeTag701Value });
	}
	assertTag10531StrictlyBeforeTag701(entries);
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
		switch (operationType) {
			case "income":
				return 1;
			case "income_return":
				return 2;
			case "expense":
				return 3;
			case "expense_return":
				return 4;
			default:
				return 1;
		}
	}

	/**
	 * Tag 1212: Payment Subject (1=Commodity, 3=Job, 4=Service, 10=Payment/Advance,
	 * 30=Excisable without marking, 31=Excisable with marking,
	 * 32=Goods subject to marking without code, 33=Marked Goods with code)
	 */
	public static resolveTag1212(subject?: Ffd12PaymentSubject | null): number {
		switch (subject) {
			case "commodity":
				return 1;
			case "job":
				return 3;
			case "service":
				return 4;
			case "payment":
				return 10;
			case "excisable_goods_without_marking":
				return 30;
			case "excisable_goods_with_marking":
				return 31;
			case "goods_without_marking":
				return 32;
			case "goods_with_marking":
				return 33;
			default:
				return 4;
		}
	}

	/**
	 * Tag 1214: Payment Method:
	 * 1 = Full Prepayment (Предоплата 100%)
	 * 2 = Partial Prepayment (Предоплата)
	 * 3 = Advance (Аванс)
	 * 4 = Full Payment / Final Settlement (Полный расчет / Зачет аванса)
	 * 5 = Partial Payment & Credit (Частичный расчет и кредит)
	 * 6 = Credit Handover (Передача в кредит)
	 * 7 = Credit Payment (Оплата кредита)
	 */
	public static resolveTag1214(method?: Ffd12PaymentMethod | null): number {
		switch (method) {
			case "full_prepayment":
				return 1;
			case "prepayment":
				return 2;
			case "advance":
				return 3;
			case "full_payment":
				return 4;
			case "partial_payment_and_credit":
				return 5;
			case "credit_handover":
				return 6;
			case "credit_payment":
				return 7;
			default:
				return 4;
		}
	}

	/**
	 * Tag 1199: VAT rate:
	 * 1 = 20%, 2 = 10%, 3 = 20/120, 4 = 10/110, 5 = 0%, 6 = Без НДС (Art. 149 Tax Code RF),
	 * 7 = 5%, 8 = 7%, 9 = 5/105, 10 = 7/107 (УСН 2025+)
	 */
	public static resolveTag1199(vatRate?: Ffd12VatRate | null): number {
		switch (vatRate) {
			case "vat_20":
				return 1;
			case "vat_10":
				return 2;
			case "vat_20_120":
				return 3;
			case "vat_10_110":
				return 4;
			case "vat_0":
				return 5;
			case "vat_5":
				return 7;
			case "vat_7":
				return 8;
			case "vat_5_105":
				return 9;
			case "vat_7_107":
				return 10;
			case "vat_22":
				return 11;
			case "vat_22_122":
				return 12;
			case "vat_none":
			default:
				return 6; // Без НДС для медицинских услуг
		}
	}

	/**
	 * Tag 2108: Quantity measure (0 = piece / unit)
	 */
	public static resolveTag2108(measure?: Ffd12QuantityMeasure | null): number {
		switch (measure) {
			case "piece":
				return 0;
			case "gram":
				return 10;
			case "kilogram":
				return 11;
			case "other":
			default:
				return 0;
		}
	}

	/**
	 * Tag 1055: Taxation system (1=OSN, 2=USN Income, 4=USN Income-Expense, 16=ESXN, 32=PSN)
	 */
	public static resolveTag1055(taxation?: Ffd12TaxationSystem | null): number {
		switch (taxation) {
			case "osn":
				return 1;
			case "usn_income":
				return 2;
			case "usn_income_expense":
				return 4;
			case "esxn":
				return 16;
			case "psn":
				return 32;
			default:
				return 2;
		}
	}

	/**
	 * Tag 1057: Agent Sign in receipt
	 */
	public static resolveTag1057(agentSign?: Ffd12AgentSign | null): number | null {
		if (!agentSign) return null;
		return FFD12_TAG_1057_AGENT_CODES[agentSign] ?? null;
	}

	/**
	 * Tag 1222: Agent Sign per subject
	 */
	public static resolveTag1222(agentSign?: Ffd12AgentSign | null): number | null {
		if (!agentSign) return null;
		return FFD12_TAG_1222_AGENT_CODES[agentSign] ?? null;
	}

	/**
	 * Constructs structured FFD 1.2 compliant receipt payload.
	 */
	public static buildFfd12Receipt(
		input: (CreateFiscalReceiptPayloadOutput | CreateFiscalReceiptPayloadInput) & {
			readonly additionalAttribute1192?: string | undefined;
			readonly creditKopecks?: number | undefined;
		},
	): Ffd12ReceiptPayload {
		const items: Ffd12ItemPayload[] = input.items.map((item) => {
			const tag1212 = this.resolveTag1212(item.subject);
			const tag1214 = this.resolveTag1214(item.method);
			const tag1199 = this.resolveTag1199(item.vatRate);
			const tag2108 = this.resolveTag2108(item.measure);
			const tag1222 = this.resolveTag1222(item.agentSign);
			const quantity = typeof item.quantity === "number" ? item.quantity : 1;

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
			tag1054_operationType: this.resolveTag1054(input.operationType),
			tag1055_taxationSystem: this.resolveTag1055(input.taxationSystem),
			tag1057_agentSign: this.resolveTag1057(input.agentSign),
			tag1021_cashierName:
				typeof input.cashierFullName === "string" && input.cashierFullName.trim().length > 0
					? input.cashierFullName.trim()
					: null,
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
			taxDeductionCategory: input.taxDeductionSummaryCode === "code_2_expensive_treatment" ? "2" : "1",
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
							...(rawCorrectionDocNumber ? { tag1179_correctionDocNumber: rawCorrectionDocNumber } : {}),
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
		const n = params.operationType === "income_return" ? "2" : "1";
		const sumRub = kopecksToNumericString(params.amountKopecks);
		return `https://ofd.ru/check?fn=${encodeURIComponent(params.fn)}&fd=${encodeURIComponent(params.fd)}&fpd=${encodeURIComponent(params.fpd)}&s=${sumRub}&n=${n}`;
	}
}
