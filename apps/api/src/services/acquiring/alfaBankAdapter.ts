/**
 * alfaBankAdapter.ts — Alfa-Bank Internet Acquiring REST Adapter (W49A / H-21).
 *
 * Implements:
 * - POST /register.do (with FFD 1.2 orderBundle strictly gated by fiscalizationOwner)
 * - POST /sbp/c2b/qr/dynamic/get.do (SBP QR generation)
 * - POST /getOrderStatusExtended.do (status & RRN/AuthCode lookup)
 * - POST /refund.do (full and partial refunds in exact kopecks)
 * - HMAC-SHA256 webhook verification (`crypto.timingSafeEqual`) + strict organizationId check
 */

import crypto from "node:crypto";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";
import {
	AcquiringConfigError,
	AcquiringGatewayError,
	type AcquiringCheckStatusInput,
	type AcquiringCreateOrderInput,
	type AcquiringCreateOrderResult,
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
	AcquiringWebhookVerificationError,
	assertPositiveKopecksBigInt,
	assertReceiptLinesMatchTotal,
	createRfAcquiringVatMapper,
	type IntegrationHealthProbeResult,
	isAcquirerFiscalizing,
	isPlainRecord,
	readBigIntProp,
	readHeaderCaseInsensitive,
	readStringProp,
	resolveFiscalCustomerContact,
	safeBigIntToNumber,
	ssrfSafeAcquiringFetch,
} from "./acquiringProviderAdapter.js";

export const ALFA_DEFAULT_BASE_URL = "https://pay.alfabank.ru/payment/rest";
const logger = createApiLogger("alfaBankAdapter");

export interface AlfaBankAdapterConfig {
	readonly userName?: string | undefined;
	readonly password?: string | undefined;
	readonly token?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly circuitKey?: string | undefined;
	readonly webhookSecret: string;
	readonly baseUrl?: string | undefined;
	readonly transport?: AcquiringHttpTransportOptions | undefined;
}

const ALFA_SIGNATURE_EXCLUDED_KEYS = new Set([
	"checksum",
	"sign",
	"signature",
	"sign_alias",
	"crc",
]);

// Official RBS / Alfa-Bank taxType codes (https://ecomtest.rbsuat.com / rbsuat.com register.do & refund.do):
// 0=none, 1=0%, 2=10%, 4=10/110, 6=20%, 7=20/120, 10=5%, 11=5/105, 12=7%, 13=7/107, 14=22%, 15=22/122
const ALFA_VAT_TABLE: AcquiringVatRateTable<number> = {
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

export const mapVatRateToAlfaTaxType = createRfAcquiringVatMapper(
	"alfa",
	"Альфа-Банк (РФ)",
	ALFA_VAT_TABLE,
);

function mapTaxSystemToAlfaCode(taxSystem: AcquiringTaxSystem): number {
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
		default:
			return 1;
	}
}

function buildAlfaOrderBundle(params: {
	readonly taxSystem: AcquiringTaxSystem;
	readonly customerEmail?: string | undefined;
	readonly customerPhone?: string | undefined;
	readonly lines: readonly AcquiringReceiptLineInput[];
	readonly expectedTotalKopecks: bigint;
}): Record<string, unknown> {
	assertReceiptLinesMatchTotal(
		params.lines,
		params.expectedTotalKopecks,
		"alfa",
	);
	const contact = resolveFiscalCustomerContact({
		providerCode: "alfa",
		customerEmail: params.customerEmail,
		customerPhone: params.customerPhone,
	});

	return {
		taxSystem: mapTaxSystemToAlfaCode(params.taxSystem),
		customerDetails: {
			...(contact.email ? { email: contact.email } : {}),
			...(contact.phone ? { phone: contact.phone } : {}),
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
				itemPrice: safeBigIntToNumber(
					line.unitPriceKopecks,
					"cartItems.itemPrice",
				),
				tax: {
					taxType: mapVatRateToAlfaTaxType(line.vatRate),
				},
				itemAttributes: {
					attributes: [
						{
							name: "paymentMethod",
							value: line.paymentMethod === "advance" ? "3" : "4",
						},
						{
							name: "paymentObject",
							value: line.paymentSubject === "commodity" ? "1" : "4",
						},
					],
				},
			})),
		},
	};
}

export function computeAlfaWebhookSigningString(
	payload: Readonly<Record<string, unknown>>,
): string {
	const scalarMap = new Map<string, string>();
	for (const [key, value] of Object.entries(payload)) {
		if (ALFA_SIGNATURE_EXCLUDED_KEYS.has(key)) continue;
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

export function computeAlfaWebhookHmacHex(
	payload: Readonly<Record<string, unknown>>,
	secret: string,
): string {
	const signingString = computeAlfaWebhookSigningString(payload);
	return crypto
		.createHmac("sha256", secret)
		.update(signingString, "utf8")
		.digest("hex");
}

export function verifyAlfaWebhookSignature(
	payload: Readonly<Record<string, unknown>>,
	rawBody: Buffer,
	secret: string,
	providedSig: string,
): boolean {
	if (!secret || !secret.trim() || !providedSig || !providedSig.trim()) return false;
	const cleaned = providedSig.replace(/^sha256=/i, "").trim().toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(cleaned)) return false;

	const expectedCanonical = computeAlfaWebhookHmacHex(payload, secret);
	if (timingSafeSecretEqual(cleaned, expectedCanonical.toLowerCase())) {
		return true;
	}

	const rawHmac = crypto
		.createHmac("sha256", secret)
		.update(rawBody)
		.digest("hex");
	return timingSafeSecretEqual(cleaned, rawHmac.toLowerCase());
}

function mapAlfaOrderStatusToNormalized(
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

export class AlfaBankAdapter implements AcquiringProviderAdapter {
	public readonly providerCode = "alfa" as const;
	private readonly config: AlfaBankAdapterConfig;
	private readonly baseUrl: string;

	constructor(config: AlfaBankAdapterConfig) {
		const hasToken = Boolean(config.token?.trim());
		const hasCreds = Boolean(
			config.userName?.trim() && config.password?.trim(),
		);
		if (!hasToken && !hasCreds) {
			throw new AcquiringConfigError(
				"alfa",
				"Альфа-Банк эквайринг не настроен: укажите token или логин/пароль мерчанта.",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl?.trim() || ALFA_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	private authParams(): Record<string, string> {
		if (this.config.token?.trim()) {
			return { token: this.config.token.trim() };
		}
		return {
			userName: this.config.userName?.trim() ?? "",
			password: this.config.password?.trim() ?? "",
		};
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

		const res = await ssrfSafeAcquiringFetch(
			"alfa",
			this.config.circuitKey?.trim() || `acquiring:${organizationId}:alfa`,
			`${this.baseUrl}${endpoint}`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
					Accept: "application/json",
				},
				body: search.toString(),
			},
			this.config.transport,
		);

		const errorCode = readStringProp(res.data, "errorCode");
		if (!res.ok || (errorCode && errorCode !== "0")) {
			const errorMessage =
				readStringProp(res.data, "errorMessage") ??
				`Ошибка Альфа-Банк API (${errorCode ?? res.status})`;
			throw new AcquiringGatewayError(
				"alfa",
				"ACQUIRING_HTTP_ERROR",
				errorMessage,
				res.status >= 400 && res.status < 500 ? res.status : 502,
			);
		}

		return res.data;
	}

	async createPaymentLink(
		input: AcquiringCreateOrderInput,
	): Promise<AcquiringCreateOrderResult> {
		assertPositiveKopecksBigInt(input.amountKopecks, "amountKopecks");
		const amountKopNum = safeBigIntToNumber(input.amountKopecks, "amount");
		const transmitReceipt = isAcquirerFiscalizing(input.fiscalizationOwner);

		const formParams: Record<string, string> = {
			orderNumber: input.orderNumber.slice(0, 64),
			amount: String(amountKopNum),
			currency: input.currencyCode === "RUB" ? "643" : input.currencyCode,
			returnUrl: input.returnUrl,
			...(input.failUrl ? { failUrl: input.failUrl } : {}),
			...(input.notificationUrl ? { dynamicCallbackUrl: input.notificationUrl } : {}),
			description: input.description.slice(0, 256),
			jsonParams: JSON.stringify({
				organizationId: input.organizationId,
				patientId: input.patientId,
				...(input.invoiceId ? { invoiceId: input.invoiceId } : {}),
				...(input.metadata ?? {}),
			}),
		};

		if (transmitReceipt) {
			const bundle = buildAlfaOrderBundle({
				taxSystem: input.taxSystem,
				customerEmail: input.customerEmail,
				customerPhone: input.customerPhone,
				lines: input.receiptLines,
				expectedTotalKopecks: input.amountKopecks,
			});
			formParams.orderBundle = JSON.stringify(bundle);
			formParams.taxSystem = String(mapTaxSystemToAlfaCode(input.taxSystem));
		}

		const data = await this.postForm(
			input.organizationId,
			"/register.do",
			formParams,
		);
		const orderId = readStringProp(data, "orderId");
		const formUrl = readStringProp(data, "formUrl") ?? "";

		if (!orderId || (!formUrl && !input.preferSbpQr)) {
			throw new AcquiringGatewayError(
				"alfa",
				"ACQUIRING_INVALID_RESPONSE",
				"Альфа-Банк register.do не вернул orderId или formUrl.",
				502,
			);
		}

		let qrPayload: string | undefined;
		let qrcId: string | undefined;
		if (input.preferSbpQr) {
			const sbpData = await this.postForm(
				input.organizationId,
				"/sbp/c2b/qr/dynamic/get.do",
				{
					mdOrder: orderId,
				},
			);
			qrPayload = readStringProp(sbpData, "payload") ?? readStringProp(sbpData, "renderedQr");
			qrcId = readStringProp(sbpData, "qrId") ?? orderId;
		}

		const ttlSec = input.ttlSeconds ?? 900;
		return {
			providerCode: "alfa",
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
	): Promise<AcquiringPaymentStatusResult> {
		const data = await this.postForm(
			input.organizationId,
			"/getOrderStatusExtended.do",
			{
				orderId: input.providerPaymentId,
			},
		);

		const orderStatusRaw =
			typeof data.orderStatus === "number"
				? data.orderStatus
				: typeof data.orderStatus === "string"
					? Number.parseInt(data.orderStatus, 10)
					: 0;
		const status = mapAlfaOrderStatusToNormalized(orderStatusRaw);
		const parsedAmountKop = readBigIntProp(data, "amount");
		if (parsedAmountKop === undefined) {
			throw new AcquiringGatewayError(
				"alfa",
				"ACQUIRING_INVALID_RESPONSE",
				`Альфа-Банк getOrderStatusExtended.do вернул статус ${String(orderStatusRaw)} с отсутствующей или некорректной суммой amount`,
				502,
			);
		}
		const requiresAmount =
			status === "succeeded" ||
			status === "waiting_for_capture" ||
			status === "refunded";
		if (parsedAmountKop < 0n || (requiresAmount && parsedAmountKop === 0n)) {
			throw new AcquiringGatewayError(
				"alfa",
				"ACQUIRING_INVALID_RESPONSE",
				`Альфа-Банк getOrderStatusExtended.do вернул статус ${String(orderStatusRaw)} с неположительной или отрицательной суммой amount (${parsedAmountKop.toString()})`,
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
			providerCode: "alfa",
			providerPaymentId: input.providerPaymentId,
			status: finalStatus,
			paidKopecks: amountKop,
			...(refundedKop !== undefined ? { refundedKopecks: refundedKop } : {}),
			...(cardAuthInfo && readStringProp(cardAuthInfo, "approvalCode")
				? { authCode: readStringProp(cardAuthInfo, "approvalCode") }
				: {}),
			...(readStringProp(data, "rrn") ? { rrn: readStringProp(data, "rrn") } : {}),
			rawStatus: String(orderStatusRaw),
		};
	}

	async refundPayment(
		input: AcquiringRefundInput,
	): Promise<AcquiringRefundResult> {
		assertPositiveKopecksBigInt(input.refundKopecks, "refundKopecks");
		const amountKopNum = safeBigIntToNumber(input.refundKopecks, "amount");
		const transmitReceipt = isAcquirerFiscalizing(input.fiscalizationOwner);

		const refundParams: Record<string, string> = {
			orderId: input.providerPaymentId,
			amount: String(amountKopNum),
		};

		if (transmitReceipt && input.refundItems.length > 0) {
			assertReceiptLinesMatchTotal(
				input.refundItems,
				input.refundKopecks,
				"alfa",
			);
			// Official RBS / Alfa-Bank refund.do uses `refundItems.items` with the same taxType mapping (0..15).
			refundParams.refundItems = JSON.stringify({
				items: input.refundItems.map((line, index) => ({
					positionId: String(index + 1),
					name: line.name.slice(0, 128),
					quantity: {
						value: safeBigIntToNumber(line.quantity, "refundItems.quantity"),
						measure: "шт",
					},
					itemAmount: safeBigIntToNumber(line.netKopecks, "refundItems.itemAmount"),
					itemCurrency: input.currencyCode === "RUB" ? 643 : input.currencyCode,
					itemCode: line.lineId.slice(0, 64),
					itemPrice: safeBigIntToNumber(line.unitPriceKopecks, "refundItems.itemPrice"),
					tax: {
						taxType: mapVatRateToAlfaTaxType(line.vatRate),
					},
					itemAttributes: {
						attributes: [
							{
								name: "paymentMethod",
								value: line.paymentMethod === "advance" ? "3" : "4",
							},
							{
								name: "paymentObject",
								value: line.paymentSubject === "commodity" ? "1" : "4",
							},
						],
					},
				})),
			});
			refundParams.jsonParams = JSON.stringify({
				refundReason: input.reason.slice(0, 128),
				itemsCount: input.refundItems.length,
			});
		} else if (transmitReceipt) {
			refundParams.jsonParams = JSON.stringify({
				refundReason: input.reason.slice(0, 128),
				itemsCount: input.refundItems.length,
			});
		}

		const data = await this.postForm(input.organizationId, "/refund.do", refundParams);
		const providerRefundId =
			readStringProp(data, "refundId") ??
			readStringProp(data, "operationId") ??
			input.idempotencyKeyUuidV7;

		return {
			providerCode: "alfa",
			providerRefundId,
			status: "succeeded",
			refundKopecks: input.refundKopecks,
			fiscalReceiptTransmittedToProvider: transmitReceipt,
			message: "Возврат через Альфа-Банк оформлен.",
		};
	}

	async verifyAndParseWebhook(
		input: AcquiringWebhookVerifyInput,
	): Promise<AcquiringWebhookVerifiedEvent> {
		const payload = input.parsedBody;
		const signature =
			readStringProp(payload, "checksum") ??
			readStringProp(payload, "sign") ??
			readStringProp(payload, "signature") ??
			readHeaderCaseInsensitive(input.headers, "x-alfa-signature") ??
			readHeaderCaseInsensitive(input.headers, "x-signature") ??
			"";

		if (
			!verifyAlfaWebhookSignature(
				payload,
				input.rawBodyBuffer,
				this.config.webhookSecret,
				signature,
			)
		) {
			throw new AcquiringWebhookVerificationError(
				"alfa",
				"Неверная криптографическая подпись (checksum) уведомления Альфа-Банка.",
				401,
			);
		}

		const providerPaymentId =
			readStringProp(payload, "mdOrder") ??
			readStringProp(payload, "orderId") ??
			"";
		if (!providerPaymentId) {
			throw new AcquiringWebhookVerificationError(
				"alfa",
				"Отсутствует mdOrder / orderId в уведомлении Альфа-Банка.",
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
					"[alfaBankAdapter] Failed to parse jsonParams metadata for organizationId hint",
				);
				payloadOrgId = undefined;
			}
		}

		if (
			input.expectedOrganizationId &&
			payloadOrgId &&
			payloadOrgId !== input.expectedOrganizationId
		) {
			throw new AcquiringWebhookVerificationError(
				"alfa",
				"Уведомление Альфа-Банка относится к другой клинике.",
				403,
			);
		}

		const operation = (
			readStringProp(payload, "operation") ??
			readStringProp(payload, "status") ??
			""
		).toLowerCase();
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
			eventType = "refunded";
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
			throw new AcquiringWebhookVerificationError(
				"alfa",
				"Отсутствует или некорректна сумма уведомления Альфа-Банка (должна быть > 0 копеек).",
				401,
				"ACQUIRING_AMOUNT_MISMATCH",
			);
		}
		const amountKop = parsedAmountKop;

		// Базовый RBS-коллбэк Альфа-Банка не гарантирует отдельный refundId; поле строго опционально
		// (сверка частичных возвратов выполняется через getOrderStatusExtended.do или хэш события).
		const providerRefundId =
			eventType === "refunded"
				? (readStringProp(payload, "refundId") ??
					readStringProp(payload, "operationId"))
				: undefined;
		const orderNumber = readStringProp(payload, "orderNumber");
		return {
			providerCode: "alfa",
			providerPaymentId,
			...(providerRefundId ? { providerRefundId } : {}),
			...(orderNumber ? { orderNumber } : {}),
			eventType,
			amountKopecks: amountKop,
			...(eventType === "refunded" ? { refundedKopecks: amountKop } : {}),
			...(payloadOrgId ? { organizationId: payloadOrgId } : {}),
			...(readStringProp(payload, "rrn")
				? { rrn: readStringProp(payload, "rrn") }
				: {}),
			occurredAtIso: new Date().toISOString(),
			rawStatus: operation || "unknown",
		};
	}

	async healthProbe(organizationId?: string): Promise<IntegrationHealthProbeResult> {
		const startedAt = Date.now();
		const orgScope = organizationId?.trim() || this.config.organizationId?.trim() || "default";
		try {
			const res = await ssrfSafeAcquiringFetch(
				"alfa",
				this.config.circuitKey?.trim() || `acquiring:probe:${orgScope}:alfa`,
				`${this.baseUrl}/getOrderStatusExtended.do`,
				{
					method: "POST",
					headers: { "Content-Type": "application/x-www-form-urlencoded" },
					body: new URLSearchParams({
						...this.authParams(),
						orderId: "00000000-0000-0000-0000-000000000000",
					}).toString(),
				},
				this.config.transport,
			);
			const errorCode = readStringProp(res.data, "errorCode");
			if (
				res.status === 401 ||
				res.status === 403 ||
				res.status >= 500 ||
				errorCode === "5"
			) {
				return {
					ok: false,
					latencyMs: Math.max(0, Date.now() - startedAt),
					humanMessageRu: "Альфа-Банк отклонил подключение или шлюз временно недоступен",
					errorCode: res.status >= 500 ? "ACQUIRING_HTTP_ERROR" : "ACQUIRING_AUTH_REJECTED",
				};
			}
			return {
				ok: true,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Связь с Альфа-Банком работает",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Не удалось подключиться к шлюзу Альфа-Банка",
				errorCode:
					err instanceof AcquiringGatewayError ? err.code : "ACQUIRING_HTTP_ERROR",
			};
		}
	}
}
