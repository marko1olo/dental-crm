/**
 * tbankEacqAdapter.ts — T-Bank EACQ v2 Acquiring Adapter (W49A / H-21).
 *
 * Implements:
 * - POST /v2/Init (with strict FFD 1.2 Receipt only when fiscalizationOwner === "acquirer_cloud_kkt")
 * - POST /v2/GetQr (SBP QR payload)
 * - POST /v2/GetState (payment status lookup)
 * - POST /v2/Cancel (full or partial refund with fiscalizationOwner guard)
 * - SHA-256 Token signing & constant-time webhook verification (top-level scalars + Password, excluding Receipt/DATA/Token)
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
	readStringProp,
	resolveFiscalCustomerContact,
	safeBigIntToNumber,
	ssrfSafeAcquiringFetch,
} from "./acquiringProviderAdapter.js";

export const TBANK_DEFAULT_BASE_URL = "https://securepay.tinkoff.ru/v2";

export interface TbankEacqAdapterConfig {
	readonly terminalKey: string;
	readonly password: string;
	readonly organizationId?: string | undefined;
	readonly circuitKey?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly transport?: AcquiringHttpTransportOptions | undefined;
}

/**
 * Computes T-Bank EACQ v2 SHA-256 Token:
 * - Collects ONLY root scalar fields (string | number | boolean) excluding `Token` and `Password`
 * - Ignores nested objects/arrays (`Receipt`, `DATA`, etc.)
 * - Merges `{ Password: password }`, sorts keys lexicographically, concatenates values, hashes with SHA-256 hex
 */
export function computeTbankToken(
	payload: Readonly<Record<string, unknown>>,
	password: string,
): string {
	const scalarMap = new Map<string, string>();
	for (const [key, value] of Object.entries(payload)) {
		if (key === "Token" || key === "Password") continue;
		if (value === undefined || value === null) continue;
		if (
			typeof value === "string" ||
			typeof value === "number" ||
			typeof value === "boolean"
		) {
			scalarMap.set(key, String(value));
		}
	}
	scalarMap.set("Password", password);

	const sortedKeys = Array.from(scalarMap.keys()).sort();
	const concatenated = sortedKeys
		.map((k) => scalarMap.get(k) ?? "")
		.join("");

	return crypto.createHash("sha256").update(concatenated, "utf8").digest("hex");
}

/**
 * Constant-time verification of T-Bank EACQ v2 webhook `Token` using `crypto.timingSafeEqual`.
 */
export function verifyTbankWebhookToken(
	payload: Readonly<Record<string, unknown>>,
	password: string,
	providedTokenOverride?: string | undefined,
): boolean {
	if (!password || !password.trim()) return false;
	const rawToken =
		providedTokenOverride?.trim() ||
		(typeof payload.Token === "string" ? payload.Token.trim() : "");
	if (!/^[0-9a-f]{64}$/i.test(rawToken)) {
		return false;
	}
	const expectedHex = computeTbankToken(payload, password);
	return timingSafeSecretEqual(rawToken.toLowerCase(), expectedHex.toLowerCase());
}

export function mapTaxSystemToTbankTaxation(taxSystem: AcquiringTaxSystem): string {
	switch (taxSystem) {
		case "osn":
			return "osn";
		case "usn_income_expense":
			return "usn_income_outcome";
		case "eshn":
			return "esn";
		case "patent":
			return "patent";
		case "usn_income":
		default:
			return "usn_income";
	}
}

const TBANK_VAT_TABLE: AcquiringVatRateTable<string> = {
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

export const mapVatRateToTbankTax = createRfAcquiringVatMapper(
	"tbank",
	"Т-Банк (РФ)",
	TBANK_VAT_TABLE,
);

function mapTbankPaymentMethod(
	method: AcquiringReceiptLineInput["paymentMethod"],
): string {
	switch (method) {
		case "advance":
			return "advance";
		case "prepayment":
			return "prepayment";
		case "full_payment":
		default:
			return "full_payment";
	}
}

function mapTbankPaymentObject(
	subject: AcquiringReceiptLineInput["paymentSubject"],
): string {
	switch (subject) {
		case "commodity":
			return "commodity";
		case "job":
			return "job";
		case "payment":
			return "payment";
		case "service":
		default:
			return "service";
	}
}

export function buildTbankFfd12Receipt(params: {
	readonly taxSystem: AcquiringTaxSystem;
	readonly customerEmail?: string | undefined;
	readonly customerPhone?: string | undefined;
	readonly lines: readonly AcquiringReceiptLineInput[];
	readonly expectedTotalKopecks: bigint;
}): Record<string, unknown> {
	assertReceiptLinesMatchTotal(
		params.lines,
		params.expectedTotalKopecks,
		"tbank",
	);
	const contact = resolveFiscalCustomerContact({
		providerCode: "tbank",
		customerEmail: params.customerEmail,
		customerPhone: params.customerPhone,
	});

	const items = params.lines.map((line) => ({
		Name: line.name.slice(0, 128),
		Price: safeBigIntToNumber(line.unitPriceKopecks, "Receipt.Items[].Price"),
		Quantity: safeBigIntToNumber(line.quantity, "Receipt.Items[].Quantity"),
		Amount: safeBigIntToNumber(line.netKopecks, "Receipt.Items[].Amount"),
		Tax: mapVatRateToTbankTax(line.vatRate),
		PaymentMethod: mapTbankPaymentMethod(line.paymentMethod),
		PaymentObject: mapTbankPaymentObject(line.paymentSubject),
		MeasurementUnit: "шт",
	}));

	return {
		FfdVersion: "1.2",
		Taxation: mapTaxSystemToTbankTaxation(params.taxSystem),
		...(contact.email ? { Email: contact.email } : {}),
		...(contact.phone ? { Phone: contact.phone } : {}),
		Items: items,
	};
}

function mapTbankStatusToNormalized(
	rawStatus: string | undefined,
): AcquiringNormalizedPaymentStatus {
	const upper = (rawStatus ?? "").trim().toUpperCase();
	switch (upper) {
		case "CONFIRMED":
			return "succeeded";
		case "AUTHORIZED":
		case "CONFIRMING":
			return "waiting_for_capture";
		case "REFUNDED":
			return "refunded";
		case "PARTIAL_REFUNDED":
			return "partial_refunded";
		case "REVERSED":
		case "CANCELED":
		case "REJECTED":
		case "DEADLINE_EXPIRED":
			return "canceled";
		default:
			return "pending";
	}
}

function mapTbankStatusToWebhookEvent(
	rawStatus: string | undefined,
): AcquiringWebhookEventType | null {
	const upper = (rawStatus ?? "").trim().toUpperCase();
	switch (upper) {
		case "CONFIRMED":
			return "succeeded";
		case "AUTHORIZED":
			return "waiting_for_capture";
		case "REFUNDED":
			return "refunded";
		case "PARTIAL_REFUNDED":
			return "partial_refunded";
		case "REVERSED":
		case "CANCELED":
		case "REJECTED":
		case "DEADLINE_EXPIRED":
			return "canceled";
		default:
			return null;
	}
}

export class TbankEacqAdapter implements AcquiringProviderAdapter {
	public readonly providerCode = "tbank" as const;
	private readonly config: TbankEacqAdapterConfig;
	private readonly baseUrl: string;

	constructor(config: TbankEacqAdapterConfig) {
		if (!config.terminalKey.trim() || !config.password.trim()) {
			throw new AcquiringConfigError(
				"tbank",
				"Т-Банк эквайринг не настроен: отсутствуют TerminalKey или Password терминала.",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl?.trim() || TBANK_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	private async postEacq(
		organizationId: string,
		endpoint: string,
		payloadWithoutToken: Record<string, unknown>,
	): Promise<Record<string, unknown>> {
		const token = computeTbankToken(
			payloadWithoutToken,
			this.config.password,
		);
		const bodyObj = {
			...payloadWithoutToken,
			Token: token,
		};

		const res = await ssrfSafeAcquiringFetch(
			"tbank",
			this.config.circuitKey?.trim() || `acquiring:${organizationId}:tbank`,
			`${this.baseUrl}${endpoint}`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
				},
				body: JSON.stringify(bodyObj),
			},
			this.config.transport,
		);

		if (!res.ok || res.data.Success === false) {
			const errCode = readStringProp(res.data, "ErrorCode") ?? String(res.status);
			const errMessage =
				readStringProp(res.data, "Message") ??
				readStringProp(res.data, "Details") ??
				`Ошибка шлюза Т-Банк (${errCode})`;
			throw new AcquiringGatewayError(
				"tbank",
				"ACQUIRING_HTTP_ERROR",
				errMessage,
				res.status >= 400 && res.status < 500 ? res.status : 502,
			);
		}

		return res.data;
	}

	async createPaymentLink(
		input: AcquiringCreateOrderInput,
	): Promise<AcquiringCreateOrderResult> {
		assertPositiveKopecksBigInt(input.amountKopecks, "amountKopecks");
		const amountKopNum = safeBigIntToNumber(input.amountKopecks, "Amount");
		const transmitReceipt = isAcquirerFiscalizing(input.fiscalizationOwner);

		const initPayload: Record<string, unknown> = {
			TerminalKey: this.config.terminalKey,
			Amount: amountKopNum,
			OrderId: input.orderNumber.slice(0, 50),
			Description: input.description.slice(0, 140),
			PayType: "O",
			SuccessURL: input.returnUrl,
			...(input.failUrl ? { FailURL: input.failUrl } : {}),
			...(input.notificationUrl
				? { NotificationURL: input.notificationUrl }
				: {}),
			DATA: {
				organizationId: input.organizationId,
				patientId: input.patientId,
				...(input.invoiceId ? { invoiceId: input.invoiceId } : {}),
				...(input.metadata ?? {}),
			},
			...(transmitReceipt
				? {
						Receipt: buildTbankFfd12Receipt({
							taxSystem: input.taxSystem,
							customerEmail: input.customerEmail,
							customerPhone: input.customerPhone,
							lines: input.receiptLines,
							expectedTotalKopecks: input.amountKopecks,
						}),
					}
				: {}),
		};

		const data = await this.postEacq(
			input.organizationId,
			"/Init",
			initPayload,
		);
		const providerPaymentId =
			readStringProp(data, "PaymentId") ??
			(typeof data.PaymentId === "number" ? String(data.PaymentId) : undefined);
		const confirmationUrl = readStringProp(data, "PaymentURL") ?? "";

		if (!providerPaymentId || (!confirmationUrl && !input.preferSbpQr)) {
			throw new AcquiringGatewayError(
				"tbank",
				"ACQUIRING_INVALID_RESPONSE",
				"Т-Банк /v2/Init не вернул PaymentId или PaymentURL.",
				502,
			);
		}

		let qrPayload: string | undefined;
		let qrcId: string | undefined;
		if (input.preferSbpQr) {
			const qrData = await this.postEacq(input.organizationId, "/GetQr", {
				TerminalKey: this.config.terminalKey,
				PaymentId: providerPaymentId,
				DataType: "PAYLOAD",
			});
			qrPayload = readStringProp(qrData, "Data");
			qrcId =
				readStringProp(qrData, "RequestKey") ??
				readStringProp(qrData, "QrcId") ??
				providerPaymentId;
		}

		const ttlSec = input.ttlSeconds ?? 900;
		return {
			providerCode: "tbank",
			providerPaymentId,
			orderNumber: input.orderNumber,
			confirmationUrl: confirmationUrl || qrPayload || "",
			...(qrPayload ? { qrPayload } : {}),
			...(qrcId ? { qrcId } : {}),
			expiresAtIso: new Date(Date.now() + ttlSec * 1000).toISOString(),
			fiscalReceiptTransmittedToProvider: transmitReceipt,
			rawProviderStatus: readStringProp(data, "Status") ?? "NEW",
		};
	}

	async checkPaymentStatus(
		input: AcquiringCheckStatusInput,
	): Promise<AcquiringPaymentStatusResult> {
		const data = await this.postEacq(input.organizationId, "/GetState", {
			TerminalKey: this.config.terminalKey,
			PaymentId: input.providerPaymentId,
		});
		const rawStatus = readStringProp(data, "Status");
		if (!rawStatus) {
			throw new AcquiringGatewayError(
				"tbank",
				"ACQUIRING_INVALID_RESPONSE",
				"Т-Банк /GetState вернул ответ без поля Status",
			);
		}
		const normalizedStatus = mapTbankStatusToNormalized(rawStatus);
		const parsedAmountKop = readBigIntProp(data, "Amount");
		if (parsedAmountKop === undefined) {
			throw new AcquiringGatewayError(
				"tbank",
				"ACQUIRING_INVALID_RESPONSE",
				`Т-Банк /GetState вернул статус ${rawStatus} с отсутствующей или некорректной суммой Amount`,
			);
		}
		const requiresAmount =
			normalizedStatus === "succeeded" ||
			normalizedStatus === "waiting_for_capture" ||
			normalizedStatus === "refunded" ||
			normalizedStatus === "partial_refunded";
		if (parsedAmountKop < 0n || (requiresAmount && parsedAmountKop === 0n)) {
			throw new AcquiringGatewayError(
				"tbank",
				"ACQUIRING_INVALID_RESPONSE",
				`Т-Банк /GetState вернул статус ${rawStatus} с неположительной или отрицательной суммой Amount (${parsedAmountKop.toString()})`,
			);
		}
		const amountKop = parsedAmountKop;
		const rrn = readStringProp(data, "RRN");
		const authCode = readStringProp(data, "AuthCode");

		return {
			providerCode: "tbank",
			providerPaymentId: input.providerPaymentId,
			status: normalizedStatus,
			paidKopecks: amountKop,
			...(rrn ? { rrn } : {}),
			...(authCode ? { authCode } : {}),
			rawStatus,
		};
	}

	async refundPayment(
		input: AcquiringRefundInput,
	): Promise<AcquiringRefundResult> {
		assertPositiveKopecksBigInt(input.refundKopecks, "refundKopecks");
		const amountKopNum = safeBigIntToNumber(input.refundKopecks, "Amount");
		const transmitReceipt = isAcquirerFiscalizing(input.fiscalizationOwner);

		const cancelPayload: Record<string, unknown> = {
			TerminalKey: this.config.terminalKey,
			PaymentId: input.providerPaymentId,
			Amount: amountKopNum,
			...(transmitReceipt
				? {
						Receipt: buildTbankFfd12Receipt({
							taxSystem: input.taxSystem,
							customerEmail: input.customerEmail,
							customerPhone: input.customerPhone,
							lines: input.refundItems,
							expectedTotalKopecks: input.refundKopecks,
						}),
					}
				: {}),
		};

		const data = await this.postEacq(
			input.organizationId,
			"/Cancel",
			cancelPayload,
		);
		const rawStatus = (readStringProp(data, "Status") ?? "").trim().toUpperCase();
		// Official T-Bank EACQ v2 status guide: REFUNDING / ASYNC_REFUNDING / REVERSING are
		// non-final processing states (confirmed via WebTruth search_web) that must stay pending
		// so cumulative refund guards block double refunds until REFUNDED/PARTIAL_REFUNDED/REJECTED.
		const accepted =
			data.Success !== false &&
			(rawStatus === "REFUNDED" ||
				rawStatus === "PARTIAL_REFUNDED" ||
				rawStatus === "REVERSED" ||
				rawStatus === "PARTIAL_REVERSED" ||
				rawStatus === "CANCELED");
		const pending =
			data.Success !== false &&
			(rawStatus === "REFUNDING" ||
				rawStatus === "ASYNC_REFUNDING" ||
				rawStatus === "REVERSING");
		const providerRefundId =
			readStringProp(data, "RefundId") ??
			readStringProp(data, "refundId") ??
			input.idempotencyKeyUuidV7;

		return {
			providerCode: "tbank",
			providerRefundId,
			status: accepted ? "succeeded" : pending ? "pending" : "rejected",
			refundKopecks: input.refundKopecks,
			fiscalReceiptTransmittedToProvider: transmitReceipt,
			message: accepted
				? "Возврат в Т-Банк Эквайринге подтверждён."
				: pending
					? `Возврат в Т-Банк Эквайринге выполняется (${rawStatus}). Ожидаем финального статуса банка.`
					: readStringProp(data, "Message") ??
						(rawStatus
							? `Т-Банк вернул нефинальный статус возврата: ${rawStatus}.`
							: "Возврат отклонён шлюзом Т-Банка."),
		};
	}

	async verifyAndParseWebhook(
		input: AcquiringWebhookVerifyInput,
	): Promise<AcquiringWebhookVerifiedEvent> {
		const payload = input.parsedBody;
		const terminalKey = readStringProp(payload, "TerminalKey");
		if (terminalKey && terminalKey !== this.config.terminalKey) {
			throw new AcquiringWebhookVerificationError(
				"tbank",
				"TerminalKey уведомления Т-Банка не соответствует терминалу клиники.",
				403,
			);
		}

		const sigValid = verifyTbankWebhookToken(payload, this.config.password);
		if (!sigValid) {
			throw new AcquiringWebhookVerificationError(
				"tbank",
				"Неверная SHA-256 подпись (Token) уведомления Т-Банка.",
				401,
			);
		}

		const rawPaymentId = payload.PaymentId;
		const providerPaymentId =
			typeof rawPaymentId === "string"
				? rawPaymentId.trim()
				: typeof rawPaymentId === "number"
					? String(rawPaymentId)
					: "";
		if (!providerPaymentId) {
			throw new AcquiringWebhookVerificationError(
				"tbank",
				"Отсутствует PaymentId в уведомлении Т-Банка.",
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		const rawStatus = readStringProp(payload, "Status") ?? "";
		const eventType = mapTbankStatusToWebhookEvent(rawStatus);
		if (!eventType) {
			throw new AcquiringWebhookVerificationError(
				"tbank",
				`Неподдерживаемый статус уведомления Т-Банка: ${rawStatus || "empty"}.`,
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}

		const parsedAmountKop = readBigIntProp(payload, "Amount");
		if (parsedAmountKop === undefined || parsedAmountKop <= 0n) {
			throw new AcquiringWebhookVerificationError(
				"tbank",
				"Отсутствует или некорректна сумма Amount в уведомлении Т-Банка.",
				401,
				"ACQUIRING_AMOUNT_MISMATCH",
			);
		}
		const amountKop = parsedAmountKop;

		const nestedData = isPlainRecord(payload.DATA) ? payload.DATA : undefined;
		const payloadOrgId = nestedData
			? readStringProp(nestedData, "organizationId")
			: undefined;
		if (
			input.expectedOrganizationId &&
			payloadOrgId &&
			payloadOrgId !== input.expectedOrganizationId
		) {
			throw new AcquiringWebhookVerificationError(
				"tbank",
				"Идентификатор клиники в уведомлении Т-Банка не совпадает.",
				403,
			);
		}

		const orderNumber = readStringProp(payload, "OrderId");
		const rrn = readStringProp(payload, "RRN");
		const authCode = readStringProp(payload, "AuthCode");

		const providerRefundId =
			eventType === "refunded" || eventType === "partial_refunded"
				? readStringProp(payload, "RefundId") ??
					readStringProp(payload, "refundId") ??
					readStringProp(payload, "OperationId") ??
					readStringProp(payload, "operationId") ??
					readStringProp(payload, "SpAccumulationId")
				: undefined;

		return {
			providerCode: "tbank",
			providerPaymentId,
			...(providerRefundId ? { providerRefundId } : {}),
			...(orderNumber ? { orderNumber } : {}),
			eventType,
			amountKopecks: amountKop,
			...(eventType === "refunded" || eventType === "partial_refunded"
				? { refundedKopecks: amountKop }
				: {}),
			...(payloadOrgId ? { organizationId: payloadOrgId } : {}),
			...(rrn ? { rrn } : {}),
			...(authCode ? { authCode } : {}),
			occurredAtIso: new Date().toISOString(),
			rawStatus,
		};
	}

	async healthProbe(organizationId?: string): Promise<IntegrationHealthProbeResult> {
		const startedAt = Date.now();
		const orgScope = organizationId?.trim() || this.config.organizationId?.trim() || "default";
		try {
			const res = await ssrfSafeAcquiringFetch(
				"tbank",
				this.config.circuitKey?.trim() || `acquiring:probe:${orgScope}:tbank`,
				`${this.baseUrl}/GetState`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						TerminalKey: this.config.terminalKey,
						PaymentId: "0",
						Token: computeTbankToken(
							{ TerminalKey: this.config.terminalKey, PaymentId: "0" },
							this.config.password,
						),
					}),
				},
				this.config.transport,
			);
			const errorCode = readStringProp(res.data, "ErrorCode");
			if (
				res.status === 401 ||
				res.status === 403 ||
				res.status >= 500 ||
				errorCode === "204" ||
				errorCode === "401" ||
				errorCode === "403"
			) {
				return {
					ok: false,
					latencyMs: Math.max(0, Date.now() - startedAt),
					humanMessageRu: "Т-Банк отклонил подключение или шлюз временно недоступен",
					errorCode: res.status >= 500 ? "ACQUIRING_HTTP_ERROR" : "ACQUIRING_AUTH_REJECTED",
				};
			}
			return {
				ok: true,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Связь с Т-Банком работает",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Не удалось подключиться к шлюзу Т-Банка",
				errorCode:
					err instanceof AcquiringGatewayError ? err.code : "ACQUIRING_HTTP_ERROR",
			};
		}
	}
}
