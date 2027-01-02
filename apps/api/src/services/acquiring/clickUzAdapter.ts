/**
 * clickUzAdapter.ts — Click (UZ / UZS) Acquiring Adapter + soliq.uz 17-digit IKPU (W52 / H-26).
 *
 * Implements:
 * - Strict 17-digit Uzbekistan IKPU (MXIK) & `package_code` validation via `validateUzIkpu`
 * - Exact BigInt tiyin arithmetic -> decimal UZS sum formatting (zero float drift)
 * - Outbound Click Merchant API v2 (`Auth: merchantUserId:sha1(timestamp + secretKey):timestamp`)
 * - Inbound Click `prepare` (`action=0`) / `complete` (`action=1`) `sign_string` verification via `crypto.timingSafeEqual`
 */

import crypto from "node:crypto";
import { validateUzIkpu } from "@dental/shared";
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
	type AcquiringWebhookEventType,
	type AcquiringWebhookVerifiedEvent,
	type AcquiringWebhookVerifyInput,
	AcquiringWebhookVerificationError,
	assertPositiveKopecksBigInt,
	assertReceiptLinesMatchTotal,
	formatKopecksDecimalString,
	type IntegrationHealthProbeResult,
	mapVatRateToUzPercent,
	parseDecimalStringToKopecksBigInt,
	readStringProp,
	safeBigIntToNumber,
	ssrfSafeAcquiringFetch,
} from "./acquiringProviderAdapter.js";

export const CLICK_DEFAULT_BASE_URL = "https://api.click.uz/v2/merchant";
export const CLICK_CHECKOUT_URL = "https://my.click.uz/services/pay";

export interface ClickUzAdapterConfig {
	readonly serviceId: string;
	readonly merchantId: string;
	readonly merchantUserId: string;
	readonly secretKey: string;
	readonly organizationId?: string | undefined;
	readonly circuitKey?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly defaultPackageCode?: string | undefined;
	readonly transport?: AcquiringHttpTransportOptions | undefined;
}

export interface ClickOfdItem {
	readonly Name: string;
	readonly SPIC: string;
	readonly PackageCode: string;
	readonly Price: number;
	readonly Amount: number;
	readonly VATPercent: number;
}

export function buildClickOfdItems(params: {
	readonly lines: readonly AcquiringReceiptLineInput[];
	readonly expectedTotalTiyin: bigint;
	readonly defaultPackageCode?: string | undefined;
}): ClickOfdItem[] {
	assertReceiptLinesMatchTotal(
		params.lines,
		params.expectedTotalTiyin,
		"click",
	);

	return params.lines.map((line) => {
		const ikpuCheck = validateUzIkpu(line.ikpuCode17?.trim() ?? "");
		if (!ikpuCheck.valid) {
			throw new AcquiringGatewayError(
				"click",
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				ikpuCheck.reason ??
					`Позиция "${line.name}" требует корректный 17-значный ИКПУ (MXIK) для soliq.uz.`,
				400,
			);
		}
		const pkgCode =
			line.packageCode?.trim() || params.defaultPackageCode?.trim() || "";
		if (!pkgCode) {
			throw new AcquiringGatewayError(
				"click",
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				`Позиция "${line.name}" требует код упаковки (PackageCode) для soliq.uz.`,
				400,
			);
		}

		return {
			Name: line.name.slice(0, 128),
			SPIC: ikpuCheck.normalized,
			PackageCode: pkgCode,
			Price: safeBigIntToNumber(line.unitPriceKopecks, "click.item.Price"),
			Amount: safeBigIntToNumber(line.quantity, "click.item.Amount"),
			VATPercent: mapVatRateToUzPercent(line.vatRate, "click"),
		};
	});
}

export function computeClickSignString(params: {
	readonly clickTransId: string;
	readonly serviceId: string;
	readonly secretKey: string;
	readonly merchantTransId: string;
	readonly merchantPrepareId?: string | undefined;
	readonly amountStr: string;
	readonly action: "0" | "1";
	readonly signTime: string;
}): string {
	const raw =
		params.action === "1"
			? `${params.clickTransId}${params.serviceId}${params.secretKey}${params.merchantTransId}${params.merchantPrepareId ?? ""}${params.amountStr}${params.action}${params.signTime}`
			: `${params.clickTransId}${params.serviceId}${params.secretKey}${params.merchantTransId}${params.amountStr}${params.action}${params.signTime}`;
	return crypto.createHash("md5").update(raw, "utf8").digest("hex");
}

function readScalarStr(
	record: Record<string, unknown>,
	key: string,
): string | undefined {
	const val = record[key];
	if (typeof val === "string" && val.trim().length > 0) return val.trim();
	if (typeof val === "number" && Number.isFinite(val)) return String(val);
	return undefined;
}

function mapClickStatusToNormalized(
	rawStatus: string | undefined,
): AcquiringNormalizedPaymentStatus {
	const lower = (rawStatus ?? "").trim().toLowerCase();
	switch (lower) {
		case "2":
		case "confirmed":
		case "paid":
			return "succeeded";
		case "-1":
		case "-2":
		case "cancelled":
		case "canceled":
			return "canceled";
		case "refunded":
			return "refunded";
		default:
			return "pending";
	}
}

export class ClickUzAdapter implements AcquiringProviderAdapter {
	public readonly providerCode = "click" as const;
	private readonly config: ClickUzAdapterConfig;
	private readonly baseUrl: string;

	constructor(config: ClickUzAdapterConfig) {
		if (
			!config.serviceId.trim() ||
			!config.merchantId.trim() ||
			!config.secretKey.trim()
		) {
			throw new AcquiringConfigError(
				"click",
				"Click не настроен: отсутствуют serviceId, merchantId или secretKey.",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl?.trim() || CLICK_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	private buildAuthHeader(timestampSec: number): string {
		const digest = crypto
			.createHash("sha1")
			.update(`${timestampSec}${this.config.secretKey.trim()}`, "utf8")
			.digest("hex");
		return `${this.config.merchantUserId.trim()}:${digest}:${timestampSec}`;
	}

	private async requestClick(
		organizationId: string,
		method: "GET" | "POST" | "DELETE",
		path: string,
		body?: Record<string, unknown>,
	): Promise<Record<string, unknown>> {
		const timestampSec = Math.floor(Date.now() / 1000);
		const headers: Record<string, string> = {
			Auth: this.buildAuthHeader(timestampSec),
			Accept: "application/json",
		};
		if (method === "POST") {
			headers["Content-Type"] = "application/json";
		}

		const res = await ssrfSafeAcquiringFetch(
			"click",
			this.config.circuitKey?.trim() || `acquiring:${organizationId}:click`,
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
				readStringProp(res.data, "error_note") ??
				`Ошибка Click API HTTP ${res.status}`;
			throw new AcquiringGatewayError(
				"click",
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
		const ofdItems = buildClickOfdItems({
			lines: input.receiptLines,
			expectedTotalTiyin: input.amountKopecks,
			defaultPackageCode: this.config.defaultPackageCode,
		});

		const amountSumString = formatKopecksDecimalString(input.amountKopecks);
		const invoiceBody: Record<string, unknown> = {
			service_id: Number.parseInt(this.config.serviceId, 10) || this.config.serviceId,
			amount: amountSumString,
			phone_number: input.customerPhone ?? "",
			merchant_trans_id: input.orderNumber,
			fiscal_items: ofdItems,
		};

		let providerPaymentId = input.orderNumber;
		if (this.config.merchantUserId.trim()) {
			const data = await this.requestClick(
				input.organizationId,
				"POST",
				"/invoice/create",
				invoiceBody,
			);
			const invoiceId = readScalarStr(data, "invoice_id");
			if (invoiceId) {
				providerPaymentId = invoiceId;
			}
		}

		const qs = new URLSearchParams({
			service_id: this.config.serviceId.trim(),
			merchant_id: this.config.merchantId.trim(),
			amount: amountSumString,
			transaction_param: input.orderNumber,
			return_url: input.returnUrl,
		});

		return {
			providerCode: "click",
			providerPaymentId,
			orderNumber: input.orderNumber,
			confirmationUrl: `${CLICK_CHECKOUT_URL}?${qs.toString()}`,
			fiscalReceiptTransmittedToProvider: true,
			rawProviderStatus: "created",
		};
	}

	async checkPaymentStatus(
		input: AcquiringCheckStatusInput,
	): Promise<AcquiringPaymentStatusResult> {
		const data = await this.requestClick(
			input.organizationId,
			"GET",
			`/payment/status/${encodeURIComponent(this.config.serviceId)}/${encodeURIComponent(input.providerPaymentId)}`,
		);
		const rawStatus = readScalarStr(data, "payment_status") ?? "0";
		let paidKopecks = 0n;
		const rawAmount = data.amount;
		if (typeof rawAmount === "string" && rawAmount.trim().length > 0) {
			try {
				paidKopecks = parseDecimalStringToKopecksBigInt(rawAmount);
			} catch {
				throw new AcquiringGatewayError(
					"click",
					"ACQUIRING_INVALID_RESPONSE",
					"Click /payment/status вернул некорректную сумму amount.",
					502,
				);
			}
		} else if (typeof rawAmount === "number" && Number.isFinite(rawAmount) && rawAmount >= 0) {
			paidKopecks = parseDecimalStringToKopecksBigInt(rawAmount);
		}
		return {
			providerCode: "click",
			providerPaymentId: input.providerPaymentId,
			status: mapClickStatusToNormalized(rawStatus),
			paidKopecks,
			rawStatus,
		};
	}

	async refundPayment(
		input: AcquiringRefundInput,
	): Promise<AcquiringRefundResult> {
		assertPositiveKopecksBigInt(input.refundKopecks, "refundKopecks");
		if (
			input.originalAmountKopecks !== undefined &&
			input.refundKopecks < input.originalAmountKopecks
		) {
			throw new AcquiringGatewayError(
				"click",
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				"Click API (DELETE /payment/reversal) поддерживает только полный возврат платежа. Частичный возврат отклонён.",
				422,
			);
		}
		const data = await this.requestClick(
			input.organizationId,
			"DELETE",
			`/payment/reversal/${encodeURIComponent(this.config.serviceId)}/${encodeURIComponent(input.providerPaymentId)}`,
		);
		const errCode = readScalarStr(data, "error_code") ?? "0";
		const accepted = errCode === "0";
		return {
			providerCode: "click",
			providerRefundId:
				readScalarStr(data, "payment_id") ?? input.providerPaymentId,
			status: accepted ? "succeeded" : "rejected",
			refundKopecks: input.refundKopecks,
			fiscalReceiptTransmittedToProvider: true,
			message: accepted
				? "Отмена платежа в Click подтверждена."
				: readStringProp(data, "error_note") ?? "Click отклонил возврат.",
		};
	}

	async verifyAndParseWebhook(
		input: AcquiringWebhookVerifyInput,
	): Promise<AcquiringWebhookVerifiedEvent> {
		if (!this.config.secretKey || !this.config.secretKey.trim()) {
			throw new AcquiringWebhookVerificationError(
				"click",
				"Секретный ключ Click не настроен.",
				401,
			);
		}
		const body = input.parsedBody;
		const clickTransId = readScalarStr(body, "click_trans_id") ?? "";
		const serviceId = readScalarStr(body, "service_id") ?? "";
		const merchantTransId = readScalarStr(body, "merchant_trans_id") ?? "";
		const merchantPrepareId = readScalarStr(body, "merchant_prepare_id");
		const amountStr = readScalarStr(body, "amount") ?? "";
		const actionRaw = readScalarStr(body, "action") ?? "";
		const signTime = readScalarStr(body, "sign_time") ?? "";
		const providedSign = (readStringProp(body, "sign_string") ?? "").toLowerCase();

		if (
			!clickTransId ||
			!serviceId ||
			!merchantTransId ||
			!amountStr ||
			(actionRaw !== "0" && actionRaw !== "1") ||
			!signTime ||
			!/^[0-9a-f]{32}$/.test(providedSign)
		) {
			throw new AcquiringWebhookVerificationError(
				"click",
				"Некорректный формат или отсутствует подпись Click callback.",
				401,
			);
		}

		if (serviceId !== this.config.serviceId.trim()) {
			throw new AcquiringWebhookVerificationError(
				"click",
				"service_id уведомления Click не соответствует настройкам клиники.",
				403,
			);
		}

		const expectedHex = computeClickSignString({
			clickTransId,
			serviceId,
			secretKey: this.config.secretKey.trim(),
			merchantTransId,
			merchantPrepareId,
			amountStr,
			action: actionRaw,
			signTime,
		});
		if (!timingSafeSecretEqual(providedSign, expectedHex.toLowerCase())) {
			throw new AcquiringWebhookVerificationError(
				"click",
				"Неверная подпись sign_string уведомления Click.",
				401,
			);
		}

		let amountTiyin = 0n;
		try {
			amountTiyin = parseDecimalStringToKopecksBigInt(amountStr);
		} catch {
			throw new AcquiringWebhookVerificationError(
				"click",
				"Некорректный формат суммы платежа в уведомлении Click.",
				401,
				"ACQUIRING_AMOUNT_MISMATCH",
			);
		}
		if (amountTiyin <= 0n) {
			throw new AcquiringWebhookVerificationError(
				"click",
				"Некорректная сумма платежа в уведомлении Click.",
				401,
				"ACQUIRING_AMOUNT_MISMATCH",
			);
		}

		const errorCode = readScalarStr(body, "error") ?? "0";
		if (!/^-?\d+$/.test(errorCode)) {
			throw new AcquiringWebhookVerificationError(
				"click",
				"Некорректный код error в уведомлении Click.",
				401,
				"ACQUIRING_INVALID_RESPONSE",
			);
		}
		const parsedError = Number.parseInt(errorCode, 10);
		let eventType: AcquiringWebhookEventType;
		if (parsedError !== 0) {
			eventType = "canceled";
		} else if (actionRaw === "0") {
			eventType = "waiting_for_capture";
		} else {
			eventType = "succeeded";
		}

		return {
			providerCode: "click",
			providerPaymentId: clickTransId,
			orderNumber: merchantTransId,
			eventType,
			amountKopecks: amountTiyin,
			occurredAtIso: new Date().toISOString(),
			rawStatus: `action=${actionRaw};error=${errorCode}`,
		};
	}

	async healthProbe(organizationId?: string): Promise<IntegrationHealthProbeResult> {
		const startedAt = Date.now();
		const orgScope = organizationId?.trim() || this.config.organizationId?.trim() || "default";
		try {
			await this.requestClick(
				`probe:${orgScope}`,
				"GET",
				`/payment/status/${encodeURIComponent(this.config.serviceId)}/0`,
			);
			return {
				ok: true,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Связь с Click работает",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				latencyMs: Math.max(0, Date.now() - startedAt),
				humanMessageRu: "Не удалось подключиться к Click API",
				errorCode:
					err instanceof AcquiringGatewayError ? err.code : "ACQUIRING_HTTP_ERROR",
			};
		}
	}
}
