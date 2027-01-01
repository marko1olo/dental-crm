/**
 * cloudKktTypes.ts — Tier-2 RF Cloud KKT Adapter Bus, Hamilton-Hare FFD 1.2 Allocation & SSRF-Safe HTTP Transport (W51 / H-25).
 *
 * Enforces:
 * - 100% receipt lines built strictly on top of `splitMixedVatReceiptBigInt` (hamiltonAllocator.ts)
 * - Pure BigInt minor-unit arithmetic via `formatKopecksDecimalString` (zero float `/ 100` or `* 100`)
 * - SSRF egress guard (`validateExternalHttpUrl`) + `OutboundCircuitBreakerRegistry` + `AbortSignal`
 * - Strict Zod `.strict()` schemas, zero `any`, zero unsafe assertions
 */

import crypto from "node:crypto";
import {
	buildFfd12Tag2000MarkingPayload,
	parseChestnyZnakDataMatrix,
} from "@dental/shared";
import {
	type CanonicalHamiltonVatRate,
	type Ffd12MixedReceiptSummaryBigInt,
	HamiltonInvariantError,
	type HamiltonVatRateInput,
	type MixedReceiptBigIntTenders,
	type MixedVatAllocatedLineBigInt,
	splitMixedVatReceiptBigInt,
} from "@dental/shared/finance";
import { z } from "zod";
import type { OutboundCircuitBreakerOptions } from "../../../lib/outboundCircuitBreaker.js";
import { formatKopecksDecimalString } from "../../../lib/moneyBigint.js";
import { ssrfSafeFetchJson } from "../../openPlatform/ssrfSafeFetch.js";
import type { Ffd12ReceiptPayload } from "../FiscalReceiptFactory.js";

const DEFAULT_CLOUD_KKT_TIMEOUT_MS = 10_000;

export const CLOUD_KKT_PROVIDER_CODES = [
	"cloud_kassir",
	"komtet_kassa",
	"modul_kassa",
	"life_pay",
	"ofd_ru_ferma",
	"orange_data",
	"evotor_cloud",
] as const;

export const cloudKktProviderCodeSchema = z.enum(CLOUD_KKT_PROVIDER_CODES);
export type CloudKktProviderCode = z.infer<typeof cloudKktProviderCodeSchema>;

export const cloudKktOperationTypeSchema = z.enum([
	"income",
	"income_return",
	"expense",
	"expense_return",
]);
export type CloudKktOperationType = z.infer<typeof cloudKktOperationTypeSchema>;

export const cloudKktTaxSystemSchema = z.enum([
	"osn",
	"usn_income",
	"usn_income_expense",
	"eshn",
	"patent",
]);
export type CloudKktTaxSystem = z.infer<typeof cloudKktTaxSystemSchema>;

export const cloudKktPaymentMethodSchema = z.enum([
	"full_prepayment",
	"prepayment",
	"advance",
	"full_payment",
	"partial_payment_and_credit",
	"credit_handover",
	"credit_payment",
]);
export type CloudKktPaymentMethod = z.infer<typeof cloudKktPaymentMethodSchema>;

export const cloudKktPaymentSubjectSchema = z.enum([
	"commodity",
	"job",
	"service",
	"payment",
	"excisable_goods_without_marking",
	"excisable_goods_with_marking",
	"goods_without_marking",
	"goods_with_marking",
]);
export type CloudKktPaymentSubject = z.infer<typeof cloudKktPaymentSubjectSchema>;

export const cloudKktMeasureSchema = z.enum([
	"piece",
	"gram",
	"kilogram",
	"milliliter",
	"liter",
	"day",
	"hour",
	"minute",
	"other",
]);
export type CloudKktMeasure = z.infer<typeof cloudKktMeasureSchema>;

export const cloudKktVatRateSchema = z.enum([
	"none",
	"vat0",
	"vat5",
	"vat7",
	"vat5_105",
	"vat7_107",
	"vat10",
	"vat10_110",
	"vat12",
	"vat12_112",
	"vat20",
	"vat20_120",
	"vat22",
	"vat22_122",
	"vat_none",
	"vat_0",
	"vat_5",
	"vat_7",
	"vat_5_105",
	"vat_7_107",
	"vat_10",
	"vat_10_110",
	"vat_12",
	"vat_12_112",
	"vat_20",
	"vat_20_120",
	"vat_22",
	"vat_22_122",
]);

export type CloudKktErrorCode =
	| "CLOUD_KKT_NOT_CONFIGURED"
	| "CLOUD_KKT_SSRF_BLOCKED"
	| "CLOUD_KKT_HTTP_ERROR"
	| "CLOUD_KKT_INVALID_RESPONSE"
	| "CLOUD_KKT_FISCAL_INVARIANT_ERROR"
	| "CLOUD_KKT_WEBHOOK_INVALID_SIGNATURE"
	| "KKT_SECRET_DECRYPT_FAILED";

export class CloudKktGatewayError extends Error {
	readonly code: CloudKktErrorCode;
	readonly statusCode: number;
	readonly providerCode: CloudKktProviderCode;
	readonly retryable: boolean;

	constructor(
		providerCode: CloudKktProviderCode,
		code: CloudKktErrorCode,
		message: string,
		statusCode = 502,
		retryable = false,
	) {
		super(message);
		this.name = "CloudKktGatewayError";
		this.providerCode = providerCode;
		this.code = code;
		this.statusCode = statusCode;
		this.retryable = retryable;
	}
}

export class CloudKktConfigError extends CloudKktGatewayError {
	constructor(providerCode: CloudKktProviderCode, message: string) {
		super(providerCode, "CLOUD_KKT_NOT_CONFIGURED", message, 501);
		this.name = "CloudKktConfigError";
	}
}

export class CloudKktWebhookAuthError extends CloudKktGatewayError {
	constructor(providerCode: CloudKktProviderCode, message: string) {
		super(providerCode, "CLOUD_KKT_WEBHOOK_INVALID_SIGNATURE", message, 401);
		this.name = "CloudKktWebhookAuthError";
	}
}

export interface CloudKktItemInput {
	readonly lineId: string;
	readonly name: string;
	readonly unitPriceKopecks: bigint;
	readonly quantity: bigint | number;
	readonly fractionalQuantity?: number | undefined;
	readonly originalUnitPriceKopecks?: bigint | undefined;
	readonly lineDiscountKopecks?: bigint | undefined;
	readonly allowCheckDiscount?: boolean | undefined;
	readonly vatRate: HamiltonVatRateInput;
	readonly isMedicalArt149?: boolean | undefined;
	readonly paymentSubject?: CloudKktPaymentSubject | undefined;
	readonly paymentMethod?: CloudKktPaymentMethod | undefined;
	readonly measure?: CloudKktMeasure | undefined;
	readonly markingCode?: string | null | undefined;
}

export interface CloudKktReceiptInput {
	readonly organizationId: string;
	readonly externalRequestId: string;
	readonly operationType: CloudKktOperationType;
	readonly taxSystem: CloudKktTaxSystem;
	readonly companyInn: string;
	readonly companyEmail?: string | undefined;
	readonly paymentAddress?: string | undefined;
	readonly paymentPlace?: string | undefined;
	readonly cashierName?: string | undefined;
	readonly cashierInn?: string | undefined;
	readonly customerContact: string;
	readonly customerName?: string | undefined;
	readonly customerInn?: string | undefined;
	readonly globalDiscountKopecks?: bigint | undefined;
	readonly loyaltyBonusKopecks?: bigint | undefined;
	readonly partialPaymentTargetKopecks?: bigint | undefined;
	readonly tenders: MixedReceiptBigIntTenders;
	readonly items: readonly CloudKktItemInput[];
	readonly additionalAttribute1192?: string | undefined;
	readonly callbackUrl?: string | undefined;
	readonly clinicTimeZone?: string | undefined;
}

export interface CloudKktAllocatedItem {
	readonly lineNo: number;
	readonly lineId: string;
	readonly sourceLineId: string;
	readonly name: string;
	readonly vatRate: CanonicalHamiltonVatRate;
	readonly tag1199: number | null;
	readonly tag1212: number;
	readonly tag1214: number;
	readonly tag2108: number;
	readonly paymentSubject: CloudKktPaymentSubject;
	readonly paymentMethod: CloudKktPaymentMethod;
	readonly measure: CloudKktMeasure;
	readonly isMedicalArt149: boolean;
	readonly quantity: bigint;
	readonly fractionalQuantity?: number | undefined;
	readonly originalUnitPriceKopecks?: bigint | undefined;
	readonly unitPriceKopecks: bigint;
	readonly netKopecks: bigint;
	readonly vatAmountKopecks: bigint;
	readonly tenders: MixedReceiptBigIntTenders;
	readonly markingCode?: string | null | undefined;
	readonly tag2000MarkingBase64?: string | undefined;
}

export interface HamiltonAllocatedCloudReceipt {
	readonly lines: readonly CloudKktAllocatedItem[];
	readonly totalGrossKopecks: bigint;
	readonly totalDiscountKopecks: bigint;
	readonly totalBonusKopecks: bigint;
	readonly totalNetKopecks: bigint;
	readonly totalVatKopecks: bigint;
	readonly tenders: MixedReceiptBigIntTenders;
	readonly ffd12Summary: Ffd12MixedReceiptSummaryBigInt;
	readonly tag1054: 1 | 2 | 3 | 4;
	readonly tag1055: number;
}

export interface CloudKktDispatchResult {
	readonly providerCode: CloudKktProviderCode;
	readonly success: boolean;
	readonly status: "printed" | "pending" | "failed";
	readonly externalRequestId: string;
	readonly providerReceiptId?: string | undefined;
	readonly fnSerial?: string | undefined;
	readonly fiscalDocumentNumber?: string | undefined;
	readonly fiscalSign?: string | undefined;
	readonly receiptIssuedAt: string;
	readonly totalNetKopecks: bigint;
	readonly vatTotals: Ffd12MixedReceiptSummaryBigInt["tag1115_vatTotals"];
	readonly withoutVatArt149Kopecks: bigint;
	readonly errorCode?: string | undefined;
	readonly errorMessage?: string | undefined;
}

export interface CloudKktStatusResult {
	readonly providerCode: CloudKktProviderCode;
	readonly providerReceiptId: string;
	readonly status: "printed" | "pending" | "failed";
	readonly fnSerial?: string | undefined;
	readonly fiscalDocumentNumber?: string | undefined;
	readonly fiscalSign?: string | undefined;
	readonly receiptIssuedAt?: string | undefined;
	readonly errorMessage?: string | undefined;
}

export interface CloudKktWebhookVerifyInput {
	readonly rawBodyBuffer: Buffer;
	readonly parsedBody: Record<string, unknown>;
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface CloudKktWebhookEvent {
	readonly providerCode: CloudKktProviderCode;
	readonly providerReceiptId: string;
	readonly externalRequestId?: string | undefined;
	readonly status: "printed" | "pending" | "failed";
	readonly fnSerial?: string | undefined;
	readonly fiscalDocumentNumber?: string | undefined;
	readonly fiscalSign?: string | undefined;
	readonly totalNetKopecks?: bigint | undefined;
	readonly issuedAtIso: string;
}

export interface FiscalTripletLike {
	readonly fnSerial?: string | null | undefined;
	readonly fiscalDocumentNumber?: string | null | undefined;
	readonly fiscalSign?: string | null | undefined;
}

/**
 * Fail-closed fiscal completeness guard (54-FZ): a receipt may transition to
 * `"printed"` only when FN, FD, and FPD are all present and non-empty.
 */
export function hasCompleteFiscalTriplet(triplet: FiscalTripletLike): boolean {
	return Boolean(
		triplet.fnSerial?.trim() &&
			triplet.fiscalDocumentNumber?.trim() &&
			triplet.fiscalSign?.trim(),
	);
}

export type CloudKktCircuitOperation =
	| "receipt"
	| "status"
	| "probe"
	| "orders"
	| "documents";

/**
 * Tenant-scoped circuit breaker key to prevent cross-tenant DoS across cloud KKT providers.
 */
export function buildCloudKktTenantCircuitKey(
	organizationId: string | undefined,
	providerCode: CloudKktProviderCode,
	operation: CloudKktCircuitOperation,
): string {
	const tenantKey = organizationId?.trim() || "unscoped";
	return `cloud_kkt:${tenantKey}:${providerCode}:${operation}`;
}

export interface CloudKktHealthProbeResult {
	readonly providerCode: CloudKktProviderCode;
	readonly ok: boolean;
	readonly latencyMs: number;
	readonly humanMessageRu: string;
	readonly errorCode?: string | undefined;
}

export interface CloudKktHttpTransportOptions {
	readonly fetchFn?: typeof fetch | undefined;
	readonly timeoutMs?: number | undefined;
	readonly allowTestLoopback?: boolean | undefined;
	readonly explicitAllowedHosts?: readonly string[] | undefined;
	readonly circuitBreakerOptions?: OutboundCircuitBreakerOptions | undefined;
}

export interface CloudKktHttpResponse {
	readonly ok: boolean;
	readonly status: number;
	readonly data: Record<string, unknown>;
	readonly rawText: string;
}

export interface ICloudKktProviderAdapter {
	readonly providerCode: CloudKktProviderCode;
	createReceipt(input: CloudKktReceiptInput): Promise<CloudKktDispatchResult>;
	getReceiptStatus(providerReceiptId: string): Promise<CloudKktStatusResult>;
	verifyWebhook?(input: CloudKktWebhookVerifyInput): CloudKktWebhookEvent;
	healthProbe(): Promise<CloudKktHealthProbeResult>;
}

export function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

export function readStringProp(
	record: Record<string, unknown>,
	key: string,
): string | undefined {
	const val = record[key];
	if (typeof val === "string" && val.trim().length > 0) {
		return val.trim();
	}
	if (typeof val === "number" && Number.isFinite(val)) {
		return String(val);
	}
	return undefined;
}

export function readHeaderCaseInsensitive(
	headers: Readonly<Record<string, string | string[] | undefined>>,
	targetName: string,
): string | undefined {
	const lowerTarget = targetName.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() !== lowerTarget) continue;
		const first = Array.isArray(value) ? value[0] : value;
		if (typeof first === "string" && first.trim().length > 0) {
			return first.trim();
		}
	}
	return undefined;
}

export function timingSafeHexOrUtf8Equal(actual: string, expected: string): boolean {
	const aBuf = Buffer.from(actual, "utf8");
	const bBuf = Buffer.from(expected, "utf8");
	if (aBuf.length !== bBuf.length) {
		return false;
	}
	return crypto.timingSafeEqual(aBuf, bBuf);
}

/**
 * Formats integer BigInt minor units (default 2 for RUB/EUR/USD; 0 for UZS/JPY; 3 for KWD/BHD)
 * as a JSON number using pure BigInt string slicing. Zero IEEE-754 `/ 100` or `* 0.01` arithmetic.
 */
export function kopecksToJsonRubleNumber(
	kopecks: bigint,
	minorDigits = 2,
): number {
	if (!Number.isInteger(minorDigits) || minorDigits < 0 || minorDigits > 6) {
		throw new RangeError(`Invalid minorDigits: ${String(minorDigits)}`);
	}
	const decimalStr = formatKopecksDecimalString(kopecks, minorDigits);
	const num = Number(decimalStr);
	if (!Number.isFinite(num)) {
		throw new RangeError(`kopecks value ${kopecks.toString()} overflows finite JSON number`);
	}
	return num;
}

const FRACTIONAL_QTY_SCALE = 1_000_000n;

function toScaledQuantityBigInt(qty: number): bigint | null {
	if (!Number.isFinite(qty) || qty <= 0) return null;
	const fixed = qty.toFixed(6);
	const [intPartRaw, fracPartRaw = ""] = fixed.split(".");
	if (!intPartRaw || !/^\d+$/.test(intPartRaw) || !/^\d{6}$/.test(fracPartRaw)) {
		return null;
	}
	const scaled = BigInt(intPartRaw) * FRACTIONAL_QTY_SCALE + BigInt(fracPartRaw);
	return scaled > 0n ? scaled : null;
}

/**
 * Resolves wire-level `quantity` and `price` for cloud KKT providers while preserving exact
 * fractional quantities (`0.25`, `1.5`, etc.) when `originalUnitPrice * quantity === netKopecks`
 * in pure BigInt math.
 */
export function resolveCloudKktWireQuantityAndPrice(
	line: Pick<
		CloudKktAllocatedItem,
		"quantity" | "fractionalQuantity" | "originalUnitPriceKopecks" | "unitPriceKopecks" | "netKopecks"
	>,
	minorDigits = 2,
	foldDiscountIntoPrice = false,
): { readonly quantity: number; readonly price: number } {
	if (
		line.fractionalQuantity !== undefined &&
		Number.isFinite(line.fractionalQuantity) &&
		line.fractionalQuantity > 0 &&
		line.originalUnitPriceKopecks !== undefined
	) {
		const scaledQty = toScaledQuantityBigInt(line.fractionalQuantity);
		if (
			scaledQty !== null &&
			line.originalUnitPriceKopecks * scaledQty === line.netKopecks * FRACTIONAL_QTY_SCALE
		) {
			return {
				quantity: line.fractionalQuantity,
				price: kopecksToJsonRubleNumber(line.originalUnitPriceKopecks, minorDigits),
			};
		}
	}
	if (foldDiscountIntoPrice) {
		const qtyBig = line.quantity > 0n ? line.quantity : 1n;
		const exactDivisible = line.netKopecks % qtyBig === 0n;
		return {
			quantity: exactDivisible ? Number(qtyBig) : 1,
			price: kopecksToJsonRubleNumber(
				exactDivisible ? line.netKopecks / qtyBig : line.netKopecks,
				minorDigits,
			),
		};
	}
	return {
		quantity: Number(line.quantity),
		price: kopecksToJsonRubleNumber(line.unitPriceKopecks, minorDigits),
	};
}

export type RfCloudKktVatRate = Exclude<
	CanonicalHamiltonVatRate,
	"vat12" | "vat12_112"
>;

export type CloudKktVatRateTable<TValue> = Readonly<
	Record<RfCloudKktVatRate, TValue>
>;

/**
 * Shared declarative VAT mapper factory for RF cloud KKT providers (SSOT).
 * Rejects non-RF rates (`vat12`, `vat12_112`) and unknown prototype keys fail-closed (HTTP 400).
 */
export function createCloudKktVatMapper<TValue>(
	providerCode: CloudKktProviderCode,
	providerLabel: string,
	table: CloudKktVatRateTable<TValue>,
	createError?: (message: string) => CloudKktGatewayError,
): (vatRate: CanonicalHamiltonVatRate) => TValue {
	return (vatRate: CanonicalHamiltonVatRate): TValue => {
		if (
			vatRate === "vat12" ||
			vatRate === "vat12_112" ||
			!Object.prototype.hasOwnProperty.call(table, vatRate)
		) {
			const message = `${providerLabel} не поддерживает ставку НДС "${String(vatRate)}".`;
			throw createError
				? createError(message)
				: new CloudKktGatewayError(
						providerCode,
						"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
						message,
						400,
					);
		}
		return table[vatRate];
	};
}

export function resolveTag1054Code(opType: CloudKktOperationType): 1 | 2 | 3 | 4 {
	switch (opType) {
		case "income":
			return 1;
		case "income_return":
			return 2;
		case "expense":
			return 3;
		case "expense_return":
			return 4;
	}
}

export function resolveTag1055Code(taxSystem: CloudKktTaxSystem): number {
	switch (taxSystem) {
		case "osn":
			return 1;
		case "usn_income":
			return 2;
		case "usn_income_expense":
			return 4;
		case "eshn":
			return 16;
		case "patent":
			return 32;
	}
}

export function resolveTag1212Code(subject: CloudKktPaymentSubject): number {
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
	}
}

export function resolveTag1214Code(method: CloudKktPaymentMethod): number {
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
	}
}

const CLOUD_KKT_MEASURE_RU_LABELS: Readonly<Record<CloudKktMeasure, string>> = {
	piece: "шт",
	gram: "г",
	kilogram: "кг",
	milliliter: "мл",
	liter: "л",
	day: "сут",
	hour: "ч",
	minute: "мин",
	other: "иное",
};

/**
 * Declarative unit mapper across all cloud KKT providers (SSOT).
 * Avoids collapsing volume/time measures into `"шт"`.
 */
export function mapCloudKktMeasure<TValue>(
	measure: CloudKktMeasure,
	table: Readonly<Record<CloudKktMeasure, TValue>>,
): TValue {
	return Object.prototype.hasOwnProperty.call(table, measure)
		? table[measure]
		: table.other;
}

export function formatCloudKktMeasureRu(measure: CloudKktMeasure): string {
	return mapCloudKktMeasure(measure, CLOUD_KKT_MEASURE_RU_LABELS);
}

/**
 * FFD 1.2 Tag 2108 per Order FNS No. ED-7-20/662@, Table 114:
 * 0=piece, 10=gram, 11=kilogram, 40=milliliter, 41=liter,
 * 70=day, 71=hour, 72=minute, 255=other.
 */
export function resolveTag2108Code(measure: CloudKktMeasure): number {
	switch (measure) {
		case "piece":
			return 0;
		case "gram":
			return 10;
		case "kilogram":
			return 11;
		case "milliliter":
			return 40;
		case "liter":
			return 41;
		case "day":
			return 70;
		case "hour":
			return 71;
		case "minute":
			return 72;
		case "other":
		default:
			return 255;
	}
}

function resolveTag2000Base64(markingCode: string | null | undefined): string | undefined {
	if (!markingCode || markingCode.trim().length === 0) {
		return undefined;
	}
	const parsed = parseChestnyZnakDataMatrix(markingCode);
	if (parsed.isValid && parsed.gtin && parsed.serialNumber) {
		const tag2000 = buildFfd12Tag2000MarkingPayload({
			rawDataMatrix: markingCode,
			gtin: parsed.gtin,
			serialNumber: parsed.serialNumber,
			cryptoKey: parsed.cryptoKey,
			cryptoTail: parsed.cryptoTail,
		});
		return Buffer.from(tag2000.tag1163_markingCode, "utf8").toString("base64");
	}
	return Buffer.from(markingCode.trim(), "utf8").toString("base64");
}

export interface AllocateCloudKktReceiptOptions {
	readonly createError?:
		| ((
				code: CloudKktErrorCode,
				message: string,
				statusCode: number,
		  ) => CloudKktGatewayError)
		| undefined;
	readonly missingContactMessage?: string | undefined;
	readonly unsupportedTaxSystemMessage?: ((taxSystem: unknown) => string) | undefined;
	readonly fallbackErrorMessage?: string | undefined;
}

/**
 * Allocates all cloud KKT receipt positions strictly through `splitMixedVatReceiptBigInt`
 * (hamiltonAllocator.ts), guaranteeing exact zero-kopeck delta on mixed Art. 149 + USN 5%/7% baskets.
 */
export function allocateCloudKktReceiptWithHamilton(
	providerCode: CloudKktProviderCode,
	input: CloudKktReceiptInput,
	options?: AllocateCloudKktReceiptOptions,
): HamiltonAllocatedCloudReceipt {
	const makeError =
		options?.createError ??
		((code: CloudKktErrorCode, message: string, statusCode: number) =>
			new CloudKktGatewayError(providerCode, code, message, statusCode));

	if (!input.customerContact || input.customerContact.trim().length === 0) {
		throw makeError(
			"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			options?.missingContactMessage ??
				"Не указан контакт покупателя (телефон или email) для отправки электронного чека.",
			400,
		);
	}
	if (!cloudKktTaxSystemSchema.safeParse(input.taxSystem).success) {
		throw makeError(
			"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			options?.unsupportedTaxSystemMessage
				? options.unsupportedTaxSystemMessage(input.taxSystem)
				: `Неизвестная система налогообложения: "${String(input.taxSystem)}".`,
			400,
		);
	}
	try {
		const itemMetaByLineId = new Map<string, CloudKktItemInput>();
		for (const item of input.items) {
			itemMetaByLineId.set(item.lineId, item);
		}

		const split = splitMixedVatReceiptBigInt({
			items: input.items.map((item) => ({
				lineId: item.lineId,
				name: item.name,
				unitPriceKopecks: item.unitPriceKopecks,
				quantity: item.quantity,
				...(item.lineDiscountKopecks !== undefined
					? { lineDiscountKopecks: item.lineDiscountKopecks }
					: {}),
				...(item.allowCheckDiscount !== undefined
					? { allowCheckDiscount: item.allowCheckDiscount }
					: {}),
				vatRate: item.vatRate,
				...(item.isMedicalArt149 !== undefined
					? { isMedicalArt149: item.isMedicalArt149 }
					: {}),
			})),
			...(input.globalDiscountKopecks !== undefined
				? { globalDiscountKopecks: input.globalDiscountKopecks }
				: {}),
			...(input.loyaltyBonusKopecks !== undefined
				? { loyaltyBonusKopecks: input.loyaltyBonusKopecks }
				: {}),
			...(input.partialPaymentTargetKopecks !== undefined
				? { partialPaymentTargetKopecks: input.partialPaymentTargetKopecks }
				: {}),
			tenders: input.tenders,
		});

		const lines: CloudKktAllocatedItem[] = split.lines.map((line: MixedVatAllocatedLineBigInt) => {
			const src = itemMetaByLineId.get(line.sourceLineId);
			const paymentSubject: CloudKktPaymentSubject = src?.paymentSubject ?? "service";
			const paymentMethod: CloudKktPaymentMethod = src?.paymentMethod ?? "full_payment";
			const measure: CloudKktMeasure = src?.measure ?? "piece";
			const tag2000MarkingBase64 = resolveTag2000Base64(src?.markingCode);

			return {
				lineNo: line.lineNo,
				lineId: line.lineId,
				sourceLineId: line.sourceLineId,
				name: line.name,
				vatRate: line.vatRate,
				tag1199: line.tag1199,
				tag1212: resolveTag1212Code(paymentSubject),
				tag1214: resolveTag1214Code(paymentMethod),
				tag2108: resolveTag2108Code(measure),
				paymentSubject,
				paymentMethod,
				measure,
				isMedicalArt149: line.isMedicalArt149,
				quantity: line.quantity,
				...(src?.fractionalQuantity !== undefined
					? { fractionalQuantity: src.fractionalQuantity }
					: {}),
				...(src?.originalUnitPriceKopecks !== undefined
					? { originalUnitPriceKopecks: src.originalUnitPriceKopecks }
					: {}),
				unitPriceKopecks: line.unitPriceKopecks,
				netKopecks: line.netKopecks,
				vatAmountKopecks: line.vatAmountKopecks,
				tenders: line.tenders,
				...(src?.markingCode !== undefined ? { markingCode: src.markingCode } : {}),
				...(tag2000MarkingBase64 !== undefined ? { tag2000MarkingBase64 } : {}),
			};
		});

		return {
			lines,
			totalGrossKopecks: split.totalGrossKopecks,
			totalDiscountKopecks: split.totalDiscountKopecks,
			totalBonusKopecks: split.totalBonusKopecks,
			totalNetKopecks: split.totalNetKopecks,
			totalVatKopecks: split.totalVatKopecks,
			tenders: split.tenders,
			ffd12Summary: split.ffd12Summary,
			tag1054: resolveTag1054Code(input.operationType),
			tag1055: resolveTag1055Code(input.taxSystem),
		};
	} catch (err: unknown) {
		if (err instanceof CloudKktGatewayError) {
			throw err;
		}
		if (err instanceof HamiltonInvariantError || err instanceof RangeError) {
			throw makeError("CLOUD_KKT_FISCAL_INVARIANT_ERROR", err.message, 400);
		}
		throw makeError(
			"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			err instanceof Error
				? err.message
				: (options?.fallbackErrorMessage ?? "Ошибка фискальной аллокации чека."),
			400,
		);
	}
}

function mapTag1199ToVatRate(tag1199: number): HamiltonVatRateInput {
	switch (tag1199) {
		case 1:
			return "vat20";
		case 2:
			return "vat10";
		case 3:
			return "vat20_120";
		case 4:
			return "vat10_110";
		case 5:
			return "vat0";
		case 6:
			return "none";
		case 7:
			return "vat5";
		case 8:
			return "vat7";
		case 9:
			return "vat5_105";
		case 10:
			return "vat7_107";
		case 11:
			return "vat22";
		case 12:
			return "vat22_122";
		default:
			throw new CloudKktGatewayError(
				"cloud_kassir",
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				`Неизвестная ставка НДС (тег 1199): ${String(tag1199)}.`,
				400,
			);
	}
}

function mapTag1054ToOperation(tag1054: number): CloudKktOperationType {
	switch (tag1054) {
		case 1:
			return "income";
		case 2:
			return "income_return";
		case 3:
			return "expense";
		case 4:
			return "expense_return";
		default:
			throw new CloudKktGatewayError(
				"cloud_kassir",
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				`Неизвестный тип операции (тег 1054): ${String(tag1054)}.`,
				400,
			);
	}
}

function mapTag1055ToTaxSystem(tag1055: number): CloudKktTaxSystem {
	switch (tag1055) {
		case 1:
			return "osn";
		case 2:
			return "usn_income";
		case 4:
			return "usn_income_expense";
		case 16:
			return "eshn";
		case 32:
			return "patent";
		default:
			throw new CloudKktGatewayError(
				"cloud_kassir",
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				`Неизвестная система налогообложения (тег 1055): ${String(tag1055)}.`,
				400,
			);
	}
}

function mapTag1212ToSubject(tag1212: number): CloudKktPaymentSubject {
	switch (tag1212) {
		case 1:
			return "commodity";
		case 3:
			return "job";
		case 10:
			return "payment";
		case 30:
			return "excisable_goods_without_marking";
		case 31:
			return "excisable_goods_with_marking";
		case 32:
			return "goods_without_marking";
		case 33:
			return "goods_with_marking";
		case 4:
		default:
			return "service";
	}
}

function mapTag1214ToMethod(tag1214: number): CloudKktPaymentMethod {
	switch (tag1214) {
		case 1:
			return "full_prepayment";
		case 2:
			return "prepayment";
		case 3:
			return "advance";
		case 5:
			return "partial_payment_and_credit";
		case 6:
			return "credit_handover";
		case 7:
			return "credit_payment";
		case 4:
		default:
			return "full_payment";
	}
}

function mapTag2108ToMeasure(tag2108: number): CloudKktMeasure {
	switch (tag2108) {
		case 0:
			return "piece";
		case 10:
			return "gram";
		case 11:
			return "kilogram";
		case 40:
			return "milliliter";
		case 41:
			return "liter";
		case 70:
			return "day";
		case 71:
			return "hour";
		case 72:
			return "minute";
		default:
			return "other";
	}
}

export function fromFfd12ReceiptPayloadToCloudInput(params: {
	readonly organizationId: string;
	readonly externalRequestId: string;
	readonly companyInn: string;
	readonly companyEmail?: string | undefined;
	readonly paymentAddress?: string | undefined;
	readonly clinicTimeZone?: string | undefined;
	readonly receipt: Ffd12ReceiptPayload;
}): CloudKktReceiptInput {
	const { receipt } = params;
	const cashKop = BigInt(Math.max(0, Math.round(receipt.payments.cashKopecks)));
	const cardKop = BigInt(Math.max(0, Math.round(receipt.payments.electronicCardKopecks)));
	const sbpKop = BigInt(Math.max(0, Math.round(receipt.payments.sbpKopecks)));
	const advKop = BigInt(Math.max(0, Math.round(receipt.payments.prepaidKopecks)));
	const creditKop = BigInt(Math.max(0, Math.round(receipt.payments.creditKopecks ?? 0)));
	const totalTarget = BigInt(Math.max(0, Math.round(receipt.totalKopecks)));

	const items: CloudKktItemInput[] = receipt.items.map((it, idx) => {
		if (!Number.isFinite(it.quantity) || it.quantity <= 0) {
			throw new CloudKktGatewayError(
				"cloud_kassir",
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				`Некорректное количество в позиции "${it.tag1030_subjectName}": ${String(it.quantity)}.`,
				400,
			);
		}
		const lineAmount = BigInt(Math.max(0, Math.round(it.amountKopecks)));
		const unitPrice = BigInt(Math.max(0, Math.round(it.priceKopecks)));
		if (Number.isInteger(it.quantity)) {
			const qtyBig = BigInt(it.quantity);
			const gross = unitPrice * qtyBig;
			const lineDiscount = gross > lineAmount ? gross - lineAmount : 0n;
			return {
				lineId: `line-${idx + 1}`,
				name: it.tag1030_subjectName,
				unitPriceKopecks: unitPrice,
				quantity: qtyBig,
				...(lineDiscount > 0n ? { lineDiscountKopecks: lineDiscount } : {}),
				vatRate: mapTag1199ToVatRate(it.tag1199_vatRate),
				paymentSubject: mapTag1212ToSubject(it.tag1212_paymentSubject),
				paymentMethod: mapTag1214ToMethod(it.tag1214_paymentMethod),
				measure: mapTag2108ToMeasure(it.tag2108_quantityMeasure),
				markingCode: it.markingCode ?? it.tag2000_markingPayload?.tag1163_markingCode ?? null,
			};
		}
		// Preserve exact fractional quantity (e.g. 0.25, 1.5) without Math.round corruption:
		// allocate in Hamilton with qty=1n and unitPrice=lineAmount (0n drift), while carrying
		// original fractional metadata for exact wire serialization when BigInt-consistent.
		return {
			lineId: `line-${idx + 1}`,
			name: it.tag1030_subjectName,
			unitPriceKopecks: lineAmount,
			quantity: 1n,
			fractionalQuantity: it.quantity,
			originalUnitPriceKopecks: unitPrice,
			vatRate: mapTag1199ToVatRate(it.tag1199_vatRate),
			paymentSubject: mapTag1212ToSubject(it.tag1212_paymentSubject),
			paymentMethod: mapTag1214ToMethod(it.tag1214_paymentMethod),
			measure: mapTag2108ToMeasure(it.tag2108_quantityMeasure),
			markingCode: it.markingCode ?? it.tag2000_markingPayload?.tag1163_markingCode ?? null,
		};
	});

	const customerContact =
		receipt.tag1008_customerContact?.trim() || params.companyEmail?.trim() || "";
	if (customerContact.length === 0) {
		throw new CloudKktGatewayError(
			"cloud_kassir",
			"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			"Не указан контакт покупателя или email компании для отправки электронного чека.",
			400,
		);
	}
	return {
		organizationId: params.organizationId,
		externalRequestId: params.externalRequestId,
		operationType: mapTag1054ToOperation(receipt.tag1054_operationType),
		taxSystem: mapTag1055ToTaxSystem(receipt.tag1055_taxationSystem),
		companyInn: params.companyInn,
		...(params.companyEmail ? { companyEmail: params.companyEmail } : {}),
		...(params.clinicTimeZone?.trim() ? { clinicTimeZone: params.clinicTimeZone.trim() } : {}),
		paymentAddress: params.paymentAddress ?? receipt.tag1009_paymentAddress,
		paymentPlace: receipt.tag1187_paymentPlace,
		cashierName: receipt.tag1021_cashierName,
		cashierInn: receipt.tag1203_cashierInn ?? undefined,
		customerContact,
		customerName: receipt.tag1227_customerName ?? undefined,
		customerInn: receipt.tag1228_customerInn ?? undefined,
		partialPaymentTargetKopecks: totalTarget,
		tenders: {
			cashKopecks: cashKop,
			cardKopecks: cardKop,
			sbpKopecks: sbpKop,
			advanceKopecks: advKop,
			creditKopecks: creditKop,
		},
		items,
		additionalAttribute1192: receipt.tag1192_additionalAttribute,
	};
}

export async function ssrfSafeCloudKktFetch(
	providerCode: CloudKktProviderCode,
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: CloudKktHttpTransportOptions = {},
): Promise<CloudKktHttpResponse> {
	const result = await ssrfSafeFetchJson({
		circuitKey,
		url: rawUrl,
		init,
		fetchFn: transport.fetchFn,
		timeoutMs: transport.timeoutMs ?? DEFAULT_CLOUD_KKT_TIMEOUT_MS,
		allowTestLoopback: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
		circuitBreakerOptions: transport.circuitBreakerOptions,
		classifyFailureReason: (status) => `Cloud KKT HTTP ${status}`,
		defaultBlockedMessage: "Адрес облачной кассы заблокирован политикой SSRF.",
		logContext: { providerCode },
		logMessage: "Non-JSON response received from cloud KKT provider",
		onSsrfBlocked: (message) =>
			new CloudKktGatewayError(providerCode, "CLOUD_KKT_SSRF_BLOCKED", message, 403),
	});
	return {
		ok: result.ok,
		status: result.status,
		data: result.data,
		rawText: result.rawText,
	};
}
