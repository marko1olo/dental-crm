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

import {
	buildFfd12Tag2000MarkingPayload,
	parseChestnyZnakDataMatrix,
} from "@dental/shared";
import {
	type CanonicalHamiltonVatRate,
	HamiltonInvariantError,
	splitMixedVatReceiptBigInt,
} from "@dental/shared/finance";
import { validateExternalHttpUrl } from "../../../ai/c1c4/ssrfEgressGuard.js";
import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import { outboundCircuitBreakerRegistry } from "../../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	CloudKktGatewayError,
	cloudKktTaxSystemSchema,
	type CloudKktDispatchResult,
	type CloudKktErrorCode,
	type CloudKktHealthProbeResult,
	type CloudKktHttpResponse,
	type CloudKktHttpTransportOptions,
	type CloudKktMeasure,
	type CloudKktOperationType,
	type CloudKktPaymentMethod,
	type CloudKktPaymentSubject,
	type CloudKktReceiptInput,
	type CloudKktStatusResult,
	type CloudKktTaxSystem,
	type CloudKktWebhookEvent,
	type CloudKktWebhookVerifyInput,
	type ICloudKktProviderAdapter,
	isPlainRecord,
	kopecksToJsonRubleNumber,
	readStringProp,
	resolveTag1054Code,
	resolveTag1055Code,
	resolveTag1212Code,
	resolveTag1214Code,
	resolveTag2108Code,
} from "./cloudKktTypes.js";

const logger = createApiLogger("ofdRuFermaAdapter");

export const OFD_RU_FERMA_PROVIDER_CODE = "ofd_ru_ferma" as const;
export type OfdRuFermaProviderCode = typeof OFD_RU_FERMA_PROVIDER_CODE;

export const OFD_RU_FERMA_DEFAULT_BASE_URL = "https://ferma.ofd.ru";

const DEFAULT_TIMEOUT_MS = 10_000;
const TOKEN_SAFETY_MARGIN_MS = 60_000;
const DEFAULT_TOKEN_TTL_MS = 60 * 60 * 1000;
const MAX_TOKEN_CACHE_ENTRIES = 64;

export interface OfdRuFermaAdapterConfig {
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

interface CachedFermaToken {
	readonly token: string;
	readonly expiresAtMs: number;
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

/**
 * Maps canonical Hamilton VAT rate to OFD.ru Ferma `Vat` enum (effective 01.01.2026).
 */
export function mapVatRateToFermaVat(
	vatRate: CanonicalHamiltonVatRate,
): OfdRuFermaVatEnum {
	switch (vatRate) {
		case "none":
			return "VatNo";
		case "vat0":
			return "Vat0";
		case "vat5":
			return "Vat5";
		case "vat7":
			return "Vat7";
		case "vat5_105":
			return "CalculatedVat5105";
		case "vat7_107":
			return "CalculatedVat7107";
		case "vat10":
			return "Vat10";
		case "vat10_110":
			return "CalculatedVat10110";
		case "vat20":
			return "Vat20";
		case "vat20_120":
			return "CalculatedVat20120";
		case "vat22":
			return "Vat22";
		case "vat22_122":
			return "CalculatedVat22122";
		case "vat12":
		case "vat12_112":
		default:
			throw new OfdRuFermaGatewayError(
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				`OFD.ru Ferma не поддерживает ставку НДС "${String(vatRate)}".`,
				400,
			);
	}
}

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

function mapMeasureToFerma(measure: CloudKktMeasure): string {
	switch (measure) {
		case "gram":
			return "GRAM";
		case "kilogram":
			return "KILOGRAM";
		case "piece":
		case "other":
		default:
			return "PIECE";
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

function resolveTag2000Base64(markingCode: string | null | undefined): string | undefined {
	if (!markingCode || markingCode.trim().length === 0) return undefined;
	const parsed = parseChestnyZnakDataMatrix(markingCode);
	if (parsed.isValid && parsed.gtin && parsed.serialNumber) {
		const payload = buildFfd12Tag2000MarkingPayload({
			rawDataMatrix: markingCode,
			gtin: parsed.gtin,
			serialNumber: parsed.serialNumber,
			cryptoKey: parsed.cryptoKey,
			cryptoTail: parsed.cryptoTail,
		});
		return Buffer.from(payload.tag1163_markingCode, "utf8").toString("base64");
	}
	return Buffer.from(markingCode.trim(), "utf8").toString("base64");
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
	const urlCheck = await validateExternalHttpUrl(rawUrl, {
		allowPrivateLan: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
	});
	if (!urlCheck.valid || !urlCheck.normalizedUrl) {
		throw new OfdRuFermaGatewayError(
			"CLOUD_KKT_SSRF_BLOCKED",
			urlCheck.error ?? "Адрес облачной кассы OFD.ru Ferma заблокирован политикой безопасности.",
			403,
		);
	}

	const fetchImpl = transport.fetchFn ?? globalThis.fetch;
	const timeoutMs = Math.max(500, transport.timeoutMs ?? DEFAULT_TIMEOUT_MS);

	const response = await outboundCircuitBreakerRegistry.execute<Response>(
		circuitKey,
		async (breakerSignal) => {
			const timeoutController = new AbortController();
			const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
			const combinedSignal =
				typeof AbortSignal.any === "function"
					? AbortSignal.any([breakerSignal, timeoutController.signal])
					: timeoutController.signal;
			try {
				return await fetchImpl(urlCheck.normalizedUrl ?? rawUrl, {
					...init,
					redirect: "error",
					signal: combinedSignal,
				});
			} finally {
				clearTimeout(timer);
			}
		},
		{
			requestTimeoutMs: timeoutMs,
			...transport.circuitBreakerOptions,
			classifyResultFailure: (res) =>
				res.status >= 500 || res.status === 429
					? {
							failed: true,
							reason: `OFD.ru Ferma HTTP ${res.status}`,
							statusCode: res.status,
						}
					: null,
		},
	);

	const rawText = await response.text();
	let parsedData: Record<string, unknown> = {};
	if (rawText.trim().length > 0) {
		try {
			const decoded: unknown = JSON.parse(rawText);
			if (isPlainRecord(decoded)) {
				parsedData = decoded;
			}
		} catch (err: unknown) {
			logger.warn(
				{ status: response.status, err: safeLogError(err) },
				"Non-JSON response received from OFD.ru Ferma",
			);
		}
	}

	return {
		ok: response.ok,
		status: response.status,
		data: parsedData,
		rawText,
	};
}

function allocateFermaReceipt(input: CloudKktReceiptInput) {
	if (!input.customerContact || input.customerContact.trim().length === 0) {
		throw new OfdRuFermaGatewayError(
			"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			"Не указан контакт покупателя (телефон или email) для OFD.ru Ferma.",
			400,
		);
	}
	if (!cloudKktTaxSystemSchema.safeParse(input.taxSystem).success) {
		throw new OfdRuFermaGatewayError(
			"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			`OFD.ru Ferma не поддерживает систему налогообложения "${String(input.taxSystem)}".`,
			400,
		);
	}
	try {
		const metaByLineId = new Map<
			string,
			{
				readonly paymentSubject: CloudKktPaymentSubject;
				readonly paymentMethod: CloudKktPaymentMethod;
				readonly measure: CloudKktMeasure;
				readonly markingCode?: string | null | undefined;
			}
		>();
		for (const item of input.items) {
			metaByLineId.set(item.lineId, {
				paymentSubject: item.paymentSubject ?? "service",
				paymentMethod: item.paymentMethod ?? "full_payment",
				measure: item.measure ?? "piece",
				markingCode: item.markingCode,
			});
		}

		const split = splitMixedVatReceiptBigInt({
			items: input.items.map((item) => ({
				lineId: item.lineId,
				name: item.name,
				unitPriceKopecks: item.unitPriceKopecks,
				quantity: item.quantity,
				...(item.lineDiscountKopecks !== undefined
					? { lineDiscountKopecks: item.lineDiscountKopecks }
					: {}),
				...(item.allowCheckDiscount !== undefined
					? { allowCheckDiscount: item.allowCheckDiscount }
					: {}),
				vatRate: item.vatRate,
				...(item.isMedicalArt149 !== undefined
					? { isMedicalArt149: item.isMedicalArt149 }
					: {}),
			})),
			...(input.globalDiscountKopecks !== undefined
				? { globalDiscountKopecks: input.globalDiscountKopecks }
				: {}),
			...(input.loyaltyBonusKopecks !== undefined
				? { loyaltyBonusKopecks: input.loyaltyBonusKopecks }
				: {}),
			...(input.partialPaymentTargetKopecks !== undefined
				? { partialPaymentTargetKopecks: input.partialPaymentTargetKopecks }
				: {}),
			tenders: input.tenders,
		});

		const lines = split.lines.map((line) => {
			const meta = metaByLineId.get(line.sourceLineId);
			const paymentSubject: CloudKktPaymentSubject = meta?.paymentSubject ?? "service";
			const paymentMethod: CloudKktPaymentMethod = meta?.paymentMethod ?? "full_payment";
			const measure: CloudKktMeasure = meta?.measure ?? "piece";
			const tag2000MarkingBase64 = resolveTag2000Base64(meta?.markingCode);
			return {
				...line,
				paymentSubject,
				paymentMethod,
				measure,
				tag1212: resolveTag1212Code(paymentSubject),
				tag1214: resolveTag1214Code(paymentMethod),
				tag2108: resolveTag2108Code(measure),
				...(tag2000MarkingBase64 ? { tag2000MarkingBase64 } : {}),
			};
		});

		return {
			lines,
			totalNetKopecks: split.totalNetKopecks,
			tenders: split.tenders,
			ffd12Summary: split.ffd12Summary,
			tag1054: resolveTag1054Code(input.operationType),
			tag1055: resolveTag1055Code(input.taxSystem),
		};
	} catch (err: unknown) {
		if (err instanceof OfdRuFermaGatewayError) throw err;
		if (err instanceof HamiltonInvariantError || err instanceof RangeError) {
			throw new OfdRuFermaGatewayError(
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				err.message,
				400,
			);
		}
		throw new OfdRuFermaGatewayError(
			"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			err instanceof Error ? err.message : "Ошибка расчёта позиций кассового чека.",
			400,
		);
	}
}

export class OfdRuFermaAdapter implements ICloudKktProviderAdapter {
	readonly providerCode = OFD_RU_FERMA_PROVIDER_CODE;
	private readonly baseUrl: string;
	private readonly tokenCache: BoundedTtlMap<string, CachedFermaToken>;
	private readonly cacheKey: string;
	private readonly clock: () => number;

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
		this.cacheKey = `${this.baseUrl}:${config.login.trim()}`;
		this.clock = config.clock ?? Date.now;
		this.tokenCache = new BoundedTtlMap<string, CachedFermaToken>({
			maxEntries: MAX_TOKEN_CACHE_ENTRIES,
			ttlMs: DEFAULT_TOKEN_TTL_MS,
		});
	}

	private async getAuthToken(
		circuitKey: string,
		forceRefresh = false,
	): Promise<string> {
		const nowMs = this.clock();
		if (!forceRefresh) {
			const cached = this.tokenCache.get(this.cacheKey);
			if (cached && cached.expiresAtMs - TOKEN_SAFETY_MARGIN_MS > nowMs) {
				return cached.token;
			}
		} else {
			this.tokenCache.delete(this.cacheKey);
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
				err.message ?? `OFD.ru Ferma не выдал токен авторизации (HTTP ${res.status}).`,
				res.status >= 400 && res.status < 500 ? res.status : 502,
			);
		}

		const expiresAtMs = parseFermaUtcExpiryMs(
			readStringProp(dataObj ?? {}, "ExpirationDateUtc"),
			nowMs,
		);
		const ttlMs = Math.max(1_000, expiresAtMs - nowMs);
		this.tokenCache.set(this.cacheKey, { token: authToken, expiresAtMs }, ttlMs);
		return authToken;
	}

	private async postAuthorized(
		circuitKey: string,
		endpoint: string,
		body: Record<string, unknown>,
	): Promise<CloudKktHttpResponse> {
		let token = await this.getAuthToken(circuitKey, false);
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
			token = await this.getAuthToken(circuitKey, true);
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

		const items = allocated.lines.map((line) => ({
			Label: line.name.slice(0, 128),
			Price: kopecksToJsonRubleNumber(line.unitPriceKopecks),
			Quantity: Number(line.quantity),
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
		}));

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
			paymentItems.push({
				PaymentType: 1,
				Sum: kopecksToJsonRubleNumber(allocated.totalNetKopecks),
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

		const res = await this.postAuthorized(
			`cloud_kkt:${input.organizationId}:ofd_ru_ferma`,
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
					err.message ?? `OFD.ru Ferma отклонил запрос (HTTP ${res.status}).`,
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
		const res = await this.postAuthorized(
			"cloud_kkt:ofd_ru_ferma:status",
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
					err.message ?? `OFD.ru Ferma status HTTP ${res.status}.`,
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

		let status: "printed" | "pending" | "failed" = "pending";
		const upperName = (statusName ?? "").toUpperCase();
		if (
			upperName.includes("FAIL") ||
			upperName.includes("ERROR") ||
			upperName.includes("REJECT") ||
			(statusCode !== undefined && statusCode < 0)
		) {
			status = "failed";
		} else if (
			(statusCode === 1 || statusCode === 2 || upperName === "CONFIRMED") &&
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
			statusName.includes("FAIL") ||
			statusName.includes("ERROR") ||
			(statusCode !== undefined && statusCode < 0);

		const providerReceiptId =
			readStringProp(dataObj, "ReceiptId") ?? "unknown";
		const ofdReceiptUrl = deviceObj
			? readStringProp(deviceObj, "OfdReceiptUrl")
			: undefined;

		return {
			providerCode: this.providerCode,
			providerReceiptId,
			externalRequestId: readStringProp(dataObj, "InvoiceId"),
			status: failed ? "failed" : "printed",
			fnSerial:
				(deviceObj ? readStringProp(deviceObj, "FN") : undefined) ??
				readStringProp(dataObj, "Fn"),
			fiscalDocumentNumber:
				(deviceObj ? readStringProp(deviceObj, "FDN") : undefined) ??
				readStringProp(dataObj, "Fdn"),
			fiscalSign:
				(deviceObj ? readStringProp(deviceObj, "FPD") : undefined) ??
				readStringProp(dataObj, "Fpd"),
			...(ofdReceiptUrl ? { ofdReceiptUrl } : {}),
			issuedAtIso:
				readStringProp(dataObj, "ReceiptDateUtc") ??
				new Date(this.clock()).toISOString(),
		};
	}

	async healthProbe(): Promise<OfdRuFermaHealthProbeResult> {
		const startedAt = this.clock();
		try {
			await this.getAuthToken("cloud_kkt:ofd_ru_ferma:probe", true);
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
