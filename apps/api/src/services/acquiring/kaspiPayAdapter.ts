/**
 * kaspiPayAdapter.ts — Kaspi Pay / Kaspi QR Acquiring Adapter (KZ / KZT, W52 / H-26).
 *
 * [ЗАКРЫТАЯ СПЕКА / НЕПОДТВЕРЖДЁННЫЙ КОНТРАКТ]:
 * Публичного REST API `https://kaspi.kz/online/api/v1` с `X-Kaspi-Signature` и `returnOperationId`
 * нет (публичен только `kaspi.kz/shop/api/v2/` для товарного каталога; Kaspi Pay / QR выдаётся
 * по закрытому партнёрскому PDF). Контракт ниже требует сверки с официальной партнёрской спекой
 * до промышленного включения.
 *
 * Implements:
 * - Kaspi QR order creation in exact BigInt tiyns (`100` tiyn = `1` KZT)
 * - Status lookup (`Processed` -> `"succeeded"`)
 * - Refund API (`POST /payment/return`)
 * - HMAC-SHA256 webhook verification (`X-Kaspi-Signature`) via `crypto.timingSafeEqual`
 * - Zero `Number / 100` floats, SSRF-safe transport (`AbortController <= 10s`)
 */

import crypto from "node:crypto";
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
	type AcquiringRefundInput,
	type AcquiringRefundResult,
	type AcquiringWebhookEventType,
	type AcquiringWebhookVerifiedEvent,
	type AcquiringWebhookVerifyInput,
	AcquiringWebhookVerificationError,
	assertPositiveKopecksBigInt,
	formatKopecksDecimalString,
	type IntegrationHealthProbeResult,
	isAcquirerFiscalizing,
	isPlainRecord,
	parseDecimalStringToKopecksBigInt,
	readBigIntProp,
	readHeaderCaseInsensitive,
	readStringProp,
	safeBigIntToNumber,
	ssrfSafeAcquiringFetch,
} from "./acquiringProviderAdapter.js";

export const KASPI_DEFAULT_BASE_URL = "https://kaspi.kz/online/api/v1";

/**
 * Typed currency guard error for Kaspi Pay (accepts KZT exclusively).
 */
export class AcquiringCurrencyUnsupportedError extends AcquiringGatewayError {
	override readonly code = "ACQUIRING_CURRENCY_UNSUPPORTED" as const;
	override readonly statusCode = 400;
	override readonly providerCode = "kaspi" as const;
	override readonly retryable = false;
	readonly currencyCode: string;

	constructor(currencyCode: string) {
		super(
			"kaspi",
			"ACQUIRING_CURRENCY_UNSUPPORTED",
			`Kaspi Pay поддерживает только валюту KZT; передана неподдерживаемая валюта: ${currencyCode}.`,
			400,
			false,
		);
		this.name = "AcquiringCurrencyUnsupportedError";
		this.currencyCode = currencyCode;
	}
}

export interface KaspiPayAdapterConfig {
	readonly apiKey: string;
	readonly merchantId: string;
	readonly webhookSecret: string;
	readonly organizationId?: string | undefined;
	readonly circuitKey?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly transport?: AcquiringHttpTransportOptions | undefined;
}

export function computeKaspiWebhookSignatureHex(
	rawBody: Buffer | string,
	webhookSecret: string,
): string {
	const buf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf8");
	return crypto
		.createHmac("sha256", webhookSecret)
		.update(buf)
		.digest("hex");
}

function mapKaspiStatusToNormalized(
	rawStatus: string | undefined,
): AcquiringNormalizedPaymentStatus {
	const lower = (rawStatus ?? "").trim().toLowerCase();
	switch (lower) {
		case "processed":
		case "captured":
		case "success":
			return "succeeded";
		case "returned":
		case "refunded":
			return "refunded";
		case "cancelled":
		case "canceled":
		case "error":
		case "rejected":
			return "canceled";
		default:
			return "pending";
	}
}

export class KaspiPayAdapter implements AcquiringProviderAdapter {
	public readonly providerCode = "kaspi" as const;
	private readonly config: KaspiPayAdapterConfig;
	private readonly baseUrl: string;

	constructor(config: KaspiPayAdapterConfig) {
		if (
			!config.apiKey.trim() ||
			!config.merchantId.trim() ||
			!config.webhookSecret.trim()
		) {
			throw new AcquiringConfigError(
				"kaspi",
				"Kaspi Pay не настроен: отсутствуют apiKey, merchantId или webhookSecret.",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl?.trim() || KASPI_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	private async requestKaspi(
		organizationId: string,
		method: "GET" | "POST",
		path: string,
		body?: Record<string, unknown>,
		idempotencyKey?: string,
	): Promise<Record<string, unknown>> {
		const headers: Record<string, string> = {
			"X-Auth-Token": this.config.apiKey.trim(),
			"X-Merchant-Id": this.config.merchantId.trim(),
			Accept: "application/json",
		};
		if (method === "POST") {
			headers["Content-Type"] = "application/json";
			if (idempotencyKey) {
				headers["X-Idempotency-Key"] = idempotencyKey;
			}
		}

		const res = await ssrfSafeAcquiringFetch(
			"kaspi",
			this.config.circuitKey?.trim() || `acquiring:${organizationId}:kaspi`,
			`${this.baseUrl}${path}`,
			{
				method,
				headers,
				...(body ? { body: JSON.stringify(body) } : {}),
			},
			this.config.transport,
		);

		if (!res.ok) {
			const msg =
				readStringProp(res.data, "message") ??
				readStringProp(res.data, "error") ??
				`Ошибка Kaspi Pay HTTP ${res.status}`;
			throw new AcquiringGatewayError(
				"kaspi",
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
		if (input.currencyCode !== "KZT") {
			throw new AcquiringCurrencyUnsupportedError(input.currencyCode);
		}
		assertPositiveKopecksBigInt(input.amountKopecks, "amountKopecks");
		const transmitReceipt = isAcquirerFiscalizing(input.fiscalizationOwner);
		const amountTiyn = safeBigIntToNumber(
			input.amountKopecks,
			"kaspi.amountTiyn",
		);
		const amountKztDecimal = formatKopecksDecimalString(input.amountKopecks);

		const payload: Record<string, unknown> = {
			merchantId: this.config.merchantId.trim(),
			externalOrderId: input.orderNumber,
			amountTiyn,
			amountKzt: amountKztDecimal,
			currency: "KZT",
			description: input.description.slice(0, 140),
			returnUrl: input.returnUrl,
			metadata: {
				organizationId: input.organizationId,
				patientId: input.patientId,
				...(input.invoiceId ? { invoiceId: input.invoiceId } : {}),
				fiscalizationOwner: input.fiscalizationOwner,
				...(input.metadata ?? {}),
			},
			...(transmitReceipt
				? {
						receiptItems: input.receiptLines.map((line) => ({
							name: line.name.slice(0, 128),
							quantity: safeBigIntToNumber(line.quantity, "kaspi.qty"),
							unitPriceTiyn: safeBigIntToNumber(
								line.unitPriceKopecks,
								"kaspi.unitPriceTiyn",
							),
							totalTiyn: safeBigIntToNumber(
								line.netKopecks,
								"kaspi.totalTiyn",
							),
						})),
					}
				: {}),
		};

		const data = await this.requestKaspi(
			input.organizationId,
			"POST",
			"/qr/create",
			payload,
			input.idempotencyKeyUuidV7,
		);

		const dataNode = isPlainRecord(data.data) ? data.data : data;
		const providerPaymentId =
			readStringProp(dataNode, "qrPaymentId") ??
			readStringProp(dataNode, "transactionId") ??
			readStringProp(dataNode, "id");
		const qrPayload =
			readStringProp(dataNode, "qrToken") ??
			readStringProp(dataNode, "qrPayload");
		const confirmationUrl =
			readStringProp(dataNode, "paymentUrl") ??
			readStringProp(dataNode, "paymentLink") ??
			qrPayload ??
			"";

		if (!providerPaymentId || !confirmationUrl) {
			throw new AcquiringGatewayError(
				"kaspi",
				"ACQUIRING_INVALID_RESPONSE",
				"Kaspi Pay не вернул qrPaymentId или paymentUrl.",
				502,
			);
		}

		const ttlSec = input.ttlSeconds ?? 300;
		return {
			providerCode: "kaspi",
			providerPaymentId,
			orderNumber: input.orderNumber,
			confirmationUrl,
			...(qrPayload ? { qrPayload, qrcId: providerPaymentId } : {}),
			expiresAtIso: new Date(Date.now() + ttlSec * 1000).toISOString(),
			fiscalReceiptTransmittedToProvider: transmitReceipt,
			rawProviderStatus:
				readStringProp(dataNode, "status") ?? "QRTokenCreated",
		};
	}

	async checkPaymentStatus(
		input: AcquiringCheckStatusInput,
	): Promise<AcquiringPaymentStatusResult> {
		const data = await this.requestKaspi(
			input.organizationId,
			"GET",
			`/payment/status/${encodeURIComponent(input.providerPaymentId)}`,
		);
		const node = isPlainRecord(data.data) ? data.data : data;
		const rawStatus = readStringProp(node, "status") ?? "Wait";
		const status = mapKaspiStatusToNormalized(rawStatus);
		const parsedAmountTiyn = readBigIntProp(node, "amountTiyn");
		const amountKztStr = readStringProp(node, "amountKzt");
		let amountTiyn: bigint | undefined = parsedAmountTiyn;
		if (amountTiyn === undefined && amountKztStr) {
			try {
				amountTiyn = parseDecimalStringToKopecksBigInt(amountKztStr);
			} catch {
				throw new AcquiringGatewayError(
					"kaspi",
					"ACQUIRING_INVALID_RESPONSE",
					"Некорректный формат суммы amountKzt в ответе Kaspi Pay.",
					502,
				);
			}
		}
		if (amountTiyn === undefined) {
			throw new AcquiringGatewayError(
				"kaspi",
				"ACQUIRING_INVALID_RESPONSE",
				`Kaspi Pay вернул статус ${rawStatus} с отсутствующей или некорректной суммой amountTiyn/amountKzt.`,
				502,
			);
		}
		const requiresAmount = status === "succeeded" || status === "refunded";
		if (amountTiyn < 0n || (requiresAmount && amountTiyn === 0n)) {
			throw new AcquiringGatewayError(
				"kaspi",
				"ACQUIRING_INVALID_RESPONSE",
				`Kaspi Pay вернул статус ${rawStatus} с неположительной или отрицательной суммой (${amountTiyn.toString()}).`,
				502,
			);
		}

		return {
			providerCode: "kaspi",
			providerPaymentId: input.providerPaymentId,
			status,
			paidKopecks: amountTiyn,
			rawStatus,
		};
	}

	async refundPayment(
		input: AcquiringRefundInput,
	): Promise<AcquiringRefundResult> {
		assertPositiveKopecksBigInt(input.refundKopecks, "refundKopecks");
		const amountTiyn = safeBigIntToNumber(
			input.refundKopecks,
			"kaspi.refundTiyn",
		);
		const data = await this.requestKaspi(
			input.organizationId,
			"POST",
			"/payment/return",
			{
				merchantId: this.config.merchantId.trim(),
				transactionId: input.providerPaymentId,
				amountTiyn,
				amountKzt: formatKopecksDecimalString(input.refundKopecks),
				reason: input.reason.slice(0, 200),
			},
			input.idempotencyKeyUuidV7,
		);

		const node = isPlainRecord(data.data) ? data.data : data;
		const rawStatus = (readStringProp(node, "status") ?? "Returned").toLowerCase();
		const accepted =
			rawStatus === "returned" ||
			rawStatus === "refunded" ||
			rawStatus === "processed" ||
			rawStatus === "success";

		return {
			providerCode: "kaspi",
			providerRefundId:
				readStringProp(node, "returnOperationId") ??
				readStringProp(node, "refundId") ??
				input.idempotencyKeyUuidV7,
			status: accepted ? "succeeded" : "rejected",
			refundKopecks: input.refundKopecks,
			fiscalReceiptTransmittedToProvider: isAcquirerFiscalizing(
				input.fiscalizationOwner,
			),
			message: accepted
				? "Возврат в Kaspi Pay подтверждён."
				: "Возврат в Kaspi Pay отклонён.",
		};
	}

	async verifyAndParseWebhook(
		input: AcquiringWebhookVerifyInput,
	): Promise<AcquiringWebhookVerifiedEvent> {
		if (!this.config.webhookSecret || !this.config.webhookSecret.trim()) {
			throw new AcquiringWebhookVerificationError(
				"kaspi",
				"Секрет вебхука Kaspi Pay не настроен.",
				401,
			);
		}
		const sigHeader = readHeaderCaseInsensitive(
			input.headers,
			"x-kaspi-signature",
		);
		if (!sigHeader) {
			throw new AcquiringWebhookVerificationError(
				"kaspi",
				"Отсутствует заголовок X-Kaspi-Signature.",
				401,
			);
		}
		const cleanedSig = sigHeader.replace(/^sha256=/i, "").trim().toLowerCase();
		if (!/^[0-9a-f]{64}$/.test(cleanedSig)) {
			throw new AcquiringWebhookVerificationError(
				"kaspi",
				"Некорректный формат подписи Kaspi Pay.",
				401,
			);
		}
		const expectedHex = computeKaspiWebhookSignatureHex(
			input.rawBodyBuffer,
			this.config.webhookSecret,
		);
		if (!timingSafeSecretEqual(cleanedSig, expectedHex.toLowerCase())) {
			throw new AcquiringWebhookVerificationError(
				"kaspi",
				"Неверная HMAC-SHA256 подпись Kaspi Pay.",
				401,
			);
		}

		const body = input.parsedBody;
		const providerPaymentId =
			readStringProp(body, "qrPaymentId") ??
			readStringProp(body, "transactionId") ??
			readStringProp(body, "id") ??
			"";
		if (!providerPaymentId) {
			throw new AcquiringWebhookVerificationError(
				"kaspi",
				"Отсутствует идентификатор транзакции Kaspi Pay.",
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		const metadata = isPlainRecord(body.metadata) ? body.metadata : undefined;
		const payloadOrgId =
			(metadata ? readStringProp(metadata, "organizationId") : undefined) ??
			readStringProp(body, "organizationId");
		if (
			input.expectedOrganizationId &&
			payloadOrgId &&
			payloadOrgId !== input.expectedOrganizationId
		) {
			throw new AcquiringWebhookVerificationError(
				"kaspi",
				"Уведомление Kaspi Pay принадлежит другой организации.",
				403,
			);
		}

		const rawStatus = readStringProp(body, "status") ?? "";
		const lowerStatus = rawStatus.toLowerCase();
		let eventType: AcquiringWebhookEventType;
		if (lowerStatus === "processed" || lowerStatus === "captured") {
			eventType = "succeeded";
		} else if (lowerStatus === "returned" || lowerStatus === "refunded") {
			eventType = "refunded";
		} else if (
			lowerStatus === "cancelled" ||
			lowerStatus === "canceled" ||
			lowerStatus === "error"
		) {
			eventType = "canceled";
		} else {
			throw new AcquiringWebhookVerificationError(
				"kaspi",
				`Неподдерживаемый статус Kaspi Pay: ${rawStatus || "empty"}.`,
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		let amountTiyn = readBigIntProp(body, "amountTiyn");
		const bodyAmountKzt = readStringProp(body, "amountKzt");
		if (amountTiyn === undefined && bodyAmountKzt) {
			try {
				amountTiyn = parseDecimalStringToKopecksBigInt(bodyAmountKzt);
			} catch {
				throw new AcquiringWebhookVerificationError(
					"kaspi",
					"Некорректный формат суммы amountKzt в уведомлении Kaspi Pay.",
					401,
					"ACQUIRING_AMOUNT_MISMATCH",
				);
			}
		}
		if (amountTiyn === undefined || amountTiyn <= 0n) {
			throw new AcquiringWebhookVerificationError(
				"kaspi",
				"Отсутствует или некорректна сумма платежа в уведомлении Kaspi Pay.",
				401,
				"ACQUIRING_AMOUNT_MISMATCH",
			);
		}

		// [ЗАКРЫТАЯ СПЕКА / НЕПОДТВЕРЖДЁННЫЙ КОНТРАКТ]: локальные поля returnOperationId / refundId.
		const providerRefundId =
			eventType === "refunded"
				? (readStringProp(body, "returnOperationId") ??
					readStringProp(body, "refundId"))
				: undefined;

		return {
			providerCode: "kaspi",
			providerPaymentId,
			...(providerRefundId ? { providerRefundId } : {}),
			...(readStringProp(body, "externalOrderId")
				? { orderNumber: readStringProp(body, "externalOrderId") }
				: {}),
			eventType,
			amountKopecks: amountTiyn,
			...(eventType === "refunded" ? { refundedKopecks: amountTiyn } : {}),
			...(payloadOrgId ? { organizationId: payloadOrgId } : {}),
			occurredAtIso: new Date().toISOString(),
			rawStatus,
		};
	}

	async healthProbe(organizationId?: string): Promise<IntegrationHealthProbeResult> {
		const startedAt = Date.now();
		const orgScope = organizationId?.trim() || this.config.organizationId?.trim() || "default";
		try {
			await this.requestKaspi(`probe:${orgScope}`, "GET", "/health");
			return {
				ok: true,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Связь с Kaspi Pay работает",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Не удалось подключиться к шлюзу Kaspi Pay",
				errorCode:
					err instanceof AcquiringGatewayError ? err.code : "ACQUIRING_HTTP_ERROR",
			};
		}
	}
}
