/**
 * sberbankEcomAdapter.ts — Sberbank Internet Acquiring REST Adapter (WebTruth 2026).
 *
 * Official protocol references:
 * - Modern Ecom Gateway v1 (prod): `https://ecommerce.sberbank.ru/ecomm/gw/partner/api/v1`
 * - Modern Ecom Gateway v1 (test): `https://ecomtest.sberbank.ru/ecomm/gw/partner/api/v1`
 * - Legacy RBS Gateway (explicit opt-in via `baseUrl` or `gatewayMode: "legacy_rbs"`):
 *   `https://securepayments.sberbank.ru/payment/rest`
 * - Docs: https://ecomtest.sberbank.ru/doc / https://securepayments.sberbank.ru/
 * - Core endpoints:
 *   * `POST /register.do` (with FFD 1.2 `orderBundle`, optional SBP `jsonParams: { qrType: "DYNAMIC_QR_SBP", "sbp.scenario": "C2B" }`)
 *   * `POST /sbp/c2b/qr/dynamic/get.do` (fallback if `register.do` does not return `externalParams.sbpPayload`)
 *   * `POST /getOrderStatusExtended.do` (orderStatus `0..6`, `paymentAmountInfo.refundedAmount`, `rrn`, `approvalCode`)
 *   * `POST /refund.do` (full and partial refunds in exact kopecks)
 *   * `POST /reverse.do` (online void/unhold before settlement)
 * - `orderBundle.cartItems.items[].tax.taxType` (RBS/Sberbank 2026):
 *   `0` none, `1` 0%, `2` 10%, `4` 10/110, `6` 20%, `7` 20/120,
 *   `10` 5%, `11` 5/105, `12` 7%, `13` 7/107, `14` 22%, `15` 22/122.
 * - Auth modes:
 *   * Standard RBS merchant credentials (`token` OR `userName` + `password` form params)
 *   * Optional Sber API gateway headers (`bearerToken` + `ibmClientId` -> `Authorization: Bearer` + `X-IBM-Client-Id`)
 * - Callback integrity:
 *   * Strict uppercase HMAC-SHA256 `checksum` over sorted scalar `key;value;...;` excluding
 *     `checksum`, `sign`, `signature`, `sign_alias`, `crc` (constant-time `timingSafeSecretEqual`).
 * - Zero silent `localhost:3000/cabinet` fallback: invalid/missing `returnUrl` is rejected with HTTP 400.
 */

import crypto from "node:crypto";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";
import { ssrfSafeFetchJson } from "../openPlatform/ssrfSafeFetch.js";
import {
	AcquiringGatewayError,
	AcquiringWebhookVerificationError,
	type AcquiringCheckStatusInput,
	type AcquiringCreateOrderInput,
	type AcquiringCreateOrderResult,
	type AcquiringErrorCode,
	type AcquiringHttpResponse,
	type AcquiringHttpTransportOptions,
	type AcquiringNormalizedPaymentStatus,
	type AcquiringPaymentStatusResult,
	type AcquiringProviderAdapter,
	type AcquiringReceiptLineInput,
	type AcquiringRefundInput,
	type AcquiringRefundResult,
	type AcquiringTaxSystem,
	type AcquiringVatRateTable,
	type AcquiringWebhookEventType,
	type AcquiringWebhookVerifiedEvent,
	type AcquiringWebhookVerifyInput,
	assertPositiveKopecksBigInt,
	createRfAcquiringVatMapper,
	type IntegrationHealthProbeResult,
	isAcquirerFiscalizing,
	isPlainRecord,
	readBigIntProp,
	readHeaderCaseInsensitive,
	readStringProp,
	safeBigIntToNumber,
} from "./acquiringProviderAdapter.js";

const logger = createApiLogger("sberbankEcomAdapter");

export const SBERBANK_ECOM_PROVIDER_CODE = "sberbank" as const;
export type SberbankEcomProviderCode = typeof SBERBANK_ECOM_PROVIDER_CODE;

export const SBERBANK_ECOM_DEFAULT_BASE_URL =
	"https://ecommerce.sberbank.ru/ecomm/gw/partner/api/v1";
export const SBERBANK_ECOM_TEST_BASE_URL =
	"https://ecomtest.sberbank.ru/ecomm/gw/partner/api/v1";
export const SBERBANK_LEGACY_RBS_BASE_URL =
	"https://securepayments.sberbank.ru/payment/rest";

const DEFAULT_TIMEOUT_MS = 10_000;

const SBER_CHECKSUM_EXCLUDED_KEYS = new Set([
	"checksum",
	"sign",
	"signature",
	"sign_alias",
	"crc",
]);

export type SberbankGatewayMode = "ecom_v1" | "legacy_rbs";

export interface SberbankEcomAdapterConfig {
	readonly userName?: string | undefined;
	readonly password?: string | undefined;
	readonly token?: string | undefined;
	/** Optional Sber API gateway OAuth token (`Authorization: Bearer`). */
	readonly bearerToken?: string | undefined;
	/** Optional Sber API gateway client id (`X-IBM-Client-Id`). */
	readonly ibmClientId?: string | undefined;
	readonly webhookSecret: string;
	readonly gatewayMode?: SberbankGatewayMode | undefined;
	readonly isTestMode?: boolean | undefined;
	readonly baseUrl?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly circuitKey?: string | undefined;
	readonly transport?: AcquiringHttpTransportOptions | undefined;
}

export class SberbankEcomGatewayError extends AcquiringGatewayError {
	override readonly providerCode: SberbankEcomProviderCode =
		SBERBANK_ECOM_PROVIDER_CODE;

	constructor(code: AcquiringErrorCode, message: string, statusCode = 502) {
		super(SBERBANK_ECOM_PROVIDER_CODE, code, message, statusCode);
		this.name = "SberbankEcomGatewayError";
	}
}

export class SberbankEcomConfigError extends SberbankEcomGatewayError {
	constructor(message: string) {
		super("ACQUIRING_NOT_CONFIGURED", message, 501);
		this.name = "SberbankEcomConfigError";
	}
}

export class SberbankEcomWebhookAuthError extends AcquiringWebhookVerificationError {
	override readonly providerCode: SberbankEcomProviderCode =
		SBERBANK_ECOM_PROVIDER_CODE;

	constructor(
		message: string,
		statusCode: 401 | 403 = 401,
		code: AcquiringErrorCode = "ACQUIRING_WEBHOOK_INVALID_SIGNATURE",
	) {
		super(SBERBANK_ECOM_PROVIDER_CODE, message, statusCode, code);
		this.name = "SberbankEcomWebhookAuthError";
	}
}

export interface SberbankCreateOrderResult
	extends Omit<AcquiringCreateOrderResult, "providerCode"> {
	readonly providerCode: SberbankEcomProviderCode;
}

export interface SberbankPaymentStatusResult
	extends Omit<AcquiringPaymentStatusResult, "providerCode"> {
	readonly providerCode: SberbankEcomProviderCode;
}

export interface SberbankRefundResult
	extends Omit<AcquiringRefundResult, "providerCode"> {
	readonly providerCode: SberbankEcomProviderCode;
}

export interface SberbankWebhookVerifiedEvent
	extends Omit<AcquiringWebhookVerifiedEvent, "providerCode"> {
	readonly providerCode: SberbankEcomProviderCode;
}

const SBERBANK_VAT_TABLE: AcquiringVatRateTable<number> = {
	none: 0,
	vat0: 1,
	vat10: 2,
	vat10_110: 4,
	vat20: 6,
	vat20_120: 7,
	vat5: 10,
	vat5_105: 11,
	vat7: 12,
	vat7_107: 13,
	vat22: 14,
	vat22_122: 15,
};

/**
 * Maps canonical Hamilton VAT rate to Sberbank/RBS `orderBundle` `tax.taxType` (2026).
 * Source: RBS/Sberbank acquiring fiscal spec (`10`=5%, `11`=5/105, `12`=7%, `13`=7/107, `14`=22%, `15`=22/122).
 */
export const mapVatRateToSberbankTaxType = createRfAcquiringVatMapper(
	SBERBANK_ECOM_PROVIDER_CODE,
	"Сбербанк эквайринг (РФ)",
	SBERBANK_VAT_TABLE,
	(message) =>
		new SberbankEcomGatewayError(
			"ACQUIRING_FISCAL_INVARIANT_ERROR",
			message,
			400,
		),
);

function mapTaxSystemToSberbankCode(taxSystem: AcquiringTaxSystem): number {
	switch (taxSystem) {
		case "osn":
			return 0;
		case "usn_income":
			return 1;
		case "usn_income_expense":
			return 2;
		case "eshn":
			return 4;
		case "patent":
			return 5;
	}
}

function assertSberbankReceiptLinesMatchTotal(
	lines: readonly AcquiringReceiptLineInput[],
	expectedTotalKopecks: bigint,
): void {
	if (lines.length === 0) {
		throw new SberbankEcomGatewayError(
			"ACQUIRING_FISCAL_INVARIANT_ERROR",
			"Для формирования чека эквайринга нужна минимум одна позиция.",
			400,
		);
	}
	let sum = 0n;
	for (const line of lines) {
		if (line.quantity <= 0n || line.netKopecks < 0n || line.unitPriceKopecks < 0n) {
			throw new SberbankEcomGatewayError(
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				`Некорректная позиция чека "${line.name}".`,
				400,
			);
		}
		if (line.unitPriceKopecks * line.quantity !== line.netKopecks) {
			throw new SberbankEcomGatewayError(
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				`Несовпадение цены и суммы в позиции "${line.name}".`,
				400,
			);
		}
		sum += line.netKopecks;
	}
	if (sum !== expectedTotalKopecks) {
		throw new SberbankEcomGatewayError(
			"ACQUIRING_FISCAL_INVARIANT_ERROR",
			`Сумма позиций чека (${sum.toString()}) не равна сумме платежа (${expectedTotalKopecks.toString()}).`,
			400,
		);
	}
}

function buildSberbankOrderBundle(params: {
	readonly taxSystem: AcquiringTaxSystem;
	readonly customerEmail?: string | undefined;
	readonly customerPhone?: string | undefined;
	readonly lines: readonly AcquiringReceiptLineInput[];
	readonly expectedTotalKopecks: bigint;
}): Record<string, unknown> {
	assertSberbankReceiptLinesMatchTotal(params.lines, params.expectedTotalKopecks);

	return {
		taxSystem: mapTaxSystemToSberbankCode(params.taxSystem),
		customerDetails: {
			...(params.customerEmail ? { email: params.customerEmail } : {}),
			...(params.customerPhone ? { phone: params.customerPhone } : {}),
		},
		cartItems: {
			items: params.lines.map((line, index) => ({
				positionId: index + 1,
				name: line.name.slice(0, 128),
				quantity: {
					value: safeBigIntToNumber(line.quantity, "cartItems.quantity"),
					measure: "шт",
				},
				itemAmount: safeBigIntToNumber(line.netKopecks, "cartItems.itemAmount"),
				itemCode: line.lineId.slice(0, 64),
				itemPrice: safeBigIntToNumber(line.unitPriceKopecks, "cartItems.itemPrice"),
				tax: {
					taxType: mapVatRateToSberbankTaxType(line.vatRate),
				},
				itemAttributes: {
					attributes: [
						{
							name: "paymentMethod",
							value: line.paymentMethod === "advance" ? "3" : line.paymentMethod === "prepayment" ? "1" : "4",
						},
						{
							name: "paymentObject",
							value: line.paymentSubject === "commodity" ? "1" : line.paymentSubject === "job" ? "3" : "4",
						},
					],
				},
			})),
		},
	};
}

/**
 * Computes canonical Sberbank RBS HMAC-SHA256 signing string:
 * sorted scalar keys formatted as `key1;val1;key2;val2;...;` (trailing semicolon).
 */
export function computeSberbankSigningString(
	payload: Readonly<Record<string, unknown>>,
): string {
	const scalarMap = new Map<string, string>();
	for (const [key, value] of Object.entries(payload)) {
		if (SBER_CHECKSUM_EXCLUDED_KEYS.has(key)) continue;
		if (value === undefined || value === null) continue;
		if (
			typeof value === "string" ||
			typeof value === "number" ||
			typeof value === "boolean"
		) {
			scalarMap.set(key, String(value));
		}
	}
	const sortedKeys = Array.from(scalarMap.keys()).sort();
	if (sortedKeys.length === 0) return "";
	return `${sortedKeys.map((k) => `${k};${scalarMap.get(k) ?? ""}`).join(";")};`;
}

export function computeSberbankChecksumHexUpper(
	payload: Readonly<Record<string, unknown>>,
	secret: string,
): string {
	const signingString = computeSberbankSigningString(payload);
	return crypto
		.createHmac("sha256", secret)
		.update(signingString, "utf8")
		.digest("hex")
		.toUpperCase();
}

export function verifySberbankRbsChecksumStrict(
	payload: Readonly<Record<string, unknown>>,
	secret: string,
	providedChecksum: string,
): boolean {
	if (!secret.trim() || !providedChecksum.trim()) return false;
	const cleaned = providedChecksum.trim().toUpperCase();
	if (!/^[0-9A-F]{64}$/.test(cleaned)) return false;
	const expected = computeSberbankChecksumHexUpper(payload, secret);
	return timingSafeSecretEqual(cleaned, expected);
}

function mapSberbankOrderStatusToNormalized(
	orderStatusNum: number | undefined,
): AcquiringNormalizedPaymentStatus {
	switch (orderStatusNum) {
		case 2:
			return "succeeded";
		case 1:
			return "waiting_for_capture";
		case 4:
			return "refunded";
		case 3:
		case 6:
			return "canceled";
		case 0:
		default:
			return "pending";
	}
}

function resolveDefaultBaseUrl(config: SberbankEcomAdapterConfig): string {
	if (config.baseUrl?.trim()) {
		return config.baseUrl.trim().replace(/\/+$/, "");
	}
	if (config.gatewayMode === "legacy_rbs") {
		return SBERBANK_LEGACY_RBS_BASE_URL;
	}
	return config.isTestMode
		? SBERBANK_ECOM_TEST_BASE_URL
		: SBERBANK_ECOM_DEFAULT_BASE_URL;
}

async function ssrfSafeSberbankFetch(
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
		timeoutMs: transport.timeoutMs ?? DEFAULT_TIMEOUT_MS,
		allowTestLoopback: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
		circuitBreakerOptions: transport.circuitBreakerOptions,
		classifyFailureReason: (status) => `Sberbank HTTP ${status}`,
		defaultBlockedMessage: "Адрес платёжного шлюза Сбербанка заблокирован политикой безопасности.",
		logMessage: "Non-JSON response received from Sberbank acquiring gateway",
		onSsrfBlocked: (message) =>
			new SberbankEcomGatewayError("ACQUIRING_SSRF_BLOCKED", message, 403),
	});
	return {
		ok: result.ok,
		status: result.status,
		data: result.data,
		rawText: result.rawText,
	};
}

export class SberbankEcomAdapter implements AcquiringProviderAdapter {
	readonly providerCode = SBERBANK_ECOM_PROVIDER_CODE;
	private readonly baseUrl: string;

	constructor(private readonly config: SberbankEcomAdapterConfig) {
		const hasToken = Boolean(config.token?.trim());
		const hasCreds = Boolean(config.userName?.trim() && config.password?.trim());
		const hasBearer = Boolean(
			config.bearerToken?.trim() && config.ibmClientId?.trim(),
		);
		if (!hasToken && !hasCreds && !hasBearer) {
			throw new SberbankEcomConfigError(
				"Для подключения эквайринга Сбербанка укажите token, пару userName/password или пару bearerToken/ibmClientId.",
			);
		}
		this.baseUrl = resolveDefaultBaseUrl(config);
	}

	private authParams(): Record<string, string> {
		if (this.config.token?.trim()) {
			return { token: this.config.token.trim() };
		}
		if (this.config.userName?.trim() && this.config.password?.trim()) {
			return {
				userName: this.config.userName.trim(),
				password: this.config.password.trim(),
			};
		}
		return {};
	}

	private authHeaders(): Record<string, string> {
		const headers: Record<string, string> = {
			"Content-Type": "application/x-www-form-urlencoded",
			Accept: "application/json",
		};
		if (this.config.bearerToken?.trim()) {
			headers.Authorization = `Bearer ${this.config.bearerToken.trim()}`;
		}
		if (this.config.ibmClientId?.trim()) {
			headers["X-IBM-Client-Id"] = this.config.ibmClientId.trim();
		}
		return headers;
	}

	private async postForm(
		organizationId: string,
		endpoint: string,
		params: Record<string, string>,
	): Promise<Record<string, unknown>> {
		const search = new URLSearchParams({
			...this.authParams(),
			...params,
		});
		const res = await ssrfSafeSberbankFetch(
			this.config.circuitKey?.trim() || `acquiring:${organizationId}:sberbank`,
			`${this.baseUrl}${endpoint}`,
			{
				method: "POST",
				headers: this.authHeaders(),
				body: search.toString(),
			},
			this.config.transport,
		);

		const errorCode = readStringProp(res.data, "errorCode");
		if (!res.ok || (errorCode && errorCode !== "0")) {
			throw new SberbankEcomGatewayError(
				"ACQUIRING_HTTP_ERROR",
				readStringProp(res.data, "errorMessage") ??
					`Ошибка шлюза Сбербанка (${errorCode ?? res.status}).`,
				res.status >= 400 && res.status < 500 ? res.status : 502,
			);
		}
		return res.data;
	}

	async createPaymentLink(
		input: AcquiringCreateOrderInput,
	): Promise<SberbankCreateOrderResult> {
		assertPositiveKopecksBigInt(input.amountKopecks, "amountKopecks");
		const trimmedReturnUrl = input.returnUrl.trim();
		if (!/^https?:\/\/[^/\s]+/i.test(trimmedReturnUrl)) {
			throw new SberbankEcomGatewayError(
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				"Укажите корректный адрес возврата (returnUrl) для оплаты через Сбербанк.",
				400,
			);
		}

		const amountKopNum = safeBigIntToNumber(input.amountKopecks, "amount");
		const transmitReceipt = isAcquirerFiscalizing(input.fiscalizationOwner);

		const jsonParamsObj: Record<string, string> = {
			organizationId: input.organizationId,
			patientId: input.patientId,
			...(input.invoiceId ? { invoiceId: input.invoiceId } : {}),
			...(input.metadata ?? {}),
			...(input.preferSbpQr
				? {
						qrType: "DYNAMIC_QR_SBP",
						"sbp.scenario": "C2B",
					}
				: {}),
		};

		const formParams: Record<string, string> = {
			orderNumber: input.orderNumber.slice(0, 64),
			amount: String(amountKopNum),
			currency: input.currencyCode === "RUB" ? "643" : input.currencyCode,
			returnUrl: trimmedReturnUrl,
			...(input.failUrl ? { failUrl: input.failUrl } : {}),
			...(input.notificationUrl
				? { dynamicCallbackUrl: input.notificationUrl }
				: {}),
			description: input.description.slice(0, 256),
			jsonParams: JSON.stringify(jsonParamsObj),
		};

		if (transmitReceipt) {
			const bundle = buildSberbankOrderBundle({
				taxSystem: input.taxSystem,
				customerEmail: input.customerEmail,
				customerPhone: input.customerPhone,
				lines: input.receiptLines,
				expectedTotalKopecks: input.amountKopecks,
			});
			formParams.orderBundle = JSON.stringify(bundle);
			formParams.taxSystem = String(mapTaxSystemToSberbankCode(input.taxSystem));
			formParams.ffdVersion = "1.2";
		}

		const data = await this.postForm(
			input.organizationId,
			"/register.do",
			formParams,
		);
		const orderId = readStringProp(data, "orderId");
		const formUrl = readStringProp(data, "formUrl") ?? "";
		const externalParams = isPlainRecord(data.externalParams)
			? data.externalParams
			: undefined;

		let qrPayload = externalParams
			? readStringProp(externalParams, "sbpPayload")
			: undefined;
		let qrcId = externalParams
			? readStringProp(externalParams, "qrcId")
			: undefined;

		if (!orderId || (!formUrl && !qrPayload && !input.preferSbpQr)) {
			throw new SberbankEcomGatewayError(
				"ACQUIRING_INVALID_RESPONSE",
				"Шлюз Сбербанка register.do не вернул orderId или formUrl.",
				502,
			);
		}

		if (input.preferSbpQr && !qrPayload) {
			const sbpData = await this.postForm(
				input.organizationId,
				"/sbp/c2b/qr/dynamic/get.do",
				{ mdOrder: orderId },
			);
			qrPayload =
				readStringProp(sbpData, "payload") ??
				readStringProp(sbpData, "renderedQr");
			qrcId = readStringProp(sbpData, "qrId") ?? qrcId ?? orderId;
		}
		if (!formUrl && !qrPayload) {
			throw new SberbankEcomGatewayError(
				"ACQUIRING_INVALID_RESPONSE",
				"Шлюз Сбербанка не вернул ссылку оплаты или QR-код СБП.",
				502,
			);
		}

		const ttlSec = input.ttlSeconds ?? 900;
		return {
			providerCode: this.providerCode,
			providerPaymentId: orderId,
			orderNumber: input.orderNumber,
			confirmationUrl: formUrl || qrPayload || "",
			...(qrPayload ? { qrPayload } : {}),
			...(qrcId ? { qrcId } : {}),
			expiresAtIso: new Date(Date.now() + ttlSec * 1000).toISOString(),
			fiscalReceiptTransmittedToProvider: transmitReceipt,
			rawProviderStatus: "0",
		};
	}

	async checkPaymentStatus(
		input: AcquiringCheckStatusInput,
	): Promise<SberbankPaymentStatusResult> {
		const params: Record<string, string> = input.providerPaymentId
			? { orderId: input.providerPaymentId }
			: input.orderNumber
				? { orderNumber: input.orderNumber }
				: {};
		const data = await this.postForm(
			input.organizationId,
			"/getOrderStatusExtended.do",
			params,
		);

		let orderStatusRaw: number | undefined;
		let rawStatusOut: string;
		if (typeof data.orderStatus === "number" && Number.isInteger(data.orderStatus)) {
			orderStatusRaw = data.orderStatus;
			rawStatusOut = String(data.orderStatus);
		} else if (typeof data.orderStatus === "string" && data.orderStatus.trim().length > 0) {
			const trimmedStatus = data.orderStatus.trim();
			rawStatusOut = trimmedStatus;
			if (/^\d+$/.test(trimmedStatus)) {
				orderStatusRaw = Number.parseInt(trimmedStatus, 10);
			} else {
				switch (trimmedStatus.toUpperCase()) {
					case "DEPOSITED":
					case "PAID":
					case "SETTLED":
					case "SUCCESS":
					case "SUCCEEDED":
						orderStatusRaw = 2;
						break;
					case "APPROVED":
					case "AUTHORIZED":
					case "HOLD":
					case "WAITING_FOR_CAPTURE":
						orderStatusRaw = 1;
						break;
					case "REFUNDED":
					case "PARTIAL_REFUNDED":
					case "PARTIALLY_REFUNDED":
						orderStatusRaw = 4;
						break;
					case "DECLINED":
					case "FAILED":
					case "CANCELED":
					case "CANCELLED":
					case "REVERSED":
						orderStatusRaw = 3;
						break;
					case "PENDING":
					case "CREATED":
						orderStatusRaw = 0;
						break;
					default:
						// Preserve unknown non-numeric status string without coercing to 0 (pending).
						orderStatusRaw = undefined;
						break;
				}
			}
		} else {
			orderStatusRaw = 0;
			rawStatusOut = "0";
		}
		const status = mapSberbankOrderStatusToNormalized(orderStatusRaw);
		const parsedAmountKop = readBigIntProp(data, "amount");
		if (parsedAmountKop === undefined) {
			throw new SberbankEcomGatewayError(
				"ACQUIRING_INVALID_RESPONSE",
				`Сбербанк getOrderStatusExtended.do вернул статус ${String(orderStatusRaw)} с отсутствующей или некорректной суммой amount`,
				502,
			);
		}
		const requiresAmount =
			status === "succeeded" ||
			status === "waiting_for_capture" ||
			status === "refunded";
		if (parsedAmountKop < 0n || (requiresAmount && parsedAmountKop === 0n)) {
			throw new SberbankEcomGatewayError(
				"ACQUIRING_INVALID_RESPONSE",
				`Сбербанк getOrderStatusExtended.do вернул статус ${String(orderStatusRaw)} с неположительной или отрицательной суммой amount (${parsedAmountKop.toString()})`,
				502,
			);
		}
		const amountKop = parsedAmountKop;
		const paymentAmountInfo = isPlainRecord(data.paymentAmountInfo)
			? data.paymentAmountInfo
			: undefined;
		const refundedKop = paymentAmountInfo
			? readBigIntProp(paymentAmountInfo, "refundedAmount")
			: undefined;
		const cardAuthInfo = isPlainRecord(data.cardAuthInfo)
			? data.cardAuthInfo
			: undefined;
		const authRefNum =
			readStringProp(data, "rrn") ??
			readStringProp(data, "authRefNum") ??
			(cardAuthInfo ? readStringProp(cardAuthInfo, "rrn") : undefined);
		const approvalCode = cardAuthInfo
			? readStringProp(cardAuthInfo, "approvalCode")
			: undefined;

		let finalStatus = status;
		if (
			finalStatus === "succeeded" &&
			refundedKop !== undefined &&
			refundedKop > 0n &&
			amountKop > 0n
		) {
			finalStatus = refundedKop < amountKop ? "partial_refunded" : "refunded";
		}

		return {
			providerCode: this.providerCode,
			providerPaymentId: input.providerPaymentId,
			status: finalStatus,
			paidKopecks: amountKop,
			...(refundedKop !== undefined ? { refundedKopecks: refundedKop } : {}),
			...(approvalCode ? { authCode: approvalCode } : {}),
			...(authRefNum ? { rrn: authRefNum } : {}),
			rawStatus: rawStatusOut,
		};
	}

	async reversePayment(params: {
		readonly organizationId: string;
		readonly providerPaymentId: string;
		readonly amountKopecks?: bigint | undefined;
	}): Promise<SberbankRefundResult> {
		const formParams: Record<string, string> = {
			orderId: params.providerPaymentId,
		};
		if (params.amountKopecks !== undefined) {
			assertPositiveKopecksBigInt(params.amountKopecks, "amountKopecks");
			formParams.amount = String(
				safeBigIntToNumber(params.amountKopecks, "amount"),
			);
		}
		await this.postForm(params.organizationId, "/reverse.do", formParams);
		return {
			providerCode: this.providerCode,
			providerRefundId: `reverse:${params.providerPaymentId}`,
			status: "succeeded",
			refundKopecks: params.amountKopecks ?? 0n,
			fiscalReceiptTransmittedToProvider: false,
			message: "Операция отменена в шлюзе Сбербанка.",
		};
	}

	async refundPayment(
		input: AcquiringRefundInput,
	): Promise<SberbankRefundResult> {
		assertPositiveKopecksBigInt(input.refundKopecks, "refundKopecks");
		const amountKopNum = safeBigIntToNumber(input.refundKopecks, "amount");
		const transmitReceipt = isAcquirerFiscalizing(input.fiscalizationOwner);
		// Sberbank/RBS refund.do enforces externalRefundId maxLength: 32 for idempotency on retries.
		const externalRefundId = crypto
			.createHash("sha256")
			.update(input.idempotencyKeyUuidV7.trim(), "utf8")
			.digest("hex")
			.slice(0, 32);

		const refundParams: Record<string, string> = {
			orderId: input.providerPaymentId,
			amount: String(amountKopNum),
			externalRefundId,
			jsonParams: JSON.stringify({ externalRefundId }),
		};
		if (transmitReceipt && input.refundItems.length > 0) {
			refundParams.orderBundle = JSON.stringify(
				buildSberbankOrderBundle({
					taxSystem: input.taxSystem,
					customerEmail: input.customerEmail,
					customerPhone: input.customerPhone,
					lines: input.refundItems,
					expectedTotalKopecks: input.refundKopecks,
				}),
			);
			refundParams.ffdVersion = "1.2";
		}

		const data = await this.postForm(
			input.organizationId,
			"/refund.do",
			refundParams,
		);
		const providerRefundId =
			readStringProp(data, "refundId") ??
			readStringProp(data, "operationId") ??
			input.idempotencyKeyUuidV7;

		return {
			providerCode: this.providerCode,
			providerRefundId,
			status: "succeeded",
			refundKopecks: input.refundKopecks,
			fiscalReceiptTransmittedToProvider: transmitReceipt,
			message: "Возврат через Сбербанк проведён.",
		};
	}

	async verifyAndParseWebhook(
		input: AcquiringWebhookVerifyInput,
	): Promise<SberbankWebhookVerifiedEvent> {
		const payload = input.parsedBody;
		const providedChecksum =
			readStringProp(payload, "checksum") ??
			readHeaderCaseInsensitive(input.headers, "x-sber-checksum") ??
			readHeaderCaseInsensitive(input.headers, "x-checksum") ??
			"";

		if (
			!verifySberbankRbsChecksumStrict(
				payload,
				this.config.webhookSecret,
				providedChecksum,
			)
		) {
			throw new SberbankEcomWebhookAuthError(
				"Неверная контрольная подпись (checksum) уведомления Сбербанка.",
				401,
			);
		}

		const providerPaymentId =
			readStringProp(payload, "mdOrder") ??
			readStringProp(payload, "orderId") ??
			"";
		if (!providerPaymentId) {
			throw new SberbankEcomWebhookAuthError(
				"Отсутствует mdOrder / orderId в уведомлении Сбербанка.",
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		let payloadOrgId = readStringProp(payload, "organizationId");
		if (!payloadOrgId && typeof payload.jsonParams === "string") {
			try {
				const parsedParams: unknown = JSON.parse(payload.jsonParams);
				if (isPlainRecord(parsedParams)) {
					payloadOrgId = readStringProp(parsedParams, "organizationId");
				}
			} catch (err: unknown) {
				logger.warn(
					{ err: safeLogError(err) },
					"Failed to parse Sberbank jsonParams for organizationId hint",
				);
			}
		}

		if (
			input.expectedOrganizationId &&
			payloadOrgId &&
			payloadOrgId !== input.expectedOrganizationId
		) {
			throw new SberbankEcomWebhookAuthError(
				"Уведомление Сбербанка относится к другой клинике.",
				403,
			);
		}

		const operation = (readStringProp(payload, "operation") ?? "").toLowerCase();
		const rawStatusProp = payload.status;
		const statusStr =
			typeof rawStatusProp === "string"
				? rawStatusProp.trim()
				: typeof rawStatusProp === "number" && Number.isFinite(rawStatusProp)
					? String(rawStatusProp)
					: undefined;
		const statusOk = statusStr === "1" || statusStr === undefined;

		let eventType: AcquiringWebhookEventType;
		if (operation === "refunded" || operation === "refund") {
			eventType = statusOk ? "refunded" : "canceled";
		} else if (operation === "reversed" || operation === "declinedbytimeout") {
			eventType = "canceled";
		} else if (
			(operation === "deposited" || operation === "paid" || operation === "success") &&
			statusOk
		) {
			eventType = "succeeded";
		} else if (operation === "approved" && statusOk) {
			eventType = "waiting_for_capture";
		} else {
			eventType = "canceled";
		}

		const parsedAmountKop =
			readBigIntProp(payload, "amount") ??
			readBigIntProp(payload, "refundAmount");
		if (parsedAmountKop === undefined || parsedAmountKop <= 0n) {
			throw new SberbankEcomWebhookAuthError(
				"Отсутствует или некорректна сумма уведомления Сбербанка (должна быть больше 0 копеек).",
				401,
				"ACQUIRING_AMOUNT_MISMATCH",
			);
		}
		const amountKop = parsedAmountKop;

		const providerRefundId =
			eventType === "refunded"
				? (readStringProp(payload, "refundId") ??
					readStringProp(payload, "operationId"))
				: undefined;
		const orderNumber = readStringProp(payload, "orderNumber");
		const rrn = readStringProp(payload, "rrn");

		return {
			providerCode: this.providerCode,
			providerPaymentId,
			...(providerRefundId ? { providerRefundId } : {}),
			...(orderNumber ? { orderNumber } : {}),
			eventType,
			amountKopecks: amountKop,
			...(eventType === "refunded" ? { refundedKopecks: amountKop } : {}),
			...(payloadOrgId ? { organizationId: payloadOrgId } : {}),
			...(rrn ? { rrn } : {}),
			occurredAtIso: new Date().toISOString(),
			rawStatus: operation || "unknown",
		};
	}

	async healthProbe(organizationId?: string): Promise<IntegrationHealthProbeResult> {
		const startedAt = Date.now();
		const orgScope = organizationId?.trim() || this.config.organizationId?.trim() || "default";
		try {
			const res = await ssrfSafeSberbankFetch(
				this.config.circuitKey?.trim() || `acquiring:probe:${orgScope}:sberbank`,
				`${this.baseUrl}/getOrderStatusExtended.do`,
				{
					method: "POST",
					headers: this.authHeaders(),
					body: new URLSearchParams({
						...this.authParams(),
						orderId: "00000000-0000-0000-0000-000000000000",
					}).toString(),
				},
				this.config.transport,
			);
			const errorCode = readStringProp(res.data, "errorCode");
			const authRejected =
				res.status === 401 ||
				res.status === 403 ||
				errorCode === "5" ||
				res.status >= 500;
			if (authRejected) {
				return {
					ok: false,
					latencyMs: Math.max(0, Date.now() - startedAt),
					humanMessageRu:
						errorCode === "5" || res.status === 401 || res.status === 403
							? "Шлюз Сбербанка отклонил учётные данные терминала."
							: `Шлюз Сбербанка недоступен (HTTP ${res.status}).`,
					errorCode: errorCode ? `SBER_${errorCode}` : `HTTP_${res.status}`,
				};
			}
			return {
				ok: true,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Связь с эквайрингом Сбербанка работает.",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Не удалось подключиться к шлюзу Сбербанка.",
				errorCode:
					err instanceof SberbankEcomGatewayError
						? err.code
						: "ACQUIRING_HTTP_ERROR",
			};
		}
	}
}
