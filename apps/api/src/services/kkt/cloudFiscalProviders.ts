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

const logger = createApiLogger("cloudFiscalProviders");

export interface CloudFiscalProviderConfig {
	readonly provider: CloudFiscalProviderId | "kkm_server" | "evotor";
	readonly baseUrl: string;
	readonly groupCode?: string | undefined;
	readonly storeId?: string | undefined;
	readonly authToken?: string | undefined;
	readonly companyInn: string;
	readonly companyEmail?: string | undefined;
	readonly paymentAddress?: string | undefined;
	readonly timeoutMs?: number | undefined;
	readonly externalRequestId: string;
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
		case 6:
		default:
			return "none";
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
						Tax: it.tag1199_vatRate === 6 ? -1 : it.tag1199_vatRate,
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

		// OFD.ru Ferma / OrangeData / CloudKassir / Evotor unified JSON endpoint dispatch
		const endpointPath =
			cfg.provider === "ofd_ferma"
				? "/api/kkt/cloud/receipt"
				: cfg.provider === "orange_data"
					? "/api/v2/documents/"
					: cfg.provider === "evotor"
						? `/api/v1/inventories/stores/${encodeURIComponent(cfg.storeId || "default")}/documents`
						: "/kkt/receipt";

		const body = {
			id: cfg.externalRequestId,
			InvoiceId: cfg.externalRequestId,
			Request: {
				Inn: cfg.companyInn,
				Type: opSlug === "sell_refund" ? "IncomeReturn" : "Income",
				CustomerReceipt: {
					Items: itemsMapped,
					PaymentItems: buildUnifiedPaymentsArray(receipt),
				},
			},
		};
		const res = await fetchJsonWithTimeout(
			`${base}${endpointPath}`,
			{ method: "POST", headers, body: JSON.stringify(body) },
			timeoutMs,
		);
		if (!res.ok) {
			return {
				success: false,
				status: "hardware_offline",
				receiptIssuedAt: nowIso,
				errorCode: `${cfg.provider.toUpperCase()}_HTTP_${res.status}`,
				errorMessage: `Cloud KKT (${cfg.provider}) HTTP ${res.status}`,
			};
		}
		const nested = isPlainRecord(res.data.Data) ? res.data.Data : res.data;
		return {
			success: true,
			status: "printed",
			fnSerial:
				typeof nested.FnNumber === "string"
					? nested.FnNumber
					: typeof nested.fnNumber === "string"
						? nested.fnNumber
						: undefined,
			fiscalDocumentNumber:
				nested.FiscalDocumentNumber !== undefined
					? String(nested.FiscalDocumentNumber)
					: nested.ReceiptId !== undefined
						? String(nested.ReceiptId)
						: undefined,
			fiscalSign:
				nested.FiscalSign !== undefined
					? String(nested.FiscalSign)
					: nested.FiscalDocumentAttribute !== undefined
						? String(nested.FiscalDocumentAttribute)
						: undefined,
			receiptIssuedAt: nowIso,
		};
	} catch (err: unknown) {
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
