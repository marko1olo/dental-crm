/**
 * modulKassaAdapter.ts — ModulKassa (service.modulpos.ru) Cloud KKT Adapter (W51 / H-25).
 *
 * Protocol:
 * - Base URL: `https://service.modulpos.ru/api/fn/v1`
 * - Auth: HTTP Basic (`username:password`)
 * - Create receipt: `POST /doc` (with `X-Request-ID`)
 * - Poll status: `GET /doc/{docId}/status`
 * - Uses `formatInClinicTz` from `@dental/shared/time/clinicTime` for `checkoutDateTime`
 */

import crypto from "node:crypto";
import { resolveValidIanaTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz } from "@dental/shared/time/clinicTime";
import {
	allocateCloudKktReceiptWithHamilton,
	buildCloudKktTenantCircuitKey,
	CloudKktConfigError,
	type CloudKktDispatchResult,
	type CloudKktHealthProbeResult,
	type CloudKktHttpTransportOptions,
	type CloudKktMeasure,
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
	hasCompleteFiscalTriplet,
	type ICloudKktProviderAdapter,
	isPlainRecord,
	kopecksToJsonRubleNumber,
	mapCloudKktMeasure,
	readHeaderCaseInsensitive,
	readStringProp,
	resolveCloudKktWireQuantityAndPrice,
	ssrfSafeCloudKktFetch,
	timingSafeHexOrUtf8Equal,
} from "./cloudKktTypes.js";

export const MODUL_KASSA_DEFAULT_BASE_URL = "https://service.modulpos.ru/api/fn/v1";

export interface ModulKassaAdapterConfig {
	readonly organizationId?: string | undefined;
	readonly username: string;
	readonly password: string;
	readonly retailPointId?: string | undefined;
	readonly webhookSecret?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly transport?: CloudKktHttpTransportOptions | undefined;
}

/**
 * ModulKassa API `measure` enum (https://modulkassa.ru/api/fn/v1/doc).
 */
const MODUL_KASSA_MEASURE_TABLE: Readonly<Record<CloudKktMeasure, string>> = {
	piece: "pcs",
	gram: "g",
	kilogram: "kg",
	milliliter: "mltr",
	liter: "ltr",
	day: "days",
	hour: "h",
	minute: "min",
	other: "other",
};

const MODUL_KASSA_VAT_TABLE: CloudKktVatRateTable<{
	readonly vatTag: number;
	readonly vatCode: string;
}> = {
	none: { vatTag: 1105, vatCode: "NONE" },
	vat0: { vatTag: 1104, vatCode: "VAT0" },
	vat5: { vatTag: 1109, vatCode: "VAT5" },
	vat7: { vatTag: 1110, vatCode: "VAT7" },
	vat5_105: { vatTag: 1111, vatCode: "VAT5_105" },
	vat7_107: { vatTag: 1112, vatCode: "VAT7_107" },
	vat10: { vatTag: 1103, vatCode: "VAT10" },
	vat10_110: { vatTag: 1107, vatCode: "VAT10_110" },
	vat20: { vatTag: 1102, vatCode: "VAT20" },
	vat20_120: { vatTag: 1106, vatCode: "VAT20_120" },
	vat22: { vatTag: 1113, vatCode: "VAT22" },
	vat22_122: { vatTag: 1114, vatCode: "VAT22_122" },
};

/**
 * Maps canonical Hamilton VAT rate to ModulKassa `vatTag` (support.modulkassa.ru / api/fn/v1/doc):
 * 1102=20%, 1103=10%, 1104=0%, 1105=NONE, 1106=20/120, 1107=10/110,
 * 1109=5%, 1110=7%, 1111=5/105, 1112=7/107, 1113=22%, 1114=22/122.
 * Note: 1108 is skipped by ModulKassa (unlike PayAnyWay which uses 1108 for 5%).
 */
export const mapVatRateToModulKassaTag = createCloudKktVatMapper(
	"modul_kassa",
	"МодульКасса (РФ)",
	MODUL_KASSA_VAT_TABLE,
);

function mapModulTaxMode(taxSystem: CloudKktTaxSystem): string {
	switch (taxSystem) {
		case "osn":
			return "COMMON";
		case "usn_income":
			return "SIMPLIFIED";
		case "usn_income_expense":
			return "SIMPLIFIED_WITH_EXPENSE";
		case "eshn":
			return "AGRO";
		case "patent":
			return "PATENT";
	}
}

function mapModulDocType(opType: CloudKktOperationType): string {
	switch (opType) {
		case "income":
			return "SALE";
		case "income_return":
			return "RETURN";
		case "expense":
			return "BUY";
		case "expense_return":
			return "BUY_RETURN";
	}
}

function mapModulPaymentMethod(method: CloudKktPaymentMethod): string {
	switch (method) {
		case "full_prepayment":
			return "FULL_PREPAYMENT";
		case "prepayment":
			return "PREPAYMENT";
		case "advance":
			return "ADVANCE";
		case "partial_payment_and_credit":
			return "PARTIAL_CREDIT";
		case "credit_handover":
			return "CREDIT";
		case "credit_payment":
			return "CREDIT_PAYMENT";
		case "full_payment":
		default:
			return "FULL_PAYMENT";
	}
}

function mapModulSubject(subject: CloudKktPaymentSubject): string {
	switch (subject) {
		case "commodity":
		case "goods_with_marking":
		case "goods_without_marking":
		case "excisable_goods_with_marking":
		case "excisable_goods_without_marking":
			return "PRODUCT";
		case "job":
			return "WORK";
		case "payment":
			return "PAYMENT";
		case "service":
		default:
			return "SERVICE";
	}
}

export class ModulKassaAdapter implements ICloudKktProviderAdapter {
	readonly providerCode = "modul_kassa" as const;
	private readonly baseUrl: string;
	private readonly authHeader: string;

	constructor(private readonly config: ModulKassaAdapterConfig) {
		if (!config.username.trim() || !config.password.trim()) {
			throw new CloudKktConfigError(
				"modul_kassa",
				"МодульКасса требует username и password.",
			);
		}
		this.baseUrl = (config.baseUrl || MODUL_KASSA_DEFAULT_BASE_URL).replace(/\/+$/, "");
		this.authHeader = `Basic ${Buffer.from(
			`${config.username.trim()}:${config.password.trim()}`,
			"utf8",
		).toString("base64")}`;
	}

	async createReceipt(input: CloudKktReceiptInput): Promise<CloudKktDispatchResult> {
		const allocated = allocateCloudKktReceiptWithHamilton(this.providerCode, input);
		const tz = resolveValidIanaTimeZone(input.clinicTimeZone ?? DEFAULT_CLINIC_TIMEZONE);
		const checkoutDateTime = formatInClinicTz(new Date(), tz, "ISO_LOCAL");
		const nowIso = new Date().toISOString();
		const isEmail = input.customerContact.includes("@");

		const inventPositions = allocated.lines.map((line) => {
			const vat = mapVatRateToModulKassaTag(line.vatRate);
			const { quantity, price } = resolveCloudKktWireQuantityAndPrice(line, 2, false);
			return {
				name: line.name.slice(0, 128),
				quantity,
				price,
				sum: kopecksToJsonRubleNumber(line.netKopecks),
				vatTag: vat.vatTag,
				vatCode: vat.vatCode,
				paymentMethod: mapModulPaymentMethod(line.paymentMethod),
				paymentObject: mapModulSubject(line.paymentSubject),
				measure: mapCloudKktMeasure(line.measure, MODUL_KASSA_MEASURE_TABLE),
				...(line.markingCode ? { markingCode: line.markingCode } : {}),
			};
		});

		const moneyPositions: Array<{ paymentType: string; sum: number }> = [];
		if (allocated.tenders.cashKopecks > 0n) {
			moneyPositions.push({
				paymentType: "CASH",
				sum: kopecksToJsonRubleNumber(allocated.tenders.cashKopecks),
			});
		}
		const nonCash = allocated.tenders.cardKopecks + allocated.tenders.sbpKopecks;
		if (nonCash > 0n) {
			moneyPositions.push({
				paymentType: "CARD",
				sum: kopecksToJsonRubleNumber(nonCash),
			});
		}
		if (allocated.tenders.advanceKopecks > 0n) {
			moneyPositions.push({
				paymentType: "PREPAID",
				sum: kopecksToJsonRubleNumber(allocated.tenders.advanceKopecks),
			});
		}
		if (allocated.tenders.creditKopecks > 0n) {
			moneyPositions.push({
				paymentType: "CREDIT",
				sum: kopecksToJsonRubleNumber(allocated.tenders.creditKopecks),
			});
		}

		const requestBody = {
			id: input.externalRequestId,
			docNum: input.externalRequestId,
			docType: mapModulDocType(input.operationType),
			checkoutDateTime,
			taxMode: mapModulTaxMode(input.taxSystem),
			...(isEmail
				? { email: input.customerContact }
				: { phone: input.customerContact }),
			printReceipt: false,
			...(this.config.retailPointId ? { retailPointId: this.config.retailPointId } : {}),
			...(input.callbackUrl ? { callbackUrl: input.callbackUrl } : {}),
			...(input.cashierName ? { cashierName: input.cashierName } : {}),
			...(input.cashierInn ? { cashierInn: input.cashierInn } : {}),
			inventPositions,
			moneyPositions,
		};

		const res = await ssrfSafeCloudKktFetch(
			this.providerCode,
			buildCloudKktTenantCircuitKey(
				input.organizationId || this.config.organizationId,
				this.providerCode,
				"receipt",
			),
			`${this.baseUrl}/doc`,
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
				errorCode: `MODUL_KASSA_HTTP_${res.status}`,
				errorMessage:
					readStringProp(res.data, "message") ??
					`МодульКасса вернула ошибку (HTTP ${res.status}).`,
			};
		}

		const fiscalInfo = isPlainRecord(res.data.fiscalInfo)
			? res.data.fiscalInfo
			: res.data;
		const fnSerial = readStringProp(fiscalInfo, "fnNumber");
		const fiscalDocumentNumber = readStringProp(fiscalInfo, "fnDocNumber");
		const fiscalSign = readStringProp(fiscalInfo, "fnDocMark");
		const statusStr = (readStringProp(res.data, "status") ?? "").toUpperCase();
		const isDone =
			(statusStr === "COMPLETED" || statusStr === "PRINTED") &&
			hasCompleteFiscalTriplet({ fnSerial, fiscalDocumentNumber, fiscalSign });

		return {
			providerCode: this.providerCode,
			success: true,
			status: isDone ? "printed" : "pending",
			externalRequestId: input.externalRequestId,
			providerReceiptId: readStringProp(res.data, "id") ?? input.externalRequestId,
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
			`${this.baseUrl}/doc/${encodeURIComponent(providerReceiptId)}/status`,
			{
				method: "GET",
				headers: {
					Accept: "application/json",
					Authorization: this.authHeader,
				},
			},
			this.config.transport,
		);

		if (!res.ok) {
			return {
				providerCode: this.providerCode,
				providerReceiptId,
				status: "failed",
				errorMessage: `МодульКасса status HTTP ${res.status}`,
			};
		}

		const fiscalInfo = isPlainRecord(res.data.fiscalInfo)
			? res.data.fiscalInfo
			: res.data;
		const fnSerial = readStringProp(fiscalInfo, "fnNumber");
		const fiscalDocumentNumber = readStringProp(fiscalInfo, "fnDocNumber");
		const fiscalSign = readStringProp(fiscalInfo, "fnDocMark");
		const statusStr = (readStringProp(res.data, "status") ?? "").toUpperCase();

		const status: "printed" | "pending" | "failed" =
			statusStr === "FAILED"
				? "failed"
				: (statusStr === "COMPLETED" || statusStr === "PRINTED") &&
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
		const expectedSecret = this.config.webhookSecret?.trim();
		if (!expectedSecret) {
			throw new CloudKktWebhookAuthError(
				this.providerCode,
				"Не задан секрет подписи вебхука МодульКассы.",
			);
		}
		const providedSig =
			readHeaderCaseInsensitive(input.headers, "X-Modul-Signature") ??
			readHeaderCaseInsensitive(input.headers, "X-Webhook-Token");
		if (!providedSig) {
			throw new CloudKktWebhookAuthError(
				this.providerCode,
				"Отсутствует подпись вебхука МодульКассы.",
			);
		}
		const computed = cryptoHexHmacSha256(input.rawBodyBuffer, expectedSecret);
		if (
			!timingSafeHexOrUtf8Equal(providedSig.toLowerCase(), computed.toLowerCase()) &&
			!timingSafeHexOrUtf8Equal(providedSig, expectedSecret)
		) {
			throw new CloudKktWebhookAuthError(
				this.providerCode,
				"Некорректная подпись вебхука МодульКассы.",
			);
		}

		const fiscalInfo = isPlainRecord(input.parsedBody.fiscalInfo)
			? input.parsedBody.fiscalInfo
			: input.parsedBody;
		const statusStr = (readStringProp(input.parsedBody, "status") ?? "").toUpperCase();
		const fnSerial = readStringProp(fiscalInfo, "fnNumber");
		const fiscalDocumentNumber = readStringProp(fiscalInfo, "fnDocNumber");
		const fiscalSign = readStringProp(fiscalInfo, "fnDocMark");
		const status: "printed" | "pending" | "failed" =
			statusStr === "FAILED"
				? "failed"
				: (statusStr === "COMPLETED" || statusStr === "PRINTED") &&
						hasCompleteFiscalTriplet({ fnSerial, fiscalDocumentNumber, fiscalSign })
					? "printed"
					: "pending";

		return {
			providerCode: this.providerCode,
			providerReceiptId:
				readStringProp(input.parsedBody, "id") ??
				readStringProp(input.parsedBody, "docNum") ??
				"unknown",
			externalRequestId: readStringProp(input.parsedBody, "docNum"),
			status,
			fnSerial,
			fiscalDocumentNumber,
			fiscalSign,
			issuedAtIso: new Date().toISOString(),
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
				`${this.baseUrl}/status`,
				{
					method: "GET",
					headers: {
						Accept: "application/json",
						Authorization: this.authHeader,
					},
				},
				this.config.transport,
			);
			return {
				providerCode: this.providerCode,
				ok: res.ok,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: res.ok
					? "Связь с облачной кассой МодульКасса работает."
					: `МодульКасса вернула ошибку (HTTP ${res.status}).`,
				...(res.ok ? {} : { errorCode: `HTTP_${res.status}` }),
			};
		} catch (err: unknown) {
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: Date.now() - startedAt,
				humanMessageRu: "Нет связи с облачной кассой МодульКасса.",
				errorCode: err instanceof Error ? err.message : "PROBE_FAILED",
			};
		}
	}
}

function cryptoHexHmacSha256(rawBody: Buffer, secret: string): string {
	return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}
