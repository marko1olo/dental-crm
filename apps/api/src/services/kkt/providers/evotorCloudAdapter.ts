/**
 * evotorCloudAdapter.ts — Evotor Cloud API & MobCashier Pre-Order Adapter (WebTruth 2026).
 *
 * CRITICAL HONESTY NOTICE (verified against https://developers.evotor.ru):
 * - `https://api.evotor.ru/api/v1/inventories/stores/{storeUuid}/documents` is a **read-only GET**
 *   endpoint (`Accept: application/vnd.evotor.v2+json`, `X-Authorization` / `Authorization: Bearer`)
 *   for reading commodity & smart-terminal cash documents (`?type=SELL`). It does **NOT** issue
 *   autonomous cloud fiscal receipts without a physical Evotor smart-terminal (Android SDK
 *   `INTERNET_RECEIPT` permission) or a separate cloud KKT provider (e.g., OFD.ru Ferma / OrangeData).
 * - `https://mobcashier.evotor.ru/api/v1/orders/create` (headers: `Authorization: Bearer <token>`,
 *   `AndroidId: <deviceOrIntegrationId>`) creates a **pre-check (preorder)** inside the «Мобильный кассир»
 *   app that a cashier subsequently accepts payment for and fiscalizes. Therefore `createReceipt`
 *   in `mobcashier_preorder` mode **honestly returns `status: "pending"`**, never fake `"printed"`.
 * - In `inventory_readonly` mode, `createReceipt` explicitly throws `EvotorCloudConfigError` (HTTP 501).
 *
 * Official docs:
 * - https://developers.evotor.ru/docs/rest_authorization.html
 * - https://developers.evotor.ru/docs/rest_documents.html
 * - https://developers.evotor.ru/docs/mobcashier_api.html
 * - VAT enum values in `mobcashier.evotor.ru`:
 *   `NO_VAT`, `VAT_0`, `VAT_5`, `VAT_5_105`, `VAT_7`, `VAT_7_107`, `VAT_10`, `VAT_10_110`,
 *   `VAT_20`, `VAT_20_120`, `VAT_22`, `VAT_22_122`.
 */

import {
	type CanonicalHamiltonVatRate,
	HamiltonInvariantError,
	splitMixedVatReceiptBigInt,
} from "@dental/shared/finance";
import { validateExternalHttpUrl } from "../../../ai/c1c4/ssrfEgressGuard.js";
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
	type CloudKktReceiptInput,
	type CloudKktStatusResult,
	type ICloudKktProviderAdapter,
	isPlainRecord,
	kopecksToJsonRubleNumber,
	readStringProp,
} from "./cloudKktTypes.js";

const logger = createApiLogger("evotorCloudAdapter");

export const EVOTOR_CLOUD_PROVIDER_CODE = "evotor_cloud" as const;
export type EvotorCloudProviderCode = typeof EVOTOR_CLOUD_PROVIDER_CODE;

export const EVOTOR_CLOUD_API_BASE_URL = "https://api.evotor.ru";
export const EVOTOR_MOBCASHIER_BASE_URL = "https://mobcashier.evotor.ru";

const EVOTOR_V2_MEDIA_TYPE = "application/vnd.evotor.v2+json";
const DEFAULT_TIMEOUT_MS = 10_000;

export type EvotorIntegrationMode = "mobcashier_preorder" | "inventory_readonly";

export interface EvotorCloudAdapterConfig {
	readonly mode: EvotorIntegrationMode;
	/** Evotor Cloud token (`X-Authorization` / `Authorization: Bearer`) for `api.evotor.ru`. */
	readonly cloudToken?: string | undefined;
	/** Store UUID in Evotor Cloud for `GET /api/v1/inventories/stores/{storeUuid}/documents`. */
	readonly storeUuid?: string | undefined;
	/** Bearer token for `mobcashier.evotor.ru`. */
	readonly mobCashierToken?: string | undefined;
	/** Required `AndroidId` header for `mobcashier.evotor.ru` (e.g., `INTEGRATION-...`). */
	readonly androidId?: string | undefined;
	readonly cloudBaseUrl?: string | undefined;
	readonly mobCashierBaseUrl?: string | undefined;
	readonly transport?: CloudKktHttpTransportOptions | undefined;
	readonly clock?: (() => number) | undefined;
}

export class EvotorCloudGatewayError extends CloudKktGatewayError {
	override readonly providerCode: EvotorCloudProviderCode =
		EVOTOR_CLOUD_PROVIDER_CODE;

	constructor(code: CloudKktErrorCode, message: string, statusCode = 502) {
		super(EVOTOR_CLOUD_PROVIDER_CODE, code, message, statusCode);
		this.name = "EvotorCloudGatewayError";
	}
}

export class EvotorCloudConfigError extends EvotorCloudGatewayError {
	constructor(message: string) {
		super("CLOUD_KKT_NOT_CONFIGURED", message, 501);
		this.name = "EvotorCloudConfigError";
	}
}

export interface EvotorDispatchResult
	extends Omit<CloudKktDispatchResult, "providerCode"> {
	readonly providerCode: EvotorCloudProviderCode;
	readonly preorderOnly: true;
}

export interface EvotorStatusResult
	extends Omit<CloudKktStatusResult, "providerCode"> {
	readonly providerCode: EvotorCloudProviderCode;
}

export interface EvotorHealthProbeResult
	extends Omit<CloudKktHealthProbeResult, "providerCode"> {
	readonly providerCode: EvotorCloudProviderCode;
}

export type EvotorVatEnum =
	| "NO_VAT"
	| "VAT_0"
	| "VAT_5"
	| "VAT_5_105"
	| "VAT_7"
	| "VAT_7_107"
	| "VAT_10"
	| "VAT_10_110"
	| "VAT_20"
	| "VAT_20_120"
	| "VAT_22"
	| "VAT_22_122";

/**
 * Maps canonical Hamilton VAT rate to Evotor MobCashier `tax` enum (2026).
 */
export function mapVatRateToEvotorTax(
	vatRate: CanonicalHamiltonVatRate,
): EvotorVatEnum {
	switch (vatRate) {
		case "none":
			return "NO_VAT";
		case "vat0":
			return "VAT_0";
		case "vat5":
			return "VAT_5";
		case "vat5_105":
			return "VAT_5_105";
		case "vat7":
			return "VAT_7";
		case "vat7_107":
			return "VAT_7_107";
		case "vat10":
			return "VAT_10";
		case "vat10_110":
			return "VAT_10_110";
		case "vat20":
			return "VAT_20";
		case "vat20_120":
			return "VAT_20_120";
		case "vat22":
			return "VAT_22";
		case "vat22_122":
			return "VAT_22_122";
		case "vat12":
		case "vat12_112":
		default:
			throw new EvotorCloudGatewayError(
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				`Эвотор (РФ) не поддерживает ставку НДС "${String(vatRate)}".`,
				400,
			);
	}
}

function mapMeasureToEvotorRu(measure: CloudKktMeasure): string {
	switch (measure) {
		case "gram":
			return "г";
		case "kilogram":
			return "кг";
		case "piece":
		case "other":
		default:
			return "шт";
	}
}

async function ssrfSafeEvotorFetch(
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
		throw new EvotorCloudGatewayError(
			"CLOUD_KKT_SSRF_BLOCKED",
			urlCheck.error ?? "Адрес сервиса Эвотор заблокирован политикой безопасности.",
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
							reason: `Evotor HTTP ${res.status}`,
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
			} else if (Array.isArray(decoded)) {
				parsedData = { items: decoded };
			}
		} catch (err: unknown) {
			logger.warn(
				{ status: response.status, err: safeLogError(err) },
				"Non-JSON response received from Evotor API",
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

function resolveSettlementMethodType(method: string | undefined): string {
	switch (method) {
		case "full_prepayment":
			return "FULL_PREPAYMENT";
		case "prepayment":
			return "PARTIAL_PREPAYMENT";
		case "advance":
			return "ADVANCE_PAYMENT";
		case "partial_payment_and_credit":
			return "PARTIAL";
		case "credit_handover":
			return "LEND";
		case "credit_payment":
			return "LOAN_PAYMENT";
		case "full_payment":
		default:
			return "FULL";
	}
}

export class EvotorCloudAdapter implements ICloudKktProviderAdapter {
	readonly providerCode = EVOTOR_CLOUD_PROVIDER_CODE;
	private readonly cloudBaseUrl: string;
	private readonly mobCashierBaseUrl: string;
	private readonly clock: () => number;

	constructor(private readonly config: EvotorCloudAdapterConfig) {
		this.cloudBaseUrl = (
			config.cloudBaseUrl?.trim() || EVOTOR_CLOUD_API_BASE_URL
		).replace(/\/+$/, "");
		this.mobCashierBaseUrl = (
			config.mobCashierBaseUrl?.trim() || EVOTOR_MOBCASHIER_BASE_URL
		).replace(/\/+$/, "");
		this.clock = config.clock ?? Date.now;

		if (config.mode === "mobcashier_preorder") {
			if (!config.mobCashierToken?.trim() || !config.androidId?.trim()) {
				throw new EvotorCloudConfigError(
					"Режим «Мобильный кассир» Эвотор требует mobCashierToken и androidId.",
				);
			}
		} else {
			if (!config.cloudToken?.trim() || !config.storeUuid?.trim()) {
				throw new EvotorCloudConfigError(
					"Режим чтения документов Эвотор требует cloudToken и storeUuid.",
				);
			}
		}
	}

	private mobCashierHeaders(): Record<string, string> {
		return {
			"Content-Type": "application/json",
			Accept: "application/json",
			Authorization: `Bearer ${this.config.mobCashierToken?.trim() ?? ""}`,
			AndroidId: this.config.androidId?.trim() ?? "",
		};
	}

	private cloudReadHeaders(): Record<string, string> {
		const token = this.config.cloudToken?.trim() ?? "";
		return {
			Accept: EVOTOR_V2_MEDIA_TYPE,
			"Content-Type": EVOTOR_V2_MEDIA_TYPE,
			"X-Authorization": token,
		};
	}

	/**
	 * Creates a MobCashier preorder (`POST https://mobcashier.evotor.ru/api/v1/orders/create`).
	 * Always returns `status: "pending"` because fiscalization happens later on the cashier terminal.
	 * In `inventory_readonly` mode throws `EvotorCloudConfigError` (501) honestly.
	 */
	async createReceipt(
		input: CloudKktReceiptInput,
	): Promise<EvotorDispatchResult> {
		if (this.config.mode !== "mobcashier_preorder") {
			throw new EvotorCloudConfigError(
				"API Облака Эвотор (api.evotor.ru/api/v1/inventories/stores/{storeUuid}/documents) поддерживает только чтение документов. Для прямой облачной фискализации подключите смарт-терминал (Android SDK), «Мобильный кассир» или облачную кассу OFD.ru Ferma / OrangeData.",
			);
		}
		if (input.operationType !== "income") {
			throw new EvotorCloudConfigError(
				"Эвотор «Мобильный кассир» (/api/v1/orders/create) принимает только предварительные заказы на продажу. Для возврата используйте терминал или облачную кассу.",
			);
		}
		if (!input.customerContact || input.customerContact.trim().length === 0) {
			throw new EvotorCloudGatewayError(
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				"Не указан контакт покупателя (телефон или email) для заказа Эвотор.",
				400,
			);
		}
		if (!cloudKktTaxSystemSchema.safeParse(input.taxSystem).success) {
			throw new EvotorCloudGatewayError(
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				`Эвотор не поддерживает систему налогообложения "${String(input.taxSystem)}".`,
				400,
			);
		}

		let allocated;
		try {
			allocated = splitMixedVatReceiptBigInt({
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
		} catch (err: unknown) {
			if (err instanceof HamiltonInvariantError || err instanceof RangeError) {
				throw new EvotorCloudGatewayError(
					"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
					err.message,
					400,
				);
			}
			throw new EvotorCloudGatewayError(
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				err instanceof Error ? err.message : "Ошибка расчёта позиций заказа Эвотор.",
				400,
			);
		}

		const srcById = new Map(input.items.map((it) => [it.lineId, it]));
		const isEmail = input.customerContact.includes("@");
		const paymentType =
			allocated.tenders.cashKopecks > 0n &&
			allocated.tenders.cardKopecks + allocated.tenders.sbpKopecks === 0n
				? "CASH"
				: "ELECTRON";

		const positions = allocated.lines.map((line) => {
			const src = srcById.get(line.sourceLineId);
			const qtyBig = line.quantity > 0n ? line.quantity : 1n;
			const netBig = BigInt(line.netKopecks);
			const exactDivisible = netBig % qtyBig === 0n;
			const qtyNumber = exactDivisible ? Number(qtyBig) : 1;
			return {
				position_uuid: line.lineId,
				commodity_id: line.sourceLineId,
				name: line.name.slice(0, 128),
				measureName: mapMeasureToEvotorRu(src?.measure ?? "piece"),
				quantity: qtyNumber,
				price: kopecksToJsonRubleNumber(
					exactDivisible ? netBig / qtyBig : netBig,
				),
				tax: mapVatRateToEvotorTax(line.vatRate),
				type: "NORMAL",
				settlement_method_type: resolveSettlementMethodType(src?.paymentMethod),
				is_excisable: false,
				is_age_limited: false,
			};
		});

		const body = {
			...(isEmail
				? { client_email: input.customerContact }
				: { client_phone: input.customerContact }),
			payment_type: paymentType,
			should_print_receipt: false,
			external_id: input.externalRequestId,
			positions,
		};

		const nowIso = new Date(this.clock()).toISOString();
		const res = await ssrfSafeEvotorFetch(
			`cloud_kkt:${input.organizationId}:evotor_cloud`,
			`${this.mobCashierBaseUrl}/api/v1/orders/create`,
			{
				method: "POST",
				headers: this.mobCashierHeaders(),
				body: JSON.stringify(body),
			},
			this.config.transport,
		);

		if (!res.ok) {
			return {
				providerCode: this.providerCode,
				success: false,
				status: "failed",
				preorderOnly: true,
				externalRequestId: input.externalRequestId,
				receiptIssuedAt: nowIso,
				totalNetKopecks: allocated.totalNetKopecks,
				vatTotals: allocated.ffd12Summary.tag1115_vatTotals,
				withoutVatArt149Kopecks:
					allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
				errorCode: `EVOTOR_HTTP_${res.status}`,
				errorMessage:
					readStringProp(res.data, "message") ??
					readStringProp(res.data, "error") ??
					`Эвотор отклонил предчек (HTTP ${res.status}).`,
			};
		}

		const orderId =
			readStringProp(res.data, "order_id") ??
			readStringProp(res.data, "uuid") ??
			readStringProp(res.data, "id") ??
			input.externalRequestId;

		// MobCashier creates a pre-order awaiting cashier payment & terminal fiscalization.
		return {
			providerCode: this.providerCode,
			success: true,
			status: "pending",
			preorderOnly: true,
			externalRequestId: input.externalRequestId,
			providerReceiptId: orderId,
			receiptIssuedAt: nowIso,
			totalNetKopecks: allocated.totalNetKopecks,
			vatTotals: allocated.ffd12Summary.tag1115_vatTotals,
			withoutVatArt149Kopecks:
				allocated.ffd12Summary.tag1105_withoutVatBaseKopecks,
		};
	}

	/**
	 * Queries document/order status:
	 * - In `mobcashier_preorder` mode calls `GET /api/v1/orders/get`
	 * - In `inventory_readonly` mode calls `GET /api/v1/inventories/stores/{storeUuid}/documents?type=SELL`
	 */
	async getReceiptStatus(
		providerReceiptId: string,
	): Promise<EvotorStatusResult> {
		if (this.config.mode === "mobcashier_preorder") {
			const res = await ssrfSafeEvotorFetch(
				"cloud_kkt:evotor_cloud:orders",
				`${this.mobCashierBaseUrl}/api/v1/orders/get`,
				{
					method: "GET",
					headers: this.mobCashierHeaders(),
				},
				this.config.transport,
			);
			if (!res.ok) {
				return {
					providerCode: this.providerCode,
					providerReceiptId,
					status: "failed",
					errorMessage: `Эвотор orders/get HTTP ${res.status}.`,
				};
			}
			const list = Array.isArray(res.data.items)
				? res.data.items
				: Array.isArray(res.data.orders)
					? res.data.orders
					: [];
			const found = list.find(
				(entry) =>
					isPlainRecord(entry) &&
					(readStringProp(entry, "order_id") === providerReceiptId ||
						readStringProp(entry, "uuid") === providerReceiptId ||
						readStringProp(entry, "external_id") === providerReceiptId),
			);
			if (!found || !isPlainRecord(found)) {
				return {
					providerCode: this.providerCode,
					providerReceiptId,
					status: "pending",
				};
			}
			const orderStatus = (readStringProp(found, "status") ?? "").toUpperCase();
			if (orderStatus === "FISCALIZED" || orderStatus === "PAID") {
				const fnSerial = readStringProp(found, "fn_number");
				const fiscalDocumentNumber = readStringProp(found, "fiscal_document_number");
				const fiscalSign = readStringProp(found, "fiscal_sign");
				const hasFiscal = Boolean(fnSerial && fiscalDocumentNumber && fiscalSign);
				return {
					providerCode: this.providerCode,
					providerReceiptId,
					status: hasFiscal ? "printed" : "pending",
					...(fnSerial ? { fnSerial } : {}),
					...(fiscalDocumentNumber ? { fiscalDocumentNumber } : {}),
					...(fiscalSign ? { fiscalSign } : {}),
				};
			}
			if (orderStatus === "CANCELLED" || orderStatus === "CANCELED" || orderStatus === "FAILED") {
				return {
					providerCode: this.providerCode,
					providerReceiptId,
					status: "failed",
					errorMessage: "Предчек в приложении «Мобильный кассир» отменён.",
				};
			}
			return {
				providerCode: this.providerCode,
				providerReceiptId,
				status: "pending",
			};
		}

		const storeUuid = this.config.storeUuid?.trim() ?? "";
		const res = await ssrfSafeEvotorFetch(
			"cloud_kkt:evotor_cloud:documents",
			`${this.cloudBaseUrl}/api/v1/inventories/stores/${encodeURIComponent(storeUuid)}/documents?type=SELL`,
			{
				method: "GET",
				headers: this.cloudReadHeaders(),
			},
			this.config.transport,
		);
		if (!res.ok) {
			return {
				providerCode: this.providerCode,
				providerReceiptId,
				status: "failed",
				errorMessage: `Эвотор documents HTTP ${res.status}.`,
			};
		}
		const items = Array.isArray(res.data.items) ? res.data.items : [];
		const matched = items.find(
			(doc) =>
				isPlainRecord(doc) &&
				(readStringProp(doc, "uuid") === providerReceiptId ||
					readStringProp(doc, "id") === providerReceiptId),
		);
		if (!matched || !isPlainRecord(matched)) {
			return {
				providerCode: this.providerCode,
				providerReceiptId,
				status: "pending",
			};
		}
		const extras = isPlainRecord(matched.extras) ? matched.extras : undefined;
		const fnSerial =
			readStringProp(matched, "fnNumber") ??
			(extras ? readStringProp(extras, "fnNumber") : undefined);
		const fiscalDocumentNumber =
			readStringProp(matched, "number") ??
			(extras ? readStringProp(extras, "fiscalDocumentNumber") : undefined);
		const fiscalSign =
			readStringProp(matched, "fiscalSign") ??
			(extras ? readStringProp(extras, "fiscalSign") : undefined);
		const hasFiscal = Boolean(fnSerial && fiscalDocumentNumber && fiscalSign);

		return {
			providerCode: this.providerCode,
			providerReceiptId,
			status: hasFiscal ? "printed" : "pending",
			...(fnSerial ? { fnSerial } : {}),
			...(fiscalDocumentNumber ? { fiscalDocumentNumber } : {}),
			...(fiscalSign ? { fiscalSign } : {}),
			receiptIssuedAt: readStringProp(matched, "closeDate"),
		};
	}

	/**
	 * Deletes pending pre-orders via `DELETE https://mobcashier.evotor.ru/api/v1/orders/delete`.
	 */
	async deletePreorders(orderIds: readonly string[]): Promise<boolean> {
		if (this.config.mode !== "mobcashier_preorder") {
			throw new EvotorCloudConfigError(
				"Удаление предчеков доступно только в режиме «Мобильный кассир».",
			);
		}
		if (orderIds.length === 0) return true;
		const res = await ssrfSafeEvotorFetch(
			"cloud_kkt:evotor_cloud:orders",
			`${this.mobCashierBaseUrl}/api/v1/orders/delete`,
			{
				method: "DELETE",
				headers: this.mobCashierHeaders(),
				body: JSON.stringify({ order_ids: [...orderIds] }),
			},
			this.config.transport,
		);
		return res.ok;
	}

	async healthProbe(): Promise<EvotorHealthProbeResult> {
		const startedAt = this.clock();
		try {
			const res =
				this.config.mode === "mobcashier_preorder"
					? await ssrfSafeEvotorFetch(
							"cloud_kkt:evotor_cloud:probe",
							`${this.mobCashierBaseUrl}/api/v1/orders/get`,
							{
								method: "GET",
								headers: this.mobCashierHeaders(),
							},
							this.config.transport,
						)
					: await ssrfSafeEvotorFetch(
							"cloud_kkt:evotor_cloud:probe",
							`${this.cloudBaseUrl}/stores`,
							{
								method: "GET",
								headers: this.cloudReadHeaders(),
							},
							this.config.transport,
						);
			return {
				providerCode: this.providerCode,
				ok: res.ok,
				latencyMs: Math.max(0, this.clock() - startedAt),
				humanMessageRu: res.ok
					? this.config.mode === "mobcashier_preorder"
						? "Связь с приложением «Мобильный кассир» Эвотор работает."
						: "Связь с облаком Эвотор (чтение документов) работает."
					: `Эвотор отклонил проверку связи (HTTP ${res.status}).`,
				...(res.ok ? {} : { errorCode: `HTTP_${res.status}` }),
			};
		} catch (err: unknown) {
			return {
				providerCode: this.providerCode,
				ok: false,
				latencyMs: Math.max(0, this.clock() - startedAt),
				humanMessageRu: "Нет связи с сервисом Эвотор.",
				errorCode:
					err instanceof EvotorCloudGatewayError ? err.code : "PROBE_FAILED",
			};
		}
	}
}
