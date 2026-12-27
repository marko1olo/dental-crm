/**
 * yookassaV3Adapter.ts — YooKassa API v3 Acquiring Adapter (W49A / H-21).
 *
 * Implements:
 * - HTTP Basic Auth (shopId:secretKey)
 * - Mandatory RFC 9562 UUIDv7 `Idempotence-Key` header on POST /v3/payments & POST /v3/refunds
 * - Pure BigInt -> decimal string formatting (`formatKopecksDecimalString`, zero `/ 100` float)
 * - 2025-2026 vat_code 1..10 mapping (including Art. 149 none=1, USN 5%=7, 7%=8, 5/105=9, 7/107=10)
 * - Strict `fiscalizationOwner` lock preventing double FNS receipts
 * - Webhook verification via official YooKassa IP CIDR allowlist + optional HMAC-SHA256 + mandatory `GET /v3/payments/{id}` callback
 */

import crypto from "node:crypto";
import { generateUuidV7, isUuidV7 } from "@dental/shared";
import { normalizeHamiltonVatRate } from "@dental/shared/finance";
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
	type AcquiringWebhookEventType,
	type AcquiringWebhookVerifiedEvent,
	type AcquiringWebhookVerifyInput,
	AcquiringWebhookVerificationError,
	assertPositiveKopecksBigInt,
	assertReceiptLinesMatchTotal,
	formatKopecksDecimalString,
	type IntegrationHealthProbeResult,
	isAcquirerFiscalizing,
	isIpInCidrList,
	isPlainRecord,
	parseDecimalStringToKopecksBigInt,
	readHeaderCaseInsensitive,
	readStringProp,
	resolveFiscalCustomerContact,
	ssrfSafeAcquiringFetch,
} from "./acquiringProviderAdapter.js";

export const YOOKASSA_DEFAULT_BASE_URL = "https://api.yookassa.ru/v3";
const logger = createApiLogger("yookassaV3Adapter");

/** Official YooKassa notification source IPv4/IPv6 CIDR allowlist */
export const YOOKASSA_OFFICIAL_WEBHOOK_CIDRS: readonly string[] = [
	"185.71.76.0/27",
	"185.71.77.0/27",
	"77.75.153.0/25",
	"77.75.156.11/32",
	"77.75.156.35/32",
	"77.75.154.128/25",
	"2a02:5180::/32",
];

export interface YookassaV3AdapterConfig {
	readonly shopId: string;
	readonly secretKey: string;
	readonly baseUrl?: string | undefined;
	readonly webhookHmacSecret?: string | undefined;
	readonly allowedWebhookCidrs?: readonly string[] | undefined;
	readonly transport?: AcquiringHttpTransportOptions | undefined;
}

/**
 * Maps canonical Hamilton VAT rate to YooKassa API v3 `vat_code` (1..12):
 * https://yookassa.ru/developers/payment-acceptance/receipts/54fz/other-services/parameters-values#vat-codes
 * 1=Without VAT (Art.149), 2=0%, 3=10%, 4=20%, 5=10/110, 6=20/120,
 * 7=5% USN, 8=7% USN, 9=5/105, 10=7/107, 11=22% (from 01.01.2026), 12=22/122 (from 01.01.2026).
 */
export function mapVatRateToYookassaVatCode(
	vatRate: AcquiringReceiptLineInput["vatRate"],
): number {
	const canonical = normalizeHamiltonVatRate(vatRate);
	switch (canonical) {
		case "none":
			return 1;
		case "vat0":
			return 2;
		case "vat10":
			return 3;
		case "vat20":
			return 4;
		case "vat10_110":
			return 5;
		case "vat20_120":
			return 6;
		case "vat5":
			return 7;
		case "vat7":
			return 8;
		case "vat5_105":
			return 9;
		case "vat7_107":
			return 10;
		case "vat22":
			return 11;
		case "vat22_122":
			return 12;
		case "vat12":
		case "vat12_112":
		default:
			throw new AcquiringGatewayError(
				"yookassa",
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				`ЮKassa (РФ) не поддерживает ставку НДС "${String(vatRate)}".`,
				400,
			);
	}
}

export function mapTaxSystemToYookassaCode(
	taxSystem: AcquiringTaxSystem,
): number {
	switch (taxSystem) {
		case "osn":
			return 1;
		case "usn_income":
			return 2;
		case "usn_income_expense":
			return 3;
		case "eshn":
			return 4;
		case "patent":
			return 5;
		default:
			return 2;
	}
}

function buildYookassaReceiptPayload(params: {
	readonly taxSystem: AcquiringTaxSystem;
	readonly currencyCode: string;
	readonly customerEmail?: string | undefined;
	readonly customerPhone?: string | undefined;
	readonly lines: readonly AcquiringReceiptLineInput[];
	readonly expectedTotalKopecks: bigint;
}): Record<string, unknown> {
	assertReceiptLinesMatchTotal(
		params.lines,
		params.expectedTotalKopecks,
		"yookassa",
	);
	const contact = resolveFiscalCustomerContact({
		providerCode: "yookassa",
		customerEmail: params.customerEmail,
		customerPhone: params.customerPhone,
	});

	return {
		customer: {
			...(contact.email ? { email: contact.email } : {}),
			...(contact.phone ? { phone: contact.phone } : {}),
		},
		tax_system_code: mapTaxSystemToYookassaCode(params.taxSystem),
		items: params.lines.map((line) => ({
			description: line.name.slice(0, 128),
			quantity: `${line.quantity.toString()}.000`,
			amount: {
				value: formatKopecksDecimalString(line.unitPriceKopecks),
				currency: params.currencyCode,
			},
			vat_code: mapVatRateToYookassaVatCode(line.vatRate),
			payment_mode:
				line.paymentMethod === "advance"
					? "advance"
					: line.paymentMethod === "prepayment"
						? "full_prepayment"
						: "full_payment",
			payment_subject: line.paymentSubject ?? "service",
			measure: "piece",
		})),
	};
}

function mapYookassaStatusToNormalized(
	rawStatus: string | undefined,
): AcquiringNormalizedPaymentStatus {
	const lower = (rawStatus ?? "").trim().toLowerCase();
	switch (lower) {
		case "succeeded":
			return "succeeded";
		case "waiting_for_capture":
			return "waiting_for_capture";
		case "canceled":
			return "canceled";
		default:
			return "pending";
	}
}

function readYookassaAmountKopecks(
	obj: Record<string, unknown>,
	fieldName: string,
): bigint | undefined {
	const amountObj = obj[fieldName];
	if (!isPlainRecord(amountObj)) return undefined;
	const valueStr = readStringProp(amountObj, "value");
	if (!valueStr) return undefined;
	try {
		return parseDecimalStringToKopecksBigInt(valueStr);
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), fieldName },
			"[yookassaV3Adapter] Malformed decimal amount field in YooKassa payload",
		);
		return undefined;
	}
}

function verifyOptionalYookassaHmac(
	rawBody: Buffer,
	headers: Readonly<Record<string, string | string[] | undefined>>,
	secret: string,
): boolean {
	if (!secret || !secret.trim()) return false;
	const signature =
		readHeaderCaseInsensitive(headers, "x-yookassa-signature") ??
		readHeaderCaseInsensitive(headers, "x-webhook-signature");
	if (!signature) return false;
	const cleaned = signature.replace(/^sha256=/i, "").trim().toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(cleaned)) return false;
	const expectedHex = crypto
		.createHmac("sha256", secret)
		.update(rawBody)
		.digest("hex");
	return timingSafeSecretEqual(cleaned, expectedHex.toLowerCase());
}

export class YookassaV3Adapter implements AcquiringProviderAdapter {
	public readonly providerCode = "yookassa" as const;
	private readonly config: YookassaV3AdapterConfig;
	private readonly baseUrl: string;
	private readonly basicAuthHeader: string;

	constructor(config: YookassaV3AdapterConfig) {
		if (!config.shopId.trim() || !config.secretKey.trim()) {
			throw new AcquiringConfigError(
				"yookassa",
				"ЮKassa не настроена: отсутствуют shopId или секретный ключ.",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl?.trim() || YOOKASSA_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
		this.basicAuthHeader = `Basic ${Buffer.from(`${config.shopId.trim()}:${config.secretKey.trim()}`, "utf8").toString("base64")}`;
	}

	private ensureUuidV7IdempotenceKey(candidate: string): string {
		const trimmed = candidate.trim();
		if (isUuidV7(trimmed)) {
			return trimmed;
		}
		return generateUuidV7();
	}

	private async requestV3(
		organizationId: string,
		method: "GET" | "POST",
		path: string,
		options: {
			readonly idempotenceKey?: string | undefined;
			readonly body?: Record<string, unknown> | undefined;
		} = {},
	): Promise<Record<string, unknown>> {
		const headers: Record<string, string> = {
			Authorization: this.basicAuthHeader,
			Accept: "application/json",
		};
		if (method === "POST") {
			headers["Content-Type"] = "application/json";
			headers["Idempotence-Key"] = this.ensureUuidV7IdempotenceKey(
				options.idempotenceKey ?? generateUuidV7(),
			);
		}

		const res = await ssrfSafeAcquiringFetch(
			"yookassa",
			`acquiring:${organizationId}:yookassa`,
			`${this.baseUrl}${path}`,
			{
				method,
				headers,
				...(options.body ? { body: JSON.stringify(options.body) } : {}),
			},
			this.config.transport,
		);

		if (!res.ok) {
			const errDesc =
				readStringProp(res.data, "description") ??
				readStringProp(res.data, "code") ??
				`Ошибка ЮKassa API HTTP ${res.status}`;
			throw new AcquiringGatewayError(
				"yookassa",
				"ACQUIRING_HTTP_ERROR",
				errDesc,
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
		const idempotenceKey = this.ensureUuidV7IdempotenceKey(
			input.idempotencyKeyUuidV7,
		);

		const body: Record<string, unknown> = {
			amount: {
				value: formatKopecksDecimalString(input.amountKopecks),
				currency: input.currencyCode,
			},
			capture: true,
			confirmation: input.preferSbpQr
				? {
						type: "qr",
					}
				: {
						type: "redirect",
						return_url: input.returnUrl,
					},
			...(input.preferSbpQr ? { payment_method_data: { type: "sbp" } } : {}),
			description: input.description.slice(0, 128),
			metadata: {
				organizationId: input.organizationId,
				patientId: input.patientId,
				orderNumber: input.orderNumber,
				fiscalizationOwner: input.fiscalizationOwner,
				...(input.invoiceId ? { invoiceId: input.invoiceId } : {}),
				...(input.metadata ?? {}),
			},
			...(transmitReceipt
				? {
						receipt: buildYookassaReceiptPayload({
							taxSystem: input.taxSystem,
							currencyCode: input.currencyCode,
							customerEmail: input.customerEmail,
							customerPhone: input.customerPhone,
							lines: input.receiptLines,
							expectedTotalKopecks: input.amountKopecks,
						}),
					}
				: {}),
		};

		const data = await this.requestV3(input.organizationId, "POST", "/payments", {
			idempotenceKey,
			body,
		});

		const providerPaymentId = readStringProp(data, "id");
		const confirmation = isPlainRecord(data.confirmation)
			? data.confirmation
			: undefined;
		const confirmationUrl = confirmation
			? readStringProp(confirmation, "confirmation_url") ??
				readStringProp(confirmation, "confirmation_data") ??
				""
			: "";
		const confirmationData = confirmation
			? readStringProp(confirmation, "confirmation_data")
			: undefined;

		if (!providerPaymentId || (!confirmationUrl && !confirmationData)) {
			throw new AcquiringGatewayError(
				"yookassa",
				"ACQUIRING_INVALID_RESPONSE",
				"ЮKassa /v3/payments не вернула id или confirmation_url.",
				502,
			);
		}

		return {
			providerCode: "yookassa",
			providerPaymentId,
			orderNumber: input.orderNumber,
			confirmationUrl: confirmationUrl || confirmationData || "",
			...(confirmationData ? { qrPayload: confirmationData, qrcId: providerPaymentId } : {}),
			...(readStringProp(data, "expires_at")
				? { expiresAtIso: readStringProp(data, "expires_at") }
				: {}),
			fiscalReceiptTransmittedToProvider: transmitReceipt,
			rawProviderStatus: readStringProp(data, "status") ?? "pending",
		};
	}

	async checkPaymentStatus(
		input: AcquiringCheckStatusInput,
	): Promise<AcquiringPaymentStatusResult> {
		const data = await this.requestV3(
			input.organizationId,
			"GET",
			`/payments/${encodeURIComponent(input.providerPaymentId)}`,
		);
		const rawStatus = readStringProp(data, "status") ?? "pending";
		const status = mapYookassaStatusToNormalized(rawStatus);
		const paidKopecks = readYookassaAmountKopecks(data, "amount");
		if (paidKopecks === undefined) {
			throw new AcquiringGatewayError(
				"yookassa",
				"ACQUIRING_INVALID_RESPONSE",
				`ЮKassa GET /v3/payments/${input.providerPaymentId} вернула статус ${rawStatus} с отсутствующей или некорректной суммой amount.value.`,
				502,
			);
		}
		const requiresAmount =
			status === "succeeded" || status === "waiting_for_capture";
		if (paidKopecks < 0n || (requiresAmount && paidKopecks === 0n)) {
			throw new AcquiringGatewayError(
				"yookassa",
				"ACQUIRING_INVALID_RESPONSE",
				`ЮKassa GET /v3/payments/${input.providerPaymentId} вернула статус ${rawStatus} с неположительной или отрицательной суммой amount.value (${paidKopecks.toString()}).`,
				502,
			);
		}
		const refundedKopecks = readYookassaAmountKopecks(data, "refunded_amount");
		const authDetails = isPlainRecord(data.authorization_details)
			? data.authorization_details
			: undefined;

		return {
			providerCode: "yookassa",
			providerPaymentId: input.providerPaymentId,
			status,
			paidKopecks,
			...(refundedKopecks !== undefined ? { refundedKopecks } : {}),
			...(readStringProp(data, "captured_at")
				? { paidAtIso: readStringProp(data, "captured_at") }
				: {}),
			...(authDetails && readStringProp(authDetails, "rrn")
				? { rrn: readStringProp(authDetails, "rrn") }
				: {}),
			...(authDetails && readStringProp(authDetails, "auth_code")
				? { authCode: readStringProp(authDetails, "auth_code") }
				: {}),
			rawStatus,
		};
	}

	async refundPayment(
		input: AcquiringRefundInput,
	): Promise<AcquiringRefundResult> {
		assertPositiveKopecksBigInt(input.refundKopecks, "refundKopecks");
		const transmitReceipt = isAcquirerFiscalizing(input.fiscalizationOwner);
		const idempotenceKey = this.ensureUuidV7IdempotenceKey(
			input.idempotencyKeyUuidV7,
		);

		const body: Record<string, unknown> = {
			payment_id: input.providerPaymentId,
			amount: {
				value: formatKopecksDecimalString(input.refundKopecks),
				currency: input.currencyCode,
			},
			description: input.reason.slice(0, 250),
			...(transmitReceipt
				? {
						receipt: buildYookassaReceiptPayload({
							taxSystem: input.taxSystem,
							currencyCode: input.currencyCode,
							customerEmail: input.customerEmail,
							customerPhone: input.customerPhone,
							lines: input.refundItems,
							expectedTotalKopecks: input.refundKopecks,
						}),
					}
				: {}),
		};

		const data = await this.requestV3(input.organizationId, "POST", "/refunds", {
			idempotenceKey,
			body,
		});
		const rawStatus = readStringProp(data, "status") ?? "pending";
		const statusLower = rawStatus.toLowerCase();

		return {
			providerCode: "yookassa",
			providerRefundId:
				readStringProp(data, "id") ?? idempotenceKey,
			status:
				statusLower === "succeeded"
					? "succeeded"
					: statusLower === "canceled"
						? "rejected"
						: "pending",
			refundKopecks: input.refundKopecks,
			fiscalReceiptTransmittedToProvider: transmitReceipt,
			message:
				statusLower === "canceled"
					? "Возврат отклонён ЮKassa."
					: "Возврат в ЮKassa зарегистрирован.",
		};
	}

	async verifyAndParseWebhook(
		input: AcquiringWebhookVerifyInput,
	): Promise<AcquiringWebhookVerifiedEvent> {
		const allowedCidrs =
			this.config.allowedWebhookCidrs && this.config.allowedWebhookCidrs.length > 0
				? this.config.allowedWebhookCidrs
				: YOOKASSA_OFFICIAL_WEBHOOK_CIDRS;

		if (input.sourceIp && !isIpInCidrList(input.sourceIp, allowedCidrs)) {
			throw new AcquiringWebhookVerificationError(
				"yookassa",
				`IP-адрес источника вебхука (${input.sourceIp}) не входит в официальный список ЮKassa.`,
				403,
				"ACQUIRING_WEBHOOK_IP_FORBIDDEN",
			);
		}

		if (this.config.webhookHmacSecret !== undefined) {
			const hmacOk = verifyOptionalYookassaHmac(
				input.rawBodyBuffer,
				input.headers,
				this.config.webhookHmacSecret,
			);
			if (!hmacOk) {
				throw new AcquiringWebhookVerificationError(
					"yookassa",
					"Неверная HMAC-подпись уведомления ЮKassa.",
					401,
				);
			}
		}

		const eventStr = readStringProp(input.parsedBody, "event") ?? "";
		const objectRecord = isPlainRecord(input.parsedBody.object)
			? input.parsedBody.object
			: undefined;
		if (!eventStr || !objectRecord) {
			throw new AcquiringWebhookVerificationError(
				"yookassa",
				"Некорректный формат уведомления ЮKassa: отсутствуют event или object.",
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		const isRefundEvent = eventStr === "refund.succeeded";
		const objectId = readStringProp(objectRecord, "id");
		const targetPaymentId = isRefundEvent
			? readStringProp(objectRecord, "payment_id")
			: objectId;

		if (!targetPaymentId) {
			throw new AcquiringWebhookVerificationError(
				"yookassa",
				"В уведомлении ЮKassa отсутствует идентификатор платежа.",
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		const orgForCircuit = input.expectedOrganizationId ?? "webhook";
		let remotePayment: Record<string, unknown>;
		try {
			remotePayment = await this.requestV3(
				orgForCircuit,
				"GET",
				`/payments/${encodeURIComponent(targetPaymentId)}`,
			);
		} catch (err: unknown) {
			throw new AcquiringWebhookVerificationError(
				"yookassa",
				`Обратная сверка платежа ЮKassa GET /v3/payments/${targetPaymentId} отклонена: ${err instanceof Error ? err.message : String(err)}`,
				401,
				"ACQUIRING_WEBHOOK_VERIFICATION_FAILED",
			);
		}

		const remoteMetadata = isPlainRecord(remotePayment.metadata)
			? remotePayment.metadata
			: undefined;
		const remoteOrgId = remoteMetadata
			? readStringProp(remoteMetadata, "organizationId")
			: undefined;
		if (
			input.expectedOrganizationId &&
			remoteOrgId &&
			remoteOrgId !== input.expectedOrganizationId
		) {
			throw new AcquiringWebhookVerificationError(
				"yookassa",
				"Платеж ЮKassa принадлежит другой организации.",
				403,
			);
		}

		const remoteAmountKop = readYookassaAmountKopecks(remotePayment, "amount");
		const webhookAmountKop = readYookassaAmountKopecks(objectRecord, "amount");
		if (!remoteAmountKop || remoteAmountKop <= 0n) {
			throw new AcquiringWebhookVerificationError(
				"yookassa",
				"ЮKassa вернула некорректную сумму платежа при обратной сверке.",
				401,
				"ACQUIRING_AMOUNT_MISMATCH",
			);
		}
		if (!isRefundEvent && webhookAmountKop !== undefined && webhookAmountKop !== remoteAmountKop) {
			throw new AcquiringWebhookVerificationError(
				"yookassa",
				"Сумма в вебхуке ЮKassa не совпадает с подтверждённой суммой на сервере ЮKassa.",
				401,
				"ACQUIRING_AMOUNT_MISMATCH",
			);
		}

		const remoteStatus = (readStringProp(remotePayment, "status") ?? "").toLowerCase();
		let mappedEvent: AcquiringWebhookEventType;
		let refundedKopecks: bigint | undefined;

		if (isRefundEvent) {
			if (!objectId) {
				throw new AcquiringWebhookVerificationError(
					"yookassa",
					"Отсутствует refund id в уведомлении ЮKassa.",
					401,
				);
			}
			let remoteRefund: Record<string, unknown>;
			try {
				remoteRefund = await this.requestV3(
					orgForCircuit,
					"GET",
					`/refunds/${encodeURIComponent(objectId)}`,
				);
			} catch (err: unknown) {
				throw new AcquiringWebhookVerificationError(
					"yookassa",
					`Обратная сверка возврата ЮKassa GET /v3/refunds/${objectId} не пройдена: ${err instanceof Error ? err.message : String(err)}`,
					401,
					"ACQUIRING_WEBHOOK_VERIFICATION_FAILED",
				);
			}
			const refundStatus = (readStringProp(remoteRefund, "status") ?? "").toLowerCase();
			if (refundStatus !== "succeeded") {
				throw new AcquiringWebhookVerificationError(
					"yookassa",
					`Статус возврата на сервере ЮKassa (${refundStatus}) не подтверждает refund.succeeded.`,
					401,
					"ACQUIRING_WEBHOOK_VERIFICATION_FAILED",
				);
			}
			const verifiedRefundKop = readYookassaAmountKopecks(remoteRefund, "amount");
			if (verifiedRefundKop === undefined || verifiedRefundKop <= 0n) {
				throw new AcquiringWebhookVerificationError(
					"yookassa",
					"Отсутствует или некорректна сумма возврата в ЮKassa.",
					401,
					"ACQUIRING_AMOUNT_MISMATCH",
				);
			}
			refundedKopecks = verifiedRefundKop;
			mappedEvent =
				verifiedRefundKop < remoteAmountKop ? "partial_refunded" : "refunded";
		} else if (eventStr === "payment.succeeded") {
			if (remoteStatus !== "succeeded") {
				throw new AcquiringWebhookVerificationError(
					"yookassa",
					`Поддельный или устаревший вебхук: ЮKassa подтвердила статус "${remoteStatus}" вместо "succeeded".`,
					401,
					"ACQUIRING_WEBHOOK_VERIFICATION_FAILED",
				);
			}
			mappedEvent = "succeeded";
		} else if (eventStr === "payment.waiting_for_capture") {
			if (remoteStatus !== "waiting_for_capture") {
				throw new AcquiringWebhookVerificationError(
					"yookassa",
					`Статус на сервере ЮKassa (${remoteStatus}) не соответствует waiting_for_capture.`,
					401,
					"ACQUIRING_WEBHOOK_VERIFICATION_FAILED",
				);
			}
			mappedEvent = "waiting_for_capture";
		} else if (eventStr === "payment.canceled") {
			if (remoteStatus !== "canceled") {
				throw new AcquiringWebhookVerificationError(
					"yookassa",
					`Статус на сервере ЮKassa (${remoteStatus}) не соответствует canceled.`,
					401,
					"ACQUIRING_WEBHOOK_VERIFICATION_FAILED",
				);
			}
			mappedEvent = "canceled";
		} else {
			throw new AcquiringWebhookVerificationError(
				"yookassa",
				`Неизвестное событие ЮKassa: ${eventStr}.`,
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		const authDetails = isPlainRecord(remotePayment.authorization_details)
			? remotePayment.authorization_details
			: undefined;
		const rrn = authDetails ? readStringProp(authDetails, "rrn") : undefined;
		const authCode = authDetails ? readStringProp(authDetails, "auth_code") : undefined;

		return {
			providerCode: "yookassa",
			providerPaymentId: targetPaymentId,
			...(isRefundEvent && objectId ? { providerRefundId: objectId } : {}),
			...(remoteMetadata && readStringProp(remoteMetadata, "orderNumber")
				? { orderNumber: readStringProp(remoteMetadata, "orderNumber") }
				: {}),
			eventType: mappedEvent,
			amountKopecks: remoteAmountKop,
			...(refundedKopecks !== undefined ? { refundedKopecks } : {}),
			...(remoteOrgId ? { organizationId: remoteOrgId } : {}),
			...(rrn ? { rrn } : {}),
			...(authCode ? { authCode } : {}),
			occurredAtIso:
				readStringProp(remotePayment, "captured_at") ??
				readStringProp(remotePayment, "created_at") ??
				new Date().toISOString(),
			rawStatus: remoteStatus,
		};
	}

	async healthProbe(): Promise<IntegrationHealthProbeResult> {
		const startedAt = Date.now();
		try {
			await this.requestV3("probe", "GET", "/me");
			return {
				ok: true,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Связь с ЮKassa работает",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Не удалось подключиться к API ЮKassa",
				errorCode:
					err instanceof AcquiringGatewayError ? err.code : "ACQUIRING_HTTP_ERROR",
			};
		}
	}
}
