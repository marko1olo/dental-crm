/**
 * cloudFiscalProviders.ts — Multi-Provider Cloud KKT & KkmServer/Evotor Bridge (H3)
 *
 * Implements:
 * - ATOL Online v5 (`POST /possystem/v5/{groupCode}/sell`, `GET /possystem/v5/{groupCode}/report/{uuid}`)
 * - OFD.ru Ferma (`POST /api/kkt/cloud/receipt`)
 * - OrangeData (`POST /api/v2/documents/`)
 * - CloudKassir (`POST /kkt/receipt`)
 * - KkmServer local HTTP (`POST /Execute` with `IdCommand = externalRequestId`)
 * - Evotor local/cloud (`POST /api/v1/inventories/stores/{storeId}/documents`)
 */

import {
	type CloudFiscalProviderId,
	type FiscalProviderId,
	type FiscalTransportMode,
	type FiscalTransportRouteDecision,
	kopecksToRubles,
} from "@dental/shared";
import { createApiLogger } from "../../observability/index.js";
import type { Ffd12ReceiptPayload } from "./FiscalReceiptFactory.js";
import type { KktPrintResult } from "../hardware/types.js";
import {
	CloudKassirAdapter,
	CloudKktGatewayError,
	type CloudKktProviderCode,
	fromFfd12ReceiptPayloadToCloudInput,
	KomtetKassaAdapter,
	LifePayAdapter,
	ModulKassaAdapter,
} from "./providers/index.js";

const logger = createApiLogger("cloudFiscalProviders");

export interface CloudFiscalProviderConfig {
	readonly provider:
		| CloudFiscalProviderId
		| CloudKktProviderCode
		| "kkm_server"
		| "evotor";
	readonly baseUrl: string;
	readonly groupCode?: string | undefined;
	readonly storeId?: string | undefined;
	readonly authToken?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly publicId?: string | undefined;
	readonly apiSecret?: string | undefined;
	readonly shopId?: string | undefined;
	readonly secretKey?: string | undefined;
	readonly queueId?: string | undefined;
	readonly username?: string | undefined;
	readonly password?: string | undefined;
	readonly apiKey?: string | undefined;
	readonly login?: string | undefined;
	readonly companyInn?: string | undefined;
	readonly companyEmail?: string | undefined;
	readonly paymentAddress?: string | undefined;
	readonly timeoutMs?: number | undefined;
	readonly externalRequestId: string;
	/** Server-side test DI only; never derive from request payload or URL text. */
	readonly allowTestLoopback?: boolean | undefined;
}

export function resolveFiscalTransportRoute(params: {
	readonly preferredMode?: FiscalTransportMode | undefined;
	readonly preferredProvider?: FiscalProviderId | undefined;
	readonly workstationId?: string | null | undefined;
	readonly externalRequestId: string;
}): FiscalTransportRouteDecision {
	const mode: FiscalTransportMode = params.preferredMode ?? "lan_kkt";
	const defaultProvider: FiscalProviderId =
		mode === "cloud_kkt" ? "atol_online_v5" : "atol_dto10";
	return {
		mode,
		provider: params.preferredProvider ?? defaultProvider,
		workstationId: params.workstationId ?? null,
		externalRequestId: params.externalRequestId,
	};
}

/**
 * Thrown when a fiscal provider has no verified native protocol adapter implemented.
 * Prevents sending mismatched CloudKassir payloads to OFD.ru Ferma, OrangeData (mTLS + X-Signature), or Evotor.
 */
export class UnsupportedProviderProtocolError extends Error {
	readonly code = "UNSUPPORTED_PROVIDER_PROTOCOL";
	readonly provider: string;

	constructor(provider: string, message?: string) {
		super(
			message ??
				"Прямое подключение OFD.ru / OrangeData / Эвотор требует отдельного сертификата/адаптера — выберите CloudKassir, Комтет, МодульКасса, LifePay или kkmserver.",
		);
		this.name = "UnsupportedProviderProtocolError";
		this.provider = provider;
	}
}

export function mapTag1199ToKkmServerTax(tag1199: number): number {
	// Official kkmserver.ru RegisterCheck Tax enum (percentages, NOT FFD tag 1199 codes 1..12):
	// https://kkmserver.ru/ — -1=none, 0=0%, 5=5%, 7=7%, 10=10%, 20=20%, 22=22%, 105=5/105, 107=7/107, 110=10/110, 120=20/120, 122=22/122
	switch (tag1199) {
		case 6:
			return -1;
		case 5:
			return 0;
		case 7:
			return 5;
		case 8:
			return 7;
		case 2:
			return 10;
		case 1:
			return 20;
		case 11:
			return 22;
		case 9:
			return 105;
		case 10:
			return 107;
		case 4:
			return 110;
		case 3:
			return 120;
		case 12:
			return 122;
		default:
			throw new RangeError(`Неизвестная ставка НДС (тег 1199) для kkmserver: ${String(tag1199)}`);
	}
}

function mapTag1199ToCloudTax(tag1199: number): string {
	switch (tag1199) {
		case 1:
			return "vat20";
		case 2:
			return "vat10";
		case 3:
			return "vat120";
		case 4:
			return "vat110";
		case 5:
			return "vat0";
		case 6:
			return "none";
		case 7:
			return "vat5";
		case 8:
			return "vat7";
		case 9:
			return "vat105";
		case 10:
			return "vat107";
		case 11:
			return "vat22";
		case 12:
			return "vat122";
		default:
			throw new RangeError(`Неизвестная ставка НДС (тег 1199) для облачной ККТ: ${String(tag1199)}`);
	}
}

function buildUnifiedPaymentsArray(
	receipt: Ffd12ReceiptPayload,
): Array<{ type: number; sum: number }> {
	const out: Array<{ type: number; sum: number }> = [];
	if (receipt.payments.cashKopecks > 0) {
		out.push({ type: 0, sum: kopecksToRubles(receipt.payments.cashKopecks) });
	}
	const nonCash =
		receipt.payments.electronicCardKopecks + receipt.payments.sbpKopecks;
	if (nonCash > 0) {
		out.push({ type: 1, sum: kopecksToRubles(nonCash) });
	}
	if (receipt.payments.prepaidKopecks > 0) {
		out.push({ type: 2, sum: kopecksToRubles(receipt.payments.prepaidKopecks) });
	}
	if (out.length === 0 && receipt.totalKopecks > 0) {
		out.push({ type: 1, sum: kopecksToRubles(receipt.totalKopecks) });
	}
	return out;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

async function fetchJsonWithTimeout(
	url: string,
	init: RequestInit,
	timeoutMs: number,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const resp = await fetch(url, { ...init, signal: controller.signal });
		const rawText = await resp.text();
		let parsed: unknown = {};
		if (rawText.trim()) {
			try {
				parsed = JSON.parse(rawText);
			} catch (parseErr) {
				logger.warn(
					{
						url,
						status: resp.status,
						error: parseErr instanceof Error ? parseErr.message : String(parseErr),
					},
					"Non-JSON response from cloud fiscal provider",
				);
				parsed = { rawText };
			}
		}
		return {
			ok: resp.ok,
			status: resp.status,
			data: isPlainRecord(parsed) ? parsed : {},
		};
	} finally {
		clearTimeout(timer);
	}
}

export async function dispatchCloudOrMiddlewareReceipt(
	receipt: Ffd12ReceiptPayload,
	cfg: CloudFiscalProviderConfig,
): Promise<KktPrintResult> {
	const timeoutMs = cfg.timeoutMs ?? 6000;
	const nowIso = new Date().toISOString();
	const base = cfg.baseUrl.replace(/\/+$/, "");
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		Accept: "application/json",
		...(cfg.authToken ? { Token: cfg.authToken, Authorization: `Bearer ${cfg.authToken}` } : {}),
	};

	const opSlug = receipt.tag1054_operationType === 2 ? "sell_refund" : "sell";
	const itemsMapped = receipt.items.map((it) => ({
		name: it.tag1030_subjectName,
		price: kopecksToRubles(it.priceKopecks),
		quantity: it.quantity,
		sum: kopecksToRubles(it.amountKopecks),
		payment_method: it.tag1214_paymentMethod === 3 ? "advance" : "full_payment",
		payment_object: it.tag1212_paymentSubject,
		vat: { type: mapTag1199ToCloudTax(it.tag1199_vatRate) },
		...(it.tag2000_markingPayload
			? {
					mark_code: {
						gs1m: Buffer.from(
							it.tag2000_markingPayload.tag1163_markingCode,
							"utf8",
						).toString("base64"),
					},
				}
			: {}),
	}));

	try {
		if (cfg.provider === "atol_online_v5") {
			const groupCode = encodeURIComponent(cfg.groupCode || "default");
			// 1. Check existing report first by deterministic externalRequestId (no duplicates on retry)
			let existingCheck: {
				ok: boolean;
				status: number;
				data: Record<string, unknown>;
			} | null = null;
			try {
				existingCheck = await fetchJsonWithTimeout(
					`${base}/possystem/v5/${groupCode}/report/${encodeURIComponent(cfg.externalRequestId)}`,
					{ method: "GET", headers },
					timeoutMs,
				);
			} catch (preCheckErr) {
				logger.debug(
					{
						externalRequestId: cfg.externalRequestId,
						error:
							preCheckErr instanceof Error
								? preCheckErr.message
								: String(preCheckErr),
					},
					"ATOL Online v5 pre-check missed before receipt POST",
				);
			}

			let payloadData =
				existingCheck && existingCheck.ok && existingCheck.data.status === "done"
					? existingCheck.data
					: null;

			if (!payloadData) {
				const body = {
					external_id: cfg.externalRequestId,
					timestamp: nowIso,
					service: {
						callback_url: "",
					},
					receipt: {
						client: {
							...(receipt.tag1008_customerContact
								? receipt.tag1008_customerContact.includes("@")
									? { email: receipt.tag1008_customerContact }
									: { phone: receipt.tag1008_customerContact }
								: { email: cfg.companyEmail || "receipt@clinic.local" }),
						},
						company: {
							email: cfg.companyEmail || "clinic@local.ru",
							sno: "usn_income",
							inn: cfg.companyInn,
							payment_address: cfg.paymentAddress || "https://clinic.local",
						},
						items: itemsMapped,
						payments: buildUnifiedPaymentsArray(receipt),
						total: kopecksToRubles(receipt.totalKopecks),
					},
				};
				const postRes = await fetchJsonWithTimeout(
					`${base}/possystem/v5/${groupCode}/${opSlug}`,
					{ method: "POST", headers, body: JSON.stringify(body) },
					timeoutMs,
				);
				if (!postRes.ok) {
					return {
						success: false,
						status: "hardware_offline",
						receiptIssuedAt: nowIso,
						errorCode: `ATOL_ONLINE_HTTP_${postRes.status}`,
						errorMessage: `ATOL Online v5 HTTP ${postRes.status}`,
					};
				}
				payloadData = postRes.data;
				const docUuid =
					typeof postRes.data.uuid === "string"
						? postRes.data.uuid
						: cfg.externalRequestId;
				if (payloadData.status !== "done") {
					const pollRes = await fetchJsonWithTimeout(
						`${base}/possystem/v5/${groupCode}/report/${encodeURIComponent(docUuid)}`,
						{ method: "GET", headers },
						timeoutMs,
					);
					payloadData = pollRes.data;
				}
			}

			const fiscal = isPlainRecord(payloadData.payload)
				? payloadData.payload
				: payloadData;
			const fd = fiscal.fiscal_document_number;
			const fpd = fiscal.fiscal_document_attribute;
			const fn = fiscal.fn_number;
			if (fd === undefined || fpd === undefined || fn === undefined) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: nowIso,
					errorCode: "ATOL_ONLINE_PENDING",
					errorMessage: "ATOL Online ещё обрабатывает чек в ФН",
				};
			}
			return {
				success: true,
				status: "printed",
				fnSerial: String(fn),
				fiscalDocumentNumber: String(fd),
				fiscalSign: String(fpd),
				receiptIssuedAt: nowIso,
			};
		}

		if (cfg.provider === "kkm_server") {
			const kkmReq = {
				Command: "RegisterCheck",
				IdCommand: cfg.externalRequestId,
				IsFiscalCheck: true,
				TypeCheck: receipt.tag1054_operationType === 2 ? 1 : 0,
				NotPrint: false,
				CheckStrings: receipt.items.map((it) => ({
					Register: {
						Name: it.tag1030_subjectName,
						Quantity: it.quantity,
						Price: kopecksToRubles(it.priceKopecks),
						Amount: kopecksToRubles(it.amountKopecks),
						Tax: mapTag1199ToKkmServerTax(it.tag1199_vatRate),
						SignMethodCalculation: it.tag1214_paymentMethod,
						SignCalculationObject: it.tag1212_paymentSubject,
					},
				})),
				Cash: kopecksToRubles(receipt.payments.cashKopecks),
				ElectronicPayment: kopecksToRubles(
					receipt.payments.electronicCardKopecks + receipt.payments.sbpKopecks,
				),
				AdvancePayment: kopecksToRubles(receipt.payments.prepaidKopecks),
			};
			const res = await fetchJsonWithTimeout(
				`${base}/Execute`,
				{ method: "POST", headers, body: JSON.stringify(kkmReq) },
				timeoutMs,
			);
			const ok = res.ok && (res.data.Status === 0 || res.data.Status === "Ok");
			if (!ok) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: nowIso,
					errorCode: "KKMSERVER_ERROR",
					errorMessage:
						typeof res.data.Error === "string" && res.data.Error
							? res.data.Error
							: `KkmServer HTTP ${res.status}`,
				};
			}
			const fd =
				res.data.CheckNumber ?? res.data.FiscalDocumentNumber ?? res.data.NumDoc;
			const fpd = res.data.FiscalSign ?? res.data.FPD;
			const fn = res.data.FNNumber ?? res.data.FnSerial ?? "";
			return {
				success: true,
				status: "printed",
				fnSerial: String(fn),
				fiscalDocumentNumber: fd !== undefined ? String(fd) : undefined,
				fiscalSign: fpd !== undefined ? String(fpd) : undefined,
				receiptIssuedAt: nowIso,
			};
		}

		if (
			cfg.provider === "komtet_kassa" ||
			cfg.provider === "modul_kassa" ||
			cfg.provider === "life_pay" ||
			(cfg.provider === "cloud_kassir" && cfg.publicId && cfg.apiSecret)
		) {
			const organizationId = cfg.organizationId?.trim() ?? "";
			if (!organizationId) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: nowIso,
					errorCode: "CLOUD_KKT_MISSING_ORGANIZATION_ID",
					errorMessage:
						"Не указан идентификатор организации (organizationId) для облачной кассы.",
				};
			}
			const companyInn = cfg.companyInn?.trim() ?? "";
			if (!companyInn) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: nowIso,
					errorCode: "CLOUD_KKT_MISSING_COMPANY_INN",
					errorMessage: "Не указан ИНН организации или клиники для облачной кассы.",
				};
			}
			const cloudInput = fromFfd12ReceiptPayloadToCloudInput({
				organizationId,
				externalRequestId: cfg.externalRequestId,
				companyInn,
				companyEmail: cfg.companyEmail,
				paymentAddress: cfg.paymentAddress,
				receipt,
			});
			const transport = {
				timeoutMs,
				...(cfg.allowTestLoopback === true ? { allowTestLoopback: true } : {}),
			};
			const adapter =
				cfg.provider === "cloud_kassir"
					? new CloudKassirAdapter({
							publicId: cfg.publicId ?? "",
							apiSecret: cfg.apiSecret ?? "",
							baseUrl: base,
							transport,
						})
					: cfg.provider === "komtet_kassa"
						? new KomtetKassaAdapter({
								shopId: cfg.shopId ?? "",
								secretKey: cfg.secretKey ?? cfg.apiSecret ?? "",
								queueId: cfg.queueId ?? cfg.groupCode ?? "default",
								baseUrl: base,
								transport,
							})
						: cfg.provider === "modul_kassa"
							? new ModulKassaAdapter({
									username: cfg.username ?? cfg.publicId ?? "",
									password: cfg.password ?? cfg.apiSecret ?? "",
									baseUrl: base,
									transport,
								})
							: new LifePayAdapter({
									apiKey: cfg.apiKey ?? cfg.authToken ?? cfg.apiSecret ?? "",
									login: cfg.login ?? cfg.username ?? "",
									baseUrl: base,
									transport,
								});
			const outcome = await adapter.createReceipt(cloudInput);
			if (!outcome.success) {
				return {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: outcome.receiptIssuedAt,
					errorCode: outcome.errorCode ?? `${cfg.provider.toUpperCase()}_ERROR`,
					errorMessage: outcome.errorMessage ?? `Cloud KKT (${cfg.provider}) error`,
				};
			}
			return {
				success: true,
				status: outcome.status === "failed" ? "hardware_offline" : "printed",
				...(outcome.fnSerial ? { fnSerial: outcome.fnSerial } : {}),
				...(outcome.fiscalDocumentNumber
					? { fiscalDocumentNumber: outcome.fiscalDocumentNumber }
					: {}),
				...(outcome.fiscalSign ? { fiscalSign: outcome.fiscalSign } : {}),
				receiptIssuedAt: outcome.receiptIssuedAt,
			};
		}

		// Fail-closed: OFD.ru Ferma (?AuthToken), OrangeData (mTLS + RSA/ECDSA X-Signature), Evotor, and
		// unconfigured CloudKassir (missing publicId/apiSecret) must never receive mismatched CloudKassir JSON.
		if (cfg.provider === "cloud_kassir") {
			throw new UnsupportedProviderProtocolError(
				cfg.provider,
				"CloudKassir требует publicId и apiSecret — заполните учётные данные в настройках облачной кассы.",
			);
		}
		throw new UnsupportedProviderProtocolError(cfg.provider);
	} catch (err: unknown) {
		if (err instanceof UnsupportedProviderProtocolError) {
			logger.warn(
				{
					provider: cfg.provider,
					externalRequestId: cfg.externalRequestId,
					code: err.code,
				},
				"Cloud fiscal provider rejected: unsupported direct protocol",
			);
			return {
				success: false,
				status: "hardware_offline",
				receiptIssuedAt: nowIso,
				errorCode: err.code,
				errorMessage: err.message,
			};
		}
		if (err instanceof CloudKktGatewayError) {
			logger.warn(
				{
					provider: cfg.provider,
					externalRequestId: cfg.externalRequestId,
					code: err.code,
					error: err.message,
				},
				"Cloud fiscal provider rejected by gateway policy",
			);
			return {
				success: false,
				status: "hardware_offline",
				receiptIssuedAt: nowIso,
				errorCode: err.code,
				errorMessage: err.message,
			};
		}
		logger.warn(
			{
				provider: cfg.provider,
				externalRequestId: cfg.externalRequestId,
				error: err instanceof Error ? err.message : String(err),
			},
			"Cloud fiscal provider network dispatch failed",
		);
		return {
			success: false,
			status: "hardware_offline",
			receiptIssuedAt: nowIso,
			errorCode: "CLOUD_KKT_NETWORK_ERROR",
			errorMessage:
				err instanceof Error
					? err.message
					: "Сетевая ошибка облачной кассы",
		};
	}
}
