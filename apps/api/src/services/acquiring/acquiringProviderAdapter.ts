/**
 * acquiringProviderAdapter.ts — Unified RF Acquiring Bus Contract, BigInt Money Helpers & SSRF-Safe HTTP Client (W49A / H-21).
 *
 * Enforces:
 * - Pure BigInt kopecks math (0 IEEE-754 float division/multiplication)
 * - Strict fiscalizationOwner lock (`local_kkt` vs `acquirer_cloud_kkt`) preventing double FNS receipts
 * - SSRF-safe HTTP transport with AbortSignal timeout, redirect ban, and OutboundCircuitBreaker
 * - Strict Zod `.strict()` schemas without `any` or unsafe `as T` assertions
 */

import net from "node:net";
import type {
	CanonicalHamiltonVatRate,
	HamiltonVatRateInput,
	MixedVatAllocatedLineBigInt,
} from "@dental/shared/finance";
import { normalizeHamiltonVatRate } from "@dental/shared/finance";
import { z } from "zod";
import { formatKopecksDecimalString } from "../../lib/moneyBigint.js";
import type { OutboundCircuitBreakerOptions } from "../../lib/outboundCircuitBreaker.js";
import { ssrfSafeFetchJson } from "../openPlatform/ssrfSafeFetch.js";

const MINOR_UNITS_PER_UNIT = 100n;
const MAX_SAFE_KOPECKS = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_KOPECKS = BigInt(Number.MIN_SAFE_INTEGER);
const DEFAULT_ACQUIRING_TIMEOUT_MS = 10_000;

export const ACQUIRING_PROVIDER_CODES = [
	"tbank",
	"yookassa",
	"alfa",
	"tochka",
	"sberbank",
	"stripe",
	"kaspi",
	"payme",
	"click",
] as const;

export const acquiringProviderCodeSchema = z.enum(ACQUIRING_PROVIDER_CODES);
export type AcquiringProviderCode = z.infer<typeof acquiringProviderCodeSchema>;

export const ACQUIRING_CURRENCY_CODES = [
	"RUB",
	"KZT",
	"UZS",
	"BYN",
	"AMD",
	"KGS",
	"AED",
	"EUR",
	"USD",
] as const;

export const acquiringCurrencyCodeSchema = z.enum(ACQUIRING_CURRENCY_CODES);
export type AcquiringCurrencyCode = z.infer<typeof acquiringCurrencyCodeSchema>;

export const FISCALIZATION_OWNERS = [
	"local_kkt",
	"acquirer_cloud_kkt",
] as const;

export const fiscalizationOwnerSchema = z.enum(FISCALIZATION_OWNERS);
export type FiscalizationOwner = z.infer<typeof fiscalizationOwnerSchema>;

export const acquiringTaxSystemSchema = z.enum([
	"osn",
	"usn_income",
	"usn_income_expense",
	"eshn",
	"patent",
]);
export type AcquiringTaxSystem = z.infer<typeof acquiringTaxSystemSchema>;

export function normalizeFiscalizationOwner(
	raw: string | null | undefined,
): FiscalizationOwner {
	const normalized = (raw ?? "").trim().toLowerCase();
	if (
		normalized === "acquirer_cloud_kkt" ||
		normalized === "acquiring_ffd12" ||
		normalized === "acquirer"
	) {
		return "acquirer_cloud_kkt";
	}
	return "local_kkt";
}

export function isAcquirerFiscalizing(owner: FiscalizationOwner): boolean {
	return owner === "acquirer_cloud_kkt";
}

export type AcquiringErrorCode =
	| "ACQUIRING_NOT_CONFIGURED"
	| "ACQUIRING_SSRF_BLOCKED"
	| "ACQUIRING_HTTP_ERROR"
	| "ACQUIRING_INVALID_RESPONSE"
	| "ACQUIRING_WEBHOOK_INVALID_SIGNATURE"
	| "ACQUIRING_WEBHOOK_IP_FORBIDDEN"
	| "ACQUIRING_WEBHOOK_VERIFICATION_FAILED"
	| "ACQUIRING_FISCAL_INVARIANT_ERROR"
	| "ACQUIRING_PERIOD_CLOSED"
	| "ACQUIRING_AMOUNT_MISMATCH"
	| "ACQUIRING_CURRENCY_UNSUPPORTED"
	| "ACQUIRING_SECRET_DECRYPT_FAILED";

export class AcquiringGatewayError extends Error {
	readonly code: AcquiringErrorCode;
	readonly statusCode: number;
	readonly providerCode: AcquiringProviderCode;
	readonly retryable: boolean;
	readonly needsReconciliation: boolean;

	constructor(
		providerCode: AcquiringProviderCode,
		code: AcquiringErrorCode,
		message: string,
		statusCode = 502,
		retryable = false,
		needsReconciliation = false,
	) {
		super(message);
		this.name = "AcquiringGatewayError";
		this.providerCode = providerCode;
		this.code = code;
		this.statusCode = statusCode;
		this.retryable = retryable;
		this.needsReconciliation = needsReconciliation;
	}
}

export class AcquiringWebhookVerificationError extends AcquiringGatewayError {
	constructor(
		providerCode: AcquiringProviderCode,
		message: string,
		statusCode: 401 | 403 = 401,
		code: AcquiringErrorCode = "ACQUIRING_WEBHOOK_INVALID_SIGNATURE",
	) {
		super(providerCode, code, message, statusCode);
		this.name = "AcquiringWebhookVerificationError";
	}
}

export class AcquiringConfigError extends AcquiringGatewayError {
	constructor(providerCode: AcquiringProviderCode, message: string) {
		super(providerCode, "ACQUIRING_NOT_CONFIGURED", message, 501);
		this.name = "AcquiringConfigError";
	}
}

/**
 * Pure BigInt integer kopecks -> decimal ruble string ("1050.00").
 * Re-exported from canonical apps/api/src/lib/moneyBigint.ts SSOT (H-63 / MINE-45).
 */
export { formatKopecksDecimalString };

/**
 * Parses a decimal string ("1050.50") into exact BigInt kopecks without float drift.
 */
export function parseDecimalStringToKopecksBigInt(raw: string | number): bigint {
	if (typeof raw === "number") {
		if (!Number.isFinite(raw) || Number.isNaN(raw)) {
			throw new RangeError(`Invalid numeric amount: ${String(raw)}`);
		}
		return parseDecimalStringToKopecksBigInt(raw.toFixed(2));
	}
	const trimmed = raw.trim();
	const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
	if (!match) {
		throw new RangeError(`Invalid decimal monetary string: "${raw}"`);
	}
	const [, sign, wholeStr, fracStr = ""] = match;
	const whole = BigInt(wholeStr ?? "0");
	const frac = BigInt(fracStr.padEnd(2, "0"));
	const total = whole * MINOR_UNITS_PER_UNIT + frac;
	return sign ? -total : total;
}

export function safeBigIntToNumber(value: bigint, fieldName: string): number {
	if (value > MAX_SAFE_KOPECKS || value < MIN_SAFE_KOPECKS) {
		throw new RangeError(
			`${fieldName} (${value.toString()}) exceeds Number.MAX_SAFE_INTEGER`,
		);
	}
	return Number(value);
}

export function assertPositiveKopecksBigInt(
	value: bigint,
	fieldName: string,
): void {
	if (value <= 0n) {
		throw new RangeError(`${fieldName} must be > 0n, received ${value.toString()}`);
	}
}

export function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

export function readStringProp(
	record: Record<string, unknown>,
	key: string,
): string | undefined {
	const val = record[key];
	return typeof val === "string" && val.trim().length > 0 ? val.trim() : undefined;
}

export function readBigIntProp(
	record: Record<string, unknown>,
	key: string,
): bigint | undefined {
	const val = record[key];
	if (typeof val === "bigint") return val;
	if (typeof val === "number" && Number.isFinite(val) && Number.isInteger(val)) {
		return BigInt(val);
	}
	if (typeof val === "string" && /^-?\d+$/.test(val.trim())) {
		return BigInt(val.trim());
	}
	return undefined;
}

export interface AcquiringReceiptLineInput {
	readonly lineId: string;
	readonly name: string;
	readonly quantity: bigint;
	readonly unitPriceKopecks: bigint;
	readonly netKopecks: bigint;
	readonly vatRate: CanonicalHamiltonVatRate | HamiltonVatRateInput;
	readonly paymentSubject?: "service" | "commodity" | "job" | "payment" | undefined;
	readonly paymentMethod?: "full_payment" | "advance" | "prepayment" | undefined;
	readonly markingCode?: string | undefined;
	readonly ikpuCode17?: string | undefined;
	readonly packageCode?: string | undefined;
}

export type RfAcquiringVatRate = Exclude<
	CanonicalHamiltonVatRate,
	"vat12" | "vat12_112"
>;

export type AcquiringVatRateTable<TValue> = Readonly<
	Record<RfAcquiringVatRate, TValue>
>;

/**
 * Shared declarative VAT mapper factory for RF acquiring providers (SSOT).
 * Normalizes legacy `vat_*` aliases and rejects non-RF rates (`vat12`, `vat12_112`),
 * unknown runtime strings, and prototype keys fail-closed with HTTP 400.
 */
export function createRfAcquiringVatMapper<TValue>(
	providerCode: AcquiringProviderCode,
	providerLabel: string,
	table: AcquiringVatRateTable<TValue>,
	createError?: ((message: string) => AcquiringGatewayError) | undefined,
): (vatRate: AcquiringReceiptLineInput["vatRate"]) => TValue {
	const reject = (rawVatRate: unknown): never => {
		const message = `${providerLabel} не поддерживает ставку НДС "${String(rawVatRate)}".`;
		throw createError
			? createError(message)
			: new AcquiringGatewayError(
					providerCode,
					"ACQUIRING_FISCAL_INVARIANT_ERROR",
					message,
					400,
				);
	};
	return (vatRate: AcquiringReceiptLineInput["vatRate"]): TValue => {
		const canonical =
			typeof vatRate === "string" ? normalizeHamiltonVatRate(vatRate) : undefined;
		if (
			typeof canonical !== "string" ||
			canonical === "vat12" ||
			canonical === "vat12_112" ||
			!Object.prototype.hasOwnProperty.call(table, canonical)
		) {
			return reject(vatRate);
		}
		return table[canonical];
	};
}

const UZ_VAT_PERCENT_TABLE: Readonly<Record<CanonicalHamiltonVatRate, number>> = {
	none: 0,
	vat0: 0,
	vat5: 5,
	vat5_105: 5,
	vat7: 7,
	vat7_107: 7,
	vat10: 10,
	vat10_110: 10,
	vat12: 12,
	vat12_112: 12,
	vat20: 20,
	vat20_120: 20,
	vat22: 22,
	vat22_122: 22,
};

/**
 * Shared declarative VAT percent mapper for Uzbekistan acquiring providers (`click`, `payme`).
 * Supports `vat12` / `vat12_112` = 12% and rejects unknown/prototype rates fail-closed (HTTP 400).
 */
export function mapVatRateToUzPercent(
	vatRate: AcquiringReceiptLineInput["vatRate"],
	providerCode: "click" | "payme" = "payme",
): number {
	const canonical =
		typeof vatRate === "string" ? normalizeHamiltonVatRate(vatRate) : undefined;
	if (
		typeof canonical !== "string" ||
		!Object.prototype.hasOwnProperty.call(UZ_VAT_PERCENT_TABLE, canonical)
	) {
		throw new AcquiringGatewayError(
			providerCode,
			"ACQUIRING_FISCAL_INVARIANT_ERROR",
			`Неподдерживаемая ставка НДС "${String(vatRate)}" для провайдера ${providerCode} (Узбекистан).`,
			400,
		);
	}
	return UZ_VAT_PERCENT_TABLE[canonical];
}

export function fromHamiltonMixedLines(
	lines: readonly MixedVatAllocatedLineBigInt[],
	options: {
		readonly paymentMethod?: "full_payment" | "advance" | "prepayment" | undefined;
		readonly paymentSubject?: "service" | "commodity" | "job" | "payment" | undefined;
	} = {},
): AcquiringReceiptLineInput[] {
	return lines.map((line) => ({
		lineId: line.lineId,
		name: line.name,
		quantity: line.quantity,
		unitPriceKopecks: line.unitPriceKopecks,
		netKopecks: line.netKopecks,
		vatRate: line.vatRate,
		paymentSubject: options.paymentSubject ?? "service",
		paymentMethod: options.paymentMethod ?? "full_payment",
	}));
}

export function resolveFiscalCustomerContact(params: {
	readonly providerCode: AcquiringProviderCode;
	readonly customerEmail?: string | undefined;
	readonly customerPhone?: string | undefined;
}): { readonly email?: string | undefined; readonly phone?: string | undefined } {
	const email = params.customerEmail?.trim() || undefined;
	const phone = params.customerPhone?.trim() || undefined;
	if (!email && !phone) {
		throw new AcquiringGatewayError(
			params.providerCode,
			"ACQUIRING_FISCAL_INVARIANT_ERROR",
			"Для отправки электронного чека укажите электронную почту или телефон пациента.",
			400,
		);
	}
	return {
		...(email ? { email } : {}),
		...(phone ? { phone } : {}),
	};
}

export function assertReceiptLinesMatchTotal(
	lines: readonly AcquiringReceiptLineInput[],
	expectedTotalKopecks: bigint,
	providerCode: AcquiringProviderCode,
): void {
	if (lines.length === 0) {
		throw new AcquiringGatewayError(
			providerCode,
			"ACQUIRING_FISCAL_INVARIANT_ERROR",
			"Фискальный чек эквайринга не может быть пустым (требуется минимум 1 позиция).",
			400,
		);
	}
	let sum = 0n;
	for (const line of lines) {
		if (line.quantity <= 0n || line.netKopecks < 0n || line.unitPriceKopecks < 0n) {
			throw new AcquiringGatewayError(
				providerCode,
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				`Некорректная позиция чека "${line.name}".`,
				400,
			);
		}
		if (line.unitPriceKopecks * line.quantity !== line.netKopecks) {
			throw new AcquiringGatewayError(
				providerCode,
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				`Нарушен инвариант строки "${line.name}": unitPrice * quantity !== netKopecks.`,
				400,
			);
		}
		sum += line.netKopecks;
	}
	if (sum !== expectedTotalKopecks) {
		throw new AcquiringGatewayError(
			providerCode,
			"ACQUIRING_FISCAL_INVARIANT_ERROR",
			`Сумма позиций чека (${sum.toString()}) не равна сумме платежа (${expectedTotalKopecks.toString()}).`,
			400,
		);
	}
}

export interface AcquiringCreateOrderInput {
	readonly organizationId: string;
	readonly invoiceId?: string | null | undefined;
	readonly patientId: string;
	readonly idempotencyKeyUuidV7: string;
	readonly orderNumber: string;
	readonly amountKopecks: bigint;
	readonly currencyCode: AcquiringCurrencyCode;
	readonly fiscalizationOwner: FiscalizationOwner;
	readonly taxSystem: AcquiringTaxSystem;
	readonly description: string;
	readonly customerEmail?: string | undefined;
	readonly customerPhone?: string | undefined;
	readonly receiptLines: readonly AcquiringReceiptLineInput[];
	readonly returnUrl: string;
	readonly failUrl?: string | undefined;
	readonly notificationUrl?: string | undefined;
	readonly preferSbpQr?: boolean | undefined;
	readonly ttlSeconds?: number | undefined;
	readonly metadata?: Readonly<Record<string, string>> | undefined;
}

export interface AcquiringCreateOrderResult {
	readonly providerCode: AcquiringProviderCode;
	readonly providerPaymentId: string;
	readonly orderNumber: string;
	readonly confirmationUrl: string;
	readonly qrPayload?: string | undefined;
	readonly qrcId?: string | undefined;
	readonly expiresAtIso?: string | undefined;
	readonly fiscalReceiptTransmittedToProvider: boolean;
	readonly rawProviderStatus: string;
}

export interface AcquiringCheckStatusInput {
	readonly organizationId: string;
	readonly providerPaymentId: string;
	readonly orderNumber?: string | undefined;
}

export type AcquiringNormalizedPaymentStatus =
	| "pending"
	| "waiting_for_capture"
	| "succeeded"
	| "canceled"
	| "refunded"
	| "partial_refunded";

export interface AcquiringPaymentStatusResult {
	readonly providerCode: AcquiringProviderCode;
	readonly providerPaymentId: string;
	readonly status: AcquiringNormalizedPaymentStatus;
	readonly paidKopecks: bigint;
	readonly refundedKopecks?: bigint | undefined;
	readonly paidAtIso?: string | undefined;
	readonly rrn?: string | undefined;
	readonly authCode?: string | undefined;
	readonly rawStatus: string;
}

export interface AcquiringRefundInput {
	readonly organizationId: string;
	readonly providerPaymentId: string;
	readonly idempotencyKeyUuidV7: string;
	readonly refundKopecks: bigint;
	readonly originalAmountKopecks?: bigint | undefined;
	readonly currencyCode: AcquiringCurrencyCode;
	readonly fiscalizationOwner: FiscalizationOwner;
	readonly taxSystem: AcquiringTaxSystem;
	readonly customerEmail?: string | undefined;
	readonly customerPhone?: string | undefined;
	readonly refundItems: readonly AcquiringReceiptLineInput[];
	readonly reason: string;
	readonly originalTrxId?: string | undefined;
	readonly qrcId?: string | undefined;
}

export interface AcquiringRefundResult {
	readonly providerCode: AcquiringProviderCode;
	readonly providerRefundId: string;
	readonly status: "succeeded" | "pending" | "rejected";
	readonly refundKopecks: bigint;
	readonly fiscalReceiptTransmittedToProvider: boolean;
	readonly message: string;
}

export type AcquiringWebhookEventType =
	| "succeeded"
	| "waiting_for_capture"
	| "canceled"
	| "refunded"
	| "partial_refunded";

export interface AcquiringWebhookVerifyInput {
	readonly rawBodyBuffer: Buffer;
	readonly parsedBody: Record<string, unknown>;
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
	readonly sourceIp?: string | undefined;
	readonly expectedOrganizationId?: string | undefined;
}

export interface AcquiringWebhookVerifiedEvent {
	readonly providerCode: AcquiringProviderCode;
	readonly providerPaymentId: string;
	readonly providerRefundId?: string | undefined;
	readonly orderNumber?: string | undefined;
	readonly eventType: AcquiringWebhookEventType;
	readonly amountKopecks: bigint;
	readonly refundedKopecks?: bigint | undefined;
	readonly organizationId?: string | undefined;
	readonly rrn?: string | undefined;
	readonly authCode?: string | undefined;
	readonly occurredAtIso: string;
	readonly rawStatus: string;
}

export interface IntegrationHealthProbeResult {
	readonly ok: boolean;
	readonly latencyMs: number;
	readonly humanMessageRu: string;
	readonly errorCode?: string | undefined;
}

export interface AcquiringProviderAdapter {
	readonly providerCode: AcquiringProviderCode;
	createPaymentLink(
		input: AcquiringCreateOrderInput,
	): Promise<AcquiringCreateOrderResult>;
	checkPaymentStatus(
		input: AcquiringCheckStatusInput,
	): Promise<AcquiringPaymentStatusResult>;
	refundPayment(input: AcquiringRefundInput): Promise<AcquiringRefundResult>;
	verifyAndParseWebhook(
		input: AcquiringWebhookVerifyInput,
	): Promise<AcquiringWebhookVerifiedEvent>;
	healthProbe(organizationId?: string): Promise<IntegrationHealthProbeResult>;
}

export interface AcquiringHttpTransportOptions {
	readonly fetchFn?: typeof fetch | undefined;
	readonly timeoutMs?: number | undefined;
	readonly allowTestLoopback?: boolean | undefined;
	readonly explicitAllowedHosts?: readonly string[] | undefined;
	readonly circuitBreakerOptions?: OutboundCircuitBreakerOptions | undefined;
}

export interface AcquiringHttpResponse {
	readonly ok: boolean;
	readonly status: number;
	readonly data: Record<string, unknown>;
	readonly rawText: string;
}

export async function ssrfSafeAcquiringFetch(
	providerCode: AcquiringProviderCode,
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: AcquiringHttpTransportOptions = {},
): Promise<AcquiringHttpResponse> {
	const result = await ssrfSafeFetchJson({
		circuitKey,
		url: rawUrl,
		init,
		fetchFn: transport.fetchFn,
		timeoutMs: transport.timeoutMs ?? DEFAULT_ACQUIRING_TIMEOUT_MS,
		allowTestLoopback: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
		circuitBreakerOptions: transport.circuitBreakerOptions,
		classifyFailureReason: (status) => `Gateway HTTP ${status}`,
		defaultBlockedMessage: "Адрес платёжного шлюза заблокирован политикой SSRF.",
		logContext: { providerCode },
		logMessage: "Non-JSON response received from acquiring gateway",
		onSsrfBlocked: (message) =>
			new AcquiringGatewayError(providerCode, "ACQUIRING_SSRF_BLOCKED", message, 403),
	});
	return {
		ok: result.ok,
		status: result.status,
		data: result.data,
		rawText: result.rawText,
	};
}

function ipv4ToBigInt(ip: string): bigint | null {
	const parts = ip.split(".");
	if (parts.length !== 4) return null;
	let acc = 0n;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const num = Number(part);
		if (num < 0 || num > 255) return null;
		acc = (acc << 8n) | BigInt(num);
	}
	return acc;
}

function expandIpv6ToBigInt(rawIp: string): bigint | null {
	const cleaned = rawIp.split("%")[0]?.trim().toLowerCase() ?? "";
	if (!cleaned || net.isIP(cleaned) !== 6) return null;
	const halves = cleaned.split("::");
	if (halves.length > 2) return null;

	const parseGroupList = (segment: string): number[] | null => {
		if (!segment) return [];
		const tokens = segment.split(":");
		const out: number[] = [];
		for (let i = 0; i < tokens.length; i++) {
			const token = tokens[i] ?? "";
			if (token.includes(".")) {
				const v4 = ipv4ToBigInt(token);
				if (v4 === null) return null;
				out.push(Number((v4 >> 16n) & 0xffffn));
				out.push(Number(v4 & 0xffffn));
			} else {
				if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
				out.push(Number.parseInt(token, 16));
			}
		}
		return out;
	};

	const left = parseGroupList(halves[0] ?? "");
	const right = halves.length === 2 ? parseGroupList(halves[1] ?? "") : [];
	if (!left || !right) return null;

	const missing = 8 - (left.length + right.length);
	if (halves.length === 1 && missing !== 0) return null;
	if (halves.length === 2 && missing < 0) return null;

	const full = [
		...left,
		...Array.from({ length: Math.max(0, missing) }, () => 0),
		...right,
	];
	if (full.length !== 8) return null;

	let acc = 0n;
	for (const group of full) {
		acc = (acc << 16n) | BigInt(group);
	}
	return acc;
}

export function normalizeIpAddress(rawIp: string): string {
	const trimmed = rawIp.trim().replace(/^\[/, "").replace(/\]$/, "");
	if (trimmed.startsWith("::ffff:")) {
		const v4Candidate = trimmed.slice(7);
		if (net.isIP(v4Candidate) === 4) return v4Candidate;
	}
	return trimmed;
}

export function isIpInCidr(rawIp: string, cidr: string): boolean {
	const ip = normalizeIpAddress(rawIp);
	const [rawNetwork, prefixStr] = cidr.trim().split("/");
	if (!rawNetwork) return false;
	const network = normalizeIpAddress(rawNetwork);

	const ipType = net.isIP(ip);
	const netType = net.isIP(network);
	if (ipType === 0 || ipType !== netType) return false;

	if (ipType === 4) {
		const prefix = prefixStr !== undefined ? Number.parseInt(prefixStr, 10) : 32;
		if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
		const ipVal = ipv4ToBigInt(ip);
		const netVal = ipv4ToBigInt(network);
		if (ipVal === null || netVal === null) return false;
		if (prefix === 0) return true;
		const shift = BigInt(32 - prefix);
		return (ipVal >> shift) === (netVal >> shift);
	}

	const prefix = prefixStr !== undefined ? Number.parseInt(prefixStr, 10) : 128;
	if (!Number.isInteger(prefix) || prefix < 0 || prefix > 128) return false;
	const ipVal = expandIpv6ToBigInt(ip);
	const netVal = expandIpv6ToBigInt(network);
	if (ipVal === null || netVal === null) return false;
	if (prefix === 0) return true;
	const shift = BigInt(128 - prefix);
	return (ipVal >> shift) === (netVal >> shift);
}

export function isIpInCidrList(
	rawIp: string,
	cidrs: readonly string[],
): boolean {
	return cidrs.some((cidr) => isIpInCidr(rawIp, cidr));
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
