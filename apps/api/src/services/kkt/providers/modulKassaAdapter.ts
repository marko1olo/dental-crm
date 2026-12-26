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
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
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

export const MODUL_KASSA_DEFAULT_BASE_URL = "https://service.modulpos.ru/api/fn/v1";

export interface ModulKassaAdapterConfig {
	readonly username: string;
	readonly password: string;
	readonly retailPointId?: string | undefined;
	readonly webhookSecret?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly transport?: CloudKktHttpTransportOptions | undefined;
}

/**
 * Maps canonical Hamilton VAT rate to ModulKassa `vatTag` (support.modulkassa.ru / api/fn/v1/doc):
 * 1102=20%, 1103=10%, 1104=0%, 1105=NONE, 1106=20/120, 1107=10/110,
 * 1109=5%, 1110=7%, 1111=5/105, 1112=7/107, 1113=22%, 1114=22/122.
 * Note: 1108 is skipped by ModulKassa (unlike PayAnyWay which uses 1108 for 5%).
 */
export function mapVatRateToModulKassaTag(
	vatRate: CanonicalHamiltonVatRate,
): { readonly vatTag: number; readonly vatCode: string } {
	switch (vatRate) {
		case "none":
			return { vatTag: 1105, vatCode: "NONE" };
		case "vat0":
			return { vatTag: 1104, vatCode: "VAT0" };
		case "vat5":
			return { vatTag: 1109, vatCode: "VAT5" };
		case "vat7":
			return { vatTag: 1110, vatCode: "VAT7" };
		case "vat5_105":
			return { vatTag: 1111, vatCode: "VAT5_105" };
		case "vat7_107":
			return { vatTag: 1112, vatCode: "VAT7_107" };
		case "vat10":
			return { vatTag: 1103, vatCode: "VAT10" };
		case "vat10_110":
			return { vatTag: 1107, vatCode: "VAT10_110" };
		case "vat20":
			return { vatTag: 1102, vatCode: "VAT20" };
		case "vat20_120":
			return { vatTag: 1106, vatCode: "VAT20_120" };
		case "vat22":
			return { vatTag: 1113, vatCode: "VAT22" };
		case "vat22_122":
			return { vatTag: 1114, vatCode: "VAT22_122" };
		case "vat12":
		case "vat12_112":
		default:
			throw new CloudKktGatewayError(
				"modul_kassa",
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				`МодульКасса (РФ) не поддерживает ставку НДС "${String(vatRate)}".`,
				400,
			);
	}
}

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
		const tz = resolveValidIanaTimeZone(input.clinicTimeZone ?? "Europe/Moscow");
		const checkoutDateTime = formatInClinicTz(new Date(), tz, "ISO_LOCAL");
		const nowIso = new Date().toISOString();

		const inventPositions = allocated.lines.map((line) => {
			const vat = mapVatRateToModulKassaTag(line.vatRate);
			return {
				name: line.name.slice(0, 128),
				quantity: Number(line.quantity),
				price: kopecksToJsonRubleNumber(line.unitPriceKopecks),
				sum: kopecksToJsonRubleNumber(line.netKopecks),
				vatTag: vat.vatTag,
				vatCode: vat.vatCode,
				paymentMethod: mapModulPaymentMethod(line.paymentMethod),
				paymentObject: mapModulSubject(line.paymentSubject),
				measure: line.measure === "gram" ? "г" : line.measure === "kilogram" ? "кг" : "шт",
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
			email: input.customerContact,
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
			`cloud_kkt:${input.organizationId}:modul_kassa`,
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
			statusStr === "COMPLETED" ||
			statusStr === "PRINTED" ||
			Boolean(fnSerial && fiscalDocumentNumber && fiscalSign);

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
			"cloud_kkt:modul_kassa:status",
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
				: statusStr === "COMPLETED" ||
						statusStr === "PRINTED" ||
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
		const expectedSecret = this.config.webhookSecret?.trim();
		if (expectedSecret) {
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
		}

		const fiscalInfo = isPlainRecord(input.parsedBody.fiscalInfo)
			? input.parsedBody.fiscalInfo
			: input.parsedBody;
		const statusStr = (readStringProp(input.parsedBody, "status") ?? "").toUpperCase();

		return {
			providerCode: this.providerCode,
			providerReceiptId:
				readStringProp(input.parsedBody, "id") ??
				readStringProp(input.parsedBody, "docNum") ??
				"unknown",
			externalRequestId: readStringProp(input.parsedBody, "docNum"),
			status: statusStr === "FAILED" ? "failed" : "printed",
			fnSerial: readStringProp(fiscalInfo, "fnNumber"),
			fiscalDocumentNumber: readStringProp(fiscalInfo, "fnDocNumber"),
			fiscalSign: readStringProp(fiscalInfo, "fnDocMark"),
			issuedAtIso: new Date().toISOString(),
		};
	}

	async healthProbe(): Promise<CloudKktHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const res = await ssrfSafeCloudKktFetch(
				this.providerCode,
				"cloud_kkt:modul_kassa:probe",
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
