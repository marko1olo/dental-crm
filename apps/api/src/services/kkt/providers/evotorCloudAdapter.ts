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
 * Official docs (WebTruth 2026):
 * - https://developers.evotor.ru/docs/rest_authorization.html
 * - https://developers.evotor.ru/docs/rest_documents.html
 * - https://developers.evotor.ru/docs/mobcashier_api.html
 *   Note: `POST /api/v1/orders/create` places `receipt_uuid`, `order_number`, `device_id`,
 *   `operation_type`, `client_email`/`client_phone`, `payment_type`, `should_print_receipt`,
 *   `payments` (`[{ uuid, amount, paymentType }]` — camelCase `paymentType`!), and `positions`
 *   (`tax`, `settlement_method_type`) at the JSON root (verified against `developers.evotor.ru` COMBO_PAY docs).
 * - VAT enum values in `mobcashier.evotor.ru`:
 *   `NO_VAT`, `VAT_0`, `VAT_5`, `VAT_5_105`, `VAT_7`, `VAT_7_107`, `VAT_10`, `VAT_10_110`,
 *   `VAT_20`, `VAT_20_120`, `VAT_22`, `VAT_22_122`.
 */

import { generateUuidV7 } from "@dental/shared";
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
	type CloudKktReceiptInput,
	type CloudKktStatusResult,
	type CloudKktVatRateTable,
	createCloudKktVatMapper,
	formatCloudKktMeasureRu,
	hasCompleteFiscalTriplet,
	type ICloudKktProviderAdapter,
	isPlainRecord,
	kopecksToJsonRubleNumber,
	readStringProp,
	resolveCloudKktWireQuantityAndPrice,
} from "./cloudKktTypes.js";

export const EVOTOR_CLOUD_PROVIDER_CODE = "evotor_cloud" as const;
export type EvotorCloudProviderCode = typeof EVOTOR_CLOUD_PROVIDER_CODE;

export const EVOTOR_CLOUD_API_BASE_URL = "https://api.evotor.ru";
export const EVOTOR_MOBCASHIER_BASE_URL = "https://mobcashier.evotor.ru";

const EVOTOR_V2_MEDIA_TYPE = "application/vnd.evotor.v2+json";
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_DOCUMENT_PAGES = 10;

export type EvotorIntegrationMode = "mobcashier_preorder" | "inventory_readonly";

export interface EvotorCloudAdapterConfig {
	readonly organizationId?: string | undefined;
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

const EVOTOR_VAT_TABLE: CloudKktVatRateTable<EvotorVatEnum> = {
	none: "NO_VAT",
	vat0: "VAT_0",
	vat5: "VAT_5",
	vat5_105: "VAT_5_105",
	vat7: "VAT_7",
	vat7_107: "VAT_7_107",
	vat10: "VAT_10",
	vat10_110: "VAT_10_110",
	vat20: "VAT_20",
	vat20_120: "VAT_20_120",
	vat22: "VAT_22",
	vat22_122: "VAT_22_122",
};

/**
 * Maps canonical Hamilton VAT rate to Evotor MobCashier `tax` enum (2026).
 */
export const mapVatRateToEvotorTax = createCloudKktVatMapper(
	EVOTOR_CLOUD_PROVIDER_CODE,
	"Эвотор (РФ)",
	EVOTOR_VAT_TABLE,
	(message) =>
		new EvotorCloudGatewayError("CLOUD_KKT_FISCAL_INVARIANT_ERROR", message, 400),
);

function mapMeasureToEvotorRu(measure: CloudKktMeasure): string {
	return formatCloudKktMeasureRu(measure);
}

async function ssrfSafeEvotorFetch(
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
		classifyFailureReason: (status) => `Evotor HTTP ${status}`,
		defaultBlockedMessage: "Адрес сервиса Эвотор заблокирован политикой безопасности.",
		logMessage: "Non-JSON response received from Evotor API",
		wrapArrayAsItems: true,
		onSsrfBlocked: (message) =>
			new EvotorCloudGatewayError("CLOUD_KKT_SSRF_BLOCKED", message, 403),
	});
	return {
		ok: result.ok,
		status: result.status,
		data: result.data,
		rawText: result.rawText,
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
		const allocated = allocateCloudKktReceiptWithHamilton(
			this.providerCode,
			input,
			{
				createError: (code, message, statusCode) =>
					new EvotorCloudGatewayError(code, message, statusCode),
				missingContactMessage:
					"Не указан контакт покупателя (телефон или email) для заказа Эвотор.",
				unsupportedTaxSystemMessage: (taxSystem) =>
					`Эвотор не поддерживает систему налогообложения "${String(taxSystem)}".`,
				fallbackErrorMessage: "Ошибка расчёта позиций заказа Эвотор.",
			},
		);

		const markedLine = allocated.lines.find((line) => line.markingCode?.trim());
		if (markedLine) {
			throw new EvotorCloudGatewayError(
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				`Предчек Эвотор «Мобильный кассир» не поддерживает автоматическую передачу маркированной позиции "${markedLine.name.slice(0, 64)}" без товарного типа маркировки.`,
				400,
			);
		}

		const isEmail = input.customerContact.includes("@");
		const tenderEntries: Array<{
			readonly payment_type: "CASH" | "ELECTRON" | "SBP" | "ADVANCE" | "CREDIT";
			readonly amount: number;
		}> = [];
		if (allocated.tenders.cashKopecks > 0n) {
			tenderEntries.push({
				payment_type: "CASH",
				amount: kopecksToJsonRubleNumber(allocated.tenders.cashKopecks),
			});
		}
		if (allocated.tenders.cardKopecks > 0n) {
			tenderEntries.push({
				payment_type: "ELECTRON",
				amount: kopecksToJsonRubleNumber(allocated.tenders.cardKopecks),
			});
		}
		if (allocated.tenders.sbpKopecks > 0n) {
			tenderEntries.push({
				payment_type: "SBP",
				amount: kopecksToJsonRubleNumber(allocated.tenders.sbpKopecks),
			});
		}
		if (allocated.tenders.advanceKopecks > 0n) {
			tenderEntries.push({
				payment_type: "ADVANCE",
				amount: kopecksToJsonRubleNumber(allocated.tenders.advanceKopecks),
			});
		}
		if (allocated.tenders.creditKopecks > 0n) {
			tenderEntries.push({
				payment_type: "CREDIT",
				amount: kopecksToJsonRubleNumber(allocated.tenders.creditKopecks),
			});
		}
		if (tenderEntries.length === 0 && allocated.totalNetKopecks > 0n) {
			throw new EvotorCloudGatewayError(
				"CLOUD_KKT_FISCAL_INVARIANT_ERROR",
				"Не заданы способы оплаты для ненулевого предчека Эвотор.",
				400,
			);
		}
		const paymentType =
			tenderEntries.length === 1
				? (tenderEntries[0]?.payment_type ?? "CASH")
				: tenderEntries.length > 1
					? "COMBO_PAY"
					: "CASH";

		const positions = allocated.lines.map((line) => {
			const { quantity: qtyNumber, price } = resolveCloudKktWireQuantityAndPrice(
				line,
				2,
				true,
			);
			return {
				position_uuid: line.lineId,
				commodity_id: line.sourceLineId,
				name: line.name.slice(0, 128),
				measureName: mapMeasureToEvotorRu(line.measure),
				quantity: qtyNumber,
				price,
				tax: mapVatRateToEvotorTax(line.vatRate),
				type: "NORMAL",
				settlement_method_type: resolveSettlementMethodType(line.paymentMethod),
				is_excisable: false,
				is_age_limited: false,
			};
		});

		const deviceId = this.config.androidId?.trim() ?? "";
		const body = {
			receipt_uuid: input.externalRequestId,
			order_number: input.externalRequestId,
			...(deviceId ? { device_id: deviceId } : {}),
			operation_type: "SELL",
			...(isEmail
				? { client_email: input.customerContact }
				: { client_phone: input.customerContact }),
			...(input.paymentPlace ? { payment_place: input.paymentPlace } : {}),
			...(input.paymentAddress ? { payment_address: input.paymentAddress } : {}),
			payment_type: paymentType,
			...(tenderEntries.length > 1
				? {
						payments: tenderEntries.map((entry) => ({
							uuid: generateUuidV7(),
							amount: entry.amount,
							paymentType: entry.payment_type,
						})),
					}
				: {}),
			should_print_receipt: false,
			external_id: input.externalRequestId,
			positions,
		};

		const nowIso = new Date(this.clock()).toISOString();
		const res = await ssrfSafeEvotorFetch(
			buildCloudKktTenantCircuitKey(
				input.organizationId || this.config.organizationId,
				this.providerCode,
				"receipt",
			),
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
				buildCloudKktTenantCircuitKey(
					this.config.organizationId,
					this.providerCode,
					"orders",
				),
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
						readStringProp(entry, "receipt_uuid") === providerReceiptId ||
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
				const hasFiscal = hasCompleteFiscalTriplet({
					fnSerial,
					fiscalDocumentNumber,
					fiscalSign,
				});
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
		const baseDocsUrl = `${this.cloudBaseUrl}/api/v1/inventories/stores/${encodeURIComponent(storeUuid)}/documents`;
		const docsCircuitKey = buildCloudKktTenantCircuitKey(
			this.config.organizationId,
			this.providerCode,
			"documents",
		);
		const seenCursors = new Set<string>();
		let nextCursor: string | undefined;

		for (let page = 0; page < MAX_DOCUMENT_PAGES; page += 1) {
			const pageUrl = nextCursor
				? `${baseDocsUrl}?cursor=${encodeURIComponent(nextCursor)}`
				: `${baseDocsUrl}?type=SELL`;
			const res = await ssrfSafeEvotorFetch(
				docsCircuitKey,
				pageUrl,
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
			if (matched && isPlainRecord(matched)) {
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
				const hasFiscal = hasCompleteFiscalTriplet({
					fnSerial,
					fiscalDocumentNumber,
					fiscalSign,
				});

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

			const paging = isPlainRecord(res.data.paging) ? res.data.paging : undefined;
			const cursorCandidate = paging
				? readStringProp(paging, "next_cursor")
				: undefined;
			if (!cursorCandidate || seenCursors.has(cursorCandidate)) {
				break;
			}
			seenCursors.add(cursorCandidate);
			nextCursor = cursorCandidate;
		}

		return {
			providerCode: this.providerCode,
			providerReceiptId,
			status: "pending",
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
			buildCloudKktTenantCircuitKey(
				this.config.organizationId,
				this.providerCode,
				"orders",
			),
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
		const probeCircuitKey = buildCloudKktTenantCircuitKey(
			this.config.organizationId,
			this.providerCode,
			"probe",
		);
		try {
			const res =
				this.config.mode === "mobcashier_preorder"
					? await ssrfSafeEvotorFetch(
							probeCircuitKey,
							`${this.mobCashierBaseUrl}/api/v1/orders/get`,
							{
								method: "GET",
								headers: this.mobCashierHeaders(),
							},
							this.config.transport,
						)
					: await ssrfSafeEvotorFetch(
							probeCircuitKey,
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
