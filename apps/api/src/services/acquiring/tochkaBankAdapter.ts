/**
 * tochkaBankAdapter.ts — Tochka Bank Acquiring Open API v1.0 Adapter (W49A / H-21).
 *
 * Implements:
 * - POST /payments (when fiscalizationOwner === "local_kkt", zero receipt payload)
 * - POST /payments_with_receipt (when fiscalizationOwner === "acquirer_cloud_kkt")
 * - POST /sbp/v1.0/qr-code/merchant/{merchantId}/{accountId} (when preferSbpQr === true)
 * - GET /payments/{operationId} (status lookup)
 * - POST /payments/{operationId}/refund (full and partial refunds)
 * - Webhook verification via HMAC-SHA256 or JWS (HS256/RS256) + strict organizationId / customerCode check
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
	formatKopecksDecimalString,
	type IntegrationHealthProbeResult,
	isAcquirerFiscalizing,
	isPlainRecord,
	parseDecimalStringToKopecksBigInt,
	readBigIntProp,
	readHeaderCaseInsensitive,
	readStringProp,
	resolveFiscalCustomerContact,
	safeBigIntToNumber,
	ssrfSafeAcquiringFetch,
} from "./acquiringProviderAdapter.js";

export const TOCHKA_DEFAULT_BASE_URL =
	"https://enter.tochka.com/uapi/acquiring/v1.0";
const logger = createApiLogger("tochkaBankAdapter");

export interface TochkaBankAdapterConfig {
	readonly bearerToken: string;
	readonly customerCode: string;
	readonly organizationId?: string | undefined;
	readonly circuitKey?: string | undefined;
	readonly merchantId?: string | undefined;
	readonly accountId?: string | undefined;
	readonly webhookSecret?: string | undefined;
	readonly webhookPublicKeyPem?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly transport?: AcquiringHttpTransportOptions | undefined;
}

const TOCHKA_VAT_TABLE: AcquiringVatRateTable<string> = {
	none: "none",
	vat0: "vat0",
	vat5: "vat5",
	vat7: "vat7",
	vat5_105: "vat105",
	vat7_107: "vat107",
	vat10: "vat10",
	vat10_110: "vat110",
	vat20: "vat20",
	vat20_120: "vat120",
	vat22: "vat22",
	vat22_122: "vat122",
};

export const mapVatRateToTochkaVatType = createRfAcquiringVatMapper(
	"tochka",
	"Точка Банк (РФ)",
	TOCHKA_VAT_TABLE,
);

function mapTaxSystemToTochkaCode(taxSystem: AcquiringTaxSystem): string {
	switch (taxSystem) {
		case "osn":
			return "osn";
		case "usn_income":
			return "usn_income";
		case "usn_income_expense":
			return "usn_income_outcome";
		case "eshn":
			return "esn";
		case "patent":
			return "patent";
		default:
			return "usn_income";
	}
}

function mapTochkaPaymentObject(
	subject: AcquiringReceiptLineInput["paymentSubject"],
): "goods" | "service" | "work" {
	switch (subject) {
		case "commodity":
			return "goods";
		case "job":
			return "work";
		case "payment":
		case "service":
		default:
			return "service";
	}
}

function mapTochkaStatusToNormalized(
	rawStatus: string | undefined,
): AcquiringNormalizedPaymentStatus {
	const upper = (rawStatus ?? "").trim().toUpperCase();
	switch (upper) {
		case "APPROVED":
		case "EXECUTED":
		case "PAID":
			return "succeeded";
		case "ON-REFUND":
		case "REFUNDED":
			return "refunded";
		case "AUTHORIZED":
			return "waiting_for_capture";
		case "EXPIRED":
		case "CANCELLED":
		case "CANCELED":
		case "DECLINED":
		case "REJECTED":
			return "canceled";
		default:
			return "pending";
	}
}

function verifyTochkaJwtToken(
	jwtToken: string,
	config: TochkaBankAdapterConfig,
): Record<string, unknown> | null {
	const segments = jwtToken.trim().split(".");
	if (segments.length !== 3) return null;
	const [headerB64, payloadB64, sigB64] = segments;
	if (!headerB64 || !payloadB64 || !sigB64) return null;

	const signingInput = `${headerB64}.${payloadB64}`;
	let alg = "HS256";
	try {
		const headerJson: unknown = JSON.parse(
			Buffer.from(headerB64, "base64url").toString("utf8"),
		);
		if (isPlainRecord(headerJson) && typeof headerJson.alg === "string") {
			alg = headerJson.alg.toUpperCase();
		}
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err) },
			"[tochkaBankAdapter] Malformed JWS header in webhook token",
		);
		return null;
	}

	let sigOk = false;
	const hsSecret = config.webhookSecret?.trim();
	const rsPublicKey = config.webhookPublicKeyPem?.trim();
	if (alg === "HS256" && hsSecret) {
		const expectedBuf = crypto
			.createHmac("sha256", hsSecret)
			.update(signingInput, "utf8")
			.digest();
		const actualBuf = Buffer.from(sigB64, "base64url");
		sigOk =
			expectedBuf.length === actualBuf.length &&
			crypto.timingSafeEqual(expectedBuf, actualBuf);
	} else if (alg === "RS256" && rsPublicKey) {
		try {
			sigOk = crypto.verify(
				"RSA-SHA256",
				Buffer.from(signingInput, "utf8"),
				rsPublicKey,
				Buffer.from(sigB64, "base64url"),
			);
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err) },
				"[tochkaBankAdapter] JWS RS256 signature verification failed",
			);
			sigOk = false;
		}
	}

	if (!sigOk) return null;
	try {
		const payloadJson: unknown = JSON.parse(
			Buffer.from(payloadB64, "base64url").toString("utf8"),
		);
		return isPlainRecord(payloadJson) ? payloadJson : null;
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err) },
			"[tochkaBankAdapter] Malformed JWS payload JSON in webhook token",
		);
		return null;
	}
}

function verifyTochkaHmacSignature(
	rawBody: Buffer,
	headers: Readonly<Record<string, string | string[] | undefined>>,
	secret: string,
): boolean {
	if (!secret || !secret.trim()) return false;
	const sig =
		readHeaderCaseInsensitive(headers, "x-tochka-signature") ??
		readHeaderCaseInsensitive(headers, "x-signature");
	if (!sig) return false;
	const cleaned = sig.replace(/^sha256=/i, "").trim().toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(cleaned)) return false;

	const expectedHex = crypto
		.createHmac("sha256", secret)
		.update(rawBody)
		.digest("hex");
	return timingSafeSecretEqual(cleaned, expectedHex.toLowerCase());
}

export class TochkaBankAdapter implements AcquiringProviderAdapter {
	public readonly providerCode = "tochka" as const;
	private readonly config: TochkaBankAdapterConfig;
	private readonly baseUrl: string;
	private readonly sbpBaseUrl: string;

	constructor(config: TochkaBankAdapterConfig) {
		if (!config.bearerToken.trim() || !config.customerCode.trim()) {
			throw new AcquiringConfigError(
				"tochka",
				"Точка Банк не настроен: отсутствуют bearerToken или customerCode.",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl?.trim() || TOCHKA_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
		this.sbpBaseUrl = this.baseUrl.replace(/\/acquiring\/v1\.0$/, "/sbp/v1.0");
	}

	private async requestApi(
		organizationId: string,
		method: "GET" | "POST",
		fullUrl: string,
		body?: Record<string, unknown> | undefined,
	): Promise<Record<string, unknown>> {
		const res = await ssrfSafeAcquiringFetch(
			"tochka",
			this.config.circuitKey?.trim() || `acquiring:${organizationId}:tochka`,
			fullUrl,
			{
				method,
				headers: {
					Authorization: `Bearer ${this.config.bearerToken.trim()}`,
					Accept: "application/json",
					...(body ? { "Content-Type": "application/json" } : {}),
				},
				...(body ? { body: JSON.stringify(body) } : {}),
			},
			this.config.transport,
		);

		if (!res.ok) {
			const msg =
				readStringProp(res.data, "message") ??
				`Ошибка Точка Банк Open API HTTP ${res.status}`;
			throw new AcquiringGatewayError(
				"tochka",
				"ACQUIRING_HTTP_ERROR",
				msg,
				res.status >= 400 && res.status < 500 ? res.status : 502,
			);
		}

		return res.data;
	}

	async createPaymentLink(
		input: AcquiringCreateOrderInput,
	): Promise<AcquiringCreateOrderResult> {
		assertPositiveKopecksBigInt(input.amountKopecks, "amountKopecks");
		const transmitReceipt = isAcquirerFiscalizing(input.fiscalizationOwner);
		const amountStr = formatKopecksDecimalString(input.amountKopecks);

		const dataPayload: Record<string, unknown> = {
			customerCode: this.config.customerCode.trim(),
			amount: amountStr,
			purpose: input.description.slice(0, 140),
			redirectUrl: input.returnUrl,
			...(input.failUrl ? { failRedirectUrl: input.failUrl } : {}),
			paymentMode: input.preferSbpQr ? ["sbp"] : ["sbp", "card"],
			saveCard: false,
			consumerId: input.organizationId,
			...(this.config.merchantId ? { merchantId: this.config.merchantId } : {}),
			ttl: Math.max(1, Math.ceil((input.ttlSeconds ?? 900) / 60)),
		};

		if (transmitReceipt) {
			assertReceiptLinesMatchTotal(
				input.receiptLines,
				input.amountKopecks,
				"tochka",
			);
			const contact = resolveFiscalCustomerContact({
				providerCode: "tochka",
				customerEmail: input.customerEmail,
				customerPhone: input.customerPhone,
			});
			dataPayload.taxSystemCode = mapTaxSystemToTochkaCode(input.taxSystem);
			dataPayload.Client = {
				...(contact.email ? { email: contact.email } : {}),
				...(contact.phone ? { phone: contact.phone } : {}),
			};
			dataPayload.Items = input.receiptLines.map((line) => ({
				name: line.name.slice(0, 128),
				amount: formatKopecksDecimalString(line.unitPriceKopecks),
				quantity: safeBigIntToNumber(line.quantity, "Items[].quantity"),
				vatType: mapVatRateToTochkaVatType(line.vatRate),
				paymentMethod:
					line.paymentMethod === "advance" ? "advance" : "full_payment",
				paymentObject: mapTochkaPaymentObject(line.paymentSubject),
				measure: "шт.",
			}));
		}

		const endpoint = transmitReceipt ? "/payments_with_receipt" : "/payments";
		const res = await this.requestApi(
			input.organizationId,
			"POST",
			`${this.baseUrl}${endpoint}`,
			{ Data: dataPayload },
		);

		const dataObj = isPlainRecord(res.Data) ? res.Data : res;
		const providerPaymentId =
			readStringProp(dataObj, "operationId") ??
			readStringProp(dataObj, "paymentId") ??
			"";
		const confirmationUrl =
			readStringProp(dataObj, "paymentLink") ??
			readStringProp(dataObj, "url") ??
			"";

		if (!providerPaymentId || !confirmationUrl) {
			throw new AcquiringGatewayError(
				"tochka",
				"ACQUIRING_INVALID_RESPONSE",
				`Точка Банк ${endpoint} не вернул operationId или paymentLink.`,
				502,
			);
		}

		let qrPayload: string | undefined;
		let qrcId: string | undefined;
		if (input.preferSbpQr && this.config.merchantId && this.config.accountId) {
			const sbpRes = await this.requestApi(
				input.organizationId,
				"POST",
				`${this.sbpBaseUrl}/qr-code/merchant/${encodeURIComponent(this.config.merchantId)}/${encodeURIComponent(this.config.accountId)}`,
				{
					Data: {
						amount: safeBigIntToNumber(input.amountKopecks, "sbp.amount"),
						currency: input.currencyCode,
						paymentPurpose: input.description.slice(0, 140),
						qrcType: "02",
						ttl: Math.max(1, Math.ceil((input.ttlSeconds ?? 900) / 60)),
					},
				},
			);
			const sbpData = isPlainRecord(sbpRes.Data) ? sbpRes.Data : sbpRes;
			qrPayload = readStringProp(sbpData, "payload") ?? readStringProp(sbpData, "qrUrl");
			qrcId = readStringProp(sbpData, "qrcId") ?? providerPaymentId;
		}

		const ttlSec = input.ttlSeconds ?? 900;
		return {
			providerCode: "tochka",
			providerPaymentId,
			orderNumber: input.orderNumber,
			confirmationUrl,
			...(qrPayload ? { qrPayload } : {}),
			...(qrcId ? { qrcId } : {}),
			expiresAtIso: new Date(Date.now() + ttlSec * 1000).toISOString(),
			fiscalReceiptTransmittedToProvider: transmitReceipt,
			rawProviderStatus: readStringProp(dataObj, "status") ?? "CREATED",
		};
	}

	async checkPaymentStatus(
		input: AcquiringCheckStatusInput,
	): Promise<AcquiringPaymentStatusResult> {
		const res = await this.requestApi(
			input.organizationId,
			"GET",
			`${this.baseUrl}/payments/${encodeURIComponent(input.providerPaymentId)}`,
		);
		const dataObj = isPlainRecord(res.Data) ? res.Data : res;
		const opList = Array.isArray(dataObj.Operation)
			? dataObj.Operation
			: Array.isArray(dataObj.Operations)
				? dataObj.Operations
				: [];
		const op =
			opList.length > 0 && isPlainRecord(opList[0]) ? opList[0] : dataObj;

		const rawStatus = readStringProp(op, "status") ?? "CREATED";
		const status = mapTochkaStatusToNormalized(rawStatus);
		let paidKop: bigint | undefined;
		const amountStr = readStringProp(op, "amount");
		if (amountStr !== undefined) {
			try {
				paidKop = parseDecimalStringToKopecksBigInt(amountStr);
			} catch (err: unknown) {
				logger.warn(
					{ err: safeLogError(err), operationId: input.providerPaymentId },
					"[tochkaBankAdapter] Malformed decimal amount in payment status response",
				);
				throw new AcquiringGatewayError(
					"tochka",
					"ACQUIRING_INVALID_RESPONSE",
					"Некорректный формат суммы в ответе Точка Банка.",
					502,
				);
			}
		} else {
			paidKop = readBigIntProp(op, "amount");
		}
		if (paidKop === undefined) {
			throw new AcquiringGatewayError(
				"tochka",
				"ACQUIRING_INVALID_RESPONSE",
				`Точка Банк вернул статус ${rawStatus} с отсутствующей или некорректной суммой amount.`,
				502,
			);
		}
		const requiresAmount =
			status === "succeeded" ||
			status === "waiting_for_capture" ||
			status === "refunded";
		if (paidKop < 0n || (requiresAmount && paidKop === 0n)) {
			throw new AcquiringGatewayError(
				"tochka",
				"ACQUIRING_INVALID_RESPONSE",
				`Точка Банк вернул статус ${rawStatus} с неположительной или отрицательной суммой amount (${paidKop.toString()}).`,
				502,
			);
		}

		return {
			providerCode: "tochka",
			providerPaymentId: input.providerPaymentId,
			status,
			paidKopecks: paidKop,
			...(readStringProp(op, "paidAt")
				? { paidAtIso: readStringProp(op, "paidAt") }
				: {}),
			rawStatus,
		};
	}

	async refundPayment(
		input: AcquiringRefundInput,
	): Promise<AcquiringRefundResult> {
		assertPositiveKopecksBigInt(input.refundKopecks, "refundKopecks");
		const transmitReceipt = isAcquirerFiscalizing(input.fiscalizationOwner);

		const res = await this.requestApi(
			input.organizationId,
			"POST",
			`${this.baseUrl}/payments/${encodeURIComponent(input.providerPaymentId)}/refund`,
			{
				Data: {
					amount: formatKopecksDecimalString(input.refundKopecks),
					reason: input.reason.slice(0, 140),
					...(transmitReceipt
						? {
								Items: input.refundItems.map((line) => ({
									name: line.name.slice(0, 128),
									amount: formatKopecksDecimalString(line.unitPriceKopecks),
									quantity: safeBigIntToNumber(line.quantity, "Items[].quantity"),
									vatType: mapVatRateToTochkaVatType(line.vatRate),
								})),
							}
						: {}),
				},
			},
		);

		const dataObj = isPlainRecord(res.Data) ? res.Data : res;
		const rawRefundStatus = (readStringProp(dataObj, "status") ?? "").toUpperCase();
		const explicitIsRefund = dataObj.isRefund === true;
		const isExplicitRejected =
			dataObj.isSuccess === false ||
			dataObj.isRefund === false ||
			rawRefundStatus === "REJECTED" ||
			rawRefundStatus === "DECLINED" ||
			rawRefundStatus === "FAILED" ||
			rawRefundStatus === "CANCELLED" ||
			rawRefundStatus === "CANCELED";
		const isFinalSucceeded =
			explicitIsRefund ||
			rawRefundStatus === "REFUNDED" ||
			rawRefundStatus === "REFUNDED_PARTIALLY";
		const status: AcquiringRefundResult["status"] = isExplicitRejected
			? "rejected"
			: isFinalSucceeded
				? "succeeded"
				: "pending";

		return {
			providerCode: "tochka",
			providerRefundId:
				readStringProp(dataObj, "requestId") ??
				readStringProp(dataObj, "orderId") ??
				readStringProp(dataObj, "operationId") ??
				input.idempotencyKeyUuidV7,
			status,
			refundKopecks: input.refundKopecks,
			fiscalReceiptTransmittedToProvider: transmitReceipt,
			message:
				status === "succeeded"
					? "Возврат через Точка Банк подтверждён."
					: status === "pending"
						? "Запрос на возврат принят Точка Банком и ожидает подтверждения."
						: "Возврат отклонён Точка Банком.",
		};
	}

	async verifyAndParseWebhook(
		input: AcquiringWebhookVerifyInput,
	): Promise<AcquiringWebhookVerifiedEvent> {
		const rawText = input.rawBodyBuffer.toString("utf8").trim();
		let payload = input.parsedBody;

		if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(rawText)) {
			const verifiedJwt = verifyTochkaJwtToken(rawText, this.config);
			if (!verifiedJwt) {
				throw new AcquiringWebhookVerificationError(
					"tochka",
					"Неверная JWT-подпись уведомления Точка Банка.",
					401,
				);
			}
			payload = verifiedJwt;
		} else {
			if (!this.config.webhookSecret?.trim()) {
				throw new AcquiringWebhookVerificationError(
					"tochka",
					"Секрет вебхука Точка Банка не настроен.",
					401,
				);
			}
			const hmacOk = verifyTochkaHmacSignature(
				input.rawBodyBuffer,
				input.headers,
				this.config.webhookSecret.trim(),
			);
			if (!hmacOk) {
				throw new AcquiringWebhookVerificationError(
					"tochka",
					"Неверная HMAC-SHA256 подпись уведомления Точка Банка.",
					401,
				);
			}
		}

		const dataObj = isPlainRecord(payload.Data) ? payload.Data : payload;
		const payloadCustomerCode = readStringProp(dataObj, "customerCode");
		if (
			payloadCustomerCode &&
			payloadCustomerCode !== this.config.customerCode.trim()
		) {
			throw new AcquiringWebhookVerificationError(
				"tochka",
				"customerCode уведомления Точка Банка не совпадает с клиникой.",
				403,
			);
		}

		const payloadOrgId =
			readStringProp(dataObj, "consumerId") ??
			readStringProp(dataObj, "organizationId");
		if (
			input.expectedOrganizationId &&
			payloadOrgId &&
			payloadOrgId !== input.expectedOrganizationId
		) {
			throw new AcquiringWebhookVerificationError(
				"tochka",
				"Идентификатор организации в уведомлении Точка Банка не совпадает.",
				403,
			);
		}

		const providerPaymentId =
			readStringProp(dataObj, "operationId") ??
			readStringProp(dataObj, "qrcId") ??
			"";
		if (!providerPaymentId) {
			throw new AcquiringWebhookVerificationError(
				"tochka",
				"Отсутствует operationId в уведомлении Точка Банка.",
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		const rawStatus = (
			readStringProp(dataObj, "status") ??
			readStringProp(payload, "webhookType") ??
			""
		).toUpperCase();

		let eventType: AcquiringWebhookEventType;
		if (rawStatus === "REFUNDED" || rawStatus === "ON-REFUND") {
			eventType = "refunded";
		} else if (
			rawStatus === "APPROVED" ||
			rawStatus === "EXECUTED" ||
			rawStatus === "PAID" ||
			rawStatus === "ACQUIRINGINTERNETPAYMENT"
		) {
			eventType = "succeeded";
		} else if (rawStatus === "AUTHORIZED") {
			eventType = "waiting_for_capture";
		} else {
			eventType = "canceled";
		}

		let amountKop: bigint | undefined;
		const amountStr = readStringProp(dataObj, "amount");
		if (amountStr !== undefined) {
			try {
				amountKop = parseDecimalStringToKopecksBigInt(amountStr);
			} catch (err: unknown) {
				logger.warn(
					{ err: safeLogError(err) },
					"[tochkaBankAdapter] Malformed decimal amount in webhook payload",
				);
				throw new AcquiringWebhookVerificationError(
					"tochka",
					"Некорректный формат суммы в уведомлении Точка Банка.",
					401,
					"ACQUIRING_AMOUNT_MISMATCH",
				);
			}
		} else {
			amountKop = readBigIntProp(dataObj, "amount");
		}
		if (amountKop === undefined || amountKop <= 0n) {
			throw new AcquiringWebhookVerificationError(
				"tochka",
				"Отсутствует или некорректна сумма в уведомлении Точка Банка.",
				401,
				"ACQUIRING_AMOUNT_MISMATCH",
			);
		}

		// Базовый вебхук Tochka (acquiringInternetPayment) не гарантирует отдельный refundId;
		// не подставляем operationId платежа — при отсутствии поля дедупликация идёт по хэшу события
		// или сверкой GET /payments/{operationId}.
		const providerRefundId =
			eventType === "refunded"
				? (readStringProp(dataObj, "requestId") ??
					readStringProp(dataObj, "refundId"))
				: undefined;

		return {
			providerCode: "tochka",
			providerPaymentId,
			...(providerRefundId ? { providerRefundId } : {}),
			eventType,
			amountKopecks: amountKop,
			...(eventType === "refunded" ? { refundedKopecks: amountKop } : {}),
			...(payloadOrgId ? { organizationId: payloadOrgId } : {}),
			occurredAtIso: new Date().toISOString(),
			rawStatus,
		};
	}

	async healthProbe(organizationId?: string): Promise<IntegrationHealthProbeResult> {
		const startedAt = Date.now();
		const orgScope = organizationId?.trim() || this.config.organizationId?.trim() || "default";
		try {
			const res = await ssrfSafeAcquiringFetch(
				"tochka",
				this.config.circuitKey?.trim() || `acquiring:probe:${orgScope}:tochka`,
				`${this.baseUrl}/retailers`,
				{
					method: "GET",
					headers: {
						Authorization: `Bearer ${this.config.bearerToken.trim()}`,
						Accept: "application/json",
					},
				},
				this.config.transport,
			);
			if (!res.ok) {
				return {
					ok: false,
					latencyMs: Math.max(0, Date.now() - startedAt),
					humanMessageRu:
						res.status === 401 || res.status === 403
							? "Точка Банк отклонил ключ доступа"
							: "API Точка Банка временно недоступен",
					errorCode:
						res.status === 401 || res.status === 403
							? "ACQUIRING_AUTH_REJECTED"
							: "ACQUIRING_HTTP_ERROR",
				};
			}
			return {
				ok: true,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Связь с Точка Банком работает",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Не удалось подключиться к API Точка Банка",
				errorCode:
					err instanceof AcquiringGatewayError ? err.code : "ACQUIRING_HTTP_ERROR",
			};
		}
	}
}
