/**
 * komtetKassaAdapter.ts — Komtet Kassa (kassa.komtet.ru) Cloud KKT Adapter (W51 / H-25).
 *
 * Protocol:
 * - Base URL: `https://kassa.komtet.ru`
 * - Auth headers: `Authorization: {shopId}` + `X-HMAC-Signature: HMAC-MD5(secretKey, METHOD + FULL_URL + BODY)`
 * - Create task: `POST /api/shop/v1/queues/{queueId}/task`
 * - Get task status: `GET /api/shop/v1/tasks/{taskId}`
 * - VAT codes: `"no"` (ст. 149 Без НДС), `"0"`, `"5"`, `"7"`, `"105"`, `"107"`, `"10"`, `"110"`, `"20"`, `"120"`, `"22"`, `"122"`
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

export const KOMTET_DEFAULT_BASE_URL = "https://kassa.komtet.ru";

export interface KomtetKassaAdapterConfig {
	readonly organizationId?: string | undefined;
	readonly shopId: string;
	readonly secretKey: string;
	readonly queueId: string;
	readonly baseUrl?: string | undefined;
	readonly webhookUrlForVerify?: string | undefined;
	readonly transport?: CloudKktHttpTransportOptions | undefined;
}

/**
 * [ЗАКРЫТАЯ СПЕКА / ТРЕБУЕТ СВЕРКИ В СЫРОМ vat_rate.py ИЛИ ПЕСОЧНИЦЕ]:
 * Python SDK `https://github.com/Komtet/komtet-kassa-python-sdk` declares `VatRate.RATE_22`
 * and `VatRate.RATE_122`, while `Komtet/komtet-kassa-php-sdk` did not yet publish matching
 * constants. Public excerpts disagreed on raw JSON wire encoding (`"122"` vs `"22/122"`);
 * keep `"22"` / `"122"` consistent with existing numeric codes until verified in Komtet sandbox.
 */
const KOMTET_VAT_TABLE: CloudKktVatRateTable<string> = {
	none: "no",
	vat0: "0",
	vat5: "5",
	vat7: "7",
	vat5_105: "105",
	vat7_107: "107",
	vat10: "10",
	vat10_110: "110",
	vat20: "20",
	vat20_120: "120",
	vat22: "22",
	vat22_122: "122",
};

export const mapVatRateToKomtetVat = createCloudKktVatMapper(
	"komtet_kassa",
	"Комтет Касса (РФ)",
	KOMTET_VAT_TABLE,
);

export function computeKomtetHmacMd5(
	method: "GET" | "POST",
	fullUrl: string,
	body: string,
	secretKey: string,
): string {
	return crypto
		.createHmac("md5", secretKey)
		.update(`${method}${fullUrl}${body}`, "utf8")
		.digest("hex");
}

function mapKomtetTaxSystem(taxSystem: CloudKktTaxSystem): number {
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

function mapKomtetIntent(opType: CloudKktOperationType): string {
	switch (opType) {
		case "income":
			return "sell";
		case "income_return":
			return "sellReturn";
		case "expense":
			return "buy";
		case "expense_return":
			return "buyReturn";
	}
}

function mapKomtetPaymentMethod(method: CloudKktPaymentMethod): string {
	switch (method) {
		case "full_prepayment":
			return "full_prepayment";
		case "prepayment":
			return "pre_payment";
		case "advance":
			return "advance";
		case "partial_payment_and_credit":
			return "credit_part";
		case "credit_handover":
			return "credit";
		case "credit_payment":
			return "credit_pay";
		case "full_payment":
		default:
			return "full_payment";
	}
}

function mapKomtetSubject(subject: CloudKktPaymentSubject): string {
	switch (subject) {
		case "commodity":
		case "goods_with_marking":
		case "goods_without_marking":
		case "excisable_goods_with_marking":
		case "excisable_goods_without_marking":
			return "product";
		case "job":
			return "work";
		case "payment":
			return "payment";
		case "service":
		default:
			return "service";
	}
}

export class KomtetKassaAdapter implements ICloudKktProviderAdapter {
	readonly providerCode = "komtet_kassa" as const;
	private readonly baseUrl: string;

	constructor(private readonly config: KomtetKassaAdapterConfig) {
		if (!config.shopId.trim() || !config.secretKey.trim() || !config.queueId.trim()) {
			throw new CloudKktConfigError(
				"komtet_kassa",
				"Комтет Касса требует shopId, secretKey и queueId.",
			);
		}
		this.baseUrl = (config.baseUrl || KOMTET_DEFAULT_BASE_URL).replace(/\/+$/, "");
	}

	async createReceipt(input: CloudKktReceiptInput): Promise<CloudKktDispatchResult> {
		const allocated = allocateCloudKktReceiptWithHamilton(this.providerCode, input);
		const nowIso = new Date().toISOString();

		const positions = allocated.lines.map((line) => {
			const { quantity, price } = resolveCloudKktWireQuantityAndPrice(line, 2, false);
			return {
				name: line.name.slice(0, 128),
				price,
				quantity,
				total: kopecksToJsonRubleNumber(line.netKopecks),
				vat: mapVatRateToKomtetVat(line.vatRate),
				calculation_method: mapKomtetPaymentMethod(line.paymentMethod),
				calculation_subject: mapKomtetSubject(line.paymentSubject),
				measure: line.tag2108,
				measure_name: formatCloudKktMeasureRu(line.measure),
				...(line.markingCode ? { nomenclature_code: line.markingCode } : {}),
			};
		});

		const payments: Array<{ type: string; sum: number }> = [];
		if (allocated.tenders.cashKopecks > 0n) {
			payments.push({
				type: "cash",
				sum: kopecksToJsonRubleNumber(allocated.tenders.cashKopecks),
			});
		}
		const nonCash = allocated.tenders.cardKopecks + allocated.tenders.sbpKopecks;
		if (nonCash > 0n) {
			payments.push({
				type: "card",
				sum: kopecksToJsonRubleNumber(nonCash),
			});
		}
		if (allocated.tenders.advanceKopecks > 0n) {
			payments.push({
				type: "prepayment",
				sum: kopecksToJsonRubleNumber(allocated.tenders.advanceKopecks),
			});
		}
		if (allocated.tenders.creditKopecks > 0n) {
			payments.push({
				type: "credit",
				sum: kopecksToJsonRubleNumber(allocated.tenders.creditKopecks),
			});
		}

		const bodyObj = {
			task_id: input.externalRequestId,
			external_id: input.externalRequestId,
			intent: mapKomtetIntent(input.operationType),
			tax_system: mapKomtetTaxSystem(input.taxSystem),
			user: input.customerContact,
			print: false,
			...(input.callbackUrl ? { callback_url: input.callbackUrl } : {}),
			...(input.paymentAddress ? { payment_address: input.paymentAddress } : {}),
			...(input.cashierName
				? {
						cashier: {
							name: input.cashierName,
							...(input.cashierInn ? { inn: input.cashierInn } : {}),
						},
					}
				: {}),
			positions,
			payments,
		};

		const fullUrl = `${this.baseUrl}/api/shop/v1/queues/${encodeURIComponent(this.config.queueId)}/task`;
		const bodyStr = JSON.stringify(bodyObj);
		const signature = computeKomtetHmacMd5(
			"POST",
			fullUrl,
			bodyStr,
			this.config.secretKey.trim(),
		);

		const res = await ssrfSafeCloudKktFetch(
			this.providerCode,
			buildCloudKktTenantCircuitKey(
				input.organizationId || this.config.organizationId,
				this.providerCode,
				"receipt",
			),
			fullUrl,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
					Authorization: this.config.shopId.trim(),
					"X-HMAC-Signature": signature,
				},
				body: bodyStr,
			},
			this.config.transport,
		);

		if (!res.ok) {
			return {
				providerCode: this.providerCode,
				success: false,
				status: "failed",
				externalRequestId: input.externalRequestId,
				receiptIssuedAt: nowIso,
				totalNetKopecks: allocated.totalNetKopecks,
				vatTotals: allocated.ffd12Summary.tag1115_vatTotals,
				withoutVatArt149Kopecks: allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
				errorCode: `KOMTET_HTTP_${res.status}`,
				errorMessage:
					readStringProp(res.data, "error_description") ??
					readStringProp(res.data, "message") ??
					`Комтет Касса вернула ошибку (HTTP ${res.status}).`,
			};
		}

		const providerReceiptId =
			readStringProp(res.data, "id") ??
			readStringProp(res.data, "task_id") ??
			input.externalRequestId;
		const fiscalData = isPlainRecord(res.data.fiscal_data)
			? res.data.fiscal_data
			: res.data;
		const fnSerial = readStringProp(fiscalData, "fn_number");
		const fiscalDocumentNumber = readStringProp(fiscalData, "i");
		const fiscalSign = readStringProp(fiscalData, "fp");
		const state = readStringProp(res.data, "state");
		const isDone =
			state === "done" &&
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

	async getReceiptStatus(providerReceiptId: string): Promise<CloudKktStatusResult> {
		const fullUrl = `${this.baseUrl}/api/shop/v1/tasks/${encodeURIComponent(providerReceiptId)}`;
		const signature = computeKomtetHmacMd5(
			"GET",
			fullUrl,
			"",
			this.config.secretKey.trim(),
		);
		const res = await ssrfSafeCloudKktFetch(
			this.providerCode,
			buildCloudKktTenantCircuitKey(
				this.config.organizationId,
				this.providerCode,
				"status",
			),
			fullUrl,
			{
				method: "GET",
				headers: {
					Accept: "application/json",
					Authorization: this.config.shopId.trim(),
					"X-HMAC-Signature": signature,
				},
			},
			this.config.transport,
		);

		if (!res.ok) {
			return {
				providerCode: this.providerCode,
				providerReceiptId,
				status: "failed",
				errorMessage: `Комтет Касса status HTTP ${res.status}`,
			};
		}

		const state = readStringProp(res.data, "state");
		const fiscalData = isPlainRecord(res.data.fiscal_data)
			? res.data.fiscal_data
			: res.data;
		const fnSerial = readStringProp(fiscalData, "fn_number");
		const fiscalDocumentNumber = readStringProp(fiscalData, "i");
		const fiscalSign = readStringProp(fiscalData, "fp");
		const status: "printed" | "pending" | "failed" =
			state === "error"
				? "failed"
				: state === "done" &&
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
			errorMessage: readStringProp(res.data, "error_description"),
		};
	}

	verifyWebhook(input: CloudKktWebhookVerifyInput): CloudKktWebhookEvent {
		const provided = readHeaderCaseInsensitive(input.headers, "X-HMAC-Signature");
		if (!provided) {
			throw new CloudKktWebhookAuthError(
				this.providerCode,
				"Отсутствует заголовок X-HMAC-Signature Комтет Кассы.",
			);
		}
		const callbackUrl = this.config.webhookUrlForVerify?.trim();
		if (!callbackUrl) {
			throw new CloudKktWebhookAuthError(
				this.providerCode,
				"Не задан webhookUrlForVerify для проверки подписи вебхука Комтет Кассы.",
			);
		}
		const expected = computeKomtetHmacMd5(
			"POST",
			callbackUrl,
			input.rawBodyBuffer.toString("utf8"),
			this.config.secretKey.trim(),
		);
		if (!timingSafeHexOrUtf8Equal(provided.toLowerCase(), expected.toLowerCase())) {
			throw new CloudKktWebhookAuthError(
				this.providerCode,
				"Некорректная HMAC-MD5 подпись вебхука Комтет Кассы.",
			);
		}
		const state = readStringProp(input.parsedBody, "state");
		const fiscalData = isPlainRecord(input.parsedBody.fiscal_data)
			? input.parsedBody.fiscal_data
			: input.parsedBody;
		const fnSerial = readStringProp(fiscalData, "fn_number");
		const fiscalDocumentNumber = readStringProp(fiscalData, "i");
		const fiscalSign = readStringProp(fiscalData, "fp");
		const status: "printed" | "pending" | "failed" =
			state === "error"
				? "failed"
				: state === "done" &&
						hasCompleteFiscalTriplet({ fnSerial, fiscalDocumentNumber, fiscalSign })
					? "printed"
					: "pending";
		return {
			providerCode: this.providerCode,
			providerReceiptId:
				readStringProp(input.parsedBody, "id") ??
				readStringProp(input.parsedBody, "task_id") ??
				"unknown",
			externalRequestId: readStringProp(input.parsedBody, "external_id"),
			status,
			fnSerial,
			fiscalDocumentNumber,
			fiscalSign,
			issuedAtIso: new Date().toISOString(),
		};
	}

	async healthProbe(): Promise<CloudKktHealthProbeResult> {
		const startedAt = Date.now();
		const fullUrl = `${this.baseUrl}/api/shop/v1/queues/${encodeURIComponent(this.config.queueId)}`;
		const signature = computeKomtetHmacMd5(
			"GET",
			fullUrl,
			"",
			this.config.secretKey.trim(),
		);
		try {
			const res = await ssrfSafeCloudKktFetch(
				this.providerCode,
				buildCloudKktTenantCircuitKey(
					this.config.organizationId,
					this.providerCode,
					"probe",
				),
				fullUrl,
				{
					method: "GET",
					headers: {
						Accept: "application/json",
						Authorization: this.config.shopId.trim(),
						"X-HMAC-Signature": signature,
					},
				},
				this.config.transport,
			);
			return {
				providerCode: this.providerCode,
				ok: res.ok,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: res.ok
					? "Связь с облачной кассой Комтет Касса работает."
					: `Комтет Касса вернула ошибку (HTTP ${res.status}).`,
				...(res.ok ? {} : { errorCode: `HTTP_${res.status}` }),
			};
		} catch (err: unknown) {
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: "Нет связи с облачной кассой Комтет Касса.",
				errorCode: err instanceof Error ? err.message : "PROBE_FAILED",
			};
		}
	}
}
