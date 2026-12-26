/**
 * lifePayAdapter.ts — LifePay (sapi.life-pay.ru) Cloud KKT Adapter (W51 / H-25).
 *
 * Protocol (https://life-pay.ru/cloud-print):
 * - Base URL: `https://sapi.life-pay.ru`
 * - Create receipt: `POST /cloud-print/create-receipt` (`apikey` + `login` in JSON body; no Authorization header documented)
 * - Async status delivery: officially delivered via `callback_url` webhook.
 *   Note: `GET /cloud-print/receipt-status?uuid=...&apikey=...&login=...` is NOT in public LifePay Cloud Print docs
 *   and is retained only for backward compatibility with local stubs/proxies; query parameters may be logged by proxies.
 */

import crypto from "node:crypto";
import type { CanonicalHamiltonVatRate } from "@dental/shared/finance";
import {
	allocateCloudKktReceiptWithHamilton,
	CloudKktConfigError,
	CloudKktGatewayError,
	type CloudKktDispatchResult,
	type CloudKktHealthProbeResult,
	type CloudKktHttpTransportOptions,
	type CloudKktOperationType,
	type CloudKktPaymentMethod,
	type CloudKktPaymentSubject,
	type CloudKktReceiptInput,
	type CloudKktStatusResult,
	type CloudKktTaxSystem,
	type CloudKktWebhookEvent,
	CloudKktWebhookAuthError,
	type CloudKktWebhookVerifyInput,
	type ICloudKktProviderAdapter,
	isPlainRecord,
	kopecksToJsonRubleNumber,
	readHeaderCaseInsensitive,
	readStringProp,
	ssrfSafeCloudKktFetch,
	timingSafeHexOrUtf8Equal,
} from "./cloudKktTypes.js";

export const LIFEPAY_DEFAULT_BASE_URL = "https://sapi.life-pay.ru";

export interface LifePayAdapterConfig {
	readonly apiKey: string;
	readonly login: string;
	readonly webhookSecret?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly transport?: CloudKktHttpTransportOptions | undefined;
}

export function mapVatRateToLifePayTax(
	vatRate: CanonicalHamiltonVatRate,
): string {
	switch (vatRate) {
		case "none":
			return "none";
		case "vat0":
			return "vat0";
		case "vat5":
			return "vat5";
		case "vat7":
			return "vat7";
		case "vat5_105":
			return "vat105";
		case "vat7_107":
			return "vat107";
		case "vat10":
			return "vat10";
		case "vat10_110":
			return "vat110";
		case "vat20":
			return "vat20";
		case "vat20_120":
			return "vat120";
		case "vat22":
			return "vat22";
		case "vat22_122":
			return "vat122";
		case "vat12":
		case "vat12_112":
		default:
			throw new CloudKktGatewayError(
				"life_pay",
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				`LifePay (РФ) не поддерживает ставку НДС "${String(vatRate)}".`,
				400,
			);
	}
}

function mapLifePayTaxSystem(taxSystem: CloudKktTaxSystem): string {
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
	}
}

function mapLifePayOpType(opType: CloudKktOperationType): string {
	switch (opType) {
		case "income":
			return "payment";
		case "income_return":
			return "refund";
		case "expense":
			return "buy";
		case "expense_return":
			return "buy_refund";
	}
}

function mapLifePayPaymentMode(method: CloudKktPaymentMethod): string {
	switch (method) {
		case "full_prepayment":
			return "full_prepayment";
		case "prepayment":
			return "prepayment";
		case "advance":
			return "advance";
		case "partial_payment_and_credit":
			return "partial_payment";
		case "credit_handover":
			return "credit";
		case "credit_payment":
			return "credit_payment";
		case "full_payment":
		default:
			return "full_payment";
	}
}

function mapLifePayItemType(subject: CloudKktPaymentSubject): string {
	switch (subject) {
		case "commodity":
		case "goods_with_marking":
		case "goods_without_marking":
		case "excisable_goods_with_marking":
		case "excisable_goods_without_marking":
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

export class LifePayAdapter implements ICloudKktProviderAdapter {
	readonly providerCode = "life_pay" as const;
	private readonly baseUrl: string;

	constructor(private readonly config: LifePayAdapterConfig) {
		if (!config.apiKey.trim() || !config.login.trim()) {
			throw new CloudKktConfigError(
				"life_pay",
				"LifePay требует apiKey и login.",
			);
		}
		this.baseUrl = (config.baseUrl || LIFEPAY_DEFAULT_BASE_URL).replace(/\/+$/, "");
	}

	async createReceipt(input: CloudKktReceiptInput): Promise<CloudKktDispatchResult> {
		const allocated = allocateCloudKktReceiptWithHamilton(this.providerCode, input);
		const nowIso = new Date().toISOString();
		const isEmail = input.customerContact.includes("@");

		const products = allocated.lines.map((line) => ({
			name: line.name.slice(0, 128),
			price: kopecksToJsonRubleNumber(line.unitPriceKopecks),
			quantity: Number(line.quantity),
			sum: kopecksToJsonRubleNumber(line.netKopecks),
			tax: mapVatRateToLifePayTax(line.vatRate),
			unit: line.measure === "gram" ? "г" : line.measure === "kilogram" ? "кг" : "шт",
			item_type: mapLifePayItemType(line.paymentSubject),
			payment_mode: mapLifePayPaymentMode(line.paymentMethod),
			...(line.markingCode ? { marking_code: line.markingCode } : {}),
		}));

		const cardKopecks = allocated.tenders.cardKopecks + allocated.tenders.sbpKopecks;
		const bodyObj = {
			apikey: this.config.apiKey.trim(),
			login: this.config.login.trim(),
			ext_id: input.externalRequestId,
			type: mapLifePayOpType(input.operationType),
			mode: "email",
			tax_system: mapLifePayTaxSystem(input.taxSystem),
			...(isEmail
				? { customer_email: input.customerContact }
				: { customer_phone: input.customerContact }),
			...(input.callbackUrl ? { callback_url: input.callbackUrl } : {}),
			...(input.cashierName ? { cashier_name: input.cashierName } : {}),
			card_amount: kopecksToJsonRubleNumber(cardKopecks),
			cash_amount: kopecksToJsonRubleNumber(allocated.tenders.cashKopecks),
			prepayment_amount: kopecksToJsonRubleNumber(allocated.tenders.advanceKopecks),
			credit_amount: kopecksToJsonRubleNumber(allocated.tenders.creditKopecks),
			purchase: {
				products,
			},
		};

		const res = await ssrfSafeCloudKktFetch(
			this.providerCode,
			`cloud_kkt:${input.organizationId}:life_pay`,
			`${this.baseUrl}/cloud-print/create-receipt`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
					"X-Request-ID": input.externalRequestId,
				},
				body: JSON.stringify(bodyObj),
			},
			this.config.transport,
		);

		const dataObj = isPlainRecord(res.data.data) ? res.data.data : res.data;
		const code = readStringProp(res.data, "code");
		const hasError = !res.ok || (code !== undefined && code !== "0" && code !== "200");
		if (hasError) {
			return {
				providerCode: this.providerCode,
				success: false,
				status: "failed",
				externalRequestId: input.externalRequestId,
				receiptIssuedAt: nowIso,
				totalNetKopecks: allocated.totalNetKopecks,
				vatTotals: allocated.ffd12Summary.tag1115_vatTotals,
				withoutVatArt149Kopecks: allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
				errorCode: code ? `LIFEPAY_CODE_${code}` : `LIFEPAY_HTTP_${res.status}`,
				errorMessage:
					readStringProp(res.data, "message") ??
					`LifePay вернул ошибку (HTTP ${res.status}).`,
			};
		}

		const providerReceiptId =
			readStringProp(dataObj, "uuid") ??
			readStringProp(res.data, "uuid") ??
			input.externalRequestId;
		const fnSerial = readStringProp(dataObj, "fn_number");
		const fiscalDocumentNumber = readStringProp(dataObj, "fiscal_document_number");
		const fiscalSign = readStringProp(dataObj, "fiscal_document_attribute");
		const isDone = Boolean(fnSerial && fiscalDocumentNumber && fiscalSign);

		return {
			providerCode: this.providerCode,
			success: true,
			status: isDone ? "printed" : "pending",
			externalRequestId: input.externalRequestId,
			providerReceiptId,
			...(fnSerial ? { fnSerial } : {}),
			...(fiscalDocumentNumber ? { fiscalDocumentNumber } : {}),
			...(fiscalSign ? { fiscalSign } : {}),
			receiptIssuedAt: nowIso,
			totalNetKopecks: allocated.totalNetKopecks,
			vatTotals: allocated.ffd12Summary.tag1115_vatTotals,
			withoutVatArt149Kopecks: allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
		};
	}

	async getReceiptStatus(providerReceiptId: string): Promise<CloudKktStatusResult> {
		const url = `${this.baseUrl}/cloud-print/receipt-status?uuid=${encodeURIComponent(providerReceiptId)}&apikey=${encodeURIComponent(this.config.apiKey.trim())}&login=${encodeURIComponent(this.config.login.trim())}`;
		const res = await ssrfSafeCloudKktFetch(
			this.providerCode,
			"cloud_kkt:life_pay:status",
			url,
			{
				method: "GET",
				headers: { Accept: "application/json" },
			},
			this.config.transport,
		);

		if (!res.ok) {
			return {
				providerCode: this.providerCode,
				providerReceiptId,
				status: "failed",
				errorMessage: `LifePay status HTTP ${res.status}`,
			};
		}

		const dataObj = isPlainRecord(res.data.data) ? res.data.data : res.data;
		const fnSerial = readStringProp(dataObj, "fn_number");
		const fiscalDocumentNumber = readStringProp(dataObj, "fiscal_document_number");
		const fiscalSign = readStringProp(dataObj, "fiscal_document_attribute");
		const rawStatus = (readStringProp(dataObj, "status") ?? "").toLowerCase();

		const status: "printed" | "pending" | "failed" =
			rawStatus === "error" || rawStatus === "failed"
				? "failed"
				: rawStatus === "printed" ||
						rawStatus === "success" ||
						Boolean(fnSerial && fiscalDocumentNumber && fiscalSign)
					? "printed"
					: "pending";

		return {
			providerCode: this.providerCode,
			providerReceiptId,
			status,
			...(fnSerial ? { fnSerial } : {}),
			...(fiscalDocumentNumber ? { fiscalDocumentNumber } : {}),
			...(fiscalSign ? { fiscalSign } : {}),
		};
	}

	verifyWebhook(input: CloudKktWebhookVerifyInput): CloudKktWebhookEvent {
		const secret = this.config.webhookSecret?.trim() || this.config.apiKey.trim();
		const provided =
			readHeaderCaseInsensitive(input.headers, "X-LifePay-Signature") ??
			readHeaderCaseInsensitive(input.headers, "X-HMAC-Signature");
		if (!provided) {
			throw new CloudKktWebhookAuthError(
				this.providerCode,
				"Отсутствует подпись вебхука LifePay.",
			);
		}
		const expected = crypto
			.createHmac("sha256", secret)
			.update(input.rawBodyBuffer)
			.digest("hex");
		if (!timingSafeHexOrUtf8Equal(provided.toLowerCase(), expected.toLowerCase())) {
			throw new CloudKktWebhookAuthError(
				this.providerCode,
				"Некорректная HMAC-SHA256 подпись вебхука LifePay.",
			);
		}

		const rawStatus = (readStringProp(input.parsedBody, "status") ?? "").toLowerCase();
		return {
			providerCode: this.providerCode,
			providerReceiptId:
				readStringProp(input.parsedBody, "uuid") ??
				readStringProp(input.parsedBody, "ext_id") ??
				"unknown",
			externalRequestId: readStringProp(input.parsedBody, "ext_id"),
			status: rawStatus === "error" || rawStatus === "failed" ? "failed" : "printed",
			fnSerial: readStringProp(input.parsedBody, "fn_number"),
			fiscalDocumentNumber: readStringProp(input.parsedBody, "fiscal_document_number"),
			fiscalSign: readStringProp(input.parsedBody, "fiscal_document_attribute"),
			issuedAtIso: new Date().toISOString(),
		};
	}

	async healthProbe(): Promise<CloudKktHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const res = await ssrfSafeCloudKktFetch(
				this.providerCode,
				"cloud_kkt:life_pay:probe",
				`${this.baseUrl}/cloud-print/receipt-status?uuid=probe&apikey=${encodeURIComponent(this.config.apiKey.trim())}&login=${encodeURIComponent(this.config.login.trim())}`,
				{
					method: "GET",
					headers: { Accept: "application/json" },
				},
				this.config.transport,
			);
			const ok = res.status !== 401 && res.status !== 403 && res.status < 500;
			return {
				providerCode: this.providerCode,
				ok,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: ok
					? "Связь с облачной кассой LifePay работает."
					: `LifePay отклонил авторизацию (HTTP ${res.status}).`,
				...(ok ? {} : { errorCode: `HTTP_${res.status}` }),
			};
		} catch (err: unknown) {
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: "Нет связи с облачной кассой LifePay.",
				errorCode: err instanceof Error ? err.message : "PROBE_FAILED",
			};
		}
	}
}
