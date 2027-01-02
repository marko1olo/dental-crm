/**
 * stripeAdapter.ts — Global Stripe Checkout / PaymentIntent Acquiring Adapter (W52 / H-26).
 *
 * Implements:
 * - POST /v1/checkout/sessions & /v1/payment_intents with integer BigInt minor units & Idempotency-Key
 * - GET /v1/checkout/sessions/{id} or /v1/payment_intents/{id}
 * - POST /v1/refunds
 * - `Stripe-Signature` (`t=...,v1=...`) HMAC-SHA256 verification via `crypto.timingSafeEqual` + timestamp skew <= 300s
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
	type IntegrationHealthProbeResult,
	isPlainRecord,
	readBigIntProp,
	readHeaderCaseInsensitive,
	readStringProp,
	ssrfSafeAcquiringFetch,
} from "./acquiringProviderAdapter.js";

export const STRIPE_DEFAULT_BASE_URL = "https://api.stripe.com/v1";
export const STRIPE_DEFAULT_TOLERANCE_SECONDS = 300;

export interface StripeAdapterConfig {
	readonly secretKey: string;
	readonly webhookSigningSecret: string;
	readonly organizationId?: string | undefined;
	readonly circuitKey?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly integrationMode?: "checkout_session" | "payment_intent" | undefined;
	readonly webhookToleranceSeconds?: number | undefined;
	readonly nowSeconds?: (() => number) | undefined;
	readonly transport?: AcquiringHttpTransportOptions | undefined;
}

export function computeStripeSignatureHeader(
	rawBody: Buffer | string,
	webhookSecret: string,
	timestampSec: number,
): string {
	const payloadStr = Buffer.isBuffer(rawBody)
		? rawBody.toString("utf8")
		: rawBody;
	const signedPayload = `${timestampSec}.${payloadStr}`;
	const sigHex = crypto
		.createHmac("sha256", webhookSecret)
		.update(signedPayload, "utf8")
		.digest("hex");
	return `t=${timestampSec},v1=${sigHex}`;
}

export function verifyStripeWebhookSignature(params: {
	readonly rawBodyBuffer: Buffer;
	readonly signatureHeader: string | undefined;
	readonly webhookSecret: string;
	readonly toleranceSeconds?: number | undefined;
	readonly nowSeconds?: number | undefined;
}): { readonly ok: true; readonly timestampSec: number } | { readonly ok: false; readonly reason: string } {
	if (!params.webhookSecret || !params.webhookSecret.trim()) {
		return { ok: false, reason: "Не настроен секрет подписи Stripe." };
	}
	const headerVal = params.signatureHeader?.trim();
	if (!headerVal) {
		return { ok: false, reason: "Отсутствует заголовок Stripe-Signature." };
	}

	let parsedTimestamp: number | null = null;
	const v1Signatures: string[] = [];
	for (const part of headerVal.split(",")) {
		const eqIdx = part.indexOf("=");
		if (eqIdx === -1) continue;
		const key = part.slice(0, eqIdx).trim();
		const value = part.slice(eqIdx + 1).trim();
		if (key === "t") {
			if (/^\d+$/.test(value)) {
				const num = Number.parseInt(value, 10);
				if (Number.isSafeInteger(num) && num > 0) {
					parsedTimestamp = num;
				}
			}
		} else if (key === "v1" && /^[0-9a-f]{64}$/i.test(value)) {
			v1Signatures.push(value.toLowerCase());
		}
	}

	if (parsedTimestamp === null || v1Signatures.length === 0) {
		return { ok: false, reason: "Некорректный формат заголовка Stripe-Signature." };
	}

	const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
	const tolerance = params.toleranceSeconds ?? STRIPE_DEFAULT_TOLERANCE_SECONDS;
	if (Math.abs(nowSec - parsedTimestamp) > tolerance) {
		return {
			ok: false,
			reason: "Подпись Stripe-Signature устарела (превышен допуск по времени).",
		};
	}

	const signedPayload = `${parsedTimestamp}.${params.rawBodyBuffer.toString("utf8")}`;
	const expectedHex = crypto
		.createHmac("sha256", params.webhookSecret)
		.update(signedPayload, "utf8")
		.digest("hex")
		.toLowerCase();

	for (const candidateHex of v1Signatures) {
		if (timingSafeSecretEqual(candidateHex, expectedHex)) {
			return { ok: true, timestampSec: parsedTimestamp };
		}
	}

	return { ok: false, reason: "Неверная HMAC-SHA256 подпись Stripe-Signature." };
}

function mapStripeStatusToNormalized(
	rawStatus: string | undefined,
): AcquiringNormalizedPaymentStatus {
	const lower = (rawStatus ?? "").trim().toLowerCase();
	switch (lower) {
		case "succeeded":
		case "complete":
		case "paid":
			return "succeeded";
		case "requires_capture":
			return "waiting_for_capture";
		case "canceled":
		case "expired":
			return "canceled";
		case "refunded":
			return "refunded";
		default:
			return "pending";
	}
}

export class StripeAdapter implements AcquiringProviderAdapter {
	public readonly providerCode = "stripe" as const;
	private readonly config: StripeAdapterConfig;
	private readonly baseUrl: string;

	constructor(config: StripeAdapterConfig) {
		if (!config.secretKey.trim() || !config.webhookSigningSecret.trim()) {
			throw new AcquiringConfigError(
				"stripe",
				"Stripe не настроен: отсутствуют secretKey или webhookSigningSecret.",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl?.trim() || STRIPE_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	private async requestStripe(
		organizationId: string,
		method: "GET" | "POST",
		path: string,
		options: {
			readonly idempotencyKey?: string | undefined;
			readonly formParams?: URLSearchParams | undefined;
		} = {},
	): Promise<Record<string, unknown>> {
		const headers: Record<string, string> = {
			Authorization: `Bearer ${this.config.secretKey.trim()}`,
			Accept: "application/json",
		};
		if (method === "POST") {
			headers["Content-Type"] = "application/x-www-form-urlencoded";
			if (options.idempotencyKey) {
				headers["Idempotency-Key"] = options.idempotencyKey;
			}
		}

		const res = await ssrfSafeAcquiringFetch(
			"stripe",
			this.config.circuitKey?.trim() || `acquiring:${organizationId}:stripe`,
			`${this.baseUrl}${path}`,
			{
				method,
				headers,
				...(options.formParams ? { body: options.formParams.toString() } : {}),
			},
			this.config.transport,
		);

		if (!res.ok) {
			const errorObj = isPlainRecord(res.data.error) ? res.data.error : undefined;
			const errMsg =
				(errorObj ? readStringProp(errorObj, "message") : undefined) ??
				`Ошибка Stripe API HTTP ${res.status}`;
			throw new AcquiringGatewayError(
				"stripe",
				"ACQUIRING_HTTP_ERROR",
				errMsg,
				res.status >= 400 && res.status < 500 ? res.status : 502,
			);
		}

		return res.data;
	}

	async createPaymentLink(
		input: AcquiringCreateOrderInput,
	): Promise<AcquiringCreateOrderResult> {
		assertPositiveKopecksBigInt(input.amountKopecks, "amountKopecks");
		const currency = input.currencyCode.toLowerCase();
		const mode = this.config.integrationMode ?? "checkout_session";

		if (mode === "payment_intent") {
			const params = new URLSearchParams();
			params.set("amount", input.amountKopecks.toString());
			params.set("currency", currency);
			params.set("description", input.description.slice(0, 200));
			params.set("metadata[organizationId]", input.organizationId);
			params.set("metadata[patientId]", input.patientId);
			params.set("metadata[orderNumber]", input.orderNumber);
			if (input.invoiceId) {
				params.set("metadata[invoiceId]", input.invoiceId);
			}
			params.set("automatic_payment_methods[enabled]", "true");

			const data = await this.requestStripe(
				input.organizationId,
				"POST",
				"/payment_intents",
				{
					idempotencyKey: input.idempotencyKeyUuidV7,
					formParams: params,
				},
			);
			const id = readStringProp(data, "id");
			const clientSecret = readStringProp(data, "client_secret");
			if (!id) {
				throw new AcquiringGatewayError(
					"stripe",
					"ACQUIRING_INVALID_RESPONSE",
					"Stripe /v1/payment_intents не вернул id.",
					502,
				);
			}
			return {
				providerCode: "stripe",
				providerPaymentId: id,
				orderNumber: input.orderNumber,
				confirmationUrl:
					clientSecret
						? `https://checkout.stripe.com/c/pay/${encodeURIComponent(id)}#${encodeURIComponent(clientSecret)}`
						: `https://checkout.stripe.com/c/pay/${encodeURIComponent(id)}`,
				fiscalReceiptTransmittedToProvider: false,
				rawProviderStatus: readStringProp(data, "status") ?? "requires_payment_method",
			};
		}

		const params = new URLSearchParams();
		params.set("mode", "payment");
		params.set("success_url", input.returnUrl);
		params.set("cancel_url", input.failUrl ?? input.returnUrl);
		params.set("line_items[0][price_data][currency]", currency);
		params.set(
			"line_items[0][price_data][unit_amount]",
			input.amountKopecks.toString(),
		);
		params.set(
			"line_items[0][price_data][product_data][name]",
			input.description.slice(0, 180),
		);
		params.set("line_items[0][quantity]", "1");
		params.set("client_reference_id", input.orderNumber);
		params.set("metadata[organizationId]", input.organizationId);
		params.set("metadata[patientId]", input.patientId);
		params.set("metadata[orderNumber]", input.orderNumber);
		if (input.invoiceId) {
			params.set("metadata[invoiceId]", input.invoiceId);
		}
		if (input.customerEmail) {
			params.set("customer_email", input.customerEmail);
		}

		const data = await this.requestStripe(
			input.organizationId,
			"POST",
			"/checkout/sessions",
			{
				idempotencyKey: input.idempotencyKeyUuidV7,
				formParams: params,
			},
		);

		const id = readStringProp(data, "id");
		const url = readStringProp(data, "url");
		if (!id || !url) {
			throw new AcquiringGatewayError(
				"stripe",
				"ACQUIRING_INVALID_RESPONSE",
				"Stripe /v1/checkout/sessions не вернул id или url.",
				502,
			);
		}

		return {
			providerCode: "stripe",
			providerPaymentId: id,
			orderNumber: input.orderNumber,
			confirmationUrl: url,
			fiscalReceiptTransmittedToProvider: false,
			rawProviderStatus: readStringProp(data, "status") ?? "open",
		};
	}

	async checkPaymentStatus(
		input: AcquiringCheckStatusInput,
	): Promise<AcquiringPaymentStatusResult> {
		const isSession = input.providerPaymentId.startsWith("cs_");
		const endpoint = isSession
			? `/checkout/sessions/${encodeURIComponent(input.providerPaymentId)}`
			: `/payment_intents/${encodeURIComponent(input.providerPaymentId)}`;
		const data = await this.requestStripe(input.organizationId, "GET", endpoint);

		const rawStatus =
			readStringProp(data, "payment_status") ??
			readStringProp(data, "status");
		if (!rawStatus) {
			throw new AcquiringGatewayError(
				"stripe",
				"ACQUIRING_INVALID_RESPONSE",
				`Stripe GET ${endpoint} не вернул status/payment_status.`,
				502,
			);
		}
		const status = mapStripeStatusToNormalized(rawStatus);
		// Stripe spec: Checkout Session uses `amount_total`; PaymentIntent holds authorized funds in
		// `amount` while `amount_received` stays 0 during `requires_capture` and becomes collected amount on `succeeded`.
		const hasAmountReceived =
			Object.prototype.hasOwnProperty.call(data, "amount_received") &&
			data.amount_received !== undefined;
		const parsedAmountKop = isSession
			? readBigIntProp(data, "amount_total")
			: status === "waiting_for_capture"
				? readBigIntProp(data, "amount")
				: hasAmountReceived
					? readBigIntProp(data, "amount_received")
					: readBigIntProp(data, "amount");
		if (parsedAmountKop === undefined) {
			throw new AcquiringGatewayError(
				"stripe",
				"ACQUIRING_INVALID_RESPONSE",
				`Stripe GET ${endpoint} вернул статус ${rawStatus} с отсутствующей или некорректной суммой.`,
				502,
			);
		}
		const requiresAmount =
			status === "succeeded" ||
			status === "waiting_for_capture" ||
			status === "refunded" ||
			status === "partial_refunded";
		if (parsedAmountKop < 0n || (requiresAmount && parsedAmountKop === 0n)) {
			throw new AcquiringGatewayError(
				"stripe",
				"ACQUIRING_INVALID_RESPONSE",
				`Stripe GET ${endpoint} вернул статус ${rawStatus} с неположительной или отрицательной суммой (${parsedAmountKop.toString()}).`,
				502,
			);
		}

		return {
			providerCode: "stripe",
			providerPaymentId: input.providerPaymentId,
			status,
			paidKopecks: parsedAmountKop,
			rawStatus,
		};
	}

	async refundPayment(
		input: AcquiringRefundInput,
	): Promise<AcquiringRefundResult> {
		assertPositiveKopecksBigInt(input.refundKopecks, "refundKopecks");
		const params = new URLSearchParams();
		if (input.providerPaymentId.startsWith("ch_")) {
			params.set("charge", input.providerPaymentId);
		} else {
			params.set("payment_intent", input.providerPaymentId);
		}
		params.set("amount", input.refundKopecks.toString());
		params.set("reason", "requested_by_customer");
		params.set("metadata[reason]", input.reason.slice(0, 200));

		const data = await this.requestStripe(
			input.organizationId,
			"POST",
			"/refunds",
			{
				idempotencyKey: input.idempotencyKeyUuidV7,
				formParams: params,
			},
		);

		const rawStatus = (readStringProp(data, "status") ?? "pending").toLowerCase();
		return {
			providerCode: "stripe",
			providerRefundId:
				readStringProp(data, "id") ?? input.idempotencyKeyUuidV7,
			status:
				rawStatus === "succeeded"
					? "succeeded"
					: rawStatus === "failed" || rawStatus === "canceled"
						? "rejected"
						: "pending",
			refundKopecks: input.refundKopecks,
			fiscalReceiptTransmittedToProvider: false,
			message:
				rawStatus === "failed"
					? "Возврат отклонён Stripe."
					: "Возврат в Stripe зарегистрирован.",
		};
	}

	async verifyAndParseWebhook(
		input: AcquiringWebhookVerifyInput,
	): Promise<AcquiringWebhookVerifiedEvent> {
		const sigHeader = readHeaderCaseInsensitive(
			input.headers,
			"stripe-signature",
		);
		const sigCheck = verifyStripeWebhookSignature({
			rawBodyBuffer: input.rawBodyBuffer,
			signatureHeader: sigHeader,
			webhookSecret: this.config.webhookSigningSecret,
			toleranceSeconds: this.config.webhookToleranceSeconds,
			nowSeconds: this.config.nowSeconds?.(),
		});
		if (!sigCheck.ok) {
			throw new AcquiringWebhookVerificationError(
				"stripe",
				sigCheck.reason,
				401,
			);
		}

		const eventTypeStr = readStringProp(input.parsedBody, "type") ?? "";
		const dataObj = isPlainRecord(input.parsedBody.data)
			? input.parsedBody.data
			: undefined;
		const obj =
			dataObj && isPlainRecord(dataObj.object) ? dataObj.object : undefined;

		if (!eventTypeStr || !obj) {
			throw new AcquiringWebhookVerificationError(
				"stripe",
				"Некорректный формат события Stripe webhook.",
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		const metadata = isPlainRecord(obj.metadata) ? obj.metadata : undefined;
		const payloadOrgId = metadata
			? readStringProp(metadata, "organizationId")
			: undefined;
		if (
			input.expectedOrganizationId &&
			payloadOrgId &&
			payloadOrgId !== input.expectedOrganizationId
		) {
			throw new AcquiringWebhookVerificationError(
				"stripe",
				"Событие Stripe принадлежит другой организации.",
				403,
			);
		}

		const objId = readStringProp(obj, "id") ?? "";
		const paymentIntentRef = readStringProp(obj, "payment_intent");
		const providerPaymentId =
			eventTypeStr === "charge.refunded"
				? paymentIntentRef ?? objId
				: objId || paymentIntentRef || "";

		if (!providerPaymentId) {
			throw new AcquiringWebhookVerificationError(
				"stripe",
				"В уведомлении Stripe отсутствует идентификатор платежа.",
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		let eventType: AcquiringWebhookEventType;
		if (eventTypeStr === "checkout.session.completed") {
			const paymentStatus = readStringProp(obj, "payment_status")?.toLowerCase();
			if (
				paymentStatus &&
				paymentStatus !== "paid" &&
				paymentStatus !== "no_payment_required"
			) {
				eventType = "waiting_for_capture";
			} else {
				eventType = "succeeded";
			}
		} else if (eventTypeStr === "payment_intent.succeeded") {
			eventType = "succeeded";
		} else if (eventTypeStr === "charge.refunded") {
			eventType = "refunded";
		} else if (
			eventTypeStr === "payment_intent.payment_failed" ||
			eventTypeStr === "payment_intent.canceled" ||
			eventTypeStr === "checkout.session.expired"
		) {
			eventType = "canceled";
		} else {
			throw new AcquiringWebhookVerificationError(
				"stripe",
				`Неподдерживаемый тип события Stripe: ${eventTypeStr}.`,
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		const hasAmountReceived =
			Object.prototype.hasOwnProperty.call(obj, "amount_received") &&
			obj.amount_received !== undefined;
		const parsedAmountKop = eventTypeStr.startsWith("checkout.session.")
			? readBigIntProp(obj, "amount_total")
			: eventTypeStr === "payment_intent.succeeded" && hasAmountReceived
				? readBigIntProp(obj, "amount_received")
				: readBigIntProp(obj, "amount");
		if (parsedAmountKop === undefined || parsedAmountKop <= 0n) {
			throw new AcquiringWebhookVerificationError(
				"stripe",
				"Некорректная сумма платежа в уведомлении Stripe.",
				401,
				"ACQUIRING_AMOUNT_MISMATCH",
			);
		}
		const amountKop = parsedAmountKop;

		const hasAmountRefunded =
			Object.prototype.hasOwnProperty.call(obj, "amount_refunded") &&
			obj.amount_refunded !== undefined;
		const refundedKop = hasAmountRefunded
			? readBigIntProp(obj, "amount_refunded")
			: undefined;
		if (eventTypeStr === "charge.refunded") {
			if (hasAmountRefunded && (refundedKop === undefined || refundedKop <= 0n)) {
				throw new AcquiringWebhookVerificationError(
					"stripe",
					"Некорректная сумма возврата в уведомлении Stripe.",
					401,
					"ACQUIRING_AMOUNT_MISMATCH",
				);
			}
			const effRefund = refundedKop ?? amountKop;
			if (effRefund > amountKop) {
				throw new AcquiringWebhookVerificationError(
					"stripe",
					"Сумма возврата превышает сумму платежа в уведомлении Stripe.",
					401,
					"ACQUIRING_AMOUNT_MISMATCH",
				);
			}
			eventType = effRefund < amountKop ? "partial_refunded" : "refunded";
		}

		const providerRefundId =
			eventType === "refunded" || eventType === "partial_refunded"
				? readStringProp(input.parsedBody, "id")
				: undefined;

		return {
			providerCode: "stripe",
			providerPaymentId,
			...(providerRefundId ? { providerRefundId } : {}),
			...(metadata && readStringProp(metadata, "orderNumber")
				? { orderNumber: readStringProp(metadata, "orderNumber") }
				: {}),
			eventType,
			amountKopecks: amountKop,
			...(eventType === "refunded" || eventType === "partial_refunded"
				? { refundedKopecks: refundedKop ?? amountKop }
				: {}),
			...(payloadOrgId ? { organizationId: payloadOrgId } : {}),
			occurredAtIso: new Date(sigCheck.timestampSec * 1000).toISOString(),
			rawStatus: eventTypeStr,
		};
	}

	async healthProbe(organizationId?: string): Promise<IntegrationHealthProbeResult> {
		const startedAt = Date.now();
		const orgScope = organizationId?.trim() || this.config.organizationId?.trim() || "default";
		try {
			await this.requestStripe(`probe:${orgScope}`, "GET", "/balance");
			return {
				ok: true,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Связь со Stripe работает",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Не удалось подключиться к Stripe API",
				errorCode:
					err instanceof AcquiringGatewayError ? err.code : "ACQUIRING_HTTP_ERROR",
			};
		}
	}
}
