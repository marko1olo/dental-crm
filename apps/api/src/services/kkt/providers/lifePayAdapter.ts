/**
 * lifePayAdapter.ts — LifePay (sapi.life-pay.ru) Cloud KKT Adapter (W51 / H-25).
 *
 * Protocol (https://life-pay.ru/cloud-print):
 * - Base URL: `https://sapi.life-pay.ru`
 * - Create receipt: `POST /cloud-print/create-receipt` (`apikey` + `login` in JSON body; no Authorization header documented)
 * - Async status delivery: officially delivered via `callback_url` webhook.
 *   Note: `GET /cloud-print/receipt-status` is [ЗАКРЫТАЯ СПЕКА / НЕ ДОКУМЕНТИРОВАНО] —
 *   it is absent from public LifePay Cloud Print docs; secrets (`apikey`/`login`) are NEVER passed in URL query strings.
 * - `mode` (https://life-pay.ru/cloud-print): public docs define `"print"`, `"email"` (electronic receipt
 *   via `customer_email` and/or `customer_phone` SMS without physical printing), and `"print_email"`.
 *   There is no documented `"sms"` mode value.
 */

import crypto from "node:crypto";
import {
	allocateCloudKktReceiptWithHamilton,
	buildCloudKktTenantCircuitKey,
	CloudKktConfigError,
	type CloudKktDispatchResult,
	type CloudKktHealthProbeResult,
	type CloudKktHttpTransportOptions,
	type CloudKktOperationType,
	type CloudKktPaymentMethod,
	type CloudKktPaymentSubject,
	type CloudKktReceiptInput,
	type CloudKktStatusResult,
	type CloudKktTaxSystem,
	type CloudKktVatRateTable,
	type CloudKktWebhookEvent,
	CloudKktWebhookAuthError,
	type CloudKktWebhookVerifyInput,
	createCloudKktVatMapper,
	formatCloudKktMeasureRu,
	hasCompleteFiscalTriplet,
	type ICloudKktProviderAdapter,
	isPlainRecord,
	kopecksToJsonRubleNumber,
	readHeaderCaseInsensitive,
	readStringProp,
	resolveCloudKktWireQuantityAndPrice,
	ssrfSafeCloudKktFetch,
	timingSafeHexOrUtf8Equal,
} from "./cloudKktTypes.js";

export const LIFEPAY_DEFAULT_BASE_URL = "https://sapi.life-pay.ru";

export interface LifePayAdapterConfig {
	readonly organizationId?: string | undefined;
	readonly apiKey: string;
	readonly login: string;
	readonly webhookSecret?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly transport?: CloudKktHttpTransportOptions | undefined;
}

function extractLifePayFiscalTriplet(container: Record<string, unknown>): {
	readonly fnSerial: string | undefined;
	readonly fiscalDocumentNumber: string | undefined;
	readonly fiscalSign: string | undefined;
} {
	const src = isPlainRecord(container.fiscal_data)
		? container.fiscal_data
		: container;
	return {
		fnSerial: readStringProp(src, "fn_number") ?? readStringProp(src, "fnSn"),
		fiscalDocumentNumber:
			readStringProp(src, "fiscal_document_number") ??
			readStringProp(src, "fdNum") ??
			readStringProp(src, "fd_number"),
		fiscalSign:
			readStringProp(src, "fiscal_document_attribute") ??
			readStringProp(src, "fpd") ??
			readStringProp(src, "fiscal_sign"),
	};
}

const LIFEPAY_VAT_TABLE: CloudKktVatRateTable<string> = {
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

export const mapVatRateToLifePayTax = createCloudKktVatMapper(
	"life_pay",
	"LifePay (РФ)",
	LIFEPAY_VAT_TABLE,
);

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

		const products = allocated.lines.map((line) => {
			const { quantity, price } = resolveCloudKktWireQuantityAndPrice(line, 2, false);
			return {
				name: line.name.slice(0, 128),
				price,
				quantity,
				sum: kopecksToJsonRubleNumber(line.netKopecks),
				tax: mapVatRateToLifePayTax(line.vatRate),
				unit: formatCloudKktMeasureRu(line.measure),
				measurement_unit: line.tag2108,
				item_type: mapLifePayItemType(line.paymentSubject),
				payment_mode: mapLifePayPaymentMode(line.paymentMethod),
				...(line.markingCode ? { marking_code: line.markingCode } : {}),
			};
		});

		const cardKopecks = allocated.tenders.cardKopecks + allocated.tenders.sbpKopecks;
		const bodyObj = {
			apikey: this.config.apiKey.trim(),
			login: this.config.login.trim(),
			ext_id: input.externalRequestId,
			type: mapLifePayOpType(input.operationType),
			// WebTruth (https://life-pay.ru/cloud-print): "email" delivers electronic receipt via customer_email and/or customer_phone SMS without physical print.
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
			buildCloudKktTenantCircuitKey(
				input.organizationId || this.config.organizationId,
				this.providerCode,
				"receipt",
			),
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
		const { fnSerial, fiscalDocumentNumber, fiscalSign } =
			extractLifePayFiscalTriplet(dataObj);
		const rawStatus = (readStringProp(dataObj, "status") ?? "").toLowerCase();
		const isDone =
			rawStatus !== "error" &&
			rawStatus !== "failed" &&
			rawStatus !== "pending" &&
			rawStatus !== "queued" &&
			hasCompleteFiscalTriplet({ fnSerial, fiscalDocumentNumber, fiscalSign });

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

	/**
	 * [ЗАКРЫТАЯ СПЕКА / НЕ ДОКУМЕНТИРОВАНО]: `/cloud-print/receipt-status` is not present
	 * in public LifePay Cloud Print docs. Do not pass `apikey` or `login` in URL query string.
	 */
	async getReceiptStatus(providerReceiptId: string): Promise<CloudKktStatusResult> {
		const url = `${this.baseUrl}/cloud-print/receipt-status?uuid=${encodeURIComponent(providerReceiptId)}`;
		const res = await ssrfSafeCloudKktFetch(
			this.providerCode,
			buildCloudKktTenantCircuitKey(
				this.config.organizationId,
				this.providerCode,
				"status",
			),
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
		const { fnSerial, fiscalDocumentNumber, fiscalSign } =
			extractLifePayFiscalTriplet(dataObj);
		const rawStatus = (readStringProp(dataObj, "status") ?? "").toLowerCase();

		const status: "printed" | "pending" | "failed" =
			rawStatus === "error" || rawStatus === "failed"
				? "failed"
				: (rawStatus === "printed" || rawStatus === "success") &&
						hasCompleteFiscalTriplet({ fnSerial, fiscalDocumentNumber, fiscalSign })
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
		const secret = this.config.webhookSecret?.trim();
		if (!secret) {
			throw new CloudKktWebhookAuthError(
				this.providerCode,
				"Не задан секрет подписи вебхука LifePay.",
			);
		}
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

		const dataObj = isPlainRecord(input.parsedBody.data)
			? input.parsedBody.data
			: input.parsedBody;
		const { fnSerial, fiscalDocumentNumber, fiscalSign } =
			extractLifePayFiscalTriplet(dataObj);
		const rawStatus = (readStringProp(dataObj, "status") ?? "").toLowerCase();
		const status: "printed" | "pending" | "failed" =
			rawStatus === "error" || rawStatus === "failed"
				? "failed"
				: (rawStatus === "printed" || rawStatus === "success") &&
						hasCompleteFiscalTriplet({ fnSerial, fiscalDocumentNumber, fiscalSign })
					? "printed"
					: "pending";
		return {
			providerCode: this.providerCode,
			providerReceiptId:
				readStringProp(dataObj, "uuid") ??
				readStringProp(dataObj, "ext_id") ??
				"unknown",
			externalRequestId: readStringProp(dataObj, "ext_id"),
			status,
			fnSerial,
			fiscalDocumentNumber,
			fiscalSign,
			issuedAtIso: new Date().toISOString(),
		};
	}

	/**
	 * [ЗАКРЫТАЯ СПЕКА / НЕ ДОКУМЕНТИРОВАНО]: probes `/cloud-print/receipt-status?uuid=probe`
	 * without sending `apikey` or `login` in URL query string.
	 */
	async healthProbe(): Promise<CloudKktHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const res = await ssrfSafeCloudKktFetch(
				this.providerCode,
				buildCloudKktTenantCircuitKey(
					this.config.organizationId,
					this.providerCode,
					"probe",
				),
				`${this.baseUrl}/cloud-print/receipt-status?uuid=probe`,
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
