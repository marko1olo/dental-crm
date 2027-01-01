/**
 * ofdRuFermaAdapter.ts — OFD.ru Ferma Cloud KKT REST API Adapter (WebTruth 2026).
 *
 * Official protocol references:
 * - Auth token: `POST https://ferma.ofd.ru/api/Authorization/CreateAuthToken`
 *   (body: `{ Login, Password }`, response: `{ Status: "Success", Data: { AuthToken, ExpirationDateUtc } }`)
 *   https://ofd.ru/baza-znaniy/api-servisa-ferma
 * - Create receipt: `POST https://ferma.ofd.ru/api/kkt/cloud/receipt?AuthToken={token}`
 *   (body: `{ Request: { Inn, Type, InvoiceId, CallbackUrl?, CustomerReceipt } }`)
 * - Check status: `POST https://ferma.ofd.ru/api/kkt/cloud/status?AuthToken={token}`
 *   (body: `{ Request: { ReceiptId } }` or `{ Request: { InvoiceId } }`)
 * - VAT 2026 RF enum values: `VatNo`, `Vat0`, `Vat5`, `Vat7`, `Vat10`, `Vat20`, `Vat22`,
 *   `CalculatedVat5105`, `CalculatedVat7107`, `CalculatedVat10110`, `CalculatedVat20120`, `CalculatedVat22122`.
 * - `PaymentItems[].PaymentType`: `0` cash, `1` electronic/card/SBP, `2` advance/prepayment, `3` credit, `4` counter provision.
 * - `Items[].PaymentType`: tag 1212 subject (`1` commodity, `3` job, `4` service, `10` payment, ...).
 * - `Items[].PaymentMethod`: tag 1214 method (`1`..`7`).
 * - `TaxationSystem`: `Common`, `SimpleIn`, `SimpleInOut`, `UnifiedAgricultural`, `Patent`.
 * - Idempotency: `InvoiceId` (UUIDv7 from caller); duplicate `409` or duplicate error returns idempotent `pending` result.
 *
 * Registered in `CLOUD_KKT_PROVIDER_CODES` and implements `ICloudKktProviderAdapter`.
 * Note: `parseWebhookUnverified` is NOT wired as `verifyWebhook` because Ferma callbacks carry no HMAC header.
 */

import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import { ssrfSafeFetchJson } from "../../openPlatform/ssrfSafeFetch.js";
import {
	allocateCloudKktReceiptWithHamilton,
	buildCloudKktTenantCircuitKey,
	CloudKktGatewayError,
	type CloudKktDispatchResult,
	type CloudKktErrorCode,
	type CloudKktHealthProbeResult,
	type CloudKktHttpResponse,
	type CloudKktHttpTransportOptions,
	type CloudKktMeasure,
	type CloudKktOperationType,
	type CloudKktReceiptInput,
	type CloudKktStatusResult,
	type CloudKktTaxSystem,
	type CloudKktVatRateTable,
	type CloudKktWebhookEvent,
	type CloudKktWebhookVerifyInput,
	createCloudKktVatMapper,
	hasCompleteFiscalTriplet,
	type ICloudKktProviderAdapter,
	isPlainRecord,
	kopecksToJsonRubleNumber,
	mapCloudKktMeasure,
	readStringProp,
	resolveCloudKktWireQuantityAndPrice,
} from "./cloudKktTypes.js";

export const OFD_RU_FERMA_PROVIDER_CODE = "ofd_ru_ferma" as const;
export type OfdRuFermaProviderCode = typeof OFD_RU_FERMA_PROVIDER_CODE;

export const OFD_RU_FERMA_DEFAULT_BASE_URL = "https://ferma.ofd.ru";

const DEFAULT_TIMEOUT_MS = 10_000;
const TOKEN_SAFETY_MARGIN_MS = 60_000;
const DEFAULT_TOKEN_TTL_MS = 60 * 60 * 1000;
const MAX_TOKEN_CACHE_ENTRIES = 256;

interface CachedFermaToken {
	readonly token: string;
	readonly expiresAtMs: number;
}

/**
 * Process-wide bounded token cache shared across short-lived `OfdRuFermaAdapter` instances
 * created per request by `cloudKktFactory`. Keyed by `${organizationId}:${baseUrl}:${login}`.
 */
const FERMA_SHARED_TOKEN_CACHE = new BoundedTtlMap<string, CachedFermaToken>({
	maxEntries: MAX_TOKEN_CACHE_ENTRIES,
	ttlMs: DEFAULT_TOKEN_TTL_MS,
});

export interface OfdRuFermaAdapterConfig {
	readonly organizationId?: string | undefined;
	readonly login: string;
	readonly password: string;
	readonly baseUrl?: string | undefined;
	readonly transport?: CloudKktHttpTransportOptions | undefined;
	readonly clock?: (() => number) | undefined;
}

export class OfdRuFermaGatewayError extends CloudKktGatewayError {
	override readonly providerCode: OfdRuFermaProviderCode =
		OFD_RU_FERMA_PROVIDER_CODE;

	constructor(code: CloudKktErrorCode, message: string, statusCode = 502) {
		super(OFD_RU_FERMA_PROVIDER_CODE, code, message, statusCode);
		this.name = "OfdRuFermaGatewayError";
	}
}

export class OfdRuFermaConfigError extends OfdRuFermaGatewayError {
	constructor(message: string) {
		super("CLOUD_KKT_NOT_CONFIGURED", message, 501);
		this.name = "OfdRuFermaConfigError";
	}
}

export interface OfdRuFermaDispatchResult
	extends Omit<CloudKktDispatchResult, "providerCode"> {
	readonly providerCode: OfdRuFermaProviderCode;
	readonly idempotentDuplicate?: boolean | undefined;
}

export interface OfdRuFermaStatusResult
	extends Omit<CloudKktStatusResult, "providerCode"> {
	readonly providerCode: OfdRuFermaProviderCode;
	readonly ofdReceiptUrl?: string | undefined;
	readonly statusCode?: number | undefined;
	readonly statusName?: string | undefined;
}

export interface OfdRuFermaHealthProbeResult
	extends Omit<CloudKktHealthProbeResult, "providerCode"> {
	readonly providerCode: OfdRuFermaProviderCode;
}

export interface OfdRuFermaWebhookEvent
	extends Omit<CloudKktWebhookEvent, "providerCode"> {
	readonly providerCode: OfdRuFermaProviderCode;
	readonly ofdReceiptUrl?: string | undefined;
}

/**
 * OFD.ru Ferma `Measure` enum (https://ofd.ru/baza-znaniy/api-servisa-ferma).
 */
const FERMA_MEASURE_TABLE: Readonly<Record<CloudKktMeasure, string>> = {
	piece: "PIECE",
	gram: "GRAM",
	kilogram: "KILOGRAM",
	milliliter: "MILLILITER",
	liter: "LITER",
	day: "DAY",
	hour: "HOUR",
	minute: "MINUTE",
	other: "OTHER",
};

function mapMeasureToFerma(measure: CloudKktMeasure): string {
	return mapCloudKktMeasure(measure, FERMA_MEASURE_TABLE);
}

export type OfdRuFermaVatEnum =
	| "VatNo"
	| "Vat0"
	| "Vat5"
	| "Vat7"
	| "Vat10"
	| "Vat20"
	| "Vat22"
	| "CalculatedVat5105"
	| "CalculatedVat7107"
	| "CalculatedVat10110"
	| "CalculatedVat20120"
	| "CalculatedVat22122";

const OFD_RU_FERMA_VAT_TABLE: CloudKktVatRateTable<OfdRuFermaVatEnum> = {
	none: "VatNo",
	vat0: "Vat0",
	vat5: "Vat5",
	vat7: "Vat7",
	vat5_105: "CalculatedVat5105",
	vat7_107: "CalculatedVat7107",
	vat10: "Vat10",
	vat10_110: "CalculatedVat10110",
	vat20: "Vat20",
	vat20_120: "CalculatedVat20120",
	vat22: "Vat22",
	vat22_122: "CalculatedVat22122",
};

/**
 * Maps canonical Hamilton VAT rate to OFD.ru Ferma `Vat` enum (effective 01.01.2026).
 */
export const mapVatRateToFermaVat = createCloudKktVatMapper(
	OFD_RU_FERMA_PROVIDER_CODE,
	"OFD.ru Ferma",
	OFD_RU_FERMA_VAT_TABLE,
	(message) =>
		new OfdRuFermaGatewayError("CLOUD_KKT_FISCAL_INVARIANT_ERROR", message, 400),
);

export type OfdRuFermaTaxationSystem =
	| "Common"
	| "SimpleIn"
	| "SimpleInOut"
	| "UnifiedAgricultural"
	| "Patent";

export function mapTaxSystemToFerma(
	taxSystem: CloudKktTaxSystem,
): OfdRuFermaTaxationSystem {
	switch (taxSystem) {
		case "osn":
			return "Common";
		case "usn_income":
			return "SimpleIn";
		case "usn_income_expense":
			return "SimpleInOut";
		case "eshn":
			return "UnifiedAgricultural";
		case "patent":
			return "Patent";
	}
}

function mapOperationTypeToFerma(op: CloudKktOperationType): string {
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

function parseFermaUtcExpiryMs(raw: string | undefined, nowMs: number): number {
	if (!raw) return nowMs + DEFAULT_TOKEN_TTL_MS;
	const trimmed = raw.trim();
	const normalized =
		trimmed.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(trimmed)
			? trimmed
			: `${trimmed}Z`;
	const parsed = Date.parse(normalized);
	if (!Number.isFinite(parsed)) {
		return nowMs + DEFAULT_TOKEN_TTL_MS;
	}
	return parsed;
}

function extractFermaError(data: Record<string, unknown>): {
	readonly code?: number | undefined;
	readonly message?: string | undefined;
} {
	const errObj = isPlainRecord(data.Error) ? data.Error : undefined;
	if (!errObj) {
		return {
			message: readStringProp(data, "Message") ?? readStringProp(data, "ErrorMessage"),
		};
	}
	const rawCode = errObj.Code;
	const code =
		typeof rawCode === "number" && Number.isFinite(rawCode)
			? rawCode
			: typeof rawCode === "string" && /^\d+$/.test(rawCode.trim())
				? Number.parseInt(rawCode.trim(), 10)
				: undefined;
	return {
		code,
		message: readStringProp(errObj, "Message"),
	};
}

function isFermaAuthError(status: number, data: Record<string, unknown>): boolean {
	if (status === 401 || status === 403) return true;
	const { code, message } = extractFermaError(data);
	if (code === 1001 || code === 1002 || code === 1003) return true;
	if (message && /authtoken|токен авторизации|unauthorized/i.test(message)) {
		return true;
	}
	return false;
}

function isFermaDuplicateInvoice(
	status: number,
	data: Record<string, unknown>,
): boolean {
	if (status === 409) return true;
	const { code, message } = extractFermaError(data);
	if (code === 1018 || code === 1020) return true;
	if (
		message &&
		/(duplicate|already\s+exists|уже\s+существует|дубл[иья])/i.test(message) &&
		/invoice|чек|документ/i.test(message)
	) {
		return true;
	}
	return false;
}

function sanitizeFermaErrorMessage(message: string | undefined): string | undefined {
	if (!message) return undefined;
	return message.replace(/AuthToken=[^&\s"']+/gi, "AuthToken=[REDACTED]");
}

function readStatusCodeInt(data: Record<string, unknown>): number | undefined {
	const raw = data.StatusCode;
	if (typeof raw === "number" && Number.isInteger(raw)) return raw;
	if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) {
		return Number.parseInt(raw.trim(), 10);
	}
	return undefined;
}

async function ssrfSafeFermaFetch(
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: CloudKktHttpTransportOptions = {},
): Promise<CloudKktHttpResponse> {
	const result = await ssrfSafeFetchJson({
		circuitKey,
		url: rawUrl,
		init,
		fetchFn: transport.fetchFn,
		timeoutMs: transport.timeoutMs ?? DEFAULT_TIMEOUT_MS,
		allowTestLoopback: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
		circuitBreakerOptions: transport.circuitBreakerOptions,
		classifyFailureReason: (status) => `OFD.ru Ferma HTTP ${status}`,
		defaultBlockedMessage: "Адрес облачной кассы OFD.ru Ferma заблокирован политикой безопасности.",
		logMessage: "Non-JSON response received from OFD.ru Ferma",
		onSsrfBlocked: (message) =>
			new OfdRuFermaGatewayError("CLOUD_KKT_SSRF_BLOCKED", message, 403),
	});
	return {
		ok: result.ok,
		status: result.status,
		data: result.data,
		rawText: result.rawText,
	};
}

function allocateFermaReceipt(input: CloudKktReceiptInput) {
	return allocateCloudKktReceiptWithHamilton(OFD_RU_FERMA_PROVIDER_CODE, input, {
		createError: (code, message, statusCode) =>
			new OfdRuFermaGatewayError(code, message, statusCode),
		missingContactMessage:
			"Не указан контакт покупателя (телефон или email) для OFD.ru Ferma.",
		unsupportedTaxSystemMessage: (taxSystem) =>
			`OFD.ru Ferma не поддерживает систему налогообложения "${String(taxSystem)}".`,
		fallbackErrorMessage: "Ошибка расчёта позиций кассового чека.",
	});
}

export class OfdRuFermaAdapter implements ICloudKktProviderAdapter {
	readonly providerCode = OFD_RU_FERMA_PROVIDER_CODE;
	private readonly baseUrl: string;
	private readonly clock: () => number;
	private lastOrganizationId: string | undefined;

	constructor(private readonly config: OfdRuFermaAdapterConfig) {
		if (!config.login.trim() || !config.password.trim()) {
			throw new OfdRuFermaConfigError(
				"Для подключения OFD.ru Ferma нужны логин и пароль интеграции.",
			);
		}
		this.baseUrl = (config.baseUrl?.trim() || OFD_RU_FERMA_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
		this.clock = config.clock ?? Date.now;
		this.lastOrganizationId = config.organizationId?.trim() || undefined;
	}

	private buildTokenCacheKey(organizationId: string | undefined): string {
		const tenantKey = organizationId?.trim() || "unscoped";
		return `${tenantKey}:${this.baseUrl}:${this.config.login.trim()}`;
	}

	private async getAuthToken(
		circuitKey: string,
		cacheKey: string,
		forceRefresh = false,
	): Promise<string> {
		const nowMs = this.clock();
		if (!forceRefresh) {
			const cached = FERMA_SHARED_TOKEN_CACHE.get(cacheKey);
			if (cached && cached.expiresAtMs - TOKEN_SAFETY_MARGIN_MS > nowMs) {
				return cached.token;
			}
		} else {
			FERMA_SHARED_TOKEN_CACHE.delete(cacheKey);
		}

		const res = await ssrfSafeFermaFetch(
			`${circuitKey}:auth`,
			`${this.baseUrl}/api/Authorization/CreateAuthToken`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
				},
				body: JSON.stringify({
					Login: this.config.login.trim(),
					Password: this.config.password.trim(),
				}),
			},
			this.config.transport,
		);

		const dataObj = isPlainRecord(res.data.Data) ? res.data.Data : undefined;
		const statusStr = readStringProp(res.data, "Status");
		const authToken = dataObj ? readStringProp(dataObj, "AuthToken") : undefined;

		if (!res.ok || statusStr === "Failed" || !authToken) {
			const err = extractFermaError(res.data);
			throw new OfdRuFermaGatewayError(
				"CLOUD_KKT_HTTP_ERROR",
				sanitizeFermaErrorMessage(err.message) ??
					`OFD.ru Ferma не выдал токен авторизации (HTTP ${res.status}).`,
				res.status >= 400 && res.status < 500 ? res.status : 502,
			);
		}

		const expiresAtMs = parseFermaUtcExpiryMs(
			readStringProp(dataObj ?? {}, "ExpirationDateUtc"),
			nowMs,
		);
		const ttlMs = Math.max(1_000, expiresAtMs - nowMs);
		FERMA_SHARED_TOKEN_CACHE.set(
			cacheKey,
			{ token: authToken, expiresAtMs },
			ttlMs,
		);
		return authToken;
	}

	private async postAuthorized(
		circuitKey: string,
		cacheKey: string,
		endpoint: string,
		body: Record<string, unknown>,
	): Promise<CloudKktHttpResponse> {
		let token = await this.getAuthToken(circuitKey, cacheKey, false);
		let res = await ssrfSafeFermaFetch(
			circuitKey,
			`${this.baseUrl}${endpoint}?AuthToken=${encodeURIComponent(token)}`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json",
				},
				body: JSON.stringify(body),
			},
			this.config.transport,
		);

		if (isFermaAuthError(res.status, res.data)) {
			token = await this.getAuthToken(circuitKey, cacheKey, true);
			res = await ssrfSafeFermaFetch(
				circuitKey,
				`${this.baseUrl}${endpoint}?AuthToken=${encodeURIComponent(token)}`,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Accept: "application/json",
					},
					body: JSON.stringify(body),
				},
				this.config.transport,
			);
		}

		return res;
	}

	async createReceipt(
		input: CloudKktReceiptInput,
	): Promise<OfdRuFermaDispatchResult> {
		const allocated = allocateFermaReceipt(input);
		const nowIso = new Date(this.clock()).toISOString();
		const isEmail = input.customerContact.includes("@");

		const items = allocated.lines.map((line) => {
			const { quantity, price } = resolveCloudKktWireQuantityAndPrice(line, 2, false);
			return {
				Label: line.name.slice(0, 128),
				Price: price,
				Quantity: quantity,
				Amount: kopecksToJsonRubleNumber(line.netKopecks),
				Vat: mapVatRateToFermaVat(line.vatRate),
				PaymentMethod: line.tag1214,
				PaymentType: line.tag1212,
				Measure: mapMeasureToFerma(line.measure),
				...(line.tag2000MarkingBase64
					? {
							MarkingCodeData: {
								Type: "GS1M",
								Code: line.tag2000MarkingBase64,
							},
						}
					: {}),
			};
		});

		const paymentItems: Array<{ PaymentType: number; Sum: number }> = [];
		const electronicKopecks =
			allocated.tenders.cardKopecks + allocated.tenders.sbpKopecks;
		if (allocated.tenders.cashKopecks > 0n) {
			paymentItems.push({
				PaymentType: 0,
				Sum: kopecksToJsonRubleNumber(allocated.tenders.cashKopecks),
			});
		}
		if (electronicKopecks > 0n) {
			paymentItems.push({
				PaymentType: 1,
				Sum: kopecksToJsonRubleNumber(electronicKopecks),
			});
		}
		if (allocated.tenders.advanceKopecks > 0n) {
			paymentItems.push({
				PaymentType: 2,
				Sum: kopecksToJsonRubleNumber(allocated.tenders.advanceKopecks),
			});
		}
		if (allocated.tenders.creditKopecks > 0n) {
			paymentItems.push({
				PaymentType: 3,
				Sum: kopecksToJsonRubleNumber(allocated.tenders.creditKopecks),
			});
		}
		if (paymentItems.length === 0) {
			if (allocated.totalNetKopecks > 0n) {
				throw new OfdRuFermaGatewayError(
					"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
					"Не заданы способы оплаты для ненулевого чека OFD.ru Ferma.",
					400,
				);
			}
			paymentItems.push({
				PaymentType: 0,
				Sum: 0,
			});
		}

		const requestBody = {
			Request: {
				Inn: input.companyInn.trim(),
				Type: mapOperationTypeToFerma(input.operationType),
				InvoiceId: input.externalRequestId.trim(),
				...(input.callbackUrl ? { CallbackUrl: input.callbackUrl } : {}),
				CustomerReceipt: {
					TaxationSystem: mapTaxSystemToFerma(input.taxSystem),
					...(isEmail
						? { Email: input.customerContact }
						: { Phone: input.customerContact }),
					...(input.paymentPlace || input.paymentAddress
						? { BillAddress: input.paymentPlace || input.paymentAddress }
						: {}),
					...(input.cashierName
						? {
								Cashier: {
									Name: input.cashierName,
									...(input.cashierInn ? { Inn: input.cashierInn } : {}),
								},
							}
						: {}),
					...(input.customerName || input.customerInn
						? {
								ClientInfo: {
									...(input.customerName ? { Name: input.customerName } : {}),
									...(input.customerInn ? { Inn: input.customerInn } : {}),
								},
							}
						: {}),
					Items: items,
					PaymentItems: paymentItems,
				},
			},
		};

		const tenantOrgId = input.organizationId || this.config.organizationId;
		this.lastOrganizationId = tenantOrgId?.trim() || undefined;
		const res = await this.postAuthorized(
			buildCloudKktTenantCircuitKey(tenantOrgId, this.providerCode, "receipt"),
			this.buildTokenCacheKey(tenantOrgId),
			"/api/kkt/cloud/receipt",
			requestBody,
		);

		const dataObj = isPlainRecord(res.data.Data) ? res.data.Data : undefined;
		const statusStr = readStringProp(res.data, "Status");

		if (isFermaDuplicateInvoice(res.status, res.data)) {
			const existingReceiptId =
				(dataObj ? readStringProp(dataObj, "ReceiptId") : undefined) ??
				input.externalRequestId;
			return {
				providerCode: this.providerCode,
				success: true,
				status: "pending",
				idempotentDuplicate: true,
				externalRequestId: input.externalRequestId,
				providerReceiptId: existingReceiptId,
				receiptIssuedAt: nowIso,
				totalNetKopecks: allocated.totalNetKopecks,
				vatTotals: allocated.ffd12Summary.tag1115_vatTotals,
				withoutVatArt149Kopecks:
					allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
			};
		}

		if (!res.ok || statusStr === "Failed") {
			const err = extractFermaError(res.data);
			return {
				providerCode: this.providerCode,
				success: false,
				status: "failed",
				externalRequestId: input.externalRequestId,
				receiptIssuedAt: nowIso,
				totalNetKopecks: allocated.totalNetKopecks,
				vatTotals: allocated.ffd12Summary.tag1115_vatTotals,
				withoutVatArt149Kopecks:
					allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
				errorCode:
					err.code !== undefined
						? `OFD_RU_FERMA_ERR_${err.code}`
						: `OFD_RU_FERMA_HTTP_${res.status}`,
				errorMessage:
					sanitizeFermaErrorMessage(err.message) ??
					`OFD.ru Ferma отклонил запрос (HTTP ${res.status}).`,
			};
		}

		const providerReceiptId =
			(dataObj ? readStringProp(dataObj, "ReceiptId") : undefined) ??
			input.externalRequestId;
		const deviceObj =
			dataObj && isPlainRecord(dataObj.Device) ? dataObj.Device : undefined;
		const fnSerial =
			(deviceObj ? readStringProp(deviceObj, "FN") : undefined) ??
			(dataObj ? readStringProp(dataObj, "Fn") : undefined);
		const fiscalDocumentNumber =
			(deviceObj ? readStringProp(deviceObj, "FDN") : undefined) ??
			(dataObj ? readStringProp(dataObj, "Fdn") : undefined);
		const fiscalSign =
			(deviceObj ? readStringProp(deviceObj, "FPD") : undefined) ??
			(dataObj ? readStringProp(dataObj, "Fpd") : undefined);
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
			withoutVatArt149Kopecks:
				allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
		};
	}

	async getReceiptStatus(
		providerReceiptId: string,
		options?: { readonly byInvoiceId?: boolean | undefined },
	): Promise<OfdRuFermaStatusResult> {
		const queryPayload = options?.byInvoiceId
			? { Request: { InvoiceId: providerReceiptId } }
			: { Request: { ReceiptId: providerReceiptId } };
		const statusTenantId = this.config.organizationId || this.lastOrganizationId;
		const res = await this.postAuthorized(
			buildCloudKktTenantCircuitKey(
				statusTenantId,
				this.providerCode,
				"status",
			),
			this.buildTokenCacheKey(statusTenantId),
			"/api/kkt/cloud/status",
			queryPayload,
		);

		const statusStr = readStringProp(res.data, "Status");
		if (!res.ok || statusStr === "Failed") {
			const err = extractFermaError(res.data);
			return {
				providerCode: this.providerCode,
				providerReceiptId,
				status: "failed",
				errorMessage:
					sanitizeFermaErrorMessage(err.message) ??
					`OFD.ru Ferma status HTTP ${res.status}.`,
			};
		}

		const dataObj = isPlainRecord(res.data.Data) ? res.data.Data : res.data;
		const statusCode = readStatusCodeInt(dataObj);
		const statusName = readStringProp(dataObj, "StatusName");
		const deviceObj = isPlainRecord(dataObj.Device) ? dataObj.Device : undefined;
		const fnSerial =
			(deviceObj ? readStringProp(deviceObj, "FN") : undefined) ??
			readStringProp(dataObj, "Fn");
		const fiscalDocumentNumber =
			(deviceObj ? readStringProp(deviceObj, "FDN") : undefined) ??
			readStringProp(dataObj, "Fdn");
		const fiscalSign =
			(deviceObj ? readStringProp(deviceObj, "FPD") : undefined) ??
			readStringProp(dataObj, "Fpd");
		const ofdReceiptUrl = deviceObj
			? readStringProp(deviceObj, "OfdReceiptUrl")
			: undefined;

		// WebTruth (https://ofd.ru/baza-znaniy/api-servisa-ferma):
		// StatusCode: 0 = NEW, 1 = PROCESSED (formed on KKT, NOT confirmed by OFD yet -> pending),
		// 2 = CONFIRMED (delivered to OFD -> printed with full FN/FDN/FPD triplet), 3 = KKT_ERROR (-> failed).
		let status: "printed" | "pending" | "failed" = "pending";
		const upperName = (statusName ?? "").toUpperCase();
		if (
			statusCode === 3 ||
			upperName === "KKT_ERROR" ||
			upperName.includes("FAIL") ||
			upperName.includes("ERROR") ||
			upperName.includes("REJECT") ||
			(statusCode !== undefined && statusCode < 0)
		) {
			status = "failed";
		} else if (
			(statusCode === 2 ||
				(statusCode === undefined && upperName === "CONFIRMED")) &&
			fnSerial &&
			fiscalDocumentNumber &&
			fiscalSign
		) {
			status = "printed";
		}

		return {
			providerCode: this.providerCode,
			providerReceiptId:
				readStringProp(dataObj, "ReceiptId") ?? providerReceiptId,
			status,
			...(statusCode !== undefined ? { statusCode } : {}),
			...(statusName ? { statusName } : {}),
			...(fnSerial ? { fnSerial } : {}),
			...(fiscalDocumentNumber ? { fiscalDocumentNumber } : {}),
			...(fiscalSign ? { fiscalSign } : {}),
			...(ofdReceiptUrl ? { ofdReceiptUrl } : {}),
			receiptIssuedAt:
				readStringProp(dataObj, "ReceiptDateUtc") ??
				readStringProp(dataObj, "ModifiedDateUtc"),
			...(status === "failed"
				? {
						errorMessage:
							readStringProp(dataObj, "StatusMessage") ??
							"OFD.ru Ferma не смог фискализировать чек.",
					}
				: {}),
		};
	}

	/**
	 * Parses OFD.ru Ferma webhook callback (`Status`, `Data.Device`).
	 * Note: Ferma's documented callback does not carry an HMAC header; callers must
	 * re-verify authoritative status via `getReceiptStatus(event.providerReceiptId)`
	 * before mutating billing ledgers.
	 */
	parseWebhookUnverified(
		input: CloudKktWebhookVerifyInput,
	): OfdRuFermaWebhookEvent {
		const dataObj = isPlainRecord(input.parsedBody.Data)
			? input.parsedBody.Data
			: input.parsedBody;
		const deviceObj = isPlainRecord(dataObj.Device) ? dataObj.Device : undefined;
		const statusStr = readStringProp(input.parsedBody, "Status") ?? "";
		const statusName = (readStringProp(dataObj, "StatusName") ?? "").toUpperCase();
		const statusCode = readStatusCodeInt(dataObj);
		const failed =
			statusStr === "Failed" ||
			statusCode === 3 ||
			statusName === "KKT_ERROR" ||
			statusName.includes("FAIL") ||
			statusName.includes("ERROR") ||
			statusName.includes("REJECT") ||
			(statusCode !== undefined && statusCode < 0);

		const providerReceiptId =
			readStringProp(dataObj, "ReceiptId") ?? "unknown";
		const ofdReceiptUrl = deviceObj
			? readStringProp(deviceObj, "OfdReceiptUrl")
			: undefined;
		const fnSerial =
			(deviceObj ? readStringProp(deviceObj, "FN") : undefined) ??
			readStringProp(dataObj, "Fn");
		const fiscalDocumentNumber =
			(deviceObj ? readStringProp(deviceObj, "FDN") : undefined) ??
			readStringProp(dataObj, "Fdn");
		const fiscalSign =
			(deviceObj ? readStringProp(deviceObj, "FPD") : undefined) ??
			readStringProp(dataObj, "Fpd");
		// StatusCode 1 = PROCESSED (not yet confirmed by OFD) must stay "pending"; only 2 = CONFIRMED is final.
		const confirmed =
			statusCode === 2 ||
			(statusCode === undefined &&
				(statusName === "CONFIRMED" ||
					statusName === "COMPLETED" ||
					statusName === "PRINTED"));
		const status: "printed" | "pending" | "failed" = failed
			? "failed"
			: confirmed &&
					hasCompleteFiscalTriplet({ fnSerial, fiscalDocumentNumber, fiscalSign })
				? "printed"
				: "pending";

		return {
			providerCode: this.providerCode,
			providerReceiptId,
			externalRequestId: readStringProp(dataObj, "InvoiceId"),
			status,
			fnSerial,
			fiscalDocumentNumber,
			fiscalSign,
			...(ofdReceiptUrl ? { ofdReceiptUrl } : {}),
			issuedAtIso:
				readStringProp(dataObj, "ReceiptDateUtc") ??
				new Date(this.clock()).toISOString(),
		};
	}

	async healthProbe(): Promise<OfdRuFermaHealthProbeResult> {
		const startedAt = this.clock();
		try {
			await this.getAuthToken(
				buildCloudKktTenantCircuitKey(
					this.config.organizationId,
					this.providerCode,
					"probe",
				),
				this.buildTokenCacheKey(this.config.organizationId),
				true,
			);
			return {
				providerCode: this.providerCode,
				ok: true,
				latencyMs: Math.max(0, this.clock() - startedAt),
				humanMessageRu: "Связь с облачной кассой OFD.ru Ferma работает.",
			};
		} catch (err: unknown) {
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: Math.max(0, this.clock() - startedAt),
				humanMessageRu: "Нет связи с облачной кассой OFD.ru Ferma.",
				errorCode:
					err instanceof OfdRuFermaGatewayError ? err.code : "PROBE_FAILED",
			};
		}
	}
}
