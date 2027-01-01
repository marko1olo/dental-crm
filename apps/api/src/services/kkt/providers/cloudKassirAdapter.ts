/**
 * cloudKassirAdapter.ts — CloudKassir (CloudPayments KKT) Adapter (W51 / H-25).
 *
 * Protocol:
 * - Base URL: `https://api.cloudpayments.ru`
 * - Auth: HTTP Basic (`publicId:apiSecret`) + `X-Request-ID` idempotency header
 * - Receipt: `POST /kkt/receipt`
 * - Status: `POST /kkt/receipt/status/get`
 * - Webhook HMAC: `Content-HMAC` / `X-Content-HMAC` (Base64 HMAC-SHA256 of raw body with `apiSecret`)
 * - Tax codes: `null` (Без НДС ст. 149), `0`, `5`, `7`, `105`, `107`, `10`, `110`, `20`, `120`, `22`, `122`
 */

import crypto from "node:crypto";
import {
	allocateCloudKktReceiptWithHamilton,
	buildCloudKktTenantCircuitKey,
	CloudKktConfigError,
	CloudKktGatewayError,
	type CloudKktDispatchResult,
	type CloudKktHealthProbeResult,
	type CloudKktHttpTransportOptions,
	type CloudKktOperationType,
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

export const CLOUD_KASSIR_DEFAULT_BASE_URL = "https://api.cloudpayments.ru";

export interface CloudKassirAdapterConfig {
	readonly organizationId?: string | undefined;
	readonly publicId: string;
	readonly apiSecret: string;
	readonly baseUrl?: string | undefined;
	readonly transport?: CloudKktHttpTransportOptions | undefined;
}

const CLOUD_KASSIR_VAT_TABLE: CloudKktVatRateTable<number | null> = {
	none: null,
	vat0: 0,
	vat5: 5,
	vat7: 7,
	vat5_105: 105,
	vat7_107: 107,
	vat10: 10,
	vat10_110: 110,
	vat20: 20,
	vat20_120: 120,
	vat22: 22,
	vat22_122: 122,
};

/**
 * Maps canonical Hamilton VAT rate to CloudKassir (RF) `vat` value:
 * https://cloudkassir.ru/ (API Кассы, effective 01.01.2026: 22 and 122 added).
 */
export const mapVatRateToCloudKassirVat = createCloudKktVatMapper(
	"cloud_kassir",
	"CloudKassir (РФ)",
	CLOUD_KASSIR_VAT_TABLE,
);

function mapCloudKassirTaxationSystem(taxSystem: CloudKktTaxSystem): number {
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

function mapCloudKassirReceiptType(op: CloudKktOperationType): string {
	switch (op) {
		case "income":
			return "Income";
		case "income_return":
			return "IncomeReturn";
		case "expense":
			return "Expense";
		case "expense_return":
			return "ExpenseReturn";
	}
}

export function computeCloudKassirHmacBase64(
	rawBody: Buffer | string,
	apiSecret: string,
): string {
	return crypto
		.createHmac("sha256", apiSecret)
		.update(rawBody)
		.digest("base64");
}

export class CloudKassirAdapter implements ICloudKktProviderAdapter {
	readonly providerCode = "cloud_kassir" as const;
	private readonly baseUrl: string;
	private readonly authHeader: string;

	constructor(private readonly config: CloudKassirAdapterConfig) {
		if (!config.publicId.trim() || !config.apiSecret.trim()) {
			throw new CloudKktConfigError(
				"cloud_kassir",
				"CloudKassir требует publicId и apiSecret.",
			);
		}
		this.baseUrl = (config.baseUrl || CLOUD_KASSIR_DEFAULT_BASE_URL).replace(/\/+$/, "");
		this.authHeader = `Basic ${Buffer.from(
			`${config.publicId.trim()}:${config.apiSecret.trim()}`,
			"utf8",
		).toString("base64")}`;
	}

	async createReceipt(input: CloudKktReceiptInput): Promise<CloudKktDispatchResult> {
		const allocated = allocateCloudKktReceiptWithHamilton(this.providerCode, input);
		const calculationPlace = (input.paymentPlace || input.paymentAddress || "").trim();
		if (!calculationPlace) {
			throw new CloudKktGatewayError(
				this.providerCode,
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				"Не указано место расчётов (CalculationPlace / paymentAddress) для CloudKassir.",
				400,
			);
		}
		const nowIso = new Date().toISOString();
		const isEmail = input.customerContact.includes("@");

		// WebTruth (https://cloudkassir.ru/ & https://developers.cloudpayments.ru):
		// - `UnitCode`: «Мера количества предмета расчета (тег ОФД 2108)» — `0` = шт/ед., `10` = г, `11` = кг,
		//   `12` = т, `20` = см, ... (replaces legacy `MeasurementUnit`; NOT OKEI `796`).
		// - `RawMarkCode`: TOP-LEVEL item field («Код маркировки (тег ОФД 2000 для ФФД 1.2)»), NOT nested in `ProductCodeData`!
		// - `ProductCodeData`: `{ CodeProductNomenclature: "<HEX>" }` (tag OFD 1162 HEX barcode).
		// - Note: `markCodeInfo` is ATOL Online v5, NOT CloudKassir.
		const items = allocated.lines.map((line) => {
			const { quantity, price } = resolveCloudKktWireQuantityAndPrice(line, 2, false);
			const rawMarking = line.markingCode?.trim();
			return {
				label: line.name.slice(0, 128),
				price,
				quantity,
				amount: kopecksToJsonRubleNumber(line.netKopecks),
				vat: mapVatRateToCloudKassirVat(line.vatRate),
				method: line.tag1214,
				object: line.tag1212,
				measurementUnit: formatCloudKktMeasureRu(line.measure),
				UnitCode: line.tag2108,
				...(rawMarking
					? {
							RawMarkCode: rawMarking,
							ProductCodeData: {
								CodeProductNomenclature: Buffer.from(rawMarking, "utf8").toString("hex"),
							},
						}
					: {}),
			};
		});

		const electronicKopecks =
			allocated.tenders.cardKopecks + allocated.tenders.sbpKopecks;

		const requestBody = {
			Inn: input.companyInn,
			Type: mapCloudKassirReceiptType(input.operationType),
			InvoiceId: input.externalRequestId,
			AccountId: input.organizationId,
			CustomerReceipt: {
				Items: items,
				TaxationSystem: mapCloudKassirTaxationSystem(input.taxSystem),
				CalculationPlace: calculationPlace,
				...(isEmail
					? { Email: input.customerContact }
					: { Phone: input.customerContact }),
				...(input.customerName || input.customerInn
					? {
							CustomerInfo: input.customerName,
							CustomerInn: input.customerInn,
						}
					: {}),
				...(input.cashierName
					? {
							Cashier: input.cashierName,
							CashierInn: input.cashierInn,
						}
					: {}),
				...(input.additionalAttribute1192
					? { AdditionalCheckProps: input.additionalAttribute1192.slice(0, 16) }
					: {}),
				Amounts: {
					Electronic: kopecksToJsonRubleNumber(electronicKopecks),
					Cash: kopecksToJsonRubleNumber(allocated.tenders.cashKopecks),
					AdvancePayment: kopecksToJsonRubleNumber(allocated.tenders.advanceKopecks),
					Credit: kopecksToJsonRubleNumber(allocated.tenders.creditKopecks),
					Provision: 0,
				},
			},
		};

		const res = await ssrfSafeCloudKktFetch(
			this.providerCode,
			buildCloudKktTenantCircuitKey(
				input.organizationId || this.config.organizationId,
				this.providerCode,
				"receipt",
			),
			`${this.baseUrl}/kkt/receipt`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
					Authorization: this.authHeader,
					"X-Request-ID": input.externalRequestId,
				},
				body: JSON.stringify(requestBody),
			},
			this.config.transport,
		);

		const model = isPlainRecord(res.data.Model) ? res.data.Model : res.data;
		const providerSuccess = res.ok && res.data.Success !== false;
		if (!providerSuccess) {
			return {
				providerCode: this.providerCode,
				success: false,
				status: "failed",
				externalRequestId: input.externalRequestId,
				receiptIssuedAt: nowIso,
				totalNetKopecks: allocated.totalNetKopecks,
				vatTotals: allocated.ffd12Summary.tag1115_vatTotals,
				withoutVatArt149Kopecks: allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
				errorCode: `CLOUD_KASSIR_HTTP_${res.status}`,
				errorMessage:
					readStringProp(res.data, "Message") ??
					`CloudKassir отклонил запрос (HTTP ${res.status}).`,
			};
		}

		const providerReceiptId =
			readStringProp(model, "Id") ??
			readStringProp(model, "ReceiptId") ??
			input.externalRequestId;
		const fnSerial = readStringProp(model, "FnNumber");
		const fiscalDocumentNumber =
			readStringProp(model, "FiscalNumber") ??
			readStringProp(model, "FiscalDocumentNumber");
		const fiscalSign =
			readStringProp(model, "FiscalSign") ??
			readStringProp(model, "FiscalDocumentAttribute");

		const hasFiscalData = Boolean(fnSerial && fiscalDocumentNumber && fiscalSign);

		return {
			providerCode: this.providerCode,
			success: true,
			status: hasFiscalData ? "printed" : "pending",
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
		const res = await ssrfSafeCloudKktFetch(
			this.providerCode,
			buildCloudKktTenantCircuitKey(
				this.config.organizationId,
				this.providerCode,
				"status",
			),
			`${this.baseUrl}/kkt/receipt/status/get`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
					Authorization: this.authHeader,
				},
				body: JSON.stringify({ Id: providerReceiptId }),
			},
			this.config.transport,
		);

		const model = isPlainRecord(res.data.Model) ? res.data.Model : res.data;
		if (!res.ok || res.data.Success === false) {
			return {
				providerCode: this.providerCode,
				providerReceiptId,
				status: "failed",
				errorMessage:
					readStringProp(res.data, "Message") ??
					`CloudKassir status HTTP ${res.status}`,
			};
		}

		const fnSerial = readStringProp(model, "FnNumber");
		const fiscalDocumentNumber =
			readStringProp(model, "FiscalNumber") ??
			readStringProp(model, "FiscalDocumentNumber");
		const fiscalSign =
			readStringProp(model, "FiscalSign") ??
			readStringProp(model, "FiscalDocumentAttribute");

		const isDone = Boolean(fnSerial && fiscalDocumentNumber && fiscalSign);
		return {
			providerCode: this.providerCode,
			providerReceiptId,
			status: isDone ? "printed" : "pending",
			...(fnSerial ? { fnSerial } : {}),
			...(fiscalDocumentNumber ? { fiscalDocumentNumber } : {}),
			...(fiscalSign ? { fiscalSign } : {}),
			receiptIssuedAt: readStringProp(model, "DateTime"),
		};
	}

	verifyWebhook(input: CloudKktWebhookVerifyInput): CloudKktWebhookEvent {
		const provided =
			readHeaderCaseInsensitive(input.headers, "Content-HMAC") ??
			readHeaderCaseInsensitive(input.headers, "X-Content-HMAC");
		if (!provided) {
			throw new CloudKktWebhookAuthError(
				this.providerCode,
				"Отсутствует заголовок Content-HMAC CloudKassir.",
			);
		}
		const expected = computeCloudKassirHmacBase64(
			input.rawBodyBuffer,
			this.config.apiSecret.trim(),
		);
		if (!timingSafeHexOrUtf8Equal(provided, expected)) {
			throw new CloudKktWebhookAuthError(
				this.providerCode,
				"Некорректная HMAC-SHA256 подпись вебхука CloudKassir.",
			);
		}

		const providerReceiptId =
			readStringProp(input.parsedBody, "Id") ??
			readStringProp(input.parsedBody, "ReceiptId") ??
			"unknown";
		const errorCode = readStringProp(input.parsedBody, "ErrorCode");
		const fnSerial = readStringProp(input.parsedBody, "FnNumber");
		const fiscalDocumentNumber =
			readStringProp(input.parsedBody, "FiscalNumber") ??
			readStringProp(input.parsedBody, "FiscalDocumentNumber");
		const fiscalSign =
			readStringProp(input.parsedBody, "FiscalSign") ??
			readStringProp(input.parsedBody, "FiscalDocumentAttribute");
		const status: "printed" | "pending" | "failed" =
			errorCode && errorCode !== "0"
				? "failed"
				: hasCompleteFiscalTriplet({ fnSerial, fiscalDocumentNumber, fiscalSign })
					? "printed"
					: "pending";

		return {
			providerCode: this.providerCode,
			providerReceiptId,
			externalRequestId: readStringProp(input.parsedBody, "InvoiceId"),
			status,
			fnSerial,
			fiscalDocumentNumber,
			fiscalSign,
			issuedAtIso:
				readStringProp(input.parsedBody, "DateTime") ??
				new Date().toISOString(),
		};
	}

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
				`${this.baseUrl}/test`,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: this.authHeader,
					},
					body: "{}",
				},
				this.config.transport,
			);
			const latencyMs = Date.now() - startedAt;
			const ok = res.ok && res.data.Success !== false;
			return {
				providerCode: this.providerCode,
				ok,
				latencyMs,
				humanMessageRu: ok
					? "Связь с облачной кассой CloudKassir работает."
					: `CloudKassir отклонил проверку (HTTP ${res.status}).`,
				...(ok ? {} : { errorCode: `HTTP_${res.status}` }),
			};
		} catch (err: unknown) {
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: "Нет связи с облачной кассой CloudKassir.",
				errorCode: err instanceof Error ? err.message : "PROBE_FAILED",
			};
		}
	}
}
